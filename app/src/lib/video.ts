// Choosing from a video's qualities: the list shown, the default pick and typed times.

import type { VideoChoice } from "./types.ts";

/** `1:05`, `1:02:03`. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}

/** Whole seconds from `83`, `1:23` or `1:02:03`; `null` for anything else. */
export function parseTime(text: string): number | null {
  const parts = text.trim().split(":");
  if (parts.length > 3 || !parts.every((p) => /^\d+$/.test(p))) return null;
  const numbers = parts.map(Number);
  if (numbers.slice(1).some((n) => n >= 60)) return null;
  return numbers.reduce((total, n) => total * 60 + n, 0);
}

const preset = (id: string, kind: "video" | "audio", label: string, extra: Partial<VideoChoice> = {}): VideoChoice => ({
  id,
  kind,
  label,
  subLabel: "",
  hdr: false,
  container: "mp4",
  accelerable: false,
  ...extra,
});

/** What several videos at once offer: each video's formats are only read when it is downloaded. */
export const PLAYLIST_CHOICES: VideoChoice[] = [
  preset("best", "video", "Best available"),
  preset("v2160", "video", "2160p", { height: 2160 }),
  preset("v1440", "video", "1440p", { height: 1440 }),
  preset("v1080", "video", "1080p", { height: 1080 }),
  preset("v720", "video", "720p", { height: 720 }),
  preset("v480", "video", "480p", { height: 480 }),
  preset("v360", "video", "360p", { height: 360 }),
  preset("a-mp3", "audio", "MP3", { audioFormat: "mp3", audioBitrateKbps: 320 }),
  preset("a-m4a", "audio", "M4A", { audioFormat: "m4a" }),
  preset("a-opus", "audio", "Opus", { audioFormat: "opus" }),
  preset("a-flac", "audio", "FLAC", { audioFormat: "flac" }),
];

/** One row per resolution, frame rate and range; one row per audio format. */
export function splitChoices(all: VideoChoice[]): { video: VideoChoice[]; audio: VideoChoice[] } {
  const seen = new Set<string>();
  const once = (key: string) => !seen.has(key) && !!seen.add(key);
  return {
    video: all.filter((c) => c.kind === "video" && once(`v:${c.height ?? 0}:${Math.round(c.fps ?? 0)}:${c.hdr}`)),
    audio: all.filter((c) => c.kind === "audio" && once(`a:${c.audioFormat ?? ""}`)),
  };
}

/** The best quality no taller than the preferred height (0 = the best there is). */
export function defaultVideo(video: VideoChoice[], preferredHeight: number): VideoChoice | undefined {
  if (!preferredHeight) return video[0];
  // "Best available" has no height: it isn't known to be no taller than anything.
  return video.find((c) => !!c.height && c.height <= preferredHeight) ?? video.at(-1);
}

export const splitLangs = (text: string): string[] =>
  text
    .split(/[,\s]+/)
    .map((l) => l.trim())
    .filter(Boolean);
