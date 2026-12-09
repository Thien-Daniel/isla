/*
 * iSla 1:1 Clean-Room macOS Squircle App Icons
 * Includes REALTIME Live Analog Clock, Live Weather (time-of-day + condition),
 * and Live Calendar (weekday + date), plus exact 1:1 Calculator, Notes, Reminders, Settings.
 */

import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { useAppLang } from "../i18n";
import {
  DayPhaseId,
  WeatherConditionKind,
  resolveDayPhase,
} from "../mini-apps/weather/weatherSources";

const WEATHER_ICON_CACHE_KEY = "isla.weather.live_icon.v1";

interface LiveWeatherIconState {
  phase: DayPhaseId;
  condition: WeatherConditionKind;
  tempC?: number;
}

function readCachedWeatherIcon(): LiveWeatherIconState {
  const now = new Date();
  const phase = resolveDayPhase(now.getHours() + now.getMinutes() / 60).id;
  try {
    const raw = localStorage.getItem(WEATHER_ICON_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LiveWeatherIconState>;
      return {
        phase: parsed.phase ?? phase,
        condition: parsed.condition ?? "partly_cloudy",
        tempC: parsed.tempC,
      };
    }
  } catch {}
  return { phase, condition: "partly_cloudy" };
}

function mapWmoQuick(code: number): WeatherConditionKind {
  if (code === 0) return "clear";
  if (code === 1 || code === 2) return "partly_cloudy";
  if (code === 3) return "cloudy";
  if (code === 45 || code === 48) return "fog";
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
  if (code >= 71 && code <= 77 || code === 85 || code === 86) return "snow";
  if (code >= 95) return "thunder";
  return "partly_cloudy";
}

/* ============================================================================
   1. REALTIME LIVE CLOCK / TIMER ICON (1:1 Image 1)
   Matte black squircle, 60 ticks, 12/3/6/9 numerals, live white H/M + orange S hand!
   ============================================================================ */
export function LiveClockAppIcon(props: { size?: number }) {
  const [now, setNow] = createSignal(new Date());

  onMount(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    onCleanup(() => window.clearInterval(t));
  });

  const angles = createMemo(() => {
    const d = now();
    const s = d.getSeconds();
    const m = d.getMinutes() + s / 60;
    const h = (d.getHours() % 12) + m / 60;
    return {
      hour: h * 30,
      min: m * 6,
      sec: s * 6,
    };
  });

  const ticks = Array.from({ length: 60 }, (_, i) => i);
  const sz = () => props.size ?? 38;

  return (
    <svg width={sz()} height={sz()} viewBox="0 0 64 64" fill="none" class="isla-squircle-svg" aria-hidden="true">
      <defs>
        <linearGradient id="clkBg" x1="32" y1="0" x2="32" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#222225" />
          <stop offset="100%" stop-color="#0e0e10" />
        </linearGradient>
      </defs>
      <rect x="0.5" y="0.5" width="63" height="63" rx="14.5" fill="url(#clkBg)" stroke="rgba(255,255,255,0.16)" />

      {/* 60 Radial Minute & Hour Ticks */}
      <For each={ticks}>
        {(i) => {
          const isMajor = i % 5 === 0;
          const deg = i * 6;
          return (
            <line
              x1="32"
              y1={isMajor ? "4.6" : "5.4"}
              x2="32"
              y2={isMajor ? "10.6" : "8.8"}
              stroke={isMajor ? "#e5e5ea" : "rgba(235,235,245,0.34)"}
              stroke-width={isMajor ? "1.6" : "0.95"}
              stroke-linecap="round"
              transform={`rotate(${deg} 32 32)`}
            />
          );
        }}
      </For>

      {/* Crisp 12 / 3 / 6 / 9 Numerals */}
      <text x="32" y="18.2" text-anchor="middle" fill="#f5f5f7" font-size="8.6" font-weight="600" font-family="-apple-system, 'SF Pro Rounded', 'Segoe UI', sans-serif">12</text>
      <text x="49.2" y="35.1" text-anchor="middle" fill="#f5f5f7" font-size="8.6" font-weight="600" font-family="-apple-system, 'SF Pro Rounded', 'Segoe UI', sans-serif">3</text>
      <text x="32" y="51.8" text-anchor="middle" fill="#f5f5f7" font-size="8.6" font-weight="600" font-family="-apple-system, 'SF Pro Rounded', 'Segoe UI', sans-serif">6</text>
      <text x="14.8" y="35.1" text-anchor="middle" fill="#f5f5f7" font-size="8.6" font-weight="600" font-family="-apple-system, 'SF Pro Rounded', 'Segoe UI', sans-serif">9</text>

      {/* Live Hour Hand */}
      <g transform={`rotate(${angles().hour} 32 32)`}>
        <line x1="32" y1="32" x2="32" y2="20" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" />
        <line x1="32" y1="27" x2="32" y2="18.5" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" />
      </g>

      {/* Live Minute Hand */}
      <g transform={`rotate(${angles().min} 32 32)`}>
        <line x1="32" y1="32" x2="32" y2="12" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" />
        <line x1="32" y1="27" x2="32" y2="11.5" stroke="#ffffff" stroke-width="2.7" stroke-linecap="round" />
      </g>

      {/* Center White Hub */}
      <circle cx="32" cy="32" r="2.7" fill="#ffffff" />

      {/* Live Sweeping Apple Orange Second Hand */}
      <g transform={`rotate(${angles().sec} 32 32)`}>
        <line x1="32" y1="37" x2="32" y2="8.2" stroke="#ff9f0a" stroke-width="1.4" stroke-linecap="round" />
        <circle cx="32" cy="32" r="2" fill="#ff9f0a" />
        <circle cx="32" cy="32" r="0.85" fill="#161618" />
      </g>
    </svg>
  );
}

/* ============================================================================
   2. REALTIME LIVE WEATHER ICON (1:1 Image 2 — updates with live time & sky!)
   ============================================================================ */
export function LiveWeatherAppIcon(props: { size?: number }) {
  const [wx, setWx] = createSignal<LiveWeatherIconState>(readCachedWeatherIcon());

  async function refreshWeatherIcon() {
    const now = new Date();
    const fallbackPhase = resolveDayPhase(now.getHours() + now.getMinutes() / 60).id;
    try {
      // Read saved primary city (defaults to Ho Chi Minh City)
      let lat = 10.8231;
      let lon = 106.6297;
      try {
        const rawCities = localStorage.getItem("isla.weather.cities.v1");
        if (rawCities) {
          const arr = JSON.parse(rawCities) as Array<{ lat?: number; lon?: number }>;
          if (arr[0]?.lat && arr[0]?.lon) {
            lat = arr[0].lat;
            lon = arr[0].lon;
          }
        }
      } catch {}

      const res = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&timezone=auto`
      );
      if (!res.ok) return;
      const j = await res.json();
      const iso: string = j.current?.time ?? "";
      const hh = parseInt(iso.slice(11, 13), 10);
      const mm = parseInt(iso.slice(14, 16), 10);
      const phase = Number.isFinite(hh)
        ? resolveDayPhase(hh + (Number.isFinite(mm) ? mm : 0) / 60).id
        : fallbackPhase;
      const condition = mapWmoQuick(j.current?.weather_code ?? 2);
      const next: LiveWeatherIconState = { phase, condition, tempC: j.current?.temperature_2m };
      setWx(next);
      try {
        localStorage.setItem(WEATHER_ICON_CACHE_KEY, JSON.stringify(next));
      } catch {}
    } catch {
      setWx((prev) => ({ ...prev, phase: fallbackPhase }));
    }
  }

  onMount(() => {
    void refreshWeatherIcon();
    const timer = window.setInterval(() => void refreshWeatherIcon(), 15 * 60 * 1000);
    onCleanup(() => window.clearInterval(timer));
  });

  const skyStops = createMemo<[string, string]>(() => {
    const { phase, condition } = wx();
    if (condition === "thunder") return ["#22293e", "#0f1524"];
    if (condition === "rain") return ["#355275", "#1c2d45"];
    if (phase === "night") return ["#182952", "#091126"];
    if (phase === "dusk") return ["#3c4175", "#192042"];
    if (phase === "dawn" || phase === "sunset") return ["#485394", "#c9755b"];
    // Classic bright Apple azure blue (1:1 Image 2!)
    return ["#2fa2ff", "#0957c9"];
  });

  const isNight = () => wx().phase === "night" || wx().phase === "dusk";
  const showCloud = () => wx().condition !== "clear";
  const showRain = () => wx().condition === "rain" || wx().condition === "thunder";
  const showBolt = () => wx().condition === "thunder";
  const sz = () => props.size ?? 38;

  return (
    <svg width={sz()} height={sz()} viewBox="0 0 64 64" fill="none" class="isla-squircle-svg" aria-hidden="true">
      <defs>
        <linearGradient id="wxIconSky" x1="32" y1="0" x2="32" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color={skyStops()[0]} />
          <stop offset="100%" stop-color={skyStops()[1]} />
        </linearGradient>
        <linearGradient id="wxIconSun" x1="42" y1="14" x2="42" y2="39" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#ffe159" />
          <stop offset="100%" stop-color="#ffaa00" />
        </linearGradient>
        <linearGradient id="wxIconCloud" x1="30" y1="21" x2="30" y2="49" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.98" />
          <stop offset="68%" stop-color="#d8e9ff" stop-opacity="0.92" />
          <stop offset="100%" stop-color="#9dc3f2" stop-opacity="0.88" />
        </linearGradient>
        <radialGradient id="wxSunBleed" cx="68%" cy="42%" r="46%">
          <stop offset="0%" stop-color="#ffd454" stop-opacity="0.62" />
          <stop offset="100%" stop-color="#ffd454" stop-opacity="0" />
        </radialGradient>
      </defs>

      <rect x="0.5" y="0.5" width="63" height="63" rx="14.5" fill="url(#wxIconSky)" stroke="rgba(255,255,255,0.22)" />

      {/* Night stars */}
      <Show when={isNight()}>
        <circle cx="15" cy="14" r="1.2" fill="#ffffff" opacity="0.85" />
        <circle cx="24" cy="10" r="0.9" fill="#ffffff" opacity="0.65" />
        <circle cx="51" cy="16" r="1.1" fill="#ffffff" opacity="0.8" />
        <circle cx="13" cy="24" r="0.8" fill="#ffffff" opacity="0.6" />
      </Show>

      {/* Sun or Crescent Moon */}
      <Show
        when={!isNight()}
        fallback={
          <path
            d={
              showCloud()
                ? "M47.5 31.2A10.2 10.2 0 0 1 35 18.8a10.2 10.2 0 1 0 12.5 12.4Z"
                : "M42.5 41A13.5 13.5 0 0 1 25.5 23.5a13.5 13.5 0 1 0 17 17.5Z"
            }
            fill="#f1f5f9"
          />
        }
      >
        <circle
          cx={showCloud() ? "41.5" : "32"}
          cy={showCloud() ? "27.5" : "32"}
          r={showCloud() ? "11.8" : "14.5"}
          fill="url(#wxIconSun)"
          stroke="rgba(255,248,200,0.65)"
          stroke-width="0.9"
        />
      </Show>

      {/* 1:1 Frosted 3D Cloud with warm sun-bleed */}
      <Show when={showCloud()}>
        <path
          d="M21.5 48.2H41.8C47.7 48.2 52.2 43.7 52.2 38C52.2 32.7 48.1 28.4 42.9 28.1C41 21.8 35.1 17.4 28.3 17.4C20.2 17.4 13.7 23.9 13.6 32C10.5 33.4 8.4 36.5 8.4 40.1C8.4 44.7 12.1 48.2 16.9 48.2H21.5Z"
          fill="url(#wxIconCloud)"
          stroke="rgba(255,255,255,0.72)"
          stroke-width="1"
        />
        <Show when={!isNight()}>
          <path
            d="M21.5 48.2H41.8C47.7 48.2 52.2 43.7 52.2 38C52.2 32.7 48.1 28.4 42.9 28.1C41 21.8 35.1 17.4 28.3 17.4C20.2 17.4 13.7 23.9 13.6 32C10.5 33.4 8.4 36.5 8.4 40.1C8.4 44.7 12.1 48.2 16.9 48.2H21.5Z"
            fill="url(#wxSunBleed)"
          />
        </Show>
      </Show>

      {/* Rain / Storm Details */}
      <Show when={showRain()}>
        <path
          d="M22 52.5L20.5 56.5M32 52.5L30.5 56.5M42 52.5L40.5 56.5"
          stroke="#7dd3fc"
          stroke-width="2.2"
          stroke-linecap="round"
        />
      </Show>
      <Show when={showBolt()}>
        <path d="M33.5 44L29 51.5H33L31 58L38 49.5H34L36 44H33.5Z" fill="#ffd60a" />
      </Show>
    </svg>
  );
}

/* ============================================================================
   3. 1:1 CALCULATOR APP ICON (Image 3)
   Silver squircle + dark rounded calculator body + gray display + 3x3 circles w/ orange col
   ============================================================================ */
export function CalculatorAppIcon(props: { size?: number }) {
  const sz = () => props.size ?? 38;
  return (
    <svg width={sz()} height={sz()} viewBox="0 0 64 64" fill="none" class="isla-squircle-svg" aria-hidden="true">
      <defs>
        <linearGradient id="calcIconBg" x1="32" y1="0" x2="32" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#e5e5ea" />
          <stop offset="100%" stop-color="#c2c2c8" />
        </linearGradient>
        <linearGradient id="calcBodyBg" x1="32" y1="8" x2="32" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#2b2b2e" />
          <stop offset="100%" stop-color="#19191b" />
        </linearGradient>
      </defs>
      <rect x="0.5" y="0.5" width="63" height="63" rx="14.5" fill="url(#calcIconBg)" stroke="rgba(255,255,255,0.45)" />
      {/* Dark Calculator Chassis */}
      <rect x="15.5" y="7.8" width="33" height="48.4" rx="6.2" fill="url(#calcBodyBg)" />
      {/* LCD Screen */}
      <rect x="19.5" y="11.8" width="25" height="12.2" rx="2.4" fill="#7c7c80" />
      {/* 3x3 Button Grid (2 gray cols + 1 orange col) */}
      <circle cx="23.1" cy="31.2" r="3.2" fill="#e5e5ea" />
      <circle cx="32" cy="31.2" r="3.2" fill="#e5e5ea" />
      <circle cx="40.9" cy="31.2" r="3.2" fill="#ff9500" />

      <circle cx="23.1" cy="40.1" r="3.2" fill="#e5e5ea" />
      <circle cx="32" cy="40.1" r="3.2" fill="#e5e5ea" />
      <circle cx="40.9" cy="40.1" r="3.2" fill="#ff9500" />

      <circle cx="23.1" cy="49" r="3.2" fill="#e5e5ea" />
      <circle cx="32" cy="49" r="3.2" fill="#e5e5ea" />
      <circle cx="40.9" cy="49" r="3.2" fill="#ff9500" />
    </svg>
  );
}

/* ============================================================================
   4. 1:1 NOTES APP ICON (Image 4)
   Yellow header band, dotted perforation, crisp warm paper with horizontal ruled lines
   ============================================================================ */
export function NotesAppIcon(props: { size?: number }) {
  const sz = () => props.size ?? 38;
  const dots = Array.from({ length: 13 }, (_, i) => 5 + i * 4.5);
  return (
    <svg width={sz()} height={sz()} viewBox="0 0 64 64" fill="none" class="isla-squircle-svg" aria-hidden="true">
      <defs>
        <clipPath id="notesClip">
          <rect x="0.5" y="0.5" width="63" height="63" rx="14.5" />
        </clipPath>
        <linearGradient id="notesYellow" x1="32" y1="0" x2="32" y2="17" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#ffdc2e" />
          <stop offset="100%" stop-color="#f7bc00" />
        </linearGradient>
        <linearGradient id="notesPaper" x1="32" y1="16" x2="32" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#ffffff" />
          <stop offset="100%" stop-color="#eaeae4" />
        </linearGradient>
      </defs>
      <g clip-path="url(#notesClip)">
        <rect x="0" y="0" width="64" height="64" fill="url(#notesPaper)" />
        <rect x="0" y="0" width="64" height="16.5" fill="url(#notesYellow)" />
        <rect x="0" y="16.5" width="64" height="2.4" fill="rgba(0,0,0,0.12)" />
        {/* Perforation Dots */}
        <For each={dots}>
          {(cx) => <circle cx={cx} cy="21" r="1.05" fill="#c7c7cc" />}
        </For>
        {/* Ruled Horizontal Lines */}
        <line x1="0" y1="33.5" x2="64" y2="33.5" stroke="#d1d1d6" stroke-width="1.2" />
        <line x1="0" y1="48.5" x2="64" y2="48.5" stroke="#d1d1d6" stroke-width="1.2" />
      </g>
      <rect x="0.5" y="0.5" width="63" height="63" rx="14.5" stroke="rgba(255,255,255,0.25)" />
    </svg>
  );
}

/* ============================================================================
   5. 1:1 REMINDERS APP ICON (Image 5)
   White squircle + 3 glowing Blue/Red/Orange ringed circles + 3 gray list bars
   ============================================================================ */
export function RemindersAppIcon(props: { size?: number }) {
  const sz = () => props.size ?? 38;
  return (
    <svg width={sz()} height={sz()} viewBox="0 0 64 64" fill="none" class="isla-squircle-svg" aria-hidden="true">
      <defs>
        <linearGradient id="remBg" x1="32" y1="0" x2="32" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#ffffff" />
          <stop offset="100%" stop-color="#f2f2f7" />
        </linearGradient>
      </defs>
      <rect x="0.5" y="0.5" width="63" height="63" rx="14.5" fill="url(#remBg)" stroke="rgba(255,255,255,0.4)" />

      {/* Row 1: Blue */}
      <circle cx="15" cy="17" r="6" fill="#007aff" />
      <circle cx="15" cy="17" r="3" fill="#b3dcff" />
      <rect x="25.5" y="15.8" width="29" height="2.4" rx="1.2" fill="#aeaeb2" />

      {/* Row 2: Red */}
      <circle cx="15" cy="32" r="6" fill="#ff3b30" />
      <circle cx="15" cy="32" r="3" fill="#ffc2be" />
      <rect x="25.5" y="30.8" width="29" height="2.4" rx="1.2" fill="#aeaeb2" />

      {/* Row 3: Orange */}
      <circle cx="15" cy="47" r="6" fill="#ff9500" />
      <circle cx="15" cy="47" r="3" fill="#ffe1b5" />
      <rect x="25.5" y="45.8" width="29" height="2.4" rx="1.2" fill="#aeaeb2" />
    </svg>
  );
}

/* ============================================================================
   6. REALTIME LIVE CALENDAR APP ICON (1:1 Image 6 — live red weekday + big date!)
   ============================================================================ */
export function LiveCalendarAppIcon(props: { size?: number }) {
  const [now, setNow] = createSignal(new Date());

  onMount(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    onCleanup(() => window.clearInterval(t));
  });

  const lang = useAppLang();
  const weekdayLabel = createMemo(() => {
    const viDays = ["CN", "Th 2", "Th 3", "Th 4", "Th 5", "Th 6", "Th 7"];
    const enDays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    return (lang() === "en" ? enDays : viDays)[now().getDay()];
  });

  const dayNum = createMemo(() => String(now().getDate()));
  const sz = () => props.size ?? 38;

  return (
    <svg width={sz()} height={sz()} viewBox="0 0 64 64" fill="none" class="isla-squircle-svg" aria-hidden="true">
      <defs>
        <linearGradient id="calIconBg" x1="32" y1="0" x2="32" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#ffffff" />
          <stop offset="100%" stop-color="#f0f0f5" />
        </linearGradient>
      </defs>
      <rect x="0.5" y="0.5" width="63" height="63" rx="14.5" fill="url(#calIconBg)" stroke="rgba(255,255,255,0.45)" />
      <text
        x="32"
        y="20.5"
        text-anchor="middle"
        fill="#ff3b30"
        font-size="13.5"
        font-weight="700"
        font-family="-apple-system, 'SF Pro Display', 'Segoe UI', sans-serif"
      >
        {weekdayLabel()}
      </text>
      <text
        x="32"
        y="50.5"
        text-anchor="middle"
        fill="#1c1c1e"
        font-size="31"
        font-weight="500"
        letter-spacing="-0.03em"
        font-family="-apple-system, 'SF Pro Display', 'Segoe UI', sans-serif"
      >
        {dayNum()}
      </text>
    </svg>
  );
}

/* ============================================================================
   7. 1:1 SETTINGS APP ICON (Image 7)
   Metallic cool gray squircle + precision layered silver gear with 3 spokes
   ============================================================================ */
export function SettingsAppIcon(props: { size?: number }) {
  const sz = () => props.size ?? 38;
  const outerTeeth = Array.from({ length: 24 }, (_, i) => i * 15);
  const innerTeeth = Array.from({ length: 16 }, (_, i) => i * 22.5);
  return (
    <svg width={sz()} height={sz()} viewBox="0 0 64 64" fill="none" class="isla-squircle-svg" aria-hidden="true">
      <defs>
        <linearGradient id="setBg" x1="32" y1="0" x2="32" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#98999e" />
          <stop offset="100%" stop-color="#636469" />
        </linearGradient>
        <linearGradient id="gearSilver" x1="32" y1="8" x2="32" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#ffffff" />
          <stop offset="100%" stop-color="#d2d3d8" />
        </linearGradient>
      </defs>
      <rect x="0.5" y="0.5" width="63" height="63" rx="14.5" fill="url(#setBg)" stroke="rgba(255,255,255,0.28)" />

      {/* Inner subtle gear */}
      <g opacity="0.72">
        <For each={innerTeeth}>
          {(deg) => (
            <rect
              x="30.8"
              y="15.2"
              width="2.4"
              height="4.6"
              rx="1.1"
              fill="#d8d9de"
              transform={`rotate(${deg} 32 32)`}
            />
          )}
        </For>
        <circle cx="32" cy="32" r="13.2" stroke="#d8d9de" stroke-width="2.4" />
      </g>

      {/* Outer crisp precision gear */}
      <For each={outerTeeth}>
        {(deg) => (
          <rect
            x="30.9"
            y="6.8"
            width="2.2"
            height="5.4"
            rx="1"
            fill="url(#gearSilver)"
            transform={`rotate(${deg} 32 32)`}
          />
        )}
      </For>
      <circle cx="32" cy="32" r="20.4" stroke="url(#gearSilver)" stroke-width="3.4" />

      {/* 3 Sleek Spokes + Center Hub */}
      <line x1="32" y1="32" x2="24" y2="13.5" stroke="url(#gearSilver)" stroke-width="3" stroke-linecap="round" />
      <line x1="32" y1="32" x2="51.5" y2="33" stroke="url(#gearSilver)" stroke-width="3" stroke-linecap="round" />
      <line x1="32" y1="32" x2="21.5" y2="49" stroke="url(#gearSilver)" stroke-width="3" stroke-linecap="round" />
      <circle cx="32" cy="32" r="4.6" fill="url(#gearSilver)" />
      <circle cx="32" cy="32" r="2" fill="#707176" />
    </svg>
  );
}
