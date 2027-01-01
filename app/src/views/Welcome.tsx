import { useState } from "react";
import { available, t } from "../i18n/index.ts";
import { api, pickFolder } from "../lib/api.ts";
import { run, useStore } from "../lib/store.ts";
import type { Settings, Theme } from "../lib/types.ts";
import { Check, Dialog, Field } from "./common.tsx";

/** Survives the redraw a new language causes. */
let step = 0;
const STEPS = 3;

/** The first start: language and look, download folder, browser. */
export function Welcome({ settings }: { settings: Settings }) {
  const [at, setAt] = useState(step);
  const version = useStore((s) => s.version);
  const go = (to: number) => setAt((step = to));
  const save = (patch: unknown) => void run(api.updateSettings(patch));
  const finish = () => save({ onboardingDone: true, lastSeenVersion: version });
  return (
    <Dialog onClose={finish} label={t("welcome.title")}>
      <div className="form">
        <h1>{t("welcome.title")}</h1>
        <span className="note">{t("welcome.step", { at: at + 1, of: STEPS })}</span>
        {at === 0 && (
          <>
            <Field label={t("settings.language")}>
              <select value={settings.general.language} onChange={(e) => save({ general: { language: e.target.value } })}>
                <option value="">{t("settings.themeSystem")}</option>
                {available.map((l) => (
                  <option key={l.code} value={l.code}>{l.name}</option>
                ))}
              </select>
            </Field>
            <Field label={t("settings.theme")}>
              <select value={settings.appearance.theme} onChange={(e) => save({ appearance: { theme: e.target.value as Theme } })}>
                <option value="system">{t("settings.themeSystem")}</option>
                <option value="light">{t("settings.themeLight")}</option>
                <option value="dark">{t("settings.themeDark")}</option>
              </select>
            </Field>
          </>
        )}
        {at === 1 && (
          <>
            <Field label={t("settings.folder")}>
              <div className="inline">
                <input readOnly dir="ltr" value={settings.downloads.defaultDir} />
                <button type="button" className="button"
                  onClick={() => void pickFolder(settings.downloads.defaultDir).then((d) => d && save({ downloads: { defaultDir: d } }))}>
                  {t("capture.browse")}
                </button>
              </div>
            </Field>
            <Check label={t("settings.categoryFolders")} checked={settings.downloads.useCategoryFolders}
              onChange={(v) => save({ downloads: { useCategoryFolders: v } })} />
            <Check label={t("settings.startup")} checked={settings.general.launchAtStartup}
              onChange={(v) => save({ general: { launchAtStartup: v } })} />
            <Check label={t("settings.closeToTray")} checked={settings.general.closeToTray}
              onChange={(v) => save({ general: { closeToTray: v } })} />
          </>
        )}
        {at === 2 && (
          <>
            <p>{t("welcome.browser")}</p>
            <span className="note">{t("browsers.install")}</span>
            <div className="inline">
              <button type="button" className="button" onClick={() => void run(api.openExtensionFolder())}>
                {t("browsers.openFolder")}
              </button>
            </div>
            <span className="note">{t("welcome.later")}</span>
          </>
        )}
        <div className="actions">
          <button type="button" className="button quiet start" onClick={finish}>{t("welcome.skip")}</button>
          {at > 0 && <button type="button" className="button" onClick={() => go(at - 1)}>{t("welcome.back")}</button>}
          <button type="button" className="button primary" onClick={() => (at + 1 < STEPS ? go(at + 1) : finish())}>
            {at + 1 < STEPS ? t("welcome.next") : t("welcome.done")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
