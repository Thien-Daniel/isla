import { For, Match, Show, Switch, createSignal, onMount } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CalculatorApp } from "./calculator/CalculatorApp";
import { WeatherApp } from "./weather/WeatherApp";
import {
  WEATHER_PROVIDERS,
  WeatherConfig,
  WeatherProviderId,
  loadWeatherConfig,
  saveWeatherConfig,
} from "./weather/weatherSources";
import { NotesApp } from "./notes/NotesApp";
import { RemindersApp } from "./reminders/RemindersApp";
import { CalendarApp } from "./calendar/CalendarApp";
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
        <button class="mac-dot close" title="Đóng" onClick={closeWin} />
        <button class="mac-dot min" title="Thu nhỏ" onClick={minWin} />
        <span class="mac-dot max" />
      </div>
      <span class="mac-win-title">{props.title}</span>
      <span class="mac-titlebar-spacer" />
    </header>
  );
}

/* ============================================================================
   6. iSla System Settings (Notch, Weather Data Sources, Google Sync, Quit)
   ============================================================================ */
function SettingsApp() {
  const [tab, setTab] = createSignal<"general" | "weather" | "sync" | "about">("general");
  const [hideFullscreen, setHideFullscreen] = createSignal(true);
  const [wxCfg, setWxCfg] = createSignal<WeatherConfig>(loadWeatherConfig());
  const [savedToast, setSavedToast] = createSignal(false);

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

  function updateWxCfg(patch: Partial<WeatherConfig>) {
    const next = { ...wxCfg(), ...patch };
    setWxCfg(next);
    saveWeatherConfig(next);
    setSavedToast(true);
    window.setTimeout(() => setSavedToast(false), 1800);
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

  function quitAll() {
    if (IS_TAURI) void invoke("quit_isla");
  }

  return (
    <div class="mac-win">
      <MacTitlebar title="Cài đặt iSla" />
      <div class="mac-split">
        <aside class="mac-sidebar">
          <div
            class={`mac-list-item ${tab() === "general" ? "active-blue" : ""}`}
            onClick={() => setTab("general")}
          >
            <span class="mac-item-title">Notch & HUDs</span>
            <span class="mac-item-sub">Media, Âm lượng, Phím tắt</span>
          </div>
          <div
            class={`mac-list-item ${tab() === "weather" ? "active-blue" : ""}`}
            onClick={() => setTab("weather")}
          >
            <span class="mac-item-title">Nguồn Thời tiết</span>
            <span class="mac-item-sub">API, Đơn vị °C/°F, Gió</span>
          </div>
          <div
            class={`mac-list-item ${tab() === "sync" ? "active-blue" : ""}`}
            onClick={() => setTab("sync")}
          >
            <span class="mac-item-title">Tài khoản Google</span>
            <span class="mac-item-sub">OAuth 2.0 PKCE + 2FA</span>
          </div>
          <div
            class={`mac-list-item ${tab() === "about" ? "active-blue" : ""}`}
            onClick={() => setTab("about")}
          >
            <span class="mac-item-title">Phím tắt & Thoát</span>
            <span class="mac-item-sub">Ctrl+Alt+Shift+F11</span>
          </div>
        </aside>

        <section class="mac-main">
          <Show when={tab() === "general"}>
            <div class="settings-card">
              <div>
                <div class="mac-item-title">Tự ẩn khi xem Video / Trình chiếu toàn màn hình</div>
                <div class="mac-item-sub">
                  Tự động ẩn Notch khi mở toàn màn hình (YouTube, VLC, F11, Slide)
                </div>
              </div>
              <button
                class={`mac-btn ${hideFullscreen() ? "accent" : ""}`}
                onClick={toggleHideFullscreen}
              >
                {hideFullscreen() ? "Bật" : "Tắt"}
              </button>
            </div>
            <div class="settings-card">
              <div>
                <div class="mac-item-title">Volume, Brightness & SilentMode HUD</div>
                <div class="mac-item-sub">Hiệu ứng co-nở mượt khi chỉnh phím phần cứng</div>
              </div>
              <span style={{ color: "#30D158", "font-size": "12.5px", "font-weight": 600 }}>
                Đang bật
              </span>
            </div>
            <div class="settings-card">
              <div>
                <div class="mac-item-title">Nhận diện Win + Phím mũi tên (Chia cửa sổ)</div>
                <div class="mac-item-sub">
                  Hiển thị trực tiếp vị trí cửa sổ trên màn hình thay cho mũi tên mặc định
                </div>
              </div>
              <span style={{ color: "#30D158", "font-size": "12.5px", "font-weight": 600 }}>
                Đang bật
              </span>
            </div>
            <div class="settings-card">
              <div>
                <div class="mac-item-title">Quick Mini-App Dock</div>
                <div class="mac-item-sub">Chuột phải lên iSla Notch để mở nhanh Mini-Apps</div>
              </div>
              <span style={{ color: "#0A84FF", "font-size": "12.5px", "font-weight": 600 }}>
                Chuột phải
              </span>
            </div>
          </Show>

          <Show when={tab() === "weather"}>
            <div style={{ display: "flex", "justify-content": "space-between", "align-items": "center" }}>
              <strong style={{ "font-size": "15px" }}>Nguồn dữ liệu Thời tiết & Đơn vị</strong>
              <Show when={savedToast()}>
                <span style={{ color: "#30D158", "font-size": "12px", "font-weight": 600 }}>
                  ✓ Đã lưu & đồng bộ
                </span>
              </Show>
            </div>

            <For each={WEATHER_PROVIDERS}>
              {(p) => {
                const selected = () => wxCfg().provider === p.id;
                return (
                  <div
                    class="settings-card"
                    style={{
                      border: selected()
                        ? "1px solid rgba(10, 132, 255, 0.7)"
                        : "1px solid rgba(255, 255, 255, 0.08)",
                      background: selected()
                        ? "rgba(10, 132, 255, 0.14)"
                        : "rgba(255, 255, 255, 0.05)",
                    }}
                  >
                    <div style={{ flex: 1, "padding-right": "12px" }}>
                      <div class="mac-item-title">
                        {p.name}{" "}
                        <span style={{ opacity: 0.55, "font-weight": 400, "font-size": "11.5px" }}>
                          ({p.domain})
                        </span>
                      </div>
                      <div class="mac-item-sub" style={{ "white-space": "normal" }}>
                        {p.desc}
                      </div>
                    </div>
                    <button
                      class={`mac-btn ${selected() ? "accent" : ""}`}
                      onClick={() => updateWxCfg({ provider: p.id as WeatherProviderId })}
                    >
                      {selected() ? "Đang dùng" : "Chọn"}
                    </button>
                  </div>
                );
              }}
            </For>

            <Show when={wxCfg().provider === "openweathermap"}>
              <div class="settings-card" style={{ "flex-direction": "column", "align-items": "stretch", gap: "6px" }}>
                <div class="mac-item-title">OpenWeatherMap API Key (lưu cục bộ)</div>
                <input
                  class="mac-input"
                  type="password"
                  placeholder="Nhập OpenWeatherMap API key..."
                  value={wxCfg().owmApiKey}
                  onInput={(e) => updateWxCfg({ owmApiKey: e.currentTarget.value })}
                />
              </div>
            </Show>

            <Show when={wxCfg().provider === "weatherapi"}>
              <div class="settings-card" style={{ "flex-direction": "column", "align-items": "stretch", gap: "6px" }}>
                <div class="mac-item-title">WeatherAPI.com API Key (lưu cục bộ)</div>
                <input
                  class="mac-input"
                  type="password"
                  placeholder="Nhập WeatherAPI key..."
                  value={wxCfg().weatherApiKey}
                  onInput={(e) => updateWxCfg({ weatherApiKey: e.currentTarget.value })}
                />
              </div>
            </Show>

            <div class="settings-card">
              <div>
                <div class="mac-item-title">Đơn vị nhiệt độ</div>
                <div class="mac-item-sub">Áp dụng tức thì cho ứng dụng Thời tiết</div>
              </div>
              <div style={{ display: "flex", gap: "6px" }}>
                <button
                  class={`mac-btn ${wxCfg().tempUnit === "c" ? "accent" : ""}`}
                  onClick={() => updateWxCfg({ tempUnit: "c" })}
                >
                  °C
                </button>
                <button
                  class={`mac-btn ${wxCfg().tempUnit === "f" ? "accent" : ""}`}
                  onClick={() => updateWxCfg({ tempUnit: "f" })}
                >
                  °F
                </button>
              </div>
            </div>

            <div class="settings-card">
              <div>
                <div class="mac-item-title">Đơn vị tốc độ gió</div>
                <div class="mac-item-sub">Hiển thị trên la bàn gió và dự báo theo giờ</div>
              </div>
              <div style={{ display: "flex", gap: "6px" }}>
                <button
                  class={`mac-btn ${wxCfg().windUnit === "kmh" ? "accent" : ""}`}
                  onClick={() => updateWxCfg({ windUnit: "kmh" })}
                >
                  km/h
                </button>
                <button
                  class={`mac-btn ${wxCfg().windUnit === "mph" ? "accent" : ""}`}
                  onClick={() => updateWxCfg({ windUnit: "mph" })}
                >
                  mph
                </button>
              </div>
            </div>
          </Show>

          <Show when={tab() === "sync"}>
            <div class="settings-card">
              <div>
                <div class="mac-item-title">Google Sync (Lịch, Ghi chú, Lời nhắc)</div>
                <div class="mac-item-sub">Cấu hình OAuth 2.0 PKCE + 2FA cho Phase 3</div>
              </div>
              <span style={{ opacity: 0.6, "font-size": "12px" }}>Phase 3 Ready</span>
            </div>
          </Show>

          <Show when={tab() === "about"}>
            <div class="settings-card">
              <div>
                <div class="mac-item-title">Phím tắt thoát khẩn cấp toàn hệ thống</div>
                <div class="mac-item-sub">Đóng sạch iSla từ bất kỳ ứng dụng nào</div>
              </div>
              <code>Ctrl + Alt + Shift + F11</code>
            </div>
            <div class="settings-card">
              <div>
                <div class="mac-item-title">Thoát iSla ngay</div>
                <div class="mac-item-sub">Đóng Notch và toàn bộ tiến trình nền</div>
              </div>
              <button class="mac-btn danger" onClick={quitAll}>
                Thoát iSla
              </button>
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
