// Days and totals for the statistics. Days are the core's: "YYYY-MM-DD" on this computer.

import type { Total } from "./types.ts";

export function dayKey(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** The last `count` days up to the one of `now`, oldest first. */
export function lastDays(count: number, now: number): string[] {
  const out: string[] = [];
  const d = new Date(now);
  // Noon, so a clock change can't skip or repeat a day.
  d.setHours(12, 0, 0, 0);
  for (let i = count - 1; i >= 0; i -= 1) {
    const day = new Date(d);
    day.setDate(d.getDate() - i);
    out.push(dayKey(day.getTime()));
  }
  return out;
}

/** Files and bytes of the days from `since` on ("" = all). */
export function totalSince(days: Total[], since: string): { files: number; bytes: number } {
  return days
    .filter((d) => d.key >= since)
    .reduce((sum, d) => ({ files: sum.files + d.files, bytes: sum.bytes + d.bytes }), { files: 0, bytes: 0 });
}
