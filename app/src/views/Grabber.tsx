import { useVirtualizer } from "@tanstack/react-virtual";
import { listen } from "@tauri-apps/api/event";
import { Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { t } from "../i18n/index.ts";
import { api, pickFolder } from "../lib/api.ts";
import { formatBytes } from "../lib/format.ts";
import { run, useStore } from "../lib/store.ts";
import type { CoreEvent, FoundFile, GrabberConfig, GrabberProject, GrabberScope } from "../lib/types.ts";
import { Check, Dialog, Field } from "./common.tsx";

const BLANK: GrabberConfig = {
  startUrl: "",
  depth: 2,
  scope: "sameHost",
  extensions: [],
  includeEmbedded: false,
  filesAnyHost: true,
  exclude: ["logout", "signout"],
  respectRobots: true,
  login: null,
};

const words = (text: string) => text.split(/[\s,;]+/).filter(Boolean);

/** The files a crawl found, in a list that stays quick with thousands of them. */
function Found({ files, picked, toggle }: {
  files: FoundFile[];
  picked: ReadonlySet<string>;
  toggle: (url: string, on: boolean) => void;
}) {
  const parent = useRef<HTMLDivElement>(null);
  const rows = useVirtualizer({ count: files.length, getScrollElement: () => parent.current, estimateSize: () => 28 });
  return (
    <div ref={parent} className="choices">
      <div style={{ height: rows.getTotalSize(), position: "relative" }}>
        {rows.getVirtualItems().map((row) => {
          const f = files[row.index]!;
          return (
            <label key={f.url} className="pick-row" style={{ transform: `translateY(${row.start}px)` }} title={f.url}>
              <input type="checkbox" checked={picked.has(f.url)} onChange={(e) => toggle(f.url, e.target.checked)} />
              <span className="pick-name">{f.fileName}</span>
              <span className="note">{f.size === null ? "" : formatBytes(f.size)}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

export function GrabberDialog({ onClose }: { onClose: () => void }) {
  const defaults = useStore((s) => s.settings?.grabber);
  const blank = { ...BLANK, depth: defaults?.defaultDepth ?? 2, respectRobots: defaults?.respectRobots ?? true };
  const [projects, setProjects] = useState<GrabberProject[]>([]);
  const [id, setId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [config, setConfig] = useState<GrabberConfig>(blank);
  const [files, setFiles] = useState<FoundFile[]>([]);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [running, setRunning] = useState(false);
  const [pages, setPages] = useState(0);
  const [problems, setProblems] = useState<string[]>([]);
  const [folder, setFolder] = useState("");
  const [keep, setKeep] = useState(true);
  const defaultDir = useStore((s) => s.settings?.downloads.defaultDir ?? "");
  const current = useRef<string | null>(null);
  current.current = id;
  const listed = useRef(files);
  listed.current = files;

  const set = (patch: Partial<GrabberConfig>) => setConfig((c) => ({ ...c, ...patch }));
  const reload = () => void api.grabberProjects().then(setProjects);

  const open = (p: GrabberProject) => {
    setId(p.id);
    setName(p.name);
    setConfig({ ...BLANK, ...p.config });
    setFiles(p.results.files);
    setPicked(new Set(p.results.files.map((f) => f.url)));
    setPages(p.results.pages);
    setRunning(p.results.running);
    setProblems([]);
  };

  useEffect(() => {
    reload();
    const listening = listen<CoreEvent>("core", ({ payload }) => {
      if (payload.type !== "grabber" || payload.payload.projectId !== current.current) return;
      const event = payload.payload.event;
      if (event.type === "fileFound") {
        setFiles((list) => [...list, event.file]);
        setPicked((set) => new Set(set).add(event.file.url));
      } else if (event.type === "pageVisited") setPages(event.pages);
      else if (event.type === "pageError") setProblems((list) => [...list.slice(-19), `${event.url}: ${event.error}`]);
      else {
        setRunning(false);
        reload();
        // The saved results, with sizes filled in. Files not listed yet come picked.
        void api.grabberProjects().then((all) => {
          const p = all.find((x) => x.id === current.current);
          if (!p) return;
          const seen = new Set(listed.current.map((f) => f.url));
          setFiles(p.results.files);
          setPicked((s) => new Set([...s, ...p.results.files.map((f) => f.url).filter((u) => !seen.has(u))]));
        });
      }
    });
    return () => void listening.then((stop) => stop());
  }, []);

  const start = (e: FormEvent) => {
    e.preventDefault();
    setFiles([]);
    setPicked(new Set());
    setProblems([]);
    setPages(0);
    void run(
      api.startGrabber(id, name, config).then((p) => {
        current.current = p.id;
        setId(p.id);
        setName(p.name);
        setRunning(true);
        reload();
      }),
    );
  };

  const download = (mode: "now" | "later") => {
    if (!id) return;
    void run(api.downloadGrabbed(id, [...picked], folder || defaultDir, keep, { type: mode })).then((ok) => ok && onClose());
  };

  const login = config.login;
  return (
    <Dialog onClose={onClose} wide label={t("grabber.title")}>
      <div className="form">
        <h1>{t("grabber.title")}</h1>
        <div className="grabber">
          <nav className="projects" aria-label={t("grabber.projects")}>
            <button type="button" className="side-item" aria-current={id === null}
              onClick={() => (setId(null), setName(""), setConfig(blank), setFiles([]), setRunning(false), setProblems([]))}>
              {t("grabber.new")}
            </button>
            {projects.map((p) => (
              <div key={p.id} className="inline">
                <button type="button" className="side-item" aria-current={p.id === id} onClick={() => open(p)}>
                  <span>{p.name}</span>
                </button>
                <button type="button" className="button quiet" aria-label={`${t("toolbar.delete")}: ${p.name}`}
                  onClick={() => void run(api.deleteGrabberProject(p.id)).then(() => (p.id === id && setId(null), reload()))}>
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </nav>
          <div className="form scroll">
            <form className="form" onSubmit={start}>
              <Field label={t("grabber.start")}>
                <input type="url" required value={config.startUrl} onChange={(e) => set({ startUrl: e.target.value })} />
              </Field>
              <div className="inline">
                <Field label={t("grabber.depth")}>
                  <input type="number" min={0} max={10} value={config.depth} onChange={(e) => set({ depth: Number(e.target.value) })} />
                </Field>
                <Field label={t("grabber.scope")}>
                  <select value={config.scope} onChange={(e) => set({ scope: e.target.value as GrabberScope })}>
                    {(["sameHost", "sameDomain", "subPath", "any"] as const).map((s) => (
                      <option key={s} value={s}>
                        {t(`grabber.scope.${s}` as const)}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label={t("grabber.types")}>
                <input value={config.extensions.join(" ")} placeholder="zip pdf mp4"
                  onChange={(e) => set({ extensions: e.target.value.split(/[\s,;]+/) })}
                  onBlur={(e) => set({ extensions: words(e.target.value) })} />
              </Field>
              <Check label={t("grabber.embedded")} checked={config.includeEmbedded} onChange={(includeEmbedded) => set({ includeEmbedded })} />
              <Check label={t("grabber.anyHost")} checked={config.filesAnyHost} onChange={(filesAnyHost) => set({ filesAnyHost })} />
              <Check label={t("grabber.robots")} checked={config.respectRobots} onChange={(respectRobots) => set({ respectRobots })} />
              <Field label={t("grabber.exclude")}>
                <input value={config.exclude.join(" ")} onChange={(e) => set({ exclude: e.target.value.split(/\s+/) })}
                  onBlur={(e) => set({ exclude: words(e.target.value) })} />
              </Field>
              <Check label={t("add.login")} checked={login !== null}
                onChange={(on) => set({ login: on ? { username: "", password: "", formUrl: null, formFields: [] } : null })} />
              {login && (
                <div className="form-group">
                  <div className="inline">
                    <Field label={t("add.username")}>
                      <input autoComplete="off" value={login.username} onChange={(e) => set({ login: { ...login, username: e.target.value } })} />
                    </Field>
                    <Field label={t("add.password")}>
                      <input type="password" autoComplete="off" value={login.password} placeholder={login.hasPassword ? t("grabber.saved") : ""}
                        onChange={(e) => set({ login: { ...login, password: e.target.value } })} />
                    </Field>
                  </div>
                  <Field label={t("grabber.formUrl")}>
                    <input type="url" value={login.formUrl ?? ""} onChange={(e) => set({ login: { ...login, formUrl: e.target.value || null } })} />
                  </Field>
                  {login.formUrl && (
                    <Field label={t("grabber.formFields")}>
                      <textarea rows={3} defaultValue={login.formFields.map(([k, v]) => `${k}=${v}`).join("\n")}
                        placeholder={"user={username}\npass={password}"}
                        onBlur={(e) => set({ login: { ...login, formFields: e.target.value.split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]) } })} />
                    </Field>
                  )}
                </div>
              )}
              <div className="inline">
                {running ? (
                  <button type="button" className="button" onClick={() => id && void run(api.stopGrabber(id))}>
                    {t("grabber.stop")}
                  </button>
                ) : (
                  <button className="button primary">{t("grabber.run")}</button>
                )}
                <span className="note" role="status">
                  {(running || pages > 0) && t("grabber.progress", { pages, files: files.length })}
                </span>
              </div>
            </form>
            {problems.length > 0 && (
              <details>
                <summary className="warning">{t("grabber.problems", { count: problems.length })}</summary>
                {problems.map((p) => (
                  <div key={p} className="note break">{p}</div>
                ))}
              </details>
            )}
            {files.length > 0 && (
              <>
                <Check label={t("batch.all", { count: picked.size })} checked={picked.size === files.length}
                  onChange={(on) => setPicked(new Set(on ? files.map((f) => f.url) : []))} />
                <Found files={files} picked={picked} toggle={(url, on) => setPicked((s) => { const n = new Set(s); if (on) n.add(url); else n.delete(url); return n; })} />
                <Field label={t("capture.folder")}>
                  <div className="inline">
                    <input value={folder || defaultDir} onChange={(e) => setFolder(e.target.value)} />
                    <button type="button" className="button" onClick={() => void pickFolder(folder || defaultDir).then((d) => d && setFolder(d))}>
                      {t("capture.browse")}
                    </button>
                  </div>
                </Field>
                <Check label={t("grabber.keepFolders")} checked={keep} onChange={setKeep} />
              </>
            )}
          </div>
        </div>
        <div className="actions">
          <button type="button" className="button start" onClick={onClose}>
            {t("common.close")}
          </button>
          <button type="button" className="button" disabled={!picked.size || running} onClick={() => download("later")}>
            {t("capture.later")}
          </button>
          <button type="button" className="button primary" disabled={!picked.size || running} onClick={() => download("now")}>
            {t("capture.start")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
