import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { api, onCoreEvent } from "./api.ts";
import { pick, t, useLanguage, type Key } from "../i18n/index.ts";
import { paint } from "./theme.ts";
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
  /** What the texts on screen are in; a change draws everything again. */
  language: string;
  /** `null` until the shell has said. */
  locked: boolean | null;
  hasPassword: boolean;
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
  language: "",
  locked: null,
  hasPassword: false,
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
export async function connect(isMain: boolean): Promise<void> {
  const early: CoreEvent[] = [];
  let loaded = false;
  await onCoreEvent((e) => (!loaded ? early.push(e) : useStore.getState().locked ? 0 : apply(e)));
  // The shell fell behind and dropped events: read everything again.
  await listen("resync", () => void run(load()));
  await listen<UpdateStatus>("update", (e) => set({ update: e.payload }));
  await listen<boolean>("locked", (e) => {
    if (e.payload) set({ locked: true, items: new Map(), progress: new Map(), selected: new Set(), ready: false });
    else void run(load()).then(() => set({ locked: false }));
  });
  const lock = await api.lockState();
  set({ hasPassword: lock.hasPassword });
  // A locked main window has nothing to show until it is opened.
  const waiting = lock.locked && isMain;
  if (!waiting) await load();
  set({ locked: waiting });
  loaded = true;
  early.forEach(apply);
  if (!waiting) set({ update: await api.updateStatus() });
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

/** Keeps the colours as Settings, the system and the clock want them. */
export function applyTheme(): void {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const now = () => paint(useStore.getState().settings, media.matches);
  now();
  media.addEventListener("change", now);
  useStore.subscribe((s, before) => s.settings !== before.settings && now());
  setInterval(() => useStore.getState().settings?.appearance.theme === "scheduled" && now(), 10_000);
}

const SHELL_TEXTS: Record<string, Key> = {
  "shell.open": "shell.open",
  "shell.addUrl": "shell.addUrl",
  "shell.resumeAll": "toolbar.resumeAll",
  "shell.pauseAll": "toolbar.pauseAll",
  "shell.mini": "panel.mini",
  "shell.dropZone": "panel.drop",
  "shell.lock": "lock.now",
  "shell.exit": "shell.exit",
  "shell.downloading": "shell.downloading",
  "shell.complete": "done.title",
  "shell.failed": "shell.failed",
  "shell.capture": "capture.title",
  "shell.details": "shell.details",
  "shell.progress": "status.downloading",
  "shell.batch": "batch.title",
  "shell.video": "shell.video",
};

/** The language last used, for a locked app, which can't read its settings. */
const REMEMBERED = "tmdm.language";

/** Loads the language Settings ask for and follows it when it changes. */
export async function applyLanguage(isMain: boolean): Promise<void> {
  let asked = "";
  const change = async () => {
    const general = useStore.getState().settings?.general;
    const chosen = general ? general.language : (localStorage.getItem(REMEMBERED) ?? "");
    const code = pick(chosen, navigator.languages);
    const calendar = general?.calendar ?? "jalali";
    const id = code === "fa" ? `${code}/${calendar}` : code;
    if (id === asked) return;
    asked = id;
    await useLanguage(code, calendar);
    if (general) localStorage.setItem(REMEMBERED, general.language);
    set({ language: id });
    if (isMain) {
      const words = Object.entries(SHELL_TEXTS).map(([name, key]) => [name, t(key)]);
      void run(api.setShellTexts(Object.fromEntries(words)));
    }
  };
  await change();
  useStore.subscribe((s, before) => s.settings !== before.settings && void change());
}
