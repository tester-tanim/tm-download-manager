//! Remembers where the main window, the mini window and the drop zone were, and puts them back:
//! only on a screen that is still there.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewWindow, Window};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
struct Place {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

/// This much of a window has to be on a screen for it to be put back there.
const VISIBLE: i64 = 60;

#[derive(Default)]
pub struct Places(Mutex<BTreeMap<String, Place>>);

fn file() -> PathBuf {
    tm_core::paths::data_dir().join("windows.json")
}

fn remembered(label: &str) -> bool {
    matches!(label, "main" | "mini-panel" | "drop-panel")
}

impl Places {
    pub fn load() -> Self {
        let places = std::fs::read(file())
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Self(Mutex::new(places))
    }

    /// Notes where `window` is now. A minimized window keeps its last place, a maximized one the
    /// size it had before.
    pub fn note(&self, window: &Window) {
        if !remembered(window.label()) || window.is_minimized().unwrap_or(false) {
            return;
        }
        let maximized = window.is_maximized().unwrap_or(false);
        let mut places = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if maximized && let Some(place) = places.get_mut(window.label()) {
            place.maximized = true;
            return;
        }
        let (Ok(at), Ok(size)) = (window.outer_position(), window.inner_size()) else {
            return;
        };
        if size.width == 0 || size.height == 0 {
            return;
        }
        places.insert(
            window.label().to_string(),
            Place {
                x: at.x,
                y: at.y,
                width: size.width,
                height: size.height,
                maximized,
            },
        );
    }

    pub fn save(&self) {
        let places = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let written = serde_json::to_vec_pretty(&*places)
            .map_err(std::io::Error::other)
            .and_then(|json| std::fs::write(file(), json));
        if let Err(e) = written {
            tracing::warn!("window places: {e}");
        }
    }

    pub fn restore(&self, window: &WebviewWindow) {
        let place = {
            let places = self.0.lock().unwrap_or_else(|e| e.into_inner());
            places.get(window.label()).copied()
        };
        let Some(place) = place else { return };
        let screens: Vec<(i64, i64, i64, i64)> = window
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .map(|m| {
                let (at, size) = (m.position(), m.size());
                (
                    i64::from(at.x),
                    i64::from(at.y),
                    i64::from(size.width),
                    i64::from(size.height),
                )
            })
            .collect();
        if !on_a_screen(place, &screens) {
            return;
        }
        // The position first: the size is in pixels of the screen the window is on.
        let _ = window.set_position(PhysicalPosition::new(place.x, place.y));
        let _ = window.set_size(PhysicalSize::new(place.width, place.height));
        if place.maximized {
            let _ = window.maximize();
        }
    }
}

/// Whether enough of the top of `p`, where a window is held, is on one of `screens`
/// (x, y, width, height).
fn on_a_screen(p: Place, screens: &[(i64, i64, i64, i64)]) -> bool {
    let (x, y) = (i64::from(p.x), i64::from(p.y));
    let width = i64::from(p.width);
    let need = VISIBLE.min(width);
    screens.iter().any(|&(sx, sy, sw, sh)| {
        let across = (x + width).min(sx + sw) - x.max(sx);
        // Maximized windows start a few pixels above their screen.
        across >= need && y >= sy - 20 && y <= sy + sh - VISIBLE
    })
}

/// Notes a move or a new size of `window`.
pub fn note(window: &Window) {
    if let Some(places) = window.app_handle().try_state::<Places>() {
        places.note(window);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_returns_only_to_a_screen_that_is_there() {
        let at = |x, y| Place {
            x,
            y,
            width: 1000,
            height: 700,
            maximized: false,
        };
        let one = [(0, 0, 1920, 1080)];
        let two = [(0, 0, 1920, 1080), (1920, 0, 1920, 1080)];
        assert!(on_a_screen(at(100, 100), &one));
        assert!(on_a_screen(at(-8, -8), &one));
        assert!(on_a_screen(at(2000, 50), &two));
        // The second screen was unplugged.
        assert!(!on_a_screen(at(2000, 50), &one));
        assert!(!on_a_screen(at(100, 1070), &one));
        assert!(!on_a_screen(at(-980, 100), &one));
        assert!(!on_a_screen(at(100, 100), &[]));
    }
}
