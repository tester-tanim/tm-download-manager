import { useEffect, useState } from "react";
import { formatNumber, t, type Key } from "../i18n/index.ts";
import { api } from "../lib/api.ts";
import { formatBytes, formatSpeed } from "../lib/format.ts";
import { run, useStore } from "../lib/store.ts";
import { dayKey, lastDays, totalSince } from "../lib/stats.ts";
import type { Statistics, Total } from "../lib/types.ts";
import { Dialog } from "./common.tsx";

/** The speed over the last two minutes, sampled once a second by the store. */
function LiveSpeed() {
  const samples = useStore((s) => s.bandwidth);
  const max = Math.max(1, ...samples);
  const [at, setAt] = useState<number | null>(null);
  const x = (i: number) => ((i + 120 - samples.length) / 119) * 600;
  const points = samples.map((v, i) => `${x(i)},${78 - (v / max) * 74}`).join(" ");
  const shown = at === null ? samples.length - 1 : at;
  const ago = samples.length - 1 - shown;
  return (
    <figure className="chart">
      <figcaption>
        <strong>
          {ago > 0
            ? t("stats.ago", { speed: formatSpeed(samples[shown] ?? 0), seconds: ago })
            : t("stats.now", { speed: formatSpeed(samples[shown] ?? 0) })}
        </strong>
        <span className="note">{t("stats.peak", { speed: formatSpeed(max > 1 ? max : 0) })}</span>
      </figcaption>
      <svg
        viewBox="0 0 600 80"
        preserveAspectRatio="none"
        role="img"
        aria-label={t("stats.liveGraph")}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const i = Math.round(((e.clientX - box.left) / box.width) * 119) - (120 - samples.length);
          setAt(samples.length ? Math.max(0, Math.min(samples.length - 1, i)) : null);
        }}
        onPointerLeave={() => setAt(null)}
      >
        <line x1="0" y1="79" x2="600" y2="79" className="axis" />
        {at !== null && <line x1={x(shown)} y1="0" x2={x(shown)} y2="79" className="cursor" vectorEffect="non-scaling-stroke" />}
        <polyline points={points} className="series-line" vectorEffect="non-scaling-stroke" />
      </svg>
    </figure>
  );
}

/** Bytes received each day for the last 30 days. */
function Daily({ traffic }: { traffic: Total[] }) {
  const days = lastDays(30, Date.now());
  const bytes = new Map(traffic.map((d) => [d.key, d.bytes]));
  const values = days.map((d) => bytes.get(d) ?? 0);
  const max = Math.max(1, ...values);
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? days.length - 1;
  return (
    <figure className="chart">
      <figcaption>
        <strong>{t("stats.daily")}</strong>
        <span className="note" aria-live="polite">
          {days[shown]} · {formatBytes(values[shown] ?? 0)}
        </span>
      </figcaption>
      <div className="bars" onPointerLeave={() => setHover(null)}>
        {days.map((day, i) => (
          <button
            key={day}
            type="button"
            className="bar-slot"
            aria-label={`${day}: ${formatBytes(values[i]!)}`}
            onPointerEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
          >
            <i style={{ height: `${values[i] ? Math.max(2, (values[i]! / max) * 100) : 0}%` }} />
          </button>
        ))}
      </div>
      <div className="axis-labels note">
        <span>{days[0]}</span>
        <span>{t("stats.max", { size: formatBytes(max > 1 ? max : 0) })}</span>
        <span>{days[days.length - 1]}</span>
      </div>
    </figure>
  );
}

function Totals({ title, rows, name }: { title: string; rows: Total[]; name: (key: string) => string }) {
  if (!rows.length) return null;
  return (
    <table className="grid-table">
      <thead>
        <tr>
          <th>{title}</th>
          <th className="number">{t("stats.files")}</th>
          <th className="number">{t("stats.size")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td>{name(r.key)}</td>
            <td className="number">{formatNumber(r.files)}</td>
            <td className="number">{formatBytes(r.bytes)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function StatisticsDialog({ onClose }: { onClose: () => void }) {
  const [stats, setStats] = useState<Statistics | null>(null);
  const categories = useStore((s) => s.categories);
  const load = () => void api.statistics().then(setStats);
  useEffect(load, []);
  const today = dayKey(Date.now());
  const periods: [Key, string][] = [
    ["stats.today", today],
    ["stats.week", lastDays(7, Date.now())[0]!],
    ["stats.month", lastDays(30, Date.now())[0]!],
    ["stats.all", ""],
  ];
  return (
    <Dialog onClose={onClose} wide label={t("stats.title")}>
      <div className="form">
        <h1>{t("stats.title")}</h1>
        <div className="form scroll">
          {stats && (
            <div className="tiles">
              {periods.map(([label, since]) => {
                const sum = totalSince(stats.days, since);
                return (
                  <div key={label} className="tile">
                    <span className="note">{t(label)}</span>
                    <strong>{formatBytes(sum.bytes)}</strong>
                    <span className="note">{t("stats.count", { count: sum.files })}</span>
                  </div>
                );
              })}
            </div>
          )}
          <LiveSpeed />
          {stats && <Daily traffic={stats.traffic} />}
          {stats && !stats.total.files && <p className="note">{t("stats.empty")}</p>}
          {stats && <Totals title={t("stats.sites")} rows={stats.hosts} name={(h) => h || t("stats.unknown")} />}
          {stats && (
            <Totals
              title={t("stats.categories")}
              rows={stats.categories}
              name={(id) => categories.find((c) => c.id === id)?.name ?? id}
            />
          )}
        </div>
        <div className="actions">
          <button type="button" className="button start" onClick={() => void run(api.clearStatistics()).then(load)}>
            {t("stats.clear")}
          </button>
          <button type="button" className="button primary" onClick={onClose}>
            {t("common.close")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
