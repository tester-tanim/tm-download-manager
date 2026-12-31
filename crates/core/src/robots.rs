//! robots.txt as RFC 9309 reads it: the group naming this crawler (else `*`), and of its rules
//! the longest one that matches, `Allow` winning a tie.

use url::Url;

/// The names TM Download Manager answers to in robots.txt.
const AGENTS: [&str; 3] = ["tmdm", "tm-download-manager", "tmdownloadmanager"];

/// How much of a robots.txt is read (RFC 9309 asks for at least 500 KiB).
pub(crate) const MAX_BYTES: usize = 500 * 1024;

#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Rules {
    rules: Vec<(bool, String)>,
}

impl Rules {
    /// Nothing may be fetched: what an unreachable robots.txt means.
    pub(crate) fn nothing() -> Self {
        Self {
            rules: vec![(false, "/".into())],
        }
    }

    pub(crate) fn parse(text: &str) -> Self {
        let mut ours = Vec::new();
        let mut anyone = Vec::new();
        let mut named = false;
        // Which of the two lists the rules of the current group go to.
        let (mut to_ours, mut to_anyone) = (false, false);
        // Consecutive `User-agent` lines make one group.
        let mut naming = false;
        for line in text.lines() {
            let line = line.split('#').next().unwrap_or("");
            let Some((key, value)) = line.split_once(':') else {
                continue;
            };
            let (key, value) = (key.trim().to_ascii_lowercase(), value.trim());
            match key.as_str() {
                "user-agent" => {
                    if !naming {
                        (to_ours, to_anyone) = (false, false);
                        naming = true;
                    }
                    if value == "*" {
                        to_anyone = true;
                    } else if is_us(value) {
                        to_ours = true;
                        named = true;
                    }
                }
                "allow" | "disallow" => {
                    naming = false;
                    // An empty pattern rules nothing out.
                    if value.is_empty() {
                        continue;
                    }
                    let rule = (key == "allow", normalized(value));
                    if to_ours {
                        ours.push(rule.clone());
                    }
                    if to_anyone {
                        anyone.push(rule);
                    }
                }
                // Sitemap and other lines don't end a group.
                _ => {}
            }
        }
        Self {
            rules: if named { ours } else { anyone },
        }
    }

    /// Whether `url` may be fetched.
    pub(crate) fn allows(&self, url: &Url) -> bool {
        let mut path = url.path().to_string();
        if let Some(query) = url.query() {
            path.push('?');
            path.push_str(query);
        }
        let path = normalized(&path);
        if path == "/robots.txt" {
            return true;
        }
        self.rules
            .iter()
            .filter(|(_, pattern)| matches(pattern, &path))
            // The longest pattern; of equally long ones `true` (Allow) sorts last.
            .max_by_key(|(allow, pattern)| (pattern.len(), *allow))
            .is_none_or(|(allow, _)| *allow)
    }
}

/// `User-agent: tmdm/1.0` names us too: only the leading product token counts.
fn is_us(value: &str) -> bool {
    let token: String = value
        .chars()
        .take_while(|c| c.is_ascii_alphabetic() || matches!(c, '-' | '_'))
        .collect();
    AGENTS.iter().any(|a| token.eq_ignore_ascii_case(a))
}

/// One spelling for both sides of a comparison (RFC 9309 §2.2.2): bytes outside ASCII
/// percent-encoded, needless encodings of plain characters undone, hex digits in upper case.
fn normalized(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        let encoded = (b == b'%')
            .then(|| bytes.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| std::str::from_utf8(h).ok())
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        if let Some(v) = encoded {
            if v.is_ascii_alphanumeric() || matches!(v, b'-' | b'.' | b'_' | b'~') {
                out.push(v as char);
            } else {
                out.push_str(&format!("%{v:02X}"));
            }
            i += 3;
            continue;
        }
        if b.is_ascii() {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
        i += 1;
    }
    out
}

/// Whether `path` starts with what `pattern` describes: `*` is any run of characters, a final
/// `$` means the path ends there.
fn matches(pattern: &str, path: &str) -> bool {
    let (pattern, to_end) = match pattern.strip_suffix('$') {
        Some(p) => (p, true),
        None => (pattern, false),
    };
    let mut parts = pattern.split('*');
    let first = parts.next().unwrap_or("");
    if !path.starts_with(first) {
        return false;
    }
    let mut at = first.len();
    let mut rest = parts.peekable();
    while let Some(part) = rest.next() {
        if to_end && rest.peek().is_none() {
            return path.len() >= at + part.len() && path.ends_with(part);
        }
        match path[at..].find(part) {
            Some(found) => at += found + part.len(),
            None => return false,
        }
    }
    !to_end || at == path.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn allows(robots: &str, path: &str) -> bool {
        Rules::parse(robots).allows(&Url::parse(&format!("https://ex.com{path}")).unwrap())
    }

    #[test]
    fn the_group_naming_us_wins_over_the_one_for_anyone() {
        let robots = "User-agent: *\nDisallow: /\n\nUser-agent: TMDM/1.0\nUser-agent: other\n\
                      Disallow: /private\n";
        assert!(allows(robots, "/files/a.zip"));
        assert!(!allows(robots, "/private/a.zip"));
        assert!(!allows("User-agent: *\nDisallow: /\n", "/files/a.zip"));
        assert!(allows(
            "User-agent: googlebot\nDisallow: /\n",
            "/files/a.zip"
        ));
    }

    #[test]
    fn the_longest_rule_wins_and_allow_wins_a_tie() {
        let robots =
            "User-agent: *\nDisallow: /dir\nAllow: /dir/open\nDisallow: /same\nAllow: /same\n";
        assert!(!allows(robots, "/dir/a"));
        assert!(allows(robots, "/dir/open/a"));
        assert!(allows(robots, "/same/a"));
    }

    #[test]
    fn stars_ends_queries_and_encodings() {
        let robots = "User-agent: *\nDisallow: /*.php$\nDisallow: /a*/private\n\
                      Disallow: /search?q=\nDisallow: /caf%c3%a9\nDisallow: /%7Ejoe\n";
        assert!(!allows(robots, "/x/index.php"));
        assert!(allows(robots, "/x/index.php?page=2"));
        assert!(!allows(robots, "/abc/def/private/x"));
        assert!(allows(robots, "/abc"));
        assert!(!allows(robots, "/search?q=zip"));
        assert!(allows(robots, "/search?page=1"));
        assert!(!allows(robots, "/café"));
        assert!(!allows(robots, "/~joe/a"));
        assert!(allows(robots, "/robots.txt"));
    }

    #[test]
    fn empty_and_unknown_lines_change_nothing() {
        let robots = "# hi\nUser-agent: *\nSitemap: https://ex.com/s.xml\nDisallow:\nCrawl-delay: 3\n\
                      Disallow: /no # comment\n";
        assert!(allows(robots, "/yes"));
        assert!(!allows(robots, "/no/x"));
        assert!(allows("", "/anything"));
        assert!(!Rules::nothing().allows(&Url::parse("https://ex.com/a").unwrap()));
    }
}
