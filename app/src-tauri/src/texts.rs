//! The shell's own words (tray, notifications, window titles) in the interface's language. The
//! main window sends them once it has loaded its language; until then they are English.

use std::collections::HashMap;
use std::sync::{LazyLock, RwLock};

const ENGLISH: &[(&str, &str)] = &[
    ("shell.open", "Open TM Download Manager"),
    ("shell.addUrl", "Add URL…"),
    ("shell.resumeAll", "Resume all"),
    ("shell.pauseAll", "Pause all"),
    ("shell.mini", "Mini window"),
    ("shell.dropZone", "Drop zone"),
    ("shell.lock", "Lock"),
    ("shell.exit", "Exit"),
    (
        "shell.downloading",
        "TM Download Manager: {count} downloading",
    ),
    ("shell.complete", "Download complete"),
    ("shell.failed", "Download failed"),
    ("shell.capture", "Download file"),
    ("shell.details", "Download details"),
    ("shell.progress", "Downloading"),
    ("shell.batch", "Download all"),
    ("shell.video", "Download video"),
];

static CURRENT: LazyLock<RwLock<HashMap<String, String>>> = LazyLock::new(RwLock::default);

/// The text of `key` in the interface's language.
pub fn text(key: &str) -> String {
    let current = CURRENT.read().unwrap_or_else(|e| e.into_inner());
    if let Some(t) = current.get(key) {
        return t.clone();
    }
    ENGLISH
        .iter()
        .find(|(k, _)| *k == key)
        .map_or(key, |(_, t)| t)
        .to_string()
}

/// Takes the known texts from `texts`.
pub fn set(mut texts: HashMap<String, String>) {
    texts.retain(|k, v| !v.trim().is_empty() && ENGLISH.iter().any(|(known, _)| known == k));
    *CURRENT.write().unwrap_or_else(|e| e.into_inner()) = texts;
}
