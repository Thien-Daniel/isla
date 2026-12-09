import { Match, Switch } from "solid-js";
import { CalculatorApp } from "./calculator/CalculatorApp";
import { WeatherApp } from "./weather/WeatherApp";
import { NotesApp } from "./notes/NotesApp";
import { RemindersApp } from "./reminders/RemindersApp";
import { CalendarApp } from "./calendar/CalendarApp";
import { SettingsApp } from "./settings/SettingsApp";
import "./mini-apps.css";

export function MiniAppPlaceholder(props: { appId: string }) {
  return (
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
  );
}
