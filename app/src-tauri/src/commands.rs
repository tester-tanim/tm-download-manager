//! What the UI can ask for. Each command validates, calls the core and returns.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;
use tm_core::events::{BatchInfo, CaptureInfo, CaptureSource, VideoCapture};
use tm_core::manager::{
    BatchDecision, Bootstrap, CaptureDecision, Core, ItemDetails, ItemPatch, NewItem, VideoDecision,
};
use tm_core::model::{Activity, Category, DownloadItem, Status};
use tm_core::network::Adapter;
use tm_core::recovery::BackupInfo;

type Cmd<T = ()> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    format!("{e:#}")
}

/// Settings files and lists larger than this aren't ours.
const MAX_IMPORT: u64 = 32 << 20;

fn read_import(path: &Path) -> Cmd<String> {
    let size = std::fs::metadata(path).map_err(err)?.len();
    if size > MAX_IMPORT {
        return Err("That file is too large to be an export".into());
    }
    std::fs::read_to_string(path).map_err(err)
}

#[tauri::command]
pub async fn bootstrap(core: State<'_, Core>) -> Cmd<Bootstrap> {
    Ok(core.bootstrap())
}

#[tauri::command]
pub async fn update_settings(
    app: AppHandle,
    core: State<'_, Core>,
    patch: serde_json::Value,
) -> Cmd {
    let settings = core.update_settings(&patch).map_err(err)?;
    crate::apply_shell_settings(&app, &settings);
    Ok(())
}

#[tauri::command]
pub async fn add_url(
    core: State<'_, Core>,
    url: String,
    username: Option<String>,
    password: Option<String>,
    checksum: Option<String>,
) -> Cmd<CaptureInfo> {
    let url = url.trim().to_string();
    let lower = url.to_ascii_lowercase();
    let known = ["http://", "https://", "ftp://", "ftps://", "magnet:"]
        .iter()
        .any(|s| lower.starts_with(s));
    if !known {
        return Err("Enter an http, https, ftp or magnet address".into());
    }
    let item = NewItem {
        url,
        username,
        password,
        checksum,
        ..Default::default()
    };
    Ok(core.capture(item, CaptureSource::Manual))
}

#[tauri::command]
pub async fn get_capture(core: State<'_, Core>, id: String) -> Cmd<Option<CaptureInfo>> {
    Ok(core.pending_capture(&id))
}

#[tauri::command]
pub async fn confirm_capture(core: State<'_, Core>, decision: CaptureDecision) -> Cmd {
    core.confirm_capture(decision).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn cancel_capture(core: State<'_, Core>, id: String) -> Cmd {
    core.cancel_capture(&id);
    Ok(())
}

#[tauri::command]
pub async fn reprobe_capture(
    core: State<'_, Core>,
    id: String,
    username: String,
    password: String,
) -> Cmd {
    core.reprobe_capture(&id, Some(username), Some(password));
    Ok(())
}

#[tauri::command]
pub async fn start_items(core: State<'_, Core>, ids: Vec<String>) -> Cmd {
    core.start_items(&ids);
    Ok(())
}

#[tauri::command]
pub async fn pause_items(core: State<'_, Core>, ids: Vec<String>) -> Cmd {
    core.pause_items(&ids);
    Ok(())
}

#[tauri::command]
pub async fn pause_all(core: State<'_, Core>) -> Cmd {
    core.pause_all();
    Ok(())
}

#[tauri::command]
pub async fn resume_all(core: State<'_, Core>) -> Cmd {
    core.resume_all();
    Ok(())
}

#[tauri::command]
pub async fn delete_items(
    core: State<'_, Core>,
    ids: Vec<String>,
    delete_files: bool,
    permanent: bool,
) -> Cmd {
    core.delete_items(&ids, delete_files, permanent)
        .await
        .map_err(err)
}

#[tauri::command]
pub async fn restore_items(core: State<'_, Core>, ids: Vec<String>) -> Cmd {
    core.restore_items(&ids);
    Ok(())
}

#[tauri::command]
pub async fn empty_trash(core: State<'_, Core>) -> Cmd {
    core.empty_trash().await.map_err(err)
}

#[tauri::command]
pub async fn remove_completed(core: State<'_, Core>) -> Cmd {
    core.remove_completed().await.map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn redownload(core: State<'_, Core>, id: String) -> Cmd {
    core.redownload(&id).map_err(err)
}

#[tauri::command]
pub async fn update_item(core: State<'_, Core>, id: String, patch: ItemPatch) -> Cmd {
    core.update_item(&id, patch).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn item_details(core: State<'_, Core>, id: String) -> Cmd<Option<ItemDetails>> {
    Ok(core.item_details(&id))
}

/// The finished file of `id`. Only items of the list can be opened, never a path from the page.
fn finished(core: &Core, id: &str) -> Cmd<DownloadItem> {
    let item = core.item(id).ok_or("No such download")?;
    if item.status != Status::Completed {
        return Err("The download hasn't finished".into());
    }
    if !item.path().exists() {
        return Err("The file is no longer there".into());
    }
    Ok(item)
}

#[tauri::command]
pub async fn open_item(app: AppHandle, core: State<'_, Core>, id: String) -> Cmd {
    let item = finished(&core, &id)?;
    let path = item.path();
    // Programs and scripts are started only by the user from Explorer, never from here.
    if tm_core::settings::never_opens(&item.file_name) {
        return app.opener().reveal_item_in_dir(path).map_err(err);
    }
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(err)
}

#[tauri::command]
pub async fn reveal_item(app: AppHandle, core: State<'_, Core>, id: String) -> Cmd {
    let item = core.item(&id).ok_or("No such download")?;
    let path = item.path();
    let shown: PathBuf = if path.exists() { path } else { item.save_dir };
    app.opener().reveal_item_in_dir(shown).map_err(err)
}

#[tauri::command]
pub async fn upsert_category(core: State<'_, Core>, category: Category) -> Cmd {
    core.upsert_category(category).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn delete_category(core: State<'_, Core>, id: String) -> Cmd {
    core.delete_category(&id).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn activity(
    core: State<'_, Core>,
    item_id: Option<String>,
    limit: u32,
) -> Cmd<Vec<Activity>> {
    core.activity(item_id.as_deref(), limit.min(1000))
        .map_err(err)
}

#[tauri::command]
pub async fn adapters() -> Cmd<Vec<Adapter>> {
    Ok(tm_core::network::adapters())
}

#[tauri::command]
pub async fn backups(core: State<'_, Core>) -> Cmd<Vec<BackupInfo>> {
    Ok(core.backups())
}

#[tauri::command]
pub async fn backup_now(core: State<'_, Core>) -> Cmd<BackupInfo> {
    core.backup_now().map_err(err)
}

#[tauri::command]
pub async fn restore_backup(core: State<'_, Core>, name: String) -> Cmd {
    core.restore_backup(&name).map_err(err)
}

#[tauri::command]
pub async fn export_settings(core: State<'_, Core>, path: PathBuf) -> Cmd {
    let json = core.export_settings().map_err(err)?;
    std::fs::write(path, json).map_err(err)
}

#[tauri::command]
pub async fn import_settings(app: AppHandle, core: State<'_, Core>, path: PathBuf) -> Cmd {
    let json = read_import(&path)?;
    let settings = core.import_settings(&json).map_err(err)?;
    crate::apply_shell_settings(&app, &settings);
    Ok(())
}

#[tauri::command]
pub async fn export_list(core: State<'_, Core>, path: PathBuf) -> Cmd {
    let json = core.export_list().map_err(err)?;
    std::fs::write(path, json).map_err(err)
}

#[tauri::command]
pub async fn import_list(core: State<'_, Core>, path: PathBuf) -> Cmd<usize> {
    let json = read_import(&path)?;
    core.import_list(&json).map_err(err)
}

#[tauri::command]
pub async fn open_details(app: AppHandle, core: State<'_, Core>, id: String) -> Cmd {
    core.item(&id).ok_or("No such download")?;
    crate::windows::open(&app, crate::windows::View::Details, &id).map_err(err)
}

#[tauri::command]
pub async fn close_window(window: WebviewWindow) -> Cmd {
    window.close().map_err(err)
}

#[tauri::command]
pub async fn integration_status(
    app: AppHandle,
    core: State<'_, Core>,
) -> Cmd<crate::integration::Integration> {
    Ok(crate::integration::status(&app, &core))
}

#[tauri::command]
pub async fn repair_integration() -> Cmd {
    crate::integration::register()
}

#[tauri::command]
pub async fn get_batch(core: State<'_, Core>, id: String) -> Cmd<Option<BatchInfo>> {
    Ok(core.pending_batch(&id))
}

#[tauri::command]
pub async fn confirm_batch(core: State<'_, Core>, decision: BatchDecision) -> Cmd {
    core.confirm_batch(decision).map_err(err)?;
    Ok(())
}

/// Opens the Download video window for any page: yt-dlp reads far more sites than the app
/// recognizes by their address.
#[tauri::command]
pub async fn open_video_url(core: State<'_, Core>, url: String) -> Cmd {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Enter an http or https address".into());
    }
    core.open_video(url, None, Vec::new(), None);
    Ok(())
}

#[tauri::command]
pub async fn get_video(core: State<'_, Core>, id: String) -> Cmd<Option<VideoCapture>> {
    Ok(core.pending_video(&id))
}

/// The formats of a video page, or the entries of a playlist (yt-dlp; installs it first).
#[tauri::command]
pub async fn probe_video(core: State<'_, Core>, url: String) -> Cmd<serde_json::Value> {
    core.probe_video_for_window(&url).await.map_err(err)
}

#[tauri::command]
pub async fn confirm_video(core: State<'_, Core>, decision: VideoDecision) -> Cmd {
    core.confirm_video(decision).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn cancel_video(core: State<'_, Core>, id: String) -> Cmd {
    core.cancel_video(&id);
    Ok(())
}

/// The name a single video would get with this quality and these options.
#[tauri::command]
pub async fn video_file_name(
    core: State<'_, Core>,
    page_url: String,
    title: String,
    choice: serde_json::Value,
    options: serde_json::Value,
) -> Cmd<String> {
    Ok(core.video_file_name(&page_url, &title, &choice, &options))
}

/// Whether a file of this name is already in the folder the video would be saved into.
#[tauri::command]
pub async fn video_file_exists(
    core: State<'_, Core>,
    save_dir: Option<PathBuf>,
    file_name: String,
    audio: bool,
) -> Cmd<bool> {
    Ok(core.video_file_exists(save_dir, &file_name, audio))
}

/// Which video tools (yt-dlp, ffmpeg, ffprobe, Deno) are there, and their versions.
#[tauri::command]
pub async fn tool_status(core: State<'_, Core>) -> Cmd<serde_json::Value> {
    Ok(core.tool_status().await)
}

/// Downloads the video tools that are missing (official releases, SHA-256 checked).
#[tauri::command]
pub async fn ensure_tools(core: State<'_, Core>) -> Cmd<serde_json::Value> {
    core.ensure_tools().await.map_err(err)
}

#[tauri::command]
pub async fn update_ytdlp(core: State<'_, Core>) -> Cmd<serde_json::Value> {
    core.update_ytdlp().await.map_err(err)
}

#[tauri::command]
pub async fn update_status(app: AppHandle) -> Cmd<crate::update::UpdateStatus> {
    Ok(crate::update::status(&app))
}

/// The result comes as "update" events, like the two below.
#[tauri::command]
pub async fn check_for_updates(app: AppHandle) -> Cmd {
    crate::update::check(&app, false).await;
    Ok(())
}

#[tauri::command]
pub async fn download_update(app: AppHandle) -> Cmd {
    crate::update::download(&app).await
}

#[tauri::command]
pub async fn install_update(app: AppHandle) -> Cmd {
    crate::update::install(&app).await
}

#[tauri::command]
pub async fn open_releases(app: AppHandle) -> Cmd {
    app.opener()
        .open_url(crate::update::RELEASES, None::<&str>)
        .map_err(err)
}
