import { CircleArrowUp } from "lucide-react";
import { t } from "../i18n/index.ts";
import { api } from "../lib/api.ts";
import { formatBytes } from "../lib/format.ts";
import { run, useStore } from "../lib/store.ts";
import { Dialog } from "./common.tsx";

/** Where updating stands and what comes next: in Settings › General and in the update dialog. */
export function UpdatePanel() {
  const status = useStore((s) => s.update);
  const check = (
    <button type="button" className="button" onClick={() => void run(api.checkForUpdates())}>
      {t(status.state === "failed" ? "update.retry" : "update.check")}
    </button>
  );
  const releases = (
    <button type="button" className="button quiet" onClick={() => void run(api.openReleases())}>
      {t("update.releases")}
    </button>
  );

  switch (status.state) {
    case "idle":
      return <div className="update">{check}</div>;
    case "checking":
      return (
        <div className="update">
          <span className="note">{t("update.checking")}</span>
        </div>
      );
    case "upToDate":
      return (
        <div className="update">
          <span>{t("update.upToDate")}</span>
          {check}
        </div>
      );
    case "available":
      return (
        <div className="update">
          <strong>{t("update.available", { version: status.version })}</strong>
          <Notes text={status.notes} />
          {status.canInstall ? (
            <button type="button" className="button primary" onClick={() => void run(api.downloadUpdate())}>
              {t("update.download")}
            </button>
          ) : (
            <>
              <span className="note">{t("update.portable")}</span>
              {releases}
            </>
          )}
        </div>
      );
    case "downloading": {
      const share = status.total ? Math.min(1, status.received / status.total) : 0;
      return (
        <div className="update">
          <span>{t("update.downloading", { version: status.version })}</span>
          <div
            className="bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(share * 100)}
          >
            <i style={{ width: `${share * 100}%` }} />
          </div>
          <span className="note">
            {status.total
              ? t("update.progress", { done: formatBytes(status.received), total: formatBytes(status.total) })
              : formatBytes(status.received)}
          </span>
        </div>
      );
    }
    case "ready":
      return (
        <div className="update">
          <strong>{t("update.ready", { version: status.version })}</strong>
          <Notes text={status.notes} />
          <span className="note">{t("update.restartNote")}</span>
          <button type="button" className="button primary" onClick={() => void run(api.installUpdate())}>
            {t("update.install")}
          </button>
        </div>
      );
    case "installing":
      return (
        <div className="update">
          <span>{t("update.installing", { version: status.version })}</span>
        </div>
      );
    case "failed":
      return (
        <div className="update">
          <span className="error" role="alert">
            {status.message}
          </span>
          {check}
          {releases}
        </div>
      );
  }
}

/** Always in the toolbar: looks for an update, or names the one that was found. */
export function UpdateButton({ onOpen }: { onOpen: () => void }) {
  const status = useStore((s) => s.update);
  const found = "version" in status;
  const label = found ? t("update.badge", { version: status.version }) : t("update.check");
  return (
    <button
      className={found ? "button primary" : "button"}
      title={label}
      aria-label={label}
      onClick={() => {
        onOpen();
        if (!found && status.state !== "checking") void run(api.checkForUpdates());
      }}
    >
      <CircleArrowUp size={15} />
      {found && <span>{label}</span>}
    </button>
  );
}

/** The release notes, as plain text: headings without their Markdown marks. */
function Notes({ text }: { text: string }) {
  const plain = text.replace(/^#{1,6} +/gm, "").trim();
  return plain ? <pre className="notes">{plain}</pre> : null;
}

export function UpdateDialog({ onClose }: { onClose: () => void }) {
  const version = useStore((s) => s.version);
  return (
    <Dialog onClose={onClose} label={t("update.title")}>
      <div className="form">
        <h1>{t("update.title")}</h1>
        <span className="note">{t("update.version", { version })}</span>
        <UpdatePanel />
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>
            {t("common.close")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
