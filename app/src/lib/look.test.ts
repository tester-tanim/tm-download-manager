import { describe, expect, it } from "vitest";
import changelog from "../../../CHANGELOG.md?raw";
import { sectionOf } from "./changelog.ts";
import { columnsOf, gridOf } from "./columns.ts";
import { actionFor, pressed, SHORTCUTS, usable } from "./shortcuts.ts";
import { ACCENTS, contrast, darkAt, readable } from "./theme.ts";

const press = (key: string, code = "", held: Partial<KeyboardEvent> = {}) =>
  pressed({ key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...held });

describe("shortcuts", () => {
  it("reads key presses, on keyboards of other alphabets too", () => {
    expect(press("n", "KeyN", { ctrlKey: true })).toBe("Ctrl+N");
    expect(press("т", "KeyN", { ctrlKey: true })).toBe("Ctrl+N");
    expect(press("ন", "KeyN", { ctrlKey: true })).toBe("Ctrl+N");
    // AZERTY: the letter counts, not where it is.
    expect(press("a", "KeyQ", { ctrlKey: true })).toBe("Ctrl+A");
    expect(press(" ")).toBe("Space");
    expect(press("Control", "ControlLeft", { ctrlKey: true })).toBeNull();
  });
  it("prefers the user's keys, and every usual one is unique and allowed", () => {
    expect(actionFor("Ctrl+N", {})).toBe("addUrl");
    expect(actionFor("Ctrl+N", { addUrl: "Ctrl+T" })).toBeNull();
    expect(actionFor("Ctrl+T", { addUrl: "Ctrl+T", mini: "" })).toBe("addUrl");
    expect(new Set(SHORTCUTS.map((s) => s.keys)).size).toBe(SHORTCUTS.length);
    for (const s of SHORTCUTS) expect(usable(s.keys), s.keys).toBe(true);
    expect(usable("A")).toBe(false);
  });
});

describe("colours", () => {
  it("keeps accents readable on both themes", () => {
    for (const [light, dark] of Object.values(ACCENTS)) {
      expect(contrast(light, "#ffffff")).toBeGreaterThanOrEqual(4.5);
      expect(contrast(dark, "#131f24")).toBeGreaterThanOrEqual(4.5);
    }
    for (const own of ["#ffff00", "#000000", "#808080", "#ff0000", "#ffffff"]) {
      expect(contrast(readable(own, false), "#ffffff"), own).toBeGreaterThanOrEqual(4.5);
      expect(contrast(readable(own, true), "#131f24"), own).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("follows the clock", () => {
    const at = (h: number) => new Date(2026, 0, 5, h);
    expect([6, 7, 18, 19].map((h) => darkAt("07:00", "19:00", at(h)))).toEqual([true, false, false, true]);
    expect([3, 8, 20].map((h) => darkAt("20:00", "08:00", at(h)))).toEqual([false, true, false]);
  });
});

describe("columns", () => {
  it("reads older settings and sizes the grid", () => {
    expect(columnsOf(["name", "size", "status", "progress", "speed", "eta", "added"])).toEqual([
      "size", "status", "speed", "eta", "addedAt",
    ]);
    expect(columnsOf([])).toEqual([]);
    expect(gridOf(["size"], { size: 5, fileName: 300 })).toEqual({ template: "minmax(300px, 1fr) 60px", min: 360 });
  });
});

it("shows a version's notes only", () => {
  const lines = sectionOf(changelog, "0.2.0");
  expect(lines[0]).toEqual({ heading: true, text: "What's new" });
  expect(lines.length).toBeGreaterThan(3);
  expect(sectionOf("## 1.0\n\n- a\n  b\n\n## 0.9\n- c\n", "1.0")).toEqual([{ heading: false, text: "• a b" }]);
  expect(sectionOf(changelog, "9.9.9")).toEqual([]);
});
