import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { locale, t } from "../i18n/index.ts";
import { formatBytes, formatDate, formatDuration, formatSpeed, fractionOf } from "../lib/format.ts";
import { api } from "../lib/api.ts";
import { COLUMNS, columnsOf, gridOf, widthOf, type Column } from "../lib/columns.ts";
import { select } from "../lib/list.ts";
import { run, useStore } from "../lib/store.ts";
import type { Item } from "../lib/types.ts";
import { archiveText } from "./Archive.tsx";
import { CategoryIcon } from "./common.tsx";

const ROW = { comfortable: 46, compact: 32 };
const NONE: string[] = [];
const USUAL: Record<string, number> = {};

const STATES = ["idle", "queued", "connecting", "downloading", "retrying", "paused", "processing", "completed", "failed"] as const;
const measured = new Map<string, Record<string, number>>();

/** Widths in which the longest texts of the language fit; its words and dates differ a lot in length. */
function widthsFor(language: string): Record<string, number> {
  const known = measured.get(language);
  if (known) return known;
  const pen = document.createElement("canvas").getContext("2d")!;
  const body = getComputedStyle(document.body);
  pen.font = `${body.fontSize} ${body.fontFamily}`;
  const longest = (texts: string[]) => Math.max(...texts.map((text) => pen.measureText(text).width));
  const year = new Date().getFullYear();
  const samples: Partial<Record<Column, string[]>> = {
    addedAt: Array.from({ length: 12 }, (_, month) => formatDate(new Date(year, month, 28, 22, 58).getTime())),
    status: STATES.map((s) => `${t(`status.${s}`)} · ${t("percent", { n: 100 })}`),
    size: [formatBytes(888.88 * 1024 ** 2)],
    speed: [formatSpeed(888.88 * 1024 ** 2)],
    eta: [formatDuration(23 * 3600 + 58 * 60), formatDuration(58 * 60 + 58)],
  };
  const widths: Record<string, number> = {};
  for (const column of COLUMNS) {
    // The cell's padding, and for the heading the arrow that shows the order.
    const needed = Math.max(longest(samples[column] ?? [""]) + 24, longest([t(`col.${column}`)]) + 40);
    widths[column] = Math.max(widthOf(column, USUAL), Math.ceil(needed));
  }
  measured.set(language, widths);
  return widths;
}

interface Props {
  items: Item[];
  emptyText: { title: string; hint: string };
  onOpen: (item: Item) => void;
  onMenu: (x: number, y: number) => void;
}

const Row = memo(function Row({
  item,
  columns,
  top,
  selected,
  index,
  onClick,
  onDouble,
  onContext,
}: {
  item: Item;
  columns: readonly Column[];
  top: number;
  selected: boolean;
  index: number;
  onClick: (e: MouseEvent, id: string) => void;
  onDouble: (item: Item) => void;
  onContext: (e: MouseEvent, id: string) => void;
}) {
  const progress = useStore((s) => s.progress.get(item.id));
  const category = useStore((s) => s.categories.find((c) => c.id === item.category));
  const share = fractionOf(item.downloaded, item.size, progress?.fraction);
  const percent = item.status === "completed" ? 100 : share === null ? null : Math.floor(share * 100);
  const note = item.request?.archive;
  const detail =
    item.status === "failed" && item.error
      ? item.error
      : item.status === "completed" && note
        ? archiveText(note)
        : item.status === "completed" && item.error
          ? t("after.unscanned")
          : (progress?.detail ?? `${t(`status.${item.status}`)}${percent === null ? "" : ` · ${t("percent", { n: percent })}`}`);
  const cell = (column: Column) => {
    switch (column) {
      case "size":
        return formatBytes(item.size ?? (item.downloaded || null));
      case "speed":
        return progress ? formatSpeed(progress.speed) : "—";
      case "eta":
        return progress ? formatDuration(progress.etaSecs) : "—";
      case "addedAt":
        return formatDate(item.addedAt);
      case "status":
        return (
          <>
            <div className="status-text">{detail}</div>
            <div className={`bar ${item.status}`}>
              <i style={{ width: `${percent ?? 0}%` }} />
            </div>
          </>
        );
    }
  };
  return (
    <div
      role="row"
      aria-rowindex={index + 2}
      aria-selected={selected}
      className="tr row"
      style={{ transform: `translateY(${top}px)` }}
      onClick={(e) => onClick(e, item.id)}
      onDoubleClick={() => onDouble(item)}
      onContextMenu={(e) => onContext(e, item.id)}
    >
      <div role="gridcell" className="td name" title={item.url}>
        <CategoryIcon name={category?.icon ?? "other"} />
        <span dir="auto">{item.fileName}</span>
      </div>
      {columns.map((column) => (
        <div key={column} role="gridcell" dir={column === "status" && item.status === "failed" ? "auto" : undefined} title={column === "status" ? detail : undefined}
          className={`td${column === "status" && item.status === "failed" ? " failed-text" : ""}`}>
          {cell(column)}
        </div>
      ))}
    </div>
  );
});

export function DownloadTable({ items, emptyText, onOpen, onMenu }: Props) {
  const parent = useRef<HTMLDivElement>(null);
  const sort = useStore((s) => s.sort);
  // A queue keeps its own order.
  const ordered = useStore((s) => s.section.kind === "queue");
  const selected = useStore((s) => s.selected);
  const anchor = useStore((s) => s.anchor);
  const look = useStore((s) => s.settings?.appearance);
  const columns = useMemo(() => columnsOf(look?.visibleColumns ?? NONE), [look?.visibleColumns]);
  /** The widths while a column's edge is dragged; saved when it is let go. */
  const [dragged, setDragged] = useState<Record<string, number> | null>(null);
  const chosen = dragged ?? look?.columnWidths ?? USUAL;
  const widths = { ...widthsFor(locale()), ...chosen };
  const grid = gridOf(columns, widths);
  const height = ROW[look?.density ?? "comfortable"];
  const rows = useVirtualizer({
    count: items.length,
    getScrollElement: () => parent.current,
    estimateSize: () => height,
    overscan: 8,
  });

  useEffect(() => rows.measure(), [height, rows]);

  const resize = (key: Column | "fileName", e: PointerEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    const from = e.clientX;
    const before = handle.parentElement!.offsetWidth;
    const sign = document.documentElement.dir === "rtl" ? -1 : 1;
    let next = chosen;
    handle.setPointerCapture(e.pointerId);
    const move = (m: globalThis.PointerEvent) => {
      const width = widthOf(key, { [key]: Math.round(before + sign * (m.clientX - from)) });
      setDragged((next = { ...chosen, [key]: width }));
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      void run(api.updateSettings({ appearance: { columnWidths: next } })).then(() => setDragged(null));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", end, { once: true });
  };

  const choose = (id: string, keys: { ctrl: boolean; shift: boolean }) => {
    const s = useStore.getState();
    useStore.setState(
      select(
        items.map((i) => i.id),
        s.selected,
        s.anchor,
        id,
        keys,
      ),
    );
  };

  // Arrow keys move the selection; the chosen row is kept in view.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || !items.length) return;
      if ((e.target as HTMLElement).closest("input, select, textarea, dialog, .menu")) return;
      e.preventDefault();
      const s = useStore.getState();
      const current = items.findIndex((i) => i.id === (s.anchor ?? ""));
      const next = Math.max(0, Math.min(items.length - 1, current + (e.key === "ArrowDown" ? 1 : -1)));
      useStore.setState({ selected: new Set([items[next]!.id]), anchor: items[next]!.id });
      rows.scrollToIndex(next);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [items, rows]);

  return (
    <div ref={parent} className="table" role="grid" aria-multiselectable aria-rowcount={items.length + 1} aria-label={t("side.all")} tabIndex={0}
      style={{ "--columns": grid.template, "--list-width": `${grid.min}px` } as CSSProperties}>
      <div className="tr thead" role="row">
        {(["fileName", ...columns] as const).map((key) => (
          <div key={key} className="th" role="columnheader"
            aria-sort={!ordered && sort.key === key ? (sort.descending ? "descending" : "ascending") : "none"}>
          <button
            disabled={ordered}
            onClick={() =>
              useStore.setState({
                sort: { key, descending: sort.key === key ? !sort.descending : key !== "fileName" },
              })
            }
          >
            <span>{t(`col.${key}` as const)}</span>
            {!ordered && sort.key === key && (sort.descending ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
          </button>
          <span className="grip" onPointerDown={(e) => resize(key, e)} />
          </div>
        ))}
      </div>
      {items.length === 0 ? (
        <div className="empty">
          <strong>{emptyText.title}</strong>
          <span>{emptyText.hint}</span>
        </div>
      ) : (
        <div style={{ height: rows.getTotalSize(), position: "relative", minWidth: grid.min }}>
          {rows.getVirtualItems().map((v) => {
            const item = items[v.index]!;
            return (
              <Row
                key={item.id}
                item={item}
                columns={columns}
                index={v.index}
                top={v.start}
                selected={selected.has(item.id)}
                onClick={(e, id) => choose(id, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey && anchor !== null })}
                onDouble={onOpen}
                onContext={(e, id) => {
                  e.preventDefault();
                  if (!useStore.getState().selected.has(id)) choose(id, { ctrl: false, shift: false });
                  onMenu(e.clientX, e.clientY);
                }}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
