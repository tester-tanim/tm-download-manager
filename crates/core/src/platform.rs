//! Operating-system abstractions: power actions, keep-awake, wake timers, shell commands.
//!
//! Every function has a Windows, Linux and macOS implementation (or an explicit
//! `Unsupported` error) so the crate builds everywhere.

use std::path::Path;
use std::process::Command;

#[derive(Debug, thiserror::Error)]
pub enum PlatformError {
    #[error("not supported on this platform")]
    Unsupported,
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("command failed: {0}")]
    Failed(String),
}

pub type PResult<T> = Result<T, PlatformError>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PowerAction {
    Shutdown,
    Sleep,
    Hibernate,
    Lock,
}

/// The Linux desktop session as GTK and WebKit see it: whether TM Download Manager's windows draw through
/// Wayland or X11, the desktop, and the WebKit renderer variables a user set (#36, #44: empty
/// windows depended on them). For the log and the diagnostics zip; `None` on other systems.
/// Only names of sessions and desktops, nothing personal.
pub fn desktop_session() -> Option<serde_json::Value> {
    if !cfg!(target_os = "linux") {
        return None;
    }
    let var = |k: &str| std::env::var(k).ok().filter(|v| !v.trim().is_empty());
    Some(serde_json::json!({
        "sessionType": var("XDG_SESSION_TYPE"),
        "desktop": var("XDG_CURRENT_DESKTOP"),
        "wayland": var("WAYLAND_DISPLAY").is_some(),
        "x11": var("DISPLAY").is_some(),
        "gdkBackend": var("GDK_BACKEND"),
        "webkitDisableDmabufRenderer": var("WEBKIT_DISABLE_DMABUF_RENDERER"),
        "webkitDisableCompositingMode": var("WEBKIT_DISABLE_COMPOSITING_MODE"),
    }))
}

/// Free bytes on the volume containing `path` (walks up to an existing ancestor).
pub fn available_space(path: &Path) -> Option<u64> {
    let mut p = path;
    loop {
        if p.exists() {
            return fs4::available_space(p).ok();
        }
        p = p.parent()?;
    }
}

/// How many names (hard links) the file at `path` has. The path itself is not followed.
#[cfg(windows)]
pub(crate) fn link_count(path: &Path) -> std::io::Result<u32> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
        GetFileInformationByHandle,
    };
    let file = std::fs::OpenOptions::new()
        .access_mode(0)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: `file` is open for the length of the call, which only fills `info`.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(info.nNumberOfLinks)
}

/// Run a user-supplied command line through the system shell (detached).
pub fn run_shell(command_line: &str) -> PResult<()> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        Command::new("cmd")
            .raw_arg("/C")
            .raw_arg(command_line)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()?;
    }
    #[cfg(not(windows))]
    {
        let mut cmd = Command::new("sh");
        cmd.arg("-c").arg(command_line);
        cmd.spawn()?;
    }
    Ok(())
}

fn run(cmd: &str, args: &[&str]) -> PResult<()> {
    let mut command = Command::new(cmd);
    command.args(args);
    let status = command.status()?;
    if status.success() {
        Ok(())
    } else {
        Err(PlatformError::Failed(format!("{cmd} exited with {status}")))
    }
}

pub fn power(action: PowerAction) -> PResult<()> {
    imp::power(action)
}

/// Prevent the system from sleeping while downloads run (display may still sleep).
pub fn set_keep_awake(on: bool) {
    imp::set_keep_awake(on)
}

/// A wake-up from sleep (a Windows wake timer). Setting it again moves it; it ends with the app.
#[derive(Default)]
pub struct WakeTimer(imp::Timer);

impl WakeTimer {
    /// Wakes the computer at `at` (Unix seconds), or never. `Unsupported` where the computer
    /// can't be woken.
    pub fn set(&mut self, at: Option<i64>) -> PResult<()> {
        self.0.set(at)
    }
}

/// Plays a short sound without waiting for it: `file` (a WAV) when given, else Windows' own.
pub fn play_sound(file: Option<&Path>) {
    imp::play_sound(file)
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use windows_sys::Win32::Foundation::{ERROR_NOT_SUPPORTED, GetLastError, SetLastError};
    use windows_sys::Win32::Media::Audio::{
        PlaySoundW, SND_ALIAS, SND_ASYNC, SND_FILENAME, SND_NODEFAULT,
    };
    use windows_sys::Win32::System::Power::{
        ES_CONTINUOUS, ES_SYSTEM_REQUIRED, SetSuspendState, SetThreadExecutionState,
    };
    use windows_sys::Win32::System::Shutdown::LockWorkStation;
    use windows_sys::Win32::System::Threading::{
        CancelWaitableTimer, CreateWaitableTimerW, SetWaitableTimer,
    };

    pub fn power(action: PowerAction) -> PResult<()> {
        match action {
            // `shutdown.exe` handles privileges and gives the user 60 s to abort (`shutdown /a`).
            PowerAction::Shutdown => run(
                "shutdown",
                &[
                    "/s",
                    "/t",
                    "60",
                    "/c",
                    "TM Download Manager finished all downloads. Run 'shutdown /a' to cancel.",
                ],
            ),
            PowerAction::Sleep => suspend(false),
            PowerAction::Hibernate => suspend(true),
            PowerAction::Lock => {
                if unsafe { LockWorkStation() } != 0 {
                    Ok(())
                } else {
                    Err(std::io::Error::last_os_error().into())
                }
            }
        }
    }

    fn suspend(hibernate: bool) -> PResult<()> {
        let ok = unsafe { SetSuspendState(hibernate, false, false) };
        if ok {
            Ok(())
        } else {
            Err(std::io::Error::last_os_error().into())
        }
    }

    // SetThreadExecutionState is per-thread, so a dedicated thread owns the request.
    static AWAKE: AtomicBool = AtomicBool::new(false);

    pub fn set_keep_awake(on: bool) {
        if AWAKE.swap(on, Ordering::SeqCst) == on {
            return;
        }
        if on {
            std::thread::spawn(|| {
                unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
                while AWAKE.load(Ordering::SeqCst) {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                }
                unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
            });
        }
    }

    #[derive(Default)]
    pub struct Timer(Option<std::os::windows::io::OwnedHandle>);

    impl Timer {
        pub fn set(&mut self, at: Option<i64>) -> PResult<()> {
            use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
            let Some(at) = at else {
                if let Some(timer) = &self.0 {
                    unsafe { CancelWaitableTimer(timer.as_raw_handle()) };
                }
                return Ok(());
            };
            let timer = match &self.0 {
                Some(timer) => timer.as_raw_handle(),
                None => {
                    let handle =
                        unsafe { CreateWaitableTimerW(std::ptr::null(), 1, std::ptr::null()) };
                    if handle.is_null() {
                        return Err(std::io::Error::last_os_error().into());
                    }
                    // SAFETY: a new handle that nothing else owns.
                    self.0 = Some(unsafe { OwnedHandle::from_raw_handle(handle) });
                    handle
                }
            };
            // FILETIME: 100 ns intervals since 1601-01-01 UTC.
            let due: i64 = (at + 11_644_473_600) * 10_000_000;
            unsafe { SetLastError(0) };
            // No callback: the timer's only job is to wake the computer (fResume).
            let set = unsafe { SetWaitableTimer(timer, &due, 0, None, std::ptr::null(), 1) };
            if set == 0 {
                return Err(std::io::Error::last_os_error().into());
            }
            // Set all the same on a computer that can't wake, which Windows says like this.
            if unsafe { GetLastError() } == ERROR_NOT_SUPPORTED {
                return Err(PlatformError::Unsupported);
            }
            Ok(())
        }
    }

    pub fn play_sound(file: Option<&Path>) {
        use std::os::windows::ffi::OsStrExt;
        let (name, kind): (Vec<u16>, _) = match file {
            Some(file) => (
                file.as_os_str().encode_wide().chain([0]).collect(),
                SND_FILENAME,
            ),
            None => (
                "SystemNotification".encode_utf16().chain([0]).collect(),
                SND_ALIAS,
            ),
        };
        let flags = kind | SND_ASYNC | SND_NODEFAULT;
        // SAFETY: a NUL-terminated name; SND_ASYNC with a name or a file copies what it needs.
        unsafe { PlaySoundW(name.as_ptr(), std::ptr::null_mut(), flags) };
    }
}

#[cfg(target_os = "linux")]
mod imp {
    use super::*;
    use std::sync::Mutex;

    pub fn power(action: PowerAction) -> PResult<()> {
        match action {
            PowerAction::Shutdown => run("systemctl", &["poweroff"]),
            PowerAction::Sleep => run("systemctl", &["suspend"]),
            PowerAction::Hibernate => run("systemctl", &["hibernate"]),
            PowerAction::Lock => run("loginctl", &["lock-session"]),
        }
    }

    static INHIBITOR: Mutex<Option<std::process::Child>> = Mutex::new(None);

    pub fn set_keep_awake(on: bool) {
        let mut guard = INHIBITOR.lock().unwrap_or_else(|e| e.into_inner());
        match (on, guard.is_some()) {
            (true, false) => {
                // The lock is held by `tail --pid`, which ends with TM Download Manager: a crashed or killed
                // TM Download Manager doesn't leave the computer unable to sleep (`sleep infinity` did).
                let pid = std::process::id().to_string();
                let mut cmd = Command::new("systemd-inhibit");
                cmd.args([
                    "--what=sleep",
                    "--who=TM Download Manager",
                    "--why=Downloads in progress",
                    "tail",
                    "--pid",
                    &pid,
                    "-f",
                    "/dev/null",
                ])
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null());
                *guard = cmd.spawn().ok();
            }
            (false, true) => {
                if let Some(mut child) = guard.take() {
                    // Ending `tail` ends systemd-inhibit and its lock; killing only
                    // systemd-inhibit would leave `tail` running until TM Download Manager quits.
                    let _ = Command::new("pkill")
                        .args(["-P", &child.id().to_string()])
                        .stdout(std::process::Stdio::null())
                        .stderr(std::process::Stdio::null())
                        .status();
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
            _ => {}
        }
    }

    #[derive(Default)]
    pub struct Timer;

    impl Timer {
        pub fn set(&mut self, at: Option<i64>) -> PResult<()> {
            // rtcwake requires root; not attempted.
            at.map_or(Ok(()), |_| Err(PlatformError::Unsupported))
        }
    }

    /// Linux has no call for this: the first player that works is used.
    pub fn play_sound(file: Option<&Path>) {
        const DEFAULT: &str = "/usr/share/sounds/freedesktop/stereo/complete.oga";
        let file = file.unwrap_or(Path::new(DEFAULT)).to_path_buf();
        std::thread::spawn(move || {
            for player in ["pw-play", "paplay", "aplay"] {
                // aplay plays the noise of anything that isn't a WAV.
                if player == "aplay"
                    && file
                        .extension()
                        .is_none_or(|e| !e.eq_ignore_ascii_case("wav"))
                {
                    continue;
                }
                let played = Command::new(player)
                    .arg(&file)
                    .stdin(std::process::Stdio::null())
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null())
                    .status();
                if played.is_ok_and(|s| s.success()) {
                    return;
                }
            }
        });
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use super::*;
    use std::sync::Mutex;

    pub fn power(action: PowerAction) -> PResult<()> {
        match action {
            PowerAction::Shutdown => run(
                "osascript",
                &["-e", "tell application \"System Events\" to shut down"],
            ),
            PowerAction::Sleep | PowerAction::Hibernate => run("pmset", &["sleepnow"]),
            PowerAction::Lock => run("pmset", &["displaysleepnow"]),
        }
    }

    static CAFFEINATE: Mutex<Option<std::process::Child>> = Mutex::new(None);

    pub fn set_keep_awake(on: bool) {
        let mut guard = CAFFEINATE.lock().unwrap_or_else(|e| e.into_inner());
        match (on, guard.is_some()) {
            // `-w`: caffeinate ends with TM Download Manager, so a crashed TM Download Manager doesn't keep the Mac awake.
            (true, false) => {
                *guard = Command::new("caffeinate")
                    .args(["-i", "-w", &std::process::id().to_string()])
                    .stdin(std::process::Stdio::null())
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null())
                    .spawn()
                    .ok()
            }
            (false, true) => {
                if let Some(mut child) = guard.take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
            _ => {}
        }
    }

    #[derive(Default)]
    pub struct Timer;

    impl Timer {
        pub fn set(&mut self, at: Option<i64>) -> PResult<()> {
            // `pmset schedule wake` requires administrator rights.
            at.map_or(Ok(()), |_| Err(PlatformError::Unsupported))
        }
    }

    pub fn play_sound(_file: Option<&Path>) {}
}

#[cfg(test)]
mod tests {
    #[test]
    fn free_space_of_temp_dir() {
        let space = super::available_space(&std::env::temp_dir().join("does/not/exist"));
        assert!(space.unwrap_or(0) > 0);
    }
}
