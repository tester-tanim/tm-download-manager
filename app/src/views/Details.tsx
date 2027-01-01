import { useEffect, useRef, useState } from "react";
import { formatNumber, t } from "../i18n/index.ts";
import { api } from "../lib/api.ts";
import { filePath, formatBytes, formatDate, formatSpeed } from "../lib/format.ts";
import { isRunning } from "../lib/list.ts";
import { useStore } from "../lib/store.ts";
import type { Activity, Item, ItemDetails, Segment } from "../lib/types.ts";
import { archiveText } from "./Archive.tsx";

type Tab = "general" | "connections" | "activity";

/**
 * The details of one item, refreshed when the core reports progress for it (no polling): the
 * progress map changes at most four times a second.
 */
export function useDetails(id: string | null): ItemDetails | null {
  const [details, setDetails] = useState<ItemDetails | null>(null);
  const item = useStore((s) => (id ? s.items.get(id) : undefined));
  const progress = useStore((s) => (id ? s.progress.get(id) : undefined));
  useEffect(() => {
    if (!id) {
      setDetails(null);
      return;
    }
    let current = true;
    void api.itemDetails(id).then((d) => current && setDetails(d));
    return () => {
      current = false;
    };
  }, [id, item, progress]);
  return details?.item.id === id ? details : null;
}

export function FileMap({ segments, size, done }: { segments: Segment[]; size: number | null; done: boolean }) {
  const end = size ?? Math.max(1, ...segments.map((s) => s.pos));
  return (
    <svg className="filemap" viewBox="0 0 1000 16" preserveAspectRatio="none" role="img" aria-label={t("details.fileMap")}>
      {done && <rect width="1000" height="16" fill="var(--good)" />}
      {segments.map((s) => (
        <rect
          key={s.start}
          x={(s.start / end) * 1000}
          width={Math.max(0, ((s.pos - s.start) / end) * 1000)}
          height="16"
          fill="var(--accent)"
          opacity={s.state === "active" ? 1 : 0.65}
        />
      ))}
      {segments
        .filter((s) => s.state === "active")
        .map((s) => (
          <rect key={`h${s.start}`} x={(s.pos / end) * 1000} width="3" height="16" fill="var(--warn)" />
        ))}
    </svg>
  );
}

export function SpeedGraph({ samples }: { samples: number[] }) {
  const max = Math.max(1, ...samples);
  const points = samples.map((v, i) => `${(i / Math.max(1, 239)) * 600},${54 - (v / max) * 52}`).join(" ");
  return (
    <figure style={{ margin: 0 }}>
      <svg className="graph" viewBox="0 0 600 56" preserveAspectRatio="none" role="img" aria-label={t("details.speedGraph")}>
        {samples.length > 1 && (
          <polygon points={`0,56 ${points} ${((samples.length - 1) / 239) * 600},56`} fill="currentColor" opacity="0.14" />
        )}
        <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="note">
        {t("details.speedGraph")} · {formatSpeed(max)}
      </figcaption>
    </figure>
  );
}

export function General({ item }: { item: Item }) {
  const resume =
    item.resumable === null ? t("details.resumeUnknown") : item.resumable ? t("details.resumeYes") : t("details.resumeNo");
  const note = item.status === "completed" ? item.request?.archive : undefined;
  const rows: [string, string | null][] = [
    [t("details.address"), item.url],
    [t("details.savedTo"), filePath(item.saveDir, item.fileName)],
    [t("details.downloaded"), `${formatBytes(item.downloaded)} / ${formatBytes(item.size)}`],
    [t("details.resume"), resume],
    [t("details.added"), formatDate(item.addedAt)],
    [t("details.finished"), item.finishedAt ? formatDate(item.finishedAt) : null],
    [t("details.checksum"), item.checksum],
    [t("details.archive"), note ? [archiveText(note), note.folder ?? note.detail].filter(Boolean).join(" · ") : null],
    [t("details.error"), item.error],
  ];
  return (
    <dl className="facts">
      {rows.map(
        ([label, value]) =>
          value && (
            <div key={label} style={{ display: "contents" }}>
              <dt>{label}</dt>
              <dd className={label === t("details.error") ? "error" : undefined}>{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

export function Connections({ details }: { details: ItemDetails }) {
  const { item, segments, speedHistory } = details;
  const active = segments.filter((s) => s.state === "active");
  // Connections come and go: the table keeps its height, so that what is below doesn't jump.
  const most = useRef({ id: "", rows: 0 });
  if (most.current.id !== item.id || !isRunning(item.status)) most.current = { id: item.id, rows: 0 };
  most.current.rows = Math.max(most.current.rows, active.length);
  return (
    <>
      <FileMap segments={segments} size={item.size} done={item.status === "completed"} />
      <SpeedGraph samples={speedHistory} />
      {isRunning(item.status) ? (
        <div style={{ minHeight: (most.current.rows + 1) * 26 }}>
        <table className="grid-table connections">
          <thead>
            <tr>
              <th>{t("details.connection")}</th>
              <th>{t("details.received")}</th>
              <th>{t("details.speed")}</th>
            </tr>
          </thead>
          <tbody>
            {active.map((s, i) => (
              <tr key={s.start}>
                <td>{formatNumber(i + 1)}</td>
                <td>{formatBytes(s.pos - s.start)}</td>
                <td>{formatSpeed(s.speed)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : (
        item.status !== "completed" && <p className="note">{t("details.noConnections")}</p>
      )}
    </>
  );
}

function ActivityList({ item }: { item: Item }) {
  const [entries, setEntries] = useState<Activity[]>([]);
  useEffect(() => {
    let current = true;
    void api.activity(item.id, 100).then((a) => current && setEntries(a));
    return () => {
      current = false;
    };
  }, [item.id, item.status, item.trashed]);
  if (!entries.length) return <p className="note">{t("activity.empty")}</p>;
  return (
    <table className="grid-table">
      <tbody>
        {entries.map((e) => (
          <tr key={e.id}>
            <td>{formatDate(e.at)}</td>
            <td>{t(`activity.${e.event}` as Parameters<typeof t>[0])}</td>
            <td className="error">{e.detail}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function DetailsPane({ id }: { id: string | null }) {
  const [tab, setTab] = useState<Tab>("general");
  const details = useDetails(id);
  return (
    <section className="details">
      <div className="tabs" role="tablist">
        {(["general", "connections", "activity"] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {t(`details.${k}` as const)}
          </button>
        ))}
      </div>
      <div className="tabpanel" role="tabpanel">
        {!details ? (
          <p className="note">{t("details.select")}</p>
        ) : tab === "general" ? (
          <General item={details.item} />
        ) : tab === "connections" ? (
          <Connections details={details} />
        ) : (
          <ActivityList item={details.item} />
        )}
      </div>
    </section>
  );
}
