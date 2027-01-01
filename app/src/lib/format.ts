import { formatNumber, locale, t, together } from "../i18n/index.ts";

const UNITS = ["B", "KB", "MB", "GB", "TB"];

function inUnits(bytes: number | null | undefined, suffix: string): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "—";
  let v = bytes;
  let u = 0;
  while (v >= 1024 && u < UNITS.length - 1) {
    v /= 1024;
    u += 1;
  }
  const digits = u === 0 || v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return together(`${formatNumber(v, digits)} ${UNITS[u]}${suffix}`);
}

export const formatBytes = (bytes: number | null | undefined): string => inUnits(bytes, "");

export const formatSpeed = (bytesPerSec: number): string =>
  bytesPerSec > 0 ? inUnits(bytesPerSec, "/s") : "—";

export function formatDuration(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || !Number.isFinite(secs) || secs < 0) return "—";
  const s = Math.round(secs);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return t("time.hours", { h, m });
  if (m > 0) return t("time.minutes", { m, s: s % 60 });
  return t("time.seconds", { s });
}

/** One formatter per language: making them is slow, and the list shows many dates. */
const dates = new Map<string, Intl.DateTimeFormat>();

export function formatDate(ms: number | null | undefined): string {
  if (!ms) return "—";
  let format = dates.get(locale());
  if (!format) {
    format = new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeStyle: "short" });
    dates.set(locale(), format);
  }
  return format.format(ms);
}

/** Share done, 0 to 1; `null` while the size is unknown. */
export function fractionOf(
  downloaded: number,
  size: number | null | undefined,
  fraction?: number | null,
): number | null {
  if (fraction !== null && fraction !== undefined) return Math.min(1, Math.max(0, fraction));
  if (!size || size <= 0) return null;
  return Math.min(1, downloaded / size);
}

/** Where a file is, written the way its folder is: `\\` on Windows, `/` elsewhere. */
export function filePath(dir: string, name: string): string {
  const separator = dir.startsWith("/") ? "/" : "\\";
  return dir.endsWith(separator) ? dir + name : dir + separator + name;
}
