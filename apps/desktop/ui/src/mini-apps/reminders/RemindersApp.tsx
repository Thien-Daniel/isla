import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { tr } from "../../i18n";
import { scheduleMiniAppReveal } from "../miniAppReady";
import "./reminders.css";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export const STORAGE_REM_ITEMS = "isla.reminders.items.v2";
export const STORAGE_REM_LISTS = "isla.reminders.lists.v2";

type SmartFilter = "today" | "scheduled" | "all" | "flagged" | "completed";
type SortMode = "manual" | "due" | "priority" | "title";
type PriorityLevel = "none" | "low" | "medium" | "high";
type RepeatMode = "none" | "daily" | "weekly" | "monthly";

interface ReminderSubtask {
  id: string;
  text: string;
  done: boolean;
}

interface ReminderListDef {
  id: string;
  name: string;
  color: string;
  icon?: string;
}

interface ReminderTask {
  id: string;
  listId: string;
  text: string;
  notes?: string;
  done: boolean;
  flagged: boolean;
  dueDate?: string; // YYYY-MM-DD
  dueTime?: string; // HH:mm
  priority?: PriorityLevel;
  repeat?: RepeatMode;
  subtasks?: ReminderSubtask[];
  completedAt?: number;
  notifiedAt?: number;
}

const LIST_COLORS = [
  "#0a84ff",
  "#ff453a",
  "#ff9f0a",
  "#ffd60a",
  "#30d158",
  "#64d2ff",
  "#bf5af2",
  "#ff375f",
];
const LIST_ICONS = ["≡", "★", "♡", "⌂", "⚡", "✎", "⚑", "✓"];

function isoForOffset(days: number, fromIso?: string): string {
  const base = fromIso ? new Date(`${fromIso}T12:00:00`) : new Date();
  base.setDate(base.getDate() + days);
  return `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, "0")}-${String(
    base.getDate()
  ).padStart(2, "0")}`;
}

function nextRepeatDate(fromIso: string, repeat: RepeatMode): string {
  const d = new Date(`${fromIso}T12:00:00`);
  if (repeat === "daily") d.setDate(d.getDate() + 1);
  else if (repeat === "weekly") d.setDate(d.getDate() + 7);
  else if (repeat === "monthly") d.setMonth(d.getMonth() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function todayIso(): string {
  return isoForOffset(0);
}

function weekendIso(): string {
  const d = new Date();
  const dow = d.getDay();
  const delta = dow === 6 ? 7 : 6 - dow;
  return isoForOffset(delta);
}

function currentHHmm(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function addMinutesToHHmm(hhmm: string, mins: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const total = (h * 60 + m + mins) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function formatDueBadge(date?: string, time?: string): string {
  if (!date) return "";
  const td = todayIso();
  const tm = isoForOffset(1);
  const yest = isoForOffset(-1);
  let label = date;
  if (date === td) label = "Hôm nay";
  else if (date === tm) label = "Ngày mai";
  else if (date === yest) label = "Hôm qua";
  else {
    const parts = date.split("-");
    if (parts.length === 3) label = `${Number(parts[2])}/${Number(parts[1])}`;
  }
  return time ? `${label} · ${time}` : label;
}

function priorityPrefix(p?: PriorityLevel): string {
  if (p === "high") return "!!!";
  if (p === "medium") return "!!";
  if (p === "low") return "!";
  return "";
}

function priorityRank(p?: PriorityLevel): number {
  if (p === "high") return 3;
  if (p === "medium") return 2;
  if (p === "low") return 1;
  return 0;
}

function playReminderChime() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1174, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.48);
  } catch {}
}

function loadLists(): ReminderListDef[] {
  try {
    const raw = localStorage.getItem(STORAGE_REM_LISTS);
    if (raw) {
      const parsed = JSON.parse(raw) as ReminderListDef[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return [{ id: "default", name: "Lời nhắc", color: "#0a84ff", icon: "≡" }];
}

function loadTasks(): ReminderTask[] {
  try {
    const raw = localStorage.getItem(STORAGE_REM_ITEMS);
    if (raw) {
      const parsed = JSON.parse(raw) as ReminderTask[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

export function RemindersApp() {
  const [lists, setLists] = createSignal<ReminderListDef[]>(loadLists());
  const [tasks, setTasks] = createSignal<ReminderTask[]>(loadTasks());
  const [activeView, setActiveView] = createSignal<string>("list:default");
  const [showCompleted, setShowCompleted] = createSignal<boolean>(false);
  const [sortMode, setSortMode] = createSignal<SortMode>("manual");
  const [searchQuery, setSearchQuery] = createSignal<string>("");
  const [expandedTaskId, setExpandedTaskId] = createSignal<string | null>(null);
  const [subtaskDraft, setSubtaskDraft] = createSignal<string>("");

  // List Create / Edit Modal
  const [listModal, setListModal] = createSignal<{
    mode: "create" | "edit";
    id?: string;
    name: string;
    color: string;
    icon: string;
  } | null>(null);
  const [listMenuOpen, setListMenuOpen] = createSignal<boolean>(false);

  // Live due-time alert banner
  const [dueAlertTask, setDueAlertTask] = createSignal<ReminderTask | null>(null);

  function persistTasks(next: ReminderTask[]) {
    setTasks(next);
    try {
      localStorage.setItem(STORAGE_REM_ITEMS, JSON.stringify(next));
    } catch {}
  }

  function persistLists(next: ReminderListDef[]) {
    setLists(next);
    try {
      localStorage.setItem(STORAGE_REM_LISTS, JSON.stringify(next));
    } catch {}
  }

  function checkDueAlerts() {
    const td = todayIso();
    const nowTime = currentHHmm();
    const due = tasks().find(
      (t) =>
        !t.done &&
        t.dueDate === td &&
        t.dueTime &&
        t.dueTime <= nowTime &&
        !t.notifiedAt
    );
    if (due) {
      playReminderChime();
      setDueAlertTask(due);
      persistTasks(
        tasks().map((t) => (t.id === due.id ? { ...t, notifiedAt: Date.now() } : t))
      );
    }
  }

  onMount(() => {
    document.title = "Lời nhắc";
    scheduleMiniAppReveal();
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_REM_ITEMS) setTasks(loadTasks());
      if (e.key === STORAGE_REM_LISTS) setLists(loadLists());
    };
    window.addEventListener("storage", onStorage);
    const alertTimer = window.setInterval(checkDueAlerts, 30_000);
    onCleanup(() => {
      window.removeEventListener("storage", onStorage);
      window.clearInterval(alertTimer);
    });
  });

  const counts = createMemo(() => {
    const t = tasks();
    const td = todayIso();
    return {
      today: t.filter((x) => !x.done && x.dueDate && x.dueDate <= td).length,
      scheduled: t.filter((x) => !x.done && Boolean(x.dueDate)).length,
      all: t.filter((x) => !x.done).length,
      flagged: t.filter((x) => !x.done && x.flagged).length,
      completed: t.filter((x) => x.done).length,
    };
  });

  const activeCustomList = createMemo<ReminderListDef | null>(() => {
    const v = activeView();
    if (!v.startsWith("list:")) return null;
    const id = v.replace("list:", "");
    return lists().find((l) => l.id === id) ?? null;
  });

  const viewMeta = createMemo<{ title: string; color: string }>(() => {
    const v = activeView();
    if (v === "smart:today") return { title: tr("Hôm nay", "Today"), color: "#0a84ff" };
    if (v === "smart:scheduled") return { title: tr("Đã lên lịch", "Scheduled"), color: "#ff453a" };
    if (v === "smart:all") return { title: tr("Tất cả", "All"), color: "#98989f" };
    if (v === "smart:flagged") return { title: tr("Được gắn cờ", "Flagged"), color: "#ff9f0a" };
    if (v === "smart:completed") return { title: tr("Đã hoàn tất", "Completed"), color: "#8e8e93" };
    const found = activeCustomList();
    return {
      title: found?.id === "default" ? tr("Lời nhắc", "Reminders") : (found?.name ?? tr("Lời nhắc", "Reminders")),
      color: found?.color ?? "#0a84ff",
    };
  });

  function sortTasks(arr: ReminderTask[]): ReminderTask[] {
    const mode = sortMode();
    if (mode === "manual") return arr;
    return [...arr].sort((a, b) => {
      if (mode === "priority") {
        return priorityRank(b.priority) - priorityRank(a.priority);
      }
      if (mode === "title") {
        return (a.text || "").localeCompare(b.text || "", "vi");
      }
      // due
      const da = `${a.dueDate ?? "9999-99-99"} ${a.dueTime ?? "23:59"}`;
      const db = `${b.dueDate ?? "9999-99-99"} ${b.dueTime ?? "23:59"}`;
      return da.localeCompare(db);
    });
  }

  const filteredTasks = createMemo(() => {
    const v = activeView();
    const td = todayIso();
    const q = searchQuery().trim().toLowerCase();
    const base = tasks().filter((x) => {
      if (q) {
        const hay = `${x.text} ${x.notes ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (v === "smart:completed") return x.done;
      if (!showCompleted() && x.done) return false;
      if (v === "smart:today") return Boolean(x.dueDate && x.dueDate <= td);
      if (v === "smart:scheduled") return Boolean(x.dueDate);
      if (v === "smart:all") return true;
      if (v === "smart:flagged") return x.flagged;
      const listId = v.replace("list:", "");
      return x.listId === listId;
    });
    return sortTasks(base);
  });

  const scheduledGroups = createMemo(() => {
    const td = todayIso();
    const tm = isoForOffset(1);
    const arr = filteredTasks();
    const groups = [
      { key: "overdue", label: "Quá hạn", color: "#ff453a", items: arr.filter((t) => t.dueDate && t.dueDate < td) },
      { key: "today", label: "Hôm nay", color: "#0a84ff", items: arr.filter((t) => t.dueDate === td) },
      { key: "tomorrow", label: "Ngày mai", color: "#ff9f0a", items: arr.filter((t) => t.dueDate === tm) },
      { key: "upcoming", label: "Sắp tới", color: "#8e8e93", items: arr.filter((t) => t.dueDate && t.dueDate > tm) },
    ];
    return groups.filter((g) => g.items.length > 0);
  });

  function addNewTask(defaultDue?: string) {
    const v = activeView();
    const listId = v.startsWith("list:") ? v.replace("list:", "") : lists()[0]?.id ?? "default";
    const task: ReminderTask = {
      id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      listId,
      text: "",
      done: false,
      flagged: v === "smart:flagged",
      dueDate: defaultDue ?? (v === "smart:today" || v === "smart:scheduled" ? todayIso() : undefined),
      priority: "none",
      repeat: "none",
      subtasks: [],
    };
    persistTasks([...tasks(), task]);
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLInputElement>(`[data-rem-id="${task.id}"]`);
      el?.focus();
    });
  }

  function updateTask(id: string, patch: Partial<ReminderTask>) {
    persistTasks(tasks().map((x) => (x.id === id ? { ...x, ...patch } : x)));
  }

  function toggleTaskDone(task: ReminderTask) {
    const nextDone = !task.done;
    const updated = tasks().map((x) =>
      x.id === task.id
        ? { ...x, done: nextDone, completedAt: nextDone ? Date.now() : undefined }
        : x
    );
    // Recurring task: auto-create next occurrence when completed
    if (nextDone && task.repeat && task.repeat !== "none") {
      const baseDate = task.dueDate ?? todayIso();
      const nextDate = nextRepeatDate(baseDate, task.repeat);
      const nextTask: ReminderTask = {
        ...task,
        id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        done: false,
        completedAt: undefined,
        notifiedAt: undefined,
        dueDate: nextDate,
        subtasks: (task.subtasks ?? []).map((st) => ({ ...st, done: false })),
      };
      persistTasks([...updated, nextTask]);
      return;
    }
    persistTasks(updated);
  }

  function removeTask(id: string) {
    persistTasks(tasks().filter((x) => x.id !== id));
    if (expandedTaskId() === id) setExpandedTaskId(null);
  }

  function clearCompleted() {
    persistTasks(tasks().filter((x) => !x.done));
  }

  function addSubtask(task: ReminderTask) {
    const txt = subtaskDraft().trim();
    if (!txt) return;
    const nextSubs = [
      ...(task.subtasks ?? []),
      { id: `sub-${Date.now()}`, text: txt, done: false },
    ];
    updateTask(task.id, { subtasks: nextSubs });
    setSubtaskDraft("");
  }

  function toggleSubtask(task: ReminderTask, subId: string) {
    const nextSubs = (task.subtasks ?? []).map((s) =>
      s.id === subId ? { ...s, done: !s.done } : s
    );
    updateTask(task.id, { subtasks: nextSubs });
  }

  function removeSubtask(task: ReminderTask, subId: string) {
    const nextSubs = (task.subtasks ?? []).filter((s) => s.id !== subId);
    updateTask(task.id, { subtasks: nextSubs });
  }

  function saveListModal(e: Event) {
    e.preventDefault();
    const m = listModal();
    if (!m || !m.name.trim()) return;
    if (m.mode === "create") {
      const created: ReminderListDef = {
        id: `list-${Date.now()}`,
        name: m.name.trim(),
        color: m.color,
        icon: m.icon,
      };
      persistLists([...lists(), created]);
      setActiveView(`list:${created.id}`);
    } else if (m.id) {
      persistLists(
        lists().map((l) =>
          l.id === m.id ? { ...l, name: m.name.trim(), color: m.color, icon: m.icon } : l
        )
      );
    }
    setListModal(null);
  }

  function deleteActiveList() {
    const cur = activeCustomList();
    if (!cur || cur.id === "default" || lists().length <= 1) return;
    persistLists(lists().filter((l) => l.id !== cur.id));
    persistTasks(tasks().filter((t) => t.listId !== cur.id));
    setActiveView("list:default");
    setListMenuOpen(false);
  }

  function snoozeAlert15() {
    const t = dueAlertTask();
    if (!t) return;
    updateTask(t.id, {
      dueDate: todayIso(),
      dueTime: addMinutesToHHmm(currentHHmm(), 15),
      notifiedAt: undefined,
    });
    setDueAlertTask(null);
  }

  function completeAlertTask() {
    const t = dueAlertTask();
    if (!t) return;
    toggleTaskDone(t);
    setDueAlertTask(null);
  }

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
    if (el.closest("button") || el.closest("input") || el.closest("select") || el.closest(".mac-traffic")) return;
    if (IS_TAURI) void getCurrentWindow().startDragging();
  }

  const smartCards: Array<{ id: SmartFilter; vi: string; en: string; color: string; glyph: string }> = [
    { id: "today", vi: "Hôm nay", en: "Today", color: "#0a84ff", glyph: "📅" },
    { id: "scheduled", vi: "Đã lên lịch", en: "Scheduled", color: "#ff453a", glyph: "🗓" },
    { id: "all", vi: "Tất cả", en: "All", color: "#5e6068", glyph: "≡" },
    { id: "flagged", vi: "Được gắn cờ", en: "Flagged", color: "#ff9f0a", glyph: "⚑" },
    { id: "completed", vi: "Đã hoàn tất", en: "Completed", color: "#6e7077", glyph: "✓" },
  ];

  function renderTaskRow(item: ReminderTask) {
    const td = todayIso();
    const isOverdue = () => Boolean(!item.done && item.dueDate && item.dueDate < td);
    const isExpanded = () => expandedTaskId() === item.id;
    const subCount = () => item.subtasks?.length ?? 0;
    const subDone = () => (item.subtasks ?? []).filter((s) => s.done).length;
    const prio = () => priorityPrefix(item.priority);

    return (
      <div class={`rem-item-wrap ${isExpanded() ? "is-expanded" : ""}`}>
        <div class="rem-item-row">
          <button
            class={`rem-circle-check ${item.done ? "is-done" : ""}`}
            style={{ "border-color": item.done ? viewMeta().color : undefined, background: item.done ? viewMeta().color : undefined }}
            onClick={() => toggleTaskDone(item)}
          >
            {item.done ? "✓" : ""}
          </button>
          <div class="rem-item-content">
            <div class="rem-item-main-col">
              <div class="rem-item-title-line">
                <Show when={prio()}>
                  <span class="rem-prio-tag" style={{ color: viewMeta().color }}>
                    {prio()}
                  </span>
                </Show>
                <input
                  data-rem-id={item.id}
                  class={`rem-item-input ${item.done ? "is-done" : ""}`}
                  placeholder="Nhập lời nhắc..."
                  value={item.text}
                  onInput={(e) => updateTask(item.id, { text: e.currentTarget.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addNewTask();
                    }
                  }}
                />
              </div>
              <Show when={item.notes || item.dueDate || (item.repeat && item.repeat !== "none") || subCount() > 0}>
                <div class="rem-item-meta">
                  <Show when={item.notes}>
                    <span class="rem-meta-note">{item.notes}</span>
                  </Show>
                  <Show when={item.dueDate}>
                    <span class={`rem-meta-due ${isOverdue() ? "is-overdue" : ""}`}>
                      {formatDueBadge(item.dueDate, item.dueTime)}
                    </span>
                  </Show>
                  <Show when={item.repeat && item.repeat !== "none"}>
                    <span class="rem-meta-chip" title="Lặp lại">
                      ↻ {item.repeat === "daily" ? "Ngày" : item.repeat === "weekly" ? "Tuần" : "Tháng"}
                    </span>
                  </Show>
                  <Show when={subCount() > 0}>
                    <span class="rem-meta-chip">
                      {subDone()}/{subCount()} việc con
                    </span>
                  </Show>
                </div>
              </Show>
            </div>

            <div class={`rem-row-actions ${item.flagged || isExpanded() ? "has-badge" : ""}`}>
              <button
                class={`rem-mini-tag ${isExpanded() ? "is-today" : ""}`}
                title="Chi tiết"
                onClick={() => {
                  setExpandedTaskId(isExpanded() ? null : item.id);
                  setSubtaskDraft("");
                }}
              >
                ⓘ
              </button>
              <button
                class={`rem-mini-tag ${item.flagged ? "is-flagged" : ""}`}
                title="Gắn cờ"
                onClick={() => updateTask(item.id, { flagged: !item.flagged })}
              >
                ⚑
              </button>
              <button
                class="rem-mini-tag"
                title="Xóa"
                onClick={() => removeTask(item.id)}
              >
                ×
              </button>
            </div>
          </div>
        </div>

        {/* Inline Apple Inspector */}
        <Show when={isExpanded()}>
          <div class="rem-inspector">
            <input
              class="rem-insp-input"
              placeholder="Ghi chú chi tiết..."
              value={item.notes ?? ""}
              onInput={(e) => updateTask(item.id, { notes: e.currentTarget.value })}
            />
            <div class="rem-insp-row">
              <span class="rem-insp-label">Ngày hạn</span>
              <div class="rem-insp-chips">
                <button class="rem-chip" onClick={() => updateTask(item.id, { dueDate: todayIso(), notifiedAt: undefined })}>Hôm nay</button>
                <button class="rem-chip" onClick={() => updateTask(item.id, { dueDate: isoForOffset(1), notifiedAt: undefined })}>Ngày mai</button>
                <button class="rem-chip" onClick={() => updateTask(item.id, { dueDate: weekendIso(), notifiedAt: undefined })}>Cuối tuần</button>
                <Show when={item.dueDate}>
                  <button class="rem-chip is-clear" onClick={() => updateTask(item.id, { dueDate: undefined, dueTime: undefined, notifiedAt: undefined })}>Xóa</button>
                </Show>
              </div>
            </div>
            <div class="rem-insp-grid">
              <label class="rem-insp-field">
                <span>Ngày</span>
                <input
                  type="date"
                  class="rem-insp-input"
                  value={item.dueDate ?? ""}
                  onInput={(e) => updateTask(item.id, { dueDate: e.currentTarget.value || undefined, notifiedAt: undefined })}
                />
              </label>
              <label class="rem-insp-field">
                <span>Giờ</span>
                <input
                  type="time"
                  class="rem-insp-input"
                  value={item.dueTime ?? ""}
                  onInput={(e) => updateTask(item.id, { dueTime: e.currentTarget.value || undefined, notifiedAt: undefined })}
                />
              </label>
              <label class="rem-insp-field">
                <span>Lặp lại</span>
                <select
                  class="rem-insp-input"
                  value={item.repeat ?? "none"}
                  onChange={(e) => updateTask(item.id, { repeat: e.currentTarget.value as RepeatMode })}
                >
                  <option value="none">Không</option>
                  <option value="daily">Hàng ngày</option>
                  <option value="weekly">Hàng tuần</option>
                  <option value="monthly">Hàng tháng</option>
                </select>
              </label>
              <label class="rem-insp-field">
                <span>Ưu tiên</span>
                <select
                  class="rem-insp-input"
                  value={item.priority ?? "none"}
                  onChange={(e) => updateTask(item.id, { priority: e.currentTarget.value as PriorityLevel })}
                >
                  <option value="none">Không</option>
                  <option value="low">Thấp (!)</option>
                  <option value="medium">Trung bình (!!)</option>
                  <option value="high">Cao (!!!)</option>
                </select>
              </label>
              <label class="rem-insp-field">
                <span>Danh sách</span>
                <select
                  class="rem-insp-input"
                  value={item.listId}
                  onChange={(e) => updateTask(item.id, { listId: e.currentTarget.value })}
                >
                  <For each={lists()}>
                    {(l) => <option value={l.id}>{l.name}</option>}
                  </For>
                </select>
              </label>
            </div>

            <div class="rem-subtasks-box">
              <div class="rem-insp-label">Nhiệm vụ con</div>
              <For each={item.subtasks ?? []}>
                {(st) => (
                  <div class="rem-subtask-row">
                    <button
                      class={`rem-sub-check ${st.done ? "is-done" : ""}`}
                      onClick={() => toggleSubtask(item, st.id)}
                    >
                      {st.done ? "✓" : ""}
                    </button>
                    <span class={`rem-sub-text ${st.done ? "is-done" : ""}`}>{st.text}</span>
                    <button class="rem-mini-tag" onClick={() => removeSubtask(item, st.id)}>×</button>
                  </div>
                )}
              </For>
              <form
                class="rem-subtask-add"
                onSubmit={(e) => {
                  e.preventDefault();
                  addSubtask(item);
                }}
              >
                <input
                  class="rem-insp-input"
                  placeholder="Thêm việc con..."
                  value={subtaskDraft()}
                  onInput={(e) => setSubtaskDraft(e.currentTarget.value)}
                />
                <button type="submit" class="rem-chip">+</button>
              </form>
            </div>
          </div>
        </Show>
      </div>
    );
  }

  return (
    <div class="rem-shell">
      {/* Titlebar */}
      <header class="rem-titlebar" onMouseDown={startDrag}>
        <div class="mac-traffic">
          <button class="mac-dot close" title={tr("Đóng", "Close")} onClick={closeWin} />
          <button class="mac-dot min" title={tr("Thu nhỏ", "Minimize")} onClick={minWin} />
          <span class="mac-dot max" />
        </div>
        <span class="rem-titlebar-title">{tr("Lời nhắc", "Reminders")}</span>
        <span style={{ width: "52px" }} />
      </header>

      <div class="rem-body">
        {/* Left Sidebar */}
        <aside class="rem-sidebar">
          <input
            class="rem-search-input"
            placeholder={tr("Tìm kiếm lời nhắc...", "Search reminders...")}
            value={searchQuery()}
            onInput={(e) => setSearchQuery(e.currentTarget.value)}
          />

          <div class="rem-smart-grid">
            <For each={smartCards}>
              {(card) => {
                const countVal = () => counts()[card.id];
                const isAct = () => activeView() === `smart:${card.id}`;
                return (
                  <button
                    class={`rem-smart-card ${isAct() ? "is-active" : ""}`}
                    style={{ "--smart-accent": card.color }}
                    onClick={() => {
                      setActiveView(`smart:${card.id}`);
                      setListMenuOpen(false);
                    }}
                  >
                    <div class="rem-smart-top">
                      <span class="rem-smart-badge" style={{ background: card.color }}>
                        {card.glyph}
                      </span>
                      <span class="rem-smart-count">{countVal()}</span>
                    </div>
                    <span class="rem-smart-label">{tr(card.vi, card.en)}</span>
                  </button>
                );
              }}
            </For>
          </div>

          <div class="rem-section-label">{tr("Danh sách của tôi", "My Lists")}</div>
          <div class="rem-lists">
            <For each={lists()}>
              {(l) => {
                const cnt = () => tasks().filter((x) => !x.done && x.listId === l.id).length;
                return (
                  <button
                    class={`rem-list-row ${activeView() === `list:${l.id}` ? "is-active" : ""}`}
                    onClick={() => {
                      setActiveView(`list:${l.id}`);
                      setListMenuOpen(false);
                    }}
                  >
                    <span class="rem-list-icon" style={{ background: l.color }}>
                      {l.icon ?? "≡"}
                    </span>
                    <span style={{ flex: 1, "text-align": "left" }}>
                      {l.id === "default" ? tr("Lời nhắc", "Reminders") : l.name}
                    </span>
                    <span style={{ color: "rgba(235,235,245,0.5)", "font-size": "12.5px" }}>
                      {cnt()}
                    </span>
                  </button>
                );
              }}
            </For>
          </div>

          <button
            class="rem-add-list-btn"
            onClick={() =>
              setListModal({
                mode: "create",
                name: "",
                color: LIST_COLORS[lists().length % LIST_COLORS.length],
                icon: "≡",
              })
            }
          >
            <span>⊕</span>
            <span>{tr("Thêm danh sách", "Add List")}</span>
          </button>
        </aside>

        {/* Right Main List View */}
        <main class="rem-main">
          <Show when={dueAlertTask()}>
            {(t) => (
              <div class="rem-alert-banner">
                <span>🔔 <strong>{t().text || "Lời nhắc đến hạn"}</strong> ({t().dueTime})</span>
                <div style={{ display: "flex", gap: "6px" }}>
                  <button class="rem-chip" onClick={snoozeAlert15}>Nhắc lại 15p</button>
                  <button class="rem-chip is-accent" onClick={completeAlertTask}>Hoàn tất</button>
                  <button class="rem-chip is-clear" onClick={() => setDueAlertTask(null)}>Đóng</button>
                </div>
              </div>
            )}
          </Show>

          <div class="rem-main-hdr">
            <div class="rem-main-title" style={{ color: viewMeta().color }}>
              {viewMeta().title}
            </div>
            <div class="rem-main-tools">
              <select
                class="rem-sort-select"
                value={sortMode()}
                title="Sắp xếp"
                onChange={(e) => setSortMode(e.currentTarget.value as SortMode)}
              >
                <option value="manual">Thủ công</option>
                <option value="due">Hạn chót</option>
                <option value="priority">Độ ưu tiên</option>
                <option value="title">Tiêu đề</option>
              </select>

              <Show when={activeView() === "smart:completed" && counts().completed > 0}>
                <button class="rem-chip is-clear" onClick={clearCompleted}>
                  Xóa đã hoàn tất
                </button>
              </Show>

              <Show when={activeView() !== "smart:completed"}>
                <button
                  class="rem-icon-btn"
                  title={showCompleted() ? "Ẩn mục đã hoàn tất" : "Hiện mục đã hoàn tất"}
                  onClick={() => setShowCompleted(!showCompleted())}
                >
                  {showCompleted() ? "👁" : "⊘"}
                </button>
              </Show>

              <Show when={activeCustomList()}>
                {(cur) => (
                  <div class="rem-menu-anchor">
                    <button
                      class="rem-icon-btn"
                      title="Tùy chọn danh sách"
                      onClick={() => setListMenuOpen(!listMenuOpen())}
                    >
                      •••
                    </button>
                    <Show when={listMenuOpen()}>
                      <div class="rem-popover">
                        <button
                          class="rem-popover-item"
                          onClick={() => {
                            setListModal({
                              mode: "edit",
                              id: cur().id,
                              name: cur().name,
                              color: cur().color,
                              icon: cur().icon ?? "≡",
                            });
                            setListMenuOpen(false);
                          }}
                        >
                          Sửa tên & màu sắc
                        </button>
                        <Show when={cur().id !== "default"}>
                          <button class="rem-popover-item is-danger" onClick={deleteActiveList}>
                            Xóa danh sách
                          </button>
                        </Show>
                      </div>
                    </Show>
                  </div>
                )}
              </Show>

              <Show when={activeView() !== "smart:completed"}>
                <button class="rem-icon-btn" title="Thêm lời nhắc mới" onClick={() => addNewTask()}>
                  +
                </button>
              </Show>
              <span class="rem-big-count" style={{ color: viewMeta().color }}>
                {filteredTasks().length}
              </span>
            </div>
          </div>

          <div class="rem-items-list">
            <Show
              when={activeView() === "smart:scheduled"}
              fallback={
                <Show
                  when={filteredTasks().length > 0}
                  fallback={<div class="rem-empty">Không có lời nhắc nào</div>}
                >
                  <For each={filteredTasks()}>{(item) => renderTaskRow(item)}</For>
                </Show>
              }
            >
              <Show
                when={scheduledGroups().length > 0}
                fallback={<div class="rem-empty">Không có lời nhắc đã lên lịch</div>}
              >
                <For each={scheduledGroups()}>
                  {(g) => (
                    <div class="rem-sched-group">
                      <div class="rem-sched-hdr" style={{ color: g.color }}>
                        <span>{g.label}</span>
                        <span>{g.items.length}</span>
                      </div>
                      <For each={g.items}>{(item) => renderTaskRow(item)}</For>
                    </div>
                  )}
                </For>
              </Show>
            </Show>
          </div>
        </main>
      </div>

      {/* Create / Edit List Modal */}
      <Show when={listModal()}>
        {(m) => (
          <div class="rem-modal-backdrop" onClick={() => setListModal(null)}>
            <form class="rem-modal" onClick={(e) => e.stopPropagation()} onSubmit={saveListModal}>
              <div class="rem-modal-title">
                {m().mode === "create" ? "Danh sách mới" : "Chỉnh sửa danh sách"}
              </div>
              <input
                class="rem-insp-input"
                placeholder="Tên danh sách..."
                value={m().name}
                onInput={(e) => setListModal({ ...m(), name: e.currentTarget.value })}
                autofocus
              />
              <div class="rem-swatch-row">
                <For each={LIST_COLORS}>
                  {(c) => (
                    <button
                      type="button"
                      class={`rem-swatch ${m().color === c ? "is-selected" : ""}`}
                      style={{ background: c }}
                      onClick={() => setListModal({ ...m(), color: c })}
                    />
                  )}
                </For>
              </div>
              <div class="rem-swatch-row">
                <For each={LIST_ICONS}>
                  {(ic) => (
                    <button
                      type="button"
                      class={`rem-icon-pick ${m().icon === ic ? "is-selected" : ""}`}
                      onClick={() => setListModal({ ...m(), icon: ic })}
                    >
                      {ic}
                    </button>
                  )}
                </For>
              </div>
              <div class="rem-modal-actions">
                <button type="button" class="rem-chip" onClick={() => setListModal(null)}>
                  Hủy
                </button>
                <button type="submit" class="rem-chip is-accent">
                  Lưu
                </button>
              </div>
            </form>
          </div>
        )}
      </Show>
    </div>
  );
}
