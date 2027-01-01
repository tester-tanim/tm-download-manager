// Colours, row height and effects from Settings, put on the page.

import type { Settings } from "./types.ts";

/** Ready-made accents: for the light and the dark theme. */
export const ACCENTS: Record<string, [string, string]> = {
  teal: ["#0f766e", "#2dd4bf"],
  blue: ["#1d4ed8", "#7cb0ff"],
  violet: ["#6d28d9", "#b79bff"],
  rose: ["#be123c", "#fb8ba0"],
  orange: ["#b4470b", "#fba15a"],
  green: ["#15703a", "#5fdc8b"],
};

/** What text and icons in the accent colour stand on. */
const PANELS = { light: "#ffffff", dark: "#131f24" };

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** The WCAG contrast of two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** `hex`, made darker or lighter until it can be read on the theme's panels. */
export function readable(hex: string, dark: boolean): string {
  const panel = dark ? PANELS.dark : PANELS.light;
  const target = dark ? 255 : 0;
  let color = hex;
  for (let step = 0; step < 20 && contrast(color, panel) < 4.5; step += 1) {
    color = `#${channels(color)
      .map((v) => Math.round(v + (target - v) * 0.12).toString(16).padStart(2, "0"))
      .join("")}`;
  }
  return color;
}

export const isColor = (text: string) => /^#[0-9a-f]{6}$/i.test(text);

export function accentOf(appearance: Settings["appearance"], dark: boolean): string {
  if (appearance.accent === "custom" && isColor(appearance.customAccent)) {
    return readable(appearance.customAccent, dark);
  }
  return (ACCENTS[appearance.accent] ?? ACCENTS.teal!)[dark ? 1 : 0];
}

const minutes = (time: string, otherwise: number) => {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : otherwise;
};

/** Whether the scheduled theme is dark at `now`. The shell decides the same for the title bars. */
export function darkAt(lightFrom: string, darkFrom: string, now: Date): boolean {
  const at = now.getHours() * 60 + now.getMinutes();
  const light = minutes(lightFrom, 7 * 60);
  const dark = minutes(darkFrom, 19 * 60);
  return light <= dark ? at < light || at >= dark : at >= dark && at < light;
}

export function paint(settings: Settings | null, systemDark: boolean): void {
  const root = document.documentElement;
  const a = settings?.appearance;
  const dark =
    a?.theme === "dark" ||
    (a?.theme === "scheduled" ? darkAt(a.lightFrom, a.darkFrom, new Date()) : a?.theme !== "light" && systemDark);
  root.dataset.theme = dark ? "dark" : "light";
  if (!a) return;
  const accent = accentOf(a, dark);
  root.style.setProperty("--accent", accent);
  root.style.setProperty(
    "--accent-text",
    contrast(accent, "#ffffff") >= contrast(accent, "#04161a") ? "#ffffff" : "#04161a",
  );
  root.dataset.density = a.density;
  root.dataset.glass = String(!a.reduceTransparency);
  root.dataset.motion = a.motion;
}
