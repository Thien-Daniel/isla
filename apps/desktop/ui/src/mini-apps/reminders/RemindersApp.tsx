import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { tr } from "../../i18n";
import "./reminders.css";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const STORAGE_REM_ITEMS = "isla.reminders.items.v2";
const STORAGE_REM_LISTS = "isla.reminders.lists.v2";

type SmartFilter = "today" | "scheduled" | "all" | "flagged" | "completed";

interface ReminderListDef {
  id: string;
  name: string;
  color: string;
}

interface ReminderTask {
  id: string;
  listId: string;
  text: string;
  done: boolean;
  flagged: boolean;
  dueDate?: string; // YYYY-MM-DD
}

const LIST_COLORS = ["#0a84ff", "#ff453a", "#ff9f0a", "#30d158", "#bf5af2", "#64d2ff"];

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function loadLists(): ReminderListDef[] {
  try {
    const raw = localStorage.getItem(STORAGE_REM_LISTS);
    if (raw) {
      const parsed = JSON.parse(raw) as ReminderListDef[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return [{ id: "default", name: "Lời nhắc", color: "#0a84ff" }];
}

function loadTasks(): ReminderTask[] {
  try {
    const raw = localStorage.getItem(STORAGE_REM_ITEMS);
    if (raw) {
      const parsed = JSON.parse(raw) as ReminderTask[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [
    {
      id: "task-1",
      listId: "default",
      text: "",
      done: false,
      flagged: false,
    },
  ];
}

export function RemindersApp() {
  const [lists, setLists] = createSignal<ReminderListDef[]>(loadLists());
  const [tasks, setTasks] = createSignal<ReminderTask[]>(loadTasks());
  const [activeView, setActiveView] = createSignal<string>("list:default");
  const [showCompleted, setShowCompleted] = createSignal<boolean>(false);

  onMount(() => {
    document.title = "Lời nhắc";
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_REM_ITEMS) setTasks(loadTasks());
      if (e.key === STORAGE_REM_LISTS) setLists(loadLists());
    };
    window.addEventListener("storage", onStorage);
    onCleanup(() => window.removeEventListener("storage", onStorage));
  });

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

  const counts = createMemo(() => {
    const t = tasks();
    const td = todayIso();
    return {
      today: t.filter((x) => !x.done && x.dueDate === td).length,
      scheduled: t.filter((x) => !x.done && Boolean(x.dueDate)).length,
      all: t.filter((x) => !x.done).length,
      flagged: t.filter((x) => !x.done && x.flagged).length,
      completed: t.filter((x) => x.done).length,
    };
  });

  const viewMeta = createMemo<{ title: string; color: string }>(() => {
    const v = activeView();
    if (v === "smart:today") return { title: tr("Hôm nay", "Today"), color: "#0a84ff" };
    if (v === "smart:scheduled") return { title: tr("Đã lên lịch", "Scheduled"), color: "#ff453a" };
    if (v === "smart:all") return { title: tr("Tất cả", "All"), color: "#98989f" };
    if (v === "smart:flagged") return { title: tr("Được gắn cờ", "Flagged"), color: "#ff9f0a" };
    if (v === "smart:completed") return { title: tr("Đã hoàn tất", "Completed"), color: "#8e8e93" };
    const id = v.replace("list:", "");
    const found = lists().find((l) => l.id === id);
    return {
      title: found?.id === "default" ? tr("Lời nhắc", "Reminders") : (found?.name ?? tr("Lời nhắc", "Reminders")),
      color: found?.color ?? "#0a84ff",
    };
  });

  const filteredTasks = createMemo(() => {
    const v = activeView();
    const td = todayIso();
    return tasks().filter((x) => {
      if (v === "smart:completed") return x.done;
      if (!showCompleted() && x.done) return false;
      if (v === "smart:today") return x.dueDate === td;
      if (v === "smart:scheduled") return Boolean(x.dueDate);
      if (v === "smart:all") return true;
      if (v === "smart:flagged") return x.flagged;
      const listId = v.replace("list:", "");
      return x.listId === listId;
    });
  });

  function addNewTask() {
    const v = activeView();
    const listId = v.startsWith("list:") ? v.replace("list:", "") : lists()[0]?.id ?? "default";
    const task: ReminderTask = {
      id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      listId,
      text: "",
      done: false,
      flagged: v === "smart:flagged",
      dueDate: v === "smart:today" || v === "smart:scheduled" ? todayIso() : undefined,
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

  function removeTask(id: string) {
    persistTasks(tasks().filter((x) => x.id !== id));
  }

  function addCustomList() {
    const idx = lists().length + 1;
    const item: ReminderListDef = {
      id: `list-${Date.now()}`,
      name: `Danh sách ${idx}`,
      color: LIST_COLORS[lists().length % LIST_COLORS.length],
    };
    persistLists([...lists(), item]);
    setActiveView(`list:${item.id}`);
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
    if (el.closest("button") || el.closest(".mac-traffic")) return;
    if (IS_TAURI) void getCurrentWindow().startDragging();
  }

  const smartCards: Array<{ id: SmartFilter; vi: string; en: string; color: string; glyph: string }> = [
    { id: "today", vi: "Hôm nay", en: "Today", color: "#0a84ff", glyph: "📅" },
    { id: "scheduled", vi: "Đã lên lịch", en: "Scheduled", color: "#ff453a", glyph: "🗓" },
    { id: "all", vi: "Tất cả", en: "All", color: "#5e6068", glyph: "≡" },
    { id: "flagged", vi: "Được gắn cờ", en: "Flagged", color: "#ff9f0a", glyph: "⚑" },
    { id: "completed", vi: "Đã hoàn tất", en: "Completed", color: "#6e7077", glyph: "✓" },
  ];

  return (
    <div class="rem-shell">
      {/* Titlebar (Image 3 1:1) */}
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
          <div class="rem-smart-grid">
            <For each={smartCards}>
              {(card) => {
                const countVal = () => counts()[card.id];
                const isAct = () => activeView() === `smart:${card.id}`;
                return (
                  <button
                    class={`rem-smart-card ${isAct() ? "is-active" : ""}`}
                    style={{ "--smart-accent": card.color }}
                    onClick={() => setActiveView(`smart:${card.id}`)}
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
                    onClick={() => setActiveView(`list:${l.id}`)}
                  >
                    <span class="rem-list-icon" style={{ background: l.color }}>
                      ≡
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

          <button class="rem-add-list-btn" onClick={addCustomList}>
            <span>⊕</span>
            <span>{tr("Thêm danh sách", "Add List")}</span>
          </button>
        </aside>

        {/* Right Main List View */}
        <main class="rem-main">
          <div class="rem-main-hdr">
            <div class="rem-main-title" style={{ color: viewMeta().color }}>
              {viewMeta().title}
            </div>
            <div class="rem-main-tools">
              <button
                class="rem-icon-btn"
                title={showCompleted() ? "Ẩn mục đã hoàn tất" : "Hiện mục đã hoàn tất"}
                onClick={() => setShowCompleted(!showCompleted())}
              >
                {showCompleted() ? "👁" : "⊘"}
              </button>
              <button class="rem-icon-btn" title="Thêm lời nhắc mới" onClick={addNewTask}>
                +
              </button>
              <span class="rem-big-count" style={{ color: viewMeta().color }}>
                {filteredTasks().length}
              </span>
            </div>
          </div>

          <div class="rem-items-list">
            <For each={filteredTasks()}>
              {(item) => (
                <div class="rem-item-row">
                  <button
                    class={`rem-circle-check ${item.done ? "is-done" : ""}`}
                    onClick={() => updateTask(item.id, { done: !item.done })}
                  >
                    {item.done ? "✓" : ""}
                  </button>
                  <div class="rem-item-content">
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
                    <div
                      class={`rem-row-actions ${
                        item.flagged || item.dueDate ? "has-badge" : ""
                      }`}
                    >
                      <button
                        class={`rem-mini-tag ${item.dueDate ? "is-today" : ""}`}
                        title="Đặt lịch hôm nay"
                        onClick={() =>
                          updateTask(item.id, {
                            dueDate: item.dueDate ? undefined : todayIso(),
                          })
                        }
                      >
                        {item.dueDate ? "Hôm nay" : "Lịch"}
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
              )}
            </For>
          </div>
        </main>
      </div>
    </div>
  );
}
