import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { DEFAULT_UI_LANGUAGE, normalizeUiLanguage, UI_LANGUAGES } from "../src/i18n/languages.ts";

const sourceRoot = new URL("../src/", import.meta.url);
const readCatalog = (language) =>
  JSON.parse(readFileSync(new URL("i18n/messages/" + language + ".json", sourceRoot), "utf8"));
const placeholders = (value) => (value.match(/\{\d+\}/g) ?? []).sort();
const english = readCatalog("en");
const keys = Object.keys(english).sort();

test("interface language choices use the requested native names and a valid local default", () => {
  assert.deepEqual(UI_LANGUAGES.map(({ value, label }) => [value, label]), [
    ["zh-CN", "简体中文"],
    ["zh-Hant", "繁體中文"],
    ["en", "English"],
    ["ja", "日本語"],
    ["fr", "Français"],
    ["es", "Español"],
  ]);
  for (const { value } of UI_LANGUAGES) assert.equal(normalizeUiLanguage(value), value);
  assert.equal(normalizeUiLanguage(undefined), DEFAULT_UI_LANGUAGE);
  assert.equal(normalizeUiLanguage("unsupported-language"), DEFAULT_UI_LANGUAGE);
});

test("Windows setup offers the same six languages as the application", () => {
  const nsisLanguage = {
    "zh-CN": "SimpChinese",
    "zh-Hant": "TradChinese",
    en: "English",
    ja: "Japanese",
    fr: "French",
    es: "Spanish",
  };
  const config = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  const nsis = config.bundle.windows.nsis;
  assert.equal(nsis.displayLanguageSelector, true);
  assert.deepEqual([...nsis.languages].sort(), UI_LANGUAGES.map(({ value }) => nsisLanguage[value]).sort());
});

for (const { value } of UI_LANGUAGES.filter(({ value }) => value !== DEFAULT_UI_LANGUAGE)) {
  test(value + " translates every catalog message and preserves its placeholders", () => {
    const catalog = readCatalog(value);
    assert.deepEqual(Object.keys(catalog).sort(), keys);
    for (const [source, translated] of Object.entries(catalog)) {
      assert.ok(typeof translated === "string" && translated.trim(), source);
      assert.deepEqual(placeholders(translated), placeholders(source), source);
    }
  });
}

test("literal interface strings have a catalog entry", () => {
  const missing = [];
  for (const entry of readdirSync(sourceRoot, { recursive: true })) {
    const file = entry.replaceAll("\\", "/");
    if (!/\.(ts|tsx)$/.test(file) || file.startsWith("i18n/")) continue;
    const contents = readFileSync(new URL(file, sourceRoot), "utf8");
    const parsed = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      if (ts.isCallExpression(node) && node.expression.getText(parsed) === "uiText") {
        const [message] = node.arguments;
        if (message && ts.isStringLiteralLike(message) && !Object.hasOwn(english, message.text)) {
          missing.push(file + " — " + message.text);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(parsed);
  }
  assert.deepEqual(missing, []);
});
