import { Match, Switch, createSignal, onCleanup, onMount } from "solid-js";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { NotchShell } from "./notch/NotchShell";
import { MiniAppPlaceholder } from "./mini-apps/MiniAppPlaceholder";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function detectInitialRoute(): string {
  if (IS_TAURI) {
    try {
      const label = getCurrentWindow().label;
      if (label.startsWith("mini-")) {
        return `#app/${label.slice(5)}`;
      }
      if (label === "notch") {
        return "#notch";
      }
    } catch {
      // Fallback to hash
    }
  }
  return window.location.hash || "#notch";
}

export default function App() {
  const [route, setRoute] = createSignal(detectInitialRoute());

  onMount(() => {
    const onHashChange = () => setRoute(detectInitialRoute());
    window.addEventListener("hashchange", onHashChange);
    onCleanup(() => window.removeEventListener("hashchange", onHashChange));
  });

  return (
    <Switch fallback={<NotchShell />}>
      <Match when={route() === "#notch"}>
        <NotchShell />
      </Match>
      <Match when={route().startsWith("#app/")}>
        <MiniAppPlaceholder appId={route().replace("#app/", "")} />
      </Match>
    </Switch>
  );
}
