import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { api, onCoreEvent } from "./api.ts";
import { NO_FILTERS, type Filters, type Section, type Sort } from "./list.ts";
import type { Category, CoreEvent, Item, Progress, Queue, Settings, UpdateStatus } from "./types.ts";

interface State {
  ready: boolean;
  version: string;
  dataDir: string;
  items: ReadonlyMap<string, Item>;
  progress: ReadonlyMap<string, Progress>;
  categories: Category[];
  queues: Queue[];
  settings: Settings | null;
  update: UpdateStatus;
  section: Section;
  search: string;
  filters: Filters;
  sort: Sort;
  selected: ReadonlySet<string>;
  anchor: string | null;
  error: string | null;
  /** The total speed once a second, the last two minutes (for the statistics). */
  bandwidth: number[];
}

export const useStore = create<State>(() => ({
  ready: false,
  version: "",
  dataDir: "",
  items: new Map(),
  progress: new Map(),
  categories: [],
  queues: [],
  settings: null,
  update: { state: "idle" },
  section: { kind: "all" },
  search: "",
  filters: NO_FILTERS,
  sort: { key: "addedAt", descending: true },
  selected: new Set(),
  anchor: null,
  error: null,
  bandwidth: [],
}));

const set = useStore.setState;

/** Runs a command and shows its error, if any, to the user. Says whether it worked. */
export async function run(command: Promise<unknown>): Promise<boolean> {
  try {
    await command;
    return true;
  } catch (e) {
    set({ error: String(e) });
    return false;
  }
}

export function apply(event: CoreEvent): void {
  switch (event.type) {
    case "itemsAdded":
    case "itemUpdated": {
      const changed = Array.isArray(event.payload) ? event.payload : [event.payload];
      set((s) => {
        const items = new Map(s.items);
        const progress = new Map(s.progress);
        for (const item of changed) {
          items.set(item.id, item);
          // A stopped item keeps no live speed or time left.
          if (!["connecting", "downloading", "retrying", "processing"].includes(item.status)) {
            progress.delete(item.id);
          }
        }
        return { items, progress };
      });
      break;
    }
    case "itemsRemoved":
      set((s) => {
        const items = new Map(s.items);
        const progress = new Map(s.progress);
        const selected = new Set(s.selected);
        for (const id of event.payload) {
          items.delete(id);
          progress.delete(id);
          selected.delete(id);
        }
        return { items, progress, selected };
      });
      break;
    case "progress":
      set((s) => {
        const progress = new Map(s.progress);
        const items = new Map(s.items);
        for (const p of event.payload) {
          progress.set(p.id, p);
          const item = items.get(p.id);
          if (item) {
            items.set(p.id, {
              ...item,
              status: p.status,
              downloaded: p.downloaded,
              size: p.size ?? item.size,
            });
          }
        }
        return { progress, items };
      });
      break;
    case "queuesChanged":
      set({ queues: event.payload });
      break;
    case "categoriesChanged":
      set({ categories: event.payload });
      break;
    case "settingsChanged":
      set({ settings: event.payload });
      break;
    default:
      break;
  }
}

/** Loads the list and follows the core's events. Events that arrive meanwhile are applied after. */
export async function connect(): Promise<void> {
  const early: CoreEvent[] = [];
  let loaded = false;
  await onCoreEvent((e) => (loaded ? apply(e) : early.push(e)));
  // The shell fell behind and dropped events: read everything again.
  await listen("resync", () => void run(load()));
  await listen<UpdateStatus>("update", (e) => set({ update: e.payload }));
  await load();
  loaded = true;
  early.forEach(apply);
  set({ update: await api.updateStatus() });
  setInterval(sampleBandwidth, 1000);
}

function sampleBandwidth(): void {
  set((s) => {
    let speed = 0;
    for (const p of s.progress.values()) speed += p.speed;
    return { bandwidth: [...s.bandwidth.slice(-119), speed] };
  });
}

async function load(): Promise<void> {
  const b = await api.bootstrap();
  set({
    ready: true,
    version: b.version,
    dataDir: b.dataDir,
    items: new Map(b.items.map((i) => [i.id, i])),
    categories: b.categories,
    queues: b.queues,
    settings: b.settings,
  });
}

/** Follows the system when the theme is "system". */
export function applyTheme(): () => void {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const paint = () => {
    const theme = useStore.getState().settings?.appearance.theme ?? "system";
    const dark = theme === "dark" || (theme === "system" && media.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  };
  paint();
  media.addEventListener("change", paint);
  const stop = useStore.subscribe(paint);
  return () => {
    media.removeEventListener("change", paint);
    stop();
  };
}
