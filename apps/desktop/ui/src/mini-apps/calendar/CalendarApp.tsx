import { For, Match, Show, Switch, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { tr } from "../../i18n";
import "./calendar.css";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const STORAGE_CAL_EVENTS = "isla.calendar.events.v2";

type CalView = "day" | "week" | "month" | "year";

interface CalCategory {
  id: string;
  name: string;
  color: string;
  visible: boolean;
}

interface CalEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  startHour?: number; // 0..23
  categoryId: string;
}

const DEFAULT_CATEGORIES: CalCategory[] = [
  { id: "personal", name: "Cá nhân", color: "#0a84ff", visible: true },
  { id: "work", name: "Công việc", color: "#ff9f0a", visible: true },
  { id: "family", name: "Gia đình", color: "#30d158", visible: true },
  { id: "holiday", name: "Ngày lễ", color: "#ff453a", visible: true },
];

function formatIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function buildVnHolidays(year: number): CalEvent[] {
  return [
    { id: `hol-${year}-01-01`, title: "Tết dương lịch", date: `${year}-01-01`, categoryId: "holiday" },
    { id: `hol-${year}-04-30`, title: "Ngày Giải phóng miền Nam", date: `${year}-04-30`, categoryId: "holiday" },
    { id: `hol-${year}-05-01`, title: "Quốc tế Lao động", date: `${year}-05-01`, categoryId: "holiday" },
    { id: `hol-${year}-09-02`, title: "Quốc khánh 2/9", date: `${year}-09-02`, categoryId: "holiday" },
  ];
}

function loadUserEvents(): CalEvent[] {
  try {
    const raw = localStorage.getItem(STORAGE_CAL_EVENTS);
    if (raw) {
      const parsed = JSON.parse(raw) as CalEvent[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

function SidebarSvg() {
  return (
    <svg width="16" height="13" viewBox="0 0 18 14" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="16" height="12" rx="2.4" stroke="currentColor" stroke-width="1.4" />
      <line x1="6.3" y1="1.3" x2="6.3" y2="12.7" stroke="currentColor" stroke-width="1.3" />
    </svg>
  );
}

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const DOW_SHORT = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const DOW_MINI = ["C", "T", "T", "T", "T", "T", "T"];

export function CalendarApp() {
  const [now, setNow] = createSignal(new Date());
  const [cursorDate, setCursorDate] = createSignal(new Date());
  const [view, setView] = createSignal<CalView>("month");
  const [sidebarOpen, setSidebarOpen] = createSignal<boolean>(true);
  const [categories, setCategories] = createSignal<CalCategory[]>(DEFAULT_CATEGORIES);
  const [userEvents, setUserEvents] = createSignal<CalEvent[]>(loadUserEvents());

  // Quick Add Event Modal
  const [draftDate, setDraftDate] = createSignal<string | null>(null);
  const [draftHour, setDraftHour] = createSignal<number | undefined>(undefined);
  const [draftTitle, setDraftTitle] = createSignal<string>("");
  const [draftCat, setDraftCat] = createSignal<string>("personal");

  let timelineRef: HTMLDivElement | undefined;

  onMount(() => {
    document.title = "Lịch";
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_CAL_EVENTS) {
        setUserEvents(loadUserEvents());
      }
    };
    window.addEventListener("storage", onStorage);
    onCleanup(() => {
      window.clearInterval(timer);
      window.removeEventListener("storage", onStorage);
    });
  });

  function scrollTimelineToWorkday() {
    requestAnimationFrame(() => {
      if (timelineRef) {
        timelineRef.scrollTop = Math.max(0, (now().getHours() - 1) * 48);
      }
    });
  }

  function switchView(next: CalView) {
    setView(next);
    if (next === "day" || next === "week") {
      scrollTimelineToWorkday();
    }
  }

  const todayKey = createMemo(() => formatIso(now()));

  const visibleCatSet = createMemo(
    () => new Set(categories().filter((c) => c.visible).map((c) => c.id))
  );

  const catColorMap = createMemo(() => {
    const m = new Map<string, string>();
    for (const c of categories()) m.set(c.id, c.color);
    return m;
  });

  const allEvents = createMemo<CalEvent[]>(() => {
    const yr = cursorDate().getFullYear();
    const holidays = [...buildVnHolidays(yr - 1), ...buildVnHolidays(yr), ...buildVnHolidays(yr + 1)];
    const vis = visibleCatSet();
    return [...holidays, ...userEvents()].filter((ev) => vis.has(ev.categoryId));
  });

  function eventsForDate(iso: string): CalEvent[] {
    return allEvents().filter((e) => e.date === iso);
  }

  function shiftPeriod(delta: number) {
    const cur = new Date(cursorDate());
    if (view() === "day") cur.setDate(cur.getDate() + delta);
    else if (view() === "week") cur.setDate(cur.getDate() + delta * 7);
    else if (view() === "month") cur.setMonth(cur.getMonth() + delta);
    else cur.setFullYear(cur.getFullYear() + delta);
    setCursorDate(cur);
  }

  function goToday() {
    setCursorDate(new Date());
  }

  function toggleCategory(id: string) {
    setCategories(categories().map((c) => (c.id === id ? { ...c, visible: !c.visible } : c)));
  }

  function addCustomCategory() {
    const palette = ["#bf5af2", "#64d2ff", "#ff375f", "#ffd60a"];
    const idx = categories().length + 1;
    setCategories([
      ...categories(),
      {
        id: `cat-${Date.now()}`,
        name: `Lịch ${idx}`,
        color: palette[categories().length % palette.length],
        visible: true,
      },
    ]);
  }

  function openNewEvent(iso: string, hour?: number) {
    setDraftDate(iso);
    setDraftHour(hour);
    setDraftTitle("");
    setDraftCat("personal");
  }

  function saveDraftEvent(e: Event) {
    e.preventDefault();
    const t = draftTitle().trim();
    const d = draftDate();
    if (!t || !d) return;
    const next: CalEvent[] = [
      ...userEvents(),
      {
        id: `ev-${Date.now()}`,
        title: t,
        date: d,
        startHour: draftHour(),
        categoryId: draftCat(),
      },
    ];
    setUserEvents(next);
    try {
      localStorage.setItem(STORAGE_CAL_EVENTS, JSON.stringify(next));
    } catch {}
    setDraftDate(null);
  }

  // Month 6x7 cells (Sunday start — exact match to Image 6!)
  const monthCells = createMemo(() => {
    const cur = cursorDate();
    const y = cur.getFullYear();
    const m = cur.getMonth();
    const first = new Date(y, m, 1);
    const startDow = first.getDay();
    const startDate = new Date(y, m, 1 - startDow);
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(startDate);
      d.setDate(startDate.getDate() + i);
      return {
        date: d,
        iso: formatIso(d),
        inMonth: d.getMonth() === m,
      };
    });
  });

  // Week 7 days (Sunday..Saturday — exact match to Image 5!)
  const weekDays = createMemo(() => {
    const cur = new Date(cursorDate());
    const dow = cur.getDay();
    const sun = new Date(cur);
    sun.setDate(cur.getDate() - dow);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(sun);
      d.setDate(sun.getDate() + i);
      return {
        date: d,
        iso: formatIso(d),
        label: `${DOW_SHORT[d.getDay()]} ${d.getDate()}`,
      };
    });
  });

  const nowTopPx = createMemo(() => (now().getHours() + now().getMinutes() / 60) * 48);

  function closeWin() {
    if (IS_TAURI) void getCurrentWindow().close();
    else window.location.hash = "#notch";
  }

  function minWin() {
    if (IS_TAURI) void getCurrentWindow().minimize();
  }

  function startDrag(e: MouseEvent) {
    if (e.button !== 0) return;
    const el = e.target as HTMLElement;
    if (el.closest("button") || el.closest(".mac-traffic")) return;
    if (IS_TAURI) void getCurrentWindow().startDragging();
  }

  return (
    <div class="cal-shell">
      {/* Top Window Bar */}
      <header class="cal-titlebar" onMouseDown={startDrag}>
        <div class="mac-traffic">
          <button class="mac-dot close" title="Đóng" onClick={closeWin} />
          <button class="mac-dot min" title="Thu nhỏ" onClick={minWin} />
          <span class="mac-dot max" />
        </div>
        <span class="cal-titlebar-label">{tr("Lịch", "Calendar")}</span>
        <span style={{ width: "52px" }} />
      </header>

      {/* Calendar Toolbar (Images 4-7 1:1) */}
      <div class="cal-toolbar" onMouseDown={startDrag}>
        <div class="cal-toolbar-left">
          <button
            class="cal-sidebar-toggle"
            title={tr("Ẩn/hiện thanh bên", "Toggle Sidebar")}
            onClick={() => setSidebarOpen(!sidebarOpen())}
          >
            <SidebarSvg />
          </button>
          <div class="cal-heading">
            <span class="cal-heading-month">
              {tr(`Tháng ${cursorDate().getMonth() + 1}`, cursorDate().toLocaleDateString("en-US", { month: "long" }))}
            </span>
            <span class="cal-heading-year">{cursorDate().getFullYear()}</span>
          </div>
        </div>

        <div class="cal-segmented">
          <For
            each={[
              { id: "day" as CalView, vi: "Ngày", en: "Day" },
              { id: "week" as CalView, vi: "Tuần", en: "Week" },
              { id: "month" as CalView, vi: "Tháng", en: "Month" },
              { id: "year" as CalView, vi: "Năm", en: "Year" },
            ]}
          >
            {(tab) => (
              <button
                class={`cal-seg-btn ${view() === tab.id ? "is-active" : ""}`}
                onClick={() => switchView(tab.id)}
              >
                {tr(tab.vi, tab.en)}
              </button>
            )}
          </For>
        </div>

        <div class="cal-nav-group">
          <button class="cal-nav-btn" onClick={() => shiftPeriod(-1)}>
            ‹
          </button>
          <button class="cal-nav-btn is-pill" onClick={goToday}>
            {tr("Hôm nay", "Today")}
          </button>
          <button class="cal-nav-btn" onClick={() => shiftPeriod(1)}>
            ›
          </button>
        </div>
      </div>

      <div class="cal-body">
        {/* Left Sidebar */}
        <Show when={sidebarOpen()}>
          <aside class="cal-sidebar">
            <div class="cal-sidebar-title">{tr("Lịch", "Calendars")}</div>
            <For each={categories()}>
              {(cat) => (
                <button class="cal-cat-row" onClick={() => toggleCategory(cat.id)}>
                  <span
                    class={`cal-checkbox ${cat.visible ? "is-checked" : ""}`}
                    style={{ "--cat-color": cat.color }}
                  >
                    {cat.visible ? "✓" : ""}
                  </span>
                  <span>{cat.name}</span>
                </button>
              )}
            </For>
            <button class="cal-add-cat" onClick={addCustomCategory}>
              <span>⊕</span>
              <span>Lịch mới</span>
            </button>
          </aside>
        </Show>

        {/* Main Calendar Views */}
        <main class="cal-content">
          <Switch>
            {/* ================= DAY VIEW (Image 4) ================= */}
            <Match when={view() === "day"}>
              {(_) => {
                const iso = () => formatIso(cursorDate());
                const isTd = () => iso() === todayKey();
                const dayLabel = () =>
                  `${DOW_SHORT[cursorDate().getDay()]} ${cursorDate().getDate()}`;
                return (
                  <>
                    <div class="cal-timeline-hdr is-day">
                      <div />
                      <div class={`cal-col-day-label is-day-right ${isTd() ? "is-today" : ""}`}>
                        {dayLabel()}
                      </div>
                    </div>
                    <div class="cal-timeline-scroll" ref={timelineRef}>
                      <div class="cal-timeline-grid is-day">
                        <div class="cal-hours-gutter">
                          <For each={HOURS}>
                            {(h) => (
                              <Show when={h > 0}>
                                <span class="cal-hour-label" style={{ top: `${h * 48}px` }}>
                                  {String(h).padStart(2, "0")}:00
                                </span>
                              </Show>
                            )}
                          </For>
                        </div>
                        <div class="cal-day-col">
                          <For each={HOURS}>
                            {(h) => (
                              <div
                                class="cal-hour-slot"
                                onDblClick={() => openNewEvent(iso(), h)}
                              />
                            )}
                          </For>
                          <Show when={isTd()}>
                            <div class="cal-now-line" style={{ top: `${nowTopPx()}px` }}>
                              <span class="cal-now-dot" />
                            </div>
                          </Show>
                          <For each={eventsForDate(iso())}>
                            {(ev) => (
                              <div
                                class="cal-event-block"
                                style={{
                                  top: `${(ev.startHour ?? 9) * 48 + 2}px`,
                                  height: "42px",
                                  "--ev-color": catColorMap().get(ev.categoryId) ?? "#0a84ff",
                                }}
                              >
                                {ev.title}
                              </div>
                            )}
                          </For>
                        </div>
                      </div>
                    </div>
                  </>
                );
              }}
            </Match>

            {/* ================= WEEK VIEW (Image 5) ================= */}
            <Match when={view() === "week"}>
              <>
                <div class="cal-timeline-hdr is-week">
                  <div />
                  <For each={weekDays()}>
                    {(d) => (
                      <div
                        class={`cal-col-day-label ${d.iso === todayKey() ? "is-today" : ""}`}
                      >
                        {d.label}
                      </div>
                    )}
                  </For>
                </div>
                <div class="cal-timeline-scroll" ref={timelineRef}>
                  <div class="cal-timeline-grid is-week">
                    <div class="cal-hours-gutter">
                      <For each={HOURS}>
                        {(h) => (
                          <Show when={h > 0}>
                            <span class="cal-hour-label" style={{ top: `${h * 48}px` }}>
                              {String(h).padStart(2, "0")}:00
                            </span>
                          </Show>
                        )}
                      </For>
                    </div>
                    <For each={weekDays()}>
                      {(d) => (
                        <div class="cal-day-col">
                          <For each={HOURS}>
                            {(h) => (
                              <div
                                class="cal-hour-slot"
                                onDblClick={() => openNewEvent(d.iso, h)}
                              />
                            )}
                          </For>
                          <Show when={d.iso === todayKey()}>
                            <div class="cal-now-line" style={{ top: `${nowTopPx()}px` }}>
                              <span class="cal-now-dot" />
                            </div>
                          </Show>
                          <For each={eventsForDate(d.iso)}>
                            {(ev) => (
                              <div
                                class="cal-event-block"
                                style={{
                                  top: `${(ev.startHour ?? 9) * 48 + 2}px`,
                                  height: "42px",
                                  "--ev-color": catColorMap().get(ev.categoryId) ?? "#0a84ff",
                                }}
                              >
                                {ev.title}
                              </div>
                            )}
                          </For>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </>
            </Match>

            {/* ================= MONTH VIEW (Image 6) ================= */}
            <Match when={view() === "month"}>
              <>
                <div class="cal-month-dow-row">
                  <For each={DOW_SHORT}>{(d) => <div class="cal-month-dow">{d}</div>}</For>
                </div>
                <div class="cal-month-grid">
                  <For each={monthCells()}>
                    {(cell) => {
                      const isTd = () => cell.iso === todayKey();
                      const dayNumLabel = () =>
                        cell.date.getDate() === 1
                          ? `1 thg ${cell.date.getMonth() + 1}`
                          : String(cell.date.getDate());
                      return (
                        <div
                          class={`cal-month-cell ${isTd() ? "is-today" : ""} ${
                            !cell.inMonth ? "is-outside" : ""
                          }`}
                          onDblClick={() => openNewEvent(cell.iso, 9)}
                        >
                          <div class="cal-month-num-row">
                            <span class={`cal-month-num ${isTd() ? "is-today-pill" : ""}`}>
                              {dayNumLabel()}
                            </span>
                          </div>
                          <For each={eventsForDate(cell.iso).slice(0, 3)}>
                            {(ev) => (
                              <div
                                class="cal-month-event"
                                style={{
                                  "--ev-color": catColorMap().get(ev.categoryId) ?? "#ff453a",
                                }}
                              >
                                {ev.title}
                              </div>
                            )}
                          </For>
                        </div>
                      );
                    }}
                  </For>
                </div>
              </>
            </Match>

            {/* ================= YEAR VIEW (Image 7) ================= */}
            <Match when={view() === "year"}>
              <div class="cal-year-grid">
                <For each={Array.from({ length: 12 }, (_, m) => m)}>
                  {(monthIdx) => {
                    const yr = () => cursorDate().getFullYear();
                    const isCurMonth = () =>
                      yr() === now().getFullYear() && monthIdx === now().getMonth();
                    const days = createMemo(() => {
                      const firstDow = new Date(yr(), monthIdx, 1).getDay();
                      const total = new Date(yr(), monthIdx + 1, 0).getDate();
                      const blanks = Array.from({ length: firstDow }, () => 0);
                      const nums = Array.from({ length: total }, (_, i) => i + 1);
                      return [...blanks, ...nums];
                    });
                    return (
                      <div class="cal-year-month">
                        <div
                          class={`cal-year-month-title ${isCurMonth() ? "is-current" : ""}`}
                        >
                          Tháng {monthIdx + 1}
                        </div>
                        <div class="cal-year-mini-grid">
                          <For each={DOW_MINI}>
                            {(dw) => <span class="cal-year-dow">{dw}</span>}
                          </For>
                          <For each={days()}>
                            {(day) => (
                              <Show when={day > 0} fallback={<span />}>
                                {(_) => {
                                  const iso = () =>
                                    `${yr()}-${String(monthIdx + 1).padStart(2, "0")}-${String(
                                      day
                                    ).padStart(2, "0")}`;
                                  const isTd = () => iso() === todayKey();
                                  const hasEv = () => eventsForDate(iso()).length > 0;
                                  return (
                                    <button
                                      class={`cal-year-day ${isTd() ? "is-today" : ""}`}
                                      onClick={() => {
                                        setCursorDate(new Date(yr(), monthIdx, day));
                                        setView("month");
                                      }}
                                    >
                                      <span>{day}</span>
                                      <Show when={hasEv() && !isTd()}>
                                        <span class="cal-year-dot" />
                                      </Show>
                                    </button>
                                  );
                                }}
                              </Show>
                            )}
                          </For>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Match>
          </Switch>
        </main>
      </div>

      {/* Quick Add Event Modal (Double-click any day or hour slot) */}
      <Show when={draftDate() !== null}>
        <div class="cal-modal-backdrop" onClick={() => setDraftDate(null)}>
          <form class="cal-modal" onClick={(e) => e.stopPropagation()} onSubmit={saveDraftEvent}>
            <div class="cal-modal-title">Sự kiện mới ({draftDate()})</div>
            <input
              class="cal-modal-input"
              placeholder="Tên sự kiện..."
              value={draftTitle()}
              onInput={(e) => setDraftTitle(e.currentTarget.value)}
              autofocus
            />
            <select
              class="cal-modal-input"
              value={draftCat()}
              onChange={(e) => setDraftCat(e.currentTarget.value)}
            >
              <For each={categories()}>
                {(c) => (
                  <option value={c.id} style={{ background: "#242529" }}>
                    {c.name}
                  </option>
                )}
              </For>
            </select>
            <div class="cal-modal-actions">
              <button
                type="button"
                class="mac-btn"
                onClick={() => setDraftDate(null)}
              >
                Hủy
              </button>
              <button type="submit" class="mac-btn accent">
                Lưu
              </button>
            </div>
          </form>
        </div>
      </Show>
    </div>
  );
}
