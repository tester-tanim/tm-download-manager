import { CircleHelp, Filter, Pause, PictureInPicture2, Play, Plus, Settings, SquareArrowDown, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, type DragEvent, type ReactNode } from "react";
import { given, t, type Key } from "./i18n/index.ts";
import { api } from "./lib/api.ts";
import { filePath, formatBytes, formatSpeed } from "./lib/format.ts";
import { isRunning, linksIn, NO_FILTERS, visibleItems } from "./lib/list.ts";
import { actionFor, pressed, WHILE_TYPING, type Action } from "./lib/shortcuts.ts";
import { run, useStore } from "./lib/store.ts";
import type { Category, Item, Queue } from "./lib/types.ts";
import { ContextMenu, type MenuEntry } from "./views/ContextMenu.tsx";
import { DetailsPane } from "./views/Details.tsx";
import { AddUrl, CategoryDialog, DeleteDialog, Properties, QrDialog } from "./views/dialogs.tsx";
import { DownloadTable } from "./views/DownloadTable.tsx";
import { GrabberDialog } from "./views/Grabber.tsx";
import { NEW_QUEUE, QueueBar, QueueDialog } from "./views/Queues.tsx";
import { HelpDialog, type HelpTab } from "./views/Help.tsx";
import { redraws, SettingsDialog } from "./views/SettingsDialog.tsx";
import { Sidebar } from "./views/Sidebar.tsx";
import { StatisticsDialog } from "./views/Statistics.tsx";
import { ArchiveDialog } from "./views/Archive.tsx";
import { MediaDialog } from "./views/Media.tsx";
import { BatchDialog, LinkCheckDialog } from "./views/Tools.tsx";
import { UpdateDialog } from "./views/Update.tsx";
import { AddExtension, useExtensionOffer } from "./views/AddExtension.tsx";
import { Welcome } from "./views/Welcome.tsx";

type Open =
  | { kind: "add"; url: string }
  | { kind: "delete"; items: Item[] }
  | { kind: "props"; item: Item }
  | { kind: "category"; category: Category | null }
  | { kind: "settings" }
  | { kind: "help"; tab: HelpTab }
  | { kind: "qr"; url: string }
  | { kind: "update" }
  | { kind: "queue"; queue: Queue }
  | { kind: "batch" | "grabber" | "statistics" }
  | { kind: "check"; ids: string[] }
  | { kind: "archive"; id: string }
  | { kind: "media"; paths?: string[] }
  | null;

const canStart = (i: Item) => !i.trashed && i.status !== "completed" && !isRunning(i.status);
const canPause = (i: Item) => !i.trashed && (isRunning(i.status) || i.status === "queued");
const ids = (items: Item[]) => items.map((i) => i.id);

function openItem(item: Item) {
  if (item.status === "completed") void run(api.openItem(item.id));
  else void run(api.openDetails(item.id));
}

export function App() {
  const items = useStore((s) => s.items);
  const progress = useStore((s) => s.progress);
  const section = useStore((s) => s.section);
  const search = useStore((s) => s.search);
  const filters = useStore((s) => s.filters);
  const sort = useStore((s) => s.sort);
  const selected = useStore((s) => s.selected);
  const anchor = useStore((s) => s.anchor);
  const settings = useStore((s) => s.settings);
  const update = useStore((s) => s.update);
  const queues = useStore((s) => s.queues);
  const error = useStore((s) => s.error);
  const version = useStore((s) => s.version);
  const hidden = settings?.appearance.hiddenTools ?? [];
  // A new language draws everything again: Settings, where it was chosen, stays open.
  const [dialog, setDialog] = useState<Open>(redraws.settings ? { kind: "settings" } : null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [dropping, setDropping] = useState(false);

  // Sorting by speed or time left follows the live numbers; other sorts don't need them.
  const live = sort.key === "speed" || sort.key === "eta" ? progress : null;
  const visible = useMemo(
    () => visibleItems(items.values(), live ?? new Map(), section, search, filters, sort),
    [items, live, section, search, filters, sort],
  );
  const chosen = useMemo(() => visible.filter((i) => selected.has(i.id)), [visible, selected]);
  // The details follow the row last clicked, unless it has left the list (deleted, filtered out).
  const focused = chosen.some((i) => i.id === anchor) ? anchor : (chosen[0]?.id ?? null);

  // Whether the chosen download is an archive: its content decides, so the core looks.
  const only = chosen.length === 1 && chosen[0]!.status === "completed" ? chosen[0]!.id : null;
  const [archive, setArchive] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setArchive(null);
    if (only) void api.isArchive(only).then((yes) => current && yes && setArchive(only));
    return () => {
      current = false;
    };
  }, [only]);

  const queue = section.kind === "queue" ? queues.find((q) => q.id === section.id) : undefined;

  const startable = chosen.filter(canStart);
  const pausable = chosen.filter(canPause);
  const running = [...progress.values()];
  const totalSpeed = running.reduce((sum, p) => sum + p.speed, 0);
  const totalBytes = visible.reduce((sum, i) => sum + (i.size ?? i.downloaded), 0);

  const askDelete = (list: Item[]) => {
    if (!list.length) return;
    if (settings?.general.confirmDelete === false && !list.some((i) => i.trashed)) {
      void run(api.deleteItems(ids(list), false, false));
    } else setDialog({ kind: "delete", items: list });
  };

  // Once after an update: what the new version brings.
  const seen = settings?.lastSeenVersion;
  const introduced = settings?.onboardingDone;
  useEffect(() => {
    if (!introduced || !version || seen === version) return;
    setDialog((open) => open ?? { kind: "help", tab: "new" });
    void run(api.updateSettings({ lastSeenVersion: version }));
  }, [introduced, seen, version]);

  const [offer, offered] = useExtensionOffer(introduced, dialog === null);

  const actions: Record<Action, () => void> = {
    addUrl: () => setDialog({ kind: "add", url: "" }),
    paste: () =>
      void navigator.clipboard.readText().then((text) => {
        const [link] = linksIn(text);
        if (link) setDialog({ kind: "add", url: link });
      }),
    search: () => document.getElementById("search")?.focus(),
    toggle: () => {
      if (chosen.length) void run(pausable.length ? api.pauseItems(ids(pausable)) : api.startItems(ids(startable)));
    },
    open: () => chosen[0] && openItem(chosen[0]),
    delete: () => askDelete(chosen),
    selectAll: () => useStore.setState({ selected: new Set(ids(visible)) }),
    clear: () => useStore.setState({ selected: new Set() }),
    resumeAll: () => void run(api.resumeAll()),
    pauseAll: () => void run(api.pauseAll()),
    mini: () => void run(api.togglePanel("mini")),
    drop: () => void run(api.togglePanel("drop")),
    lock: () => void run(api.lockNow()),
    settings: () => setDialog({ kind: "settings" }),
    help: () => setDialog({ kind: "help", tab: "help" }),
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("dialog, .menu")) return;
      const typing = target.closest("input, select, textarea");
      const keys = pressed(e);
      const action = actionFor(keys, settings?.shortcuts ?? {});
      // Enter and Space press the button that has the focus.
      if ((keys === "Enter" || keys === "Space") && target.closest("button, summary, a")) return;
      if (action && (!typing || WHILE_TYPING.has(action))) actions[action]();
      else if (!typing && (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) && chosen.length) {
        setMenu({ x: window.innerWidth / 3, y: window.innerHeight / 3 });
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  // "Add URL…" in the tray menu.
  useEffect(() => {
    const add = () => setDialog({ kind: "add", url: "" });
    window.addEventListener("tmdm:add-url", add);
    return () => window.removeEventListener("tmdm:add-url", add);
  }, []);

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setDropping(false);
    const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
    const links = linksIn(text);
    if (links.length === 1) setDialog({ kind: "add", url: links[0]! });
    else for (const link of links) void run(api.addUrl(link));
  };

  const menuEntries = (): MenuEntry[] => {
    const one = chosen.length === 1 ? chosen[0]! : null;
    if (section.kind === "trash") {
      return [
        { label: t("menu.restore"), action: () => void run(api.restoreItems(ids(chosen))) },
        { label: t("menu.delete"), action: () => askDelete(chosen) },
        "separator",
        { label: t("menu.emptyTrash"), action: () => void run(api.emptyTrash()) },
      ];
    }
    const out: MenuEntry[] = [];
    if (one?.status === "completed") {
      out.push({ label: t("menu.open"), action: () => void run(api.openItem(one.id)) });
      out.push({ label: t("menu.openFolder"), action: () => void run(api.revealItem(one.id)) });
      if (archive === one.id) {
        out.push({ label: t("menu.inside"), action: () => setDialog({ kind: "archive", id: one.id }) });
        out.push({
          label: t("menu.extract"),
          action: () =>
            void run(
              api.extractArchive(one.id).then((o) => {
                if (o.reason === "needsPassword") setDialog({ kind: "archive", id: one.id });
              }),
            ),
        });
      }
    }
    const done = chosen.filter((i) => i.status === "completed");
    if (done.length) {
      out.push({
        label: t("menu.convert"),
        action: () => setDialog({ kind: "media", paths: done.map((i) => filePath(i.saveDir, i.fileName)) }),
      });
    }
    const failed = startable.filter((i) => i.status === "failed");
    if (failed.length) out.push({ label: t("menu.retry"), action: () => void run(api.startItems(ids(failed))) });
    else if (startable.length) out.push({ label: t("menu.resume"), action: () => void run(api.startItems(ids(startable))) });
    if (pausable.length) out.push({ label: t("menu.pause"), action: () => void run(api.pauseItems(ids(pausable))) });
    if (one) {
      out.push({ label: t("menu.redownload"), action: () => void run(api.redownload(one.id)) });
      out.push({ label: t("menu.copyUrl"), action: () => void navigator.clipboard.writeText(one.url) });
      out.push({ label: t("menu.qr"), action: () => setDialog({ kind: "qr", url: one.url }) });
      out.push({ label: t("menu.details"), action: () => void run(api.openDetails(one.id)) });
      out.push({ label: t("menu.properties"), action: () => setDialog({ kind: "props", item: one }) });
    }
    out.push("separator", { heading: t("menu.priority") });
    for (const [value, label] of [
      [1, "menu.priorityHigh"],
      [0, "menu.priorityNormal"],
      [-1, "menu.priorityLow"],
    ] as const) {
      out.push({
        label: t(label),
        checked: chosen.every((i) => i.priority === value),
        action: () => chosen.forEach((i) => void run(api.updateItem(i.id, { priority: value }))),
      });
    }
    out.push("separator", { heading: t("menu.queue") });
    for (const q of queues) {
      out.push({
        label: given(q.name),
        checked: chosen.every((i) => i.queueId === q.id),
        action: () => void run(api.assignToQueue(ids(chosen), q.id)),
      });
    }
    out.push({
      label: t("menu.noQueue"),
      checked: chosen.every((i) => i.queueId === null),
      action: () => void run(api.assignToQueue(ids(chosen), null)),
    });
    if (queue) {
      out.push({ label: t("menu.moveUp"), action: () => void run(api.moveInQueue(ids(chosen), -1)) });
      out.push({ label: t("menu.moveDown"), action: () => void run(api.moveInQueue(ids(chosen), 1)) });
    }
    out.push("separator");
    out.push({ label: t("menu.checkLinks"), action: () => setDialog({ kind: "check", ids: ids(chosen) }) });
    out.push({ label: t("menu.delete"), action: () => askDelete(chosen) });
    out.push({ label: t("menu.removeCompleted"), action: () => void run(api.removeCompleted()) });
    return out;
  };

  const emptyText =
    items.size === 0
      ? { title: t("empty.title"), hint: t("empty.hint") }
      : section.kind === "trash" && !search
        ? { title: t("empty.trash"), hint: "" }
        : { title: "", hint: t("empty.noMatch") };

  /** The buttons between "Add URL" and the search; Settings › Appearance can hide each. */
  const tools: { id: string; label: Key; icon?: ReactNode; run: () => void; disabled?: boolean; bare?: boolean }[] = [
    { id: "resume", label: "toolbar.resume", icon: <Play size={15} />, disabled: !startable.length, run: () => void run(api.startItems(ids(startable))) },
    { id: "pause", label: "toolbar.pause", icon: <Pause size={15} />, disabled: !pausable.length, run: () => void run(api.pauseItems(ids(pausable))) },
    { id: "delete", label: "toolbar.delete", icon: <Trash2 size={15} />, disabled: !chosen.length, run: actions.delete },
    { id: "resumeAll", label: "toolbar.resumeAll", run: actions.resumeAll },
    { id: "pauseAll", label: "toolbar.pauseAll", run: actions.pauseAll },
    { id: "mini", label: "panel.mini", icon: <PictureInPicture2 size={15} />, bare: true, run: actions.mini },
    { id: "drop", label: "panel.drop", icon: <SquareArrowDown size={15} />, bare: true, run: actions.drop },
  ];

  const setFilter = (patch: Partial<typeof filters>) => useStore.setState({ filters: { ...filters, ...patch } });

  return (
    <div
      className={`app${dropping ? " dropping" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => e.relatedTarget === null && setDropping(false)}
      onDrop={drop}
      onContextMenu={(e) => !(e.target as HTMLElement).closest("input, textarea") && e.preventDefault()}
    >
      <header className="toolbar" role="toolbar">
        <button className="button primary" onClick={() => setDialog({ kind: "add", url: "" })}>
          <Plus size={16} /> {t("toolbar.addUrl")}
        </button>
        {tools
          .filter((tool) => !hidden.includes(tool.id))
          .map((tool) => (
            <button key={tool.id} className={tool.icon && !tool.bare ? "button" : "button quiet"} disabled={tool.disabled}
              title={t(tool.label)} aria-label={t(tool.label)} onClick={tool.run}>
              {tool.icon}
              {!tool.bare && <span className={tool.icon ? "label-text" : undefined}>{t(tool.label)}</span>}
            </button>
          ))}
        <input
          id="search"
          className="search"
          type="search"
          placeholder={t("toolbar.search")}
          aria-label={t("toolbar.search")}
          value={search}
          onChange={(e) => useStore.setState({ search: e.target.value })}
        />
        {!hidden.includes("filters") && (
          <button className="button" aria-pressed={showFilters} title={t("toolbar.filters")} aria-label={t("toolbar.filters")} onClick={() => setShowFilters(!showFilters)}>
            <Filter size={15} />
          </button>
        )}
        {!hidden.includes("help") && (
          <button className="button" title={t("help.title")} aria-label={t("help.title")} onClick={actions.help}>
            <CircleHelp size={15} />
          </button>
        )}
        <button className="button" title={t("toolbar.settings")} aria-label={t("toolbar.settings")} onClick={() => setDialog({ kind: "settings" })}>
          <Settings size={15} />
        </button>
      </header>

      <Sidebar
        onCategory={(category) => setDialog({ kind: "category", category })}
        onNewQueue={() => setDialog({ kind: "queue", queue: NEW_QUEUE })}
        onTool={(tool) => setDialog({ kind: tool })}
      />

      <main className="main">
        {queue && <QueueBar queue={queue} onSettings={() => setDialog({ kind: "queue", queue })} />}
        {showFilters && (
          <div className="toolbar">
            <label className="inline">
              {t("filter.minSize")}
              <input type="number" min={0} style={{ width: 90 }} value={filters.minSize / 1048576 || ""}
                onChange={(e) => setFilter({ minSize: Number(e.target.value) * 1048576 })} />
            </label>
            <label className="inline">
              {t("filter.maxSize")}
              <input type="number" min={0} style={{ width: 90 }} value={filters.maxSize / 1048576 || ""}
                onChange={(e) => setFilter({ maxSize: Number(e.target.value) * 1048576 })} />
            </label>
            <select style={{ width: "auto" }} aria-label={t("filter.added")} value={filters.addedDays}
              onChange={(e) => setFilter({ addedDays: Number(e.target.value) })}>
              <option value={0}>{t("filter.anyTime")}</option>
              <option value={1}>{t("filter.today")}</option>
              <option value={7}>{t("filter.week")}</option>
              <option value={30}>{t("filter.month")}</option>
            </select>
            <button className="button quiet" onClick={() => useStore.setState({ filters: NO_FILTERS })}>
              {t("filter.clear")}
            </button>
          </div>
        )}
        <DownloadTable items={visible} emptyText={emptyText} onOpen={openItem} onMenu={(x, y) => setMenu({ x, y })} />
        <DetailsPane id={focused} />
      </main>

      <footer className="statusbar">
        <span role="status">{t("status.items", { count: visible.length })} · {formatBytes(totalBytes)}</span>
        {chosen.length > 1 && <span>{t("status.selected", { count: chosen.length })}</span>}
        <span>{t("status.active", { count: running.length })}</span>
        <span className="spacer">↓ {formatSpeed(totalSpeed)}</span>
        {(update.state === "available" || update.state === "downloading" || update.state === "ready") && (
          <button className="button primary update-badge" onClick={() => setDialog({ kind: "update" })}>
            {t("update.badge", { version: update.version })}
          </button>
        )}
        {settings && (
          <label className="inline">
            {t("status.limit")}
            <select
              value={settings.downloads.speedLimiterEnabled ? settings.downloads.speedLimit : 0}
              onChange={(e) => {
                const rate = Number(e.target.value);
                void run(
                  api.updateSettings({
                    downloads: rate ? { speedLimit: rate, speedLimiterEnabled: true } : { speedLimiterEnabled: false },
                  }),
                );
              }}
            >
              <option value={0}>{t("status.noLimit")}</option>
              {[...new Set([settings.downloads.speedLimit, ...settings.downloads.speedPresets])]
                .filter((v) => v > 0)
                .sort((a, b) => b - a)
                .map((v) => (
                  <option key={v} value={v}>
                    {formatSpeed(v)}
                  </option>
                ))}
            </select>
          </label>
        )}
      </footer>

      {menu && <ContextMenu x={menu.x} y={menu.y} entries={menuEntries()} onClose={() => setMenu(null)} />}
      {dialog?.kind === "add" && <AddUrl initial={dialog.url} onClose={() => setDialog(null)} />}
      {dialog?.kind === "delete" && <DeleteDialog items={dialog.items} onClose={() => setDialog(null)} />}
      {dialog?.kind === "props" && <Properties item={dialog.item} onClose={() => setDialog(null)} />}
      {dialog?.kind === "category" && <CategoryDialog category={dialog.category} onClose={() => setDialog(null)} />}
      {dialog?.kind === "settings" && <SettingsDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === "help" && <HelpDialog initial={dialog.tab} onClose={() => setDialog(null)} />}
      {dialog?.kind === "qr" && <QrDialog url={dialog.url} onClose={() => setDialog(null)} />}
      {settings && !settings.onboardingDone && <Welcome settings={settings} />}
      {offer && <AddExtension onClose={offered} />}
      {dialog?.kind === "update" && <UpdateDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === "queue" && <QueueDialog queue={dialog.queue} onClose={() => setDialog(null)} />}
      {dialog?.kind === "batch" && <BatchDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === "grabber" && <GrabberDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === "archive" && <ArchiveDialog id={dialog.id} onClose={() => setDialog(null)} />}
      {dialog?.kind === "media" && <MediaDialog initial={dialog.paths} onClose={() => setDialog(null)} />}
      {dialog?.kind === "statistics" && <StatisticsDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === "check" && <LinkCheckDialog ids={dialog.ids} onClose={() => setDialog(null)} />}
      {error && (
        <div className="toast" role="alert">
          <span className="error">{error}</span>
          <button className="button quiet" onClick={() => useStore.setState({ error: null })}>
            {t("common.close")}
          </button>
        </div>
      )}
    </div>
  );
}
