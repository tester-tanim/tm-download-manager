//! Browser integration: registering the native messaging host, and what state it is in.

use std::path::PathBuf;

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tm_core::manager::Core;
use tm_native_host::registration::{self, Browser, BrowserStatus, Locations, RegisterOptions};

/// How recently the extension must have spoken to count as connected (it says hello every few
/// minutes while its browser runs).
const CONNECTED_MS: i64 = 10 * 60 * 1000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Integration {
    host_found: bool,
    host_path: PathBuf,
    browsers: Vec<BrowserStatus>,
    extension_folder: Option<PathBuf>,
    connected: bool,
    extension_version: Option<String>,
    extension_outdated: bool,
}

/// The host is installed next to the app.
fn host_path() -> PathBuf {
    let exe = std::env::current_exe().unwrap_or_default();
    exe.with_file_name("tmdm-native-host.exe")
}

/// The folder to pick with the browser's "Load unpacked": shipped with the app, or the build
/// output of a development checkout.
fn extension_folder(app: &AppHandle) -> Option<PathBuf> {
    let shipped = app.path().resource_dir().ok()?.join("extension");
    if shipped.is_dir() {
        return Some(shipped);
    }
    if !cfg!(debug_assertions) {
        return None;
    }
    let built = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()?
        .parent()?
        .join("extension")
        .join("build");
    built.is_dir().then_some(built)
}

fn browsers() -> Vec<BrowserStatus> {
    registration::status(&Browser::ALL, &host_path(), &Locations::default())
}

pub fn status(app: &AppHandle, core: &Core) -> Integration {
    let now = chrono_ms();
    let host = host_path();
    Integration {
        host_found: host.is_file(),
        host_path: host,
        browsers: browsers().into_iter().filter(|b| b.installed).collect(),
        extension_folder: extension_folder(app),
        connected: core
            .extension_last_seen()
            .is_some_and(|seen| now - seen < CONNECTED_MS),
        extension_version: core.extension_version(),
        extension_outdated: core.extension_outdated(),
    }
}

fn chrono_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// Registers the host for every browser found on this computer. Safe to repeat; also what
/// "Repair integration" does.
pub fn register() -> Result<(), String> {
    let host = host_path();
    if !host.is_file() {
        return Err(format!("The browser bridge is missing: {}", host.display()));
    }
    let found: Vec<Browser> = browsers()
        .into_iter()
        .filter(|b| b.installed)
        .map(|b| b.browser)
        .collect();
    // An empty list would mean "all of them".
    if found.is_empty() {
        return Ok(());
    }
    let options = RegisterOptions {
        browsers: found,
        ..RegisterOptions::new(host)
    };
    registration::register(&options)
        .map(|_| ())
        .map_err(|e| e.to_string())
}
