// The secondary windows: "Download file", download details and "Download complete".

import { getCurrentWindow } from "@tauri-apps/api/window";
import { useVirtualizer } from "@tanstack/react-virtual";
import { CheckCircle2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { formatNumber, given, t, type Key } from "./i18n/index.ts";
import { api, pickFolder } from "./lib/api.ts";
import { fitWindow } from "./lib/fit.ts";
import { formatBytes, formatDuration, formatSpeed, fractionOf } from "./lib/format.ts";
import { isRunning } from "./lib/list.ts";
import { run, useStore } from "./lib/store.ts";
import { defaultVideo, PLAYLIST_CHOICES, splitChoices } from "./lib/video.ts";
import type { Batch, Capture, Conflict, StartMode } from "./lib/types.ts";
import { Extract, ZipPeek } from "./views/Archive.tsx";
import { Already, Check, Field } from "./views/common.tsx";
import { Connections, General, useDetails } from "./views/Details.tsx";
import { choiceLabel } from "./views/VideoWindow.tsx";

const close = () => void api.closeWindow();

/** The content of a small window, which is always just as tall as this. */
function Fitted({ onSubmit, children }: { onSubmit?: (e: FormEvent) => void; children: ReactNode }) {
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => (content.current ? fitWindow(content.current) : undefined), []);
  const body = (
    <div className="form" ref={content}>
      {children}
    </div>
  );
  return onSubmit ? (
    <form className="window" onSubmit={onSubmit}>{body}</form>
  ) : (
    <div className="window">{body}</div>
  );
}

export function CaptureWindow({ id }: { id: string }) {
  const [capture, setCapture] = useState<Capture | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [saveDir, setSaveDir] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict>("rename");
  const [queueId, setQueueId] = useState("main");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [open, setOpen] = useState<boolean | null>(null);
  const [inside, setInside] = useState(false);
  const downloads = useStore((s) => s.settings?.downloads);
  const categories = useStore((s) => s.categories);
  const queues = useStore((s) => s.queues);
  const error = useStore((s) => s.error);

  useEffect(() => {
    const listening = getCurrentWindow().listen<Capture>("capture", (e) => setCapture(e.payload));
    void listening.then(() => api.getCapture(id)).then((c) => (c ? setCapture(c) : close()));
    const key = (e: KeyboardEvent) => e.key === "Escape" && void api.cancelCapture(id).then(close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      void listening.then((stop) => stop());
    };
  }, [id]);

  if (!capture) return null;
  const name = fileName ?? capture.fileName;
  const folder = saveDir ?? capture.saveDir;
  const picked = category ?? capture.category;
  const opensType = Boolean(
    downloads?.openWhenFinished && downloads.openTypes.some((x) => name.toLowerCase().endsWith(`.${x.replace(/^\./, "").toLowerCase()}`)),
  );

  const confirm = async (mode: StartMode) => {
    try {
      await api.confirmCapture({
        id,
        fileName: name,
        saveDir: folder,
        category: picked,
        mode,
        conflict: capture.exists ? conflict : undefined,
        ...(open === null ? {} : { openWhenFinished: open }),
        ...(username ? { username, password } : {}),
      });
      close();
    } catch (e) {
      useStore.setState({ error: String(e) });
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void confirm({ type: "now" });
  };

  return (
    <Fitted onSubmit={submit}>
      <div className="note" style={{ overflowWrap: "anywhere" }}>
        {capture.url}
      </div>
      {capture.already && <Already id={capture.already} onShown={() => void api.cancelCapture(id).then(close)} />}
      <Field label={t("capture.saveAs")}>
        <input autoFocus value={name} onChange={(e) => setFileName(e.target.value)} />
      </Field>
      <Field label={t("capture.folder")}>
        <div className="inline">
          <input value={folder} onChange={(e) => setSaveDir(e.target.value)} />
          <button type="button" className="button" onClick={() => void pickFolder(folder).then((d) => d && setSaveDir(d))}>
            {t("capture.browse")}
          </button>
        </div>
      </Field>
      <div className="inline">
        <Field label={t("capture.category")}>
          <select value={picked} onChange={(e) => setCategory(e.target.value)}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {given(c.name)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("capture.size")}>
          <input readOnly value={capture.probing ? t("capture.checking") : formatBytes(capture.size)} />
        </Field>
      </div>
      {capture.resumable !== null && (
        <span className={capture.resumable ? "note" : "warning"}>
          {capture.resumable ? t("capture.resumable") : t("capture.notResumable")}
        </span>
      )}
      <Check label={t("capture.openWhenFinished")} checked={open ?? opensType} onChange={setOpen} />
      {capture.kind === "http" && /\.(zip|cbz|epub)$/i.test(name) && !capture.probing && !capture.probeError && (
        <>
          {!inside && (
            <div className="inline">
              <button type="button" className="button"
                onClick={() => setInside(true)}>
                {t("zip.inside")}
              </button>
            </div>
          )}
          {inside && <ZipPeek id={id} folder={folder} />}
        </>
      )}
      {capture.probeError && <span className="error">{capture.probeError}</span>}
      {capture.kind === "http" && capture.mime?.startsWith("text/html") && (
        <div className="inline">
          <span className="note">{t("capture.webPage")}</span>
          <button type="button" className="button"
            onClick={() => void run(api.openVideoUrl(capture.url).then(() => api.cancelCapture(id))).then((ok) => ok && close())}>
            {t("capture.findVideo")}
          </button>
        </div>
      )}
      {capture.needsAuth && (
        <div className="inline">
          <input placeholder={t("add.username")} value={username} onChange={(e) => setUsername(e.target.value)} />
          <input type="password" placeholder={t("add.password")} value={password} onChange={(e) => setPassword(e.target.value)} />
          <button type="button" className="button" onClick={() => void run(api.reprobeCapture(id, username, password))}>
            {t("capture.retryLogin")}
          </button>
        </div>
      )}
      {capture.exists && (
        <div className="inline warning">
          <span>{t("capture.exists")}</span>
          <select value={conflict} style={{ width: "auto" }} onChange={(e) => setConflict(e.target.value as Conflict)}>
            <option value="rename">{t("capture.rename")}</option>
            <option value="overwrite">{t("capture.overwrite")}</option>
          </select>
        </div>
      )}
      {error && <span className="error">{error}</span>}
      <div className="actions">
        <button type="button" className="button start" onClick={() => void api.cancelCapture(id).then(close)}>
          {t("common.cancel")}
        </button>
        {queues.length > 1 && (
          <select value={queueId} style={{ width: "auto" }} aria-label={t("capture.queue")} onChange={(e) => setQueueId(e.target.value)}>
            {queues.map((q) => (
              <option key={q.id} value={q.id}>
                {given(q.name)}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="button" onClick={() => void confirm({ type: "queue", queueId })}>
          {t("capture.queue")}
        </button>
        <button type="button" className="button" onClick={() => void confirm({ type: "later" })}>
          {t("capture.later")}
        </button>
        <button className="button primary">{t("capture.start")}</button>
      </div>
    </Fitted>
  );
}

export function DetailsWindow({ id }: { id: string }) {
  const details = useDetails(id);
  const item = details?.item;
  useEffect(() => {
    if (item) void getCurrentWindow().setTitle(item.fileName);
  }, [item?.fileName]);
  if (!details || !item) return null;
  return (
    <Fitted>
      <h1>{item.fileName}</h1>
      <General item={item} />
      <Connections details={details} />
      <div className="actions">
        {item.status !== "completed" &&
          (["connecting", "downloading", "retrying", "queued"].includes(item.status) ? (
            <button className="button" onClick={() => void run(api.pauseItems([id]))}>
              {t("menu.pause")}
            </button>
          ) : (
            <button className="button" onClick={() => void run(api.startItems([id]))}>
              {t("menu.resume")}
            </button>
          ))}
        <button className="button" onClick={close}>
          {t("common.close")}
        </button>
      </div>
    </Fitted>
  );
}

/** What a running download is doing, opened by itself when it starts. */
export function ProgressWindow({ id }: { id: string }) {
  const details = useDetails(id);
  const progress = useStore((s) => s.progress.get(id));
  const error = useStore((s) => s.error);
  const [open, setOpen] = useState(false);
  const item = details?.item;
  const share = item ? fractionOf(progress?.downloaded ?? item.downloaded, item.size, progress?.fraction) : null;
  const percent = share === null ? null : Math.floor(share * 100);
  const title = item && (percent === null ? item.fileName : `${percent}% ${item.fileName}`);
  useEffect(() => {
    if (title) void getCurrentWindow().setTitle(title);
  }, [title]);
  if (!details || !item) return null;
  const running = isRunning(item.status) || item.status === "queued";
  const done = progress?.downloaded ?? item.downloaded;
  const facts: [Key, string][] = [
    ["col.status", progress?.detail ?? t(`status.${item.status}`)],
    ["details.speed", formatSpeed(running ? (progress?.speed ?? 0) : 0)],
    ["details.downloaded", `${formatBytes(done)} / ${formatBytes(item.size)}`],
    ["col.eta", formatDuration(running ? progress?.etaSecs : null)],
    [
      "details.resume",
      t(item.resumable === null ? "details.resumeUnknown" : item.resumable ? "details.resumeYes" : "details.resumeNo"),
    ],
  ];
  return (
    <Fitted>
      <div className="headline">
        <h1>{item.fileName}</h1>
        {percent !== null && <span className="percent">{formatNumber(percent)}%</span>}
      </div>
      <span className="note one-line" title={item.url}>
        {item.url}
      </span>
      <div className={`bar large ${item.status}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}>
        <i style={{ width: `${percent ?? 0}%` }} />
      </div>
      <dl className="facts pairs">
        {facts.map(([label, value]) => (
          <div key={label} style={{ display: "contents" }}>
            <dt>{t(label)}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {(item.error ?? error) && <span className="error">{item.error ?? error}</span>}
      {open && <Connections details={details} />}
      <div className="actions">
        <button className="button start" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t("progress.hideDetails") : t("progress.showDetails")}
        </button>
        {running ? (
          <button className="button" onClick={() => void run(api.pauseItems([id]))}>
            {t("menu.pause")}
          </button>
        ) : (
          item.status !== "completed" && (
            <button className="button primary" onClick={() => void run(api.startItems([id]))}>
              {t("menu.resume")}
            </button>
          )
        )}
        <button className="button" onClick={close}>
          {t("progress.hide")}
        </button>
        {running && (
          <button className="button" onClick={() => void run(api.pauseItems([id])).then((ok) => ok && close())}>
            {t("progress.stop")}
          </button>
        )}
      </div>
    </Fitted>
  );
}

export function CompleteWindow({ id }: { id: string }) {
  const item = useStore((s) => s.items.get(id));
  const [archive, setArchive] = useState(false);
  useEffect(() => void api.isArchive(id).then(setArchive), [id]);
  if (!item) return null;
  return (
    <Fitted>
      <div className="headline done">
        <CheckCircle2 size={22} aria-hidden />
        <h1>{t("done.title")}</h1>
      </div>
      <strong style={{ overflowWrap: "anywhere" }}>{item.fileName}</strong>
      <dl className="facts">
        <dt>{t("capture.size")}</dt>
        <dd>{formatBytes(item.size ?? item.downloaded)}</dd>
        <dt>{t("details.savedTo")}</dt>
        <dd>{item.saveDir}</dd>
      </dl>
      {item.error && <span className="warning">{item.error}</span>}
      {archive && <Extract item={item} />}
      <div className="actions">
        <button className="button start" onClick={close}>
          {t("done.close")}
        </button>
        <button className="button" onClick={() => void run(api.revealItem(id).then(close))}>
          {t("done.folder")}
        </button>
        <button className="button primary" autoFocus onClick={() => void run(api.openItem(id).then(close))}>
          {t("done.open")}
        </button>
      </div>
    </Fitted>
  );
}

const QUALITIES = splitChoices(PLAYLIST_CHOICES);

export function BatchWindow({ id }: { id: string }) {
  const [batch, setBatch] = useState<Batch | null>(null);
  const [listed, setListed] = useState<ReadonlySet<string>>(new Set());
  const [quality, setQuality] = useState<string | null>(null);
  const [oneAtATime, setOneAtATime] = useState(true);
  const prefs = useStore((s) => s.settings?.video);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [queueId, setQueueId] = useState("main");
  const queues = useStore((s) => s.queues);
  const error = useStore((s) => s.error);
  // A pasted list can hold thousands of links: only the rows in view are drawn.
  const list = useRef<HTMLDivElement>(null);
  const rows = useVirtualizer({
    count: batch?.entries.length ?? 0,
    getScrollElement: () => list.current,
    estimateSize: () => 28,
    overscan: 12,
  });

  useEffect(() => {
    void run((async () => {
      const b = await api.getBatch(id);
      if (!b) return close();
      const urls = b.entries.map((e) => e.url);
      const there = await api.alreadyListed(urls);
      setListed(new Set(urls.filter((_, i) => there[i])));
      setPicked(new Set(urls.filter((_, i) => !there[i])));
      setBatch(b);
    })());
  }, [id]);

  if (!batch) return null;
  const videos = batch.entries.filter((e) => e.video && picked.has(e.url)).length;
  const usual = prefs?.audioOnly
    ? (QUALITIES.audio.find((c) => c.audioFormat === prefs.audioFormat) ?? QUALITIES.audio[0])
    : defaultVideo(QUALITIES.video, prefs?.preferredHeight ?? 0);
  const choice = PLAYLIST_CHOICES.find((c) => c.id === quality) ?? usual ?? null;
  const add = (mode: StartMode) =>
    void run(api.confirmBatch(id, [...picked], mode, videos ? choice : null, videos > 1 && oneAtATime))
      .then((ok) => ok && close());
  const toggle = (url: string, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(url);
    else next.delete(url);
    setPicked(next);
  };

  return (
    <div className="window form batch">
      <h1>{batch.title === "Batch download" ? t("batch.addTitle") : batch.title || t("batch.title")}</h1>
      <Check
        label={t("batch.all", { count: picked.size })}
        checked={picked.size === batch.entries.length}
        onChange={(on) => setPicked(new Set(on ? batch.entries.map((e) => e.url) : []))}
      />
      <div ref={list} className="pick-scroll">
        <div style={{ height: rows.getTotalSize(), position: "relative" }}>
          {rows.getVirtualItems().map((row) => {
            const e = batch.entries[row.index]!;
            return (
              <label key={e.url} className="pick-row" title={e.url} style={{ transform: `translateY(${row.start}px)` }}>
                <input type="checkbox" checked={picked.has(e.url)} onChange={(x) => toggle(e.url, x.target.checked)} />
                <span className="pick-name">{e.fileName}</span>
                {listed.has(e.url) && <span className="warning">{t("batch.already")}</span>}
                {e.size !== null && <span className="note">{formatBytes(e.size)}</span>}
              </label>
            );
          })}
        </div>
      </div>
      {videos > 0 && (
        <div className="inline">
          <span>{t("video.count", { count: videos })}</span>
          <select value={choice?.id} style={{ width: "auto" }} aria-label={t("video.quality")} onChange={(e) => setQuality(e.target.value)}>
            <optgroup label={t("video.quality")}>
              {QUALITIES.video.map((c) => <option key={c.id} value={c.id}>{choiceLabel(c)}</option>)}
            </optgroup>
            <optgroup label={t("video.audioOnly")}>
              {QUALITIES.audio.map((c) => <option key={c.id} value={c.id}>{choiceLabel(c)}</option>)}
            </optgroup>
          </select>
          {videos > 1 && <Check label={t("video.oneAtATime")} checked={oneAtATime} onChange={setOneAtATime} />}
        </div>
      )}
      {error && <span className="error">{error}</span>}
      <div className="actions">
        <button className="button start" onClick={close}>
          {t("common.cancel")}
        </button>
        {queues.length > 1 && (
          <select value={queueId} style={{ width: "auto" }} aria-label={t("capture.queue")} onChange={(e) => setQueueId(e.target.value)}>
            {queues.map((q) => (
              <option key={q.id} value={q.id}>
                {given(q.name)}
              </option>
            ))}
          </select>
        )}
        <button className="button" disabled={!picked.size} onClick={() => add({ type: "queue", queueId })}>
          {t("capture.queue")}
        </button>
        <button className="button" disabled={!picked.size} onClick={() => add({ type: "later" })}>
          {t("capture.later")}
        </button>
        <button className="button primary" disabled={!picked.size} onClick={() => add({ type: "now" })}>
          {t("capture.start")}
        </button>
      </div>
    </div>
  );
}
