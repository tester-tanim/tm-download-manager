import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  Activity,
  BackupInfo,
  Bootstrap,
  Capture,
  CaptureDecision,
  Category,
  Batch,
  CoreEvent,
  Integration,
  ItemDetails,
  ItemPatch,
  StartMode,
  ToolStatus,
  UpdateStatus,
  VideoChoice,
  VideoDecision,
  VideoProbe,
  VideoRequest,
} from "./types.ts";

export const api = {
  bootstrap: () => invoke<Bootstrap>("bootstrap"),
  updateSettings: (patch: unknown) => invoke<void>("update_settings", { patch }),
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
  confirmBatch: (id: string, urls: string[], mode: StartMode) =>
    invoke<void>("confirm_batch", { decision: { id, urls, mode } }),
  integrationStatus: () => invoke<Integration>("integration_status"),
  repairIntegration: () => invoke<void>("repair_integration"),
  openVideoUrl: (url: string) => invoke<void>("open_video_url", { url }),
  getVideo: (id: string) => invoke<VideoRequest | null>("get_video", { id }),
  probeVideo: (url: string) => invoke<VideoProbe>("probe_video", { url }),
  confirmVideo: (decision: VideoDecision) => invoke<void>("confirm_video", { decision }),
  cancelVideo: (id: string) => invoke<void>("cancel_video", { id }),
  videoFileName: (pageUrl: string, title: string, choice: VideoChoice, options: unknown) =>
    invoke<string>("video_file_name", { pageUrl, title, choice, options }),
  videoFileExists: (saveDir: string | null, fileName: string, audio: boolean) =>
    invoke<boolean>("video_file_exists", { saveDir, fileName, audio }),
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

export async function pickJsonToOpen(): Promise<string | null> {
  const picked = await open({ filters: [{ name: "JSON", extensions: ["json"] }] });
  return typeof picked === "string" ? picked : null;
}

export const pickJsonToSave = (name: string) =>
  save({ defaultPath: name, filters: [{ name: "JSON", extensions: ["json"] }] });
