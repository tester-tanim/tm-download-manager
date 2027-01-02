import {
  Archive,
  AppWindow,
  FileText,
  File as FileIcon,
  Image,
  Music,
  Film,
  Folder,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../i18n/index.ts";
import { api } from "../lib/api.ts";
import { useStore } from "../lib/store.ts";

const ICONS: Record<string, typeof FileIcon> = {
  video: Film,
  music: Music,
  audio: Music,
  image: Image,
  images: Image,
  compressed: Archive,
  archive: Archive,
  documents: FileText,
  document: FileText,
  programs: AppWindow,
  program: AppWindow,
  folder: Folder,
};

export function CategoryIcon({ name, size = 16 }: { name: string; size?: number }) {
  // Categories are stored with names like "cat-video".
  const Icon = ICONS[name.replace(/^cat-/, "")] ?? FileIcon;
  return <Icon size={size} aria-hidden />;
}

/** A modal dialog; Escape closes it. */
export function Dialog({
  onClose,
  wide,
  label,
  children,
}: {
  onClose: () => void;
  wide?: boolean;
  label: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // A modal dialog covers the rest of the window, so it has to show errors itself.
  const error = useStore((s) => s.error);
  useEffect(() => {
    const dialog = ref.current;
    useStore.setState({ error: null });
    if (dialog && !dialog.open) {
      dialog.showModal();
      // React's autoFocus runs before the dialog is shown, when nothing in it can take focus,
      // and showModal then picks the first control. A dialog that wants another one marks it.
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    return () => {
      dialog?.close();
      useStore.setState({ error: null });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? "wide" : undefined}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {children}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
    </dialog>
  );
}

/** Warns that the download `id` has this address already, and offers to go to it instead. */
export function Already({ id, onShown }: { id: string; onShown: () => void }) {
  const done = useStore((s) => s.items.get(id)?.status === "completed");
  // The file may have been moved or deleted since.
  const [error, setError] = useState("");
  const go = (show: Promise<void>) => void show.then(onShown, (e: unknown) => setError(String(e)));
  return (
    <div className="inline warning" role="status">
      <span>{t(done ? "capture.downloaded" : "capture.already")}</span>
      {done && (
        <button type="button" className="button" onClick={() => go(api.openItem(id))}>
          {t("done.open")}
        </button>
      )}
      <button type="button" className="button" onClick={() => go(api.openDetails(id))}>
        {t("capture.showExisting")}
      </button>
      {error && <span className="error">{error}</span>}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
