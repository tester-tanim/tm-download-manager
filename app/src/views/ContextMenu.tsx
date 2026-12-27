import { useEffect, useLayoutEffect, useRef, useState } from "react";

export type MenuEntry =
  | { label: string; action: () => void; checked?: boolean }
  | { heading: string }
  | "separator";

export function ContextMenu({
  x,
  y,
  entries,
  onClose,
}: {
  x: number;
  y: number;
  entries: MenuEntry[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ x, y });

  // Kept inside the window.
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setAt({
      x: Math.max(4, Math.min(x, window.innerWidth - box.width - 4)),
      y: Math.max(4, Math.min(y, window.innerHeight - box.height - 4)),
    });
    ref.current?.querySelector("button")?.focus();
  }, [x, y]);

  useEffect(() => {
    const away = (e: Event) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => {
      const buttons = [...(ref.current?.querySelectorAll("button") ?? [])];
      const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowDown") buttons[(i + 1) % buttons.length]?.focus();
      else if (e.key === "ArrowUp") buttons[(i - 1 + buttons.length) % buttons.length]?.focus();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  return (
    <div ref={ref} className="menu" role="menu" style={{ left: at.x, top: at.y }}>
      {entries.map((entry, i) =>
        entry === "separator" ? (
          <hr key={i} />
        ) : "heading" in entry ? (
          <div key={i} className="label">
            {entry.heading}
          </div>
        ) : (
          <button
            key={i}
            role={entry.checked === undefined ? "menuitem" : "menuitemradio"}
            aria-checked={entry.checked}
            onClick={() => {
              onClose();
              entry.action();
            }}
          >
            {entry.checked ? "✓ " : ""}
            {entry.label}
          </button>
        ),
      )}
    </div>
  );
}
