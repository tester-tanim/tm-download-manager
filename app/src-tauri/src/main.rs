//! TM Download Manager's desktop shell: windows, tray and the bridge between the UI and the core.

// No console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod integration;
mod lock;
mod placement;
mod texts;
mod tray;
mod update;
mod windows;

use std::collections::HashSet;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tm_core::events::CoreEvent;
use tm_core::manager::{Core, CoreOptions};
use tm_core::model::DownloadItem;
use tm_core::settings::{Settings, Theme};

/// The argument Windows starts the app with at logon: stay in the tray.
const BACKGROUND: &str = "--background";

/// The id of the countdown window: there is one at a time.
const COUNTDOWN: &str = "action";

/// Longest the app waits for downloads to be saved while Windows is shutting down.
const SHUTDOWN_WAIT: Duration = Duration::from_secs(4);

static QUITTING: AtomicBool = AtomicBool::new(false);

/// Marks the app as ending and hides its windows; the caller then saves the downloads. `false`
/// when it is ending already.
pub fn begin_exit(app: &AppHandle) -> bool {
    if QUITTING.swap(true, Ordering::SeqCst) {
        return false;
    }
    app.state::<placement::Places>().save();
    for window in app.webview_windows().values() {
        let _ = window.hide();
    }
    true
}

/// Saves every download and exits.
pub fn quit(app: AppHandle) {
    if !begin_exit(&app) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        app.state::<Core>().inner().clone().shutdown().await;
        app.exit(0);
    });
}

/// The settings that live outside the core: the window frames' theme, start with Windows and
/// the tray icon.
pub fn apply_shell_settings(app: &AppHandle, settings: &Settings) {
    // The pages style themselves; this is for the title bars Windows draws around them.
    apply_theme(app, settings);
    for window in app.webview_windows().values() {
        let _ = window.set_zoom(settings.appearance.ui_zoom());
    }
    let autostart = app.autolaunch();
    let wanted = settings.general.launch_at_startup;
    if !separate_copy() && autostart.is_enabled().is_ok_and(|on| on != wanted) {
        let changed = if wanted {
            autostart.enable()
        } else {
            autostart.disable()
        };
        if let Err(e) = changed {
            tracing::warn!("start with Windows: {e}");
        }
    }
    if let Some(tray) = app.tray_by_id(tray::TRAY_ID) {
        let _ = tray.set_visible(!settings.general.hide_tray_icon);
    }
}

/// Whether this copy was started with a data folder of its own. It then leaves alone what
/// Windows has only once per user: the browsers' link to the app, and the start with Windows.
fn separate_copy() -> bool {
    std::env::var_os(tm_core::paths::DATA_DIR_ENV).is_some_and(|dir| !dir.is_empty())
}

fn apply_theme(app: &AppHandle, settings: &Settings) {
    use chrono::Timelike;
    app.set_theme(match settings.appearance.theme {
        Theme::System => None,
        Theme::Dark => Some(tauri::Theme::Dark),
        Theme::Light => Some(tauri::Theme::Light),
        Theme::Scheduled => {
            let now = chrono::Local::now();
            Some(
                if settings.appearance.dark_at(now.hour() * 60 + now.minute()) {
                    tauri::Theme::Dark
                } else {
                    tauri::Theme::Light
                },
            )
        }
    });
}

/// Keeps the scheduled theme's title bars on time.
fn follow_the_clock(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(20)).await;
            let settings = app.state::<Core>().settings();
            if settings.appearance.theme == Theme::Scheduled {
                apply_theme(&app, &settings);
            }
        }
    });
}

fn notify(app: &AppHandle, title: &str, body: &str) {
    if let Err(e) = app.notification().builder().title(title).body(body).show() {
        tracing::warn!("notification: {e}");
    }
}

fn main_on_screen(app: &AppHandle) -> bool {
    app.get_webview_window("main")
        .is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
}

/// Progress windows that may be open at once: a batch of a hundred files doesn't cover the screen.
const PROGRESS_WINDOWS: usize = 5;

/// Opens the progress window of a download that has just started. `active` holds the ones
/// running already, so closing the window keeps it closed until the download starts anew.
fn started(app: &AppHandle, core: &Core, item: &DownloadItem, active: &mut HashSet<String>) {
    if !item.status.is_active() {
        active.remove(&item.id);
        return;
    }
    if !active.insert(item.id.clone()) {
        return;
    }
    let general = core.settings().general;
    if !general.show_progress_window
        || lock::locked()
        || (general.progress_window_in_background_only && main_on_screen(app))
        || app
            .get_webview_window(&windows::label(windows::View::Details, &item.id))
            .is_some()
        || windows::count(app, windows::View::Progress) >= PROGRESS_WINDOWS
    {
        return;
    }
    if let Err(e) = windows::open(app, windows::View::Progress, &item.id) {
        tracing::warn!("progress window: {e}");
    }
}

/// The completion window, or a notification when the settings ask for none.
fn finished(app: &AppHandle, core: &Core, item: &DownloadItem) {
    let general = core.settings().general;
    let window = general.show_completion_dialog
        && !(general.completion_window_in_background_only && main_on_screen(app))
        && !(general.no_completion_window_for_queues && item.queue_id.is_some());
    if window {
        match windows::open(app, windows::View::Complete, &item.id) {
            Ok(()) => return,
            Err(e) => tracing::warn!("completion window: {e}"),
        }
    }
    if general.notifications && general.notify_completed {
        notify(app, &texts::text("shell.complete"), &item.file_name);
    }
}

fn handle(app: &AppHandle, core: &Core, event: &CoreEvent, active: &mut HashSet<String>) {
    match event {
        CoreEvent::CaptureRequested(capture) => {
            if let Err(e) = windows::open(app, windows::View::Capture, &capture.id) {
                // Without a window nobody can answer, so take the suggested name and folder.
                tracing::warn!("capture window: {e}");
                if let Err(e) = core.confirm_capture_default(&capture.id) {
                    tracing::warn!("capture: {e:#}");
                }
            }
        }
        CoreEvent::CaptureUpdated(capture) => {
            let label = windows::label(windows::View::Capture, &capture.id);
            let _ = app.emit_to(label, "capture", capture);
        }
        CoreEvent::ItemsAdded(items) => {
            for item in items {
                started(app, core, item, active);
            }
        }
        CoreEvent::ItemUpdated(item) => started(app, core, item, active),
        CoreEvent::ItemsRemoved(ids) => {
            for id in ids {
                active.remove(id);
                windows::close(app, windows::View::Progress, id);
            }
        }
        CoreEvent::Completed(item) => {
            windows::close(app, windows::View::Progress, &item.id);
            finished(app, core, item);
        }
        CoreEvent::Failed(item) => {
            let general = core.settings().general;
            if general.notifications && general.notify_failed {
                notify(app, &texts::text("shell.failed"), &item.file_name);
            }
        }
        CoreEvent::SettingsChanged(settings) => apply_shell_settings(app, settings),
        CoreEvent::Notify { title, body } => notify(app, title, body),
        CoreEvent::OpenFile { path, .. } => {
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            let opened = if path.is_dir() || !tm_core::settings::never_opens(&name) {
                app.opener().open_path(path.to_string_lossy(), None::<&str>)
            } else {
                app.opener().reveal_item_in_dir(path)
            };
            if let Err(e) = opened {
                tracing::warn!("open finished download: {e}");
            }
        }
        CoreEvent::ShowMain => windows::show_main(app),
        CoreEvent::ExitRequested => quit(app.clone()),
        CoreEvent::VideoRequested(video) => {
            if let Err(e) = windows::open(app, windows::View::Video, &video.id) {
                tracing::warn!("video window: {e}");
                core.cancel_video(&video.id);
            }
        }
        CoreEvent::OpenTorrent { .. } => {
            notify(
                app,
                "Not available yet",
                "This version can't download torrents.",
            );
        }
        CoreEvent::BatchRequested(batch) => {
            if let Err(e) = windows::open(app, windows::View::Batch, &batch.id) {
                tracing::warn!("batch window: {e}");
                core.cancel_batch(&batch.id);
            }
        }
        CoreEvent::PostActionPending { .. } => {
            if let Err(e) = windows::open(app, windows::View::Countdown, COUNTDOWN) {
                // Without a window it can't be cancelled, so it doesn't happen.
                tracing::warn!("countdown window: {e}");
                core.cancel_post_action();
            }
        }
        CoreEvent::PostActionCleared => {
            let label = windows::label(windows::View::Countdown, COUNTDOWN);
            if let Some(window) = app.get_webview_window(&label) {
                let _ = window.destroy();
            }
        }
        CoreEvent::PlaySound { kind } => play(&core.settings(), kind),
        _ => {}
    }
}

/// The user's own sound for `kind` ("complete", "failed", "queue", "added"), else Windows' own.
pub fn play(settings: &Settings, kind: &str) {
    let file = settings.sounds.custom_file(kind, "custom");
    let file = file.map(Path::new).filter(|f| f.is_file());
    tm_core::platform::play_sound(file);
}

/// Passes the core's events on to the windows and reacts to the ones meant for the shell.
fn follow(app: AppHandle, core: Core) {
    use tokio::sync::broadcast::error::RecvError;
    let mut events = core.subscribe();
    let mut active: HashSet<String> = HashSet::new();
    tauri::async_runtime::spawn(async move {
        loop {
            let event = match events.recv().await {
                Ok(event) => event,
                Err(RecvError::Lagged(missed)) => {
                    tracing::warn!("{missed} events dropped");
                    let _ = app.emit("resync", ());
                    continue;
                }
                Err(RecvError::Closed) => break,
            };
            let _ = app.emit("core", &event);
            handle(&app, &core, &event, &mut active);
            tray::refresh(&app);
        }
    });
}

/// Writes warnings and errors to `logs/tmdm.log`, started anew once it grows large.
fn start_log() {
    const LARGE: u64 = 4 << 20;
    let dir = tm_core::paths::data_dir().join("logs");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = dir.join("tmdm.log");
    if std::fs::metadata(&path).is_ok_and(|m| m.len() > LARGE) {
        let _ = std::fs::rename(&path, dir.join("tmdm.old.log"));
    }
    let Ok(file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    else {
        return;
    };
    let filter = tracing_subscriber::EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| "warn,tm_core=info,tm_engine=info,tmdm=info".into());
    let _ = tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_writer(std::sync::Mutex::new(file))
        .with_ansi(false)
        .try_init();
}

/// Refuses what a locked window may not do before the command runs.
fn guarded(
    handler: impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    move |invoke| {
        let message = &invoke.message;
        if lock::allows(message.webview_ref().label(), message.command()) {
            handler(invoke)
        } else {
            invoke.resolver.reject("TM Download Manager is locked");
            true
        }
    }
}

fn main() {
    start_log();
    let app = tauri::Builder::default()
        // Must come first: a second copy hands over to this one and exits.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if !args.iter().any(|a| a == BACKGROUND) {
                windows::show_main(app);
            }
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![BACKGROUND]),
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(guarded(tauri::generate_handler![
            commands::bootstrap,
            commands::open_video_url,
            commands::get_video,
            commands::probe_video,
            commands::confirm_video,
            commands::cancel_video,
            commands::video_file_name,
            commands::video_file_exists,
            commands::already_listed,
            commands::is_archive,
            commands::archive_contents,
            commands::extract_archive,
            commands::open_extracted,
            commands::zip_contents,
            commands::extract_zip_file,
            commands::cancel_zip_file,
            commands::media_inspect,
            commands::media_plan,
            commands::media_start,
            commands::media_jobs,
            commands::media_cancel,
            commands::media_clear,
            commands::media_reveal,
            commands::tool_status,
            commands::ensure_tools,
            commands::update_ytdlp,
            commands::update_settings,
            commands::add_url,
            commands::get_capture,
            commands::confirm_capture,
            commands::cancel_capture,
            commands::get_batch,
            commands::confirm_batch,
            commands::batch_from_text,
            commands::upsert_queue,
            commands::delete_queue,
            commands::start_queue,
            commands::stop_queue,
            commands::assign_to_queue,
            commands::move_in_queue,
            commands::next_runs,
            commands::pending_post_action,
            commands::cancel_post_action,
            commands::statistics,
            commands::clear_statistics,
            commands::check_links,
            commands::grabber_projects,
            commands::start_grabber,
            commands::stop_grabber,
            commands::delete_grabber_project,
            commands::download_grabbed,
            commands::reprobe_capture,
            commands::start_items,
            commands::pause_items,
            commands::pause_all,
            commands::resume_all,
            commands::delete_items,
            commands::restore_items,
            commands::empty_trash,
            commands::remove_completed,
            commands::redownload,
            commands::update_item,
            commands::item_details,
            commands::open_item,
            commands::reveal_item,
            commands::upsert_category,
            commands::delete_category,
            commands::activity,
            commands::adapters,
            commands::backups,
            commands::backup_now,
            commands::restore_backup,
            commands::export_settings,
            commands::import_settings,
            commands::export_list,
            commands::import_list,
            commands::open_details,
            commands::close_window,
            commands::integration_status,
            commands::repair_integration,
            commands::open_extension_folder,
            commands::update_status,
            commands::check_for_updates,
            commands::download_update,
            commands::install_update,
            commands::open_releases,
            commands::set_shell_texts,
            commands::toggle_panel,
            commands::show_main,
            commands::try_sound,
            lock::lock_state,
            lock::lock_now,
            lock::unlock,
            lock::set_password,
        ]))
        .setup(|app| {
            let core = tauri::async_runtime::block_on(Core::start(CoreOptions::default()))?;
            app.manage(core.clone());
            app.manage(update::Updates::default());
            app.manage(placement::Places::load());
            lock::lock(app.handle());
            if let Some(main) = app.get_webview_window("main") {
                app.state::<placement::Places>().restore(&main);
            }
            tray::create(app.handle())?;
            let settings = core.settings();
            apply_shell_settings(app.handle(), &settings);
            follow(app.handle().clone(), core);
            // Off the main thread: it reads and writes the registry.
            if !separate_copy() {
                tauri::async_runtime::spawn_blocking(|| {
                    if let Err(e) = integration::register() {
                        tracing::warn!("browser registration: {e}");
                    }
                });
            }
            let background = std::env::args().any(|a| a == BACKGROUND);
            if settings.general.starts_with_main_window(background) {
                windows::show_main(app.handle());
            }
            update::report_after_restart(app.handle());
            update::watch(app.handle().clone());
            follow_the_clock(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_)) {
                placement::note(window);
            }
            let WindowEvent::CloseRequested { api, .. } = event else {
                return;
            };
            let app = window.app_handle();
            app.state::<placement::Places>().save();
            if window.label() == "main" {
                api.prevent_close();
                if app.state::<Core>().settings().general.close_to_tray {
                    let _ = window.hide();
                } else {
                    quit(app.clone());
                }
            } else if let Some(id) = windows::id_of(windows::View::Capture, window.label()) {
                // Closing the dialog is "Cancel". Nothing happens if it was already answered.
                app.state::<Core>().cancel_capture(id);
            } else if let Some(id) = windows::id_of(windows::View::Batch, window.label()) {
                app.state::<Core>().cancel_batch(id);
            } else if let Some(id) = windows::id_of(windows::View::Video, window.label()) {
                app.state::<Core>().cancel_video(id);
            } else if windows::id_of(windows::View::Countdown, window.label()).is_some() {
                app.state::<Core>().cancel_post_action();
            }
        })
        .build(tauri::generate_context!())
        .expect("failed to start TM Download Manager");

    app.run(|app, event| match event {
        // The last window closing doesn't end the app: it keeps downloading in the tray.
        RunEvent::ExitRequested {
            code: None, api, ..
        } => api.prevent_exit(),
        // Ending without "Exit" (Windows shutting down or signing out): save what's running.
        RunEvent::Exit if !QUITTING.load(Ordering::SeqCst) => {
            if let Some(places) = app.try_state::<placement::Places>() {
                places.save();
            }
            if let Some(core) = app.try_state::<Core>() {
                let core = core.inner().clone();
                tauri::async_runtime::block_on(async move {
                    let _ = tokio::time::timeout(SHUTDOWN_WAIT, core.shutdown_for_restart()).await;
                });
            }
        }
        _ => {}
    });
}
