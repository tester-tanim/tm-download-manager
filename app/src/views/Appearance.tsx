// Settings › Appearance, Keyboard and Sounds.

import { useState } from "react";
import { available, LANGUAGES, t, type Key } from "../i18n/index.ts";
import { api, pickSound } from "../lib/api.ts";
import { COLUMNS, columnsOf } from "../lib/columns.ts";
import { keysOf, pressed, SHORTCUTS, usable, type Action } from "../lib/shortcuts.ts";
import { run, useStore } from "../lib/store.ts";
import { ACCENTS, isColor } from "../lib/theme.ts";
import type { Settings, Theme } from "../lib/types.ts";
import { Check, Field } from "./common.tsx";
import { PasswordDialog } from "./Lock.tsx";

/** Toolbar buttons that can be hidden. Add URL, the search and Settings always stay. */
export const TOOLS: { id: string; label: Key }[] = [
  { id: "resume", label: "toolbar.resume" },
  { id: "pause", label: "toolbar.pause" },
  { id: "delete", label: "toolbar.delete" },
  { id: "resumeAll", label: "toolbar.resumeAll" },
  { id: "pauseAll", label: "toolbar.pauseAll" },
  { id: "mini", label: "panel.mini" },
  { id: "drop", label: "panel.drop" },
  { id: "filters", label: "toolbar.filters" },
  { id: "help", label: "help.title" },
];

const SCALES = [80, 90, 100, 110, 125, 150, 175, 200];

const save = (patch: unknown) => void run(api.updateSettings(patch));

export function Appearance({ s }: { s: Settings }) {
  const a = s.appearance;
  const set = (patch: Partial<Settings["appearance"]>) => save({ appearance: patch });
  const hasPassword = useStore((st) => st.hasPassword);
  const [password, setPassword] = useState(false);
  const shown = columnsOf(a.visibleColumns);
  const move = (id: string, by: number) => {
    const next = [...shown] as string[];
    const at = next.indexOf(id);
    const to = at + by;
    if (to < 0 || to >= next.length) return;
    [next[at], next[to]] = [next[to]!, next[at]!];
    set({ visibleColumns: next });
  };
  return (
    <>
      <Field label={t("settings.language")}>
        <select value={s.general.language} onChange={(e) => save({ general: { language: e.target.value } })}>
          <option value="">{t("settings.themeSystem")}</option>
          {available.map((l) => (
            <option key={l.code} value={l.code} lang={l.locale}>{l.name}</option>
          ))}
        </select>
      </Field>
      {document.documentElement.lang === LANGUAGES.find((l) => l.code === "fa")!.locale && (
        <Field label={t("look.calendar")}>
          <select value={s.general.calendar} onChange={(e) => save({ general: { calendar: e.target.value } })}>
            <option value="jalali">{t("look.jalali")}</option>
            <option value="gregorian">{t("look.gregorian")}</option>
          </select>
        </Field>
      )}
      <Field label={t("settings.theme")}>
        <select value={a.theme} onChange={(e) => set({ theme: e.target.value as Theme })}>
          <option value="system">{t("settings.themeSystem")}</option>
          <option value="light">{t("settings.themeLight")}</option>
          <option value="dark">{t("settings.themeDark")}</option>
          <option value="scheduled">{t("look.scheduled")}</option>
        </select>
      </Field>
      {a.theme === "scheduled" && (
        <div className="inline">
          <Field label={t("look.lightFrom")}>
            <input type="time" value={a.lightFrom} onChange={(e) => e.target.value && set({ lightFrom: e.target.value })} />
          </Field>
          <Field label={t("look.darkFrom")}>
            <input type="time" value={a.darkFrom} onChange={(e) => e.target.value && set({ darkFrom: e.target.value })} />
          </Field>
        </div>
      )}
      <div className="field" role="radiogroup" aria-label={t("look.accent")}>
        <span>{t("look.accent")}</span>
        <div className="inline wrap">
          {Object.entries(ACCENTS).map(([name, [light, dark]]) => (
            <button key={name} type="button" role="radio" className="swatch" title={t(`accent.${name}` as Key)}
              aria-label={t(`accent.${name}` as Key)} aria-checked={a.accent === name || (name === "teal" && !(a.accent in ACCENTS) && a.accent !== "custom")}
              style={{ background: `linear-gradient(135deg, ${light} 50%, ${dark} 50%)` }} onClick={() => set({ accent: name })} />
          ))}
          <label className="inline">
            <input type="color" className="swatch" value={isColor(a.customAccent) ? a.customAccent : "#0f766e"} aria-label={t("accent.custom")}
              onChange={(e) => set({ accent: "custom", customAccent: e.target.value })} />
            {t("accent.custom")}
          </label>
        </div>
      </div>
      <Check label={t("look.glass")} checked={!a.reduceTransparency} onChange={(v) => set({ reduceTransparency: !v })} />
      <div className="inline">
        <Field label={t("look.density")}>
          <select value={a.density} onChange={(e) => set({ density: e.target.value as typeof a.density })}>
            <option value="comfortable">{t("look.comfortable")}</option>
            <option value="compact">{t("look.compact")}</option>
          </select>
        </Field>
        <Field label={t("look.scale")}>
          <select value={a.uiScale} onChange={(e) => set({ uiScale: Number(e.target.value) })}>
            {[...new Set([...SCALES, a.uiScale])].sort((x, y) => x - y).map((v) => (
              <option key={v} value={v}>{t("percent", { n: v })}</option>
            ))}
          </select>
        </Field>
        <Field label={t("look.motion")}>
          <select value={a.motion} onChange={(e) => set({ motion: e.target.value as typeof a.motion })}>
            <option value="system">{t("settings.themeSystem")}</option>
            <option value="full">{t("look.motionFull")}</option>
            <option value="reduced">{t("look.motionReduced")}</option>
          </select>
        </Field>
      </div>
      <div className="form-group">
        <strong>{t("look.columns")}</strong>
        {[...shown, ...COLUMNS.filter((c) => !shown.includes(c))].map((id) => (
          <div key={id} className="inline">
            <span className="grow">
              <Check label={t(`col.${id}` as const)} checked={shown.includes(id)}
                onChange={(on) => set({ visibleColumns: on ? [...shown, id] : shown.filter((c) => c !== id) })} />
            </span>
            {shown.includes(id) && (
              <>
                <button type="button" className="button quiet" disabled={shown[0] === id} onClick={() => move(id, -1)}
                  aria-label={`${t("menu.moveUp")}: ${t(`col.${id}` as const)}`}>↑</button>
                <button type="button" className="button quiet" disabled={shown.at(-1) === id} onClick={() => move(id, 1)}
                  aria-label={`${t("menu.moveDown")}: ${t(`col.${id}` as const)}`}>↓</button>
              </>
            )}
          </div>
        ))}
      </div>
      <div className="form-group">
        <strong>{t("look.toolbar")}</strong>
        {TOOLS.map((tool) => (
          <Check key={tool.id} label={t(tool.label)} checked={!a.hiddenTools.includes(tool.id)}
            onChange={(on) => set({ hiddenTools: on ? a.hiddenTools.filter((x) => x !== tool.id) : [...a.hiddenTools, tool.id] })} />
        ))}
      </div>
      <div className="form-group">
        <strong>{t("lock.setting")}</strong>
        <span className="note">{t("lock.note")}</span>
        <div className="inline">
          <button type="button" className="button" onClick={() => setPassword(true)}>
            {hasPassword ? t("lock.change") : t("lock.set")}
          </button>
        </div>
      </div>
      {password && <PasswordDialog onClose={() => setPassword(false)} />}
    </>
  );
}

export function Keyboard({ s }: { s: Settings }) {
  const keys = keysOf(s.shortcuts);
  const [asking, setAsking] = useState<Action | null>(null);
  const [problem, setProblem] = useState("");
  const set = (action: Action, value: string) => save({ shortcuts: { [action]: value } });
  return (
    <>
      <span className="note">{t("keys.hint")}</span>
      <table className="grid-table">
        <tbody>
          {SHORTCUTS.map((shortcut) => (
            <tr key={shortcut.id}>
              <td>{t(shortcut.label)}</td>
              <td className="number">
                <button type="button" className="button" aria-label={`${t(shortcut.label)}: ${keys.get(shortcut.id)}`}
                  onClick={() => (setAsking(shortcut.id), setProblem(""))}
                  onBlur={() => setAsking(null)}
                  onKeyDown={(e) => {
                    if (asking !== shortcut.id || e.key === "Tab") return;
                    e.preventDefault();
                    const combo = pressed(e.nativeEvent);
                    if (!combo) return;
                    const taken = SHORTCUTS.find((x) => x.id !== shortcut.id && keys.get(x.id) === combo);
                    if (!usable(combo)) setProblem(t("keys.unusable"));
                    else if (taken) setProblem(t("keys.taken", { keys: combo, action: t(taken.label) }));
                    else {
                      set(shortcut.id, combo === shortcut.keys ? "" : combo);
                      setAsking(null);
                      setProblem("");
                    }
                  }}>
                  {asking === shortcut.id ? t("keys.press") : <kbd>{keys.get(shortcut.id)}</kbd>}
                </button>
              </td>
              <td>
                {s.shortcuts[shortcut.id] ? (
                  <button type="button" className="button quiet" onClick={() => set(shortcut.id, "")}>{t("keys.reset")}</button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {problem && <span className="error" role="alert">{problem}</span>}
    </>
  );
}

const KINDS = [
  { kind: "complete", on: "onComplete", file: "customComplete", label: "sounds.complete" },
  { kind: "failed", on: "onFailed", file: "customFailed", label: "sounds.failed" },
  { kind: "queue", on: "onQueueDone", file: "customQueue", label: "sounds.queue" },
  { kind: "added", on: "onAdded", file: "customAdded", label: "sounds.added" },
] as const;

export function Sounds({ s }: { s: Settings }) {
  const set = (patch: Partial<Settings["sounds"]>) => save({ sounds: patch });
  const g = s.general;
  return (
    <>
      <div className="form-group">
        <Check label={t("settings.notifications")} checked={g.notifications} onChange={(v) => save({ general: { notifications: v } })} />
        {g.notifications && (
          <>
            <Check label={t("sounds.complete")} checked={g.notifyCompleted} onChange={(v) => save({ general: { notifyCompleted: v } })} />
            <Check label={t("sounds.failed")} checked={g.notifyFailed} onChange={(v) => save({ general: { notifyFailed: v } })} />
          </>
        )}
        <Check label={t("settings.completionDialog")} checked={g.showCompletionDialog}
          onChange={(v) => save({ general: { showCompletionDialog: v } })} />
        {g.showCompletionDialog && (
          <div className="sub">
            <Check label={t("settings.backgroundOnly")} checked={g.completionWindowInBackgroundOnly}
              onChange={(v) => save({ general: { completionWindowInBackgroundOnly: v } })} />
            <Check label={t("settings.noQueueWindow")} checked={g.noCompletionWindowForQueues}
              onChange={(v) => save({ general: { noCompletionWindowForQueues: v } })} />
          </div>
        )}
      </div>
      <div className="form-group">
        <Check label={t("sounds.enabled")} checked={s.sounds.enabled} onChange={(v) => set({ enabled: v })} />
        {s.sounds.enabled &&
          KINDS.map((k) => (
            <div key={k.kind} className="field">
              <Check label={t(k.label)} checked={s.sounds[k.on]} onChange={(v) => set({ [k.on]: v })} />
              {s.sounds[k.on] && (
                <div className="inline">
                  <input readOnly dir="ltr" value={s.sounds[k.file]} placeholder={t("sounds.windows")} aria-label={t(k.label)} />
                  <button type="button" className="button" onClick={() => void pickSound().then((f) => f && set({ [k.file]: f }))}>
                    {t("capture.browse")}
                  </button>
                  {s.sounds[k.file] && (
                    <button type="button" className="button quiet" onClick={() => set({ [k.file]: "" })}>{t("common.remove")}</button>
                  )}
                  <button type="button" className="button" onClick={() => void run(api.trySound(k.kind))}>{t("sounds.try")}</button>
                </div>
              )}
            </div>
          ))}
      </div>
    </>
  );
}
