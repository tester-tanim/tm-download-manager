/** Messages between content scripts / popup / options and the background (field `kind`). */
import type { ElementSource, MediaItem } from './media';
import type { BatchKind, VideoStream } from './protocol';
import type { StoredState } from './settings';

export type ConnectionState = 'unknown' | 'connected' | 'app_down' | 'host_missing' | 'error';

export interface ConnectionInfo {
  state: ConnectionState;
  appVersion?: string;
  error?: string;
  errorCode?: string;
  checkedAt?: number;
}

export interface VideoOption {
  id: string;
  label: string;
  detail?: string;
  /** `element` = a source of the hovered <video> itself; `stream` = anything else sniffed in the tab. */
  group: 'element' | 'video' | 'audio' | 'stream';
  /** For app-resolved formats. */
  formatId?: string;
  /** For sniffed streams. */
  stream?: VideoStream;
}

export interface VideoOptionsResult {
  source: 'probe' | 'sniffed';
  /** The page the app read the formats from (the hovered post on a feed); downloads use it. */
  pageUrl?: string;
  title?: string;
  options: VideoOption[];
  notice?: string;
}

export type InternalMessage =
  | { kind: 'bypass'; url?: string; ts: number }
  | { kind: 'videoOptions'; pageUrl: string; title: string; sources?: ElementSource[]; postUrl?: string }
  /** The button appeared on a YouTube video: read its qualities ahead of the click. */
  | { kind: 'videoEarly'; pageUrl: string }
  | { kind: 'videoDownload'; pageUrl: string; title: string; option: VideoOption }
  | { kind: 'popupState'; tabId: number }
  | { kind: 'refreshStatus' }
  | { kind: 'downloadMedia'; tabId: number; key: string; variant?: StreamQuality }
  /** The qualities an HLS/DASH stream in the popup declares. */
  | { kind: 'streamQualities'; tabId: number; key: string }
  /** The popup's Clear: forget the media found on this tab so far (#234). */
  | { kind: 'clearMedia'; tabId: number }
  | { kind: 'collect'; tabId: number; mode: BatchKind; frameId?: number }
  | { kind: 'setPaused'; paused: boolean }
  | { kind: 'openApp'; page?: 'main' | 'browserIntegration' | 'settings' }
  | { kind: 'syncSettings' }
  | { kind: 'saveSettings'; settings: unknown };

export interface PopupState {
  connection: ConnectionInfo;
  media: MediaItem[];
  state: StoredState;
  tabUrl?: string;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  /** A failure the popup words itself, such as `page_blocked`. */
  code?: string;
  count?: number;
}

/** One quality of an HLS/DASH stream: its place in the manifest and its name ("720p"). */
export interface StreamQuality {
  index: number;
  label: string;
}
