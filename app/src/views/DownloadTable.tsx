import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp } from "lucide-react";
import { memo, useEffect, useRef, type MouseEvent } from "react";
import { t } from "../i18n/index.ts";
import { formatBytes, formatDate, formatDuration, formatSpeed, fractionOf } from "../lib/format.ts";
import { select, type SortKey } from "../lib/list.ts";
import { useStore } from "../lib/store.ts";
import type { Item } from "../lib/types.ts";
import { archiveText } from "./Archive.tsx";
import { CategoryIcon } from "./common.tsx";

const COLUMNS: Exclude<SortKey, "priority">[] = ["fileName", "size", "status", "speed", "eta", "addedAt"];

interface Props {
  items: Item[];
  emptyText: { title: string; hint: string };
  onOpen: (item: Item) => void;
  onMenu: (x: number, y: number) => void;
}

const Row = memo(function Row({
  item,
  top,
  selected,
  index,
  onClick,
  onDouble,
  onContext,
}: {
  item: Item;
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
          : (progress?.detail ?? `${t(`status.${item.status}`)}${percent === null ? "" : ` · ${percent}%`}`);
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
        <span>{item.fileName}</span>
      </div>
      <div role="gridcell" className="td">
        {formatBytes(item.size ?? (item.downloaded || null))}
      </div>
      <div role="gridcell" className={`td${item.status === "failed" ? " failed-text" : ""}`} title={detail}>
        <div className="td" style={{ padding: 0 }}>
          {detail}
        </div>
        <div className={`bar ${item.status}`}>
          <i style={{ width: `${percent ?? 0}%` }} />
        </div>
      </div>
      <div role="gridcell" className="td">
        {progress ? formatSpeed(progress.speed) : "—"}
      </div>
      <div role="gridcell" className="td">
        {progress ? formatDuration(progress.etaSecs) : "—"}
      </div>
      <div role="gridcell" className="td">
        {formatDate(item.addedAt)}
      </div>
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
  const rows = useVirtualizer({
    count: items.length,
    getScrollElement: () => parent.current,
    estimateSize: () => 46,
    overscan: 8,
  });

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
    <div ref={parent} className="table" role="grid" aria-multiselectable aria-rowcount={items.length + 1} tabIndex={0}>
      <div className="tr thead" role="row">
        {COLUMNS.map((key) => (
          <button
            key={key}
            role="columnheader"
            aria-sort={!ordered && sort.key === key ? (sort.descending ? "descending" : "ascending") : "none"}
            disabled={ordered}
            onClick={() =>
              useStore.setState({
                sort: { key, descending: sort.key === key ? !sort.descending : key !== "fileName" },
              })
            }
          >
            {t(`col.${key}` as const)}
            {!ordered && sort.key === key && (sort.descending ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
          </button>
        ))}
      </div>
      {items.length === 0 ? (
        <div className="empty">
          <strong>{emptyText.title}</strong>
          <span>{emptyText.hint}</span>
        </div>
      ) : (
        <div style={{ height: rows.getTotalSize(), position: "relative", minWidth: 940 }}>
          {rows.getVirtualItems().map((v) => {
            const item = items[v.index]!;
            return (
              <Row
                key={item.id}
                item={item}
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
