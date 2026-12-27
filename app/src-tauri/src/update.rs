//! Updates from the app's GitHub releases: look for a newer one, download it (its signature is
//! checked against the public key in tauri.conf.json), install it and start again.

use std::path::Path;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Error, Update, Updater, UpdaterExt};
use tm_core::manager::{Core, ProxyRoute};

/// The releases page, for people who install by hand. The updater reads `latest.json` from the
/// address in tauri.conf.json.
pub const RELEASES: &str = "https://github.com/tester-tanim/tm-download-manager/releases/latest";

/// Left in the data folder across the restart that installs an update.
const MARKER: &str = "update-installed.json";

/// The first check after start, and how often after that.
const FIRST_CHECK: Duration = Duration::from_secs(20);
const EVERY: Duration = Duration::from_secs(6 * 60 * 60);
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
/// Longest a download may go without receiving anything.
const STALLED: Duration = Duration::from_secs(60);

/// What the windows show about updates (the "update" event).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum UpdateStatus {
    #[default]
    Idle,
    Checking,
    UpToDate,
    #[serde(rename_all = "camelCase")]
    Available {
        version: String,
        notes: String,
        /// Portable copies are updated by hand.
        can_install: bool,
    },
    Downloading {
        version: String,
        received: u64,
        total: Option<u64>,
    },
    Ready {
        version: String,
        notes: String,
    },
    Installing {
        version: String,
    },
    Failed {
        message: String,
    },
}

impl UpdateStatus {
    fn busy(&self) -> bool {
        matches!(
            self,
            Self::Checking | Self::Downloading { .. } | Self::Installing { .. }
        )
    }
}

#[derive(Default)]
struct Inner {
    status: UpdateStatus,
    /// The newer release the last check found, and its installer once downloaded.
    found: Option<Update>,
    installer: Option<Vec<u8>>,
    /// The version a notification was shown for.
    told: Option<String>,
}

#[derive(Default)]
pub struct Updates(Mutex<Inner>);

fn lock(app: &AppHandle) -> MutexGuard<'_, Inner> {
    let updates = app.state::<Updates>().inner();
    updates.0.lock().unwrap_or_else(PoisonError::into_inner)
}

pub fn status(app: &AppHandle) -> UpdateStatus {
    lock(app).status.clone()
}

fn emit(app: &AppHandle) {
    let status = status(app);
    if let Err(e) = app.emit("update", status) {
        tracing::warn!("update event: {e}");
    }
}

fn set(app: &AppHandle, status: UpdateStatus) {
    lock(app).status = status;
    emit(app);
}

fn updater(app: &AppHandle) -> Result<Updater, String> {
    let route = app.state::<Core>().proxy_route(RELEASES);
    // Set on the HTTP client itself: the updater's own `proxy` writes the address, password
    // included, to its log.
    let via = match &route {
        ProxyRoute::Via(url) => Some(
            reqwest::Proxy::all(url).map_err(|_| "The proxy address is not valid".to_string())?,
        ),
        _ => None,
    };
    let mut builder = app.updater_builder().configure_client(move |client| {
        let client = client.read_timeout(STALLED);
        match &via {
            Some(proxy) => client.proxy(proxy.clone()),
            None => client,
        }
    });
    if route == ProxyRoute::Direct {
        builder = builder.no_proxy();
    }
    // Development builds can be pointed at a local test server.
    #[cfg(debug_assertions)]
    if let Ok(url) = std::env::var("TMDM_UPDATE_ENDPOINT") {
        let url = url
            .parse()
            .map_err(|e| format!("TMDM_UPDATE_ENDPOINT: {e}"))?;
        builder = builder.endpoints(vec![url]).map_err(|e| e.to_string())?;
    }
    builder.build().map_err(|e| e.to_string())
}

async fn find(app: &AppHandle) -> Result<Option<Update>, String> {
    let updater = updater(app)?;
    match tokio::time::timeout(CHECK_TIMEOUT, updater.check()).await {
        Ok(Ok(found)) => Ok(found),
        Ok(Err(Error::ReleaseNotFound)) => {
            Err("No update information was found. There may be no release yet.".into())
        }
        Ok(Err(e)) => Err(format!("Could not check for updates: {e}")),
        Err(_) => Err("The update server did not answer in time".into()),
    }
}

/// Looks for a newer release. A `quiet` check is one nobody asked for: it only speaks up when it
/// finds one.
pub async fn check(app: &AppHandle, quiet: bool) {
    {
        let mut inner = lock(app);
        if inner.status.busy() {
            return;
        }
        if !quiet {
            inner.status = UpdateStatus::Checking;
        }
    }
    if !quiet {
        emit(app);
    }
    let found = find(app).await;
    let mut tell = None;
    {
        let mut inner = lock(app);
        // A download started while this check ran: leave it alone.
        if quiet && inner.status.busy() {
            return;
        }
        match found {
            Ok(Some(update)) => {
                let version = update.version.clone();
                let notes = update.body.clone().unwrap_or_default();
                let downloaded = inner.installer.is_some()
                    && inner
                        .found
                        .as_ref()
                        .is_some_and(|f| f.signature == update.signature);
                if downloaded {
                    inner.status = UpdateStatus::Ready {
                        version: version.clone(),
                        notes,
                    };
                } else {
                    inner.installer = None;
                    inner.status = UpdateStatus::Available {
                        version: version.clone(),
                        notes,
                        can_install: !tm_core::paths::portable(),
                    };
                }
                inner.found = Some(update);
                if quiet && inner.told.as_ref() != Some(&version) {
                    inner.told = Some(version.clone());
                    tell = Some(version);
                }
            }
            Ok(None) => {
                inner.found = None;
                inner.installer = None;
                inner.status = UpdateStatus::UpToDate;
            }
            Err(message) => {
                tracing::warn!("{message}");
                if quiet {
                    return;
                }
                inner.status = UpdateStatus::Failed { message };
            }
        }
    }
    emit(app);
    if let Some(version) = tell
        && app.state::<Core>().settings().general.notifications
    {
        crate::notify(
            app,
            "Update available",
            &format!("TM Download Manager {version} is ready to download."),
        );
    }
}

/// Downloads the installer of the release the last check found. Failures show in the status.
pub async fn download(app: &AppHandle) -> Result<(), String> {
    let update = {
        let mut inner = lock(app);
        if inner.status.busy() || inner.installer.is_some() {
            return Ok(());
        }
        let Some(update) = inner.found.clone() else {
            return Err("Check for updates first".into());
        };
        if tm_core::paths::portable() {
            return Err("Update a portable copy by hand, from the releases page".into());
        }
        inner.status = UpdateStatus::Downloading {
            version: update.version.clone(),
            received: 0,
            total: None,
        };
        update
    };
    emit(app);
    let version = update.version.clone();
    let mut received = 0u64;
    let mut shown = Instant::now();
    let downloaded = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                if shown.elapsed() >= Duration::from_millis(200) {
                    shown = Instant::now();
                    set(
                        app,
                        UpdateStatus::Downloading {
                            version: version.clone(),
                            received,
                            total,
                        },
                    );
                }
            },
            || {},
        )
        .await;
    {
        let mut inner = lock(app);
        match downloaded {
            Ok(installer) => {
                inner.installer = Some(installer);
                inner.status = UpdateStatus::Ready {
                    version,
                    notes: update.body.clone().unwrap_or_default(),
                };
            }
            Err(e) => {
                tracing::warn!("update download: {e}");
                inner.status = UpdateStatus::Failed {
                    message: format!("The download failed: {e}"),
                };
            }
        }
    }
    emit(app);
    Ok(())
}

#[derive(Debug, Serialize, Deserialize)]
struct Marker {
    from: String,
    to: String,
    error: Option<String>,
}

fn leave_marker(data_dir: &Path, marker: &Marker) {
    let written = serde_json::to_vec(marker)
        .map_err(std::io::Error::other)
        .and_then(|json| std::fs::write(data_dir.join(MARKER), json));
    if let Err(e) = written {
        tracing::warn!("update marker: {e}");
    }
}

/// Installs the downloaded update: what is downloading is saved, the installer replaces the app
/// and starts it again, and the downloads continue.
pub async fn install(app: &AppHandle) -> Result<(), String> {
    let (update, installer) = {
        let mut inner = lock(app);
        if inner.status.busy() {
            return Ok(());
        }
        let Some(update) = inner.found.clone() else {
            return Err("Check for updates first".into());
        };
        let Some(installer) = inner.installer.take() else {
            return Err("Download the update first".into());
        };
        inner.status = UpdateStatus::Installing {
            version: update.version.clone(),
        };
        (update, installer)
    };
    emit(app);
    if !crate::begin_exit(app) {
        return Ok(());
    }
    let core = app.state::<Core>().inner().clone();
    core.shutdown_for_restart().await;
    let mut marker = Marker {
        from: app.package_info().version.to_string(),
        to: update.version.clone(),
        error: None,
    };
    leave_marker(core.data_dir(), &marker);
    // On Windows a successful install ends this process from inside.
    if let Err(e) = update.install(installer) {
        tracing::error!("update install: {e}");
        marker.error = Some(format!("The update could not be started: {e}"));
        leave_marker(core.data_dir(), &marker);
    }
    app.restart();
}

/// After the restart that installs an update: says how it went.
pub fn report_after_restart(app: &AppHandle) {
    let path = app.state::<Core>().data_dir().join(MARKER);
    let Ok(data) = std::fs::read(&path) else {
        return;
    };
    let _ = std::fs::remove_file(&path);
    let Ok(marker) = serde_json::from_slice::<Marker>(&data) else {
        return;
    };
    let now = app.package_info().version.to_string();
    let (title, body) = match marker.error {
        Some(error) => ("Update failed", error),
        None if now != marker.from => (
            "Update installed",
            format!("TM Download Manager {now} is ready."),
        ),
        None => (
            "Update not installed",
            format!("Version {} was not installed.", marker.to),
        ),
    };
    tracing::info!("{title} (from {}): {body}", marker.from);
    crate::notify(app, title, &body);
    crate::windows::show_main(app);
}

/// Checks after start and every few hours, while Settings › General asks for it.
pub fn watch(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK).await;
        loop {
            if app.state::<Core>().settings().general.check_updates {
                check(&app, true).await;
            }
            tokio::time::sleep(EVERY).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The names the UI reads.
    #[test]
    fn status_is_sent_as_the_windows_read_it() {
        let available = UpdateStatus::Available {
            version: "0.2.0".into(),
            notes: String::new(),
            can_install: true,
        };
        assert_eq!(
            serde_json::to_value(&available).unwrap(),
            serde_json::json!(
                {"state": "available", "version": "0.2.0", "notes": "", "canInstall": true}
            )
        );
        assert_eq!(
            serde_json::to_value(UpdateStatus::UpToDate).unwrap(),
            serde_json::json!({"state": "upToDate"})
        );
        assert!(UpdateStatus::Checking.busy());
        assert!(!available.busy());
    }
}
