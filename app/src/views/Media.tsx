// "Convert and pack": files into another format, under a size limit, or into a ZIP.

import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { t, type Key } from "../i18n/index.ts";
import { api, onCoreEvent, pickFiles } from "../lib/api.ts";
import { formatBytes } from "../lib/format.ts";
import { run } from "../lib/store.ts";
import type { MediaInfo, MediaJob, MediaTarget, ShrinkPlan, ToolProgress } from "../lib/types.ts";
import { Check, Dialog, Field } from "./common.tsx";

type Mode = "convert" | "shrink" | "zip";

const PROBLEMS: Record<string, Key> = {
  unreadable: "media.unreadable",
  heic: "media.unreadable",
  noAudio: "media.noAudio",
  tooLong: "media.tooLong",
  alreadySmall: "media.alreadySmall",
  overTarget: "media.tooLong",
  noSpace: "archive.noSpace",
  access: "media.access",
  missing: "media.missing",
  converter: "media.converter",
};
const problemText = (p: string | null) => t(PROBLEMS[p ?? ""] ?? "media.failed");

const finished = (j: MediaJob) => j.state === "done" || j.state === "failed" || j.state === "cancelled";

function JobRow({ job }: { job: MediaJob }) {
  const text =
    job.state === "done"
      ? `${formatBytes(job.before)} → ${formatBytes(job.after)}`
      : job.state === "failed"
        ? problemText(job.problem)
        : job.state === "running" && job.progress !== null
          ? t("percent", { n: Math.floor(job.progress * 100) })
          : t(`media.${job.state}` as Key);
  return (
    <tr>
      <td className="break">{job.output?.split(/[\\/]/).pop() ?? job.name}</td>
      <td className={job.state === "failed" ? "error" : ""} title={job.detail ?? undefined} role="status">
        {text}
      </td>
      <td>
        {job.state === "done" ? (
          <button className="button quiet" onClick={() => void run(api.mediaReveal(job.id))}>
            {t("menu.openFolder")}
          </button>
        ) : (
          !finished(job) && (
            <button className="button quiet" onClick={() => void run(api.mediaCancel(job.id))}>
              {t("common.cancel")}
            </button>
          )
        )}
      </td>
    </tr>
  );
}

export function MediaDialog({ initial = [], onClose }: { initial?: string[]; onClose: () => void }) {
  const [files, setFiles] = useState<MediaInfo[]>([]);
  const [mode, setMode] = useState<Mode>("convert");
  const [target, setTarget] = useState<MediaTarget | null>(null);
  const [high, setHigh] = useState(false);
  const [megabytes, setMegabytes] = useState("10");
  const [plans, setPlans] = useState<ShrinkPlan[]>([]);
  const [jobs, setJobs] = useState<MediaJob[]>([]);
  const [reading, setReading] = useState(false);
  const [tool, setTool] = useState<ToolProgress | null>(null);

  const add = async (paths: string[]) => {
    const fresh = paths.filter((p) => !files.some((f) => f.path === p));
    if (!fresh.length) return;
    setReading(true);
    await run(api.mediaInspect(fresh).then((found) => setFiles((old) => [...old, ...found])));
    setReading(false);
    setTool(null);
  };

  useEffect(() => {
    void api.mediaJobs().then(setJobs);
    void add(initial);
    const listening = onCoreEvent((e) => {
      if (e.type === "toolsProgress") setTool(e.payload);
      if (e.type === "mediaJob") {
        const job = e.payload;
        setTool(null);
        setJobs((old) => (old.some((j) => j.id === job.id) ? old.map((j) => (j.id === job.id ? job : j)) : [...old, job]));
      }
    });
    return () => void listening.then((stop) => stop());
  }, []);

  const bytes = Math.round(Number(megabytes) * 1048576) || 0;
  useEffect(() => {
    if (mode !== "shrink" || !files.length || bytes <= 0) return setPlans([]);
    let current = true;
    void api.mediaPlan(files, bytes).then((p) => current && setPlans(p));
    return () => {
      current = false;
    };
  }, [mode, files, bytes]);

  // Formats every file can become.
  const targets = files.length ? files[0]!.targets.filter((x) => files.every((f) => f.targets.includes(x))) : [];
  const picked = target && targets.includes(target) ? target : (targets[0] ?? null);
  const paths = files.map((f) => f.path);
  const shrinkable = files.filter((_, i) => plans[i]?.verdict === "ok").map((f) => f.path);
  const ready = !reading && (mode === "convert" ? picked !== null : mode === "shrink" ? shrinkable.length > 0 : files.length > 0);

  const start = () =>
    void run(
      api.mediaStart(
        mode === "convert"
          ? { op: "convert", paths, target: picked!, quality: high ? "high" : "standard" }
          : mode === "shrink"
            ? { op: "shrink", paths: shrinkable, targetBytes: bytes, label: `${megabytes} MB` }
            : { op: "zip", paths },
      ),
    );

  const planText = (p?: ShrinkPlan) =>
    !p
      ? ""
      : p.verdict === "ok"
        ? `≈ ${formatBytes(p.estSize)}${p.grade === "low" ? ` · ${t("media.lowQuality")}` : ""}`
        : problemText(p.verdict === "unknown" ? "unreadable" : p.verdict);

  return (
    <Dialog onClose={onClose} wide label={t("media.title")}>
      <div className="form">
        <h1>{t("media.title")}</h1>
        <div className="tabs" role="tablist">
          {(["convert", "shrink", "zip"] as const).map((m) => (
            <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)}>
              {t(`media.${m}` as const)}
            </button>
          ))}
        </div>
        <div className="form scroll">
          {files.length > 0 && (
            <table className="grid-table">
              <tbody>
                {files.map((f, i) => (
                  <tr key={f.path}>
                    <td className="break" title={f.path}>{f.name}</td>
                    <td className="number">{formatBytes(f.size)}</td>
                    <td className="note">
                      {mode === "shrink" ? planText(plans[i]) : mode === "convert" && f.problem ? problemText(f.problem) : ""}
                    </td>
                    <td>
                      <button className="button quiet" aria-label={`${t("common.remove")}: ${f.name}`}
                        onClick={() => setFiles(files.filter((x) => x !== f))}>
                        <X size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {reading && (
            <span className="note" role="status">
              {tool ? t("video.gettingTools", { tool: tool.tool, progress: formatBytes(tool.downloaded) }) : t("media.reading")}
            </span>
          )}
          <div className="inline">
            <button type="button" className="button" disabled={reading} onClick={() => void pickFiles().then(add)}>
              {t("media.add")}
            </button>
          </div>
          {mode === "convert" && files.length > 0 && !reading &&
            (targets.length ? (
              <div className="inline">
                <Field label={t("media.format")}>
                  <select value={picked ?? ""} onChange={(e) => setTarget(e.target.value as MediaTarget)}>
                    {targets.map((x) => (
                      <option key={x} value={x}>
                        {x.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </Field>
                <Check label={t("media.high")} checked={high} onChange={setHigh} />
              </div>
            ) : (
              <span className="warning">{t("media.noFormat")}</span>
            ))}
          {mode === "shrink" && (
            <Field label={t("media.limit")}>
              <input type="number" min={0.1} step="any" value={megabytes} onChange={(e) => setMegabytes(e.target.value)} />
            </Field>
          )}
          <span className="note">{t("media.note")}</span>
          {jobs.length > 0 && (
            <table className="grid-table">
              <tbody>
                {[...jobs].reverse().map((j) => (
                  <JobRow key={j.id} job={j} />
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="actions">
          {jobs.some(finished) && (
            <button type="button" className="button start" onClick={() => void run(api.mediaClear().then(setJobs))}>
              {t("media.clear")}
            </button>
          )}
          <button type="button" className="button" onClick={onClose}>
            {t("common.close")}
          </button>
          <button type="button" className="button primary" disabled={!ready} onClick={start}>
            {t(`media.start.${mode}` as const)}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
