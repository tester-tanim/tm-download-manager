// Mirrors of the types tm-core serializes (camelCase).

export type Status =
  | "idle"
  | "queued"
  | "connecting"
  | "downloading"
  | "retrying"
  | "paused"
  | "processing"
  | "completed"
  | "failed";

export type ItemKind = "http" | "ftp" | "hls" | "dash" | "video" | "torrent" | "received";

export interface Item {
  id: string;
  kind: ItemKind;
  url: string;
  finalUrl: string | null;
  fileName: string;
  saveDir: string;
  size: number | null;
  downloaded: number;
  status: Status;
  error: string | null;
  category: string;
  queueId: string | null;
  description: string;
  referer: string | null;
  addedAt: number;
  lastTryAt: number | null;
  finishedAt: number | null;
  resumable: boolean | null;
  connections: number;
  speedLimit: number;
  checksum: string | null;
  trashed: boolean;
  position: number;
  priority: number;
}

export interface Progress {
  id: string;
  status: Status;
  downloaded: number;
  size: number | null;
  speed: number;
  etaSecs: number | null;
  connections: number;
  detail: string | null;
  fraction?: number | null;
}

export type SegmentState = "active" | "idle" | "done" | "retrying" | "failed";

export interface Segment {
  start: number;
  pos: number;
  end: number;
  speed: number;
  state: SegmentState;
}

export interface ItemDetails {
  item: Item;
  segments: Segment[];
  progress: Progress | null;
  speedHistory: number[];
}

export interface Category {
  id: string;
  name: string;
  icon: string;
  extensions: string[];
  saveDir: string | null;
  builtin: boolean;
  position: number;
}

export interface Queue {
  id: string;
  name: string;
  maxConcurrent: number;
  speedLimit: number;
  builtin: boolean;
  running: boolean;
}

export interface Activity {
  id: number;
  itemId: string;
  at: number;
  event: string;
  name: string;
  detail: string;
}

export interface BackupInfo {
  name: string;
  at: number;
  size: number;
}

export type Theme = "system" | "dark" | "light";
export type ProxyMode = "none" | "system" | "http" | "socks5";
export type Conflict = "ask" | "rename" | "overwrite";

/** The parts of the core settings the UI edits. Unknown fields are kept by the core. */
export interface VideoSettings {
  ytdlpPath: string;
  ffmpegPath: string;
  autoUpdate: boolean;
  preferredHeight: number;
  preferredCodec: string;
  container: "mp4" | "mkv" | "webm";
  remuxToMp4: boolean;
  removeAfterRemux: boolean;
  audioFormat: string;
  embedSubtitles: boolean;
  writeSubtitles: boolean;
  subtitleFormat: "srt" | "original";
  subtitleLangs: string;
  autoSubtitles: boolean;
  embedThumbnail: boolean;
  embedMetadata: boolean;
  embedChapters: boolean;
  sponsorblock: "off" | "mark" | "remove";
  accelerate: boolean;
  cookiesFromBrowser: string;
  fileTemplate: string;
  numberPlaylistVideos: boolean;
  playlistFolder: boolean;
  audioOnly: boolean;
}

export interface Settings {
  video: VideoSettings;
  capture: {
    enabled: boolean;
    extensions: string[];
    excludedSites: string[];
    minSizeKb: number;
    bypassKey: string;
    holdToCapture: boolean;
    privateWindows: boolean;
    formDownloads: boolean;
    mimeTypes: string[];
    disabledBrowsers: string[];
    videoButton: boolean;
    videoButtonStyle: "full" | "compact";
    videoMinDurationSecs: number;
    videoHiddenSites: string[];
  };
  general: {
    launchAtStartup: boolean;
    startMinimized: boolean;
    closeToTray: boolean;
    showCaptureDialog: boolean;
    showCompletionDialog: boolean;
    notifications: boolean;
    confirmDelete: boolean;
    useTrash: boolean;
    checkUpdates: boolean;
    backupKeep: number;
  };
  appearance: { theme: Theme };
  downloads: {
    defaultDir: string;
    useCategoryFolders: boolean;
    defaultConnections: number;
    conflict: Conflict;
    maxRetries: number;
    maxSimultaneous: number;
    speedLimit: number;
    speedLimiterEnabled: boolean;
    continueOnStart: boolean;
    useServerTimestamp: boolean;
    markOfTheWeb: boolean;
    verifyChecksums: boolean;
  };
  connection: {
    userAgent: string;
    connectTimeoutSecs: number;
    readTimeoutSecs: number;
    maxConnectionsPerHost: number;
    networkInterface: string;
    bufferKib: number;
  };
  proxy: {
    mode: ProxyMode;
    address: string;
    username: string;
    password: string;
    onlyListed: boolean;
    onlyFor: string[];
  };
}

export interface Integration {
  hostFound: boolean;
  hostPath: string;
  browsers: { browser: string; name: string; registered: boolean }[];
  extensionFolder: string | null;
  connected: boolean;
  extensionVersion: string | null;
  extensionOutdated: boolean;
}

export interface Bootstrap {
  version: string;
  items: Item[];
  categories: Category[];
  queues: Queue[];
  settings: Settings;
  dataDir: string;
  captures: Capture[];
}

export type UpdateStatus =
  | { state: "idle" | "checking" | "upToDate" }
  | { state: "available"; version: string; notes: string; canInstall: boolean }
  | { state: "downloading"; version: string; received: number; total: number | null }
  | { state: "ready"; version: string; notes: string }
  | { state: "installing"; version: string }
  | { state: "failed"; message: string };

export interface Batch {
  id: string;
  title: string;
  entries: { url: string; fileName: string; size: number | null }[];
}

export interface Capture {
  id: string;
  source: "manual" | "browser" | "clipboard" | "batch" | "grabber";
  kind: ItemKind;
  url: string;
  finalUrl: string | null;
  fileName: string;
  size: number | null;
  mime: string | null;
  resumable: boolean | null;
  category: string;
  saveDir: string;
  description: string;
  probing: boolean;
  probeError: string | null;
  exists: boolean;
  needsAuth: boolean;
  already?: string | null;
}

export type StartMode = { type: "now" } | { type: "later" } | { type: "queue"; queueId: string };

export interface CaptureDecision {
  id: string;
  fileName?: string;
  saveDir?: string;
  category?: string;
  description?: string;
  mode: StartMode;
  username?: string;
  password?: string;
  conflict?: Conflict;
}

export type ItemPatch = Partial<{
  fileName: string;
  saveDir: string;
  description: string;
  category: string;
  queueId: string | null;
  url: string;
  connections: number;
  speedLimit: number;
  priority: number;
  checksum: string | null;
  username: string;
  password: string;
}>;

/** A video page waiting for its quality to be picked. */
export interface VideoRequest {
  id: string;
  pageUrl: string;
  title: string | null;
  /** The quality picked in the browser's menu, if any. */
  preselected: string | null;
}

export interface VideoChoice {
  id: string;
  kind: "video" | "audio";
  label: string;
  subLabel: string;
  height?: number | null;
  fps?: number | null;
  hdr: boolean;
  estSize?: number | null;
  audioFormat?: string | null;
  audioBitrateKbps?: number | null;
  audioLang?: string;
  [other: string]: unknown;
}

export interface Chapter {
  start: number;
  end: number;
  title: string;
}

export interface SubtitleTrack {
  lang: string;
  name: string | null;
  auto: boolean;
}

export interface PlaylistEntry {
  url: string;
  title: string | null;
  duration: number | null;
}

export type VideoProbe =
  | {
      kind: "video";
      title: string;
      uploader: string | null;
      channel: string | null;
      duration: number | null;
      isLive: boolean;
      chapters: Chapter[];
      subtitles: SubtitleTrack[];
      choices: VideoChoice[];
      audioLanguages?: string[];
      hasDrm: boolean;
      thumbnail: string | null;
    }
  | { kind: "playlist"; title: string | null; uploader: string | null; entries: PlaylistEntry[] };

export interface VideoDecision {
  captureId: string;
  pageUrl: string;
  choice: VideoChoice;
  options: Record<string, unknown>;
  saveDir?: string;
  title?: string;
  thumbnail?: string;
  duration?: number;
  entries: { url: string; title: string | null; index: number }[];
  mode: StartMode;
  oneAtATime?: boolean;
  playlistFolder?: boolean;
  section?: { start: number; end: number };
  fileName?: string;
  conflict?: Conflict;
}

export interface ToolInfo {
  path: string | null;
  version: string | null;
  source: string;
}

export interface ToolStatus {
  ytDlp: ToolInfo;
  ffmpeg: ToolInfo;
  ffprobe: ToolInfo;
  deno: ToolInfo;
}

export interface ToolProgress {
  tool: string;
  downloaded: number;
  total: number | null;
}

export type CoreEvent =
  | { type: "itemsAdded"; payload: Item[] }
  | { type: "itemUpdated"; payload: Item }
  | { type: "itemsRemoved"; payload: string[] }
  | { type: "progress"; payload: Progress[] }
  | { type: "queuesChanged"; payload: Queue[] }
  | { type: "categoriesChanged"; payload: Category[] }
  | { type: "settingsChanged"; payload: Settings }
  | { type: "captureRequested"; payload: Capture }
  | { type: "captureUpdated"; payload: Capture }
  | { type: "completed"; payload: Item }
  | { type: "failed"; payload: Item }
  | { type: "toolsProgress"; payload: ToolProgress }
  | { type: "notify"; payload: { title: string; body: string } };
