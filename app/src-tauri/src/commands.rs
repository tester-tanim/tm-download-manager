//! What the UI can ask for. Each command validates, calls the core and returns.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;
use tm_core::events::{BatchInfo, CaptureInfo, CaptureSource, VideoCapture};
use tm_core::grabber::GrabberConfig;
use tm_core::manager::{
    BatchDecision, Bootstrap, CaptureDecision, Core, ExtractOutcome, ItemDetails, ItemPatch,
    LinkCheck, NewItem, StartMode, VideoDecision, ZipFile,
};
use tm_core::media::{MediaInfo, MediaJob, MediaRequest, ShrinkPlan};
use tm_core::model::{
    Activity, Category, DownloadItem, GrabberProject, PendingAction, Queue, Status,
};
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

/// A list another program may have written: UTF-16 with its mark, else read as UTF-8.
fn read_list(path: &Path) -> Cmd<String> {
    let size = std::fs::metadata(path).map_err(err)?.len();
    if size > MAX_IMPORT {
        return Err("That file is too large to be a list".into());
    }
    let bytes = std::fs::read(path).map_err(err)?;
    Ok(match bytes.as_slice() {
        [0xff, 0xfe, rest @ ..] => {
            let units: Vec<u16> = rest
                .as_chunks::<2>()
                .0
                .iter()
                .map(|b| u16::from_le_bytes(*b))
                .collect();
            String::from_utf16_lossy(&units)
        }
        _ => String::from_utf8_lossy(&bytes).into_owned(),
    })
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

/// Exports the downloads as CSV when the file is named `.csv`, else as JSON.
#[tauri::command]
pub async fn export_list(core: State<'_, Core>, path: PathBuf) -> Cmd {
    let csv = path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("csv"));
    let text = core.export_list(csv).map_err(err)?;
    std::fs::write(path, text).map_err(err)
}

#[tauri::command]
pub async fn import_list(core: State<'_, Core>, path: PathBuf) -> Cmd<usize> {
    let text = read_list(&path)?;
    core.import_list(&text).map_err(err)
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

/// The tray's, notifications' and window titles' words in the interface's language.
#[tauri::command]
pub async fn set_shell_texts(
    app: AppHandle,
    texts: std::collections::HashMap<String, String>,
) -> Cmd {
    crate::texts::set(texts);
    crate::tray::translate(&app);
    Ok(())
}

/// Opens or closes the mini window ("mini") or the drop zone ("drop").
#[tauri::command]
pub async fn toggle_panel(app: AppHandle, panel: String) -> Cmd {
    let view = match panel.as_str() {
        "mini" => crate::windows::View::Mini,
        "drop" => crate::windows::View::Drop,
        _ => return Err("Unknown panel".into()),
    };
    crate::windows::toggle(&app, view);
    Ok(())
}

#[tauri::command]
pub async fn show_main(app: AppHandle) -> Cmd {
    crate::windows::show_main(&app);
    Ok(())
}

/// Plays the sound for `kind`, as it is set now.
#[tauri::command]
pub async fn try_sound(core: State<'_, Core>, kind: String) -> Cmd {
    crate::play(&core.settings(), &kind);
    Ok(())
}

#[tauri::command]
pub async fn integration_status(
    app: AppHandle,
    core: State<'_, Core>,
) -> Cmd<crate::integration::Integration> {
    Ok(crate::integration::status(&app, &core))
}

#[tauri::command]
pub async fn open_extension_folder(app: AppHandle) -> Cmd {
    crate::integration::open_extension_folder(&app)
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

/// A pasted list or a numbered pattern: opens the window to choose from its links.
#[tauri::command]
pub async fn batch_from_text(core: State<'_, Core>, text: String) -> Cmd {
    core.batch_from_text(&text).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn upsert_queue(core: State<'_, Core>, queue: Queue) -> Cmd {
    core.upsert_queue(queue).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn delete_queue(core: State<'_, Core>, id: String) -> Cmd {
    core.delete_queue(&id).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn start_queue(core: State<'_, Core>, id: String) -> Cmd {
    core.start_queue(&id);
    Ok(())
}

#[tauri::command]
pub async fn stop_queue(core: State<'_, Core>, id: String) -> Cmd {
    core.stop_queue(&id);
    Ok(())
}

#[tauri::command]
pub async fn assign_to_queue(
    core: State<'_, Core>,
    ids: Vec<String>,
    queue_id: Option<String>,
) -> Cmd {
    core.assign_to_queue(&ids, queue_id);
    Ok(())
}

#[tauri::command]
pub async fn move_in_queue(core: State<'_, Core>, ids: Vec<String>, delta: i64) -> Cmd {
    core.move_in_queue(&ids, delta);
    Ok(())
}

/// Each queue's next scheduled start, if it has one.
#[tauri::command]
pub async fn next_runs(core: State<'_, Core>) -> Cmd<Vec<(String, Option<String>)>> {
    Ok(core.next_schedule_runs())
}

#[tauri::command]
pub async fn pending_post_action(core: State<'_, Core>) -> Cmd<Option<PendingAction>> {
    Ok(core.pending_post_action())
}

#[tauri::command]
pub async fn cancel_post_action(core: State<'_, Core>) -> Cmd {
    core.cancel_post_action();
    Ok(())
}

#[tauri::command]
pub async fn statistics(core: State<'_, Core>) -> Cmd<tm_core::stats::Statistics> {
    core.statistics().map_err(err)
}

#[tauri::command]
pub async fn clear_statistics(core: State<'_, Core>) -> Cmd {
    core.clear_statistics().map_err(err)
}

#[tauri::command]
pub async fn check_links(core: State<'_, Core>, ids: Vec<String>) -> Cmd<Vec<LinkCheck>> {
    Ok(core.check_links(&ids).await)
}

#[tauri::command]
pub async fn grabber_projects(core: State<'_, Core>) -> Cmd<Vec<GrabberProject>> {
    Ok(core.grabber_projects())
}

#[tauri::command]
pub async fn start_grabber(
    core: State<'_, Core>,
    project_id: Option<String>,
    name: String,
    config: GrabberConfig,
) -> Cmd<GrabberProject> {
    core.start_grabber(project_id, name, config).map_err(err)
}

#[tauri::command]
pub async fn stop_grabber(core: State<'_, Core>, id: String) -> Cmd {
    core.stop_grabber(&id);
    Ok(())
}

#[tauri::command]
pub async fn delete_grabber_project(core: State<'_, Core>, id: String) -> Cmd {
    core.delete_grabber_project(&id).map_err(err)
}

#[tauri::command]
pub async fn download_grabbed(
    core: State<'_, Core>,
    project_id: String,
    urls: Vec<String>,
    save_dir: PathBuf,
    keep_structure: bool,
    mode: StartMode,
) -> Cmd {
    if !save_dir.is_absolute() {
        return Err("Choose a folder to save to".into());
    }
    core.download_grabbed(&project_id, &urls, Some(save_dir), keep_structure, mode)
        .map_err(err)?;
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

/// For each address, the download that has it in the list already.
#[tauri::command]
pub async fn already_listed(core: State<'_, Core>, urls: Vec<String>) -> Cmd<Vec<Option<String>>> {
    Ok(core.all_listed(&urls))
}

/// Whether a file of this name is already in the folder the video would be saved into.
#[tauri::command]
pub async fn video_file_exists(
    core: State<'_, Core>,
    page_url: String,
    save_dir: Option<PathBuf>,
    file_name: String,
    audio: bool,
) -> Cmd<bool> {
    Ok(core.video_file_exists(&page_url, save_dir, &file_name, audio))
}

#[tauri::command]
pub async fn is_archive(core: State<'_, Core>, id: String) -> Cmd<bool> {
    Ok(core.is_finished_archive(&id))
}

/// A listing, or why there is none.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveContents {
    listing: Option<tm_core::archive::Listing>,
    reason: Option<&'static str>,
    detail: Option<String>,
}

#[tauri::command]
pub async fn archive_contents(
    core: State<'_, Core>,
    id: String,
    password: Option<String>,
) -> Cmd<ArchiveContents> {
    Ok(
        match core.archive_contents(&id, password).await.map_err(err)? {
            Ok(listing) => ArchiveContents {
                listing: Some(listing),
                reason: None,
                detail: None,
            },
            Err(e) => ArchiveContents {
                listing: None,
                reason: Some(e.reason()),
                detail: Some(e.to_string()),
            },
        },
    )
}

#[tauri::command]
pub async fn extract_archive(
    core: State<'_, Core>,
    id: String,
    password: Option<String>,
    remember: bool,
) -> Cmd<ExtractOutcome> {
    core.extract_item(&id, password, remember)
        .await
        .map_err(err)
}

/// Shows the folder an archive of the list was extracted into.
#[tauri::command]
pub async fn open_extracted(app: AppHandle, core: State<'_, Core>, id: String) -> Cmd {
    let folder = core
        .item(&id)
        .as_ref()
        .and_then(tm_core::manager::archive_note)
        .and_then(|n| n.folder)
        .filter(|f| f.is_dir())
        .ok_or("The folder is no longer there")?;
    app.opener()
        .open_path(folder.to_string_lossy(), None::<&str>)
        .map_err(err)
}

/// The files in the ZIP a Download file window is about to download.
#[tauri::command]
pub async fn zip_contents(core: State<'_, Core>, id: String) -> Cmd<Vec<ZipFile>> {
    core.zip_contents(&id).await.map_err(err)
}

/// Downloads one file of it. Its progress comes as "zipProgress" events.
#[tauri::command]
pub async fn extract_zip_file(
    core: State<'_, Core>,
    id: String,
    index: u32,
    dir: PathBuf,
) -> Cmd<PathBuf> {
    if !dir.is_absolute() {
        return Err("Choose a folder to save to".into());
    }
    core.extract_zip_file(&id, index, &dir).await.map_err(err)
}

#[tauri::command]
pub async fn cancel_zip_file(core: State<'_, Core>, id: String, index: u32) -> Cmd {
    core.cancel_zip_file(&id, index);
    Ok(())
}

/// ffmpeg reads names like `concat:…` as instructions: only full paths of files that exist.
fn local_files(paths: &[PathBuf]) -> Cmd {
    match paths.iter().find(|p| !p.is_absolute() || !p.exists()) {
        Some(p) => Err(format!("Not found: {}", p.display())),
        None => Ok(()),
    }
}

#[tauri::command]
pub async fn media_inspect(core: State<'_, Core>, paths: Vec<PathBuf>) -> Cmd<Vec<MediaInfo>> {
    local_files(&paths)?;
    Ok(core.media_inspect(paths).await)
}

#[tauri::command]
pub async fn media_plan(
    core: State<'_, Core>,
    files: Vec<MediaInfo>,
    target_bytes: u64,
) -> Cmd<Vec<ShrinkPlan>> {
    Ok(core.media_plan(&files, target_bytes))
}

#[tauri::command]
pub async fn media_start(core: State<'_, Core>, request: MediaRequest) -> Cmd<Vec<MediaJob>> {
    local_files(match &request {
        MediaRequest::Convert { paths, .. }
        | MediaRequest::Shrink { paths, .. }
        | MediaRequest::Zip { paths } => paths,
    })?;
    core.media_start(request).map_err(err)
}

#[tauri::command]
pub async fn media_jobs(core: State<'_, Core>) -> Cmd<Vec<MediaJob>> {
    Ok(core.media_jobs())
}

#[tauri::command]
pub async fn media_cancel(core: State<'_, Core>, id: String) -> Cmd {
    core.media_cancel(&id);
    Ok(())
}

#[tauri::command]
pub async fn media_clear(core: State<'_, Core>) -> Cmd<Vec<MediaJob>> {
    Ok(core.media_clear())
}

/// Shows the result of a finished job in its folder.
#[tauri::command]
pub async fn media_reveal(app: AppHandle, core: State<'_, Core>, id: String) -> Cmd {
    let path = core
        .media_jobs()
        .into_iter()
        .find(|j| j.id == id)
        .and_then(|j| j.output)
        .filter(|p| p.exists())
        .ok_or("The file is no longer there")?;
    app.opener().reveal_item_in_dir(path).map_err(err)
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
