// The two small windows that stay on top: the running downloads, and a target for links.

import { Download, Maximize2, Pause, Play, X } from "lucide-react";
import { useState, type DragEvent } from "react";
import { t } from "../i18n/index.ts";
import { api } from "../lib/api.ts";
import { formatDuration, formatSpeed, fractionOf } from "../lib/format.ts";
import { isRunning, linksIn } from "../lib/list.ts";
import { run, useStore } from "../lib/store.ts";

const close = () => void api.closeWindow();

export function MiniWindow() {
  const items = useStore((s) => s.items);
  const progress = useStore((s) => s.progress);
  const running = [...items.values()].filter((i) => !i.trashed && isRunning(i.status));
  const speed = [...progress.values()].reduce((sum, p) => sum + p.speed, 0);
  return (
    <div className="panel">
      <header data-tauri-drag-region>
        <strong data-tauri-drag-region>↓ {formatSpeed(speed)}</strong>
        <span className="grow" data-tauri-drag-region />
        <button className="icon" title={t("toolbar.resumeAll")} aria-label={t("toolbar.resumeAll")} onClick={() => void run(api.resumeAll())}>
          <Play size={14} />
        </button>
        <button className="icon" title={t("toolbar.pauseAll")} aria-label={t("toolbar.pauseAll")} onClick={() => void run(api.pauseAll())}>
          <Pause size={14} />
        </button>
        <button className="icon" title={t("shell.open")} aria-label={t("shell.open")} onClick={() => void run(api.showMain())}>
          <Maximize2 size={14} />
        </button>
        <button className="icon" title={t("common.close")} aria-label={t("common.close")} onClick={close}>
          <X size={14} />
        </button>
      </header>
      <div className="panel-list">
        {running.length === 0 && <p className="note">{t("panel.idle")}</p>}
        {running.map((i) => {
          const p = progress.get(i.id);
          const share = fractionOf(i.downloaded, i.size, p?.fraction);
          return (
            <div key={i.id} className="panel-row" onDoubleClick={() => void run(api.openDetails(i.id))}>
              <div className="inline">
                <span className="pick-name" title={i.fileName}>{i.fileName}</span>
                <span className="note">{share === null ? formatSpeed(p?.speed ?? 0) : t("percent", { n: Math.floor(share * 100) })}</span>
              </div>
              <div className="bar" title={formatDuration(p?.etaSecs)}>
                <i style={{ width: `${(share ?? 0) * 100}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DropZone() {
  const [over, setOver] = useState(false);
  const speed = useStore((s) => [...s.progress.values()].reduce((sum, p) => sum + p.speed, 0));
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
    for (const link of linksIn(text)) void run(api.addUrl(link));
  };
  return (
    <div className={`dropzone${over ? " over" : ""}`} data-tauri-drag-region title={t("panel.dropHint")}
      onDragOver={(e) => (e.preventDefault(), setOver(true))} onDragLeave={() => setOver(false)} onDrop={drop}>
      <button className="icon" title={t("common.close")} aria-label={t("common.close")} onClick={close}>
        <X size={11} />
      </button>
      <Download size={28} aria-hidden />
      <small>{speed > 0 ? formatSpeed(speed) : t("panel.dropHere")}</small>
    </div>
  );
}
