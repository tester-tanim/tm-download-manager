//! Post-download antivirus scan hook.

use crate::settings::{Antivirus, AntivirusKind};
use std::path::{Path, PathBuf};
use tokio::process::Command;

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "result", rename_all = "lowercase")]
pub enum ScanResult {
    Clean,
    Infected {
        detail: String,
    },
    /// Scanner missing or crashed — the file is left untouched.
    Error {
        detail: String,
    },
    Skipped,
}

/// Locate the scanner for the configured kind.
fn scanner(cfg: &Antivirus) -> Option<(PathBuf, Vec<String>)> {
    let kind = match cfg.kind {
        AntivirusKind::Auto if cfg!(windows) => AntivirusKind::Defender,
        AntivirusKind::Auto => AntivirusKind::ClamAv,
        k => k,
    };
    match kind {
        AntivirusKind::Defender => defender_path().map(|p| {
            (
                p,
                [
                    "-Scan",
                    "-ScanType",
                    "3",
                    "-File",
                    "{file}",
                    "-DisableRemediation",
                ]
                .map(String::from)
                .to_vec(),
            )
        }),
        AntivirusKind::ClamAv => find_in_path(if cfg!(windows) {
            "clamscan.exe"
        } else {
            "clamscan"
        })
        .map(|p| (p, ["--no-summary", "{file}"].map(String::from).to_vec())),
        AntivirusKind::Custom => {
            let exe = PathBuf::from(cfg.command.trim());
            let mut args = split_args(&cfg.args);
            if !args.iter().any(|a| a.contains("{file}")) {
                args.push("{file}".into());
            }
            is_program(&exe).then_some((exe, args))
        }
        AntivirusKind::Auto => None,
    }
}

/// A program by its full path. A batch file would run through a shell, which reads special
/// characters in a file name as commands.
fn is_program(exe: &Path) -> bool {
    let ext = exe.extension().unwrap_or_default();
    exe.is_absolute()
        && (!cfg!(windows) || ext.eq_ignore_ascii_case("exe") || ext.eq_ignore_ascii_case("com"))
}

fn defender_path() -> Option<PathBuf> {
    if !cfg!(windows) {
        return None;
    }
    // The platform folder holds the most recent engine; fall back to the classic location.
    let platform = Path::new(r"C:\ProgramData\Microsoft\Windows Defender\Platform");
    let newest = std::fs::read_dir(platform)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path().join("MpCmdRun.exe"))
        .filter(|p| p.exists())
        .max();
    newest.or_else(|| {
        Some(PathBuf::from(
            r"C:\Program Files\Windows Defender\MpCmdRun.exe",
        ))
        .filter(|p| p.exists())
    })
}

fn find_in_path(exe: &str) -> Option<PathBuf> {
    std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths)
            .map(|d| d.join(exe))
            .find(|p| p.is_file())
    })
}

/// Split a command-line argument string, honoring double quotes.
pub fn split_args(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    let mut has_token = false;
    for ch in s.chars() {
        match ch {
            '"' => {
                quoted = !quoted;
                has_token = true;
            }
            c if c.is_whitespace() && !quoted => {
                if has_token {
                    out.push(std::mem::take(&mut cur));
                    has_token = false;
                }
            }
            c => {
                cur.push(c);
                has_token = true;
            }
        }
    }
    if has_token {
        out.push(cur);
    }
    out
}

pub fn should_scan(cfg: &Antivirus, file: &Path) -> bool {
    if !cfg.enabled {
        return false;
    }
    if cfg.extensions.is_empty() {
        return true;
    }
    let ext = file
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    cfg.extensions
        .iter()
        .any(|e| e.trim_start_matches('.').eq_ignore_ascii_case(&ext))
}

pub async fn scan(cfg: &Antivirus, file: &Path) -> ScanResult {
    if !should_scan(cfg, file) {
        return ScanResult::Skipped;
    }
    let Some((exe, args)) = scanner(cfg) else {
        return ScanResult::Error {
            detail: match cfg.kind {
                AntivirusKind::Custom => {
                    "Set the full path of the scanner program (.exe) in the settings".into()
                }
                _ => "No antivirus scanner found".into(),
            },
        };
    };
    let file_str = file.to_string_lossy();
    let args: Vec<String> = args
        .into_iter()
        .map(|a| a.replace("{file}", &file_str))
        .collect();
    let mut cmd = Command::new(&exe);
    cmd.args(&args);
    // From the AppImage, clamscan loaded the AppImage's OpenSSL and failed (#343).
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    cmd.stdin(std::process::Stdio::null()).kill_on_drop(true);
    let output = match tokio::time::timeout(SCAN_TIME, cmd.output()).await {
        Ok(output) => output,
        Err(_) => {
            return ScanResult::Error {
                detail: "The scan took too long".into(),
            };
        }
    };
    match output {
        Ok(out) => {
            let text = format!(
                "{}{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
            let result = verdict(is_defender(&exe), out.status.code(), &text);
            if result == ScanResult::Clean {
                tracing::info!("antivirus: {} is clean", file.display());
            }
            result
        }
        Err(e) => ScanResult::Error {
            detail: format!("{}: {e}", exe.display()),
        },
    }
}

/// How long scanning one file may take.
const SCAN_TIME: std::time::Duration = std::time::Duration::from_secs(60 * 60);

/// What a scanner's exit code and words mean. Defender: 0 is clean, 2 a threat *or* a scan that
/// failed, which only its words tell apart. ClamAV and custom programs: 0 is clean, 1 a threat.
fn verdict(defender: bool, code: Option<i32>, text: &str) -> ScanResult {
    let detail = text
        .lines()
        .filter(|l| !l.trim().is_empty())
        .take(6)
        .collect::<Vec<_>>()
        .join("\n");
    match (defender, code) {
        (_, Some(0)) => ScanResult::Clean,
        (true, Some(2)) if !text.contains("Failed with hr") => ScanResult::Infected { detail },
        (false, Some(1)) => ScanResult::Infected { detail },
        _ => ScanResult::Error { detail },
    }
}

fn is_defender(exe: &Path) -> bool {
    exe.file_name()
        .is_some_and(|n| n.eq_ignore_ascii_case("MpCmdRun.exe"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn args_split_with_quotes() {
        assert_eq!(
            split_args(r#"--scan "{file}" -x"#),
            vec!["--scan", "{file}", "-x"]
        );
        assert_eq!(split_args(r#""a b" """#), vec!["a b", ""]);
    }

    #[test]
    fn a_failed_defender_scan_is_not_a_threat() {
        let failed = "[Failed][0x80070002] The system cannot find the file specified.\n\
                      CmdTool: Failed with hr = 0x80070002. Check C:\\MpCmdRun.log";
        assert!(matches!(
            verdict(true, Some(2), failed),
            ScanResult::Error { .. }
        ));
        let found = "Scan starting...\nScan finished.\nScanning C:\\a.zip found 1 threats.";
        assert!(matches!(
            verdict(true, Some(2), found),
            ScanResult::Infected { .. }
        ));
        assert_eq!(verdict(true, Some(0), ""), ScanResult::Clean);
        assert!(matches!(
            verdict(false, Some(1), ""),
            ScanResult::Infected { .. }
        ));
        assert!(matches!(
            verdict(false, Some(2), ""),
            ScanResult::Error { .. }
        ));
        assert!(matches!(verdict(true, None, ""), ScanResult::Error { .. }));
    }

    #[cfg(windows)]
    #[test]
    fn custom_scanners_are_programs_with_a_full_path() {
        let custom = |command: &str, args: &str| Antivirus {
            enabled: true,
            kind: AntivirusKind::Custom,
            command: command.into(),
            args: args.into(),
            ..Default::default()
        };
        assert_eq!(scanner(&custom("scan.exe", "")), None);
        assert_eq!(scanner(&custom(r"C:\av\scan.bat", "{file}")), None);
        let (_, args) = scanner(&custom(r"C:\av\scan.exe", "-q")).unwrap();
        assert_eq!(args, ["-q", "{file}"]);
        let (_, args) = scanner(&custom(r"C:\av\scan.exe", "\"/f:{file}\" -q")).unwrap();
        assert_eq!(args, ["/f:{file}", "-q"]);
    }

    #[test]
    fn extension_filter() {
        let cfg = Antivirus {
            enabled: true,
            extensions: vec!["exe".into(), ".msi".into()],
            ..Default::default()
        };
        assert!(should_scan(&cfg, Path::new("x/setup.EXE")));
        assert!(should_scan(&cfg, Path::new("x/setup.msi")));
        assert!(!should_scan(&cfg, Path::new("x/movie.mp4")));
    }
}
