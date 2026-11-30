import { useSyncExternalStore } from "react";
import { translate, translateDiagnostic } from "./catalog";
import { DEFAULT_UI_LANGUAGE, normalizeUiLanguage } from "./languages";

const LANGUAGE_KEY = "waftmail.ui-language";

function readCachedLanguage() {
  try {
    return normalizeUiLanguage(window.localStorage.getItem(LANGUAGE_KEY));
  } catch {
    return DEFAULT_UI_LANGUAGE;
  }
}

let uiLanguage = readCachedLanguage();
const listeners = new Set<() => void>();

if (typeof document !== "undefined") document.documentElement.lang = uiLanguage;

export function getUiLanguage() {
  return uiLanguage;
}

export function applyUiLanguage(value: unknown) {
  const language = normalizeUiLanguage(value);
  const changed = language !== uiLanguage;
  uiLanguage = language;
  if (typeof document !== "undefined") document.documentElement.lang = language;
  try {
    window.localStorage.setItem(LANGUAGE_KEY, language);
  } catch {
    // The database is authoritative when WebView storage is unavailable.
  }
  if (changed) listeners.forEach((listener) => listener());
  return language;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useUiLanguage() {
  return useSyncExternalStore(subscribe, getUiLanguage, () => DEFAULT_UI_LANGUAGE);
}

export function uiText(source: string, ...values: unknown[]) {
  return translate(uiLanguage, source, values);
}

export function uiDiagnostic(value: unknown) {
  return translateDiagnostic(uiLanguage, value instanceof Error ? value.message : String(value));
}
