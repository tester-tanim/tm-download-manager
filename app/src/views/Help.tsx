import { useState } from "react";
import changelog from "../../../CHANGELOG.md?raw";
import { t } from "../i18n/index.ts";
import { sectionOf } from "../lib/changelog.ts";
import { keysOf, SHORTCUTS } from "../lib/shortcuts.ts";
import { useStore } from "../lib/store.ts";
import { Dialog } from "./common.tsx";

const TOPICS = ["start", "browser", "video", "resume", "schedule", "archives", "tray", "expired"] as const;

export type HelpTab = "help" | "keys" | "new";

export function HelpDialog({ initial, onClose }: { initial: HelpTab; onClose: () => void }) {
  const [tab, setTab] = useState(initial);
  const version = useStore((s) => s.version);
  const own = useStore((s) => s.settings?.shortcuts) ?? {};
  const keys = keysOf(own);
  return (
    <Dialog onClose={onClose} wide label={t("help.title")}>
      <div className="form">
        <h1>{t("help.title")}</h1>
        <div className="tabs" role="tablist">
          {(["help", "keys", "new"] as const).map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
              {t(`help.tab.${k}` as const)}
            </button>
          ))}
        </div>
        <div className="form scroll" role="tabpanel" tabIndex={0}>
          {tab === "help" &&
            TOPICS.map((topic) => (
              <details key={topic} className="more">
                <summary>{t(`help.${topic}.q` as const)}</summary>
                <p>{t(`help.${topic}.a` as const)}</p>
              </details>
            ))}
          {tab === "keys" && (
            <table className="grid-table">
              <tbody>
                {SHORTCUTS.map((s) => (
                  <tr key={s.id}>
                    <td>{t(s.label)}</td>
                    <td className="number"><kbd>{keys.get(s.id)}</kbd></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {tab === "new" && (
            <>
              <strong>{t("help.version", { version })}</strong>
              {/* The release notes are written in English. */}
              <div className="notes" lang="en" dir="ltr">
                {sectionOf(changelog, version).map((line, i) =>
                  line.heading ? <strong key={i}>{line.text}</strong> : <p key={i}>{line.text}</p>,
                )}
              </div>
            </>
          )}
        </div>
        <div className="actions">
          <span className="note start">{t("help.madeBy", { name: "Tanim" })}</span>
          <button type="button" className="button primary" data-autofocus onClick={onClose}>{t("common.close")}</button>
        </div>
      </div>
    </Dialog>
  );
}
