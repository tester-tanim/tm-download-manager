import { Lock } from "lucide-react";
import { useState, type FormEvent } from "react";
import { t } from "../i18n/index.ts";
import { api } from "../lib/api.ts";
import { run, useStore } from "../lib/store.ts";
import { Dialog, Field } from "./common.tsx";

/** Covers the main window until the password is typed. */
export function LockScreen() {
  const [password, setPassword] = useState("");
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    void run(
      api.unlock(password).then((fits) => {
        setWrong(!fits);
        if (!fits) setPassword("");
      }),
    ).then(() => setBusy(false));
  };
  return (
    <form className="lock-screen" onSubmit={submit}>
      <Lock size={36} aria-hidden />
      <h1>{t("lock.title")}</h1>
      <input type="password" autoFocus aria-label={t("add.password")} value={password} onChange={(e) => setPassword(e.target.value)} />
      {wrong && <span className="error" role="alert">{t("lock.wrong")}</span>}
      <button className="button primary" disabled={busy || !password}>{t("lock.unlock")}</button>
    </form>
  );
}

export function PasswordDialog({ onClose }: { onClose: () => void }) {
  const has = useStore((s) => s.hasPassword);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const save = (password: string) =>
    void run(api.setPassword(current, password)).then((ok) => {
      if (!ok) return;
      useStore.setState({ hasPassword: password !== "" });
      onClose();
    });
  const box = (label: string, value: string, set: (v: string) => void) => (
    <Field label={label}>
      <input type="password" autoComplete="new-password" value={value} onChange={(e) => set(e.target.value)} />
    </Field>
  );
  return (
    <Dialog onClose={onClose} label={t("lock.setting")}>
      <form className="form" onSubmit={(e) => (e.preventDefault(), save(next))}>
        <h1>{t("lock.setting")}</h1>
        <span className="note">{t("lock.note")}</span>
        {has && box(t("lock.current"), current, setCurrent)}
        {box(t("lock.new"), next, setNext)}
        {box(t("lock.again"), again, setAgain)}
        {again !== "" && next !== again && <span className="error">{t("lock.differ")}</span>}
        <div className="actions">
          {has && (
            <button type="button" className="button start" disabled={!current} onClick={() => save("")}>
              {t("lock.remove")}
            </button>
          )}
          <button type="button" className="button" onClick={onClose}>{t("common.cancel")}</button>
          <button className="button primary" disabled={!next || next !== again || (has && !current)}>{t("common.save")}</button>
        </div>
      </form>
    </Dialog>
  );
}
