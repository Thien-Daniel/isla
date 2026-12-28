import { For, Match, Show, Switch, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { tr } from "../../i18n";
import { scheduleMiniAppReveal } from "../miniAppReady";
import "./calendar.css";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const STORAGE_CAL_EVENTS = "isla.calendar.events.v2";
const STORAGE_CAL_CATS = "isla.calendar.categories.v2";
const STORAGE_REM_ITEMS = "isla.reminders.items.v2";

type CalView = "day" | "week" | "month" | "year";
type RepeatKind = "none" | "daily" | "weekly" | "monthly" | "yearly";

interface CalCategory {
  id: string;
  name: string;
  color: string;
  visible: boolean;
  builtin?: boolean;
}

interface CalEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  allDay?: boolean;
  startHour?: number; // legacy compatibility
  startTime?: string; // HH:mm
  endTime?: string; // HH:mm
  location?: string;
  notes?: string;
  repeat?: RepeatKind;
  alertMins?: number | null;
  categoryId: string;
  isHoliday?: boolean;
}

interface SyncedReminder {
  id: string;
  text: string;
  done: boolean;
  dueDate?: string;
  dueTime?: string;
}

const DEFAULT_CATEGORIES: CalCategory[] = [
  { id: "personal", name: "Cá nhân", color: "#0a84ff", visible: true, builtin: true },
  { id: "work", name: "Công việc", color: "#ff9f0a", visible: true, builtin: true },
  { id: "family", name: "Gia đình", color: "#30d158", visible: true, builtin: true },
  { id: "holiday", name: "Ngày lễ", color: "#ff453a", visible: true, builtin: true },
];

const CAT_COLORS = ["#0a84ff", "#ff9f0a", "#30d158", "#ff453a", "#bf5af2", "#64d2ff", "#ff375f", "#ffd60a"];

function formatIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function parseIso(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function timeToMinutes(hhmm?: string, fallbackHour = 9): number {
  if (!hhmm || !hhmm.includes(":")) return fallbackHour * 60;
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function hourToHHmm(hour: number): string {
  return `${String(Math.max(0, Math.min(23, hour))).padStart(2, "0")}:00`;
}

function eventStartTime(ev: CalEvent): string {
  if (ev.startTime) return ev.startTime;
  return hourToHHmm(ev.startHour ?? 9);
}

function eventEndTime(ev: CalEvent): string {
  if (ev.endTime) return ev.endTime;
  const s = timeToMinutes(eventStartTime(ev));
  const e = Math.min(23 * 60 + 55, s + 60);
  return `${String(Math.floor(e / 60)).padStart(2, "0")}:${String(e % 60).padStart(2, "0")}`;
}

function buildVnHolidays(year: number): CalEvent[] {
  return [
    { id: `hol-${year}-01-01`, title: "Tết dương lịch", date: `${year}-01-01`, allDay: true, categoryId: "holiday", isHoliday: true },
    { id: `hol-${year}-04-30`, title: "Ngày Giải phóng miền Nam", date: `${year}-04-30`, allDay: true, categoryId: "holiday", isHoliday: true },
    { id: `hol-${year}-05-01`, title: "Quốc tế Lao động", date: `${year}-05-01`, allDay: true, categoryId: "holiday", isHoliday: true },
    { id: `hol-${year}-09-02`, title: "Quốc khánh 2/9", date: `${year}-09-02`, allDay: true, categoryId: "holiday", isHoliday: true },
  ];
}

function loadCategories(): CalCategory[] {
  try {
    const raw = localStorage.getItem(STORAGE_CAL_CATS);
    if (raw) {
      const parsed = JSON.parse(raw) as CalCategory[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return DEFAULT_CATEGORIES;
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

function loadSyncedReminders(): SyncedReminder[] {
  try {
    const raw = localStorage.getItem(STORAGE_REM_ITEMS);
    if (raw) {
      const parsed = JSON.parse(raw) as SyncedReminder[];
      if (Array.isArray(parsed)) return parsed.filter((r) => Boolean(r.dueDate));
    }
  } catch {}
  return [];
}

function occursOnDate(ev: CalEvent, targetIso: string): boolean {
  if (ev.date === targetIso) return true;
  if (!ev.repeat || ev.repeat === "none") return false;
  if (targetIso < ev.date) return false;
  const start = parseIso(ev.date);
  const target = parseIso(targetIso);
  if (ev.repeat === "daily") return true;
  if (ev.repeat === "weekly") return start.getDay() === target.getDay();
  if (ev.repeat === "monthly") return start.getDate() === target.getDate();
  if (ev.repeat === "yearly") {
    return start.getMonth() === target.getMonth() && start.getDate() === target.getDate();
  }
  return false;
}

function layoutTimedEvents(events: CalEvent[]): Array<{ ev: CalEvent; top: number; height: number; col: number; cols: number }> {
  const sorted = [...events].sort((a, b) => timeToMinutes(eventStartTime(a)) - timeToMinutes(eventStartTime(b)));
  const items = sorted.map((ev) => {
    const s = timeToMinutes(eventStartTime(ev));
    const e = Math.max(s + 25, timeToMinutes(eventEndTime(ev)));
    return { ev, s, e, col: 0, cols: 1 };
  });

  // Partition overlapping groups and assign columns
  let group: typeof items = [];
  let groupEnd = -1;
  const flushGroup = () => {
    if (group.length === 0) return;
    const colEnds: number[] = [];
    for (const item of group) {
      let placed = colEnds.findIndex((end) => end <= item.s);
      if (placed === -1) {
        placed = colEnds.length;
        colEnds.push(item.e);
      } else {
        colEnds[placed] = item.e;
      }
      item.col = placed;
    }
    const maxCols = colEnds.length;
    for (const item of group) item.cols = maxCols;
    group = [];
    groupEnd = -1;
  };

  for (const item of items) {
    if (group.length > 0 && item.s >= groupEnd) {
      flushGroup();
    }
    group.push(item);
    groupEnd = Math.max(groupEnd, item.e);
  }
  flushGroup();

  return items.map(({ ev, s, e, col, cols }) => ({
    ev,
    top: (s / 60) * 48,
    height: Math.max(22, ((e - s) / 60) * 48),
    col,
    cols,
  }));
}

function playEventChime() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(990, ctx.currentTime + 0.16);
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.48);
  } catch {}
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
  const [miniMonthDate, setMiniMonthDate] = createSignal(new Date());
  const [view, setView] = createSignal<CalView>("month");
  const [sidebarOpen, setSidebarOpen] = createSignal<boolean>(true);
  const [categories, setCategories] = createSignal<CalCategory[]>(loadCategories());
  const [userEvents, setUserEvents] = createSignal<CalEvent[]>(loadUserEvents());
  const [showReminders, setShowReminders] = createSignal<boolean>(true);
  const [reminders, setReminders] = createSignal<SyncedReminder[]>(loadSyncedReminders());
  const [searchQuery, setSearchQuery] = createSignal<string>("");

  // Day Overflow Popover in Month view
  const [dayPopoverIso, setDayPopoverIso] = createSignal<string | null>(null);

  // Add/Edit Event Modal
  const [editorEvent, setEditorEvent] = createSignal<{
    isNew: boolean;
    readOnly: boolean;
    id?: string;
    title: string;
    date: string;
    allDay: boolean;
    startTime: string;
    endTime: string;
    location: string;
    notes: string;
    repeat: RepeatKind;
    alertMins: number | null;
    categoryId: string;
  } | null>(null);
  const [editorError, setEditorError] = createSignal<string>("");

  // Add Calendar Category Modal
  const [catModal, setCatModal] = createSignal<{ name: string; color: string } | null>(null);

  // Live event alert banner
  const [eventAlert, setEventAlert] = createSignal<CalEvent | null>(null);
  const firedAlertKeys = new Set<string>();

  let timelineRef: HTMLDivElement | undefined;

  function persistEvents(next: CalEvent[]) {
    setUserEvents(next);
    try {
      localStorage.setItem(STORAGE_CAL_EVENTS, JSON.stringify(next));
    } catch {}
  }

  function persistCategories(next: CalCategory[]) {
    setCategories(next);
    try {
      localStorage.setItem(STORAGE_CAL_CATS, JSON.stringify(next));
    } catch {}
  }

  function toggleSyncedReminder(remId: string) {
    try {
      const raw = localStorage.getItem(STORAGE_REM_ITEMS);
      if (!raw) return;
      const all = JSON.parse(raw) as Array<{ id: string; done: boolean; dueDate?: string; text: string; dueTime?: string }>;
      const updated = all.map((r) => (r.id === remId ? { ...r, done: !r.done } : r));
      localStorage.setItem(STORAGE_REM_ITEMS, JSON.stringify(updated));
      setReminders(updated.filter((r) => Boolean(r.dueDate)));
    } catch {}
  }

  function checkEventAlerts() {
    const n = new Date();
    const td = formatIso(n);
    const nowMins = n.getHours() * 60 + n.getMinutes();
    for (const ev of userEvents()) {
      if (ev.allDay || ev.alertMins === null || ev.alertMins === undefined) continue;
      if (!occursOnDate(ev, td)) continue;
      const evMins = timeToMinutes(eventStartTime(ev));
      const triggerAt = evMins - ev.alertMins;
      const key = `${ev.id}:${td}:${ev.alertMins}`;
      if (nowMins >= triggerAt && nowMins <= evMins + 1 && !firedAlertKeys.has(key)) {
        firedAlertKeys.add(key);
        playEventChime();
        setEventAlert(ev);
        break;
      }
    }
  }

  onMount(() => {
    document.title = "Lịch";
    scheduleMiniAppReveal();
    const timer = window.setInterval(() => {
      setNow(new Date());
      checkEventAlerts();
    }, 30_000);
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_CAL_EVENTS) setUserEvents(loadUserEvents());
      if (e.key === STORAGE_CAL_CATS) setCategories(loadCategories());
      if (e.key === STORAGE_REM_ITEMS) setReminders(loadSyncedReminders());
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === "n" || e.key === "N")) {
        e.preventDefault();
        openNewEvent(formatIso(cursorDate()), 9);
      }
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("keydown", onKeyDown);
    onCleanup(() => {
      window.clearInterval(timer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("keydown", onKeyDown);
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

  const allSourceEvents = createMemo<CalEvent[]>(() => {
    const yr = cursorDate().getFullYear();
    const holidays = [...buildVnHolidays(yr - 1), ...buildVnHolidays(yr), ...buildVnHolidays(yr + 1)];
    const vis = visibleCatSet();
    return [...holidays, ...userEvents()].filter((ev) => vis.has(ev.categoryId));
  });

  function eventsForDate(iso: string): CalEvent[] {
    return allSourceEvents().filter((e) => occursOnDate(e, iso));
  }

  function remindersForDate(iso: string): SyncedReminder[] {
    if (!showReminders()) return [];
    return reminders().filter((r) => r.dueDate === iso);
  }

  const searchHits = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    if (!q) return [];
    return allSourceEvents()
      .filter((ev) => `${ev.title} ${ev.location ?? ""} ${ev.notes ?? ""}`.toLowerCase().includes(q))
      .slice(0, 8);
  });

  function shiftPeriod(delta: number) {
    const cur = new Date(cursorDate());
    if (view() === "day") cur.setDate(cur.getDate() + delta);
    else if (view() === "week") cur.setDate(cur.getDate() + delta * 7);
    else if (view() === "month") cur.setMonth(cur.getMonth() + delta);
    else cur.setFullYear(cur.getFullYear() + delta);
    setCursorDate(cur);
    setMiniMonthDate(new Date(cur.getFullYear(), cur.getMonth(), 1));
  }

  function goToday() {
    const t = new Date();
    setCursorDate(t);
    setMiniMonthDate(new Date(t.getFullYear(), t.getMonth(), 1));
  }

  function toggleCategory(id: string) {
    persistCategories(categories().map((c) => (c.id === id ? { ...c, visible: !c.visible } : c)));
  }

  function deleteCategory(id: string, e: MouseEvent) {
    e.stopPropagation();
    const remaining = categories().filter((c) => c.id !== id);
    if (remaining.length === 0) return;
    persistCategories(remaining);
    persistEvents(userEvents().map((ev) => (ev.categoryId === id ? { ...ev, categoryId: remaining[0].id } : ev)));
  }

  function saveCatModal(e: Event) {
    e.preventDefault();
    const m = catModal();
    if (!m || !m.name.trim()) return;
    persistCategories([
      ...categories(),
      { id: `cat-${Date.now()}`, name: m.name.trim(), color: m.color, visible: true },
    ]);
    setCatModal(null);
  }

  function openNewEvent(iso: string, hour = 9) {
    setEditorError("");
    setEditorEvent({
      isNew: true,
      readOnly: false,
      title: "",
      date: iso,
      allDay: false,
      startTime: hourToHHmm(hour),
      endTime: hourToHHmm(Math.min(23, hour + 1)),
      location: "",
      notes: "",
      repeat: "none",
      alertMins: 15,
      categoryId: categories()[0]?.id ?? "personal",
    });
  }

  function openEditEvent(ev: CalEvent, e?: MouseEvent) {
    e?.stopPropagation();
    setEditorError("");
    setEditorEvent({
      isNew: false,
      readOnly: Boolean(ev.isHoliday),
      id: ev.id,
      title: ev.title,
      date: ev.date,
      allDay: Boolean(ev.allDay),
      startTime: eventStartTime(ev),
      endTime: eventEndTime(ev),
      location: ev.location ?? "",
      notes: ev.notes ?? "",
      repeat: ev.repeat ?? "none",
      alertMins: ev.alertMins === undefined ? 15 : ev.alertMins,
      categoryId: ev.categoryId,
    });
  }

  function saveEditorEvent(e: Event) {
    e.preventDefault();
    const ed = editorEvent();
    if (!ed || ed.readOnly) return;
    const title = ed.title.trim();
    if (!title) {
      setEditorError("Vui lòng nhập tên sự kiện.");
      return;
    }
    if (!ed.allDay && timeToMinutes(ed.endTime) <= timeToMinutes(ed.startTime)) {
      setEditorError("Giờ kết thúc phải sau giờ bắt đầu.");
      return;
    }
    const payload: CalEvent = {
      id: ed.isNew ? `ev-${Date.now()}` : ed.id!,
      title,
      date: ed.date,
      allDay: ed.allDay,
      startTime: ed.allDay ? undefined : ed.startTime,
      endTime: ed.allDay ? undefined : ed.endTime,
      location: ed.location.trim() || undefined,
      notes: ed.notes.trim() || undefined,
      repeat: ed.repeat,
      alertMins: ed.allDay ? null : ed.alertMins,
      categoryId: ed.categoryId,
    };
    if (ed.isNew) {
      persistEvents([...userEvents(), payload]);
    } else {
      persistEvents(userEvents().map((ev) => (ev.id === payload.id ? payload : ev)));
    }
    setEditorEvent(null);
  }

  function duplicateEditorEvent() {
    const ed = editorEvent();
    if (!ed || ed.isNew || ed.readOnly) return;
    const copy: CalEvent = {
      id: `ev-${Date.now()}`,
      title: `${ed.title.trim() || "Sự kiện"} (bản sao)`,
      date: ed.date,
      allDay: ed.allDay,
      startTime: ed.allDay ? undefined : ed.startTime,
      endTime: ed.allDay ? undefined : ed.endTime,
      location: ed.location.trim() || undefined,
      notes: ed.notes.trim() || undefined,
      repeat: ed.repeat,
      alertMins: ed.allDay ? null : ed.alertMins,
      categoryId: ed.categoryId,
    };
    persistEvents([...userEvents(), copy]);
    setEditorEvent(null);
  }

  function deleteEditorEvent() {
    const ed = editorEvent();
    if (!ed || ed.isNew || ed.readOnly || !ed.id) return;
    persistEvents(userEvents().filter((ev) => ev.id !== ed.id));
    setEditorEvent(null);
  }

  // Month 6x7 cells (Sunday start)
  const monthCells = createMemo(() => {
    const cur = cursorDate();
    const y = cur.getFullYear();
    const m = cur.getMonth();
    const first = new Date(y, m, 1);
    const startDate = new Date(y, m, 1 - first.getDay());
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(startDate);
      d.setDate(startDate.getDate() + i);
      return { date: d, iso: formatIso(d), inMonth: d.getMonth() === m };
    });
  });

  // Mini month calendar for sidebar
  const miniMonthCells = createMemo(() => {
    const cur = miniMonthDate();
    const y = cur.getFullYear();
    const m = cur.getMonth();
    const firstDow = new Date(y, m, 1).getDay();
    const total = new Date(y, m + 1, 0).getDate();
    const blanks = Array.from({ length: firstDow }, () => 0);
    const nums = Array.from({ length: total }, (_, i) => i + 1);
    return [...blanks, ...nums];
  });

  // Week 7 days (Sunday..Saturday)
  const weekDays = createMemo(() => {
    const cur = new Date(cursorDate());
    const sun = new Date(cur);
    sun.setDate(cur.getDate() - cur.getDay());
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(sun);
      d.setDate(sun.getDate() + i);
      return { date: d, iso: formatIso(d), label: `${DOW_SHORT[d.getDay()]} ${d.getDate()}` };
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
    if (el.closest("button") || el.closest("input") || el.closest(".mac-traffic")) return;
    if (IS_TAURI) void getCurrentWindow().startDragging();
  }

  function renderAllDayStrip(days: Array<{ iso: string }>) {
    return (
      <div class={`cal-allday-row ${days.length === 1 ? "is-day" : "is-week"}`}>
        <div class="cal-allday-gutter">Cả ngày</div>
        <For each={days}>
          {(d) => {
            const adEvents = () => eventsForDate(d.iso).filter((e) => e.allDay || e.isHoliday);
            const adRems = () => remindersForDate(d.iso);
            return (
              <div class="cal-allday-cell">
                <For each={adEvents()}>
                  {(ev) => (
                    <button
                      class="cal-allday-pill"
                      style={{ "--ev-color": catColorMap().get(ev.categoryId) ?? "#ff453a" }}
                      onClick={(e) => openEditEvent(ev, e)}
                    >
                      {ev.title}
                    </button>
                  )}
                </For>
                <For each={adRems()}>
                  {(rm) => (
                    <button
                      class={`cal-allday-pill is-rem ${rm.done ? "is-done" : ""}`}
                      onClick={() => toggleSyncedReminder(rm.id)}
                    >
                      {rm.done ? "✓ " : "○ "}
                      {rm.text || "Lời nhắc"}
                    </button>
                  )}
                </For>
              </div>
            );
          }}
        </For>
      </div>
    );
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

      {/* Calendar Toolbar */}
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
          <div class="cal-search-wrap">
            <input
              class="cal-search-input"
              placeholder="Tìm sự kiện..."
              value={searchQuery()}
              onInput={(e) => setSearchQuery(e.currentTarget.value)}
            />
            <Show when={searchHits().length > 0}>
              <div class="cal-search-drop">
                <For each={searchHits()}>
                  {(hit) => (
                    <button
                      class="cal-search-hit"
                      onClick={() => {
                        setCursorDate(parseIso(hit.date));
                        setSearchQuery("");
                        openEditEvent(hit);
                      }}
                    >
                      <span>{hit.title}</span>
                      <span class="cal-search-date">{hit.date}</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
          <button
            class="cal-nav-btn is-add"
            title="Sự kiện mới (Ctrl+N)"
            onClick={() => openNewEvent(formatIso(cursorDate()), 9)}
          >
            +
          </button>
          <button class="cal-nav-btn" onClick={() => shiftPeriod(-1)}>‹</button>
          <button class="cal-nav-btn is-pill" onClick={goToday}>{tr("Hôm nay", "Today")}</button>
          <button class="cal-nav-btn" onClick={() => shiftPeriod(1)}>›</button>
        </div>
      </div>

      <Show when={eventAlert()}>
        {(ev) => (
          <div class="cal-alert-banner">
            <span>
              📅 <strong>{ev().title}</strong> · {eventStartTime(ev())}
              {ev().location ? ` · ${ev().location}` : ""}
            </span>
            <button class="mac-btn" onClick={() => setEventAlert(null)}>Đóng</button>
          </div>
        )}
      </Show>

      <div class="cal-body">
        {/* Left Sidebar */}
        <Show when={sidebarOpen()}>
          <aside class="cal-sidebar">
            <div class="cal-sidebar-title">{tr("Lịch", "Calendars")}</div>
            <div class="cal-cat-list">
              <For each={categories()}>
                {(cat) => (
                  <div class="cal-cat-row-wrap">
                    <button class="cal-cat-row" onClick={() => toggleCategory(cat.id)}>
                      <span
                        class={`cal-checkbox ${cat.visible ? "is-checked" : ""}`}
                        style={{ "--cat-color": cat.color }}
                      >
                        {cat.visible ? "✓" : ""}
                      </span>
                      <span style={{ flex: 1, "text-align": "left" }}>{cat.name}</span>
                    </button>
                    <Show when={!cat.builtin}>
                      <button
                        class="cal-cat-del"
                        title="Xóa lịch"
                        onClick={(e) => deleteCategory(cat.id, e)}
                      >
                        ×
                      </button>
                    </Show>
                  </div>
                )}
              </For>
              <button class="cal-cat-row" onClick={() => setShowReminders(!showReminders())}>
                <span
                  class={`cal-checkbox ${showReminders() ? "is-checked" : ""}`}
                  style={{ "--cat-color": "#64d2ff" }}
                >
                  {showReminders() ? "✓" : ""}
                </span>
                <span>Lời nhắc đã lên lịch</span>
              </button>
            </div>
            <button
              class="cal-add-cat"
              onClick={() => setCatModal({ name: "", color: CAT_COLORS[categories().length % CAT_COLORS.length] })}
            >
              <span>⊕</span>
              <span>Lịch mới</span>
            </button>

            {/* Interactive Mini-Month Calendar */}
            <div class="cal-mini-month">
              <div class="cal-mini-hdr">
                <span>
                  T{miniMonthDate().getMonth() + 1}/{miniMonthDate().getFullYear()}
                </span>
                <div style={{ display: "flex", gap: "2px" }}>
                  <button
                    class="cal-mini-nav"
                    onClick={() => setMiniMonthDate(new Date(miniMonthDate().getFullYear(), miniMonthDate().getMonth() - 1, 1))}
                  >
                    ‹
                  </button>
                  <button
                    class="cal-mini-nav"
                    onClick={() => setMiniMonthDate(new Date(miniMonthDate().getFullYear(), miniMonthDate().getMonth() + 1, 1))}
                  >
                    ›
                  </button>
                </div>
              </div>
              <div class="cal-year-mini-grid">
                <For each={DOW_MINI}>{(dw) => <span class="cal-year-dow">{dw}</span>}</For>
                <For each={miniMonthCells()}>
                  {(day) => (
                    <Show when={day > 0} fallback={<span />}>
                      {(_) => {
                        const iso = () =>
                          `${miniMonthDate().getFullYear()}-${String(
                            miniMonthDate().getMonth() + 1
                          ).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                        const isTd = () => iso() === todayKey();
                        const isSel = () => iso() === formatIso(cursorDate());
                        const hasEv = () => eventsForDate(iso()).length > 0 || remindersForDate(iso()).length > 0;
                        return (
                          <button
                            class={`cal-year-day ${isTd() ? "is-today" : ""} ${isSel() && !isTd() ? "is-selected" : ""}`}
                            onClick={() => setCursorDate(parseIso(iso()))}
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
          </aside>
        </Show>

        {/* Main Calendar Views */}
        <main class="cal-content">
          <Switch>
            {/* ================= DAY VIEW ================= */}
            <Match when={view() === "day"}>
              {(_) => {
                const iso = () => formatIso(cursorDate());
                const isTd = () => iso() === todayKey();
                const timedLayout = createMemo(() =>
                  layoutTimedEvents(eventsForDate(iso()).filter((e) => !e.allDay && !e.isHoliday))
                );
                return (
                  <>
                    <div class="cal-timeline-hdr is-day">
                      <div />
                      <div class={`cal-col-day-label is-day-right ${isTd() ? "is-today" : ""}`}>
                        {`${DOW_SHORT[cursorDate().getDay()]} ${cursorDate().getDate()}`}
                      </div>
                    </div>
                    {renderAllDayStrip([{ iso: iso() }])}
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
                              <div class="cal-hour-slot" onDblClick={() => openNewEvent(iso(), h)} />
                            )}
                          </For>
                          <Show when={isTd()}>
                            <div class="cal-now-line" style={{ top: `${nowTopPx()}px` }}>
                              <span class="cal-now-dot" />
                            </div>
                          </Show>
                          <For each={timedLayout()}>
                            {(it) => (
                              <button
                                class="cal-event-block"
                                style={{
                                  top: `${it.top}px`,
                                  height: `${it.height}px`,
                                  left: `calc(${(it.col / it.cols) * 100}% + 3px)`,
                                  width: `calc(${(1 / it.cols) * 100}% - 6px)`,
                                  "--ev-color": catColorMap().get(it.ev.categoryId) ?? "#0a84ff",
                                }}
                                onClick={(e) => openEditEvent(it.ev, e)}
                              >
                                <div class="cal-ev-title">{it.ev.title}</div>
                                <div class="cal-ev-sub">
                                  {eventStartTime(it.ev)}–{eventEndTime(it.ev)}
                                  {it.ev.location ? ` · ${it.ev.location}` : ""}
                                </div>
                              </button>
                            )}
                          </For>
                        </div>
                      </div>
                    </div>
                  </>
                );
              }}
            </Match>

            {/* ================= WEEK VIEW ================= */}
            <Match when={view() === "week"}>
              <>
                <div class="cal-timeline-hdr is-week">
                  <div />
                  <For each={weekDays()}>
                    {(d) => (
                      <div class={`cal-col-day-label ${d.iso === todayKey() ? "is-today" : ""}`}>
                        {d.label}
                      </div>
                    )}
                  </For>
                </div>
                {renderAllDayStrip(weekDays())}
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
                      {(d) => {
                        const timedLayout = createMemo(() =>
                          layoutTimedEvents(eventsForDate(d.iso).filter((e) => !e.allDay && !e.isHoliday))
                        );
                        return (
                          <div class="cal-day-col">
                            <For each={HOURS}>
                              {(h) => (
                                <div class="cal-hour-slot" onDblClick={() => openNewEvent(d.iso, h)} />
                              )}
                            </For>
                            <Show when={d.iso === todayKey()}>
                              <div class="cal-now-line" style={{ top: `${nowTopPx()}px` }}>
                                <span class="cal-now-dot" />
                              </div>
                            </Show>
                            <For each={timedLayout()}>
                              {(it) => (
                                <button
                                  class="cal-event-block"
                                  style={{
                                    top: `${it.top}px`,
                                    height: `${it.height}px`,
                                    left: `calc(${(it.col / it.cols) * 100}% + 2px)`,
                                    width: `calc(${(1 / it.cols) * 100}% - 4px)`,
                                    "--ev-color": catColorMap().get(it.ev.categoryId) ?? "#0a84ff",
                                  }}
                                  onClick={(e) => openEditEvent(it.ev, e)}
                                >
                                  <div class="cal-ev-title">{it.ev.title}</div>
                                  <div class="cal-ev-sub">{eventStartTime(it.ev)}</div>
                                </button>
                              )}
                            </For>
                          </div>
                        );
                      }}
                    </For>
                  </div>
                </div>
              </>
            </Match>

            {/* ================= MONTH VIEW ================= */}
            <Match when={view() === "month"}>
              <>
                <div class="cal-month-dow-row">
                  <For each={DOW_SHORT}>{(d) => <div class="cal-month-dow">{d}</div>}</For>
                </div>
                <div class="cal-month-grid">
                  <For each={monthCells()}>
                    {(cell) => {
                      const isTd = () => cell.iso === todayKey();
                      const isSel = () => cell.iso === formatIso(cursorDate());
                      const dayEvents = () => eventsForDate(cell.iso);
                      const dayRems = () => remindersForDate(cell.iso);
                      const totalCount = () => dayEvents().length + dayRems().length;
                      const dayNumLabel = () =>
                        cell.date.getDate() === 1
                          ? `1 thg ${cell.date.getMonth() + 1}`
                          : String(cell.date.getDate());
                      return (
                        <div
                          class={`cal-month-cell ${isTd() ? "is-today" : ""} ${
                            isSel() && !isTd() ? "is-selected" : ""
                          } ${!cell.inMonth ? "is-outside" : ""}`}
                          onClick={() => setCursorDate(cell.date)}
                          onDblClick={() => openNewEvent(cell.iso, 9)}
                        >
                          <div class="cal-month-num-row">
                            <span class={`cal-month-num ${isTd() ? "is-today-pill" : ""}`}>
                              {dayNumLabel()}
                            </span>
                          </div>
                          <For each={dayEvents().slice(0, 3)}>
                            {(ev) => (
                              <button
                                class="cal-month-event"
                                style={{
                                  "--ev-color": catColorMap().get(ev.categoryId) ?? "#ff453a",
                                }}
                                onClick={(e) => openEditEvent(ev, e)}
                              >
                                <Show when={!ev.allDay && !ev.isHoliday}>
                                  <span class="cal-me-time">{eventStartTime(ev)} </span>
                                </Show>
                                {ev.title}
                              </button>
                            )}
                          </For>
                          <Show when={dayEvents().length < 3}>
                            <For each={dayRems().slice(0, 3 - dayEvents().length)}>
                              {(rm) => (
                                <button
                                  class={`cal-month-event is-rem ${rm.done ? "is-done" : ""}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleSyncedReminder(rm.id);
                                  }}
                                >
                                  {rm.done ? "✓ " : "○ "}
                                  {rm.text || "Lời nhắc"}
                                </button>
                              )}
                            </For>
                          </Show>
                          <Show when={totalCount() > 3}>
                            <button
                              class="cal-month-more"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDayPopoverIso(cell.iso);
                              }}
                            >
                              +{totalCount() - 3} khác
                            </button>
                          </Show>
                        </div>
                      );
                    }}
                  </For>
                </div>
              </>
            </Match>

            {/* ================= YEAR VIEW ================= */}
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
                        <div class={`cal-year-month-title ${isCurMonth() ? "is-current" : ""}`}>
                          Tháng {monthIdx + 1}
                        </div>
                        <div class="cal-year-mini-grid">
                          <For each={DOW_MINI}>{(dw) => <span class="cal-year-dow">{dw}</span>}</For>
                          <For each={days()}>
                            {(day) => (
                              <Show when={day > 0} fallback={<span />}>
                                {(_) => {
                                  const iso = () =>
                                    `${yr()}-${String(monthIdx + 1).padStart(2, "0")}-${String(
                                      day
                                    ).padStart(2, "0")}`;
                                  const isTd = () => iso() === todayKey();
                                  const hasEv = () =>
                                    eventsForDate(iso()).length > 0 || remindersForDate(iso()).length > 0;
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

      {/* Day Overflow Modal */}
      <Show when={dayPopoverIso()}>
        {(iso) => (
          <div class="cal-modal-backdrop" onClick={() => setDayPopoverIso(null)}>
            <div class="cal-modal" onClick={(e) => e.stopPropagation()}>
              <div class="cal-modal-title">Ngày {iso()}</div>
              <div class="cal-day-pop-list">
                <For each={eventsForDate(iso())}>
                  {(ev) => (
                    <button
                      class="cal-month-event"
                      style={{ "--ev-color": catColorMap().get(ev.categoryId) ?? "#0a84ff" }}
                      onClick={() => {
                        setDayPopoverIso(null);
                        openEditEvent(ev);
                      }}
                    >
                      {ev.allDay || ev.isHoliday ? "" : `${eventStartTime(ev)} `}
                      {ev.title}
                    </button>
                  )}
                </For>
                <For each={remindersForDate(iso())}>
                  {(rm) => (
                    <button
                      class={`cal-month-event is-rem ${rm.done ? "is-done" : ""}`}
                      onClick={() => toggleSyncedReminder(rm.id)}
                    >
                      {rm.done ? "✓ " : "○ "}
                      {rm.text || "Lời nhắc"}
                    </button>
                  )}
                </For>
              </div>
              <div class="cal-modal-actions">
                <button class="mac-btn" onClick={() => setDayPopoverIso(null)}>Đóng</button>
                <button
                  class="mac-btn accent"
                  onClick={() => {
                    const d = iso();
                    setDayPopoverIso(null);
                    openNewEvent(d, 9);
                  }}
                >
                  + Thêm sự kiện
                </button>
              </div>
            </div>
          </div>
        )}
      </Show>

      {/* Full Event Inspector / Editor Modal */}
      <Show when={editorEvent()}>
        {(ed) => (
          <div class="cal-modal-backdrop" onClick={() => setEditorEvent(null)}>
            <form class="cal-modal is-wide" onClick={(e) => e.stopPropagation()} onSubmit={saveEditorEvent}>
              <div class="cal-modal-title">
                {ed().readOnly ? "Chi tiết ngày lễ" : ed().isNew ? "Sự kiện mới" : "Chỉnh sửa sự kiện"}
              </div>
              <input
                class="cal-modal-input"
                placeholder="Tên sự kiện..."
                value={ed().title}
                disabled={ed().readOnly}
                onInput={(e) => setEditorEvent({ ...ed(), title: e.currentTarget.value })}
                autofocus
              />
              <input
                class="cal-modal-input"
                placeholder="Địa điểm (tùy chọn)"
                value={ed().location}
                disabled={ed().readOnly}
                onInput={(e) => setEditorEvent({ ...ed(), location: e.currentTarget.value })}
              />
              <div class="cal-form-grid">
                <label class="cal-form-field">
                  <span>Ngày</span>
                  <input
                    type="date"
                    class="cal-modal-input"
                    value={ed().date}
                    disabled={ed().readOnly}
                    onInput={(e) => setEditorEvent({ ...ed(), date: e.currentTarget.value })}
                  />
                </label>
                <label class="cal-form-field">
                  <span>Lịch</span>
                  <select
                    class="cal-modal-input"
                    value={ed().categoryId}
                    disabled={ed().readOnly}
                    onChange={(e) => setEditorEvent({ ...ed(), categoryId: e.currentTarget.value })}
                  >
                    <For each={categories()}>
                      {(c) => (
                        <option value={c.id} style={{ background: "#242529" }}>
                          {c.name}
                        </option>
                      )}
                    </For>
                  </select>
                </label>
              </div>
              <label class="cal-check-line">
                <input
                  type="checkbox"
                  checked={ed().allDay}
                  disabled={ed().readOnly}
                  onChange={(e) => setEditorEvent({ ...ed(), allDay: e.currentTarget.checked })}
                />
                <span>Sự kiện cả ngày</span>
              </label>
              <Show when={!ed().allDay}>
                <div class="cal-form-grid">
                  <label class="cal-form-field">
                    <span>Bắt đầu</span>
                    <input
                      type="time"
                      class="cal-modal-input"
                      value={ed().startTime}
                      disabled={ed().readOnly}
                      onInput={(e) => setEditorEvent({ ...ed(), startTime: e.currentTarget.value })}
                    />
                  </label>
                  <label class="cal-form-field">
                    <span>Kết thúc</span>
                    <input
                      type="time"
                      class="cal-modal-input"
                      value={ed().endTime}
                      disabled={ed().readOnly}
                      onInput={(e) => setEditorEvent({ ...ed(), endTime: e.currentTarget.value })}
                    />
                  </label>
                </div>
              </Show>
              <Show when={!ed().readOnly}>
                <div class="cal-form-grid">
                  <label class="cal-form-field">
                    <span>Lặp lại</span>
                    <select
                      class="cal-modal-input"
                      value={ed().repeat}
                      onChange={(e) => setEditorEvent({ ...ed(), repeat: e.currentTarget.value as RepeatKind })}
                    >
                      <option value="none" style={{ background: "#242529" }}>Không</option>
                      <option value="daily" style={{ background: "#242529" }}>Hàng ngày</option>
                      <option value="weekly" style={{ background: "#242529" }}>Hàng tuần</option>
                      <option value="monthly" style={{ background: "#242529" }}>Hàng tháng</option>
                      <option value="yearly" style={{ background: "#242529" }}>Hàng năm</option>
                    </select>
                  </label>
                  <Show when={!ed().allDay}>
                    <label class="cal-form-field">
                      <span>Cảnh báo</span>
                      <select
                        class="cal-modal-input"
                        value={ed().alertMins === null ? "none" : String(ed().alertMins)}
                        onChange={(e) =>
                          setEditorEvent({
                            ...ed(),
                            alertMins: e.currentTarget.value === "none" ? null : Number(e.currentTarget.value),
                          })
                        }
                      >
                        <option value="none" style={{ background: "#242529" }}>Không</option>
                        <option value="0" style={{ background: "#242529" }}>Đúng giờ</option>
                        <option value="5" style={{ background: "#242529" }}>5 phút trước</option>
                        <option value="15" style={{ background: "#242529" }}>15 phút trước</option>
                        <option value="30" style={{ background: "#242529" }}>30 phút trước</option>
                        <option value="60" style={{ background: "#242529" }}>1 giờ trước</option>
                      </select>
                    </label>
                  </Show>
                </div>
                <textarea
                  class="cal-modal-input cal-modal-notes"
                  placeholder="Ghi chú..."
                  value={ed().notes}
                  onInput={(e) => setEditorEvent({ ...ed(), notes: e.currentTarget.value })}
                />
              </Show>
              <Show when={editorError()}>
                <div class="cal-form-error">{editorError()}</div>
              </Show>
              <div class="cal-modal-actions" style={{ "justify-content": "space-between" }}>
                <div style={{ display: "flex", gap: "6px" }}>
                  <Show when={!ed().isNew && !ed().readOnly}>
                    <button type="button" class="mac-btn is-danger" onClick={deleteEditorEvent}>
                      Xóa
                    </button>
                    <button type="button" class="mac-btn" onClick={duplicateEditorEvent}>
                      Nhân bản
                    </button>
                  </Show>
                </div>
                <div style={{ display: "flex", gap: "8px" }}>
                  <button type="button" class="mac-btn" onClick={() => setEditorEvent(null)}>
                    {ed().readOnly ? "Đóng" : "Hủy"}
                  </button>
                  <Show when={!ed().readOnly}>
                    <button type="submit" class="mac-btn accent">Lưu</button>
                  </Show>
                </div>
              </div>
            </form>
          </div>
        )}
      </Show>

      {/* Add Calendar Category Modal */}
      <Show when={catModal()}>
        {(cm) => (
          <div class="cal-modal-backdrop" onClick={() => setCatModal(null)}>
            <form class="cal-modal" onClick={(e) => e.stopPropagation()} onSubmit={saveCatModal}>
              <div class="cal-modal-title">Tạo lịch mới</div>
              <input
                class="cal-modal-input"
                placeholder="Tên lịch..."
                value={cm().name}
                onInput={(e) => setCatModal({ ...cm(), name: e.currentTarget.value })}
                autofocus
              />
              <div class="cal-swatch-row">
                <For each={CAT_COLORS}>
                  {(col) => (
                    <button
                      type="button"
                      class={`cal-swatch ${cm().color === col ? "is-selected" : ""}`}
                      style={{ background: col }}
                      onClick={() => setCatModal({ ...cm(), color: col })}
                    />
                  )}
                </For>
              </div>
              <div class="cal-modal-actions">
                <button type="button" class="mac-btn" onClick={() => setCatModal(null)}>Hủy</button>
                <button type="submit" class="mac-btn accent">Tạo</button>
              </div>
            </form>
          </div>
        )}
      </Show>
    </div>
  );
}
