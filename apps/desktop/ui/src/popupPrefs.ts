import { createSignal } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface PopupPrefs {
  clipboard: boolean;
  caps_lock: boolean;
  language: boolean;
  arrow_keys: boolean;
  window_snap: boolean;
  volume: boolean;
  mute: boolean;
  brightness: boolean;
  battery_charging: boolean;
  low_battery: boolean;
  wifi: boolean;
  airplane_mode: boolean;
  privacy: boolean;
  bluetooth: boolean;
  meeting: boolean;
  media: boolean;
  fullscreen_mode: boolean;
  welcome: boolean;
}

export type PopupPrefKey = keyof PopupPrefs;

export const POPUP_PREF_KEYS: readonly PopupPrefKey[] = [
  "clipboard",
  "caps_lock",
  "language",
  "arrow_keys",
  "window_snap",
  "volume",
  "mute",
  "brightness",
  "battery_charging",
  "low_battery",
  "wifi",
  "airplane_mode",
  "privacy",
  "bluetooth",
  "meeting",
  "media",
  "fullscreen_mode",
  "welcome",
];

export const DEFAULT_POPUP_PREFS: PopupPrefs = {
  clipboard: true,
  caps_lock: true,
  language: true,
  arrow_keys: true,
  window_snap: true,
  volume: true,
  mute: true,
  brightness: true,
  battery_charging: true,
  low_battery: true,
  wifi: true,
  airplane_mode: true,
  privacy: true,
  bluetooth: true,
  meeting: true,
  media: true,
  fullscreen_mode: true,
  welcome: true,
};

const POPUP_PREFS_STORAGE_KEY = "isla.popup_prefs.v1";

export function normalizePopupPrefs(raw: unknown): PopupPrefs {
  const next: PopupPrefs = { ...DEFAULT_POPUP_PREFS };
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    for (const key of POPUP_PREF_KEYS) {
      if (typeof obj[key] === "boolean") {
        next[key] = obj[key];
      }
    }
  }
  return next;
}

function readInitialPopupPrefs(): PopupPrefs {
  try {
    const saved = localStorage.getItem(POPUP_PREFS_STORAGE_KEY);
    if (saved) {
      return normalizePopupPrefs(JSON.parse(saved));
    }
  } catch {}
  return { ...DEFAULT_POPUP_PREFS };
}

function persistPopupPrefsLocal(prefs: PopupPrefs) {
  try {
    localStorage.setItem(POPUP_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {}
}

const [popupPrefsSignal, setPopupPrefsSignal] = createSignal<PopupPrefs>(readInitialPopupPrefs());
let localDirty = false;

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key === POPUP_PREFS_STORAGE_KEY && e.newValue) {
      try {
        setPopupPrefsSignal(normalizePopupPrefs(JSON.parse(e.newValue)));
      } catch {}
    }
  });

  if ("__TAURI_INTERNALS__" in window) {
    invoke<PopupPrefs>("get_popup_prefs")
      .then((res) => {
        if (!localDirty && res) {
          const normalized = normalizePopupPrefs(res);
          setPopupPrefsSignal(normalized);
          persistPopupPrefsLocal(normalized);
        }
      })
      .catch(() => {});

    void listen<PopupPrefs>("isla://popup-prefs", (ev) => {
      const normalized = normalizePopupPrefs(ev.payload);
      setPopupPrefsSignal(normalized);
      persistPopupPrefsLocal(normalized);
    }).catch(() => {});
  }
}

export function usePopupPrefs() {
  return popupPrefsSignal;
}

export function setPopupPref(key: PopupPrefKey, enabled: boolean) {
  localDirty = true;
  const next: PopupPrefs = { ...popupPrefsSignal(), [key]: enabled };
  setPopupPrefsSignal(next);
  persistPopupPrefsLocal(next);
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    void invoke<PopupPrefs>("set_popup_prefs", { prefs: next }).catch(() => {});
  }
}

export function setAllPopupPrefs(enabled: boolean) {
  localDirty = true;
  const next: PopupPrefs = { ...DEFAULT_POPUP_PREFS };
  for (const key of POPUP_PREF_KEYS) {
    next[key] = enabled;
  }
  setPopupPrefsSignal(next);
  persistPopupPrefsLocal(next);
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    void invoke<PopupPrefs>("set_popup_prefs", { prefs: next }).catch(() => {});
  }
}

export function countEnabledPopups(prefs: PopupPrefs): { enabled: number; total: number } {
  let enabled = 0;
  for (const key of POPUP_PREF_KEYS) {
    if (prefs[key]) enabled += 1;
  }
  return { enabled, total: POPUP_PREF_KEYS.length };
}
