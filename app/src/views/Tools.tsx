import { useEffect, useState, type FormEvent } from "react";
import { t } from "../i18n/index.ts";
import { api } from "../lib/api.ts";
import { formatBytes } from "../lib/format.ts";
import { run } from "../lib/store.ts";
import type { LinkCheck } from "../lib/types.ts";
import { Dialog } from "./common.tsx";

/** Several downloads at once: one address per line, patterns expanded. */
export function BatchDialog({ initial = "", onClose }: { initial?: string; onClose: () => void }) {
  const [text, setText] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(api.batchFromText(text)).then((ok) => ok && onClose());
  };
  return (
    <Dialog onClose={onClose} label={t("batch.addTitle")}>
      <form className="form" onSubmit={submit}>
        <h1>{t("batch.addTitle")}</h1>
        <span className="note">{t("batch.hint")}</span>
        <span className="note">{t("batch.videoHint")}</span>
        <textarea autoFocus required rows={10} value={text} onChange={(e) => setText(e.target.value)}
          placeholder={"https://example.com/file[001-100].zip"} />
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button className="button primary">{t("add.ok")}</button>
        </div>
      </form>
    </Dialog>
  );
}

/** The link checker: asks the servers of the chosen downloads. */
export function LinkCheckDialog({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const [results, setResults] = useState<LinkCheck[] | null>(null);
  useEffect(() => {
    void run(api.checkLinks(ids).then(setResults));
  }, []);
  return (
    <Dialog onClose={onClose} wide label={t("check.title")}>
      <div className="form">
        <h1>{t("check.title")}</h1>
        {!results ? (
          <p className="note" role="status">{t("check.checking", { count: ids.length })}</p>
        ) : (
          <div className="form scroll">
            <table className="grid-table">
              <thead>
                <tr>
                  <th>{t("col.fileName")}</th>
                  <th>{t("check.result")}</th>
                  <th>{t("col.size")}</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.id}>
                    <td className="break">{r.fileName}</td>
                    <td className={r.state === "ok" || r.state === "notChecked" ? "" : "error"} title={r.message}>
                      {t(`check.${r.state}` as const)}
                      {r.message && <div className="note">{r.message}</div>}
                    </td>
                    <td className="number">{r.size === null ? "" : formatBytes(r.size)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="actions">
          <button type="button" className="button primary" onClick={onClose}>
            {t("common.close")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
