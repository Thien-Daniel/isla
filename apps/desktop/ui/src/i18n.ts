import { createMemo, createSignal } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type AppLang = "vi" | "en";
export type AppLangPref = "auto" | AppLang;

const LANG_STORAGE_KEY = "isla.app.lang.v1";

function detectSystemLang(): AppLang {
  if (typeof navigator !== "undefined") {
    const raw = (navigator.languages?.[0] || navigator.language || "en").toLowerCase();
    if (raw.startsWith("vi")) return "vi";
  }
  return "en";
}

function normalizeWacosLang(raw: string | null | undefined): AppLang | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (!v || v === "auto") return null;
  return v.startsWith("vi") ? "vi" : "en";
}

function readInitialLangPref(): AppLangPref {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === "en" || saved === "vi" || saved === "auto") return saved;
  } catch {}
  return "auto";
}

const [appLangPref, setAppLangPrefSignal] = createSignal<AppLangPref>(readInitialLangPref());
const [wacosLang, setWacosLangSignal] = createSignal<AppLang | null>(null);

const appLang = createMemo<AppLang>(() => {
  const pref = appLangPref();
  if (pref !== "auto") return pref;
  return wacosLang() ?? detectSystemLang();
});

export function syncWacosLang(raw: string | null | undefined) {
  setWacosLangSignal(normalizeWacosLang(raw));
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e: StorageEvent) => {
    if (
      e.key === LANG_STORAGE_KEY &&
      (e.newValue === "vi" || e.newValue === "en" || e.newValue === "auto")
    ) {
      setAppLangPrefSignal(e.newValue);
    }
  });

  if ("__TAURI_INTERNALS__" in window) {
    invoke<{ wacos_lang?: string | null }>("get_wacos_mode")
      .then((res) => syncWacosLang(res?.wacos_lang))
      .catch(() => {});
    void listen<string | null>("isla://wacos-lang", (ev) => syncWacosLang(ev.payload)).catch(
      () => {}
    );
  }
}

export function useAppLang() {
  return appLang;
}

export function useAppLangPref() {
  return appLangPref;
}

export function useWacosLang() {
  return wacosLang;
}

export function setAppLang(next: AppLangPref) {
  setAppLangPrefSignal(next);
  try {
    localStorage.setItem(LANG_STORAGE_KEY, next);
  } catch {}
}

/** Reactive helper: returns Vietnamese text when `vi`, English when `en`. */
export function tr(vi: string, en: string): string {
  return appLang() === "en" ? en : vi;
}
