import { Match, Suspense, Switch, lazy } from "solid-js";
import "./mini-apps.css";

const CalculatorApp = lazy(() =>
  import("./calculator/CalculatorApp").then((m) => ({ default: m.CalculatorApp }))
);
const WeatherApp = lazy(() =>
  import("./weather/WeatherApp").then((m) => ({ default: m.WeatherApp }))
);
const NotesApp = lazy(() =>
  import("./notes/NotesApp").then((m) => ({ default: m.NotesApp }))
);
const RemindersApp = lazy(() =>
  import("./reminders/RemindersApp").then((m) => ({ default: m.RemindersApp }))
);
const CalendarApp = lazy(() =>
  import("./calendar/CalendarApp").then((m) => ({ default: m.CalendarApp }))
);
const SettingsApp = lazy(() =>
  import("./settings/SettingsApp").then((m) => ({ default: m.SettingsApp }))
);

export function MiniAppPlaceholder(props: { appId: string }) {
  return (
    <Suspense fallback={null}>
      <Switch fallback={<SettingsApp />}>
        <Match when={props.appId === "calculator"}>
          <CalculatorApp />
        </Match>
        <Match when={props.appId === "weather"}>
          <WeatherApp />
        </Match>
        <Match when={props.appId === "notes"}>
          <NotesApp />
        </Match>
        <Match when={props.appId === "reminders"}>
          <RemindersApp />
        </Match>
        <Match when={props.appId === "calendar"}>
          <CalendarApp />
        </Match>
        <Match when={props.appId === "settings"}>
          <SettingsApp />
        </Match>
      </Switch>
    </Suspense>
  );
}
