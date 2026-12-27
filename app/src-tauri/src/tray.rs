//! The notification area icon: its menu, and a different picture while downloading.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};
use tm_core::manager::Core;

pub const TRAY_ID: &str = "tmdm";
const IDLE: &[u8] = include_bytes!("../icons/tray-idle.png");
const BUSY: &[u8] = include_bytes!("../icons/tray-busy.png");

static BUSY_SHOWN: AtomicBool = AtomicBool::new(false);

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let menu = Menu::with_items(
        app,
        &[
            &item("show", "Open TM Download Manager")?,
            &item("add", "Add URL…")?,
            &PredefinedMenuItem::separator(app)?,
            &item("resume_all", "Resume all")?,
            &item("pause_all", "Pause all")?,
            &PredefinedMenuItem::separator(app)?,
            &item("quit", "Exit")?,
        ],
    )?;
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(Image::from_bytes(IDLE)?)
        .tooltip("TM Download Manager")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => crate::windows::show_main(app),
            "add" => {
                crate::windows::show_main(app);
                let _ = app.emit_to("main", "add-url", ());
            }
            "resume_all" => app.state::<Core>().resume_all(),
            "pause_all" => app.state::<Core>().pause_all(),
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
        format!("TM Download Manager — downloading ({active})")
    } else {
        "TM Download Manager".to_string()
    };
    let _ = tray.set_tooltip(Some(tip));
}
