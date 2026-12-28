import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { tr } from "../../i18n";
import { scheduleMiniAppReveal } from "../miniAppReady";
import "./notes.css";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const STORAGE_NOTES = "isla.notes.v2";
const STORAGE_FOLDERS = "isla.notes.folders.v2";

interface NoteFolder {
  id: string;
  name: string;
}

interface NoteItem {
  id: string;
  folderId: string;
  title: string;
  body: string;
  updatedAt: number;
  deleted?: boolean;
  pinned?: boolean;
}

function loadFolders(): NoteFolder[] {
  try {
    const raw = localStorage.getItem(STORAGE_FOLDERS);
    if (raw) {
      const parsed = JSON.parse(raw) as NoteFolder[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return [
    { id: "notes", name: "Ghi chú" },
    { id: "new-folder", name: "Thư mục mới" },
  ];
}

function loadNotes(): NoteItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_NOTES);
    if (raw) {
      const parsed = JSON.parse(raw) as NoteItem[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [
    {
      id: "welcome-1",
      folderId: "notes",
      title: "Ghi chú mới",
      body: "",
      updatedAt: Date.now(),
    },
  ];
}

function formatViDateFull(ts: number): string {
  const d = new Date(ts);
  const days = ["Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${days[d.getDay()]}, ${d.getDate()} tháng ${d.getMonth() + 1} lúc ${hh}:${mm}`;
}

function formatShortTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function FolderSvg(props: { size?: number }) {
  const s = () => props.size ?? 15;
  return (
    <svg width={s()} height={s()} viewBox="0 0 18 16" fill="none" aria-hidden="true">
      <path
        d="M2 3.6C2 2.72 2.72 2 3.6 2H7L8.6 3.8H14.4C15.28 3.8 16 4.52 16 5.4V12.4C16 13.28 15.28 14 14.4 14H3.6C2.72 14 2 13.28 2 12.4V3.6Z"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linejoin="round"
      />
    </svg>
  );
}

function FolderPlusSvg() {
  return (
    <svg width="16" height="15" viewBox="0 0 18 16" fill="none" aria-hidden="true">
      <path
        d="M2 3.6C2 2.72 2.72 2 3.6 2H7L8.6 3.8H14.4C15.28 3.8 16 4.52 16 5.4V12.4C16 13.28 15.28 14 14.4 14H3.6C2.72 14 2 13.28 2 12.4V3.6Z"
        stroke="currentColor"
        stroke-width="1.3"
      />
      <path d="M12.6 6.8V11.2M10.4 9H14.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
    </svg>
  );
}

function SidebarSvg() {
  return (
    <svg width="16" height="13" viewBox="0 0 18 14" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="16" height="12" rx="2.4" stroke="currentColor" stroke-width="1.35" />
      <line x1="6.3" y1="1.3" x2="6.3" y2="12.7" stroke="currentColor" stroke-width="1.3" />
    </svg>
  );
}

function TrashSvg() {
  return (
    <svg width="15" height="15" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M3.5 5H14.5M6.8 5V3.5C6.8 3 7.2 2.6 7.7 2.6H10.3C10.8 2.6 11.2 3 11.2 3.5V5M5 5L5.7 14.2C5.8 14.9 6.3 15.4 7 15.4H11C11.7 15.4 12.2 14.9 12.3 14.2L13 5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
    </svg>
  );
}

function ComposeSvg() {
  return (
    <svg width="15" height="15" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M11 3H4.5C3.4 3 2.5 3.9 2.5 5V13.5C2.5 14.6 3.4 15.5 4.5 15.5H13C14.1 15.5 15 14.6 15 13.5V7" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" />
      <path d="M8 10L14.8 3.2L16.3 4.7L9.5 11.5L7.4 12.1L8 10Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" />
    </svg>
  );
}

function ShareSvg() {
  return (
    <svg width="14" height="15" viewBox="0 0 16 18" fill="none" aria-hidden="true">
      <path d="M8 11.5V2.5M8 2.5L4.8 5.7M8 2.5L11.2 5.7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M3.2 8.5V14.2C3.2 15 3.8 15.6 4.6 15.6H11.4C12.2 15.6 12.8 15 12.8 14.2V8.5" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" />
    </svg>
  );
}

export function NotesApp() {
  const [folders, setFolders] = createSignal<NoteFolder[]>(loadFolders());
  const [notes, setNotes] = createSignal<NoteItem[]>(loadNotes());
  const [selectedFolder, setSelectedFolder] = createSignal<string>("all");
  const [activeNoteId, setActiveNoteId] = createSignal<string>(notes()[0]?.id ?? "");
  const [sidebarOpen, setSidebarOpen] = createSignal<boolean>(true);
  const [searchOpen, setSearchOpen] = createSignal<boolean>(false);
  const [searchQuery, setSearchQuery] = createSignal<string>("");
  const [openPopover, setOpenPopover] = createSignal<null | "list" | "editor" | "share">(null);
  const [sortBy, setSortBy] = createSignal<"updated" | "title">("updated");
  const [toastMsg, setToastMsg] = createSignal<string | null>(null);
  const [renameFolderOpen, setRenameFolderOpen] = createSignal<boolean>(false);
  const [renameFolderDraft, setRenameFolderDraft] = createSignal<string>("");
  let toastTimer: number | undefined;

  function showToast(msg: string) {
    window.clearTimeout(toastTimer);
    setToastMsg(msg);
    toastTimer = window.setTimeout(() => setToastMsg(null), 1800);
  }

  onMount(() => {
    document.title = "Ghi chú";
    scheduleMiniAppReveal();
    onCleanup(() => window.clearTimeout(toastTimer));
  });

  function persistNotes(next: NoteItem[]) {
    setNotes(next);
    try {
      localStorage.setItem(STORAGE_NOTES, JSON.stringify(next));
    } catch {}
  }

  function persistFolders(next: NoteFolder[]) {
    setFolders(next);
    try {
      localStorage.setItem(STORAGE_FOLDERS, JSON.stringify(next));
    } catch {}
  }

  const activeNotesCount = createMemo(() => notes().filter((n) => !n.deleted).length);
  const deletedCount = createMemo(() => notes().filter((n) => n.deleted).length);

  const visibleNotes = createMemo(() => {
    const f = selectedFolder();
    const q = searchQuery().trim().toLowerCase();
    return notes()
      .filter((n) => {
        if (f === "deleted") return Boolean(n.deleted);
        if (n.deleted) return false;
        if (f !== "all" && n.folderId !== f) return false;
        if (q && !n.title.toLowerCase().includes(q) && !n.body.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        if (sortBy() === "title") {
          return (a.title || "Ghi chú mới").localeCompare(b.title || "Ghi chú mới", "vi");
        }
        return b.updatedAt - a.updatedAt;
      });
  });

  const activeNote = createMemo(
    () => visibleNotes().find((n) => n.id === activeNoteId()) ?? visibleNotes()[0] ?? null
  );

  const folderDisplayTitle = createMemo(() => {
    const f = selectedFolder();
    if (f === "all") return tr("Tất cả iCloud", "All iCloud");
    if (f === "deleted") return tr("Đã xóa gần đây", "Recently Deleted");
    return folders().find((x) => x.id === f)?.name ?? tr("Ghi chú", "Notes");
  });

  function folderNameById(id: string): string {
    return folders().find((x) => x.id === id)?.name ?? "Ghi chú";
  }

  function createNewFolder() {
    const idx = folders().length + 1;
    const item: NoteFolder = { id: `folder-${Date.now()}`, name: `Thư mục ${idx}` };
    persistFolders([...folders(), item]);
    setSelectedFolder(item.id);
  }

  function createNewNote() {
    const targetFolder =
      selectedFolder() === "all" || selectedFolder() === "deleted"
        ? folders()[0]?.id ?? "notes"
        : selectedFolder();
    const item: NoteItem = {
      id: `note-${Date.now()}`,
      folderId: targetFolder,
      title: "Ghi chú mới",
      body: "",
      updatedAt: Date.now(),
    };
    persistNotes([item, ...notes()]);
    if (selectedFolder() === "deleted") setSelectedFolder("all");
    setActiveNoteId(item.id);
    setOpenPopover(null);
  }

  function renameCurrentFolder(e: Event) {
    e.preventDefault();
    const fid = selectedFolder();
    const name = renameFolderDraft().trim();
    if (!name || fid === "all" || fid === "deleted") return;
    persistFolders(folders().map((f) => (f.id === fid ? { ...f, name } : f)));
    setRenameFolderOpen(false);
    showToast("Đã đổi tên thư mục");
  }

  function deleteCurrentFolder() {
    const fid = selectedFolder();
    if (fid === "all" || fid === "deleted" || folders().length <= 1) return;
    const remaining = folders().filter((f) => f.id !== fid);
    const fallbackId = remaining[0].id;
    persistNotes(
      notes().map((n) => (n.folderId === fid ? { ...n, folderId: fallbackId, deleted: true } : n))
    );
    persistFolders(remaining);
    setSelectedFolder("all");
    setOpenPopover(null);
    showToast("Đã xóa thư mục");
  }

  function emptyDeleted() {
    persistNotes(notes().filter((n) => !n.deleted));
    setOpenPopover(null);
    showToast("Đã dọn sạch Đã xóa gần đây");
  }

  function togglePinActive() {
    const cur = activeNote();
    if (!cur) return;
    persistNotes(
      notes().map((n) => (n.id === cur.id ? { ...n, pinned: !n.pinned } : n))
    );
    setOpenPopover(null);
    showToast(cur.pinned ? "Đã bỏ ghim ghi chú" : "Đã ghim ghi chú");
  }

  function duplicateActive() {
    const cur = activeNote();
    if (!cur) return;
    const copy: NoteItem = {
      ...cur,
      id: `note-${Date.now()}`,
      title: `${cur.title || "Ghi chú mới"} (bản sao)`,
      updatedAt: Date.now(),
      pinned: false,
      deleted: false,
    };
    persistNotes([copy, ...notes()]);
    setActiveNoteId(copy.id);
    setOpenPopover(null);
    showToast("Đã nhân bản ghi chú");
  }

  function moveActiveToFolder(folderId: string) {
    const cur = activeNote();
    if (!cur) return;
    persistNotes(
      notes().map((n) =>
        n.id === cur.id ? { ...n, folderId, deleted: false, updatedAt: Date.now() } : n
      )
    );
    setOpenPopover(null);
    showToast(`Đã chuyển đến ${folderNameById(folderId)}`);
  }

  function updateActive(patch: Partial<NoteItem>) {
    const cur = activeNote();
    if (!cur) return;
    persistNotes(
      notes().map((n) => (n.id === cur.id ? { ...n, ...patch, updatedAt: Date.now() } : n))
    );
  }

  function deleteOrRestoreActive() {
    const cur = activeNote();
    if (!cur) return;
    if (cur.deleted) {
      persistNotes(notes().filter((n) => n.id !== cur.id));
    } else {
      persistNotes(notes().map((n) => (n.id === cur.id ? { ...n, deleted: true } : n)));
    }
    setOpenPopover(null);
  }

  function restoreActive() {
    const cur = activeNote();
    if (!cur || !cur.deleted) return;
    persistNotes(notes().map((n) => (n.id === cur.id ? { ...n, deleted: false } : n)));
    setOpenPopover(null);
  }

  async function writeClipboard(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        return ok;
      } catch {
        return false;
      }
    }
  }

  function copyNoteText() {
    const cur = activeNote();
    if (!cur) return;
    void writeClipboard(`${cur.title}\n\n${cur.body}`).then((ok) =>
      showToast(ok ? "Đã sao chép nội dung" : "Không thể sao chép")
    );
    setOpenPopover(null);
  }

  function copyNoteMarkdown() {
    const cur = activeNote();
    if (!cur) return;
    void writeClipboard(`# ${cur.title || "Ghi chú mới"}\n\n${cur.body}`).then((ok) =>
      showToast(ok ? "Đã sao chép Markdown" : "Không thể sao chép")
    );
    setOpenPopover(null);
  }

  function downloadNoteFile(ext: "txt" | "md") {
    const cur = activeNote();
    if (!cur) return;
    const rawTitle = (cur.title || "ghi-chu").trim();
    const safeName = rawTitle.replace(/[\\/:*?"<>|]/g, "-").slice(0, 60) || "ghi-chu";
    const content = ext === "md" ? `# ${rawTitle}\n\n${cur.body}` : `${rawTitle}\n\n${cur.body}`;
    const blob = new Blob([content], {
      type: ext === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeName}.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setOpenPopover(null);
    showToast(`Đã tải xuống ${safeName}.${ext}`);
  }

  function shareNoteEmail() {
    const cur = activeNote();
    if (!cur) return;
    const subject = encodeURIComponent(cur.title || "Ghi chú từ iSla");
    const body = encodeURIComponent(cur.body || "");
    window.open(`mailto:?subject=${subject}&body=${body}`, "_blank");
    setOpenPopover(null);
    showToast("Đã mở trình gửi Email");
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
    if (el.closest("button") || el.closest("input") || el.closest(".mac-traffic")) return;
    if (IS_TAURI) void getCurrentWindow().startDragging();
  }

  return (
    <div class="notes-shell">
      <Show when={openPopover() !== null}>
        <div class="notes-popover-backdrop" onClick={() => setOpenPopover(null)} />
      </Show>
      {/* Column 1: Folders Sidebar (Image 2 1:1) */}
      <aside class={`notes-col-folders ${sidebarOpen() ? "" : "is-hidden"}`}>
        <div class="notes-col-hdr" onMouseDown={startDrag}>
          <div class="mac-traffic">
            <button class="mac-dot close" title="Đóng" onClick={closeWin} />
            <button class="mac-dot min" title="Thu nhỏ" onClick={minWin} />
            <span class="mac-dot max" />
          </div>
          <div style={{ display: "flex", gap: "6px" }}>
            <button class="notes-glass-btn" title="Thư mục mới" onClick={createNewFolder}>
              <FolderPlusSvg />
            </button>
            <button
              class="notes-glass-btn"
              title="Ẩn thanh bên"
              onClick={() => setSidebarOpen(false)}
            >
              <SidebarSvg />
            </button>
          </div>
        </div>

        <div class="notes-folder-section">iCloud</div>
        <div class="notes-folder-list">
          <button
            class={`notes-folder-row ${selectedFolder() === "all" ? "is-active" : ""}`}
            onClick={() => setSelectedFolder("all")}
          >
            <FolderSvg />
            <span class="notes-folder-name">{tr("Tất cả iCloud", "All iCloud")}</span>
            <span class="notes-folder-count">{activeNotesCount()}</span>
          </button>

          <For each={folders()}>
            {(f) => {
              const count = () => notes().filter((n) => !n.deleted && n.folderId === f.id).length;
              return (
                <button
                  class={`notes-folder-row ${selectedFolder() === f.id ? "is-active" : ""}`}
                  onClick={() => setSelectedFolder(f.id)}
                >
                  <FolderSvg />
                  <span class="notes-folder-name">{f.name}</span>
                  <Show when={count() > 0}>
                    <span class="notes-folder-count">{count()}</span>
                  </Show>
                </button>
              );
            }}
          </For>

          <button
            class={`notes-folder-row ${selectedFolder() === "deleted" ? "is-active" : ""}`}
            onClick={() => setSelectedFolder("deleted")}
          >
            <TrashSvg />
            <span class="notes-folder-name">{tr("Đã xóa gần đây", "Recently Deleted")}</span>
            <Show when={deletedCount() > 0}>
              <span class="notes-folder-count">{deletedCount()}</span>
            </Show>
          </button>
        </div>
      </aside>

      {/* Column 2: Notes List */}
      <section class="notes-col-list">
        <div class="notes-list-hdr" onMouseDown={startDrag}>
          <div style={{ display: "flex", "align-items": "center", gap: "10px" }}>
            <Show when={!sidebarOpen()}>
              <div class="mac-traffic">
                <button class="mac-dot close" title="Đóng" onClick={closeWin} />
                <button class="mac-dot min" title="Thu nhỏ" onClick={minWin} />
                <span class="mac-dot max" />
              </div>
              <button
                class="notes-glass-btn"
                title="Hiện thanh bên"
                onClick={() => setSidebarOpen(true)}
              >
                <SidebarSvg />
              </button>
            </Show>
            <div>
              <div class="notes-list-title">{folderDisplayTitle()}</div>
              <div class="notes-list-sub">
                {visibleNotes().length} {tr("ghi chú", "notes")}
              </div>
            </div>
          </div>
          <div class="notes-menu-anchor">
            <button
              class="notes-glass-btn"
              title={tr("Tùy chọn", "Options")}
              onClick={() => setOpenPopover(openPopover() === "list" ? null : "list")}
            >
              •••
            </button>
            <Show when={openPopover() === "list"}>
              <div class="notes-popover">
                <button class="notes-popover-item" onClick={createNewNote}>
                  Ghi chú mới
                </button>
                <div class="notes-popover-sep" />
                <button
                  class="notes-popover-item"
                  onClick={() => {
                    setSortBy("updated");
                    setOpenPopover(null);
                  }}
                >
                  <span>Sắp xếp theo ngày sửa</span>
                  <Show when={sortBy() === "updated"}><span>✓</span></Show>
                </button>
                <button
                  class="notes-popover-item"
                  onClick={() => {
                    setSortBy("title");
                    setOpenPopover(null);
                  }}
                >
                  <span>Sắp xếp theo tiêu đề</span>
                  <Show when={sortBy() === "title"}><span>✓</span></Show>
                </button>
                <Show when={selectedFolder() !== "all" && selectedFolder() !== "deleted"}>
                  <div class="notes-popover-sep" />
                  <button
                    class="notes-popover-item"
                    onClick={() => {
                      const f = folders().find((x) => x.id === selectedFolder());
                      setRenameFolderDraft(f?.name ?? "");
                      setRenameFolderOpen(true);
                      setOpenPopover(null);
                    }}
                  >
                    Đổi tên thư mục
                  </button>
                  <Show when={folders().length > 1}>
                    <button class="notes-popover-item is-danger" onClick={deleteCurrentFolder}>
                      Xóa thư mục
                    </button>
                  </Show>
                </Show>
                <Show when={selectedFolder() === "deleted" && deletedCount() > 0}>
                  <div class="notes-popover-sep" />
                  <button class="notes-popover-item is-danger" onClick={emptyDeleted}>
                    Dọn sạch Đã xóa gần đây
                  </button>
                </Show>
              </div>
            </Show>
          </div>
        </div>

        <Show when={renameFolderOpen()}>
          <form class="notes-rename-bar" onSubmit={renameCurrentFolder}>
            <input
              class="notes-search-input"
              value={renameFolderDraft()}
              onInput={(e) => setRenameFolderDraft(e.currentTarget.value)}
              placeholder="Tên thư mục..."
              autofocus
            />
            <button type="submit" class="notes-rename-btn">Lưu</button>
            <button
              type="button"
              class="notes-rename-btn is-muted"
              onClick={() => setRenameFolderOpen(false)}
            >
              Hủy
            </button>
          </form>
        </Show>

        <div class="notes-group-hdr">{tr("Hôm nay", "Today")}</div>

        <div class="notes-cards-scroll">
          <For each={visibleNotes()}>
            {(n) => (
              <button
                class={`notes-card ${activeNote()?.id === n.id ? "is-selected" : ""}`}
                onClick={() => setActiveNoteId(n.id)}
              >
                <span class="notes-card-title">
                  <Show when={n.pinned}>
                    <span class="notes-pin-dot" title="Đã ghim">📌 </span>
                  </Show>
                  {n.title.trim() || "Ghi chú mới"}
                </span>
                <span class="notes-card-snippet">
                  {formatShortTime(n.updatedAt)} &nbsp;
                  {n.body.trim().slice(0, 34) || "Không có văn bản bổ sung"}
                </span>
                <span class="notes-card-folder">
                  <FolderSvg size={12} />
                  <span>{folderNameById(n.folderId)}</span>
                </span>
              </button>
            )}
          </For>
        </div>
      </section>

      {/* Column 3: Note Editor */}
      <main class="notes-col-editor">
        <div class="notes-editor-hdr" onMouseDown={startDrag}>
          <button class="notes-glass-btn" title="Tạo ghi chú mới" onClick={createNewNote}>
            <ComposeSvg />
          </button>

          <div class="notes-editor-actions">
            <div class="notes-menu-anchor">
              <div class="notes-glass-pill">
                <button
                  class={`notes-glass-pill-btn ${openPopover() === "share" ? "is-active" : ""}`}
                  title="Chia sẻ / Xuất ghi chú"
                  onClick={() => setOpenPopover(openPopover() === "share" ? null : "share")}
                >
                  <ShareSvg />
                </button>
                <button
                  class={`notes-glass-pill-btn ${openPopover() === "editor" ? "is-active" : ""}`}
                  title="Thêm tùy chọn"
                  onClick={() => setOpenPopover(openPopover() === "editor" ? null : "editor")}
                >
                  •••
                </button>
              </div>

              <Show when={openPopover() === "share"}>
                <div class="notes-popover is-share">
                  <button class="notes-popover-item" onClick={copyNoteText}>
                    Sao chép nội dung
                  </button>
                  <button class="notes-popover-item" onClick={copyNoteMarkdown}>
                    Sao chép Markdown (.md)
                  </button>
                  <div class="notes-popover-sep" />
                  <button class="notes-popover-item" onClick={() => downloadNoteFile("txt")}>
                    Tải xuống tệp .txt
                  </button>
                  <button class="notes-popover-item" onClick={() => downloadNoteFile("md")}>
                    Tải xuống tệp .md
                  </button>
                  <div class="notes-popover-sep" />
                  <button class="notes-popover-item" onClick={shareNoteEmail}>
                    Gửi qua Email
                  </button>
                </div>
              </Show>

              <Show when={openPopover() === "editor"}>
                <div class="notes-popover">
                  <button class="notes-popover-item" onClick={createNewNote}>
                    Ghi chú mới
                  </button>
                  <Show when={activeNote() && !activeNote()?.deleted}>
                    <button class="notes-popover-item" onClick={togglePinActive}>
                      {activeNote()?.pinned ? "Bỏ ghim ghi chú" : "Ghim ghi chú"}
                    </button>
                    <button class="notes-popover-item" onClick={duplicateActive}>
                      Nhân bản ghi chú
                    </button>
                  </Show>
                  <Show when={activeNote() && folders().length > 1}>
                    <div class="notes-popover-sep" />
                    <div class="notes-popover-label">Chuyển đến thư mục</div>
                    <For each={folders().filter((f) => f.id !== activeNote()?.folderId)}>
                      {(f) => (
                        <button
                          class="notes-popover-item"
                          onClick={() => moveActiveToFolder(f.id)}
                        >
                          {f.name}
                        </button>
                      )}
                    </For>
                  </Show>
                  <Show when={activeNote()?.deleted}>
                    <div class="notes-popover-sep" />
                    <button class="notes-popover-item" onClick={restoreActive}>
                      Khôi phục ghi chú
                    </button>
                  </Show>
                  <Show when={activeNote()}>
                    <div class="notes-popover-sep" />
                    <button class="notes-popover-item is-danger" onClick={deleteOrRestoreActive}>
                      {activeNote()?.deleted ? "Xóa vĩnh viễn" : "Chuyển vào Đã xóa"}
                    </button>
                  </Show>
                </div>
              </Show>
            </div>
            <button
              class="notes-glass-btn"
              title="Tìm kiếm"
              onClick={() => setSearchOpen(!searchOpen())}
            >
              🔍
            </button>
          </div>
        </div>

        <Show when={searchOpen()}>
          <div class="notes-search-inline">
            <input
              class="notes-search-input"
              placeholder="Tìm trong ghi chú..."
              value={searchQuery()}
              onInput={(e) => setSearchQuery(e.currentTarget.value)}
            />
          </div>
        </Show>

        <Show
          when={activeNote()}
          fallback={
            <div
              style={{
                flex: 1,
                display: "flex",
                "align-items": "center",
                "justify-content": "center",
                color: "rgba(235,235,245,0.36)",
                "font-size": "13.5px",
              }}
            >
              Chọn hoặc tạo một ghi chú mới
            </div>
          }
        >
          {(note) => (
            <>
              <div class="notes-timestamp">{formatViDateFull(note().updatedAt)}</div>
              <div class="notes-editor-body">
                <input
                  class="notes-title-input"
                  placeholder="Tiêu đề"
                  value={note().title}
                  onInput={(e) => updateActive({ title: e.currentTarget.value })}
                />
                <textarea
                  class="notes-textarea"
                  placeholder="Bắt đầu nhập ghi chú..."
                  value={note().body}
                  onInput={(e) => updateActive({ body: e.currentTarget.value })}
                />
              </div>
            </>
          )}
        </Show>

        <Show when={toastMsg()}>
          <div class="notes-toast">{toastMsg()}</div>
        </Show>
      </main>
    </div>
  );
}
