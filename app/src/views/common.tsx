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
import { useEffect, useRef, type ReactNode } from "react";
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
