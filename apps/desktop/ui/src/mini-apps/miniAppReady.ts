import { invoke } from "@tauri-apps/api/core";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

let revealRequested = false;

/**
 * Signals the native shell to uncloak and focus the current mini-app window once its
 * initial UI frame is ready. Races two rAF callbacks against a 120ms timeout fallback
 * because Chromium/WebView2 may pause rAF while a window is hidden or cloaked.
 */
export function scheduleMiniAppReveal(): void {
  if (!IS_TAURI || revealRequested) return;
  revealRequested = true;

  let done = false;
  let raf1 = 0;
  let raf2 = 0;
  let timer = 0;

  const fire = () => {
    if (done) return;
    done = true;
    window.cancelAnimationFrame(raf1);
    window.cancelAnimationFrame(raf2);
    window.clearTimeout(timer);
    void invoke("reveal_mini_app").catch(() => {});
  };

  timer = window.setTimeout(fire, 120);
  raf1 = window.requestAnimationFrame(() => {
    raf2 = window.requestAnimationFrame(fire);
  });
}
