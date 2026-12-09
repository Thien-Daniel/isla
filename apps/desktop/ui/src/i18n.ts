import { createSignal } from "solid-js";

export type AppLang = "vi" | "en";

const LANG_STORAGE_KEY = "isla.app.lang.v1";

function readInitialLang(): AppLang {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === "en" || saved === "vi") return saved;
  } catch {}
  return "vi";
}

const [appLang, setAppLangSignal] = createSignal<AppLang>(readInitialLang());

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key === LANG_STORAGE_KEY && (e.newValue === "vi" || e.newValue === "en")) {
      setAppLangSignal(e.newValue);
    }
  });
}

export function useAppLang() {
  return appLang;
}

export function setAppLang(next: AppLang) {
  setAppLangSignal(next);
  try {
    localStorage.setItem(LANG_STORAGE_KEY, next);
  } catch {}
}

/** Reactive helper: returns Vietnamese text when `vi`, English when `en`. */
export function tr(vi: string, en: string): string {
  return appLang() === "en" ? en : vi;
}
