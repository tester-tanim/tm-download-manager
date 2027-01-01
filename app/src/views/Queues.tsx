import { Play, Settings2, Square } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { given, t, type Key } from "../i18n/index.ts";
import { api } from "../lib/api.ts";
import { dayKey } from "../lib/stats.ts";
import { run, useStore } from "../lib/store.ts";
import type { PostAction, Queue, Schedule } from "../lib/types.ts";
import { Check, Dialog, Field } from "./common.tsx";

type Repeat = "daily" | "days" | "once";

const WEEKDAYS: Key[] = ["day.mon", "day.tue", "day.wed", "day.thu", "day.fri", "day.sat", "day.sun"];
const ACTIONS: PostAction["type"][] = ["none", "sound", "exit", "lock", "sleep", "hibernate", "shutdown", "command"];

export const NEW_QUEUE: Queue = {
  id: "",
  name: "",
  maxConcurrent: 1,
  speedLimit: 0,
  builtin: false,
  running: false,
  position: 0,
  schedule: {
    enabled: false,
    startTime: null,
    stopTime: null,
    days: [],
    onceDate: null,
    retryFailed: false,
    onComplete: { type: "none" },
    wake: false,
  },
};

/** The next scheduled start of each queue, asked when the queues change. */
export function useNextRuns(): Map<string, string> {
  const queues = useStore((s) => s.queues);
  const [next, setNext] = useState(new Map<string, string>());
  useEffect(() => {
    void api.nextRuns().then((runs) => setNext(new Map(runs.filter((r): r is [string, string] => r[1] !== null))));
  }, [queues]);
  return next;
}

/** Above the list while a queue is shown: start or stop it, and its settings. */
export function QueueBar({ queue, onSettings }: { queue: Queue; onSettings: () => void }) {
  const next = useNextRuns().get(queue.id);
  return (
    <div className="toolbar queue-bar">
      <strong>{given(queue.name)}</strong>
      {queue.running ? (
        <button type="button" className="button" onClick={() => void run(api.stopQueue(queue.id))}>
          <Square size={14} /> {t("queue.stop")}
        </button>
      ) : (
        <button type="button" className="button primary" onClick={() => void run(api.startQueue(queue.id))}>
          <Play size={14} /> {t("queue.start")}
        </button>
      )}
      <span className="note">
        {queue.running ? t("queue.running") : next ? t("queue.next", { time: next }) : t("queue.manual")}
      </span>
      <button type="button" className="button spacer-left" onClick={onSettings}>
        <Settings2 size={14} /> {t("queue.settings")}
      </button>
    </div>
  );
}

export function QueueDialog({ queue, onClose }: { queue: Queue; onClose: () => void }) {
  const [draft, setDraft] = useState<Queue>(queue);
  const s = draft.schedule;
  const [repeat, setRepeat] = useState<Repeat>(s.onceDate ? "once" : s.days.length ? "days" : "daily");
  const set = (patch: Partial<Queue>) => setDraft((q) => ({ ...q, ...patch }));
  const schedule = (patch: Partial<Schedule>) => setDraft((q) => ({ ...q, schedule: { ...q.schedule, ...patch } }));
  const action = s.onComplete.type;
  const command = s.onComplete.type === "command" ? s.onComplete.value : "";

  const pickRepeat = (next: Repeat) => {
    setRepeat(next);
    schedule({
      days: next === "days" ? (s.days.length ? s.days : [1, 2, 3, 4, 5]) : [],
      // This computer's date, not UTC's.
      onceDate: next === "once" ? (s.onceDate ?? dayKey(Date.now())) : null,
    });
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(api.upsertQueue({ ...draft, name: draft.name.trim() })).then((ok) => ok && onClose());
  };

  return (
    <Dialog onClose={onClose} label={t("queue.title")}>
      <form className="form" onSubmit={save}>
        <h1>{queue.id ? queue.name : t("queue.new")}</h1>
        <div className="form scroll">
          <Field label={t("category.name")}>
            <input required autoFocus={!queue.id} value={draft.name} onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <div className="inline">
            <Field label={t("queue.atOnce")}>
              <input type="number" min={1} max={32} value={draft.maxConcurrent}
                onChange={(e) => set({ maxConcurrent: Math.min(32, Math.max(1, Number(e.target.value) || 1)) })} />
            </Field>
            <Field label={t("props.speedLimit")}>
              <input type="number" min={0} value={Math.round(draft.speedLimit / 1024)}
                onChange={(e) => set({ speedLimit: Math.max(0, Math.round(Number(e.target.value) || 0)) * 1024 })} />
            </Field>
          </div>

          <Check label={t("queue.scheduled")} checked={s.enabled} onChange={(enabled) => schedule({ enabled })} />
          {s.enabled && (
            <div className="form-group">
              <Field label={t("queue.repeat")}>
                <select value={repeat} onChange={(e) => pickRepeat(e.target.value as Repeat)}>
                  <option value="daily">{t("queue.daily")}</option>
                  <option value="days">{t("queue.weekdays")}</option>
                  <option value="once">{t("queue.once")}</option>
                </select>
              </Field>
              {repeat === "days" && (
                <div className="inline wrap">
                  {WEEKDAYS.map((key, i) => (
                    <Check key={key} label={t(key)} checked={s.days.includes(i + 1)}
                      onChange={(on) =>
                        schedule({ days: on ? [...s.days, i + 1].sort() : s.days.filter((d) => d !== i + 1) })
                      } />
                  ))}
                </div>
              )}
              {repeat === "once" && (
                <Field label={t("queue.date")}>
                  <input type="date" required value={s.onceDate ?? ""} onChange={(e) => schedule({ onceDate: e.target.value })} />
                </Field>
              )}
              <div className="inline">
                <Field label={t("queue.startAt")}>
                  <input type="time" required value={s.startTime ?? ""} onChange={(e) => schedule({ startTime: e.target.value || null })} />
                </Field>
                <Field label={t("queue.stopAt")}>
                  <input type="time" value={s.stopTime ?? ""} onChange={(e) => schedule({ stopTime: e.target.value || null })} />
                </Field>
              </div>
              <Check label={t("queue.retryFailed")} checked={s.retryFailed} onChange={(retryFailed) => schedule({ retryFailed })} />
              <Check label={t("queue.wake")} checked={s.wake} onChange={(wake) => schedule({ wake })} />
            </div>
          )}

          <Field label={t("queue.whenDone")}>
            <select
              value={action}
              onChange={(e) => {
                const type = e.target.value as PostAction["type"];
                schedule({ onComplete: type === "command" ? { type, value: command } : { type } });
              }}
            >
              {ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {t(`action.${a}` as const)}
                </option>
              ))}
            </select>
          </Field>
          {action === "command" && (
            <Field label={t("queue.command")}>
              <input required value={command} onChange={(e) => schedule({ onComplete: { type: "command", value: e.target.value } })} />
            </Field>
          )}
          {action !== "none" && action !== "sound" && <span className="note">{t("queue.countdownNote")}</span>}
        </div>
        <div className="actions">
          {queue.id && !queue.builtin && (
            <button type="button" className="button start"
              onClick={() => {
                void run(api.deleteQueue(queue.id));
                useStore.setState({ section: { kind: "all" } });
                onClose();
              }}>
              {t("queue.delete")}
            </button>
          )}
          <button type="button" className="button" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button className="button primary">{t("common.save")}</button>
        </div>
      </form>
    </Dialog>
  );
}
