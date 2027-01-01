import { en, type Key } from "./en.ts";

export type Texts = Record<Key, string>;

/** The interface's languages, each named in itself. */
export const LANGUAGES: { code: string; name: string; locale: string; rtl?: boolean }[] = [
  { code: "en", name: "English", locale: "en" },
  { code: "bn", name: "বাংলা", locale: "bn-BD" },
  { code: "ar", name: "العربية", locale: "ar", rtl: true },
  { code: "cs", name: "Čeština", locale: "cs" },
  { code: "de", name: "Deutsch", locale: "de" },
  { code: "el", name: "Ελληνικά", locale: "el" },
  { code: "es", name: "Español", locale: "es" },
  { code: "fa", name: "فارسی", locale: "fa-IR", rtl: true },
  { code: "fr", name: "Français", locale: "fr" },
  { code: "hy", name: "Հայերեն", locale: "hy" },
  { code: "id", name: "Bahasa Indonesia", locale: "id" },
  { code: "it", name: "Italiano", locale: "it" },
  { code: "ja", name: "日本語", locale: "ja" },
  { code: "pl", name: "Polski", locale: "pl" },
  { code: "pt", name: "Português (Brasil)", locale: "pt-BR" },
  { code: "ru", name: "Русский", locale: "ru" },
  { code: "tr", name: "Türkçe", locale: "tr" },
  { code: "vi", name: "Tiếng Việt", locale: "vi" },
  { code: "zh", name: "简体中文", locale: "zh-Hans" },
  { code: "zh-TW", name: "繁體中文", locale: "zh-Hant" },
];

const files = import.meta.glob<{ texts: Partial<Texts> }>("./lang/*.ts");

/** The languages that have a translation. */
export const available = LANGUAGES.filter((l) => l.code === "en" || `./lang/${l.code}.ts` in files);

let texts: Partial<Texts> = en;
let current = LANGUAGES[0]!;
let gregorian = false;

/** The language for `chosen` ("" = the system's), from what the system prefers. */
export function pick(chosen: string, preferred: readonly string[], known = available): string {
  if (known.some((l) => l.code === chosen)) return chosen;
  for (const tag of preferred) {
    const [base, ...rest] = tag.toLowerCase().split("-");
    if (base === "zh") {
      const code = rest.some((r) => ["hant", "tw", "hk", "mo"].includes(r)) ? "zh-TW" : "zh";
      if (known.some((l) => l.code === code)) return code;
    } else if (known.some((l) => l.code === base)) return base!;
  }
  return "en";
}

/** Switches the texts, dates and numbers, and the page's direction. */
export async function useLanguage(code: string, calendar: "jalali" | "gregorian" = "jalali"): Promise<void> {
  const file = files[`./lang/${code}.ts`];
  texts = file ? { ...en, ...(await file()).texts } : en;
  current = LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0]!;
  gregorian = calendar === "gregorian";
  document.documentElement.lang = current.locale;
  document.documentElement.dir = current.rtl ? "rtl" : "ltr";
}

/** For `Intl`: dates, numbers and names in the interface's language. */
export function locale(): string {
  return current.code === "fa" && gregorian ? "fa-IR-u-ca-gregory" : current.locale;
}

const numbers = new Map<string, Intl.NumberFormat>();

export function formatNumber(value: number, digits = 0): string {
  const key = `${locale()}/${digits}`;
  let format = numbers.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
    numbers.set(key, format);
  }
  return format.format(value);
}

/** Keeps "60.0 MB" in this order inside a text that runs from right to left. */
export function together(text: string): string {
  return current.rtl ? `\u2066${text}\u2069` : text;
}

/** The text of `key` with `{name}` placeholders filled in. */
export function t(key: Key, vars: Record<string, string | number> = {}): string {
  return (texts[key] ?? en[key]).replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = vars[name];
    return typeof value === "number" ? formatNumber(value) : (value ?? whole);
  });
}

const BUILT_IN: Record<string, Key> = {
  Video: "cat.video",
  Music: "cat.music",
  Documents: "cat.documents",
  Programs: "cat.programs",
  Compressed: "cat.compressed",
  Images: "cat.images",
  Other: "cat.other",
  "Main queue": "queue.main",
};

/** A category's or queue's name: the ones the app came with are translated until renamed. */
export function given(name: string): string {
  const key = BUILT_IN[name];
  return key ? t(key) : name;
}

export type { Key };
