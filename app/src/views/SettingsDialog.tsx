import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { locale, t, type Key } from "../i18n/index.ts";
import { api, onCoreEvent, pickFolder, pickProgram, pickJsonToOpen, pickJsonToSave, pickListToOpen, pickListToSave } from "../lib/api.ts";
import { formatBytes, formatDate } from "../lib/format.ts";
import { run, useStore } from "../lib/store.ts";
import type {
  BackupInfo,
  Conflict,
  Integration,
  ProxyMode,
  Settings,
  SiteFolder,
  ToolProgress,
  ToolStatus,
  VideoSettings,
} from "../lib/types.ts";
import { Appearance, Keyboard, Sounds } from "./Appearance.tsx";
import { Check, Dialog, Field } from "./common.tsx";
import { UpdatePanel } from "./Update.tsx";

const PAGES = [
  ["general", General],
  ["appearance", Appearance],
  ["downloads", Downloads],
  ["after", After],
  ["sounds", Sounds],
  ["network", Network],
  ["browsers", Browsers],
  ["video", Video],
  ["keyboard", Keyboard],
  ["data", Data],
] as const satisfies readonly (readonly [string, (props: { s: Settings }) => ReactNode])[];

type Page = (typeof PAGES)[number][0];

/** Kept while a new language draws the window again. */
export const redraws: { settings: Page | null } = { settings: null };

/** Text and number boxes save when they lose focus, so half-typed values are never applied. */
function Text({
  label,
  value,
  onSave,
  type = "text",
  min,
  max,
}: {
  label: string;
  value: string | number;
  onSave: (value: string) => void;
  type?: "text" | "number" | "password";
  min?: number;
  max?: number;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => draft !== String(value) && onSave(draft);
  return (
    <Field label={label}>
      <input
        type={type}
        min={min}
        max={max}
        value={draft}
        autoComplete="off"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
    </Field>
  );
}

const save = <K extends keyof Settings>(group: K, patch: Partial<Settings[K]>) =>
  void run(api.updateSettings({ [group]: patch }));

const num = (v: string, min = 0) => Math.max(min, Math.round(Number(v) || 0));

function General({ s }: { s: Settings }) {
  const g = s.general;
  const version = useStore((st) => st.version);
  const check = (label: string, key: keyof Settings["general"]) => (
    <Check label={label} checked={Boolean(g[key])} onChange={(v) => save("general", { [key]: v })} />
  );
  return (
    <>
      {check(t("settings.startup"), "launchAtStartup")}
      {check(t("settings.startMinimized"), "startMinimized")}
      {check(t("settings.closeToTray"), "closeToTray")}
      {check(t("settings.hideTray"), "hideTrayIcon")}
      {check(t("settings.captureDialog"), "showCaptureDialog")}
      {g.showCaptureDialog && check(t("settings.skipDialog"), "skipDialogForCategorized")}
      {check(t("settings.progressWindow"), "showProgressWindow")}
      {g.showProgressWindow && <div className="sub">{check(t("settings.backgroundOnly"), "progressWindowInBackgroundOnly")}</div>}
      {check(t("settings.confirmDelete"), "confirmDelete")}
      {check(t("settings.useTrash"), "useTrash")}
      <Check label={t("settings.clipboard")} checked={s.clipboard.monitor} onChange={(v) => save("clipboard", { monitor: v })} />
      {s.clipboard.monitor && (
        <Check label={t("settings.clipboardAsk")} checked={s.clipboard.ask} onChange={(v) => save("clipboard", { ask: v })} />
      )}
      <div className="form-group">
        <strong>{t("settings.cleaning")}</strong>
        {check(t("settings.removeDeleted"), "removeDeletedFiles")}
        {check(t("settings.removeAtOnce"), "removeFinishedAtOnce")}
        {!g.removeFinishedAtOnce && (
          <Text label={t("settings.removeDays")} type="number" min={0} value={g.removeFinishedAfterDays}
            onSave={(v) => save("general", { removeFinishedAfterDays: num(v) })} />
        )}
      </div>
      <div className="form-group">
        {check(t("settings.checkUpdates"), "checkUpdates")}
        <span className="note">{t("update.version", { version })} {t("help.madeBy", { name: "Tanim" })}</span>
        <UpdatePanel />
      </div>
    </>
  );
}

function Downloads({ s }: { s: Settings }) {
  const d = s.downloads;
  return (
    <>
      <Field label={t("settings.folder")}>
        <div className="inline">
          <input readOnly value={d.defaultDir} />
          <button
            type="button"
            className="button"
            onClick={() => void pickFolder(d.defaultDir).then((dir) => dir && save("downloads", { defaultDir: dir }))}
          >
            {t("capture.browse")}
          </button>
        </div>
      </Field>
      <Check label={t("settings.categoryFolders")} checked={d.useCategoryFolders} onChange={(v) => save("downloads", { useCategoryFolders: v })} />
      <Text label={t("settings.connections")} type="number" min={1} max={32} value={d.defaultConnections}
        onSave={(v) => save("downloads", { defaultConnections: Math.min(32, num(v, 1)) })} />
      <Text label={t("settings.simultaneous")} type="number" min={0} value={d.maxSimultaneous}
        onSave={(v) => save("downloads", { maxSimultaneous: num(v) })} />
      <Text label={t("settings.retries")} type="number" min={1} value={d.maxRetries}
        onSave={(v) => save("downloads", { maxRetries: num(v, 1) })} />
      <Field label={t("settings.conflict")}>
        <select value={d.conflict} onChange={(e) => save("downloads", { conflict: e.target.value as Conflict })}>
          <option value="ask">{t("settings.conflictAsk")}</option>
          <option value="rename">{t("capture.rename")}</option>
          <option value="overwrite">{t("capture.overwrite")}</option>
        </select>
      </Field>
      <Check label={t("settings.limitOn")} checked={d.speedLimiterEnabled} onChange={(v) => save("downloads", { speedLimiterEnabled: v })} />
      <Text label={t("settings.limit")} type="number" min={1} value={Math.round(d.speedLimit / 1024)}
        onSave={(v) => save("downloads", { speedLimit: num(v, 1) * 1024 })} />
      <Text label={t("settings.presets")} value={d.speedPresets.map((v) => Math.round(v / 1024)).join(" ")}
        onSave={(v) => save("downloads", { speedPresets: words(v).map((x) => num(x) * 1024).filter((x) => x > 0) })} />
      <Check label={t("settings.limiterOff")} checked={d.limiterOffOnStart} onChange={(v) => save("downloads", { limiterOffOnStart: v })} />
      <Check label={t("settings.continueOnStart")} checked={d.continueOnStart} onChange={(v) => save("downloads", { continueOnStart: v })} />
      <Check label={t("settings.serverTime")} checked={d.useServerTimestamp} onChange={(v) => save("downloads", { useServerTimestamp: v })} />
      <Check label={t("settings.motw")} checked={d.markOfTheWeb} onChange={(v) => save("downloads", { markOfTheWeb: v })} />
      <SiteFolders rules={d.siteFolders} />
    </>
  );
}

/** Extracting, opening and scanning finished files. */
function After({ s }: { s: Settings }) {
  const a = s.archives;
  const d = s.downloads;
  const v = s.antivirus;
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const add = () => {
    if (password && !a.passwords.includes(password)) save("archives", { passwords: [...a.passwords, password] });
    setPassword("");
  };
  return (
    <>
      <div className="form-group">
        <strong>{t("after.archives")}</strong>
        <Check label={t("after.extract")} checked={a.autoExtract} onChange={(on) => save("archives", { autoExtract: on })} />
        <Check label={t("after.delete")} checked={a.deleteAfter} onChange={(on) => save("archives", { deleteAfter: on })} />
        <span className="note">{t("after.passwords")}</span>
        {a.passwords.map((p, index) => (
          <div className="inline" key={p}>
            <span className="grow break">{shown ? p : "••••••••"}</span>
            <button type="button" className="button quiet"
              onClick={() => save("archives", { passwords: a.passwords.filter((_, i) => i !== index) })}>
              {t("common.remove")}
            </button>
          </div>
        ))}
        <div className="inline">
          <input type={shown ? "text" : "password"} autoComplete="off" value={password} aria-label={t("archive.password")}
            onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
          <button type="button" className="button" disabled={!password} onClick={add}>
            {t("after.addPassword")}
          </button>
        </div>
        <Check label={t("after.showPasswords")} checked={shown} onChange={setShown} />
      </div>
      <div className="form-group">
        <strong>{t("after.open")}</strong>
        <Check label={t("after.openOn")} checked={d.openWhenFinished} onChange={(on) => save("downloads", { openWhenFinished: on })} />
        <Text label={t("after.openTypes")} value={d.openTypes.join(" ")} onSave={(x) => save("downloads", { openTypes: words(x) })} />
        <span className="note">{t("after.openNote")}</span>
      </div>
      <div className="form-group">
        <strong>{t("after.antivirus")}</strong>
        <Check label={t("after.scan")} checked={v.enabled} onChange={(on) => save("antivirus", { enabled: on })} />
        {v.enabled && (
          <>
            <Field label={t("after.scanner")}>
              <select value={v.kind} onChange={(e) => save("antivirus", { kind: e.target.value as typeof v.kind })}>
                {(["auto", "defender", "clamav", "custom"] as const).map((k) => (
                  <option key={k} value={k}>
                    {t(`after.${k}` as const)}
                  </option>
                ))}
              </select>
            </Field>
            {v.kind === "custom" && (
              <>
                <Field label={t("after.program")}>
                  <div className="inline">
                    <input readOnly value={v.command} />
                    <button type="button" className="button" onClick={() => void pickProgram().then((x) => x && save("antivirus", { command: x }))}>
                      {t("capture.browse")}
                    </button>
                  </div>
                </Field>
                <Text label={t("after.args")} value={v.args} onSave={(x) => save("antivirus", { args: x })} />
                <span className="note">{t("after.customNote")}</span>
              </>
            )}
            <Text label={t("after.scanTypes")} value={v.extensions.join(" ")} onSave={(x) => save("antivirus", { extensions: words(x) })} />
            <Field label={t("after.onThreat")}>
              <select value={v.onThreat} onChange={(e) => save("antivirus", { onThreat: e.target.value as "keep" | "delete" })}>
                <option value="keep">{t("after.keep")}</option>
                <option value="delete">{t("after.deleteFile")}</option>
              </select>
            </Field>
            <Check label={t("after.block")} checked={v.blockUnscanned} onChange={(on) => save("antivirus", { blockUnscanned: on })} />
          </>
        )}
      </div>
    </>
  );
}

/** Folders for the downloads of particular sites. */
function SiteFolders({ rules }: { rules: SiteFolder[] }) {
  const [site, setSite] = useState("");
  const put = (siteFolders: SiteFolder[]) => run(api.updateSettings({ downloads: { siteFolders } }));
  const add = () =>
    void pickFolder().then(async (folder) => {
      if (folder && (await put([...rules, { site: site.trim(), folder }]))) setSite("");
    });
  return (
    <div className="form-group">
      <strong>{t("settings.siteFolders")}</strong>
      <span className="note">{t("settings.siteFoldersNote")}</span>
      {rules.map((rule, index) => (
        <div className="inline" key={`${rule.site} ${rule.folder}`}>
          <span>{rule.site}</span>
          <span className="note">{rule.folder}</span>
          <button type="button" className="button quiet" onClick={() => void put(rules.filter((_, i) => i !== index))}>
            {t("common.remove")}
          </button>
        </div>
      ))}
      <div className="inline">
        <input value={site} placeholder="example.com" aria-label={t("settings.site")} onChange={(e) => setSite(e.target.value)} />
        <button type="button" className="button" disabled={!site.trim()} onClick={add}>
          {t("settings.addSite")}
        </button>
      </div>
    </div>
  );
}

function Network({ s }: { s: Settings }) {
  const c = s.connection;
  const p = s.proxy;
  const [adapters, setAdapters] = useState<{ name: string; address: string }[]>([]);
  useEffect(() => {
    void api.adapters().then(setAdapters);
  }, []);
  return (
    <>
      <Field label={t("settings.interface")}>
        <select value={c.networkInterface} onChange={(e) => save("connection", { networkInterface: e.target.value })}>
          <option value="">{t("settings.interfaceAny")}</option>
          {adapters.map((a) => (
            <option key={a.name} value={a.name}>
              {a.name} ({a.address})
            </option>
          ))}
          {c.networkInterface && !adapters.some((a) => a.name === c.networkInterface) && (
            <option value={c.networkInterface}>{c.networkInterface}</option>
          )}
        </select>
      </Field>
      <Text label={t("settings.userAgent")} value={c.userAgent} onSave={(v) => save("connection", { userAgent: v })} />
      <Text label={t("settings.connectTimeout")} type="number" min={3} value={c.connectTimeoutSecs}
        onSave={(v) => save("connection", { connectTimeoutSecs: num(v, 3) })} />
      <Text label={t("settings.readTimeout")} type="number" min={5} value={c.readTimeoutSecs}
        onSave={(v) => save("connection", { readTimeoutSecs: num(v, 5) })} />
      <Text label={t("settings.hostLimit")} type="number" min={0} value={c.maxConnectionsPerHost}
        onSave={(v) => save("connection", { maxConnectionsPerHost: num(v) })} />
      <Text label={t("settings.buffer")} type="number" min={16} value={c.bufferKib}
        onSave={(v) => save("connection", { bufferKib: num(v, 16) })} />
      <Field label={t("settings.proxy")}>
        <select value={p.mode} onChange={(e) => save("proxy", { mode: e.target.value as ProxyMode })}>
          <option value="system">{t("settings.proxySystem")}</option>
          <option value="none">{t("settings.proxyNone")}</option>
          <option value="http">{t("settings.proxyHttp")}</option>
          <option value="socks5">{t("settings.proxySocks")}</option>
        </select>
      </Field>
      {(p.mode === "http" || p.mode === "socks5") && (
        <>
          <Text label={t("settings.proxyAddress")} value={p.address} onSave={(v) => save("proxy", { address: v.trim() })} />
          <Text label={t("add.username")} value={p.username} onSave={(v) => save("proxy", { username: v })} />
          <Text label={t("add.password")} type="password" value={p.password} onSave={(v) => save("proxy", { password: v })} />
          <Check label={t("settings.proxyOnlyListed")} checked={p.onlyListed} onChange={(v) => save("proxy", { onlyListed: v })} />
          {p.onlyListed && (
            <Field label={t("settings.proxySites")}>
              <textarea
                rows={3}
                defaultValue={p.onlyFor.join("\n")}
                onBlur={(e) => save("proxy", { onlyFor: e.target.value.split(/\s+/).filter(Boolean) })}
              />
            </Field>
          )}
        </>
      )}
    </>
  );
}

const words = (text: string) => text.split(/[\s,;]+/).filter(Boolean);

/** The browsers the extension can tell apart; a fork of one of them answers with its name. */
const TOLD_APART = ["chrome", "edge", "brave", "opera", "vivaldi", "chromium", "firefox"];

function Browsers({ s }: { s: Settings }) {
  const c = s.capture;
  const [state, setState] = useState<Integration | null>(null);
  /** When a button last read the state: the rows often come back unchanged. */
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const refresh = () => void api.integrationStatus().then(setState);
  const recheck = () =>
    void api.integrationStatus().then((now) => {
      setState(now);
      setCheckedAt(Date.now());
    });
  useEffect(refresh, []);
  return (
    <>
      <Check label={t("browsers.capture")} checked={c.enabled} onChange={(v) => save("capture", { enabled: v })} />
      {state && (
        <>
          <span className={state.connected ? "note" : "warning"}>
            {state.connected ? t("browsers.connected") : t("browsers.notConnected")}
          </span>
          {state.extensionOutdated && <span className="warning">{t("browsers.outdated")}</span>}
          {!state.hostFound && <span className="error">{t("browsers.noHost")}</span>}
          <table className="grid-table">
            <tbody>
              {state.browsers.map((b) => (
                <tr key={b.browser}>
                  <td>
                    {TOLD_APART.includes(b.browser) ? (
                      <Check label={t("browsers.from", { name: b.name })} checked={!c.disabledBrowsers.includes(b.browser)}
                        onChange={(on) => save("capture", {
                          disabledBrowsers: [...c.disabledBrowsers.filter((x) => x !== b.browser), ...(on ? [] : [b.browser])],
                        })} />
                    ) : (
                      b.name
                    )}
                  </td>
                  <td>{b.registered ? t("browsers.ready") : t("browsers.notSet")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="inline">
            <button type="button" className="button" onClick={() => void run(api.repairIntegration()).then(recheck)}>
              {t("browsers.repair")}
            </button>
            <button type="button" className="button" onClick={recheck}>
              {t("browsers.check")}
            </button>
            {checkedAt && (
              <span className="note" role="status">
                {t("browsers.checked", { time: new Date(checkedAt).toLocaleTimeString(locale()) })}
              </span>
            )}
          </div>
          {state.extensionFolder && (
            <Field label={t("browsers.folder")}>
              <div className="inline">
                <input readOnly dir="ltr" value={state.extensionFolder} onFocus={(e) => e.target.select()} />
                <button type="button" className="button" onClick={() => void run(api.openExtensionFolder())}>
                  {t("browsers.openFolder")}
                </button>
              </div>
            </Field>
          )}
          <span className="note">{t("browsers.install")}</span>
        </>
      )}
      <Field label={t("browsers.excluded")}>
        <textarea rows={3} defaultValue={c.excludedSites.join("\n")}
          onBlur={(e) => save("capture", { excludedSites: words(e.target.value) })} />
      </Field>
      <Field label={t("browsers.types")}>
        <textarea rows={3} defaultValue={c.extensions.join(" ")}
          onBlur={(e) => save("capture", { extensions: words(e.target.value) })} />
      </Field>
      <Field label={t("browsers.mimeTypes")}>
        <textarea rows={2} defaultValue={c.mimeTypes.join(" ")}
          onBlur={(e) => save("capture", { mimeTypes: words(e.target.value) })} />
      </Field>
      <Text label={t("browsers.minSize")} type="number" min={0} value={c.minSizeKb}
        onSave={(v) => save("capture", { minSizeKb: num(v) })} />
      <Field label={t("browsers.key")}>
        <select value={c.bypassKey} onChange={(e) => save("capture", { bypassKey: e.target.value })}>
          {["alt", "shift", "ctrl", "meta", "none"].map((k) => (
            <option key={k} value={k}>
              {t(`browsers.key.${k}` as "browsers.key.alt")}
            </option>
          ))}
        </select>
      </Field>
      <Check label={t("browsers.hold")} checked={c.holdToCapture} onChange={(v) => save("capture", { holdToCapture: v })} />
      <Check label={t("browsers.videoButton")} checked={c.videoButton} onChange={(v) => save("capture", { videoButton: v })} />
      {c.videoButton && (
        <div className="inline">
          <Field label={t("browsers.videoStyle")}>
            <select value={c.videoButtonStyle} onChange={(e) => save("capture", { videoButtonStyle: e.target.value as "full" | "compact" })}>
              <option value="full">{t("browsers.videoFull")}</option>
              <option value="compact">{t("browsers.videoCompact")}</option>
            </select>
          </Field>
          <Text label={t("browsers.videoMin")} type="number" min={0} value={c.videoMinDurationSecs}
            onSave={(v) => save("capture", { videoMinDurationSecs: num(v) })} />
        </div>
      )}
      {c.videoButton && (
        <Field label={t("browsers.hiddenSites")}>
          <textarea rows={2} defaultValue={c.videoHiddenSites.join("\n")}
            onBlur={(e) => save("capture", { videoHiddenSites: words(e.target.value) })} />
        </Field>
      )}
      <Check label={t("browsers.private")} checked={c.privateWindows} onChange={(v) => save("capture", { privateWindows: v })} />
      <Check label={t("browsers.forms")} checked={c.formDownloads} onChange={(v) => save("capture", { formDownloads: v })} />
    </>
  );
}

function Data({ s }: { s: Settings }) {
  const dataDir = useStore((x) => x.dataDir);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [restoring, setRestoring] = useState(false);
  const [imported, setImported] = useState<number | null>(null);
  const refresh = () => void api.backups().then(setBackups);
  useEffect(refresh, []);
  return (
    <>
      {/* Bottom-aligned: the number box has a label above it, the button doesn't. */}
      <div className="inline" style={{ alignItems: "flex-end" }}>
        <button type="button" className="button" onClick={() => void run(api.backupNow().then(refresh))}>
          {t("settings.backupNow")}
        </button>
        <Text label={t("settings.backupKeep")} type="number" min={1} value={s.general.backupKeep}
          onSave={(v) => save("general", { backupKeep: num(v, 1) })} />
      </div>
      <strong>{t("settings.backups")}</strong>
      <table className="grid-table">
        <tbody>
          {backups.map((b) => (
            <tr key={b.name}>
              <td>{formatDate(b.at)}</td>
              <td>{formatBytes(b.size)}</td>
              <td>
                <button type="button" className="button" onClick={() => void run(api.restoreBackup(b.name).then(() => setRestoring(true)))}>
                  {t("settings.restore")}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {restoring && <span className="warning">{t("settings.restorePending")}</span>}
      <div className="inline">
        <button type="button" className="button" onClick={() => void pickJsonToSave("tmdm-settings.json").then((p) => void (p && run(api.exportSettings(p))))}>
          {t("settings.exportSettings")}
        </button>
        <button type="button" className="button" onClick={() => void pickJsonToOpen().then((p) => void (p && run(api.importSettings(p))))}>
          {t("settings.importSettings")}
        </button>
      </div>
      <div className="inline">
        <button type="button" className="button" onClick={() => void pickListToSave("tmdm-downloads.json").then((p) => void (p && run(api.exportList(p))))}>
          {t("settings.exportList")}
        </button>
        <button type="button" className="button" onClick={() => void pickListToOpen().then((p) => void (p && run(api.importList(p).then(setImported))))}>
          {t("settings.importList")}
        </button>
        {imported !== null && <span role="status">{t("settings.imported", { count: imported })}</span>}
      </div>
      <span className="note">
        {t("settings.dataFolder")}: {dataDir}
      </span>
    </>
  );
}

const HEIGHTS = [0, 2160, 1440, 1080, 720, 480, 360];
const COOKIE_BROWSERS = ["firefox", "chrome", "edge", "brave", "chromium", "opera", "vivaldi"];

function Video({ s }: { s: Settings }) {
  const v = s.video;
  const [tools, setTools] = useState<ToolStatus | null>(null);
  const [progress, setProgress] = useState<ToolProgress | null>(null);
  const [working, setWorking] = useState(false);
  const [checked, setChecked] = useState("");
  const refresh = () => void api.toolStatus().then(setTools);
  useEffect(() => {
    refresh();
    const listening = onCoreEvent((e) => e.type === "toolsProgress" && setProgress(e.payload));
    return () => void listening.then((stop) => stop());
  }, []);
  const work = async (command: Promise<unknown>, done: string) => {
    setWorking(true);
    setChecked("");
    if (await run(command)) setChecked(done);
    setProgress(null);
    setWorking(false);
    refresh();
  };
  const set = (patch: Partial<VideoSettings>) => save("video", patch);
  const check = (label: string, key: keyof VideoSettings) => (
    <Check label={label} checked={Boolean(v[key])} onChange={(on) => set({ [key]: on })} />
  );
  const percent = progress?.total ? Math.round((progress.downloaded / progress.total) * 100) : null;
  return (
    <>
      <strong>{t("video.tools")}</strong>
      {tools && (
        <table className="grid-table">
          <tbody>
            {([["yt-dlp", tools.ytDlp], ["ffmpeg", tools.ffmpeg], ["ffprobe", tools.ffprobe], ["Deno", tools.deno]] as const).map(
              ([name, tool]) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td title={tool.path ?? undefined}>{tool.path ? (tool.version ?? "") : t("video.toolMissing")}</td>
                  <td className="note">{tool.path ? t(`video.from_${tool.source}` as Key) : ""}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      )}
      <div className="inline">
        <button type="button" className="button" disabled={working} onClick={() => void work(api.ensureTools(), t("video.toolsReady"))}>
          {t("video.getTools")}
        </button>
        <button type="button" className="button" disabled={working} onClick={() => void work(api.updateYtdlp(), t("video.updateDone"))}>
          {t("video.update")}
        </button>
        <span className="note" role="status">
          {working && progress
            ? t("video.gettingTools", {
                tool: progress.tool,
                progress: percent === null ? formatBytes(progress.downloaded) : t("percent", { n: percent }),
              })
            : working
              ? t("video.working")
              : checked}
        </span>
      </div>
      {check(t("video.autoUpdate"), "autoUpdate")}

      <Field label={t("video.preferred")}>
        <select value={v.preferredHeight} onChange={(e) => set({ preferredHeight: Number(e.target.value) })}>
          {HEIGHTS.map((h) => (
            <option key={h} value={h}>
              {h ? `${h}p` : t("video.best")}
            </option>
          ))}
        </select>
      </Field>
      <div className="inline">
        <Field label={t("video.container")}>
          <select value={v.container} onChange={(e) => set({ container: e.target.value as VideoSettings["container"] })}>
            <option value="mp4">MP4</option>
            <option value="mkv">MKV</option>
            <option value="webm">WebM</option>
          </select>
        </Field>
        <Field label={t("video.codec")}>
          <select value={v.preferredCodec} onChange={(e) => set({ preferredCodec: e.target.value })}>
            <option value="">{t("video.codecAuto")}</option>
            <option value="h264">H.264</option>
            <option value="vp9">VP9</option>
            <option value="av1">AV1</option>
          </select>
        </Field>
        <Field label={t("video.audioFormat")}>
          <select value={v.audioFormat} onChange={(e) => set({ audioFormat: e.target.value })}>
            <option value="mp3">MP3</option>
            <option value="m4a">M4A</option>
            <option value="opus">Opus</option>
            <option value="flac">FLAC</option>
          </select>
        </Field>
      </div>
      <Text label={t("video.subtitleLangs")} value={v.subtitleLangs} onSave={(x) => set({ subtitleLangs: x })} />
      {check(t("video.embedSubtitles"), "embedSubtitles")}
      {check(t("video.writeSubtitles"), "writeSubtitles")}
      {check(t("video.autoSubtitles"), "autoSubtitles")}
      {check(t("video.thumbnail"), "embedThumbnail")}
      {check(t("video.metadata"), "embedMetadata")}
      {check(t("video.chapters"), "embedChapters")}
      <Field label={t("video.sponsorblock")}>
        <select value={v.sponsorblock} onChange={(e) => set({ sponsorblock: e.target.value as VideoSettings["sponsorblock"] })}>
          <option value="off">{t("video.sponsorOff")}</option>
          <option value="mark">{t("video.sponsorMark")}</option>
          <option value="remove">{t("video.sponsorRemove")}</option>
        </select>
      </Field>
      <Text label={t("video.template")} value={v.fileTemplate} onSave={(x) => set({ fileTemplate: x })} />
      {check(t("video.numberPlaylist"), "numberPlaylistVideos")}
      {check(t("video.playlistFolder"), "playlistFolder")}
      <Field label={t("video.cookies")}>
        <select value={v.cookiesFromBrowser} onChange={(e) => set({ cookiesFromBrowser: e.target.value })}>
          <option value="">{t("video.cookiesNone")}</option>
          {COOKIE_BROWSERS.map((b) => (
            <option key={b} value={b}>
              {b[0]!.toUpperCase() + b.slice(1)}
            </option>
          ))}
        </select>
      </Field>
      <span className="note">{t("video.cookiesHint")}</span>
      {check(t("video.remux"), "remuxToMp4")}
      {v.remuxToMp4 && check(t("video.remuxRemove"), "removeAfterRemux")}
      {check(t("video.accelerate"), "accelerate")}
      <Text label={t("video.ytdlpPath")} value={v.ytdlpPath} onSave={(x) => set({ ytdlpPath: x.trim() })} />
      <Text label={t("video.ffmpegPath")} value={v.ffmpegPath} onSave={(x) => set({ ffmpegPath: x.trim() })} />
    </>
  );
}

/** One page. While searching, only the settings whose text has every word stay visible. */
function PageBox({ page, words, children }: { page: Page; words: string[]; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const sift = () => {
      let found = false;
      for (const child of element.querySelectorAll<HTMLElement>(":scope > :not(h2)")) {
        const options = [...child.querySelectorAll<HTMLElement>("[aria-label], [placeholder]")];
        const text = [child.textContent, ...options.map((o) => `${o.ariaLabel ?? ""} ${o.getAttribute("placeholder") ?? ""}`)]
          .join(" ")
          .toLowerCase();
        const fits = words.every((w) => text.includes(w));
        child.toggleAttribute("data-sifted", !fits);
        found ||= fits;
      }
      element.toggleAttribute("data-sifted", words.length > 0 && !found);
    };
    sift();
    // Parts of a page arrive later (tools, backups, browsers).
    const watch = new MutationObserver(sift);
    watch.observe(element, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [words.join(" ")]);
  return (
    <section ref={box} className="form page" role="tabpanel" aria-label={t(`settings.${page}` as const)}>
      {words.length > 0 && <h2>{t(`settings.${page}` as const)}</h2>}
      {children}
    </section>
  );
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const settings = useStore((s) => s.settings);
  const [page, setPage] = useState<Page>(redraws.settings ?? "general");
  const [search, setSearch] = useState("");
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  redraws.settings = page;
  const close = () => {
    redraws.settings = null;
    onClose();
  };
  if (!settings) return null;
  const shown = words.length ? PAGES : PAGES.filter(([id]) => id === page);
  return (
    <Dialog onClose={close} wide label={t("settings.title")}>
      <div className="form">
        <div className="inline">
          <h1 className="grow">{t("settings.title")}</h1>
          <input type="search" style={{ width: 240 }} data-autofocus placeholder={t("settings.search")} aria-label={t("settings.search")}
            value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="settings">
          <div className="settings-pages" role="tablist" aria-orientation="vertical">
            {PAGES.map(([id]) => (
              <button key={id} role="tab" className="side-item" aria-selected={!words.length && page === id}
                onClick={() => (setSearch(""), setPage(id))}>
                {t(`settings.${id}` as const)}
              </button>
            ))}
          </div>
          <div className="settings-body" tabIndex={-1}>
            {shown.map(([id, Content]) => (
              <PageBox key={id} page={id} words={words}>
                <Content s={settings} />
              </PageBox>
            ))}
            <p className="note nothing">{t("settings.nothing")}</p>
          </div>
        </div>
        <div className="actions">
          <button type="button" className="button primary" onClick={close}>
            {t("common.close")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
