import { For, Match, Show, Switch, createMemo, createSignal, onMount } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./mini-apps.css";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function MacTitlebar(props: { title: string }) {
  onMount(() => {
    document.title = props.title;
  });
  function closeWin() {
    if (IS_TAURI) {
      void getCurrentWindow().close();
    } else {
      window.location.hash = "#notch";
    }
  }

  function minWin() {
    if (IS_TAURI) {
      void getCurrentWindow().minimize();
    }
  }

  function startDrag(e: MouseEvent) {
    if (IS_TAURI && (e.target as HTMLElement).closest(".mac-traffic") === null) {
      void getCurrentWindow().startDragging();
    }
  }

  return (
    <header class="mac-titlebar" onMouseDown={startDrag}>
      <div class="mac-traffic">
        <button class="mac-dot close" title="Close" onClick={closeWin} />
        <button class="mac-dot min" title="Minimize" onClick={minWin} />
        <span class="mac-dot max" />
      </div>
      <span class="mac-win-title">{props.title}</span>
      <span class="mac-titlebar-spacer" />
    </header>
  );
}

/* ============================================================================
   1. macOS Calculator
   ============================================================================ */
function CalculatorApp() {
  const [display, setDisplay] = createSignal("0");
  const [expr, setExpr] = createSignal("");
  const [acc, setAcc] = createSignal<number | null>(null);
  const [pendingOp, setPendingOp] = createSignal<string | null>(null);
  const [fresh, setFresh] = createSignal(true);

  function inputDigit(d: string) {
    if (fresh()) {
      setDisplay(d === "." ? "0." : d);
      setFresh(false);
    } else {
      if (d === "." && display().includes(".")) return;
      setDisplay(display() === "0" && d !== "." ? d : display() + d);
    }
  }

  function compute(a: number, b: number, op: string): number {
    if (op === "+") return a + b;
    if (op === "−") return a - b;
    if (op === "×") return a * b;
    if (op === "÷") return b === 0 ? 0 : a / b;
    return b;
  }

  function chooseOp(op: string) {
    const cur = parseFloat(display());
    if (acc() !== null && pendingOp() && !fresh()) {
      const next = Number(compute(acc()!, cur, pendingOp()!).toPrecision(12));
      setAcc(next);
      setDisplay(String(next));
      setExpr(`${next} ${op}`);
    } else {
      setAcc(cur);
      setExpr(`${cur} ${op}`);
    }
    setPendingOp(op);
    setFresh(true);
  }

  function equals() {
    if (acc() === null || !pendingOp()) return;
    const cur = parseFloat(display());
    const result = Number(compute(acc()!, cur, pendingOp()!).toPrecision(12));
    setExpr(`${acc()} ${pendingOp()} ${cur} =`);
    setDisplay(String(result));
    setAcc(null);
    setPendingOp(null);
    setFresh(true);
  }

  function clearAll() {
    setDisplay("0");
    setExpr("");
    setAcc(null);
    setPendingOp(null);
    setFresh(true);
  }

  return (
    <div class="mac-win">
      <MacTitlebar title="Calculator" />
      <div class="calc-body">
        <div class="calc-screen">
          <div class="calc-expr">{expr()}</div>
          <div class="calc-val">{display()}</div>
        </div>
        <div class="calc-grid">
          <button class="calc-key fn" onClick={clearAll}>AC</button>
          <button class="calc-key fn" onClick={() => setDisplay(String(-parseFloat(display())))}>±</button>
          <button class="calc-key fn" onClick={() => setDisplay(String(parseFloat(display()) / 100))}>%</button>
          <button class="calc-key op" onClick={() => chooseOp("÷")}>÷</button>

          <button class="calc-key" onClick={() => inputDigit("7")}>7</button>
          <button class="calc-key" onClick={() => inputDigit("8")}>8</button>
          <button class="calc-key" onClick={() => inputDigit("9")}>9</button>
          <button class="calc-key op" onClick={() => chooseOp("×")}>×</button>

          <button class="calc-key" onClick={() => inputDigit("4")}>4</button>
          <button class="calc-key" onClick={() => inputDigit("5")}>5</button>
          <button class="calc-key" onClick={() => inputDigit("6")}>6</button>
          <button class="calc-key op" onClick={() => chooseOp("−")}>−</button>

          <button class="calc-key" onClick={() => inputDigit("1")}>1</button>
          <button class="calc-key" onClick={() => inputDigit("2")}>2</button>
          <button class="calc-key" onClick={() => inputDigit("3")}>3</button>
          <button class="calc-key op" onClick={() => chooseOp("+")}>+</button>

          <button class="calc-key zero" onClick={() => inputDigit("0")}>0</button>
          <button class="calc-key" onClick={() => inputDigit(".")}>.</button>
          <button class="calc-key op" onClick={equals}>=</button>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   2. macOS Weather (Open-Meteo Live API — No Key Needed)
   ============================================================================ */
interface WeatherState {
  city: string;
  temp: number;
  desc: string;
  high: number;
  low: number;
  hourly: Array<{ label: string; temp: number }>;
  daily: Array<{ day: string; min: number; max: number }>;
}

function wmoToText(code: number): string {
  if (code === 0) return "Clear Sky";
  if (code <= 3) return "Partly Cloudy";
  if (code <= 48) return "Misty";
  if (code <= 67) return "Rain";
  if (code <= 82) return "Showers";
  return "Thunderstorm";
}

function WeatherApp() {
  const [query, setQuery] = createSignal("");
  const [data, setData] = createSignal<WeatherState | null>(null);

  async function fetchWeather(lat: number, lon: number, city: string) {
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&hourly=temperature_2m&daily=temperature_2m_max,temperature_2m_min&timezone=auto`;
      const res = await fetch(url);
      const j = await res.json();
      const hourly = (j.hourly?.time ?? []).slice(0, 6).map((t: string, i: number) => ({
        label: t.slice(11, 16),
        temp: Math.round(j.hourly.temperature_2m[i]),
      }));
      const daily = (j.daily?.time ?? []).slice(0, 5).map((d: string, i: number) => ({
        day: new Date(d).toLocaleDateString("en-US", { weekday: "short" }),
        min: Math.round(j.daily.temperature_2m_min[i]),
        max: Math.round(j.daily.temperature_2m_max[i]),
      }));
      setData({
        city,
        temp: Math.round(j.current.temperature_2m),
        desc: wmoToText(j.current.weather_code),
        high: daily[0]?.max ?? 0,
        low: daily[0]?.min ?? 0,
        hourly,
        daily,
      });
    } catch {
      // Offline fallback
    }
  }

  async function searchCity(e: Event) {
    e.preventDefault();
    const q = query().trim();
    if (!q) return;
    try {
      const r = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1`
      );
      const j = await r.json();
      const hit = j.results?.[0];
      if (hit) {
        await fetchWeather(hit.latitude, hit.longitude, hit.name);
      }
    } catch {
      // ignore
    }
  }

  onMount(() => {
    void fetchWeather(10.8231, 106.6297, "Ho Chi Minh City");
  });

  return (
    <div class="mac-win is-weather">
      <MacTitlebar title="Weather" />
      <div class="weather-body">
        <form class="weather-search" onSubmit={searchCity}>
          <input
            class="mac-input"
            placeholder="Search city (e.g. Hanoi, Tokyo)..."
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <button class="mac-btn" type="submit">Search</button>
        </form>

        <Show when={data()} fallback={<div class="weather-hero">Loading live forecast...</div>}>
          {(w) => (
            <>
              <div class="weather-hero">
                <div class="weather-city">{w().city}</div>
                <div class="weather-temp">{w().temp}°</div>
                <div class="weather-desc">{w().desc}</div>
                <div class="weather-hl">
                  H:{w().high}° · L:{w().low}°
                </div>
              </div>

              <div class="weather-card">
                <div class="weather-card-hdr">Hourly Forecast</div>
                <div class="weather-hourly">
                  <For each={w().hourly}>
                    {(h) => (
                      <div class="weather-hour-col">
                        <span style={{ opacity: 0.65 }}>{h.label}</span>
                        <strong>{h.temp}°</strong>
                      </div>
                    )}
                  </For>
                </div>
              </div>

              <div class="weather-card">
                <div class="weather-card-hdr">5-Day Forecast</div>
                <For each={w().daily}>
                  {(d) => (
                    <div class="weather-daily-row">
                      <span style={{ width: "48px", "font-weight": 600 }}>{d.day}</span>
                      <span style={{ opacity: 0.65 }}>L: {d.min}°</span>
                      <strong>H: {d.max}°</strong>
                    </div>
                  )}
                </For>
              </div>
            </>
          )}
        </Show>
      </div>
    </div>
  );
}

/* ============================================================================
   3. macOS Notes (Local-First Storage, Ready for Google Drive Sync)
   ============================================================================ */
interface NoteItem {
  id: string;
  title: string;
  body: string;
  updated: string;
}

function NotesApp() {
  const saved = (): NoteItem[] => {
    try {
      const raw = localStorage.getItem("isla.notes");
      if (raw) return JSON.parse(raw) as NoteItem[];
    } catch {}
    return [
      {
        id: "welcome",
        title: "Welcome to iSla Notes",
        body: "Local-first macOS-style notes.\nConnect your Google account in Settings (Phase 3) to sync seamlessly to Google Drive appDataFolder.",
        updated: new Date().toLocaleDateString(),
      },
    ];
  };

  const [notes, setNotes] = createSignal<NoteItem[]>(saved());
  const [activeId, setActiveId] = createSignal(notes()[0]?.id ?? "welcome");

  function persist(next: NoteItem[]) {
    setNotes(next);
    try {
      localStorage.setItem("isla.notes", JSON.stringify(next));
    } catch {}
  }

  const activeNote = createMemo(() => notes().find((n) => n.id === activeId()) ?? notes()[0]);

  function addNote() {
    const item: NoteItem = {
      id: crypto.randomUUID(),
      title: "New Note",
      body: "",
      updated: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
    persist([item, ...notes()]);
    setActiveId(item.id);
  }

  function updateActive(patch: Partial<NoteItem>) {
    const cur = activeNote();
    if (!cur) return;
    persist(
      notes().map((n) =>
        n.id === cur.id
          ? {
              ...n,
              ...patch,
              updated: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            }
          : n
      )
    );
  }

  return (
    <div class="mac-win">
      <MacTitlebar title="Notes" />
      <div class="mac-split">
        <aside class="mac-sidebar">
          <button class="mac-btn" onClick={addNote}>+ New Note</button>
          <For each={notes()}>
            {(n) => (
              <div
                class={`mac-list-item ${n.id === activeNote()?.id ? "active" : ""}`}
                onClick={() => setActiveId(n.id)}
              >
                <span class="mac-item-title">{n.title || "Untitled"}</span>
                <span class="mac-item-sub">{n.updated} · {n.body.slice(0, 28)}</span>
              </div>
            )}
          </For>
        </aside>
        <section class="mac-main">
          <Show when={activeNote()}>
            {(n) => (
              <>
                <input
                  class="note-title-input"
                  value={n().title}
                  onInput={(e) => updateActive({ title: e.currentTarget.value })}
                />
                <textarea
                  class="note-body-area"
                  placeholder="Start typing..."
                  value={n().body}
                  onInput={(e) => updateActive({ body: e.currentTarget.value })}
                />
              </>
            )}
          </Show>
        </section>
      </div>
    </div>
  );
}

/* ============================================================================
   4. macOS Reminders
   ============================================================================ */
interface ReminderItem {
  id: string;
  text: string;
  done: boolean;
}

function RemindersApp() {
  const initial = (): ReminderItem[] => {
    try {
      const raw = localStorage.getItem("isla.reminders");
      if (raw) return JSON.parse(raw) as ReminderItem[];
    } catch {}
    return [
      { id: "1", text: "Test iSla Dynamic Notch & Bluetooth HUD", done: true },
      { id: "2", text: "Record demo video for GitHub profile", done: false },
    ];
  };

  const [items, setItems] = createSignal<ReminderItem[]>(initial());
  const [draft, setDraft] = createSignal("");

  function save(next: ReminderItem[]) {
    setItems(next);
    try {
      localStorage.setItem("isla.reminders", JSON.stringify(next));
    } catch {}
  }

  function add(e: Event) {
    e.preventDefault();
    const t = draft().trim();
    if (!t) return;
    save([...items(), { id: crypto.randomUUID(), text: t, done: false }]);
    setDraft("");
  }

  return (
    <div class="mac-win">
      <MacTitlebar title="Reminders" />
      <div class="mac-main">
        <form class="weather-search" onSubmit={add}>
          <input
            class="mac-input"
            placeholder="Add a reminder..."
            value={draft()}
            onInput={(e) => setDraft(e.currentTarget.value)}
          />
          <button class="mac-btn accent" type="submit">Add</button>
        </form>
        <For each={items()}>
          {(it) => (
            <div class="rem-row">
              <button
                class={`rem-check ${it.done ? "done" : ""}`}
                onClick={() =>
                  save(items().map((x) => (x.id === it.id ? { ...x, done: !x.done } : x)))
                }
              />
              <span
                style={{
                  flex: 1,
                  "text-decoration": it.done ? "line-through" : "none",
                  opacity: it.done ? 0.45 : 1,
                  "font-size": "13.5px",
                }}
              >
                {it.text}
              </span>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

/* ============================================================================
   5. macOS Calendar
   ============================================================================ */
function CalendarApp() {
  const now = new Date();
  const [year, setYear] = createSignal(now.getFullYear());
  const [month, setMonth] = createSignal(now.getMonth());
  const [selectedDay, setSelectedDay] = createSignal(now.getDate());

  const cells = createMemo(() => {
    const firstDow = new Date(year(), month(), 1).getDay();
    const daysInMonth = new Date(year(), month() + 1, 0).getDate();
    const blanks = Array.from({ length: firstDow }, () => 0);
    const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);
    return [...blanks, ...days];
  });

  const monthTitle = createMemo(() =>
    new Date(year(), month(), 1).toLocaleDateString("en-US", {
      month: "long",
      year: "numeric",
    })
  );

  function shiftMonth(delta: number) {
    const d = new Date(year(), month() + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth());
  }

  return (
    <div class="mac-win">
      <MacTitlebar title="Calendar" />
      <div class="mac-main">
        <div style={{ display: "flex", "justify-content": "space-between", "align-items": "center" }}>
          <strong style={{ "font-size": "18px" }}>{monthTitle()}</strong>
          <div style={{ display: "flex", gap: "6px" }}>
            <button class="mac-btn" onClick={() => shiftMonth(-1)}>‹</button>
            <button class="mac-btn" onClick={() => shiftMonth(1)}>›</button>
          </div>
        </div>
        <div class="cal-grid">
          <For each={["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]}>
            {(d) => <div class="cal-dow">{d}</div>}
          </For>
          <For each={cells()}>
            {(day) => (
              <Show when={day > 0} fallback={<div />}>
                <div
                  class={`cal-day ${
                    day === now.getDate() &&
                    month() === now.getMonth() &&
                    year() === now.getFullYear()
                      ? "today"
                      : ""
                  } ${day === selectedDay() ? "selected" : ""}`}
                  onClick={() => setSelectedDay(day)}
                >
                  {day}
                </div>
              </Show>
            )}
          </For>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   6. macOS System Settings
   ============================================================================ */
function SettingsApp() {
  const [tab, setTab] = createSignal<"general" | "sync" | "about">("general");
  const [hideFullscreen, setHideFullscreen] = createSignal(true);

  onMount(() => {
    try {
      const saved = localStorage.getItem("isla.hide_on_fullscreen");
      if (saved !== null) setHideFullscreen(saved !== "false");
    } catch {}
    if (IS_TAURI) {
      invoke<boolean>("get_hide_on_fullscreen")
        .then((val) => setHideFullscreen(val))
        .catch(() => {});
    }
  });

  function toggleHideFullscreen() {
    const next = !hideFullscreen();
    setHideFullscreen(next);
    try {
      localStorage.setItem("isla.hide_on_fullscreen", String(next));
    } catch {}
    if (IS_TAURI) {
      void invoke("set_hide_on_fullscreen", { enabled: next }).catch(() => {});
    }
  }

  function quitAll() {
    if (IS_TAURI) void invoke("quit_isla");
  }

  return (
    <div class="mac-win">
      <MacTitlebar title="iSla Settings" />
      <div class="mac-split">
        <aside class="mac-sidebar">
          <div
            class={`mac-list-item ${tab() === "general" ? "active-blue" : ""}`}
            onClick={() => setTab("general")}
          >
            <span class="mac-item-title">Notch & HUDs</span>
            <span class="mac-item-sub">Media, Audio, Copy</span>
          </div>
          <div
            class={`mac-list-item ${tab() === "sync" ? "active-blue" : ""}`}
            onClick={() => setTab("sync")}
          >
            <span class="mac-item-title">Google Account</span>
            <span class="mac-item-sub">OAuth 2.0 PKCE + 2FA</span>
          </div>
          <div
            class={`mac-list-item ${tab() === "about" ? "active-blue" : ""}`}
            onClick={() => setTab("about")}
          >
            <span class="mac-item-title">Shortcuts & Quit</span>
            <span class="mac-item-sub">Ctrl+Alt+Shift+F11</span>
          </div>
        </aside>
        <section class="mac-main">
          <Show when={tab() === "general"}>
            <div class="settings-card">
              <div>
                <div class="mac-item-title">Hide in Fullscreen Video & Presentations</div>
                <div class="mac-item-sub">
                  Auto-hides Notch during fullscreen video (YouTube, VLC, F11) & slide shows
                </div>
              </div>
              <button
                class={`mac-btn ${hideFullscreen() ? "accent" : ""}`}
                onClick={toggleHideFullscreen}
              >
                {hideFullscreen() ? "On" : "Off"}
              </button>
            </div>
            <div class="settings-card">
              <div>
                <div class="mac-item-title">Volume, Brightness & SilentMode HUD</div>
                <div class="mac-item-sub">Squish-then-bloom animation on hardware keys</div>
              </div>
              <span style={{ color: "#30D158", "font-size": "12.5px", "font-weight": 600 }}>Active</span>
            </div>
            <div class="settings-card">
              <div>
                <div class="mac-item-title">Clipboard Copy Feedback</div>
                <div class="mac-item-sub">Shows "Nội dung sao chép" confirmation on Ctrl+C</div>
              </div>
              <span style={{ color: "#30D158", "font-size": "12.5px", "font-weight": 600 }}>Active</span>
            </div>
            <div class="settings-card">
              <div>
                <div class="mac-item-title">Quick Mini-App Dock</div>
                <div class="mac-item-sub">Right-click anywhere on the iSla Notch to open apps</div>
              </div>
              <span style={{ color: "#0A84FF", "font-size": "12.5px", "font-weight": 600 }}>Right-Click</span>
            </div>
          </Show>

          <Show when={tab() === "sync"}>
            <div class="settings-card">
              <div>
                <div class="mac-item-title">Google Sync (Calendar, Notes, Reminders)</div>
                <div class="mac-item-sub">Configure ISLA_GOOGLE_CLIENT_ID in .env for Phase 3 PKCE</div>
              </div>
              <span style={{ opacity: 0.6, "font-size": "12px" }}>Phase 3 Ready</span>
            </div>
          </Show>

          <Show when={tab() === "about"}>
            <div class="settings-card">
              <div>
                <div class="mac-item-title">Global Instant Exit Shortcut</div>
                <div class="mac-item-sub">Cleanly exits iSla from anywhere on Windows</div>
              </div>
              <code>Ctrl + Alt + Shift + F11</code>
            </div>
            <div class="settings-card">
              <div>
                <div class="mac-item-title">Quit iSla Now</div>
                <div class="mac-item-sub">Closes Notch and all background hooks</div>
              </div>
              <button class="mac-btn danger" onClick={quitAll}>Quit iSla</button>
            </div>
          </Show>
        </section>
      </div>
    </div>
  );
}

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
