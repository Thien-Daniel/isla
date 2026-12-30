import { For, Match, Show, Switch, createEffect, createMemo, createSignal, onMount } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  WEATHER_PROVIDERS,
  WeatherConfig,
  WeatherProviderId,
  loadWeatherConfig,
  loadWeatherConfigWithKeys,
  saveWeatherApiKeysSecure,
  saveWeatherConfig,
} from "../weather/weatherSources";
import {
  CalculatorAppIcon,
  LiveCalendarAppIcon,
  LiveWeatherAppIcon,
  NotesAppIcon,
  RemindersAppIcon,
} from "../../notch/AppIcons";
import { setAppLang, tr, useAppLang, useAppLangPref, useWacosLang } from "../../i18n";
import {
  PopupPrefKey,
  countEnabledPopups,
  setAllPopupPrefs,
  setPopupPref,
  usePopupPrefs,
} from "../../popupPrefs";
import { scheduleMiniAppReveal } from "../miniAppReady";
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
  has_saved_session: boolean;
  using_builtin_client: boolean;
  client_id_hint: string | null;
}

interface GoogleSyncSnapshot {
  profile: AccountProfile;
  calendar_events: Array<{ id: string; title: string; date: string; start_hour?: number | null }>;
  tasks: Array<{ id: string; text: string; done: boolean; due_date?: string | null }>;
  synced_at: string;
}

interface WacosModeStatus {
  enabled: boolean;
  wacos_installed: boolean;
}

type SettingsTab =
  | "account"
  | "notch"
  | "popups"
  | "audio"
  | "weather"
  | "apps"
  | "language"
  | "general";

const HIDDEN_IN_WACOS: ReadonlySet<SettingsTab> = new Set(["account", "weather", "apps"]);

interface PopupToggleDef {
  key: PopupPrefKey;
  viTitle: string;
  enTitle: string;
  viSub: string;
  enSub: string;
}

interface PopupGroupDef {
  viTitle: string;
  enTitle: string;
  items: PopupToggleDef[];
}

const POPUP_GROUPS: PopupGroupDef[] = [
  {
    viTitle: "Clipboard & Bàn phím",
    enTitle: "Clipboard & Keyboard",
    items: [
      {
        key: "clipboard",
        viTitle: "Clipboard Copy (Ctrl+C)",
        enTitle: "Clipboard Copy (Ctrl+C)",
        viSub:
          "Tắt hoàn toàn theo dõi sao chép & không gọi Win32 OpenClipboard (hữu ích nếu bị lỗi copy/paste)",
        enSub:
          "Completely disables copy watching & never calls Win32 OpenClipboard (fixes copy/paste conflicts)",
      },
      {
        key: "caps_lock",
        viTitle: "CapsLock",
        enTitle: "CapsLock",
        viSub: "Hiện pop-up khi bật hoặc tắt phím CapsLock",
        enSub: "Show popup when CapsLock is turned on or off",
      },
      {
        key: "language",
        viTitle: "Chuyển ngôn ngữ bàn phím",
        enTitle: "Input Language Switch",
        viSub: "Hiện mã ngôn ngữ khi bấm Win + Space / Alt + Shift / Ctrl + Shift",
        enSub: "Show language HUD on Win + Space / Alt + Shift / Ctrl + Shift",
      },
      {
        key: "arrow_keys",
        viTitle: "Phím mũi tên",
        enTitle: "Arrow Keys",
        viSub: "Hiện 4 mũi tên điều hướng khi bấm ← ↑ ↓ →",
        enSub: "Show directional arrow HUD when pressing ← ↑ ↓ →",
      },
      {
        key: "window_snap",
        viTitle: "Chia vị trí cửa sổ (Win + Mũi tên)",
        enTitle: "Window Snap (Win + Arrows)",
        viSub: "Hiện 4 biểu tượng vị trí cửa sổ khi chia màn hình, phóng to hoặc thu nhỏ",
        enSub: "Show 4 snap-zone icons when tiling, maximizing, or minimizing windows",
      },
    ],
  },
  {
    viTitle: "Âm thanh, Màn hình, Pin & Mạng",
    enTitle: "Audio, Display, Battery & Network",
    items: [
      {
        key: "volume",
        viTitle: "Âm lượng (Volume)",
        enTitle: "Volume",
        viSub: "Hiện thanh trượt âm lượng khi thay đổi loa hệ thống",
        enSub: "Show volume slider popup when system volume changes",
      },
      {
        key: "mute",
        viTitle: "Im lặng (SilentMode / Mute)",
        enTitle: "SilentMode / Mute",
        viSub: "Hiện chuông báo khi bật hoặc tắt tiếng hệ thống",
        enSub: "Show mute bell popup when audio is muted or unmuted",
      },
      {
        key: "brightness",
        viTitle: "Độ sáng màn hình",
        enTitle: "Display Brightness",
        viSub: "Hiện thanh độ sáng khi điều chỉnh đèn nền laptop",
        enSub: "Show brightness slider popup when display brightness changes",
      },
      {
        key: "battery_charging",
        viTitle: "Cắm sạc pin",
        enTitle: "Battery Charging",
        viSub: "Hiện thông báo xanh lá khi cắm bộ sạc",
        enSub: "Show green charging popup when power is plugged in",
      },
      {
        key: "low_battery",
        viTitle: "Cảnh báo pin yếu (≤ 20% / 10%)",
        enTitle: "Low Battery Alert (≤ 20% / 10%)",
        viSub: "Hiện cảnh báo đỏ khi pin xuống ngưỡng 20% hoặc 10%",
        enSub: "Show red low battery alert at 20% or 10%",
      },
      {
        key: "wifi",
        viTitle: "Wi-Fi / Kết nối mạng",
        enTitle: "Wi-Fi / Network Status",
        viSub: "Hiện thẻ thông báo khi kết nối hoặc mất mạng Wi-Fi",
        enSub: "Show popup when Wi-Fi connects or disconnects",
      },
      {
        key: "airplane_mode",
        viTitle: "Chế độ máy bay",
        enTitle: "Airplane Mode",
        viSub: "Hiện cảnh báo khi bật hoặc tắt Chế độ máy bay",
        enSub: "Show popup when Airplane Mode is toggled",
      },
    ],
  },
  {
    viTitle: "Quyền riêng tư, Tai nghe & Hoạt động",
    enTitle: "Privacy, Devices & Live Activities",
    items: [
      {
        key: "privacy",
        viTitle: "Cảnh báo quyền riêng tư (chấm màu)",
        enTitle: "Privacy Alerts (Color Dots)",
        viSub: "Ẩn/hiện chấm màu xanh lá (Camera), cam (Mic), xanh dương (Vị trí) và pop-up In Use",
        enSub: "Show/hide green (Camera), orange (Mic), blue (Location) dots and In Use popup",
      },
      {
        key: "bluetooth",
        viTitle: "Pop-up Tai nghe Bluetooth & % Pin",
        enTitle: "Bluetooth Earbuds & Battery Popup",
        viSub: "Tự hiện thẻ kết nối tai nghe 3D và vòng pin khi kết nối Bluetooth",
        enSub: "Auto-show earbuds connection card and battery ring on Bluetooth connect",
      },
      {
        key: "meeting",
        viTitle: "Cuộc họp trực tuyến (Zoom / Meet / Discord)",
        enTitle: "Live Meetings (Zoom / Meet / Discord)",
        viSub: "Tự hiện thẻ điều khiển cuộc gọi và vòng tròn cuộc gọi bên trái đảo",
        enSub: "Auto-show call controls card and compact call bubble on the left",
      },
      {
        key: "media",
        viTitle: "Hoạt động Media (SMTC)",
        enTitle: "Media Live Activity (SMTC)",
        viSub: "Tự hiện bìa nhạc & sóng âm thu gọn khi phát nhạc (bấm đảo vẫn mở Playdeck)",
        enSub: "Auto-show compact artwork & waveform during playback (clicking island still opens Playdeck)",
      },
    ],
  },
  {
    viTitle: "Hệ thống & Chế độ hiển thị",
    enTitle: "System & Display Modes",
    items: [
      {
        key: "fullscreen_mode",
        viTitle: "Pop-up Full Screen / Gaming Mode",
        enTitle: "Full Screen / Gaming Mode Banner",
        viSub: "Tắt vẫn tự ẩn đảo khi vào toàn màn hình (theo công tắc bên Dynamic Island) nhưng không hiện banner báo",
        enSub: "When off, auto-hide in fullscreen still works silently without showing the mode banner",
      },
      {
        key: "welcome",
        viTitle: "Welcome to iSla (Khởi động / Mở khóa / Khóa máy)",
        enTitle: "Welcome to iSla (Startup / Unlock / Lock)",
        viSub: "Hiện hiệu ứng chữ viết tay chào mừng khi mở app hoặc khóa/mở khóa Windows",
        enSub: "Show handwritten greeting animation on launch or Windows lock/unlock",
      },
    ],
  },
];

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
  vi: string;
  en: string;
  group: number;
  iconBg: string;
  glyph: string;
  keywords: string;
}> = [
  {
    id: "notch",
    vi: "Dynamic Island",
    en: "Dynamic Island",
    group: 1,
    iconBg: "linear-gradient(180deg, #3a3a40, #1e1e22)",
    glyph: "▬",
    keywords: "notch dynamic island fullscreen media bluetooth privacy welcome",
  },
  {
    id: "popups",
    vi: "Pop-up trên Đảo",
    en: "Island Popups",
    group: 1,
    iconBg: "#ff453a",
    glyph: "✦",
    keywords:
      "popup pop-up hud copy paste clipboard capslock language arrow snap volume mute silent brightness battery charging wifi airplane privacy color mau bluetooth tai nghe earbuds call meeting media welcome fullscreen gaming",
  },
  {
    id: "audio",
    vi: "Âm thanh & Màn hình",
    en: "Sound & Display",
    group: 1,
    iconBg: "#0a84ff",
    glyph: "🔊",
    keywords: "volume brightness audio mute screen display",
  },
  {
    id: "weather",
    vi: "Thời tiết & Nguồn",
    en: "Weather & Sources",
    group: 2,
    iconBg: "linear-gradient(180deg, #38bdf8, #0284c7)",
    glyph: "☀",
    keywords: "weather source open-meteo wttr openweathermap weatherapi api key",
  },
  {
    id: "apps",
    vi: "Ứng dụng nhỏ",
    en: "Mini-Apps",
    group: 2,
    iconBg: "#bf5af2",
    glyph: "⊞",
    keywords: "calculator weather notes reminders calendar mini apps",
  },
  {
    id: "language",
    vi: "Ngôn ngữ & Vùng",
    en: "Language & Region",
    group: 3,
    iconBg: "#007aff",
    glyph: "🌐",
    keywords: "ngon ngu language vietnamese english tieng viet locale region",
  },
  {
    id: "general",
    vi: "Cài đặt chung",
    en: "General",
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
  const [wacosMode, setWacosMode] = createSignal<boolean>(false);
  const [wacosInstalled, setWacosInstalled] = createSignal<boolean>(false);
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
    has_saved_session: false,
    using_builtin_client: false,
    client_id_hint: null,
  });
  const [clientIdInput, setClientIdInput] = createSignal<string>("");
  const [clientSecretInput, setClientSecretInput] = createSignal<string>("");
  const [showClientSetup, setShowClientSetup] = createSignal<boolean>(false);
  const [authBusy, setAuthBusy] = createSignal<boolean>(false);
  const [syncBusy, setSyncBusy] = createSignal<boolean>(false);
  const [lastSyncInfo, setLastSyncInfo] = createSignal<string>("");
  const [authMsg, setAuthMsg] = createSignal<{ kind: "ok" | "err"; text: string } | null>(null);
  let jsonFileInputRef: HTMLInputElement | undefined;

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

  const lang = useAppLang();
  const langPref = useAppLangPref();
  const wacosLang = useWacosLang();
  const popupPrefs = usePopupPrefs();
  const popupCount = createMemo(() => countEnabledPopups(popupPrefs()));

  createEffect(() => {
    document.title = tr("Cài đặt", "Settings");
  });

  const autoLangSublabel = createMemo(() => {
    const srcVi = wacosLang() ? "WacOS" : "Hệ thống";
    const srcEn = wacosLang() ? "WacOS" : "System";
    const activeVi = lang() === "en" ? "English" : "Tiếng Việt";
    const activeEn = lang() === "en" ? "English" : "Vietnamese";
    return tr(
      `Theo ${srcVi} (đang dùng: ${activeVi})`,
      `Following ${srcEn} (active: ${activeEn})`
    );
  });

  const pageTitle = createMemo(() => {
    if (activeTab() === "account") return tr("Tài khoản Google", "Google Account");
    const found = NAV_ITEMS.find((i) => i.id === activeTab());
    return found ? tr(found.vi, found.en) : tr("Cài đặt", "Settings");
  });

  const filteredNav = createMemo(() => {
    const base = wacosMode()
      ? NAV_ITEMS.filter((i) => !HIDDEN_IN_WACOS.has(i.id))
      : NAV_ITEMS;
    const q = searchQuery().trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (i) =>
        i.vi.toLowerCase().includes(q) ||
        i.en.toLowerCase().includes(q) ||
        i.keywords.toLowerCase().includes(q)
    );
  });

  function loadStandaloneData() {
    if (!IS_TAURI) return;
    void loadWeatherConfigWithKeys().then(setWxCfg);
    invoke<GoogleAuthStatus>("get_google_account")
      .then((st) => {
        setAuthStatus(st);
        // Auto-recover profile if a valid Keyring OAuth token exists (e.g. upgraded from legacy build)
        if (st.has_saved_session && !st.profile) {
          void handleGoogleSyncNow();
        }
      })
      .catch(() => {});
  }

  onMount(() => {
    scheduleMiniAppReveal();
    let savedWacosOverride: boolean | null = null;
    try {
      const requestedTabRaw = localStorage.getItem("isla.settings.initial_tab");
      if (requestedTabRaw) {
        localStorage.removeItem("isla.settings.initial_tab");
        const requestedTab = (
          requestedTabRaw === "huds" ? "popups" : requestedTabRaw
        ) as SettingsTab;
        setHistoryStack([requestedTab]);
        setHistoryIdx(0);
      }
      const savedFs = localStorage.getItem("isla.hide_on_fullscreen");
      if (savedFs !== null) setHideFullscreen(savedFs !== "false");
      const savedWacos = localStorage.getItem("isla.wacos_mode");
      if (savedWacos === "true" || savedWacos === "false") {
        savedWacosOverride = savedWacos === "true";
      }
    } catch {}

    if (IS_TAURI) {
      invoke<boolean>("get_hide_on_fullscreen")
        .then(setHideFullscreen)
        .catch(() => {});
      const statusPromise =
        savedWacosOverride !== null
          ? invoke<WacosModeStatus>("set_wacos_mode", { enabled: savedWacosOverride })
          : invoke<WacosModeStatus>("get_wacos_mode");
      void statusPromise
        .then((st) => {
          setWacosMode(st.enabled);
          setWacosInstalled(st.wacos_installed);
          if (st.enabled && HIDDEN_IN_WACOS.has(activeTab())) {
            setHistoryStack(["notch"]);
            setHistoryIdx(0);
          }
          if (!st.enabled) {
            loadStandaloneData();
          }
        })
        .catch(() => {
          loadStandaloneData();
        });
    }
  });

  function toggleWacosMode() {
    const next = !wacosMode();
    setWacosMode(next);
    try {
      localStorage.setItem("isla.wacos_mode", String(next));
    } catch {}
    if (IS_TAURI) {
      void invoke<WacosModeStatus>("set_wacos_mode", { enabled: next })
        .then((st) => setWacosInstalled(st.wacos_installed))
        .catch(() => {});
    }
    if (next && HIDDEN_IN_WACOS.has(activeTab())) {
      setHistoryStack(["notch"]);
      setHistoryIdx(0);
    }
    if (!next) {
      loadStandaloneData();
    }
  }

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
    if (patch.owmApiKey !== undefined || patch.weatherApiKey !== undefined) {
      void saveWeatherApiKeysSecure(patch.owmApiKey, patch.weatherApiKey).catch(() => {});
    } else {
      saveWeatherConfig(next);
    }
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
      setAuthStatus((prev) => ({ ...prev, profile, has_saved_session: true }));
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
      setLastSyncInfo("");
      // Purge synced Google Calendar events & Google Tasks from local cache on sign-out
      try {
        const rawCal = localStorage.getItem("isla.calendar.events.v2");
        if (rawCal) {
          const filtered = (JSON.parse(rawCal) as Array<{ id: string }>).filter(
            (e) => !e.id.startsWith("gcal-")
          );
          localStorage.setItem("isla.calendar.events.v2", JSON.stringify(filtered));
        }
        const rawRem = localStorage.getItem("isla.reminders.items.v2");
        if (rawRem) {
          const filtered = (JSON.parse(rawRem) as Array<{ id: string }>).filter(
            (t) => !t.id.startsWith("gtask-")
          );
          localStorage.setItem("isla.reminders.items.v2", JSON.stringify(filtered));
        }
      } catch {}
      setAuthMsg({
        kind: "ok",
        text: "Đã thu hồi quyền trên Google, xóa token khỏi Credential Manager và dọn dữ liệu đồng bộ cục bộ.",
      });
    } catch (err) {
      setAuthMsg({ kind: "err", text: String(err) });
    }
  }

  async function handleGoogleSyncNow() {
    if (!IS_TAURI) return;
    setSyncBusy(true);
    setAuthMsg(null);
    try {
      const snap = await invoke<GoogleSyncSnapshot>("sync_google_now");
      setAuthStatus((prev) => ({ ...prev, profile: snap.profile, has_saved_session: true }));

      // Merge Google Calendar events into local Calendar storage
      try {
        const rawCal = localStorage.getItem("isla.calendar.events.v2");
        const existingCal = rawCal ? (JSON.parse(rawCal) as Array<{ id: string }>) : [];
        const nonGoogleCal = existingCal.filter((e) => !e.id.startsWith("gcal-"));
        const mergedCal = [
          ...nonGoogleCal,
          ...snap.calendar_events.map((e) => ({
            id: e.id,
            title: e.title,
            date: e.date,
            startHour: e.start_hour ?? undefined,
            categoryId: "work",
          })),
        ];
        localStorage.setItem("isla.calendar.events.v2", JSON.stringify(mergedCal));
      } catch {}

      // Merge Google Tasks into local Reminders storage
      try {
        const rawRem = localStorage.getItem("isla.reminders.items.v2");
        const existingRem = rawRem ? (JSON.parse(rawRem) as Array<{ id: string }>) : [];
        const nonGoogleRem = existingRem.filter((t) => !t.id.startsWith("gtask-"));
        const mergedRem = [
          ...nonGoogleRem,
          ...snap.tasks.map((t) => ({
            id: t.id,
            listId: "default",
            text: t.text,
            done: t.done,
            flagged: false,
            dueDate: t.due_date ?? undefined,
          })),
        ];
        localStorage.setItem("isla.reminders.items.v2", JSON.stringify(mergedRem));
      } catch {}

      const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      setLastSyncInfo(
        `Đã đồng bộ lúc ${timeStr} (${snap.calendar_events.length} sự kiện Lịch · ${snap.tasks.length} Lời nhắc)`
      );
      setAuthMsg({ kind: "ok", text: "Đồng bộ Google Calendar, Tasks & Hồ sơ thành công!" });
    } catch (err) {
      setAuthMsg({ kind: "err", text: String(err) });
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleImportGoogleJson(e: Event) {
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt) as {
        installed?: { client_id?: string; client_secret?: string };
        web?: { client_id?: string; client_secret?: string };
      };
      const block = parsed.installed ?? parsed.web;
      if (!block?.client_id) {
        setAuthMsg({ kind: "err", text: "Tệp JSON không đúng định dạng Google OAuth Client." });
        return;
      }
      setClientIdInput(block.client_id);
      setClientSecretInput(block.client_secret ?? "");
      if (IS_TAURI) {
        const next = await invoke<GoogleAuthStatus>("save_google_oauth_client", {
          clientId: block.client_id.trim(),
          clientSecret: block.client_secret?.trim() || null,
        });
        setAuthStatus(next);
        setShowClientSetup(false);
        setAuthMsg({
          kind: "ok",
          text: "Đã nhập thành công tệp JSON vào Windows Credential Manager — sẵn sàng bấm Đăng nhập bằng Google!",
        });
      }
    } catch (err) {
      setAuthMsg({ kind: "err", text: `Không thể đọc tệp JSON: ${String(err)}` });
    }
  }

  function openCloudConsole() {
    const url = "https://console.cloud.google.com/apis/credentials";
    if (IS_TAURI) {
      void invoke("open_external_url", { url }).catch(() => {});
    } else {
      window.open(url, "_blank");
    }
  }

  function previewWelcomeHud() {
    if (IS_TAURI) {
      void invoke("trigger_welcome_hud", { reason: "preview" }).catch(() => {});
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
              placeholder={tr("Tìm kiếm", "Search")}
              value={searchQuery()}
              onInput={(e) => setSearchQuery(e.currentTarget.value)}
            />
          </div>
        </div>

        {/* Google Account Profile Card (hidden in local-only WacOS Companion Mode) */}
        <Show when={!wacosMode()}>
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
                {authStatus().profile?.display_name ??
                  tr("Đăng nhập bằng Google", "Sign in with Google")}
              </span>
              <span class="set-account-sub">
                {authStatus().profile?.email ??
                  tr("Đồng bộ Lịch, Ghi chú & Lời nhắc", "Sync Calendar, Notes & Reminders")}
              </span>
            </div>
          </button>
        </Show>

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
                    <span>{tr(item.vi, item.en)}</span>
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
                    <div style={{ display: "flex", gap: "8px", "flex-shrink": 0 }}>
                      <button
                        class="set-pill-btn is-blue"
                        disabled={syncBusy()}
                        onClick={() => void handleGoogleSyncNow()}
                      >
                        {syncBusy() ? "Đang đồng bộ..." : "Đồng bộ ngay"}
                      </button>
                      <button
                        class="set-pill-btn is-danger"
                        onClick={() => void handleGoogleSignOut()}
                      >
                        Đăng xuất
                      </button>
                    </div>
                  </Show>
                </div>

                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">{tr("Trạng thái kết nối", "Connection Status")}</div>
                    <div class="set-status-dot">
                      <span
                        class={authStatus().profile ? "set-dot-green" : "set-dot-gray"}
                      />
                      <span>
                        {authStatus().profile
                          ? lastSyncInfo() ||
                            tr(
                              "Đã kết nối · Token bảo vệ trong Windows Credential Manager",
                              "Connected · Token protected in Windows Credential Manager"
                            )
                          : authStatus().has_client_id
                            ? tr(
                                "Sẵn sàng đăng nhập 1 chạm qua trình duyệt (PKCE · hỗ trợ 2FA & Passkey)",
                                "Ready for 1-click browser sign-in (PKCE · 2FA & Passkey safe)"
                              )
                            : tr(
                                "Chưa cấu hình Google Desktop Client ID",
                                "Google Desktop Client ID not configured"
                              )}
                      </span>
                    </div>
                  </div>
                  <input
                    ref={jsonFileInputRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: "none" }}
                    onChange={(e) => void handleImportGoogleJson(e)}
                  />
                  <Show when={!authStatus().has_client_id}>
                    <div style={{ display: "flex", gap: "6px" }}>
                      <button
                        class="set-pill-btn"
                        onClick={() => jsonFileInputRef?.click()}
                      >
                        {tr("Nhập tệp JSON", "Import JSON")}
                      </button>
                      <button
                        class="set-pill-btn"
                        onClick={() => setShowClientSetup(!showClientSetup())}
                      >
                        {showClientSetup() ? tr("Ẩn", "Hide") : tr("Cấu hình...", "Configure...")}
                      </button>
                    </div>
                  </Show>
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

              <div class="set-group-title">
                {tr("Quyền đồng bộ tối thiểu (Least-Privilege)", "Least-Privilege Sync Scopes")}
              </div>
              <div class="set-card">
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">
                      {tr("Hồ sơ Google (Tên & Ảnh đại diện)", "Google Profile (Name & Avatar)")}
                    </div>
                    <div class="set-row-sub">
                      {tr(
                        "Hiển thị trực tiếp trên thanh bên Cài đặt iSla · Không thu thập mật khẩu",
                        "Displayed on the iSla Settings sidebar · Password never touches iSla"
                      )}
                    </div>
                  </div>
                  <span class={authStatus().profile ? "set-dot-green" : "set-dot-gray"} />
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Google Calendar · Google Tasks</div>
                    <div class="set-row-sub">
                      {tr(
                        "Đồng bộ sự kiện Lịch & danh sách Lời nhắc trực tiếp với Google",
                        "Syncs Calendar events & Reminders tasks directly with Google"
                      )}
                    </div>
                  </div>
                  <span class={authStatus().profile ? "set-dot-green" : "set-dot-gray"} />
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Google Drive (chỉ appDataFolder)</div>
                    <div class="set-row-sub">
                      {tr(
                        "Không bao giờ truy cập tệp cá nhân trên Google Drive của bạn",
                        "Never accesses your personal files on Google Drive"
                      )}
                    </div>
                  </div>
                  <span style={{ opacity: 0.6, "font-size": "11.5px" }}>
                    {tr("Bảo mật", "Isolated")}
                  </span>
                </div>
              </div>

              <Show when={authStatus().has_client_id}>
                <div class="set-group-title">
                  {tr("Tùy chọn nâng cao (Lập trình viên)", "Advanced (Developer OAuth)")}
                </div>
                <div class="set-card">
                  <div class="set-row">
                    <div class="set-row-meta">
                      <div class="set-row-title">
                        {tr("Google OAuth Client tùy chỉnh", "Custom Google OAuth Client")}
                      </div>
                      <div class="set-row-sub">
                        {authStatus().using_builtin_client
                          ? tr(
                              `Đang dùng OAuth tích hợp sẵn (${authStatus().client_id_hint})`,
                              `Using built-in OAuth client (${authStatus().client_id_hint})`
                            )
                          : tr(
                              `Đang dùng Client riêng (${authStatus().client_id_hint})`,
                              `Using custom client (${authStatus().client_id_hint})`
                            )}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: "6px" }}>
                      <button
                        class="set-pill-btn"
                        onClick={() => jsonFileInputRef?.click()}
                      >
                        {tr("Nhập JSON", "Import JSON")}
                      </button>
                      <button
                        class="set-pill-btn"
                        onClick={() => setShowClientSetup(!showClientSetup())}
                      >
                        {showClientSetup() ? tr("Ẩn", "Hide") : tr("Đổi Client...", "Change...")}
                      </button>
                    </div>
                  </div>
                </div>
              </Show>

              <Show when={showClientSetup() || (!authStatus().has_client_id && !authStatus().profile)}>
                <div class="set-group-title">
                  {tr("Thiết lập nhanh Google OAuth 2.0 Desktop (3 bước)", "Quick Google OAuth 2.0 Desktop Setup")}
                </div>
                <form class="set-card" onSubmit={(e) => void handleSaveGoogleClient(e)}>
                  <div class="set-row">
                    <div class="set-row-meta">
                      <div class="set-row-title">Bước 1: Tạo OAuth Client ID (Desktop app)</div>
                      <div class="set-row-sub">
                        Mở Google Cloud Console → Credentials → Create OAuth Client ID (Desktop app) rồi tải file JSON hoặc copy Client ID.
                      </div>
                    </div>
                    <button type="button" class="set-pill-btn" onClick={openCloudConsole}>
                      Mở Google Cloud ↗
                    </button>
                  </div>
                  <div class="set-row" style={{ "flex-direction": "column", "align-items": "stretch" }}>
                    <div class="set-row-title">Bước 2: Nhập Client ID (hoặc bấm "Nhập tệp JSON" ở trên)</div>
                    <input
                      class="set-input"
                      placeholder="xxxx.apps.googleusercontent.com"
                      value={clientIdInput()}
                      onInput={(e) => setClientIdInput(e.currentTarget.value)}
                    />
                  </div>
                  <div class="set-row" style={{ "flex-direction": "column", "align-items": "stretch" }}>
                    <div class="set-row-title">Client Secret (Desktop app)</div>
                    <input
                      class="set-input"
                      type="password"
                      placeholder="GOCSPX-... (lưu mã hóa trong Windows Credential Manager)"
                      value={clientSecretInput()}
                      onInput={(e) => setClientSecretInput(e.currentTarget.value)}
                    />
                  </div>
                  <div class="set-row" style={{ "justify-content": "flex-end" }}>
                    <button type="submit" class="set-pill-btn is-blue">
                      Lưu vào Windows Credential Manager
                    </button>
                  </div>
                </form>
              </Show>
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
                        Tự động hiện thông báo rồi ẩn khỏi màn hình khi vào Full Screen (YouTube, VLC, F11, Slide) hoặc Gaming Mode.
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
                  <button class="set-pill-btn" onClick={previewWelcomeHud}>
                    Thử Welcome to iSla
                  </button>
                </div>
              </div>

              <div class="set-group-title" style={{ display: "flex", "align-items": "center", "justify-content": "space-between", "padding-right": "4px" }}>
                <span>{tr("Hoạt động trực tiếp (Live Activities)", "Live Activities")}</span>
                <button class="set-pill-btn" onClick={() => navigateTo("popups")}>
                  {tr("Quản lý Pop-up...", "Manage Popups...")}
                </button>
              </div>
              <div class="set-card">
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Media SMTC & Playdeck</div>
                    <div class="set-row-sub">Hiển thị bìa nhạc, sóng âm, tua bài trực tiếp từ Spotify / Trình duyệt</div>
                  </div>
                  <span class={popupPrefs().media ? "set-dot-green" : "set-dot-gray"} />
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Tai nghe Bluetooth & % Pin</div>
                    <div class="set-row-sub">Tự động hiện vòng pin xanh và thẻ kết nối khi bật tai nghe Bluetooth</div>
                  </div>
                  <span class={popupPrefs().bluetooth ? "set-dot-green" : "set-dot-gray"} />
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Cuộc họp trực tuyến & Quyền riêng tư</div>
                    <div class="set-row-sub">Zoom, Google Meet, Discord, Teams, Zalo · Chấm màu Mic / Camera / Vị trí</div>
                  </div>
                  <span
                    class={
                      popupPrefs().meeting || popupPrefs().privacy ? "set-dot-green" : "set-dot-gray"
                    }
                  />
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

            {/* ==================== 3. ISLAND POPUPS ==================== */}
            <Match when={activeTab() === "popups"}>
              <div class="set-card">
                <div class="set-hero-top">
                  <div class="set-hero-left">
                    <div class="set-hero-icon" style={{ background: "#ff453a" }}>
                      ✦
                    </div>
                    <div class="set-row-meta">
                      <div class="set-row-title" style={{ "font-size": "14.5px" }}>
                        {tr("Quản lý Pop-up trên Dynamic Island", "Island Popup Controls")}
                      </div>
                      <div class="set-row-sub">
                        {tr(
                          "Bật hoặc tắt riêng từng pop-up, HUD và hoạt động trực tiếp trên đảo. Bộ đếm giờ (Timer) luôn bật vì bắt buộc cho tính năng bấm giờ.",
                          "Toggle any Dynamic Island popup, HUD, or live activity individually. Timer stays always on as it is required for the countdown feature."
                        )}
                      </div>
                    </div>
                  </div>
                  <span class="set-msg-ok" style={{ "white-space": "nowrap", "flex-shrink": 0 }}>
                    {tr(
                      `Đang bật ${popupCount().enabled}/${popupCount().total}`,
                      `${popupCount().enabled}/${popupCount().total} Enabled`
                    )}
                  </span>
                </div>
                <div class="set-row" style={{ "justify-content": "flex-end", gap: "8px" }}>
                  <button
                    class="set-pill-btn is-blue"
                    disabled={popupCount().enabled === popupCount().total}
                    onClick={() => setAllPopupPrefs(true)}
                  >
                    {tr("Bật tất cả", "Enable All")}
                  </button>
                  <button
                    class="set-pill-btn"
                    disabled={popupCount().enabled === 0}
                    onClick={() => setAllPopupPrefs(false)}
                  >
                    {tr("Tắt tất cả", "Disable All")}
                  </button>
                </div>
              </div>

              <For each={POPUP_GROUPS}>
                {(group, groupIdx) => (
                  <>
                    <div class="set-group-title">{tr(group.viTitle, group.enTitle)}</div>
                    <div class="set-card">
                      <For each={group.items}>
                        {(item) => (
                          <div class="set-row">
                            <div class="set-row-meta">
                              <div class="set-row-title">{tr(item.viTitle, item.enTitle)}</div>
                              <div class="set-row-sub">{tr(item.viSub, item.enSub)}</div>
                            </div>
                            <AppleToggle
                              checked={popupPrefs()[item.key]}
                              onToggle={() => setPopupPref(item.key, !popupPrefs()[item.key])}
                            />
                          </div>
                        )}
                      </For>
                      <Show when={groupIdx() === POPUP_GROUPS.length - 1}>
                        <div class="set-row">
                          <div class="set-row-meta">
                            <div class="set-row-title">
                              {tr("Bộ đếm giờ (Timer)", "Timer Countdown")}
                            </div>
                            <div class="set-row-sub">
                              {tr(
                                "Bắt buộc cho tính năng bấm giờ — không thể tắt",
                                "Required for the timer feature — cannot be disabled"
                              )}
                            </div>
                          </div>
                          <span class="set-badge-locked">
                            {tr("Luôn bật", "Always On")}
                          </span>
                        </div>
                      </Show>
                    </div>
                  </>
                )}
              </For>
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
                <div class="set-group-title">Khóa API OpenWeatherMap (Lưu trong Windows Credential Manager)</div>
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
                <div class="set-group-title">Khóa API WeatherAPI.com (Lưu trong Windows Credential Manager)</div>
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

            {/* ==================== 7. LANGUAGE & REGION ==================== */}
            <Match when={activeTab() === "language"}>
              <div class="set-card">
                <div class="set-hero-top">
                  <div class="set-hero-left">
                    <div class="set-hero-icon" style={{ background: "#007aff" }}>
                      🌐
                    </div>
                    <div class="set-row-meta">
                      <div class="set-row-title" style={{ "font-size": "14.5px" }}>
                        {tr("Ngôn ngữ hiển thị của iSla", "iSla Display Language")}
                      </div>
                      <div class="set-row-sub">
                        {tr(
                          "Áp dụng tức thì cho Dynamic Island, Cài đặt và toàn bộ 5 Mini-Apps mà không cần khởi động lại.",
                          "Applies instantly across Dynamic Island, Settings, and all 5 Mini-Apps with zero restart."
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">{tr("Tự động (WacOS / Hệ thống)", "Auto (WacOS / System)")}</div>
                    <div class="set-row-sub">
                      {langPref() === "auto"
                        ? autoLangSublabel()
                        : tr(
                            "Tự đồng bộ theo ngôn ngữ WacOS, hoặc ngôn ngữ Windows nếu không có WacOS",
                            "Follows WacOS language automatically, falling back to Windows locale"
                          )}
                    </div>
                  </div>
                  <button
                    class={`set-pill-btn ${langPref() === "auto" ? "is-blue" : ""}`}
                    onClick={() => setAppLang("auto")}
                  >
                    {langPref() === "auto" ? tr("Đang dùng", "Active") : tr("Chọn", "Select")}
                  </button>
                </div>

                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">Tiếng Việt (Vietnamese)</div>
                    <div class="set-row-sub">
                      {tr("Giao diện tiếng Việt · Hỗ trợ ngày lễ VN", "Vietnamese UI · Vietnamese holidays")}
                    </div>
                  </div>
                  <button
                    class={`set-pill-btn ${langPref() === "vi" ? "is-blue" : ""}`}
                    onClick={() => setAppLang("vi")}
                  >
                    {langPref() === "vi" ? tr("Đang dùng", "Active") : tr("Chọn", "Select")}
                  </button>
                </div>

                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">English (United States)</div>
                    <div class="set-row-sub">
                      {tr("Chuyển toàn bộ giao diện sang tiếng Anh", "Switch entire iSla interface to English")}
                    </div>
                  </div>
                  <button
                    class={`set-pill-btn ${langPref() === "en" ? "is-blue" : ""}`}
                    onClick={() => setAppLang("en")}
                  >
                    {langPref() === "en" ? tr("Đang dùng", "Active") : tr("Chọn", "Select")}
                  </button>
                </div>
              </div>

              <div class="set-group-title">{tr("Bàn phím hệ thống", "System Keyboard")}</div>
              <div class="set-card">
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">
                      {tr("Chuyển bộ gõ Windows nhanh", "Switch Windows Input Language")}
                    </div>
                    <div class="set-row-sub">
                      {tr(
                        "Gửi tổ hợp Win + Space và hiện HUD ngôn ngữ trên Dynamic Island",
                        "Triggers Win + Space and shows the live Language HUD on Dynamic Island"
                      )}
                    </div>
                  </div>
                  <button
                    class="set-pill-btn"
                    onClick={() => {
                      if (IS_TAURI) void invoke("switch_system_language").catch(() => {});
                    }}
                  >
                    {tr("Chuyển bộ gõ", "Switch Input")}
                  </button>
                </div>
              </div>
            </Match>

            {/* ==================== 8. GENERAL & QUIT ==================== */}
            <Match when={activeTab() === "general"}>
              <div class="set-card">
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">
                      {tr("Chế độ tích hợp WacOS", "WacOS Companion Mode")}
                    </div>
                    <div class="set-row-sub">
                      {tr(
                        wacosInstalled()
                          ? "Mở 5 mini-app chuột phải sang app của WacOS, giữ Bấm giờ trên notch, chỉ lưu cục bộ và ẩn Tài khoản Google / Nguồn thời tiết / Ứng dụng nhỏ."
                          : "Chưa phát hiện WacOS trên máy — khi bật, iSla chỉ lưu cục bộ và ẩn Tài khoản Google / Nguồn thời tiết / Ứng dụng nhỏ.",
                        wacosInstalled()
                          ? "Redirects the 5 right-click mini-apps to WacOS apps, keeps Timer on the notch, stays local-only, and hides Google Account / Weather Sources / Mini-Apps."
                          : "WacOS not detected — when enabled, iSla stays local-only and hides Google Account / Weather Sources / Mini-Apps."
                      )}
                    </div>
                  </div>
                  <AppleToggle checked={wacosMode()} onToggle={toggleWacosMode} />
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">{tr("Ngôn ngữ giao diện", "App Language")}</div>
                    <div class="set-row-sub">
                      {langPref() === "auto"
                        ? autoLangSublabel()
                        : tr("Đồng bộ tức thì mọi cửa sổ iSla", "Syncs instantly across all iSla windows")}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "6px" }}>
                    <button
                      class={`set-pill-btn ${langPref() === "auto" ? "is-blue" : ""}`}
                      onClick={() => setAppLang("auto")}
                    >
                      {tr("Tự động", "Auto")}
                    </button>
                    <button
                      class={`set-pill-btn ${langPref() === "vi" ? "is-blue" : ""}`}
                      onClick={() => setAppLang("vi")}
                    >
                      Tiếng Việt
                    </button>
                    <button
                      class={`set-pill-btn ${langPref() === "en" ? "is-blue" : ""}`}
                      onClick={() => setAppLang("en")}
                    >
                      English
                    </button>
                  </div>
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">iSla Desktop</div>
                    <div class="set-row-sub">
                      {tr(
                        "Phiên bản 0.2.0 · Rust + Tauri v2 + SolidJS · Clean-Room MIT",
                        "Version 0.2.0 · Rust + Tauri v2 + SolidJS · Clean-Room MIT"
                      )}
                    </div>
                  </div>
                  <span style={{ opacity: 0.65, "font-size": "12px" }}>v0.2.0</span>
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">
                      {tr("Phím tắt thoát nhanh toàn hệ thống", "Global Instant Exit Shortcut")}
                    </div>
                    <div class="set-row-sub">
                      {tr(
                        "Đóng sạch iSla từ bất kỳ cửa sổ nào trên Windows",
                        "Cleanly exits iSla from any window on Windows"
                      )}
                    </div>
                  </div>
                  <code>Ctrl + Alt + Shift + F11</code>
                </div>
                <div class="set-row">
                  <div class="set-row-meta">
                    <div class="set-row-title">{tr("Thoát iSla ngay", "Quit iSla Now")}</div>
                    <div class="set-row-sub">
                      {tr(
                        "Đóng Dynamic Island và giải phóng toàn bộ tiến trình nền",
                        "Closes Dynamic Island and all background workers"
                      )}
                    </div>
                  </div>
                  <button
                    class="set-pill-btn is-danger"
                    onClick={() => {
                      if (IS_TAURI) void invoke("quit_isla");
                    }}
                  >
                    {tr("Thoát iSla", "Quit iSla")}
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
