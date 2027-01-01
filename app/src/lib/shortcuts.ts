// The keyboard shortcuts of the main window: what they do, their usual keys, and the user's own.

import type { Key } from "../i18n/index.ts";

export const SHORTCUTS = [
  { id: "addUrl", keys: "Ctrl+N", label: "toolbar.addUrl" },
  { id: "paste", keys: "Ctrl+V", label: "keys.paste" },
  { id: "search", keys: "Ctrl+F", label: "keys.search" },
  { id: "toggle", keys: "Space", label: "keys.toggle" },
  { id: "open", keys: "Enter", label: "keys.open" },
  { id: "delete", keys: "Delete", label: "toolbar.delete" },
  { id: "selectAll", keys: "Ctrl+A", label: "keys.selectAll" },
  { id: "clear", keys: "Escape", label: "keys.clear" },
  { id: "resumeAll", keys: "Ctrl+Shift+R", label: "toolbar.resumeAll" },
  { id: "pauseAll", keys: "Ctrl+Shift+P", label: "toolbar.pauseAll" },
  { id: "mini", keys: "Ctrl+M", label: "panel.mini" },
  { id: "drop", keys: "Ctrl+D", label: "panel.drop" },
  { id: "lock", keys: "Ctrl+L", label: "lock.now" },
  { id: "settings", keys: "Ctrl+,", label: "toolbar.settings" },
  { id: "help", keys: "F1", label: "help.title" },
] as const satisfies readonly { id: string; keys: string; label: Key }[];

export type Action = (typeof SHORTCUTS)[number]["id"];

/** These work while typing too. */
export const WHILE_TYPING: ReadonlySet<string> = new Set<Action>(["addUrl", "search", "settings", "help", "lock"]);

type Press = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

/** A key press as text, like "Ctrl+Shift+P"; `null` while only Ctrl, Alt or Shift is down. */
export function pressed(e: Press): string | null {
  if (["Control", "Alt", "Shift", "Meta", "AltGraph", "Dead", "Process"].includes(e.key)) return null;
  let key = e.key;
  // Another alphabet's layout types its own letters: the key's place says which one it is.
  if (key.length === 1 && key.charCodeAt(0) > 126) key = /^(?:Key|Digit)(.)$/.exec(e.code)?.[1] ?? key;
  if (key === " ") key = "Space";
  if (key.length === 1) key = key.toUpperCase();
  const held = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Win"].filter(Boolean);
  return [...held, key].join("+");
}

/** The keys of every action, with the user's own over the usual ones. */
export function keysOf(own: Record<string, string>): Map<Action, string> {
  return new Map(SHORTCUTS.map((s) => [s.id, own[s.id] || s.keys]));
}

export function actionFor(keys: string | null, own: Record<string, string>): Action | null {
  if (!keys) return null;
  for (const [action, wanted] of keysOf(own)) if (wanted === keys) return action;
  return null;
}

/** Whether `keys` can be a shortcut: a plain letter would fire while looking through the list. */
export const usable = (keys: string) =>
  /^(?:Ctrl|Alt|Win)\+/.test(keys) || /^(?:Shift\+)?(?:F\d+|Space|Enter|Delete|Escape|Insert|Home|End|Backspace)$/.test(keys);
