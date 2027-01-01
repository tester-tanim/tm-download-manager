//! The main window and the small ones opened for a download.

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tm_core::manager::Core;

use crate::placement::Places;
use crate::texts::text;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum View {
    /// The "Download file" dialog of a pending capture.
    Capture,
    Details,
    /// Opens by itself when a download starts, if the settings ask for it.
    Progress,
    Complete,
    /// The list of links "Download all" found on a page.
    Batch,
    /// Quality, format and options for a video page or playlist.
    Video,
    /// The countdown before a queue's finish action (shut down, sleep, …), with "Cancel".
    Countdown,
    /// The running downloads in a small window that stays on top.
    Mini,
    /// A small square that stays on top and takes dropped links.
    Drop,
}

/// The id of the mini window and the drop zone: there is one of each.
const PANEL: &str = "panel";

impl View {
    fn name(self) -> &'static str {
        match self {
            View::Capture => "capture",
            View::Details => "details",
            View::Progress => "progress",
            View::Complete => "complete",
            View::Batch => "batch",
            View::Video => "video",
            View::Countdown => "countdown",
            View::Mini => "mini",
            View::Drop => "drop",
        }
    }

    fn title(self) -> String {
        text(match self {
            View::Capture => "shell.capture",
            View::Details => "shell.details",
            View::Progress => "shell.progress",
            View::Complete => "shell.complete",
            View::Batch => "shell.batch",
            View::Video => "shell.video",
            View::Mini => "shell.mini",
            View::Drop => "shell.dropZone",
            View::Countdown => return "TM Download Manager".into(),
        })
    }

    /// Small, without a frame, over the other windows.
    fn is_panel(self) -> bool {
        matches!(self, View::Mini | View::Drop)
    }

    fn size(self) -> (f64, f64) {
        match self {
            View::Capture => (600.0, 470.0),
            View::Details => (640.0, 560.0),
            View::Progress => (560.0, 330.0),
            View::Complete => (460.0, 300.0),
            View::Batch => (720.0, 560.0),
            View::Video => (680.0, 660.0),
            View::Countdown => (440.0, 190.0),
            View::Mini => (330.0, 210.0),
            View::Drop => (92.0, 92.0),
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
    // The page is enlarged by the interface size, and the window with it, as far as the screen
    // allows. A panel's place is remembered in pixels, so its zoom doesn't change its size.
    let zoom = app.state::<Core>().settings().appearance.ui_zoom();
    let (width, height) = if view.is_panel() {
        (width, height)
    } else {
        let (most_width, most_height) = screen(app).unwrap_or((f64::MAX, f64::MAX));
        (
            (width * zoom).min(most_width),
            (height * zoom).min(most_height),
        )
    };
    let (least_width, least_height) = match view {
        View::Mini => (240.0, 110.0),
        View::Drop => (92.0, 92.0),
        _ => (400.0, 180.0),
    };
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .initialization_script(format!("window.__TMDM_ROUTE__ = {route};"))
        .title(view.title())
        .inner_size(width, height)
        .min_inner_size(least_width, least_height)
        .center()
        .maximizable(false)
        // The countdown must be seen before it runs out.
        .always_on_top(view == View::Countdown || view.is_panel())
        .decorations(!view.is_panel())
        .skip_taskbar(view.is_panel())
        .resizable(view != View::Drop)
        .visible(!view.is_panel())
        .disable_drag_drop_handler()
        // It comes up by itself: what is being typed elsewhere stays there.
        .focused(view != View::Progress)
        .build()?;
    let _ = window.set_zoom(zoom);
    if view.is_panel() {
        app.state::<Places>().restore(&window);
        window.show()?;
    }
    Ok(())
}

/// The space for a window on the main screen, without its frame.
fn screen(app: &AppHandle) -> Option<(f64, f64)> {
    let monitor = app.primary_monitor().ok()??;
    let size = monitor
        .work_area()
        .size
        .to_logical::<f64>(monitor.scale_factor());
    Some((size.width - 20.0, size.height - 40.0))
}

/// Opens the mini window or the drop zone, or closes it when it is open.
pub fn toggle(app: &AppHandle, view: View) {
    if view == View::Mini && crate::lock::locked() {
        return show_main(app);
    }
    if let Some(window) = app.get_webview_window(&label(view, PANEL)) {
        let _ = window.close();
        return;
    }
    // Windows are made off the main thread: on it, WebView2 would wait for itself.
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = open(&app, view, PANEL) {
            tracing::warn!("panel: {e}");
        }
    });
}

/// How many windows of this kind are open.
pub fn count(app: &AppHandle, view: View) -> usize {
    app.webview_windows()
        .keys()
        .filter(|label| id_of(view, label).is_some())
        .count()
}

pub fn close(app: &AppHandle, view: View, id: &str) {
    if let Some(window) = app.get_webview_window(&label(view, id)) {
        let _ = window.destroy();
    }
}

pub fn show_main(app: &AppHandle) {
    let Some(main) = app.get_webview_window("main") else {
        return;
    };
    let _ = main.show();
    let _ = main.unminimize();
    let _ = main.set_focus();
}
