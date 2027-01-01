// The list's columns after the name: which ones, their order and widths.

import type { SortKey } from "./list.ts";

export type Column = Exclude<SortKey, "fileName" | "priority">;

export const COLUMNS: readonly Column[] = ["size", "status", "speed", "eta", "addedAt"];

const WIDTHS: Record<Column | "fileName", number> = {
  fileName: 200,
  size: 90,
  status: 180,
  speed: 95,
  eta: 110,
  addedAt: 165,
};
export const NARROWEST = 60;
const WIDEST = 800;

/** The columns to show, from the setting (which older versions wrote with other names). */
export function columnsOf(setting: readonly string[]): Column[] {
  const named = setting.map((c) => (c === "added" ? "addedAt" : c));
  return [...new Set(named)].filter((c): c is Column => (COLUMNS as readonly string[]).includes(c));
}

export function widthOf(column: Column | "fileName", widths: Record<string, number>): number {
  return Math.min(WIDEST, Math.max(NARROWEST, widths[column] ?? WIDTHS[column]));
}

/** The CSS grid for a row, and the width below which the list scrolls sideways. */
export function gridOf(columns: readonly Column[], widths: Record<string, number>): { template: string; min: number } {
  const name = widthOf("fileName", widths);
  const rest = columns.map((c) => widthOf(c, widths));
  return {
    template: [`minmax(${name}px, 1fr)`, ...rest.map((w) => `${w}px`)].join(" "),
    min: name + rest.reduce((sum, w) => sum + w, 0),
  };
}
