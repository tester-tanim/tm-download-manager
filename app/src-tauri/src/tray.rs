//! The notification area icon: its menu, and a different picture while downloading.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};
use tm_core::manager::Core;

use crate::texts::text;
use crate::windows::View;

pub const TRAY_ID: &str = "tmdm";
const IDLE: &[u8] = include_bytes!("../icons/tray-idle.png");
const BUSY: &[u8] = include_bytes!("../icons/tray-busy.png");

static BUSY_SHOWN: AtomicBool = AtomicBool::new(false);

fn menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let item = |id: &str, key: &str| MenuItem::with_id(app, id, text(key), true, None::<&str>);
    Menu::with_items(
        app,
        &[
            &item("show", "shell.open")?,
            &item("add", "shell.addUrl")?,
            &PredefinedMenuItem::separator(app)?,
            &item("resume_all", "shell.resumeAll")?,
            &item("pause_all", "shell.pauseAll")?,
            &PredefinedMenuItem::separator(app)?,
            &item("mini", "shell.mini")?,
            &item("drop", "shell.dropZone")?,
            &item("lock", "shell.lock")?,
            &PredefinedMenuItem::separator(app)?,
            &item("quit", "shell.exit")?,
        ],
    )
}

/// The menu again, in the language the interface has now.
pub fn translate(app: &AppHandle) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    if let Err(e) = menu(app).and_then(|m| tray.set_menu(Some(m))) {
        tracing::warn!("tray menu: {e}");
    }
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(Image::from_bytes(IDLE)?)
        .tooltip("TM Download Manager")
        .menu(&menu(app)?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => crate::windows::show_main(app),
            "add" => {
                crate::windows::show_main(app);
                let _ = app.emit_to("main", "add-url", ());
            }
            "resume_all" => app.state::<Core>().resume_all(),
            "pause_all" => app.state::<Core>().pause_all(),
            "mini" => crate::windows::toggle(app, View::Mini),
            "drop" => crate::windows::toggle(app, View::Drop),
            "lock" => crate::lock::lock(app),
            "quit" => crate::quit(app.clone()),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                crate::windows::show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

/// Shows the downloading picture while anything runs.
pub fn refresh(app: &AppHandle) {
    let active = app.state::<Core>().active_count();
    let busy = active > 0;
    if BUSY_SHOWN.swap(busy, Ordering::SeqCst) == busy {
        return;
    }
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    if let Ok(icon) = Image::from_bytes(if busy { BUSY } else { IDLE }) {
        let _ = tray.set_icon(Some(icon));
    }
    let tip = if busy {
        text("shell.downloading").replace("{count}", &active.to_string())
    } else {
        "TM Download Manager".to_string()
    };
    let _ = tray.set_tooltip(Some(tip));
}
