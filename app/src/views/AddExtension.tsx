import { Check, CheckCircle2, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "../i18n/index.ts";
import { api } from "../lib/api.ts";
import { run } from "../lib/store.ts";
import type { Integration } from "../lib/types.ts";
import { Dialog } from "./common.tsx";

const ASKED = "tmdm.extensionAsked";

/** An extension that is there says hello soon after the app starts; until then nobody is asked. */
const HELLO_MS = 30_000;

const FIREFOX = "about:debugging#/runtime/this-firefox";
/** Where each browser keeps its extensions; the others know Chrome's address. */
const PAGES: Record<string, string> = {
  edge: "edge://extensions",
  brave: "brave://extensions",
  opera: "opera://extensions",
  vivaldi: "vivaldi://extensions",
  firefox: FIREFOX,
  zen: FIREFOX,
};

/**
 * Whether to offer the browser extension now: once, after the first start's questions or after an
 * update, and only when no browser has it. `ready` is false while something else is on screen.
 */
export function useExtensionOffer(introduced: boolean | undefined, ready: boolean): [boolean, () => void] {
  const [due, setDue] = useState(false);
  // Set when the first start's questions were answered just now.
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (introduced === false) setFresh(true);
  }, [introduced]);
  useEffect(() => {
    if (!introduced || localStorage.getItem(ASKED)) return;
    const timer = setTimeout(
      // A known version: some browser has it, though it may be closed now.
      () => void api.integrationStatus()
        .then((s) => setDue(!s.connected && !s.extensionVersion && s.extensionFolder !== null))
        .catch(() => {}),
      fresh ? 0 : HELLO_MS,
    );
    return () => clearTimeout(timer);
  }, [introduced, fresh]);
  const done = () => {
    localStorage.setItem(ASKED, "1");
    setDue(false);
  };
  return [due && ready, done];
}

/** How to add the extension that came with the app. Browsers let only the user do it. */
export function AddExtension({ onClose }: { onClose: () => void }) {
  const [state, setState] = useState<Integration | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    const look = () => void api.integrationStatus().then(setState).catch(() => {});
    look();
    const timer = setInterval(look, 3000);
    return () => clearInterval(timer);
  }, []);
  const copy = (browser: string, page: string) =>
    void run(navigator.clipboard.writeText(page)).then((ok) => ok && setCopied(browser));
  // Chrome for Testing is a tool for developers.
  const browsers = state?.browsers.filter((b) => b.browser !== "chrome-for-testing") ?? [];
  return (
    <Dialog onClose={onClose} label={t("extension.title")}>
      <div className="form">
        <h1>{t("extension.title")}</h1>
        <span>{t("welcome.browser")}</span>
        {state?.connected ? (
          <div className="headline done" role="status">
            <CheckCircle2 size={22} aria-hidden />
            <strong>{t("browsers.connected")}</strong>
          </div>
        ) : (
          <>
            <span className="note">{t("browsers.install")}</span>
            {browsers.length > 0 && (
              <table className="grid-table">
                <tbody>
                  {browsers.map((b) => {
                    const page = PAGES[b.browser] ?? "chrome://extensions";
                    return (
                      <tr key={b.browser}>
                        <td>{b.name}</td>
                        <td className="break"><code dir="ltr">{page}</code></td>
                        <td className="number">
                          <button type="button" className="button quiet" title={t("menu.copyUrl")}
                            aria-label={`${t("menu.copyUrl")}: ${b.name}`} onClick={() => copy(b.browser, page)}>
                            {copied === b.browser ? <Check size={14} /> : <Copy size={14} />}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            <span className="note">{t("welcome.later")}</span>
          </>
        )}
        <div className="actions">
          <button type="button" className={state?.connected ? "button primary" : "button"} onClick={onClose}>
            {t("common.close")}
          </button>
          {!state?.connected && (
            <button type="button" className="button primary" data-autofocus onClick={() => void run(api.openExtensionFolder())}>
              {t("browsers.openFolder")}
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
