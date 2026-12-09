import { For, Match, Show, Switch, createMemo, createSignal, onMount } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  WEATHER_PROVIDERS,
  WeatherConfig,
  WeatherProviderId,
  loadWeatherConfig,
  saveWeatherConfig,
} from "../weather/weatherSources";
import {
  CalculatorAppIcon,
  LiveCalendarAppIcon,
  LiveWeatherAppIcon,
  NotesAppIcon,
  RemindersAppIcon,
} from "../../notch/AppIcons";
import "./settings.css";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

interface AccountProfile {
  provider: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  connected_at: string;
}

interface GoogleAuthStatus {
  profile: AccountProfile | null;
  has_client_id: boolean;
  client_id_hint: string | null;
}

type SettingsTab =
  | "account"
  | "notch"
  | "huds"
  | "audio"
  | "weather"
  | "apps"
  | "general";

function GoogleGLogo(props: { size?: number }) {
  const s = () => props.size ?? 18;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.5c-.2 1.3-1 2.4-2.1 3.1v2.6h3.4c2-1.8 3-4.5 3-7.6Z"
        fill="#4285F4"
      />
      <path
        d="M12 22c2.8 0 5.1-.9 6.8-2.5l-3.4-2.6c-.9.6-2.1 1-3.4 1-2.6 0-4.9-1.8-5.7-4.2H2.8v2.7C4.5 19.8 8 22 12 22Z"
        fill="#34A853"
      />
      <path
        d="M6.3 13.7c-.2-.6-.3-1.2-.3-1.7s.1-1.1.3-1.7V7.6H2.8C2.1 9 1.7 10.4 1.7 12s.4 3 1.1 4.4l3.5-2.7Z"
        fill="#FBBC05"
      />
      <path
        d="M12 6.1c1.5 0 2.9.5 3.9 1.5l2.9-2.9C17.1 3.1 14.8 2 12 2 8 2 4.5 4.2 2.8 7.6l3.5 2.7C7.1 7.9 9.4 6.1 12 6.1Z"
        fill="#EA4335"
      />
    </svg>
  );
}

function AppleToggle(props: { checked: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      class={`set-switch ${props.checked ? "is-on" : ""}`}
      onClick={props.onToggle}
    >
      <span class="set-switch-knob" />
    </button>
  );
}

const NAV_ITEMS: Array<{
  id: SettingsTab;
  label: string;
  group: number;
  iconBg: string;
  glyph: string;
  keywords: string;
}> = [
  {
    id: "notch",
    label: "Dynamic Island",
    group: 1,
    iconBg: "linear-gradient(180deg, #3a3a40, #1e1e22)",
    glyph: "▬",
    keywords: "notch dynamic island fullscreen media bluetooth privacy",
  },
  {
    id: "huds",
    label: "HUD & Phím tắt",
    group: 1,
    iconBg: "#ff9f0a",
    glyph: "⌨",
    keywords: "hud capslock language win arrow snap clipboard copy",
  },
  {
    id: "audio",
    label: "Âm thanh & Màn hình",
    group: 1,
    iconBg: "#0a84ff",
    glyph: "🔊",
    keywords: "volume brightness audio mute screen display",
  },
  {
    id: "weather",
    label: "Thời tiết & Nguồn",
    group: 2,
    iconBg: "linear-gradient(180deg, #38bdf8, #0284c7)",
    glyph: "☀",
    keywords: "weather source open-meteo wttr openweathermap weatherapi api key",
  },
  {
    id: "apps",
    label: "Ứng dụng nhỏ",
    group: 2,
    iconBg: "#bf5af2",
    glyph: "⊞",
    keywords: "calculator weather notes reminders calendar mini apps",
  },
  {
    id: "general",
    label: "Cài đặt chung",
    group: 3,
    iconBg: "#636366",
    glyph: "⚙",
    keywords: "general about quit shortcut exit version mit",
  },
];

export function SettingsApp() {
  const [historyStack, setHistoryStack] = createSignal<SettingsTab[]>(["notch"]);
  const [historyIdx, setHistoryIdx] = createSignal<number>(0);
  const [searchQuery, setSearchQuery] = createSignal<string>("");

  // Dynamic Island & System state
  const [hideFullscreen, setHideFullscreen] = createSignal<boolean>(true);
  const [volumeVal, setVolumeVal] = createSignal<number>(75);
  const [brightnessVal, setBrightnessVal] = createSignal<number>(80);
  const [mutedVal, setMutedVal] = createSignal<boolean>(false);

  // Weather Data Sources state
  const [wxCfg, setWxCfg] = createSignal<WeatherConfig>(loadWeatherConfig());
  const [wxSavedMsg, setWxSavedMsg] = createSignal<boolean>(false);

  // Google Account PKCE state
  const [authStatus, setAuthStatus] = createSignal<GoogleAuthStatus>({
    profile: null,
    has_client_id: false,
    client_id_hint: null,
  });
  const [clientIdInput, setClientIdInput] = createSignal<string>("");
  const [clientSecretInput, setClientSecretInput] = createSignal<string>("");
  const [showClientSetup, setShowClientSetup] = createSignal<boolean>(false);
  const [authBusy, setAuthBusy] = createSignal<boolean>(false);
  const [authMsg, setAuthMsg] = createSignal<{ kind: "ok" | "err"; text: string } | null>(null);

  const activeTab = createMemo<SettingsTab>(() => historyStack()[historyIdx()] ?? "notch");

  function navigateTo(tab: SettingsTab) {
    if (activeTab() === tab) return;
    const nextStack = [...historyStack().slice(0, historyIdx() + 1), tab];
    setHistoryStack(nextStack);
    setHistoryIdx(nextStack.length - 1);
  }

  function goBack() {
    if (historyIdx() > 0) setHistoryIdx(historyIdx() - 1);
  }

  function goForward() {
    if (historyIdx() < historyStack().length - 1) setHistoryIdx(historyIdx() + 1);
  }

  const pageTitle = createMemo(() => {
    if (activeTab() === "account") return "Tài khoản Google";
    return NAV_ITEMS.find((i) => i.id === activeTab())?.label ?? "Cài đặt";
  });

  const filteredNav = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    if (!q) return NAV_ITEMS;
    return NAV_ITEMS.filter(
      (i) => i.label.toLowerCase().includes(q) || i.keywords.toLowerCase().includes(q)
    );
  });

  onMount(() => {
    document.title = "Cài đặt";
    try {
      const requestedTab = localStorage.getItem("isla.settings.initial_tab") as SettingsTab | null;
      if (requestedTab) {
        localStorage.removeItem("isla.settings.initial_tab");
        setHistoryStack([requestedTab]);
        setHistoryIdx(0);
      }
      const savedFs = localStorage.getItem("isla.hide_on_fullscreen");
      if (savedFs !== null) setHideFullscreen(savedFs !== "false");
    } catch {}

    if (IS_TAURI) {
      invoke<boolean>("get_hide_on_fullscreen")
        .then(setHideFullscreen)
        .catch(() => {});
      invoke<GoogleAuthStatus>("get_google_account")
        .then(setAuthStatus)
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

  function updateWxCfg(patch: Partial<WeatherConfig>) {
    const next = { ...wxCfg(), ...patch };
    setWxCfg(next);
    saveWeatherConfig(next);
    setWxSavedMsg(true);
    window.setTimeout(() => setWxSavedMsg(false), 1800);
  }

  async function handleSaveGoogleClient(e: Event) {
    e.preventDefault();
    if (!IS_TAURI) return;
    setAuthMsg(null);
    try {
      const next = await invoke<GoogleAuthStatus>("save_google_oauth_client", {
        clientId: clientIdInput().trim(),
        clientSecret: clientSecretInput().trim() || null,
      });
      setAuthStatus(next);
      setShowClientSetup(false);
      setClientSecretInput("");
      setAuthMsg({
        kind: "ok",
        text: "Đã lưu an toàn trong Windows Credential Manager.",
      });
    } catch (err) {
      setAuthMsg({ kind: "err", text: String(err) });
    }
  }

  async function handleGoogleSignIn() {
    if (!IS_TAURI) {
      setAuthMsg({ kind: "err", text: "Đăng nhập Google PKCE cần chạy trong ứng dụng iSla." });
      return;
    }
    if (!authStatus().has_client_id) {
      navigateTo("account");
      setShowClientSetup(true);
      setAuthMsg({
        kind: "err",
        text: "Vui lòng nhập Google OAuth Desktop Client ID bên dưới trước khi đăng nhập (không lưu cứng vào Git).",
      });
      return;
    }

    setAuthBusy(true);
    setAuthMsg(null);
    try {
      const profile = await invoke<AccountProfile>("start_google_sign_in");
      setAuthStatus((prev) => ({ ...prev, profile }));
      setAuthMsg({ kind: "ok", text: `Đã đăng nhập thành công: ${profile.display_name}` });
    } catch (err) {
      setAuthMsg({ kind: "err", text: String(err) });
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleGoogleSignOut() {
    if (!IS_TAURI) return;
    try {
      const next = await invoke<GoogleAuthStatus>("sign_out_google");
      setAuthStatus(next);
      setAuthMsg({ kind: "ok", text: "Đã đăng xuất và xóa token khỏi Windows Credential Manager." });
    } catch (err) {
      setAuthMsg({ kind: "err", text: String(err) });
    }
  }

  function openMiniApp(id: string) {
    if (IS_TAURI) void invoke("open_mini_app", { id }).catch(() => {});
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
    <div class="set-shell">
      {/* ================= LEFT SIDEBAR (1:1 Image 8) ================= */}
      <aside class="set-sidebar">
        <div class="set-sidebar-top" onMouseDown={startDrag}>
          <div class="mac-traffic">
            <button class="mac-dot close" title="Đóng" onClick={closeWin} />
            <button class="mac-dot min" title="Thu nhỏ" onClick={minWin} />
            <span class="mac-dot max" />
          </div>
        </div>

        <div class="set-search-wrap">
          <div class="set-search-box">
            <span style={{ opacity: 0.55, "font-size": "12px" }}>🔍</span>
            <input
              class="set-search-input"
              placeholder="Tìm kiếm"
              value={searchQuery()}
              onInput={(e) => setSearchQuery(e.currentTarget.value)}
            />
          </div>
        </div>

        {/* Google Account Profile Card (1:1 Sebastian__ slot -> Google Avatar + Name!) */}
        <button
          class={`set-account-card ${activeTab() === "account" ? "is-active" : ""}`}
          onClick={() => navigateTo("account")}
        >
          <div class="set-avatar">
            <Show
              when={authStatus().profile?.avatar_url}
              fallback={<GoogleGLogo size={20} />}
            >
              {(url) => <img src={url()} alt={authStatus().profile?.display_name ?? "Avatar"} />}
            </Show>
          </div>
          <div class="set-account-meta">
            <span class="set-account-name">
              {authStatus().profile?.display_name ?? "Đăng nhập bằng Google"}
            </span>
            <span class="set-account-sub">
              {authStatus().profile?.email ?? "Đồng bộ Lịch, Ghi chú & Lời nhắc"}
            </span>
          </div>
        </button>

        {/* Grouped Navigation Rows */}
        <nav class="set-nav-scroll">
          <For each={filteredNav()}>
            {(item, idx) => {
              const prevGroup = () => (idx() > 0 ? filteredNav()[idx() - 1]?.group : item.group);
              return (
                <>
                  <Show when={idx() > 0 && prevGroup() !== item.group}>
                    <div class="set-nav-spacer" />
                  </Show>
                  <button
                    class={`set-nav-row ${activeTab() === item.id ? "is-active" : ""}`}
                    onClick={() => navigateTo(item.id)}
                  >
                    <span class="set-nav-icon" style={{ background: item.iconBg }}>
                      {item.glyph}
                    </span>
                    <span>{item.label}</span>
                  </button>
                </>
              );
            }}
          </For>
        </nav>
      </aside>

      {/* ================= RIGHT DETAIL PANE (1:1 Image 8) ================= */}
      <main class="set-main">
        <header class="set-header" onMouseDown={startDrag}>
          <div class="set-history-pill">
            <button
              class="set-hist-btn"
              disabled={historyIdx() <= 0}
              onClick={goBack}
              title="Quay lại"
            >
              ‹
            </button>
            <span class="set-hist-sep" />
            <button
              class="set-hist-btn"
              disabled={historyIdx() >= historyStack().length - 1}
              onClick={goForward}
              title="Tiến tới"
            >
              ›
            </button>
          </div>
          <span class="set-header-title">{pageTitle()}</span>
        </header>

        <div class="set-content">
          <Switch>
            {/* ==================== 1. GOOGLE ACCOUNT ==================== */}
            <Match when={activeTab() === "account"}>
              <div class="set-card">
                <div class="set-hero-top">
                  <div class="set-hero-left">
                    <div class="set-avatar" style={{ width: "48px", height: "48px" }}>
                      <Show
                        when={authStatus().profile?.avatar_url}
                        fallback={<GoogleGLogo size={24} />}
                      >
                        {(url) => <img src={url()} alt="Google Avatar" />}
                      </Show>
                    </div>
                    <div class="set-row-meta">
                      <div class="set-row-title" style={{ "font-size": "15px" }}>
                        {authStatus().profile?.display_name ?? "Tài khoản Google"}
                      </div>
                      <div class="set-row-sub">
                        {authStatus().profile
                          ? authStatus().profile!.email
                          : "Đăng nhập qua trình duyệt hệ thống bằng OAuth 2.0 PKCE (hỗ trợ 2FA & Passkey) để hiện ảnh đại diện, tên và đồng bộ dữ liệu."}
                      </div>
                    </div>
                  </div>
                  <Show
                    when={authStatus().profile}
                    fallback={
                      <button
                        class="set-pill-btn is-google"
                        disabled={authBusy()}
                        onClick={() => void handleGoogleSignIn()}
                      >
                        <GoogleGLogo size={15} />
                        <span>{authBusy() ? "Đang chờ trình duyệt..." : "Đăng nhập bằng Google"}</span>
                      </button>
                    }
                  >
                    <button
                      class="set-pill-btn is-danger"
                      onClick={() => void handleGoogleSignOut()}
                    >
                      Đăng xuất
                    </button>
                  </Show>
                </div>

                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Trạng thái kết nối</div>
                    <div class="set-status-dot">
                      <span
                        class={authStatus().profile ? "set-dot-green" : "set-dot-gray"}
                      />
                      <span>
                        {authStatus().profile
                          ? "Đã kết nối · Token bảo vệ trong Windows Credential Manager"
                          : authStatus().has_client_id
                            ? `Sẵn sàng đăng nhập (Client ID: ${authStatus().client_id_hint})`
                            : "Chưa cấu hình Google Desktop Client ID"}
                      </span>
                    </div>
                  </div>
                  <button
                    class="set-pill-btn"
                    onClick={() => setShowClientSetup(!showClientSetup())}
                  >
                    {showClientSetup() ? "Đóng cấu hình" : "Cấu hình OAuth..."}
                  </button>
                </div>
              </div>

              <Show when={authMsg()}>
                {(m) => (
                  <div style={{ "margin-top": "10px", "padding-left": "4px" }}>
                    <span class={m().kind === "ok" ? "set-msg-ok" : "set-msg-err"}>
                      {m().text}
                    </span>
                  </div>
                )}
              </Show>

              <Show when={showClientSetup()}>
                <div class="set-group-title">Cấu hình Google OAuth 2.0 Desktop (PKCE)</div>
                <form class="set-card" onSubmit={(e) => void handleSaveGoogleClient(e)}>
                  <div class="set-row" style={{ "flex-direction": "column", "align-items": "stretch" }}>
                    <div class="set-row-title">Google OAuth Client ID (Desktop App)</div>
                    <div class="set-row-sub">
                      Tạo tại Google Cloud Console → Credentials → OAuth Client ID (Desktop app). Lưu an toàn trong Windows Credential Manager, không ghi vào mã nguồn.
                    </div>
                    <input
                      class="set-input"
                      placeholder="xxxx.apps.googleusercontent.com"
                      value={clientIdInput()}
                      onInput={(e) => setClientIdInput(e.currentTarget.value)}
                    />
                  </div>
                  <div class="set-row" style={{ "flex-direction": "column", "align-items": "stretch" }}>
                    <div class="set-row-title">Client Secret (tùy chọn với Google Desktop Client)</div>
                    <input
                      class="set-input"
                      type="password"
                      placeholder="GOCSPX-... (nếu Google Cloud yêu cầu)"
                      value={clientSecretInput()}
                      onInput={(e) => setClientSecretInput(e.currentTarget.value)}
                    />
                  </div>
                  <div class="set-row" style={{ "justify-content": "flex-end" }}>
                    <button type="submit" class="set-pill-btn is-blue">
                      Lưu cấu hình bảo mật
                    </button>
                  </div>
                </form>
              </Show>

              <div class="set-group-title">Quyền đồng bộ tối thiểu (Least-Privilege)</div>
              <div class="set-card">
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Hồ sơ Google (Tên & Ảnh đại diện)</div>
                    <div class="set-row-sub">Hiển thị trực tiếp trên thanh bên Cài đặt iSla</div>
                  </div>
                  <span class="set-dot-green" />
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Google Calendar · Google Tasks · Drive appDataFolder</div>
                    <div class="set-row-sub">Không truy cập tệp cá nhân trên Google Drive của bạn</div>
                  </div>
                  <span style={{ opacity: 0.65, "font-size": "12px" }}>Phase 3</span>
                </div>
              </div>
            </Match>

            {/* ==================== 2. DYNAMIC ISLAND ==================== */}
            <Match when={activeTab() === "notch"}>
              <div class="set-card">
                <div class="set-hero-top">
                  <div class="set-hero-left">
                    <div
                      class="set-hero-icon"
                      style={{ background: "linear-gradient(180deg, #3a3a40, #1c1c1e)" }}
                    >
                      ▬
                    </div>
                    <div class="set-row-meta">
                      <div class="set-row-title" style={{ "font-size": "14.5px" }}>
                        iSla Dynamic Island
                      </div>
                      <div class="set-row-sub">
                        Tự động ẩn khỏi màn hình khi xem Video toàn màn hình (YouTube, VLC, F11) hoặc trình chiếu Slide.
                      </div>
                    </div>
                  </div>
                  <AppleToggle checked={hideFullscreen()} onToggle={toggleHideFullscreen} />
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Notch Overlay (40Hz Hit-Test & Win+D Shield)</div>
                    <div class="set-status-dot">
                      <span class="set-dot-green" />
                      <span>Đang hoạt động</span>
                    </div>
                  </div>
                  <span style={{ opacity: 0.6, "font-size": "12px" }}>Chuột phải để mở Dock</span>
                </div>
              </div>

              <div class="set-group-title">Hoạt động trực tiếp (Live Activities)</div>
              <div class="set-card">
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Media SMTC & Playdeck</div>
                    <div class="set-row-sub">Hiển thị bìa nhạc, sóng âm, tua bài trực tiếp từ Spotify / Trình duyệt</div>
                  </div>
                  <span class="set-dot-green" />
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Tai nghe Bluetooth & % Pin</div>
                    <div class="set-row-sub">Tự động hiện vòng pin xanh và thẻ kết nối khi bật tai nghe Bluetooth</div>
                  </div>
                  <span class="set-dot-green" />
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Cuộc họp trực tuyến & Quyền riêng tư</div>
                    <div class="set-row-sub">Zoom, Google Meet, Discord, Teams, Zalo · Chấm màu Mic / Camera / Vị trí</div>
                  </div>
                  <span class="set-dot-green" />
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Bộ đếm giờ (Timer Dial)</div>
                    <div class="set-row-sub">Bấm chuột phải Notch → Đồng hồ để xoay hẹn giờ với hiệu ứng Apple Blur Morph</div>
                  </div>
                  <span class="set-dot-green" />
                </div>
              </div>
            </Match>

            {/* ==================== 3. HUDS & SHORTCUTS ==================== */}
            <Match when={activeTab() === "huds"}>
              <div class="set-card">
                <div class="set-hero-top">
                  <div class="set-hero-left">
                    <div class="set-hero-icon" style={{ background: "#ff9f0a" }}>
                      ⌨
                    </div>
                    <div class="set-row-meta">
                      <div class="set-row-title" style={{ "font-size": "14.5px" }}>
                        System HUDs & Phím điều hướng
                      </div>
                      <div class="set-row-sub">
                        Thay thế hoàn toàn OSD mặc định của Windows bằng HUD co-nở mượt trên Dynamic Island.
                      </div>
                    </div>
                  </div>
                  <span class="set-msg-ok">Đang bật</span>
                </div>
              </div>

              <div class="set-group-title">Các HUD đang hoạt động</div>
              <div class="set-card">
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Win + Phím mũi tên (Chia vị trí cửa sổ)</div>
                    <div class="set-row-sub">Tự động chuyển sang 4 icon vị trí cửa sổ thực tế (trái, phải, góc tư, phóng to, thu nhỏ)</div>
                  </div>
                  <span class="set-dot-green" />
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Chuyển ngôn ngữ bàn phím (Win + Space / Alt + Shift)</div>
                    <div class="set-row-sub">Chặn bấm nhầm phím Win đơn lẻ mở Start Menu</div>
                  </div>
                  <span class="set-dot-green" />
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">CapsLock · Clipboard Copy (Ctrl+C)</div>
                    <div class="set-row-sub">Xem nhanh văn bản vừa sao chép hoặc loại Hình ảnh / Tệp tin</div>
                  </div>
                  <span class="set-dot-green" />
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Pin sạc, Pin yếu, Chế độ máy bay & Wi-Fi</div>
                    <div class="set-row-sub">Tự động báo khi cắm sạc, pin ≤ 20% / 10%, hoặc mất kết nối mạng</div>
                  </div>
                  <span class="set-dot-green" />
                </div>
              </div>
            </Match>

            {/* ==================== 4. AUDIO & DISPLAY ==================== */}
            <Match when={activeTab() === "audio"}>
              <div class="set-card">
                <div class="set-hero-top">
                  <div class="set-hero-left">
                    <div class="set-hero-icon" style={{ background: "#0a84ff" }}>
                      🔊
                    </div>
                    <div class="set-row-meta">
                      <div class="set-row-title" style={{ "font-size": "14.5px" }}>
                        Điều khiển Âm thanh & Độ sáng trực tiếp
                      </div>
                      <div class="set-row-sub">
                        Điều chỉnh trực tiếp loa hệ thống (CoreAudio) và độ sáng màn hình laptop (\\.\LCD).
                      </div>
                    </div>
                  </div>
                  <AppleToggle
                    checked={!mutedVal()}
                    onToggle={() => {
                      const nextMuted = !mutedVal();
                      setMutedVal(nextMuted);
                      if (IS_TAURI) void invoke("set_system_mute", { muted: nextMuted }).catch(() => {});
                    }}
                  />
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Âm lượng hệ thống ({volumeVal()}%)</div>
                    <div class="set-row-sub">Kéo để thay đổi âm lượng ngay lập tức</div>
                  </div>
                  <input
                    class="set-slider"
                    type="range"
                    min="0"
                    max="100"
                    value={volumeVal()}
                    onInput={(e) => {
                      const v = Number(e.currentTarget.value);
                      setVolumeVal(v);
                      if (IS_TAURI) void invoke("set_system_volume", { percent: v }).catch(() => {});
                    }}
                  />
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Độ sáng màn hình ({brightnessVal()}%)</div>
                    <div class="set-row-sub">Áp dụng cho màn hình laptop hỗ trợ điều chỉnh phần cứng</div>
                  </div>
                  <input
                    class="set-slider"
                    type="range"
                    min="5"
                    max="100"
                    value={brightnessVal()}
                    onInput={(e) => {
                      const v = Number(e.currentTarget.value);
                      setBrightnessVal(v);
                      if (IS_TAURI) {
                        void invoke("set_system_brightness", { percent: v }).catch(() => {});
                      }
                    }}
                  />
                </div>
              </div>
            </Match>

            {/* ==================== 5. WEATHER DATA SOURCES ==================== */}
            <Match when={activeTab() === "weather"}>
              <div class="set-card">
                <div class="set-hero-top">
                  <div class="set-hero-left">
                    <div
                      class="set-hero-icon"
                      style={{ background: "linear-gradient(180deg, #38bdf8, #0284c7)" }}
                    >
                      ☀
                    </div>
                    <div class="set-row-meta">
                      <div class="set-row-title" style={{ "font-size": "14.5px" }}>
                        Nguồn dữ liệu Thời tiết
                      </div>
                      <div class="set-row-sub">
                        Mọi thông tin thời tiết trong iSla đều công bố rõ nguồn cung cấp. Chọn nguồn ưu tiên bên dưới để đồng bộ tức thì.
                      </div>
                    </div>
                  </div>
                  <Show when={wxSavedMsg()}>
                    <span class="set-msg-ok">✓ Đã lưu</span>
                  </Show>
                </div>
              </div>

              <div class="set-group-title">Nhà cung cấp dữ liệu</div>
              <div class="set-card">
                <For each={WEATHER_PROVIDERS}>
                  {(p) => {
                    const isSel = () => wxCfg().provider === p.id;
                    return (
                      <div class="set-row">
                        <div class="set-row-meta">
                          <div class="set-row-title">
                            {p.name}{" "}
                            <span style={{ opacity: 0.5, "font-size": "11.5px" }}>({p.domain})</span>
                          </div>
                          <div class="set-row-sub">{p.desc}</div>
                        </div>
                        <button
                          class={`set-pill-btn ${isSel() ? "is-blue" : ""}`}
                          onClick={() => updateWxCfg({ provider: p.id as WeatherProviderId })}
                        >
                          {isSel() ? "Đang dùng" : "Chọn"}
                        </button>
                      </div>
                    );
                  }}
                </For>
              </div>

              <Show when={wxCfg().provider === "openweathermap"}>
                <div class="set-group-title">Khóa API OpenWeatherMap</div>
                <div class="set-card">
                  <div class="set-row">
                    <input
                      class="set-input"
                      type="password"
                      placeholder="Nhập OpenWeatherMap API key cá nhân..."
                      value={wxCfg().owmApiKey}
                      onInput={(e) => updateWxCfg({ owmApiKey: e.currentTarget.value })}
                    />
                  </div>
                </div>
              </Show>

              <Show when={wxCfg().provider === "weatherapi"}>
                <div class="set-group-title">Khóa API WeatherAPI.com</div>
                <div class="set-card">
                  <div class="set-row">
                    <input
                      class="set-input"
                      type="password"
                      placeholder="Nhập WeatherAPI.com API key cá nhân..."
                      value={wxCfg().weatherApiKey}
                      onInput={(e) => updateWxCfg({ weatherApiKey: e.currentTarget.value })}
                    />
                  </div>
                </div>
              </Show>

              <div class="set-group-title">Đơn vị hiển thị</div>
              <div class="set-card">
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Nhiệt độ</div>
                  </div>
                  <div style={{ display: "flex", gap: "6px" }}>
                    <button
                      class={`set-pill-btn ${wxCfg().tempUnit === "c" ? "is-blue" : ""}`}
                      onClick={() => updateWxCfg({ tempUnit: "c" })}
                    >
                      °C
                    </button>
                    <button
                      class={`set-pill-btn ${wxCfg().tempUnit === "f" ? "is-blue" : ""}`}
                      onClick={() => updateWxCfg({ tempUnit: "f" })}
                    >
                      °F
                    </button>
                  </div>
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Tốc độ gió</div>
                  </div>
                  <div style={{ display: "flex", gap: "6px" }}>
                    <button
                      class={`set-pill-btn ${wxCfg().windUnit === "kmh" ? "is-blue" : ""}`}
                      onClick={() => updateWxCfg({ windUnit: "kmh" })}
                    >
                      km/h
                    </button>
                    <button
                      class={`set-pill-btn ${wxCfg().windUnit === "mph" ? "is-blue" : ""}`}
                      onClick={() => updateWxCfg({ windUnit: "mph" })}
                    >
                      mph
                    </button>
                  </div>
                </div>
              </div>
            </Match>

            {/* ==================== 6. MINI-APPS LAUNCHER ==================== */}
            <Match when={activeTab() === "apps"}>
              <div class="set-group-title" style={{ "margin-top": "4px" }}>
                Bộ ứng dụng Mini-Apps của iSla (0 MB RAM khi đóng)
              </div>
              <div class="set-card">
                <div class="set-row">
                  <div class="set-hero-left" style={{ "align-items": "center" }}>
                    <CalculatorAppIcon size={32} />
                    <div class="set-row-meta">
                      <div class="set-row-title">Máy tính</div>
                      <div class="set-row-sub">Cơ bản, Khoa học, Lập trình viên, Chuyển đổi đơn vị, RPN & Lịch sử</div>
                    </div>
                  </div>
                  <button class="set-pill-btn" onClick={() => openMiniApp("calculator")}>Mở</button>
                </div>
                <div class="set-row">
                  <div class="set-hero-left" style={{ "align-items": "center" }}>
                    <LiveWeatherAppIcon size={32} />
                    <div class="set-row-meta">
                      <div class="set-row-title">Thời tiết</div>
                      <div class="set-row-sub">Theme bầu trời theo thời gian thực, AQI, gió, pha trăng & đa nguồn dữ liệu</div>
                    </div>
                  </div>
                  <button class="set-pill-btn" onClick={() => openMiniApp("weather")}>Mở</button>
                </div>
                <div class="set-row">
                  <div class="set-hero-left" style={{ "align-items": "center" }}>
                    <NotesAppIcon size={32} />
                    <div class="set-row-meta">
                      <div class="set-row-title">Ghi chú</div>
                      <div class="set-row-sub">Bố cục 3 cột Liquid Glass, quản lý thư mục & lưu cục bộ</div>
                    </div>
                  </div>
                  <button class="set-pill-btn" onClick={() => openMiniApp("notes")}>Mở</button>
                </div>
                <div class="set-row">
                  <div class="set-hero-left" style={{ "align-items": "center" }}>
                    <RemindersAppIcon size={32} />
                    <div class="set-row-meta">
                      <div class="set-row-title">Lời nhắc</div>
                      <div class="set-row-sub">5 danh sách thông minh, gắn cờ & lên lịch hôm nay</div>
                    </div>
                  </div>
                  <button class="set-pill-btn" onClick={() => openMiniApp("reminders")}>Mở</button>
                </div>
                <div class="set-row">
                  <div class="set-hero-left" style={{ "align-items": "center" }}>
                    <LiveCalendarAppIcon size={32} />
                    <div class="set-row-meta">
                      <div class="set-row-title">Lịch</div>
                      <div class="set-row-sub">Xem theo Ngày, Tuần, Tháng, Năm kèm ngày lễ Việt Nam</div>
                    </div>
                  </div>
                  <button class="set-pill-btn" onClick={() => openMiniApp("calendar")}>Mở</button>
                </div>
              </div>
            </Match>

            {/* ==================== 7. GENERAL & QUIT ==================== */}
            <Match when={activeTab() === "general"}>
              <div class="set-card">
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">iSla Desktop</div>
                    <div class="set-row-sub">Phiên bản 0.1.0 · Rust + Tauri v2 + SolidJS · Clean-Room MIT</div>
                  </div>
                  <span style={{ opacity: 0.65, "font-size": "12px" }}>v0.1.0</span>
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Phím tắt thoát nhanh toàn hệ thống</div>
                    <div class="set-row-sub">Đóng sạch iSla từ bất kỳ cửa sổ nào trên Windows</div>
                  </div>
                  <code>Ctrl + Alt + Shift + F11</code>
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Thoát iSla ngay</div>
                    <div class="set-row-sub">Đóng Dynamic Island và giải phóng toàn bộ tiến trình nền</div>
                  </div>
                  <button
                    class="set-pill-btn is-danger"
                    onClick={() => {
                      if (IS_TAURI) void invoke("quit_isla");
                    }}
                  >
                    Thoát iSla
                  </button>
                </div>
              </div>
            </Match>
          </Switch>
        </div>
      </main>
    </div>
  );
}
