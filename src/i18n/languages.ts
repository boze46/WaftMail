export const UI_LANGUAGES = [
  { value: "zh-CN", label: "简体中文" },
  { value: "zh-Hant", label: "繁體中文" },
  { value: "en", label: "English" },
  { value: "ja", label: "日本語" },
  { value: "fr", label: "Français" },
  { value: "es", label: "Español" },
] as const;

export type UiLanguage = (typeof UI_LANGUAGES)[number]["value"];

export const DEFAULT_UI_LANGUAGE: UiLanguage = "zh-CN";

export function normalizeUiLanguage(value: unknown): UiLanguage {
  return UI_LANGUAGES.find((language) => language.value === value)?.value ??
    DEFAULT_UI_LANGUAGE;
}
