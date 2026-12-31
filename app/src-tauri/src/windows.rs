//! The main window and the small ones opened for a download.

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum View {
    /// The "Download file" dialog of a pending capture.
    Capture,
    Details,
    Complete,
    /// The list of links "Download all" found on a page.
    Batch,
    /// Quality, format and options for a video page or playlist.
    Video,
    /// The countdown before a queue's finish action (shut down, sleep, …), with "Cancel".
    Countdown,
}

impl View {
    fn name(self) -> &'static str {
        match self {
            View::Capture => "capture",
            View::Details => "details",
            View::Complete => "complete",
            View::Batch => "batch",
            View::Video => "video",
            View::Countdown => "countdown",
        }
    }

    fn title(self) -> &'static str {
        match self {
            View::Capture => "Download file",
            View::Details => "Download details",
            View::Complete => "Download complete",
            View::Batch => "Download all",
            View::Video => "Download video",
            View::Countdown => "TM Download Manager",
        }
    }

    fn size(self) -> (f64, f64) {
        match self {
            View::Capture => (600.0, 430.0),
            View::Details => (640.0, 560.0),
            View::Complete => (460.0, 210.0),
            View::Batch => (720.0, 560.0),
            View::Video => (680.0, 660.0),
            View::Countdown => (440.0, 190.0),
        }
    }
}

pub fn label(view: View, id: &str) -> String {
    let id: String = id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    format!("{}-{id}", view.name())
}

/// The id in a window label made by [`label`].
pub fn id_of(view: View, label: &str) -> Option<&str> {
    label.strip_prefix(view.name())?.strip_prefix('-')
}

pub fn open(app: &AppHandle, view: View, id: &str) -> tauri::Result<()> {
    let label = label(view, id);
    if let Some(window) = app.get_webview_window(&label) {
        window.show()?;
        window.set_focus()?;
        return Ok(());
    }
    // The page reads which view it is from this, set before any of its scripts run.
    let route = serde_json::json!({"view": view.name(), "id": id});
    let (width, height) = view.size();
    WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .initialization_script(format!("window.__TMDM_ROUTE__ = {route};"))
        .title(view.title())
        .inner_size(width, height)
        .min_inner_size(400.0, 180.0)
        .center()
        .maximizable(false)
        // The countdown must be seen before it runs out.
        .always_on_top(view == View::Countdown)
        .disable_drag_drop_handler()
        .focused(true)
        .build()?;
    Ok(())
}

pub fn show_main(app: &AppHandle) {
    let Some(main) = app.get_webview_window("main") else {
        return;
    };
    let _ = main.show();
    let _ = main.unminimize();
    let _ = main.set_focus();
}
