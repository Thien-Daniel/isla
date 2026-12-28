import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
} from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  SavedCity,
  WEATHER_CONFIG_KEY,
  WeatherConditionKind,
  WeatherConfig,
  WeatherData,
  aqiInfo,
  computeMoonPhase,
  fetchWeatherForCity,
  formatTemp,
  formatWind,
  loadSavedCities,
  loadWeatherConfig,
  loadWeatherConfigWithKeys,
  saveCities,
  searchCitiesOnline,
  uvInfo,
  windDirectionLabel,
} from "./weatherSources";
import { tr } from "../../i18n";
import { scheduleMiniAppReveal } from "../miniAppReady";
import "./weather.css";

const WEATHER_CACHE_KEY = "isla.weather.cache.v1";

function loadCachedWeatherMap(): Record<string, WeatherData> {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, WeatherData>;
    }
  } catch {}
  return {};
}

function saveCachedWeatherMap(map: Record<string, WeatherData>) {
  try {
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(map));
  } catch {}
}

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function SidebarIcon() {
  return (
    <svg width="16" height="13" viewBox="0 0 18 14" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="16" height="12" rx="2.5" stroke="currentColor" stroke-width="1.4" />
      <line x1="6.3" y1="1.3" x2="6.3" y2="12.7" stroke="currentColor" stroke-width="1.3" />
      <line x1="3" y1="4.5" x2="4.6" y2="4.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
      <line x1="3" y1="7" x2="4.6" y2="7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
      <line x1="3" y1="9.5" x2="4.6" y2="9.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
    </svg>
  );
}

function WeatherGlyph(props: { kind: WeatherConditionKind; night?: boolean; size?: number }) {
  const s = () => props.size ?? 18;
  return (
    <Show
      when={props.kind === "clear"}
      fallback={
        <Show
          when={props.kind === "partly_cloudy"}
          fallback={
            <Show
              when={props.kind === "rain"}
              fallback={
                <Show
                  when={props.kind === "thunder"}
                  fallback={
                    <Show
                      when={props.kind === "snow"}
                      fallback={
                        <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none">
                          <path
                            d="M7 18h10.5a4 4 0 0 0 .5-7.97A5.5 5.5 0 0 0 7.2 8.7 4.2 4.2 0 0 0 7 18Z"
                            fill="#E5ECF6"
                          />
                        </svg>
                      }
                    >
                      <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none">
                        <path
                          d="M6.5 14.5h11a3.5 3.5 0 0 0 .4-6.98 5 5 0 0 0-9.6-1.2A3.8 3.8 0 0 0 6.5 14.5Z"
                          fill="#E5ECF6"
                        />
                        <circle cx="8.5" cy="18.5" r="1.2" fill="#BAE6FD" />
                        <circle cx="12.5" cy="19.5" r="1.2" fill="#BAE6FD" />
                        <circle cx="16" cy="18" r="1.2" fill="#BAE6FD" />
                      </svg>
                    </Show>
                  }
                >
                  <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none">
                    <path
                      d="M6.5 14.5h11a3.5 3.5 0 0 0 .4-6.98 5 5 0 0 0-9.6-1.2A3.8 3.8 0 0 0 6.5 14.5Z"
                      fill="#CBD5E1"
                    />
                    <path d="M12.5 14L10 18h2.5l-1 4 4-5h-2.5l1-3h-1.5Z" fill="#FFD60A" />
                  </svg>
                </Show>
              }
            >
              <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none">
                <path
                  d="M6.5 14.5h11a3.5 3.5 0 0 0 .4-6.98 5 5 0 0 0-9.6-1.2A3.8 3.8 0 0 0 6.5 14.5Z"
                  fill="#E5ECF6"
                />
                <path
                  d="M9 17.5L8 20.5M13 17.5L12 20.5M17 17.5L16 20.5"
                  stroke="#64D2FF"
                  stroke-width="1.8"
                  stroke-linecap="round"
                />
              </svg>
            </Show>
          }
        >
          <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none">
            <circle cx="15.5" cy="8.5" r="3.6" fill={props.night ? "#E2E8F0" : "#FFD60A"} />
            <path
              d="M6 18h10a3.5 3.5 0 0 0 .4-6.98 4.8 4.8 0 0 0-9.2-1.1A3.6 3.6 0 0 0 6 18Z"
              fill="#F8FAFC"
            />
          </svg>
        </Show>
      }
    >
      <Show
        when={!props.night}
        fallback={
          <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none">
            <path
              d="M19.5 14.8A7.5 7.5 0 0 1 9.2 4.5a7.5 7.5 0 1 0 10.3 10.3Z"
              fill="#F1F5F9"
            />
          </svg>
        }
      >
        <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="4.6" fill="#FFD60A" />
          <path
            d="M12 2.8v2.2M12 19v2.2M2.8 12H5M19 12h2.2M5.5 5.5l1.6 1.6M16.9 16.9l1.6 1.6M18.5 5.5l-1.6 1.6M7.1 16.9l-1.6 1.6"
            stroke="#FFD60A"
            stroke-width="1.8"
            stroke-linecap="round"
          />
        </svg>
      </Show>
    </Show>
  );
}

function WindCompassSvg(props: { speed: number; unit: string; deg: number }) {
  return (
    <svg width="92" height="92" viewBox="0 0 100 100" fill="none">
      <circle cx="50" cy="50" r="40" stroke="rgba(255,255,255,0.22)" stroke-width="1.5" stroke-dasharray="2 3" />
      <text x="50" y="16" text-anchor="middle" fill="rgba(255,255,255,0.75)" font-size="9" font-weight="700">B</text>
      <text x="50" y="92" text-anchor="middle" fill="rgba(255,255,255,0.75)" font-size="9" font-weight="700">N</text>
      <text x="89" y="53" text-anchor="middle" fill="rgba(255,255,255,0.75)" font-size="9" font-weight="700">Đ</text>
      <text x="11" y="53" text-anchor="middle" fill="rgba(255,255,255,0.75)" font-size="9" font-weight="700">T</text>
      <g transform={`rotate(${props.deg} 50 50)`}>
        <line x1="50" y1="22" x2="50" y2="78" stroke="rgba(255,255,255,0.55)" stroke-width="1.6" />
        <polygon points="50,18 46,27 54,27" fill="#ffffff" />
        <circle cx="50" cy="78" r="2.6" fill="rgba(255,255,255,0.85)" />
      </g>
      <circle cx="50" cy="50" r="18" fill="rgba(16, 36, 68, 0.72)" />
      <text x="50" y="49" text-anchor="middle" fill="#ffffff" font-size="14" font-weight="700">
        {props.speed}
      </text>
      <text x="50" y="60" text-anchor="middle" fill="rgba(255,255,255,0.75)" font-size="8.5">
        {props.unit}
      </text>
    </svg>
  );
}

// Deterministic parallax cloud banks for Cloudy / Partly Cloudy / Fog themes
const CLOUD_BANKS = [
  { depth: "far", topPct: -4, widthPct: 58, heightPx: 120, durSec: 46, delaySec: -6, opacity: 0.30 },
  { depth: "far", topPct: 16, widthPct: 48, heightPx: 96, durSec: 54, delaySec: -28, opacity: 0.24 },
  { depth: "mid", topPct: 4, widthPct: 62, heightPx: 138, durSec: 34, delaySec: -14, opacity: 0.34 },
  { depth: "mid", topPct: 28, widthPct: 52, heightPx: 112, durSec: 38, delaySec: -24, opacity: 0.26 },
  { depth: "near", topPct: 10, widthPct: 66, heightPx: 148, durSec: 26, delaySec: -9, opacity: 0.38 },
  { depth: "near", topPct: 42, widthPct: 58, heightPx: 126, durSec: 30, delaySec: -19, opacity: 0.28 },
  { depth: "mid", topPct: 58, widthPct: 64, heightPx: 132, durSec: 42, delaySec: -3, opacity: 0.22 },
  { depth: "far", topPct: 72, widthPct: 54, heightPx: 110, durSec: 50, delaySec: -31, opacity: 0.20 },
] as const;

const FOG_BANDS = [
  { topPct: 12, heightPx: 120, durSec: 28, delaySec: -4, opacity: 0.30 },
  { topPct: 34, heightPx: 140, durSec: 36, delaySec: -18, opacity: 0.28 },
  { topPct: 56, heightPx: 130, durSec: 32, delaySec: -10, opacity: 0.26 },
  { topPct: 76, heightPx: 150, durSec: 40, delaySec: -22, opacity: 0.32 },
] as const;

// Deterministic multi-depth raindrop particles (Apple Weather-style subtle falling streaks)
const RAIN_DROPS = Array.from({ length: 18 }, (_, i) => {
  const depth = i % 3; // 0 = far, 1 = mid, 2 = near
  const leftPct = ((i * 37 + 11) % 94) + 3;
  const heightPx = depth === 0 ? 15 + (i % 5) * 2 : depth === 1 ? 22 + (i % 6) * 2 : 28 + (i % 5) * 3;
  const widthPx = depth === 2 ? 1.4 : 1;
  const durSec = depth === 0 ? 1.45 + (i % 4) * 0.14 : depth === 1 ? 1.05 + (i % 4) * 0.11 : 0.78 + (i % 3) * 0.09;
  const delaySec = -((i * 0.29) % 1.8);
  const opacity = depth === 0 ? 0.17 : depth === 1 ? 0.28 : 0.42;
  return { depth, leftPct, heightPx, widthPx, durSec, delaySec, opacity };
});

function MoonDiscSvg(props: { ratio: number }) {
  // Accurate phase rendering: ratio 0/1 = New Moon (0% lit), 0.5 = Full Moon (100% lit)
  const lit = () => (1 - Math.cos(props.ratio * Math.PI * 2)) / 2;
  const isWaxing = () => props.ratio < 0.5;
  // Build accurate illuminated terminator path inside circle (cx=40, cy=40, r=34)
  const litPath = () => {
    const f = lit();
    if (f <= 0.025) return ""; // New Moon: dark disc with subtle rim only
    if (f >= 0.975) {
      return "M 40 6 A 34 34 0 1 1 39.99 6 Z";
    }
    const r = 34;
    // rx of the terminator ellipse shrinks from r -> 0 (quarter) -> r (full)
    const rx = Math.abs(Math.cos(props.ratio * Math.PI * 2)) * r;
    const waxing = isWaxing();
    // Outer limb arc: right side for waxing, left side for waning
    const outerSweep = waxing ? 1 : 0;
    // Inner terminator sweep depends on crescent (f < 0.5) vs gibbous (f > 0.5)
    const innerSweep = waxing ? (f < 0.5 ? 0 : 1) : f < 0.5 ? 1 : 0;
    return `M 40 ${40 - r} A ${r} ${r} 0 0 ${outerSweep} 40 ${40 + r} A ${rx.toFixed(2)} ${r} 0 0 ${innerSweep} 40 ${40 - r} Z`;
  };
  return (
    <svg width="80" height="80" viewBox="0 0 80 80" fill="none">
      <defs>
        <radialGradient id="islaMoonGrad" cx="38%" cy="35%" r="65%">
          <stop offset="0%" stop-color="#f8fafc" />
          <stop offset="65%" stop-color="#cbd5e1" />
          <stop offset="100%" stop-color="#94a3b8" />
        </radialGradient>
        <clipPath id="islaMoonClip">
          <circle cx="40" cy="40" r="34" />
        </clipPath>
      </defs>
      <circle cx="40" cy="40" r="34" fill="rgba(12, 20, 36, 0.72)" stroke="rgba(255,255,255,0.2)" stroke-width="1" />
      <g clip-path="url(#islaMoonClip)">
        {/* Faint earthshine craters visible even on New Moon */}
        <circle cx="30" cy="30" r="5" fill="rgba(148,163,184,0.12)" />
        <circle cx="48" cy="48" r="7" fill="rgba(148,163,184,0.1)" />
        <circle cx="45" cy="26" r="3.5" fill="rgba(148,163,184,0.11)" />
        <Show when={litPath().length > 0}>
          <path d={litPath()} fill="url(#islaMoonGrad)" opacity="0.95" />
          <circle cx="30" cy="30" r="5" fill="rgba(100,116,139,0.2)" />
          <circle cx="48" cy="48" r="7" fill="rgba(100,116,139,0.16)" />
          <circle cx="45" cy="26" r="3.5" fill="rgba(100,116,139,0.18)" />
        </Show>
      </g>
    </svg>
  );
}

export function WeatherApp() {
  const [config, setConfig] = createSignal<WeatherConfig>(loadWeatherConfig());
  const [cities, setCities] = createSignal<SavedCity[]>(loadSavedCities());
  const [selectedId, setSelectedId] = createSignal<string>(cities()[0]?.id ?? "hcm");
  const [sidebarOpen, setSidebarOpen] = createSignal<boolean>(true);
  const [hourlyMode, setHourlyMode] = createSignal<"temp" | "rain" | "wind">("temp");

  const initialWeatherCache = loadCachedWeatherMap();
  const [weatherMap, setWeatherMap] = createSignal<Record<string, WeatherData>>(
    initialWeatherCache
  );
  const [loading, setLoading] = createSignal<boolean>(
    Object.keys(initialWeatherCache).length === 0
  );

  const [searchQuery, setSearchQuery] = createSignal("");
  const [searchResults, setSearchResults] = createSignal<SavedCity[]>([]);
  let searchTimer: number | undefined;

  const moon = createMemo(() => computeMoonPhase());

  async function refreshAll(cfg: WeatherConfig, list: SavedCity[]) {
    setLoading(true);
    const entries = await Promise.all(
      list.map(async (c) => {
        try {
          const data = await fetchWeatherForCity(c, cfg);
          return [c.id, data] as const;
        } catch {
          return null;
        }
      })
    );
    const next: Record<string, WeatherData> = {};
    for (const item of entries) {
      if (item) next[item[0]] = item[1];
    }
    setWeatherMap((prev) => {
      const merged = { ...prev, ...next };
      saveCachedWeatherMap(merged);
      return merged;
    });
    setLoading(false);
  }

  onMount(() => {
    document.title = "Thời tiết";
    scheduleMiniAppReveal();
    void loadWeatherConfigWithKeys().then((fullCfg) => {
      setConfig(fullCfg);
      void refreshAll(fullCfg, cities());
    });

    // Live sync if user changes Weather Data Source or API key in Settings window
    const onStorage = (e: StorageEvent) => {
      if (e.key === WEATHER_CONFIG_KEY) {
        void loadWeatherConfigWithKeys().then((nextCfg) => {
          setConfig(nextCfg);
          void refreshAll(nextCfg, cities());
        });
      }
    };
    window.addEventListener("storage", onStorage);
    const interval = window.setInterval(() => {
      void refreshAll(config(), cities());
    }, 10 * 60 * 1000);

    onCleanup(() => {
      window.clearTimeout(searchTimer);
      window.clearInterval(interval);
      window.removeEventListener("storage", onStorage);
    });
  });

  createEffect(() => {
    const q = searchQuery();
    window.clearTimeout(searchTimer);
    if (q.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    searchTimer = window.setTimeout(() => {
      void searchCitiesOnline(q).then(setSearchResults).catch(() => setSearchResults([]));
    }, 280);
  });

  const activeWeather = createMemo<WeatherData | null>(
    () => weatherMap()[selectedId()] ?? weatherMap()[cities()[0]?.id ?? ""] ?? null
  );

  const weekRange = createMemo(() => {
    const d = activeWeather()?.daily ?? [];
    if (d.length === 0) return { min: 0, max: 40 };
    return {
      min: Math.min(...d.map((x) => x.minC)),
      max: Math.max(...d.map((x) => x.maxC)),
    };
  });

  function addCity(city: SavedCity) {
    const exists = cities().find((c) => c.id === city.id || c.name === city.name);
    if (exists) {
      setSelectedId(exists.id);
    } else {
      const next = [...cities(), city];
      setCities(next);
      saveCities(next);
      setSelectedId(city.id);
      void fetchWeatherForCity(city, config())
        .then((data) =>
          setWeatherMap((prev) => {
            const merged = { ...prev, [city.id]: data };
            saveCachedWeatherMap(merged);
            return merged;
          })
        )
        .catch(() => {});
    }
    setSearchQuery("");
    setSearchResults([]);
  }

  function removeCity(id: string, e: MouseEvent) {
    e.stopPropagation();
    const next = cities().filter((c) => c.id !== id);
    if (next.length === 0) return;
    setCities(next);
    saveCities(next);
    if (selectedId() === id) setSelectedId(next[0].id);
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

  function openSettings() {
    try {
      localStorage.setItem("isla.settings.initial_tab", "weather");
    } catch {}
    if (IS_TAURI) {
      void invoke("open_mini_app", { id: "settings" }).catch(() => {});
    } else {
      window.location.hash = "#app/settings";
    }
  }

  const themeClass = createMemo(() => {
    const w = activeWeather();
    if (!w) return "theme-midday cond-partly_cloudy";
    return `theme-${w.dayPhase} cond-${w.condition}`;
  });

  return (
    <div class="wx-shell">
      {/* Left Sidebar (1:1 Image 1) */}
      <aside class={`wx-sidebar ${sidebarOpen() ? "" : "is-collapsed"}`}>
        <div class="wx-sidebar-hdr" onMouseDown={startDrag}>
          <div class="mac-traffic">
            <button class="mac-dot close" title="Đóng" onClick={closeWin} />
            <button class="mac-dot min" title="Thu nhỏ" onClick={minWin} />
            <span class="mac-dot max" />
          </div>
          <button
            class="wx-glass-circle"
            title="Ẩn/hiện danh sách thành phố"
            onClick={() => setSidebarOpen(!sidebarOpen())}
          >
            <SidebarIcon />
          </button>
        </div>

        <div class="wx-search-wrap">
          <div class="wx-search-box">
            <span style={{ opacity: 0.65, "font-size": "12px" }}>🔍</span>
            <input
              class="wx-search-input"
              placeholder={tr("Tìm kiếm thành phố...", "Search city...")}
              value={searchQuery()}
              onInput={(e) => setSearchQuery(e.currentTarget.value)}
            />
          </div>
          <Show when={searchResults().length > 0}>
            <div class="wx-search-results">
              <For each={searchResults()}>
                {(hit) => (
                  <button class="wx-search-hit" onClick={() => addCity(hit)}>
                    <span>{hit.name}</span>
                    <span style={{ opacity: 0.6, "font-size": "11px" }}>{hit.country ?? ""}</span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>

        <div class="wx-city-list">
          <For each={cities()}>
            {(c) => {
              const info = () => weatherMap()[c.id];
              const cardTheme = () =>
                info() ? `theme-${info()!.dayPhase} cond-${info()!.condition}` : "theme-midday";
              return (
                <button
                  class={`wx-city-card ${cardTheme()} ${selectedId() === c.id ? "is-selected" : ""}`}
                  onClick={() => setSelectedId(c.id)}
                >
                  <Show when={!c.isMyLocation && cities().length > 1}>
                    <span class="wx-city-del" onClick={(e) => removeCity(c.id, e)}>
                      ×
                    </span>
                  </Show>
                  <div class="wx-city-card-top">
                    <div>
                      <div class="wx-city-name">{c.name}</div>
                      <div class="wx-city-sub">
                        {c.isMyLocation ? "Vị trí của tôi" : info()?.localTimeStr ?? "--:--"}
                      </div>
                    </div>
                    <div class="wx-city-temp">
                      {info() ? `${formatTemp(info()!.tempC, config().tempUnit)}°` : "--"}
                    </div>
                  </div>
                  <div class="wx-city-card-bot">
                    <span>{info()?.conditionText ?? "Đang tải..."}</span>
                    <span>
                      {info()
                        ? `C:${formatTemp(info()!.highC, config().tempUnit)}° T:${formatTemp(
                            info()!.lowC,
                            config().tempUnit
                          )}°`
                        : ""}
                    </span>
                  </div>
                </button>
              );
            }}
          </For>
        </div>
      </aside>

      {/* Main Dynamic Weather Canvas */}
      <main class={`wx-main ${themeClass()}`}>
        {/* Time-of-day + Live Condition Atmospheric Layers */}
        <div class="wx-atmo-layer" aria-hidden="true">
          <Show when={activeWeather()?.dayPhase === "night" || activeWeather()?.dayPhase === "dusk"}>
            <div class="wx-starfield" />
          </Show>
          <Show
            when={
              activeWeather()?.condition === "clear" ||
              activeWeather()?.condition === "partly_cloudy"
            }
          >
            <Show when={activeWeather()?.dayPhase !== "night"}>
              <div class="wx-sun-halo" />
            </Show>
          </Show>
          <Show when={activeWeather()?.condition !== "clear"}>
            <div class="wx-cloud-canopy" />
          </Show>
          <Show
            when={
              activeWeather()?.condition === "cloudy" ||
              activeWeather()?.condition === "partly_cloudy"
            }
          >
            <div class="wx-clouds-stage">
              <Show when={activeWeather()?.condition === "cloudy"}>
                <div class="wx-cloud-veil" />
              </Show>
              <For
                each={
                  activeWeather()?.condition === "cloudy"
                    ? CLOUD_BANKS
                    : CLOUD_BANKS.slice(0, 5)
                }
              >
                {(c) => (
                  <span
                    class={`wx-cloud-bank is-${c.depth} ${
                      activeWeather()?.condition === "partly_cloudy" ? "is-light" : ""
                    }`}
                    style={{
                      top: `${c.topPct}%`,
                      width: `${c.widthPct}%`,
                      height: `${c.heightPx}px`,
                      "--cloud-dur": `${c.durSec}s`,
                      "--cloud-delay": `${c.delaySec}s`,
                      "--cloud-op": String(
                        activeWeather()?.condition === "partly_cloudy"
                          ? (c.opacity * 0.72).toFixed(2)
                          : c.opacity
                      ),
                    }}
                  />
                )}
              </For>
            </div>
          </Show>
          <Show when={activeWeather()?.condition === "fog"}>
            <div class="wx-clouds-stage">
              <For each={FOG_BANDS}>
                {(f) => (
                  <span
                    class="wx-fog-band"
                    style={{
                      top: `${f.topPct}%`,
                      height: `${f.heightPx}px`,
                      "--fog-dur": `${f.durSec}s`,
                      "--fog-delay": `${f.delaySec}s`,
                      "--fog-op": String(f.opacity),
                    }}
                  />
                )}
              </For>
            </div>
          </Show>
          <Show
            when={
              activeWeather()?.condition === "rain" || activeWeather()?.condition === "thunder"
            }
          >
            <div class="wx-rain-stage">
              <div class="wx-rain-mist" />
              <For each={RAIN_DROPS}>
                {(d) => (
                  <span
                    class={`wx-drop ${d.depth === 0 ? "is-far" : ""}`}
                    style={{
                      left: `${d.leftPct}%`,
                      width: `${d.widthPx}px`,
                      height: `${d.heightPx}px`,
                      "--drop-dur": `${d.durSec.toFixed(2)}s`,
                      "--drop-delay": `${d.delaySec.toFixed(2)}s`,
                      "--drop-op": String(d.opacity),
                    }}
                  />
                )}
              </For>
              <Show when={activeWeather()?.condition === "thunder"}>
                <div class="wx-thunder-glow" />
              </Show>
            </div>
          </Show>
        </div>

        {/* Top Draggable Bar */}
        <header class="wx-topbar" onMouseDown={startDrag}>
          <div class="wx-topbar-left">
            <Show when={!sidebarOpen()}>
              <div class="mac-traffic">
                <button class="mac-dot close" title="Đóng" onClick={closeWin} />
                <button class="mac-dot min" title="Thu nhỏ" onClick={minWin} />
                <span class="mac-dot max" />
              </div>
              <button
                class="wx-glass-circle"
                title="Mở danh sách thành phố"
                onClick={() => setSidebarOpen(true)}
              >
                <SidebarIcon />
              </button>
            </Show>
          </div>
          <Show when={activeWeather()}>
            {(w) => (
              <span class="wx-phase-pill">
                {w().dayPhaseLabel} · {w().localTimeStr}
              </span>
            )}
          </Show>
        </header>

        <div class="wx-scroll">
          <Show
            when={activeWeather()}
            fallback={
              <div class="wx-hero" style={{ "padding-top": "80px" }}>
                <div class="wx-hero-city">
                  {loading() ? "Đang tải dữ liệu thời tiết..." : "Không thể tải dữ liệu"}
                </div>
              </div>
            }
          >
            {(w) => {
              const aqi = () => aqiInfo(w().aqi);
              const uv = () => uvInfo(w().uvIndex);
              const windUnitText = () => (config().windUnit === "mph" ? "mph" : "km/h");

              return (
                <>
                  {/* Hero Header */}
                  <div class="wx-hero">
                    <div class="wx-hero-eyebrow">
                      {w().city.isMyLocation
                        ? tr("VỊ TRÍ CỦA TÔI", "MY LOCATION")
                        : `${w().dayPhaseLabel} · ${w().localTimeStr}`}
                    </div>
                    <div class="wx-hero-city">{w().city.name}</div>
                    <div class="wx-hero-temp">
                      {formatTemp(w().tempC, config().tempUnit)}°
                    </div>
                    <div class="wx-hero-cond">{w().conditionText}</div>
                    <div class="wx-hero-hl">
                      {tr("C", "H")}:{formatTemp(w().highC, config().tempUnit)}° &nbsp;{tr("T", "L")}:
                      {formatTemp(w().lowC, config().tempUnit)}°
                    </div>
                  </div>

                  {/* Row 1: Air Quality + Hourly Conditions */}
                  <div class="wx-bento-top">
                    <div class="wx-card">
                      <div class="wx-card-hdr">{tr("CHẤT LƯỢNG KHÔNG KHÍ", "AIR QUALITY")}</div>
                      <div class="wx-aqi-num">{w().aqi ?? "—"}</div>
                      <div class="wx-aqi-status">{aqi().label}</div>
                      <div class="wx-spectrum-bar">
                        <span class="wx-spectrum-dot" style={{ left: `${aqi().pct}%` }} />
                      </div>
                      <div class="wx-card-desc">{aqi().desc}</div>
                    </div>

                    <div class="wx-card">
                      <div class="wx-hourly-hdr">
                        <div>
                          <div class="wx-hourly-title">{tr("Diễn biến theo giờ", "Conditions")}</div>
                          <div class="wx-hourly-sub">
                            {hourlyMode() === "temp"
                              ? `${tr("Nhiệt độ", "Temperature")} (°${config().tempUnit.toUpperCase()})`
                              : hourlyMode() === "rain"
                                ? tr("Khả năng mưa (%)", "Precipitation (%)")
                                : `${tr("Tốc độ gió", "Wind Speed")} (${windUnitText()})`}
                          </div>
                        </div>
                        <div class="wx-mode-pills">
                          <button
                            class={`wx-mode-pill-btn ${hourlyMode() === "temp" ? "is-active" : ""}`}
                            title="Nhiệt độ"
                            onClick={() => setHourlyMode("temp")}
                          >
                            ☁
                          </button>
                          <button
                            class={`wx-mode-pill-btn ${hourlyMode() === "rain" ? "is-active" : ""}`}
                            title="Mưa"
                            onClick={() => setHourlyMode("rain")}
                          >
                            💧
                          </button>
                          <button
                            class={`wx-mode-pill-btn ${hourlyMode() === "wind" ? "is-active" : ""}`}
                            title="Gió"
                            onClick={() => setHourlyMode("wind")}
                          >
                            〰
                          </button>
                        </div>
                      </div>

                      <div class="wx-hourly-strip">
                        <For each={w().hourly}>
                          {(h) => (
                            <div class="wx-hour-col">
                              <span class="wx-hour-time">{h.label}</span>
                              <WeatherGlyph kind={h.condition} night={h.isNight} size={20} />
                              <span class="wx-hour-val">
                                {hourlyMode() === "temp"
                                  ? `${formatTemp(h.tempC, config().tempUnit)}°`
                                  : hourlyMode() === "rain"
                                    ? `${h.precipProb}%`
                                    : `${formatWind(h.windKmh, config().windUnit)}`}
                              </span>
                            </div>
                          )}
                        </For>
                      </div>
                    </div>
                  </div>

                  {/* Row 2: Mini Metric Cards (Left) + 7-Day Forecast (Right) */}
                  <div class="wx-bento-bottom">
                    <div class="wx-mini-grid">
                      {/* Wind Compass */}
                      <div class="wx-card">
                        <div class="wx-card-hdr">GIÓ</div>
                        <div class="wx-compass-wrap">
                          <WindCompassSvg
                            speed={formatWind(w().windKmh, config().windUnit)}
                            unit={windUnitText()}
                            deg={w().windDirDeg}
                          />
                          <div class="wx-mini-foot">
                            Gió giật: {formatWind(w().windGustKmh, config().windUnit)} {windUnitText()}{" "}
                            {windDirectionLabel(w().windDirDeg)}
                          </div>
                        </div>
                      </div>

                      {/* Moon Phase */}
                      <div class="wx-card">
                        <div class="wx-card-hdr">{moon().name}</div>
                        <div class="wx-compass-wrap">
                          <MoonDiscSvg ratio={moon().phaseRatio} />
                          <div class="wx-mini-foot">Độ sáng: {moon().illumination}%</div>
                        </div>
                      </div>

                      {/* Sunset / Sunrise */}
                      <div class="wx-card">
                        <div class="wx-card-hdr">HOÀNG HÔN</div>
                        <div class="wx-big-metric">{w().sunset}</div>
                        <div class="wx-card-desc" style={{ "margin-top": "8px", opacity: 0.85 }}>
                          Bình minh: {w().sunrise}
                        </div>
                      </div>

                      {/* UV Index */}
                      <div class="wx-card">
                        <div class="wx-card-hdr">CHỈ SỐ UV</div>
                        <div class="wx-big-metric">{Math.round(w().uvIndex)}</div>
                        <div style={{ "font-size": "13px", "font-weight": 600, "margin-top": "2px" }}>
                          {uv().label}
                        </div>
                        <div class="wx-spectrum-bar" style={{ "margin-top": "8px" }}>
                          <span class="wx-spectrum-dot" style={{ left: `${uv().pct}%` }} />
                        </div>
                      </div>

                      {/* Humidity */}
                      <div class="wx-card">
                        <div class="wx-card-hdr">ĐỘ ẨM</div>
                        <div class="wx-big-metric">{w().humidity}%</div>
                        <div class="wx-card-desc" style={{ "margin-top": "6px" }}>
                          Áp suất: {w().pressureHpa} hPa
                        </div>
                      </div>

                      {/* Feels Like */}
                      <div class="wx-card">
                        <div class="wx-card-hdr">CẢM NHẬN</div>
                        <div class="wx-big-metric">
                          {formatTemp(w().feelsLikeC, config().tempUnit)}°
                        </div>
                        <div class="wx-card-desc" style={{ "margin-top": "6px" }}>
                          Cập nhật lúc {w().updatedAt}
                        </div>
                      </div>
                    </div>

                    {/* 7-Day Forecast Card */}
                    <div class="wx-card">
                      <div class="wx-card-hdr">DỰ BÁO 7 NGÀY</div>
                      <For each={w().daily}>
                        {(d) => {
                          const span = () => Math.max(1, weekRange().max - weekRange().min);
                          const leftPct = () => ((d.minC - weekRange().min) / span()) * 100;
                          const widthPct = () =>
                            Math.max(10, ((d.maxC - d.minC) / span()) * 100);
                          return (
                            <div class="wx-daily-row">
                              <span class="wx-daily-day">{d.dayLabel}</span>
                              <div class="wx-daily-icon-col">
                                <WeatherGlyph kind={d.condition} size={18} />
                                <Show when={d.precipProb >= 15}>
                                  <span class="wx-daily-pop">{d.precipProb}%</span>
                                </Show>
                              </div>
                              <span class="wx-daily-low">
                                {formatTemp(d.minC, config().tempUnit)}°
                              </span>
                              <div class="wx-range-track">
                                <div
                                  class="wx-range-fill"
                                  style={{
                                    left: `${leftPct()}%`,
                                    width: `${widthPct()}%`,
                                  }}
                                />
                              </div>
                              <span class="wx-daily-high">
                                {formatTemp(d.maxC, config().tempUnit)}°
                              </span>
                            </div>
                          );
                        }}
                      </For>
                    </div>
                  </div>

                  {/* Transparent Data Source Disclosure Footer */}
                  <footer class="wx-source-footer">
                    <div>
                      <strong>{tr("Nguồn dữ liệu:", "Data Sources:")}</strong>{" "}
                      {tr("Thời tiết bởi", "Weather by")} <strong>{w().weatherSourceName}</strong> (
                      {w().weatherSourceDomain}) · AQI: {w().aqiSource} · Geo: {w().geoSourceName}
                    </div>
                    <button class="wx-source-btn" onClick={openSettings}>
                      {tr("Đổi nguồn trong Cài đặt", "Change Source in Settings")}
                    </button>
                  </footer>
                </>
              );
            }}
          </Show>
        </div>
      </main>
    </div>
  );
}
