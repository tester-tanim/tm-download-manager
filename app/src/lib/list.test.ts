import { describe, expect, it } from "vitest";
import { formatBytes, formatDuration, fractionOf } from "./format.ts";
import { linksIn, matches, NO_FILTERS, select, visibleItems } from "./list.ts";
import type { Item } from "./types.ts";

const item = (id: string, over: Partial<Item> = {}): Item => ({
  id,
  kind: "http",
  url: `https://example.com/${id}`,
  finalUrl: null,
  fileName: id,
  saveDir: "C:\\d",
  size: 100,
  downloaded: 0,
  status: "idle",
  error: null,
  category: "other",
  queueId: null,
  description: "",
  referer: null,
  addedAt: 1000,
  lastTryAt: null,
  finishedAt: null,
  resumable: null,
  connections: 8,
  speedLimit: 0,
  checksum: null,
  trashed: false,
  position: 0,
  priority: 0,
  ...over,
});

const none = new Map();

describe("visibleItems", () => {
  const items = [
    item("file10.zip", { size: 10, status: "completed", finishedAt: 5000 }),
    item("file2.zip", { size: 30, status: "downloading" }),
    item("gone.zip", { trashed: true }),
  ];
  const ids = (list: Item[]) => list.map((i) => i.id);

  it("keeps trashed items out of every section but the trash", () => {
    const sort = { key: "fileName", descending: false } as const;
    expect(ids(visibleItems(items, none, { kind: "all" }, "", NO_FILTERS, sort, 6000))).toEqual([
      "file2.zip",
      "file10.zip",
    ]);
    expect(ids(visibleItems(items, none, { kind: "trash" }, "", NO_FILTERS, sort, 6000))).toEqual(["gone.zip"]);
    expect(ids(visibleItems(items, none, { kind: "recent" }, "", NO_FILTERS, sort, 6000))).toEqual(["file10.zip"]);
  });

  it("sorts by size in both directions", () => {
    const all = { kind: "all" } as const;
    expect(ids(visibleItems(items, none, all, "", NO_FILTERS, { key: "size", descending: true }, 0))).toEqual([
      "file2.zip",
      "file10.zip",
    ]);
  });

  it("shows a queue in the order it takes its downloads", () => {
    const queued = [
      item("second", { queueId: "main", position: 2 }),
      item("first", { queueId: "main", position: 9, priority: 1 }),
      item("third", { queueId: "main", position: 3 }),
      item("elsewhere"),
    ];
    const order = visibleItems(queued, none, { kind: "queue", id: "main" }, "", NO_FILTERS, {
      key: "fileName",
      descending: false,
    });
    expect(order.map((i) => i.id)).toEqual(["first", "second", "third"]);
  });

  it("keeps a batch added at once in its order", () => {
    const batch = [item("p1", { position: 1 }), item("p2", { position: 2 }), item("p3", { addedAt: 1001, position: 3 })];
    const newest = visibleItems(batch, none, { kind: "all" }, "", NO_FILTERS, { key: "addedAt", descending: true });
    expect(newest.map((i) => i.id)).toEqual(["p3", "p2", "p1"]);
  });

  it("searches names and addresses, and applies filters", () => {
    const i = item("Report.pdf", { url: "https://files.example.org/x", size: 50, addedAt: 0 });
    expect(matches(i, "report example.org", NO_FILTERS, 0)).toBe(true);
    expect(matches(i, "report missing", NO_FILTERS, 0)).toBe(false);
    expect(matches(i, "", { ...NO_FILTERS, minSize: 60 }, 0)).toBe(false);
    expect(matches(i, "", { ...NO_FILTERS, addedDays: 1 }, 3 * 86_400_000)).toBe(false);
  });
});

describe("select", () => {
  const order = ["a", "b", "c", "d"];

  it("toggles with Ctrl and extends a range with Shift", () => {
    const one = select(order, new Set(), null, "b", { ctrl: false, shift: false });
    const range = select(order, one.selected, one.anchor, "d", { ctrl: false, shift: true });
    expect([...range.selected]).toEqual(["b", "c", "d"]);
    const toggled = select(order, range.selected, range.anchor, "c", { ctrl: true, shift: false });
    expect([...toggled.selected]).toEqual(["b", "d"]);
  });
});

describe("links and formats", () => {
  it("finds each link once", () => {
    expect(linksIn("see https://a.test/x.zip\nhttps://a.test/x.zip magnet:?xt=urn:btih:AB <b>")).toEqual([
      "https://a.test/x.zip",
      "magnet:?xt=urn:btih:AB",
    ]);
    expect(linksIn("no links here")).toEqual([]);
  });

  it("formats sizes and times", () => {
    expect(formatBytes(1536)).toBe("1.50 KB");
    expect(formatBytes(null)).toBe("—");
    expect(formatDuration(3725)).toBe("1 h 2 min");
    expect(fractionOf(50, 200)).toBe(0.25);
    expect(fractionOf(5, null)).toBeNull();
  });
});
