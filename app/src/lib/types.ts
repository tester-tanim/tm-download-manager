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
  request?: { archive?: ArchiveNote };
}

export type ArchiveState = "extracting" | "extracted" | "needsPassword" | "waiting" | "failed";

/** What became of a finished archive's extraction. */
export interface ArchiveNote {
  state: ArchiveState;
  folder?: string;
  reason?: string;
  detail?: string;
  skipped: number;
  deleted: boolean;
}

export interface ArchiveContents {
  listing: {
    entries: { path: string; size: number; folder: boolean; encrypted: boolean; skipped: boolean }[];
    files: number;
    skipped: number;
    size: number;
  } | null;
  reason: string | null;
  detail: string | null;
}

export interface ExtractOutcome {
  folder: string | null;
  reason: string | null;
  detail: string | null;
  skipped: number;
}

/** A file of a ZIP that isn't downloaded yet. */
export interface ZipFile {
  index: number;
  path: string;
  size: number;
  encrypted: boolean;
  extractable: boolean;
}

export type MediaTarget = "mp3" | "m4a" | "wav" | "flac" | "ogg" | "jpg" | "png" | "webp" | "mp4" | "webm" | "gif";

export interface MediaInfo {
  path: string;
  name: string;
  size: number;
  kind: "image" | "audio" | "video" | "other";
  targets: MediaTarget[];
  problem: string | null;
  [other: string]: unknown;
}

export interface ShrinkPlan {
  verdict: "ok" | "alreadySmall" | "tooLong" | "unknown";
  grade: "low" | "ok" | "good" | null;
  estSize: number | null;
}

export type MediaRequest =
  | { op: "convert"; paths: string[]; target: MediaTarget; quality: "standard" | "high" }
  | { op: "shrink"; paths: string[]; targetBytes: number; label: string }
  | { op: "zip"; paths: string[] };

export interface MediaJob {
  id: string;
  name: string;
  output: string | null;
  state: "queued" | "preparing" | "running" | "done" | "failed" | "cancelled";
  progress: number | null;
  problem: string | null;
  detail: string | null;
  before: number;
  after: number | null;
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
  position: number;
  schedule: Schedule;
}

/** What happens once a queue (or everything) has finished. */
export type PostAction =
  | { type: "none" | "exit" | "sleep" | "hibernate" | "shutdown" | "lock" | "sound" }
  | { type: "command"; value: string };

export interface Schedule {
  enabled: boolean;
  /** "HH:MM", this computer's time. */
  startTime: string | null;
  stopTime: string | null;
  /** 1 = Monday … 7 = Sunday; empty = every day. */
  days: number[];
  /** Once on this day ("YYYY-MM-DD") instead of repeating. */
  onceDate: string | null;
  retryFailed: boolean;
  onComplete: PostAction;
  wake: boolean;
}

/** A finish action counting down. */
export interface PendingAction {
  action: PostAction;
  seconds: number;
}

/** Files and bytes of one day, site or category. */
export interface Total {
  key: string;
  files: number;
  bytes: number;
}

export interface Statistics {
  days: Total[];
  hosts: Total[];
  categories: Total[];
  total: Total;
  /** Bytes received per day, finished or not. */
  traffic: Total[];
}

export type LinkState = "ok" | "changed" | "login" | "gone" | "refused" | "failed" | "notChecked";

export interface LinkCheck {
  id: string;
  fileName: string;
  state: LinkState;
  size: number | null;
  message: string;
}

export type GrabberScope = "sameHost" | "sameDomain" | "subPath" | "any";

export interface GrabberLogin {
  username: string;
  password: string;
  /** A password is saved; it isn't sent to the window. */
  hasPassword?: boolean;
  formUrl: string | null;
  formFields: [string, string][];
}

export interface GrabberConfig {
  startUrl: string;
  depth: number;
  scope: GrabberScope;
  extensions: string[];
  includeEmbedded: boolean;
  filesAnyHost: boolean;
  exclude: string[];
  respectRobots: boolean;
  login: GrabberLogin | null;
}

export interface FoundFile {
  url: string;
  fileName: string;
  size: number | null;
  mime: string | null;
  referer: string;
  depth: number;
}

export interface GrabberProject {
  id: string;
  name: string;
  config: Partial<GrabberConfig>;
  results: { files: FoundFile[]; pages: number; running: boolean };
  createdAt: number;
  updatedAt: number;
}

export type GrabberEvent =
  | { type: "pageVisited"; url: string; depth: number; pages: number; queued: number }
  | { type: "fileFound"; file: FoundFile }
  | { type: "pageError"; url: string; error: string }
  | { type: "finished"; pages: number; files: number; cancelled: boolean };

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

export type Theme = "system" | "dark" | "light" | "scheduled";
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

export interface SiteFolder {
  site: string;
  folder: string;
}

export interface Settings {
  grabber: { defaultDepth: number; maxPages: number; concurrentRequests: number; respectRobots: boolean };
  video: VideoSettings;
  clipboard: { monitor: boolean; ask: boolean };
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
    skipDialogForCategorized: boolean;
    showProgressWindow: boolean;
    progressWindowInBackgroundOnly: boolean;
    completionWindowInBackgroundOnly: boolean;
    noCompletionWindowForQueues: boolean;
    removeDeletedFiles: boolean;
    removeFinishedAfterDays: number;
    removeFinishedAtOnce: boolean;
    hideTrayIcon: boolean;
    notifications: boolean;
    notifyCompleted: boolean;
    notifyFailed: boolean;
    language: string;
    calendar: "jalali" | "gregorian";
    confirmDelete: boolean;
    useTrash: boolean;
    checkUpdates: boolean;
    backupKeep: number;
  };
  appearance: {
    theme: Theme;
    lightFrom: string;
    darkFrom: string;
    accent: string;
    customAccent: string;
    density: "comfortable" | "compact";
    motion: "system" | "full" | "reduced";
    reduceTransparency: boolean;
    uiScale: number;
    visibleColumns: string[];
    columnWidths: Record<string, number>;
    hiddenTools: string[];
  };
  sounds: {
    enabled: boolean;
    onComplete: boolean;
    onFailed: boolean;
    onQueueDone: boolean;
    onAdded: boolean;
    customComplete: string;
    customFailed: string;
    customQueue: string;
    customAdded: string;
  };
  shortcuts: Record<string, string>;
  onboardingDone: boolean;
  lastSeenVersion: string;
  archives: { autoExtract: boolean; deleteAfter: boolean; passwords: string[] };
  antivirus: {
    enabled: boolean;
    kind: "auto" | "defender" | "clamav" | "custom";
    command: string;
    args: string;
    extensions: string[];
    onThreat: "keep" | "delete";
    blockUnscanned: boolean;
  };
  downloads: {
    defaultDir: string;
    useCategoryFolders: boolean;
    defaultConnections: number;
    conflict: Conflict;
    maxRetries: number;
    maxSimultaneous: number;
    speedLimit: number;
    speedLimiterEnabled: boolean;
    speedPresets: number[];
    limiterOffOnStart: boolean;
    continueOnStart: boolean;
    useServerTimestamp: boolean;
    markOfTheWeb: boolean;
    verifyChecksums: boolean;
    openWhenFinished: boolean;
    openTypes: string[];
    siteFolders: SiteFolder[];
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
  entries: { url: string; fileName: string; size: number | null; video: boolean }[];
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
  openWhenFinished?: boolean;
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
  /** The tool is installed. */
  done: boolean;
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
  | { type: "mediaJob"; payload: MediaJob }
  | { type: "zipProgress"; payload: { captureId: string; index: number; done: number; total: number } }
  | { type: "notify"; payload: { title: string; body: string } }
  | { type: "grabber"; payload: { projectId: string; event: GrabberEvent } }
  | { type: "postActionPending"; payload: PendingAction }
  | { type: "postActionCleared" };
