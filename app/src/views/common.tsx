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
  const Icon = ICONS[name] ?? FileIcon;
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
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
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
