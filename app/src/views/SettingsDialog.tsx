import { useEffect, useState } from "react";
import { t } from "../i18n/index.ts";
import { api, pickFolder, pickJsonToOpen, pickJsonToSave } from "../lib/api.ts";
import { formatBytes, formatDate } from "../lib/format.ts";
import { run, useStore } from "../lib/store.ts";
import type { BackupInfo, Conflict, Integration, ProxyMode, Settings, Theme } from "../lib/types.ts";
import { Check, Dialog, Field } from "./common.tsx";

type Page = "general" | "downloads" | "network" | "browsers" | "data";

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
  const check = (label: string, key: keyof Settings["general"]) => (
    <Check label={label} checked={Boolean(g[key])} onChange={(v) => save("general", { [key]: v })} />
  );
  return (
    <>
      <Field label={t("settings.theme")}>
        <select value={s.appearance.theme} onChange={(e) => save("appearance", { theme: e.target.value as Theme })}>
          <option value="system">{t("settings.themeSystem")}</option>
          <option value="light">{t("settings.themeLight")}</option>
          <option value="dark">{t("settings.themeDark")}</option>
        </select>
      </Field>
      {check(t("settings.startup"), "launchAtStartup")}
      {check(t("settings.startMinimized"), "startMinimized")}
      {check(t("settings.closeToTray"), "closeToTray")}
      {check(t("settings.captureDialog"), "showCaptureDialog")}
      {check(t("settings.completionDialog"), "showCompletionDialog")}
      {check(t("settings.notifications"), "notifications")}
      {check(t("settings.confirmDelete"), "confirmDelete")}
      {check(t("settings.useTrash"), "useTrash")}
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
      <Check label={t("settings.continueOnStart")} checked={d.continueOnStart} onChange={(v) => save("downloads", { continueOnStart: v })} />
      <Check label={t("settings.serverTime")} checked={d.useServerTimestamp} onChange={(v) => save("downloads", { useServerTimestamp: v })} />
      <Check label={t("settings.motw")} checked={d.markOfTheWeb} onChange={(v) => save("downloads", { markOfTheWeb: v })} />
    </>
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
                {t("browsers.checked", { time: new Date(checkedAt).toLocaleTimeString() })}
              </span>
            )}
          </div>
          {state.extensionFolder && (
            <Field label={t("browsers.folder")}>
              <input readOnly value={state.extensionFolder} onFocus={(e) => e.target.select()} />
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
      <Check label={t("browsers.private")} checked={c.privateWindows} onChange={(v) => save("capture", { privateWindows: v })} />
      <Check label={t("browsers.forms")} checked={c.formDownloads} onChange={(v) => save("capture", { formDownloads: v })} />
    </>
  );
}

function Data({ s }: { s: Settings }) {
  const dataDir = useStore((x) => x.dataDir);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [restoring, setRestoring] = useState(false);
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
        <button type="button" className="button" onClick={() => void pickJsonToSave("tmdm-downloads.json").then((p) => void (p && run(api.exportList(p))))}>
          {t("settings.exportList")}
        </button>
        <button type="button" className="button" onClick={() => void pickJsonToOpen().then((p) => void (p && run(api.importList(p))))}>
          {t("settings.importList")}
        </button>
      </div>
      <span className="note">
        {t("settings.dataFolder")}: {dataDir}
      </span>
    </>
  );
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const settings = useStore((s) => s.settings);
  const [page, setPage] = useState<Page>("general");
  if (!settings) return null;
  return (
    <Dialog onClose={onClose} wide label={t("settings.title")}>
      <div className="form">
        <h1>{t("settings.title")}</h1>
        <div className="tabs" role="tablist">
          {(["general", "downloads", "network", "browsers", "data"] as const).map((p) => (
            <button key={p} role="tab" aria-selected={page === p} onClick={() => setPage(p)}>
              {t(`settings.${p}` as const)}
            </button>
          ))}
        </div>
        <div className="form" style={{ padding: 0, maxHeight: "55vh", overflow: "auto" }}>
          {page === "general" && <General s={settings} />}
          {page === "downloads" && <Downloads s={settings} />}
          {page === "network" && <Network s={settings} />}
          {page === "browsers" && <Browsers s={settings} />}
          {page === "data" && <Data s={settings} />}
        </div>
        <div className="actions">
          <button type="button" className="button primary" onClick={onClose}>
            {t("common.close")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
