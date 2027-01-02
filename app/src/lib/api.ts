import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  Activity,
  ArchiveContents,
  BackupInfo,
  Bootstrap,
  Capture,
  CaptureDecision,
  Category,
  Batch,
  CoreEvent,
  ExtractOutcome,
  Integration,
  ItemDetails,
  ItemPatch,
  MediaInfo,
  MediaJob,
  MediaRequest,
  ShrinkPlan,
  ZipFile,
  StartMode,
  ToolStatus,
  UpdateStatus,
  VideoChoice,
  VideoDecision,
  VideoProbe,
  VideoRequest,
  GrabberConfig,
  GrabberProject,
  LinkCheck,
  PendingAction,
  Queue,
  Statistics,
} from "./types.ts";

export const api = {
  bootstrap: () => invoke<Bootstrap>("bootstrap"),
  updateSettings: (patch: unknown) => invoke<void>("update_settings", { patch }),
  setShellTexts: (texts: Record<string, string>) => invoke<void>("set_shell_texts", { texts }),
  togglePanel: (panel: "mini" | "drop") => invoke<void>("toggle_panel", { panel }),
  showMain: () => invoke<void>("show_main"),
  trySound: (kind: string) => invoke<void>("try_sound", { kind }),
  lockState: () => invoke<{ hasPassword: boolean; locked: boolean }>("lock_state"),
  lockNow: () => invoke<void>("lock_now"),
  unlock: (password: string) => invoke<boolean>("unlock", { password }),
  setPassword: (current: string, next: string) => invoke<void>("set_password", { current, new: next }),
  addUrl: (url: string, username?: string, password?: string, checksum?: string) =>
    invoke<Capture>("add_url", { url, username, password, checksum }),
  getCapture: (id: string) => invoke<Capture | null>("get_capture", { id }),
  confirmCapture: (decision: CaptureDecision) => invoke<void>("confirm_capture", { decision }),
  cancelCapture: (id: string) => invoke<void>("cancel_capture", { id }),
  reprobeCapture: (id: string, username: string, password: string) =>
    invoke<void>("reprobe_capture", { id, username, password }),
  startItems: (ids: string[]) => invoke<void>("start_items", { ids }),
  pauseItems: (ids: string[]) => invoke<void>("pause_items", { ids }),
  pauseAll: () => invoke<void>("pause_all"),
  resumeAll: () => invoke<void>("resume_all"),
  deleteItems: (ids: string[], deleteFiles: boolean, permanent: boolean) =>
    invoke<void>("delete_items", { ids, deleteFiles, permanent }),
  restoreItems: (ids: string[]) => invoke<void>("restore_items", { ids }),
  emptyTrash: () => invoke<void>("empty_trash"),
  removeCompleted: () => invoke<void>("remove_completed"),
  redownload: (id: string) => invoke<void>("redownload", { id }),
  updateItem: (id: string, patch: ItemPatch) => invoke<void>("update_item", { id, patch }),
  itemDetails: (id: string) => invoke<ItemDetails | null>("item_details", { id }),
  openItem: (id: string) => invoke<void>("open_item", { id }),
  revealItem: (id: string) => invoke<void>("reveal_item", { id }),
  upsertCategory: (category: Category) => invoke<void>("upsert_category", { category }),
  deleteCategory: (id: string) => invoke<void>("delete_category", { id }),
  activity: (itemId: string | null, limit: number) => invoke<Activity[]>("activity", { itemId, limit }),
  adapters: () => invoke<{ name: string; address: string }[]>("adapters"),
  backups: () => invoke<BackupInfo[]>("backups"),
  backupNow: () => invoke<BackupInfo>("backup_now"),
  restoreBackup: (name: string) => invoke<void>("restore_backup", { name }),
  exportSettings: (path: string) => invoke<void>("export_settings", { path }),
  importSettings: (path: string) => invoke<void>("import_settings", { path }),
  exportList: (path: string) => invoke<void>("export_list", { path }),
  importList: (path: string) => invoke<number>("import_list", { path }),
  openDetails: (id: string) => invoke<void>("open_details", { id }),
  closeWindow: () => invoke<void>("close_window"),
  getBatch: (id: string) => invoke<Batch | null>("get_batch", { id }),
  confirmBatch: (id: string, urls: string[], mode: StartMode, choice: VideoChoice | null, oneAtATime: boolean) =>
    invoke<void>("confirm_batch", { decision: { id, urls, mode, choice, oneAtATime } }),
  /** For each address, the id of the download that has it already. */
  alreadyListed: (urls: string[]) => invoke<(string | null)[]>("already_listed", { urls }),
  batchFromText: (text: string) => invoke<void>("batch_from_text", { text }),
  upsertQueue: (queue: Queue) => invoke<void>("upsert_queue", { queue }),
  deleteQueue: (id: string) => invoke<void>("delete_queue", { id }),
  startQueue: (id: string) => invoke<void>("start_queue", { id }),
  stopQueue: (id: string) => invoke<void>("stop_queue", { id }),
  assignToQueue: (ids: string[], queueId: string | null) => invoke<void>("assign_to_queue", { ids, queueId }),
  moveInQueue: (ids: string[], delta: number) => invoke<void>("move_in_queue", { ids, delta }),
  nextRuns: () => invoke<[string, string | null][]>("next_runs"),
  pendingPostAction: () => invoke<PendingAction | null>("pending_post_action"),
  cancelPostAction: () => invoke<void>("cancel_post_action"),
  statistics: () => invoke<Statistics>("statistics"),
  clearStatistics: () => invoke<void>("clear_statistics"),
  checkLinks: (ids: string[]) => invoke<LinkCheck[]>("check_links", { ids }),
  grabberProjects: () => invoke<GrabberProject[]>("grabber_projects"),
  startGrabber: (projectId: string | null, name: string, config: GrabberConfig) =>
    invoke<GrabberProject>("start_grabber", { projectId, name, config }),
  stopGrabber: (id: string) => invoke<void>("stop_grabber", { id }),
  deleteGrabberProject: (id: string) => invoke<void>("delete_grabber_project", { id }),
  downloadGrabbed: (projectId: string, urls: string[], saveDir: string, keepStructure: boolean, mode: StartMode) =>
    invoke<void>("download_grabbed", { projectId, urls, saveDir, keepStructure, mode }),
  integrationStatus: () => invoke<Integration>("integration_status"),
  repairIntegration: () => invoke<void>("repair_integration"),
  openExtensionFolder: () => invoke<void>("open_extension_folder"),
  openVideoUrl: (url: string) => invoke<void>("open_video_url", { url }),
  getVideo: (id: string) => invoke<VideoRequest | null>("get_video", { id }),
  probeVideo: (url: string) => invoke<VideoProbe>("probe_video", { url }),
  confirmVideo: (decision: VideoDecision) => invoke<void>("confirm_video", { decision }),
  cancelVideo: (id: string) => invoke<void>("cancel_video", { id }),
  videoFileName: (pageUrl: string, title: string, choice: VideoChoice, options: unknown) =>
    invoke<string>("video_file_name", { pageUrl, title, choice, options }),
  videoFileExists: (pageUrl: string, saveDir: string | null, fileName: string, audio: boolean) =>
    invoke<boolean>("video_file_exists", { pageUrl, saveDir, fileName, audio }),
  isArchive: (id: string) => invoke<boolean>("is_archive", { id }),
  archiveContents: (id: string, password?: string) =>
    invoke<ArchiveContents>("archive_contents", { id, password }),
  extractArchive: (id: string, password?: string, remember = false) =>
    invoke<ExtractOutcome>("extract_archive", { id, password, remember }),
  openExtracted: (id: string) => invoke<void>("open_extracted", { id }),
  zipContents: (id: string) => invoke<ZipFile[]>("zip_contents", { id }),
  extractZipFile: (id: string, index: number, dir: string) =>
    invoke<string>("extract_zip_file", { id, index, dir }),
  cancelZipFile: (id: string, index: number) => invoke<void>("cancel_zip_file", { id, index }),
  mediaInspect: (paths: string[]) => invoke<MediaInfo[]>("media_inspect", { paths }),
  mediaPlan: (files: MediaInfo[], targetBytes: number) =>
    invoke<ShrinkPlan[]>("media_plan", { files, targetBytes }),
  mediaStart: (request: MediaRequest) => invoke<MediaJob[]>("media_start", { request }),
  mediaJobs: () => invoke<MediaJob[]>("media_jobs"),
  mediaCancel: (id: string) => invoke<void>("media_cancel", { id }),
  mediaClear: () => invoke<MediaJob[]>("media_clear"),
  mediaReveal: (id: string) => invoke<void>("media_reveal", { id }),
  toolStatus: () => invoke<ToolStatus>("tool_status"),
  ensureTools: () => invoke<ToolStatus>("ensure_tools"),
  updateYtdlp: () => invoke<unknown>("update_ytdlp"),
  updateStatus: () => invoke<UpdateStatus>("update_status"),
  checkForUpdates: () => invoke<void>("check_for_updates"),
  downloadUpdate: () => invoke<void>("download_update"),
  installUpdate: () => invoke<void>("install_update"),
  openReleases: () => invoke<void>("open_releases"),
};

export const onCoreEvent = (handler: (event: CoreEvent) => void) =>
  listen<CoreEvent>("core", (e) => handler(e.payload));

export async function pickFolder(current?: string): Promise<string | null> {
  const picked = await open({ directory: true, defaultPath: current });
  return typeof picked === "string" ? picked : null;
}

export const pickFiles = async (): Promise<string[]> => (await open({ multiple: true })) ?? [];

export async function pickProgram(): Promise<string | null> {
  const picked = await open({ filters: [{ name: "Programs", extensions: ["exe"] }] });
  return typeof picked === "string" ? picked : null;
}

/** Windows plays WAV files without another program. */
export async function pickSound(): Promise<string | null> {
  const picked = await open({ filters: [{ name: "WAV", extensions: ["wav"] }] });
  return typeof picked === "string" ? picked : null;
}

export async function pickJsonToOpen(): Promise<string | null> {
  const picked = await open({ filters: [{ name: "JSON", extensions: ["json"] }] });
  return typeof picked === "string" ? picked : null;
}

export const pickJsonToSave = (name: string) =>
  save({ defaultPath: name, filters: [{ name: "JSON", extensions: ["json"] }] });

/** A download list: this app's JSON or CSV, or another download manager's. */
export async function pickListToOpen(): Promise<string | null> {
  const picked = await open({
    filters: [
      { name: "Download lists", extensions: ["json", "csv", "txt", "ef2", "html", "htm"] },
      { name: "All files", extensions: ["*"] },
    ],
  });
  return typeof picked === "string" ? picked : null;
}

export const pickListToSave = (name: string) =>
  save({
    defaultPath: name,
    filters: [
      { name: "JSON", extensions: ["json"] },
      { name: "CSV (spreadsheet)", extensions: ["csv"] },
    ],
  });
