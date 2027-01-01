import { describe, expect, it } from "vitest";
import { en, type Key } from "./en.ts";
import { available, LANGUAGES, pick } from "./index.ts";

const files = import.meta.glob<{ texts: Record<string, string> }>("./lang/*.ts", { eager: true });
const marks = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();

describe("languages", () => {
  for (const [file, { texts }] of Object.entries(files)) {
    it(`${file} has every text, with the same placeholders`, () => {
      const keys = Object.keys(en) as Key[];
      expect(keys.filter((k) => !(k in texts))).toEqual([]);
      expect(Object.keys(texts).filter((k) => !(k in en))).toEqual([]);
      expect(keys.filter((k) => marks(en[k]) !== marks(texts[k]!))).toEqual([]);
      expect(keys.filter((k) => en[k] && !texts[k]!.trim())).toEqual([]);
    });
  }
  it("are all in the list", () => {
    expect(available.length).toBe(Object.keys(files).length + 1);
  });
});

it("picks the language Windows uses", () => {
  const all = LANGUAGES;
  expect(pick("", ["bn-BD", "en-US"], all)).toBe("bn");
  expect(pick("", ["zh-HK"], all)).toBe("zh-TW");
  expect(pick("", ["zh-CN"], all)).toBe("zh");
  expect(pick("", ["pt-PT"], all)).toBe("pt");
  expect(pick("", ["sw", "de-AT"], all)).toBe("de");
  expect(pick("", ["sw"], all)).toBe("en");
  expect(pick("fa", ["en"], all)).toBe("fa");
  expect(pick("nope", ["en"], all)).toBe("en");
});
