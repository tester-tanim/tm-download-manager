// What the list shows: the sidebar filter, the search box, advanced filters and the sort.

import type { Item, Progress } from "./types.ts";

export type Section =
  | { kind: "all" }
  | { kind: "unfinished" }
  | { kind: "active" }
  | { kind: "completed" }
  | { kind: "recent" }
  | { kind: "failed" }
  | { kind: "trash" }
  | { kind: "category"; id: string }
  | { kind: "queue"; id: string };

export type SortKey = "fileName" | "size" | "status" | "speed" | "eta" | "addedAt" | "priority";
export interface Sort {
  key: SortKey;
  descending: boolean;
}

export interface Filters {
  /** Bytes; 0 = no limit. */
  minSize: number;
  maxSize: number;
  /** Added within this many days; 0 = any time. */
  addedDays: number;
}

export const NO_FILTERS: Filters = { minSize: 0, maxSize: 0, addedDays: 0 };

/** Finished within this long counts as "recently completed". */
export const RECENT_MS = 7 * 24 * 3600 * 1000;

export const isRunning = (status: Item["status"]): boolean =>
  status === "connecting" || status === "downloading" || status === "retrying" || status === "processing";

export function inSection(item: Item, section: Section, now: number): boolean {
  if (section.kind === "trash") return item.trashed;
  if (item.trashed) return false;
  switch (section.kind) {
    case "all":
      return true;
    case "unfinished":
      return item.status !== "completed";
    case "active":
      return isRunning(item.status) || item.status === "queued";
    case "completed":
      return item.status === "completed";
    case "recent":
      return item.status === "completed" && now - (item.finishedAt ?? 0) <= RECENT_MS;
    case "failed":
      return item.status === "failed";
    case "category":
      return item.category === section.id;
    case "queue":
      return item.queueId === section.id;
  }
}

export function matches(item: Item, search: string, filters: Filters, now: number): boolean {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    const hay = `${item.fileName}\n${item.url}\n${item.description}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) return false;
  }
  const size = item.size ?? item.downloaded;
  if (filters.minSize > 0 && size < filters.minSize) return false;
  if (filters.maxSize > 0 && size > filters.maxSize) return false;
  if (filters.addedDays > 0 && now - item.addedAt > filters.addedDays * 86_400_000) return false;
  return true;
}

/** Names in the reader's order, numbers by value. One for all: making them is slow. */
const names = new Intl.Collator(undefined, { numeric: true });

export function visibleItems(
  items: Iterable<Item>,
  progress: ReadonlyMap<string, Progress>,
  section: Section,
  search: string,
  filters: Filters,
  sort: Sort,
  now = Date.now(),
): Item[] {
  const out: Item[] = [];
  for (const item of items) {
    if (inSection(item, section, now) && matches(item, search, filters, now)) out.push(item);
  }
  const value = (i: Item): number | string => {
    switch (sort.key) {
      case "fileName":
        return i.fileName.toLowerCase();
      case "size":
        return i.size ?? -1;
      case "status":
        return i.status;
      case "speed":
        return progress.get(i.id)?.speed ?? 0;
      case "eta":
        return progress.get(i.id)?.etaSecs ?? Number.MAX_SAFE_INTEGER;
      case "addedAt":
        return i.addedAt;
      case "priority":
        return i.priority;
    }
  };
  // A queue shows its downloads in the order it takes them.
  if (section.kind === "queue") return out.sort((a, b) => b.priority - a.priority || a.position - b.position);
  const sign = sort.descending ? -1 : 1;
  return out.sort((a, b) => {
    const x = value(a);
    const y = value(b);
    const order =
      typeof x === "string" ? names.compare(x, y as string) : x - (y as number);
    // Added in the same moment (a batch): the list's own order, the same way round.
    return order !== 0 ? sign * order : b.addedAt - a.addedAt || sign * (a.position - b.position);
  });
}

/** Selection after a click, as in Explorer: plain, Ctrl (toggle), Shift (range). */
export function select(
  order: readonly string[],
  selected: ReadonlySet<string>,
  anchor: string | null,
  id: string,
  keys: { ctrl: boolean; shift: boolean },
): { selected: Set<string>; anchor: string | null } {
  if (keys.shift && anchor !== null) {
    const a = order.indexOf(anchor);
    const b = order.indexOf(id);
    if (a >= 0 && b >= 0) {
      const next = new Set(keys.ctrl ? selected : []);
      for (let i = Math.min(a, b); i <= Math.max(a, b); i += 1) next.add(order[i]!);
      return { selected: next, anchor };
    }
  }
  if (keys.ctrl) {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    return { selected: next, anchor: id };
  }
  return { selected: new Set([id]), anchor: id };
}

/** Links in dropped or pasted text: one per line or separated by spaces. */
export function linksIn(text: string): string[] {
  const found = text.match(/(?:https?|ftps?):\/\/[^\s<>"']+|magnet:\?[^\s<>"']+/gi) ?? [];
  return [...new Set(found)];
}
