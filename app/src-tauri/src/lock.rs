//! The app password: while the app is locked, the main window only gets to unlock it.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tm_core::manager::Core;

static LOCKED: AtomicBool = AtomicBool::new(false);

/// What a locked window may still ask for.
const ALLOWED: &[&str] = &["lock_state", "unlock", "close_window", "set_shell_texts"];

/// Whether the window `label` may use `command` now. The small windows of a download the browser
/// sent keep working; the list, the mini window, the details and the progress don't.
pub fn allows(label: &str, command: &str) -> bool {
    let guarded = label == "main" || shows_downloads(label);
    !(LOCKED.load(Ordering::SeqCst) && guarded) || ALLOWED.contains(&command)
}

/// The small windows that show what is in the list: they close when the app is locked.
fn shows_downloads(label: &str) -> bool {
    ["mini-", "details-", "progress-"]
        .iter()
        .any(|kind| label.starts_with(kind))
}

pub fn locked() -> bool {
    LOCKED.load(Ordering::SeqCst)
}

/// Locks the app if it has a password.
pub fn lock(app: &AppHandle) {
    if !app.state::<Core>().has_password() {
        return;
    }
    LOCKED.store(true, Ordering::SeqCst);
    for (label, window) in app.webview_windows() {
        if shows_downloads(&label) {
            let _ = window.destroy();
        }
    }
    let _ = app.emit("locked", true);
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockState {
    has_password: bool,
    locked: bool,
}

#[tauri::command]
pub async fn lock_state(core: State<'_, Core>) -> Result<LockState, String> {
    Ok(LockState {
        has_password: core.has_password(),
        locked: locked(),
    })
}

#[tauri::command]
pub async fn lock_now(app: AppHandle) -> Result<(), String> {
    lock(&app);
    Ok(())
}

/// Opens the app again; `false` when the password is wrong.
#[tauri::command]
pub async fn unlock(
    app: AppHandle,
    core: State<'_, Core>,
    password: String,
) -> Result<bool, String> {
    let core = core.inner().clone();
    let fits = tauri::async_runtime::spawn_blocking(move || core.check_password(&password))
        .await
        .map_err(|e| e.to_string())?;
    if fits {
        LOCKED.store(false, Ordering::SeqCst);
        let _ = app.emit("locked", false);
    }
    Ok(fits)
}

#[tauri::command]
pub async fn set_password(
    core: State<'_, Core>,
    window: WebviewWindow,
    current: String,
    new: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only from the main window".into());
    }
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || core.set_password(&current, &new))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("{e:#}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_locked_app_answers_only_what_opens_it() {
        assert!(allows("main", "bootstrap"));
        LOCKED.store(true, Ordering::SeqCst);
        assert!(!allows("main", "bootstrap"));
        assert!(!allows("mini-panel", "pause_all"));
        assert!(!allows("details-1", "item_details"));
        assert!(!allows("progress-1", "item_details"));
        assert!(allows("main", "unlock"));
        assert!(allows("capture-1", "confirm_capture"));
        LOCKED.store(false, Ordering::SeqCst);
    }
}
