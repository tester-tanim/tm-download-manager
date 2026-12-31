//! Download lists as files: export as JSON or CSV, and import from this app and from other
//! download managers (plain lists of addresses, IDM `.ef2` exports, aria2 input files, CSV
//! and HTML pages of links).

use crate::model::DownloadItem;
use chrono::{Local, TimeZone};
use serde_json::json;
use std::collections::HashSet;
use std::path::PathBuf;
use url::Url;

/// One download read from a list.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Listed {
    pub url: String,
    pub file_name: Option<String>,
    pub save_dir: Option<PathBuf>,
    pub referer: Option<String>,
    pub description: String,
}

/// An address without the password it may carry: an exported file isn't the place for it.
fn without_password(url: &str) -> String {
    match Url::parse(url) {
        Ok(mut u) if u.password().is_some() => {
            let _ = u.set_password(None);
            u.to_string()
        }
        _ => url.to_string(),
    }
}

/// The list as this app's own JSON, without resume data or logins.
pub(crate) fn to_json(items: &[&DownloadItem]) -> serde_json::Result<String> {
    let list: Vec<serde_json::Value> = items
        .iter()
        .map(|i| {
            json!({
                "url": without_password(&i.url), "fileName": i.file_name, "saveDir": i.save_dir,
                "category": i.category, "description": i.description, "referer": i.referer,
                "status": i.status, "size": i.size, "checksum": i.checksum, "kind": i.kind,
                "addedAt": i.added_at, "finishedAt": i.finished_at,
            })
        })
        .collect();
    serde_json::to_string_pretty(&json!({"app": "tmdm", "version": 1, "items": list}))
}

/// A spreadsheet field: quoted when it must be, and never read as a formula.
fn field(text: &str) -> String {
    let mut text = text.to_string();
    // Excel and others run a cell that starts like this (CSV injection).
    if text.starts_with(['=', '+', '-', '@', '\t', '\r']) {
        text.insert(0, '\'');
    }
    if text.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text
    }
}

fn date(ms: i64) -> String {
    Local
        .timestamp_millis_opt(ms)
        .earliest()
        .map(|t| t.format("%Y-%m-%d %H:%M:%S").to_string())
        .unwrap_or_default()
}

/// The list as CSV. It starts with a byte-order mark, so Excel reads names in any language.
pub(crate) fn to_csv(items: &[&DownloadItem]) -> String {
    let mut out = String::from(
        "\u{feff}Name,Address,Status,Size (bytes),Category,Added,Finished,Folder,Checksum\r\n",
    );
    for i in items {
        let status = serde_json::to_value(i.status)
            .ok()
            .and_then(|v| v.as_str().map(String::from))
            .unwrap_or_default();
        let row = [
            i.file_name.clone(),
            without_password(&i.url),
            status,
            i.size.map(|s| s.to_string()).unwrap_or_default(),
            i.category.clone(),
            date(i.added_at),
            i.finished_at.map(date).unwrap_or_default(),
            i.save_dir.to_string_lossy().into_owned(),
            i.checksum.clone().unwrap_or_default(),
        ];
        out.push_str(&row.map(|f| field(&f)).join(","));
        out.push_str("\r\n");
    }
    out
}

fn is_address(text: &str) -> bool {
    ["http://", "https://", "ftp://", "ftps://"]
        .iter()
        .any(|s| {
            text.get(..s.len())
                .is_some_and(|p| p.eq_ignore_ascii_case(s))
        })
}

/// An address without the punctuation a sentence puts after it. A closing bracket stays when
/// the address opens one (`.../Name_(film)`).
fn without_punctuation(mut url: &str) -> &str {
    loop {
        let more = |open: char, close: char| url.matches(close).count() > url.matches(open).count();
        let cut = match url.chars().last() {
            Some(',' | ';' | '.') => true,
            Some(')') => more('(', ')'),
            Some(']') => more('[', ']'),
            _ => false,
        };
        if !cut {
            return url;
        }
        url = &url[..url.len() - 1];
    }
}

/// The addresses in one line of text: on its own, or inside a table, a sentence or an HTML tag.
pub(crate) fn addresses(line: &str) -> impl Iterator<Item = &str> {
    line.split(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | '|'))
        .filter_map(|t| {
            let lower = t.to_ascii_lowercase();
            let at = ["http://", "https://", "ftp://", "ftps://"]
                .iter()
                .filter_map(|s| lower.find(s))
                .min()?;
            Some(without_punctuation(&t[at..]))
        })
        .filter(|t| is_address(t) && Url::parse(t).is_ok())
}

/// Reads a list in any of the formats this module knows. The same address twice counts once.
pub(crate) fn parse(text: &str) -> Vec<Listed> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut found = from_json(text)
        .or_else(|| from_ef2(text))
        .or_else(|| from_csv(text))
        .unwrap_or_else(|| from_lines(text));
    let mut seen = HashSet::new();
    found.retain(|l| is_address(&l.url) && seen.insert(l.url.clone()));
    found
}

fn from_json(text: &str) -> Option<Vec<Listed>> {
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    let text_of =
        |i: &serde_json::Value, k: &str| i[k].as_str().filter(|s| !s.is_empty()).map(String::from);
    Some(
        v["items"]
            .as_array()?
            .iter()
            .filter_map(|i| {
                Some(Listed {
                    url: text_of(i, "url")?,
                    file_name: text_of(i, "fileName"),
                    save_dir: text_of(i, "saveDir").map(PathBuf::from),
                    referer: text_of(i, "referer"),
                    description: text_of(i, "description").unwrap_or_default(),
                })
            })
            .collect(),
    )
}

/// IDM's export: each download between lines `<` and `>`, the address first and then headers.
/// Its cookies are left out: they aren't ours to send.
fn from_ef2(text: &str) -> Option<Vec<Listed>> {
    let lines: Vec<&str> = text.lines().map(str::trim).collect();
    if lines.iter().find(|l| !l.is_empty()) != Some(&"<") {
        return None;
    }
    let mut out = Vec::new();
    let mut current: Option<Listed> = None;
    for line in lines {
        match (line, current.as_mut()) {
            ("<", _) => current = Some(Listed::default()),
            (">", _) => out.extend(current.take().filter(|l| !l.url.is_empty())),
            (_, Some(entry)) if entry.url.is_empty() && is_address(line) => {
                entry.url = line.to_string()
            }
            (_, Some(entry)) => {
                if let Some((key, value)) = line.split_once(':')
                    && key.trim().eq_ignore_ascii_case("referer")
                {
                    entry.referer = Some(value.trim().to_string()).filter(|v| is_address(v));
                }
            }
            _ => {}
        }
    }
    Some(out)
}

/// One CSV line's fields (quotes doubled inside quoted fields, as this module writes them).
fn fields(line: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut quoted = false;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        let last = out.last_mut().expect("never empty");
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                chars.next();
                last.push('"');
            }
            '"' if quoted => quoted = false,
            '"' if last.is_empty() => quoted = true,
            ',' if !quoted => out.push(String::new()),
            _ => last.push(c),
        }
    }
    out
}

/// A field as it was before [`field`] put its apostrophe in front.
fn unguarded(text: &str) -> &str {
    match text.strip_prefix('\'') {
        Some(rest) if rest.starts_with(['=', '+', '-', '@']) => rest,
        _ => text,
    }
}

/// A table with a column of addresses, named "Address", "URL" or "Link".
fn from_csv(text: &str) -> Option<Vec<Listed>> {
    let mut lines = text.lines().filter(|l| !l.trim().is_empty());
    let header: Vec<String> = fields(lines.next()?)
        .iter()
        .map(|h| h.trim().to_ascii_lowercase())
        .collect();
    let column = |names: &[&str]| header.iter().position(|h| names.contains(&h.as_str()));
    let url = column(&["address", "url", "link"])?;
    let name = column(&["name", "file name", "filename"]);
    Some(
        lines
            .filter_map(|line| {
                let row = fields(line);
                Some(Listed {
                    url: row.get(url)?.trim().to_string(),
                    file_name: name
                        .and_then(|n| row.get(n))
                        .map(|n| unguarded(n).to_string())
                        .filter(|n| !n.is_empty()),
                    ..Default::default()
                })
            })
            .collect(),
    )
}

/// Plain text or HTML: every address in it. An aria2 input file's indented `out=` and
/// `referer=` lines belong to the address above them.
fn from_lines(text: &str) -> Vec<Listed> {
    let mut out: Vec<Listed> = Vec::new();
    // Whether the last line with an address is the one aria2 options would follow.
    let mut under = false;
    for line in text.lines() {
        if under
            && line.starts_with([' ', '\t'])
            && let Some((key, value)) = line.trim().split_once('=')
            && let Some(last) = out.last_mut()
        {
            match key {
                "out" => last.file_name = Some(value.to_string()),
                "referer" => last.referer = Some(value.to_string()),
                _ => {}
            }
            continue;
        }
        // aria2 lists mirrors of one file on one line, separated by tabs: the first is taken.
        let tabbed = line.contains('\t') && is_address(line.trim());
        let mut any = false;
        for url in addresses(line) {
            out.push(Listed {
                url: url.to_string(),
                ..Default::default()
            });
            any = true;
            if tabbed {
                break;
            }
        }
        under = any;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Status;

    fn urls(found: &[Listed]) -> Vec<&str> {
        found.iter().map(|l| l.url.as_str()).collect()
    }

    fn item() -> DownloadItem {
        DownloadItem {
            url: "https://me:secret@ex.com/a.zip".into(),
            file_name: "=cmd|' /C calc'!A0.zip".into(),
            save_dir: PathBuf::from(r"C:\Downloads, more"),
            size: Some(10),
            status: Status::Completed,
            category: "compressed".into(),
            added_at: 0,
            ..Default::default()
        }
    }

    #[test]
    fn exports_carry_no_password_and_no_formulas() {
        let item = item();
        let csv = to_csv(&[&item]);
        assert!(csv.starts_with('\u{feff}'));
        assert!(!csv.contains("secret"), "{csv}");
        assert!(csv.contains("\r\n'=cmd|' /C calc'!A0.zip,"), "{csv}");
        assert!(csv.contains("\"C:\\Downloads, more\""), "{csv}");
        let json = to_json(&[&item]).unwrap();
        assert!(!json.contains("secret"));
        // What this app writes, it reads back.
        assert_eq!(urls(&parse(&json)), ["https://me@ex.com/a.zip"]);
        let back = parse(&csv);
        assert_eq!(urls(&back), ["https://me@ex.com/a.zip"]);
        assert_eq!(back[0].file_name.as_deref(), Some("=cmd|' /C calc'!A0.zip"));
    }

    #[test]
    fn idm_exports() {
        let text = "<\r\nhttps://ex.com/a.zip\r\nreferer: https://ex.com/page\r\ncookie: a=1\r\n>\r\n\
                    <\r\nhttp://ex.com/b.iso\r\n>\r\n";
        let found = parse(text);
        assert_eq!(
            urls(&found),
            ["https://ex.com/a.zip", "http://ex.com/b.iso"]
        );
        assert_eq!(found[0].referer.as_deref(), Some("https://ex.com/page"));
        assert_eq!(found[1].referer, None);
    }

    #[test]
    fn text_html_aria2_and_csv_lists() {
        let text = "https://ex.com/a.zip\n\nname | https://ex.com/b.zip, and (https://ex.com/c.zip).\n\
                    <a href=\"https://ex.com/d.zip\">d</a>\nnot a link\nhttps://ex.com/a.zip\n";
        assert_eq!(
            urls(&parse(text)),
            [
                "https://ex.com/a.zip",
                "https://ex.com/b.zip",
                "https://ex.com/c.zip",
                "https://ex.com/d.zip"
            ]
        );

        let aria2 = "https://one.ex/a.iso\thttps://two.ex/a.iso\n  out=linux.iso\n  referer=https://ex.com/\n";
        let found = parse(aria2);
        assert_eq!(urls(&found), ["https://one.ex/a.iso"]);
        assert_eq!(found[0].file_name.as_deref(), Some("linux.iso"));
        assert_eq!(found[0].referer.as_deref(), Some("https://ex.com/"));

        let csv = "URL,Filename,Size\n\"https://ex.com/a,b.zip\",\"my \"\"file\"\".zip\",3\n";
        let found = parse(csv);
        assert_eq!(urls(&found), ["https://ex.com/a,b.zip"]);
        assert_eq!(found[0].file_name.as_deref(), Some("my \"file\".zip"));
    }
}
