import { Match, Switch, createSignal, onCleanup, onMount } from "solid-js";
import { NotchShell } from "./notch/NotchShell";
import { MiniAppPlaceholder } from "./mini-apps/MiniAppPlaceholder";

function readRoute(): string {
  return window.location.hash || "#notch";
}

export default function App() {
  const [route, setRoute] = createSignal(readRoute());

  onMount(() => {
    const onHashChange = () => setRoute(readRoute());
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
