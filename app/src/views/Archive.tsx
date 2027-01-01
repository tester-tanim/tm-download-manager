// Archives: what's inside a finished one, extracting it, and files of a ZIP not downloaded yet.

import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { t, type Key } from "../i18n/index.ts";
import { api, onCoreEvent } from "../lib/api.ts";
import { formatBytes } from "../lib/format.ts";
import { run, useStore } from "../lib/store.ts";
import type { ArchiveContents, ArchiveNote, Item, ZipFile } from "../lib/types.ts";
import { Check, Dialog } from "./common.tsx";

const REASONS: Record<string, Key> = {
  needsPassword: "archive.needsPassword",
  missingParts: "archive.missingParts",
  damaged: "archive.damaged",
  noSpace: "archive.noSpace",
  tooBig: "archive.tooBig",
  unsupported: "archive.unsupported",
  threat: "archive.threat",
  busy: "archive.busy",
  interrupted: "archive.interrupted",
};

const reasonText = (reason?: string | null) => t(REASONS[reason ?? ""] ?? "archive.failed");

/** One line about a finished archive, for the list and the details. */
export function archiveText(note: ArchiveNote): string {
  switch (note.state) {
    case "extracting":
      return t("archive.extracting");
    case "extracted":
      return note.skipped ? t("archive.extractedSkipped", { count: note.skipped }) : t("archive.extracted");
    case "needsPassword":
      return t("archive.needsPassword");
    case "waiting":
      return t("archive.missingParts");
    case "failed":
      return reasonText(note.reason);
  }
}

interface Row {
  key: string | number;
  path: string;
  size: number | null;
  mark?: string;
  action?: React.ReactNode;
}

/** Long lists: only the rows in view are drawn. */
function Files({ rows, height }: { rows: Row[]; height: string }) {
  const box = useRef<HTMLDivElement>(null);
  const list = useVirtualizer({
    count: rows.length,
    getScrollElement: () => box.current,
    estimateSize: () => 28,
    overscan: 12,
  });
  return (
    <div ref={box} className="pick-scroll boxed" style={{ height }} role="list">
      <div style={{ height: list.getTotalSize(), position: "relative" }}>
        {list.getVirtualItems().map((v) => {
          const row = rows[v.index]!;
          return (
            <div key={row.key} role="listitem" className="pick-row" title={row.path} style={{ transform: `translateY(${v.start}px)` }}>
              <span className="pick-name">{row.path}</span>
              {row.mark && <span className="warning suffix">{row.mark}</span>}
              {row.size !== null && <span className="note suffix">{formatBytes(row.size)}</span>}
              {row.action}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The buttons and messages for extracting one download, wherever they are shown. */
export function Extract({ item, needsPassword = false, onShow }: {
  item: Item;
  /** Asks for a password before the first try. */
  needsPassword?: boolean;
  /** Lists the files with this password: even their names are encrypted. */
  onShow?: (password: string) => void;
}) {
  const note = item.request?.archive;
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = note?.state === "extracting";
  const locked = needsPassword || note?.state === "needsPassword";
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setProblem(null);
    void run(
      api.extractArchive(item.id, password || undefined, remember).then((out) => {
        if (out.folder) onShow?.(password);
        else setProblem(password && out.reason === "needsPassword" ? t("archive.wrongPassword") : reasonText(out.reason));
      }),
    );
  };
  return (
    <form className="form-group" onSubmit={submit}>
      {locked && (
        <>
          <div className="inline">
            <input type="password" autoFocus autoComplete="off" value={password} placeholder={t("archive.password")}
              aria-label={t("archive.password")} onChange={(e) => setPassword(e.target.value)} />
            {onShow && (
              <button type="button" className="button" disabled={!password} onClick={() => onShow(password)}>
                {t("archive.show")}
              </button>
            )}
            <button className="button primary" disabled={!password || busy}>
              {t("archive.extract")}
            </button>
          </div>
          <Check label={t("archive.remember")} checked={remember} onChange={setRemember} />
        </>
      )}
      {!locked && !note?.deleted && (
        <div className="inline">
          <button className="button" disabled={busy}>
            {busy ? t("archive.extracting") : t("archive.extract")}
          </button>
        </div>
      )}
      {(problem || note) && !busy && !(onShow && !problem && locked) && (
        <div className="inline" role="status">
          <span className={problem || (note && note.state !== "extracted") ? "warning" : "note"} title={note?.detail}>
            {problem ?? archiveText(note!)}
            {!problem && note?.state === "waiting" && note.detail ? ` ${note.detail}` : ""}
          </span>
          {note?.state === "extracted" && (
            <button type="button" className="button" onClick={() => void run(api.openExtracted(item.id))}>
              {t("archive.openFolder")}
            </button>
          )}
        </div>
      )}
    </form>
  );
}

/** What's inside a finished archive, before extracting it. */
export function ArchiveDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const item = useStore((s) => s.items.get(id));
  const [contents, setContents] = useState<ArchiveContents | null>(null);
  const [tried, setTried] = useState(false);
  const load = (password?: string) => {
    setTried(Boolean(password));
    void run(api.archiveContents(id, password).then(setContents)).then((ok) => ok || onClose());
  };
  useEffect(() => load(), [id]);
  if (!item) return null;
  const listing = contents?.listing;
  return (
    <Dialog onClose={onClose} wide label={t("archive.title")}>
      <div className="form">
        <h1 className="break">{item.fileName}</h1>
        {!contents && <p className="note" role="status">{t("archive.reading")}</p>}
        {contents && !listing && (
          <span className="warning" title={contents.detail ?? undefined}>
            {tried && contents.reason === "needsPassword" ? t("archive.wrongPassword") : reasonText(contents.reason)}
          </span>
        )}
        {listing && (
          <>
            <span className="note">
              {t("archive.summary", { files: listing.files, size: formatBytes(listing.size) })}
              {listing.entries.some((e) => e.encrypted) && ` · ${t("archive.encrypted")}`}
            </span>
            {listing.skipped > 0 && <span className="warning">{t("archive.unsafe", { count: listing.skipped })}</span>}
            <Files
              height="42vh"
              rows={listing.entries.map((e, i) => ({
                key: i,
                path: e.folder ? `${e.path}/` : e.path,
                size: e.folder ? null : e.size,
                mark: e.skipped ? t("archive.leftOut") : undefined,
              }))}
            />
            {listing.files > listing.entries.filter((e) => !e.folder).length && (
              <span className="note">{t("archive.more", { count: listing.entries.length })}</span>
            )}
          </>
        )}
        {contents && (
          <Extract
            item={item}
            needsPassword={contents.reason === "needsPassword"}
            onShow={listing ? undefined : load}
          />
        )}
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>
            {t("common.close")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

const ZIP_PROBLEMS: Record<string, Key> = {
  noRanges: "zip.noRanges",
  notZip: "zip.notZip",
  split: "zip.split",
  tooBig: "zip.tooBig",
  protected: "zip.protected",
  changed: "zip.changed",
  damaged: "archive.damaged",
  disk: "zip.disk",
  threat: "archive.threat",
  unsupported: "archive.unsupported",
};

const zipProblem = (e: unknown) => t(ZIP_PROBLEMS[String(e).replace(/^zip:/, "")] ?? "zip.server");

type Taken = { state: "running"; share: number } | { state: "done" } | { state: "failed"; text: string };

/** The files in a ZIP that isn't downloaded yet; each can be downloaded alone. */
export function ZipPeek({ id, folder }: { id: string; folder: string }) {
  const [files, setFiles] = useState<ZipFile[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [taken, setTaken] = useState<ReadonlyMap<number, Taken>>(new Map());
  const mark = (index: number, state: Taken | null) =>
    setTaken((old) => {
      const next = new Map(old);
      if (state) next.set(index, state);
      else next.delete(index);
      return next;
    });

  useEffect(() => {
    api.zipContents(id).then(setFiles, (e: unknown) => setProblem(zipProblem(e)));
    const listening = onCoreEvent((e) => {
      if (e.type !== "zipProgress" || e.payload.captureId !== id) return;
      const { index, done, total } = e.payload;
      setTaken((old) =>
        old.get(index)?.state === "running"
          ? new Map(old).set(index, { state: "running", share: total ? done / total : 0 })
          : old,
      );
    });
    return () => void listening.then((stop) => stop());
  }, [id]);

  const take = (index: number) => {
    mark(index, { state: "running", share: 0 });
    api.extractZipFile(id, index, folder).then(
      () => mark(index, { state: "done" }),
      (e: unknown) => mark(index, String(e) === "zip:cancelled" ? null : { state: "failed", text: zipProblem(e) }),
    );
  };

  if (problem) return <span className="warning">{problem}</span>;
  if (!files) return <span className="note" role="status">{t("archive.reading")}</span>;
  return (
    <>
      <span className="note">{t("zip.hint")}</span>
      <Files
        height="190px"
        rows={files.map((f) => {
          const state = taken.get(f.index);
          return {
            key: f.index,
            path: f.path,
            size: f.size,
            mark: f.encrypted ? t("archive.encrypted") : state?.state === "failed" ? state.text : undefined,
            action:
              state?.state === "running" ? (
                <button type="button" className="button quiet" onClick={() => void api.cancelZipFile(id, f.index)}>
                  {t("percent", { n: Math.floor(state.share * 100) })} · {t("common.cancel")}
                </button>
              ) : state?.state === "done" ? (
                <span className="note">{t("settings.saved")}</span>
              ) : (
                <button type="button" className="button quiet" disabled={!f.extractable}
                  aria-label={`${t("zip.take")}: ${f.path}`} onClick={() => take(f.index)}>
                  {t("zip.take")}
                </button>
              ),
          };
        })}
      />
    </>
  );
}
