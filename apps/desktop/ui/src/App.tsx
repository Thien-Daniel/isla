import { Match, Suspense, Switch, createSignal, lazy, onCleanup, onMount } from "solid-js";
import { getCurrentWindow } from "@tauri-apps/api/window";

const NotchShell = lazy(() =>
  import("./notch/NotchShell").then((m) => ({ default: m.NotchShell }))
);
const MiniAppPlaceholder = lazy(() =>
  import("./mini-apps/MiniAppPlaceholder").then((m) => ({ default: m.MiniAppPlaceholder }))
);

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
    <Suspense fallback={null}>
      <Switch fallback={<NotchShell />}>
        <Match when={route() === "#notch"}>
          <NotchShell />
        </Match>
        <Match when={route().startsWith("#app/")}>
          <MiniAppPlaceholder appId={route().replace("#app/", "")} />
        </Match>
      </Switch>
    </Suspense>
  );
}
