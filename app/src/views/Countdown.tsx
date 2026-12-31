import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { t } from "../i18n/index.ts";
import { api } from "../lib/api.ts";
import type { PendingAction } from "../lib/types.ts";

/** "Shutting down in 30 seconds", with Cancel: shown on top before an action that ends things. */
export function CountdownWindow() {
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [left, setLeft] = useState(0);

  useEffect(() => {
    const load = () =>
      void api.pendingPostAction().then((p) => {
        setPending(p);
        setLeft(p?.seconds ?? 0);
        if (!p) void api.closeWindow();
      });
    load();
    // Another queue finished meanwhile: its action replaces this one.
    const listening = listen<{ type: string }>("core", (e) => e.payload.type === "postActionPending" && load());
    const tick = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => {
      clearInterval(tick);
      void listening.then((stop) => stop());
    };
  }, []);

  if (!pending) return null;
  const { action } = pending;
  return (
    <div className="window form countdown" role="alertdialog" aria-labelledby="countdown-title">
      <h1 id="countdown-title">{t(`countdown.${action.type}` as "countdown.shutdown", { seconds: left })}</h1>
      {action.type === "command" && <code>{action.value}</code>}
      <div className="actions">
        <button type="button" className="button primary" autoFocus
          onClick={() => void api.cancelPostAction().then(() => api.closeWindow())}>
          {t("common.cancel")}
        </button>
      </div>
    </div>
  );
}
