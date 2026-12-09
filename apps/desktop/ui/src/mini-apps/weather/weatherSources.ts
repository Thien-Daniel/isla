/*
 * iSla Weather Multi-Source Data Engine & Time-of-Day Theme Resolver (Clean-Room MIT)
 * Supports Open-Meteo (default, no key), wttr.in (no key), OpenWeatherMap (BYO key), WeatherAPI (BYO key).
 */

import { invoke } from "@tauri-apps/api/core";

const IS_TAURI_WX = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export type WeatherProviderId = "open-meteo" | "wttr" | "openweathermap" | "weatherapi";
export type TempUnit = "c" | "f";
export type WindUnit = "kmh" | "mph";

export interface WeatherConfig {
  provider: WeatherProviderId;
  tempUnit: TempUnit;
  windUnit: WindUnit;
  owmApiKey: string;
  weatherApiKey: string;
}

interface StoredWeatherPrefs {
  provider: WeatherProviderId;
  tempUnit: TempUnit;
  windUnit: WindUnit;
  updatedAt?: number;
}

interface KeyringWeatherKeys {
  owm_api_key: string;
  weather_api_key: string;
}

export const WEATHER_CONFIG_KEY = "isla.weather.config.v1";
export const WEATHER_CITIES_KEY = "isla.weather.cities.v1";

export const WEATHER_PROVIDERS: Array<{
  id: WeatherProviderId;
  name: string;
  domain: string;
  needsKey: boolean;
  desc: string;
}> = [
  {
    id: "open-meteo",
    name: "Open-Meteo",
    domain: "open-meteo.com",
    needsKey: false,
    desc: "Mặc định · Miễn phí, mã nguồn mở, không cần API key (ECMWF/NOAA/JMA)",
  },
  {
    id: "wttr",
    name: "wttr.in (WorldWeatherOnline)",
    domain: "wttr.in",
    needsKey: false,
    desc: "Miễn phí, không cần API key · Dự báo trực tiếp từ wttr.in",
  },
  {
    id: "openweathermap",
    name: "OpenWeatherMap",
    domain: "openweathermap.org",
    needsKey: true,
    desc: "Nguồn quốc tế phổ biến · Cần API key cá nhân (nhập tại đây)",
  },
  {
    id: "weatherapi",
    name: "WeatherAPI.com",
    domain: "weatherapi.com",
    needsKey: true,
    desc: "Dữ liệu chi tiết kèm AQI & thiên văn · Cần API key cá nhân",
  },
];

export function loadWeatherConfig(): WeatherConfig {
  const defaults: WeatherConfig = {
    provider: "open-meteo",
    tempUnit: "c",
    windUnit: "kmh",
    owmApiKey: "",
    weatherApiKey: "",
  };
  try {
    const raw = localStorage.getItem(WEATHER_CONFIG_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<WeatherConfig>;
    return {
      provider: parsed.provider ?? defaults.provider,
      tempUnit: parsed.tempUnit ?? defaults.tempUnit,
      windUnit: parsed.windUnit ?? defaults.windUnit,
      // Never retain plaintext API keys from localStorage when running inside Tauri
      owmApiKey: IS_TAURI_WX ? "" : (parsed.owmApiKey ?? ""),
      weatherApiKey: IS_TAURI_WX ? "" : (parsed.weatherApiKey ?? ""),
    };
  } catch {
    return defaults;
  }
}

export function saveWeatherConfig(cfg: WeatherConfig) {
  try {
    // Store ONLY non-secret preferences in localStorage; API keys live in Windows Credential Manager
    const safePrefs: StoredWeatherPrefs = {
      provider: cfg.provider,
      tempUnit: cfg.tempUnit,
      windUnit: cfg.windUnit,
      updatedAt: Date.now(),
    };
    localStorage.setItem(WEATHER_CONFIG_KEY, JSON.stringify(safePrefs));
  } catch {}
}

export async function loadWeatherConfigWithKeys(): Promise<WeatherConfig> {
  const base = loadWeatherConfig();
  if (!IS_TAURI_WX) return base;

  // One-time migration: if legacy plaintext keys exist in localStorage, move them into Windows Credential Manager and scrub localStorage
  try {
    const raw = localStorage.getItem(WEATHER_CONFIG_KEY);
    if (raw) {
      const legacy = JSON.parse(raw) as Partial<WeatherConfig>;
      if (legacy.owmApiKey || legacy.weatherApiKey) {
        await invoke("set_weather_api_keys", {
          owmApiKey: legacy.owmApiKey || null,
          weatherApiKey: legacy.weatherApiKey || null,
        });
        saveWeatherConfig(base);
      }
    }
  } catch {}

  try {
    const keys = await invoke<KeyringWeatherKeys>("get_weather_api_keys");
    return {
      ...base,
      owmApiKey: keys.owm_api_key ?? "",
      weatherApiKey: keys.weather_api_key ?? "",
    };
  } catch {
    return base;
  }
}

export async function saveWeatherApiKeysSecure(
  owmApiKey?: string,
  weatherApiKey?: string
): Promise<void> {
  if (!IS_TAURI_WX) return;
  await invoke("set_weather_api_keys", {
    owmApiKey: owmApiKey !== undefined ? owmApiKey : null,
    weatherApiKey: weatherApiKey !== undefined ? weatherApiKey : null,
  });
  // Notify other windows (e.g. open WeatherApp) with a non-secret timestamp bump
  saveWeatherConfig(loadWeatherConfig());
}

export interface SavedCity {
  id: string;
  name: string;
  country?: string;
  lat: number;
  lon: number;
  isMyLocation?: boolean;
}

export const DEFAULT_CITIES: SavedCity[] = [
  { id: "hcm", name: "TP. Hồ Chí Minh", country: "VN", lat: 10.8231, lon: 106.6297, isMyLocation: true },
  { id: "hanoi", name: "Hà Nội", country: "VN", lat: 21.0285, lon: 105.8542 },
  { id: "danang", name: "Đà Nẵng", country: "VN", lat: 16.0544, lon: 108.2022 },
  { id: "tokyo", name: "Tokyo", country: "JP", lat: 35.6762, lon: 139.6503 },
  { id: "london", name: "London", country: "GB", lat: 51.5072, lon: -0.1276 },
];

export function loadSavedCities(): SavedCity[] {
  try {
    const raw = localStorage.getItem(WEATHER_CITIES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedCity[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return DEFAULT_CITIES;
}

export function saveCities(cities: SavedCity[]) {
  try {
    localStorage.setItem(WEATHER_CITIES_KEY, JSON.stringify(cities));
  } catch {}
}

export type WeatherConditionKind =
  | "clear"
  | "partly_cloudy"
  | "cloudy"
  | "fog"
  | "rain"
  | "thunder"
  | "snow";

export type DayPhaseId =
  | "dawn"
  | "morning"
  | "midday"
  | "afternoon"
  | "sunset"
  | "dusk"
  | "night";

export interface HourlyPoint {
  label: string;
  tempC: number;
  precipProb: number;
  windKmh: number;
  condition: WeatherConditionKind;
  isNight: boolean;
}

export interface DailyPoint {
  dayLabel: string;
  minC: number;
  maxC: number;
  precipProb: number;
  condition: WeatherConditionKind;
}

export interface WeatherData {
  city: SavedCity;
  localTimeStr: string;
  localHour: number;
  dayPhase: DayPhaseId;
  dayPhaseLabel: string;
  tempC: number;
  feelsLikeC: number;
  highC: number;
  lowC: number;
  condition: WeatherConditionKind;
  conditionText: string;
  humidity: number;
  pressureHpa: number;
  windKmh: number;
  windGustKmh: number;
  windDirDeg: number;
  uvIndex: number;
  sunrise: string;
  sunset: string;
  aqi: number | null;
  aqiSource: string;
  weatherSourceName: string;
  weatherSourceDomain: string;
  geoSourceName: string;
  hourly: HourlyPoint[];
  daily: DailyPoint[];
  updatedAt: string;
}

export function formatTemp(c: number, unit: TempUnit): number {
  return unit === "f" ? Math.round((c * 9) / 5 + 32) : Math.round(c);
}

export function formatWind(kmh: number, unit: WindUnit): number {
  return unit === "mph" ? Math.round(kmh * 0.621371) : Math.round(kmh);
}

export function windDirectionLabel(deg: number): string {
  const dirs = ["B", "ĐB", "Đ", "ĐN", "N", "TN", "T", "TB"];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

export function resolveDayPhase(localHourFloat: number, sunriseHour = 6, sunsetHour = 18): {
  id: DayPhaseId;
  label: string;
} {
  if (localHourFloat >= sunriseHour - 0.8 && localHourFloat < sunriseHour + 1.1) {
    return { id: "dawn", label: "Bình minh" };
  }
  if (localHourFloat >= sunriseHour + 1.1 && localHourFloat < 11.2) {
    return { id: "morning", label: "Buổi sáng" };
  }
  if (localHourFloat >= 11.2 && localHourFloat < 14.8) {
    return { id: "midday", label: "Buổi trưa" };
  }
  if (localHourFloat >= 14.8 && localHourFloat < sunsetHour - 0.9) {
    return { id: "afternoon", label: "Buổi chiều" };
  }
  if (localHourFloat >= sunsetHour - 0.9 && localHourFloat < sunsetHour + 0.7) {
    return { id: "sunset", label: "Hoàng hôn" };
  }
  if (localHourFloat >= sunsetHour + 0.7 && localHourFloat < sunsetHour + 1.7) {
    return { id: "dusk", label: "Chạng vạng" };
  }
  return { id: "night", label: "Ban đêm" };
}

export function computeMoonPhase(date = new Date()): {
  name: string;
  illumination: number;
  phaseRatio: number; // 0..1
} {
  // Reference New Moon: Jan 6, 2000 18:14 UTC
  const synodicMonth = 29.53058867;
  const knownNewMoon = Date.UTC(2000, 0, 6, 18, 14, 0);
  const diffDays = (date.getTime() - knownNewMoon) / 86_400_000;
  const phaseRatio = ((diffDays % synodicMonth) + synodicMonth) % synodicMonth / synodicMonth;
  const illumination = Math.round(((1 - Math.cos(phaseRatio * Math.PI * 2)) / 2) * 100);

  let name = "Trăng tròn";
  if (phaseRatio < 0.03 || phaseRatio >= 0.97) name = "Trăng non";
  else if (phaseRatio < 0.22) name = "Trăng lưỡi liềm đầu tháng";
  else if (phaseRatio < 0.28) name = "Bán nguyệt đầu tháng";
  else if (phaseRatio < 0.47) name = "Trăng khuyết đầu tháng";
  else if (phaseRatio < 0.53) name = "Trăng tròn";
  else if (phaseRatio < 0.72) name = "Trăng khuyết cuối tháng";
  else if (phaseRatio < 0.78) name = "Bán nguyệt cuối tháng";
  else name = "Trăng lưỡi liềm cuối tháng";

  return { name, illumination, phaseRatio };
}

export function aqiInfo(aqi: number | null): { label: string; desc: string; pct: number } {
  if (aqi === null) {
    return { label: "Không có dữ liệu", desc: "Nguồn hiện tại chưa có chỉ số AQI.", pct: 10 };
  }
  const pct = Math.max(2, Math.min(98, (aqi / 300) * 100));
  if (aqi <= 50) return { label: "Tốt", desc: `Chỉ số AQI là ${aqi}, không khí trong lành phù hợp hoạt động ngoài trời.`, pct };
  if (aqi <= 100) return { label: "Trung bình", desc: `Chỉ số AQI là ${aqi}, chất lượng không khí ở mức chấp nhận được.`, pct };
  if (aqi <= 150) return { label: "Kém (nhạy cảm)", desc: `Chỉ số AQI là ${aqi}, nhóm nhạy cảm nên hạn chế vận động mạnh ngoài trời.`, pct };
  if (aqi <= 200) return { label: "Xấu", desc: `Chỉ số AQI là ${aqi}, nên đeo khẩu trang khi ra ngoài.`, pct };
  return { label: "Rất xấu", desc: `Chỉ số AQI là ${aqi}, hạn chế tối đa hoạt động ngoài trời.`, pct };
}

export function uvInfo(uv: number): { label: string; pct: number } {
  const pct = Math.max(3, Math.min(97, (uv / 11) * 100));
  if (uv < 3) return { label: "Thấp", pct };
  if (uv < 6) return { label: "Trung bình", pct };
  if (uv < 8) return { label: "Cao", pct };
  if (uv < 11) return { label: "Rất cao", pct };
  return { label: "Cực cao", pct };
}

function mapWmoCode(code: number): { kind: WeatherConditionKind; text: string } {
  if (code === 0) return { kind: "clear", text: "Trời quang" };
  if (code === 1) return { kind: "partly_cloudy", text: "Ít mây" };
  if (code === 2) return { kind: "partly_cloudy", text: "Có mây" };
  if (code === 3) return { kind: "cloudy", text: "Nhiều mây" };
  if (code === 45 || code === 48) return { kind: "fog", text: "Sương mù" };
  if (code >= 51 && code <= 67) return { kind: "rain", text: "Có mưa" };
  if (code >= 71 && code <= 77) return { kind: "snow", text: "Có tuyết" };
  if (code >= 80 && code <= 82) return { kind: "rain", text: "Mưa rào" };
  if (code >= 85 && code <= 86) return { kind: "snow", text: "Mưa tuyết" };
  if (code >= 95) return { kind: "thunder", text: "Giông bão" };
  return { kind: "partly_cloudy", text: "Nhiều mây" };
}

function parseHourFloat(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (Number.isFinite(h) ? h : 6) + (Number.isFinite(m) ? m : 0) / 60;
}

function viWeekday(isoDate: string, idx: number): string {
  if (idx === 0) return "Hôm nay";
  const d = new Date(isoDate + "T12:00:00");
  const dow = d.getDay();
  return dow === 0 ? "CN" : `T${dow + 1}`;
}

async function fetchOpenMeteoAqi(lat: number, lon: number): Promise<number | null> {
  try {
    const r = await fetch(
      `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi`
    );
    if (!r.ok) return null;
    const j = await r.json();
    const val = j?.current?.us_aqi;
    return typeof val === "number" ? Math.round(val) : null;
  } catch {
    return null;
  }
}

async function fetchFromOpenMeteo(city: SavedCity): Promise<WeatherData> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day` +
    `&hourly=temperature_2m,precipitation_probability,weather_code,wind_speed_10m,is_day` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max` +
    `&timezone=auto&forecast_days=7`;

  const [res, aqi] = await Promise.all([fetch(url), fetchOpenMeteoAqi(city.lat, city.lon)]);
  if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
  const j = await res.json();

  const curTimeIso: string = j.current?.time ?? new Date().toISOString();
  const localTimeStr = curTimeIso.slice(11, 16);
  const localHourFloat = parseHourFloat(localTimeStr);
  const sunriseStr: string = (j.daily?.sunrise?.[0] ?? "T06:00").slice(11, 16);
  const sunsetStr: string = (j.daily?.sunset?.[0] ?? "T18:00").slice(11, 16);
  const phase = resolveDayPhase(localHourFloat, parseHourFloat(sunriseStr), parseHourFloat(sunsetStr));
  const cond = mapWmoCode(j.current?.weather_code ?? 0);

  // Pick next 8 hourly points starting from current local hour
  const hTimes: string[] = j.hourly?.time ?? [];
  const startIdx = Math.max(
    0,
    hTimes.findIndex((t) => t >= curTimeIso.slice(0, 13))
  );
  const hourly: HourlyPoint[] = hTimes.slice(startIdx, startIdx + 8).map((t, i) => {
    const idx = startIdx + i;
    const hCond = mapWmoCode(j.hourly.weather_code?.[idx] ?? 0);
    return {
      label: i === 0 ? "Bây giờ" : `${parseInt(t.slice(11, 13), 10)}h`,
      tempC: j.hourly.temperature_2m?.[idx] ?? 0,
      precipProb: Math.round(j.hourly.precipitation_probability?.[idx] ?? 0),
      windKmh: j.hourly.wind_speed_10m?.[idx] ?? 0,
      condition: hCond.kind,
      isNight: j.hourly.is_day?.[idx] === 0,
    };
  });

  const daily: DailyPoint[] = (j.daily?.time ?? []).slice(0, 7).map((d: string, i: number) => {
    const dCond = mapWmoCode(j.daily.weather_code?.[i] ?? 0);
    return {
      dayLabel: viWeekday(d, i),
      minC: j.daily.temperature_2m_min?.[i] ?? 0,
      maxC: j.daily.temperature_2m_max?.[i] ?? 0,
      precipProb: Math.round(j.daily.precipitation_probability_max?.[i] ?? 0),
      condition: dCond.kind,
    };
  });

  return {
    city,
    localTimeStr,
    localHour: localHourFloat,
    dayPhase: phase.id,
    dayPhaseLabel: phase.label,
    tempC: j.current?.temperature_2m ?? 0,
    feelsLikeC: j.current?.apparent_temperature ?? j.current?.temperature_2m ?? 0,
    highC: daily[0]?.maxC ?? 0,
    lowC: daily[0]?.minC ?? 0,
    condition: cond.kind,
    conditionText: cond.text,
    humidity: Math.round(j.current?.relative_humidity_2m ?? 0),
    pressureHpa: Math.round(j.current?.surface_pressure ?? 1013),
    windKmh: j.current?.wind_speed_10m ?? 0,
    windGustKmh: j.current?.wind_gusts_10m ?? j.current?.wind_speed_10m ?? 0,
    windDirDeg: j.current?.wind_direction_10m ?? 0,
    uvIndex: Math.round((j.daily?.uv_index_max?.[0] ?? 0) * 10) / 10,
    sunrise: sunriseStr,
    sunset: sunsetStr,
    aqi,
    aqiSource: "Open-Meteo Air Quality",
    weatherSourceName: "Open-Meteo",
    weatherSourceDomain: "open-meteo.com",
    geoSourceName: "Open-Meteo Geocoding",
    hourly,
    daily,
    updatedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  };
}

function mapTextToKind(desc: string): WeatherConditionKind {
  const s = desc.toLowerCase();
  if (s.includes("thunder") || s.includes("storm")) return "thunder";
  if (s.includes("snow") || s.includes("sleet") || s.includes("ice")) return "snow";
  if (s.includes("rain") || s.includes("drizzle") || s.includes("shower")) return "rain";
  if (s.includes("fog") || s.includes("mist") || s.includes("haze")) return "fog";
  if (s.includes("overcast") || s.includes("cloudy")) return "cloudy";
  if (s.includes("partly") || s.includes("cloud")) return "partly_cloudy";
  return "clear";
}

async function fetchFromWttr(city: SavedCity): Promise<WeatherData> {
  const [res, aqi] = await Promise.all([
    fetch(`https://wttr.in/${city.lat},${city.lon}?format=j1`),
    fetchOpenMeteoAqi(city.lat, city.lon),
  ]);
  if (!res.ok) throw new Error(`wttr.in HTTP ${res.status}`);
  const j = await res.json();
  const cur = j.current_condition?.[0] ?? {};
  const days = j.weather ?? [];
  const today = days[0] ?? {};

  // Estimate city's true local time from longitude (with exact country offset for common zones)
  const utcNowMs = Date.now();
  const approxOffsetHrs =
    city.country === "VN"
      ? 7
      : city.country === "JP"
        ? 9
        : city.country === "GB"
          ? 0
          : Math.round(city.lon / 15);
  const cityLocalDate = new Date(utcNowMs + approxOffsetHrs * 3_600_000);
  const localHourFloat = cityLocalDate.getUTCHours() + cityLocalDate.getUTCMinutes() / 60;
  const localTimeStr = `${String(cityLocalDate.getUTCHours()).padStart(2, "0")}:${String(
    cityLocalDate.getUTCMinutes()
  ).padStart(2, "0")}`;
  const phase = resolveDayPhase(localHourFloat, 6, 18);
  const descEn = cur.weatherDesc?.[0]?.value ?? "Clear";
  const kind = mapTextToKind(descEn);

  const hourlyRaw = today.hourly ?? [];
  const hourly: HourlyPoint[] = hourlyRaw.slice(0, 8).map((h: Record<string, unknown>, i: number) => {
    const hr = Math.floor(Number(h.time ?? 0) / 100);
    return {
      label: i === 0 ? "Bây giờ" : `${hr}h`,
      tempC: Number(h.tempC ?? cur.temp_C ?? 25),
      precipProb: Number(h.chanceofrain ?? 0),
      windKmh: Number(h.windspeedKmph ?? 0),
      condition: mapTextToKind(((h.weatherDesc as Array<{ value: string }>)?.[0]?.value) ?? descEn),
      isNight: hr < 6 || hr >= 18,
    };
  });

  const daily: DailyPoint[] = days.map((d: Record<string, unknown>, i: number) => ({
    dayLabel: viWeekday(String(d.date ?? new Date().toISOString().slice(0, 10)), i),
    minC: Number(d.mintempC ?? 20),
    maxC: Number(d.maxtempC ?? 30),
    precipProb: Number(((d.hourly as Array<Record<string, unknown>>)?.[4]?.chanceofrain) ?? 0),
    condition: kind,
  }));

  return {
    city,
    localTimeStr,
    localHour: localHourFloat,
    dayPhase: phase.id,
    dayPhaseLabel: phase.label,
    tempC: Number(cur.temp_C ?? 0),
    feelsLikeC: Number(cur.FeelsLikeC ?? cur.temp_C ?? 0),
    highC: daily[0]?.maxC ?? Number(cur.temp_C ?? 0),
    lowC: daily[0]?.minC ?? Number(cur.temp_C ?? 0),
    condition: kind,
    conditionText: descEn,
    humidity: Number(cur.humidity ?? 0),
    pressureHpa: Number(cur.pressure ?? 1013),
    windKmh: Number(cur.windspeedKmph ?? 0),
    windGustKmh: Number(cur.windspeedKmph ?? 0) + 5,
    windDirDeg: Number(cur.winddirDegree ?? 0),
    uvIndex: Number(cur.uvIndex ?? 0),
    sunrise: String(today.astronomy?.[0]?.sunrise ?? "06:00"),
    sunset: String(today.astronomy?.[0]?.sunset ?? "18:00"),
    aqi,
    aqiSource: "Open-Meteo Air Quality",
    weatherSourceName: "wttr.in",
    weatherSourceDomain: "wttr.in",
    geoSourceName: "Open-Meteo Geocoding",
    hourly,
    daily,
    updatedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  };
}

async function fetchFromWeatherApi(city: SavedCity, apiKey: string): Promise<WeatherData> {
  const url = `https://api.weatherapi.com/v1/forecast.json?key=${encodeURIComponent(
    apiKey
  )}&q=${city.lat},${city.lon}&days=7&aqi=yes&lang=vi`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`WeatherAPI HTTP ${res.status}`);
  const j = await res.json();
  const localTimeFull: string = j.location?.localtime ?? "2026-01-01 12:00";
  const localTimeStr = localTimeFull.split(" ")[1] ?? "12:00";
  const localHourFloat = parseHourFloat(localTimeStr);
  const phase = resolveDayPhase(localHourFloat, 6, 18);
  const cur = j.current;
  const days = j.forecast?.forecastday ?? [];
  const today = days[0];
  const condText = cur?.condition?.text ?? "Nhiều mây";
  const kind = mapTextToKind(condText);

  const hNow = Math.floor(localHourFloat);
  const todayHours = (today?.hour ?? []).slice(hNow, hNow + 8);
  const hourly: HourlyPoint[] = todayHours.map((h: Record<string, unknown>, i: number) => ({
    label: i === 0 ? "Bây giờ" : `${parseInt(String(h.time).slice(11, 13), 10)}h`,
    tempC: Number(h.temp_c ?? 0),
    precipProb: Number(h.chance_of_rain ?? 0),
    windKmh: Number(h.wind_kph ?? 0),
    condition: mapTextToKind(((h.condition as { text?: string })?.text) ?? ""),
    isNight: h.is_day === 0,
  }));

  const daily: DailyPoint[] = days.map((d: Record<string, unknown>, i: number) => {
    const dayObj = (d.day as Record<string, unknown>) ?? {};
    return {
      dayLabel: viWeekday(String(d.date), i),
      minC: Number(dayObj.mintemp_c ?? 0),
      maxC: Number(dayObj.maxtemp_c ?? 0),
      precipProb: Number(dayObj.daily_chance_of_rain ?? 0),
      condition: mapTextToKind(((dayObj.condition as { text?: string })?.text) ?? ""),
    };
  });

  const epa = cur?.air_quality?.["us-epa-index"];
  const mappedAqi = typeof epa === "number" ? epa * 35 : null;

  return {
    city,
    localTimeStr,
    localHour: localHourFloat,
    dayPhase: phase.id,
    dayPhaseLabel: phase.label,
    tempC: Number(cur?.temp_c ?? 0),
    feelsLikeC: Number(cur?.feelslike_c ?? 0),
    highC: daily[0]?.maxC ?? 0,
    lowC: daily[0]?.minC ?? 0,
    condition: kind,
    conditionText: condText,
    humidity: Number(cur?.humidity ?? 0),
    pressureHpa: Math.round(Number(cur?.pressure_mb ?? 1013)),
    windKmh: Number(cur?.wind_kph ?? 0),
    windGustKmh: Number(cur?.gust_kph ?? cur?.wind_kph ?? 0),
    windDirDeg: Number(cur?.wind_degree ?? 0),
    uvIndex: Number(cur?.uv ?? 0),
    sunrise: String(today?.astro?.sunrise ?? "06:00"),
    sunset: String(today?.astro?.sunset ?? "18:00"),
    aqi: mappedAqi,
    aqiSource: "WeatherAPI Air Quality",
    weatherSourceName: "WeatherAPI.com",
    weatherSourceDomain: "weatherapi.com",
    geoSourceName: "Open-Meteo Geocoding",
    hourly,
    daily,
    updatedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  };
}

async function fetchFromOpenWeatherMap(city: SavedCity, apiKey: string): Promise<WeatherData> {
  const [curRes, fcRes, aqi] = await Promise.all([
    fetch(
      `https://api.openweathermap.org/data/2.5/weather?lat=${city.lat}&lon=${city.lon}&appid=${encodeURIComponent(
        apiKey
      )}&units=metric&lang=vi`
    ),
    fetch(
      `https://api.openweathermap.org/data/2.5/forecast?lat=${city.lat}&lon=${city.lon}&appid=${encodeURIComponent(
        apiKey
      )}&units=metric&lang=vi`
    ),
    fetchOpenMeteoAqi(city.lat, city.lon),
  ]);
  if (!curRes.ok) throw new Error(`OpenWeatherMap HTTP ${curRes.status}`);
  const cur = await curRes.json();
  const fc = fcRes.ok ? await fcRes.json() : { list: [] };

  const tzOffsetSec = Number(cur.timezone ?? 0);
  const localMs = Date.now() + tzOffsetSec * 1000;
  const localDate = new Date(localMs);
  const localHourFloat = localDate.getUTCHours() + localDate.getUTCMinutes() / 60;
  const localTimeStr = `${String(localDate.getUTCHours()).padStart(2, "0")}:${String(
    localDate.getUTCMinutes()
  ).padStart(2, "0")}`;

  const fmtSun = (unixSec?: number) => {
    if (!unixSec) return "06:00";
    const d = new Date((unixSec + tzOffsetSec) * 1000);
    return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  };
  const sunrise = fmtSun(cur.sys?.sunrise);
  const sunset = fmtSun(cur.sys?.sunset);
  const phase = resolveDayPhase(localHourFloat, parseHourFloat(sunrise), parseHourFloat(sunset));

  const mainKind = mapTextToKind(cur.weather?.[0]?.main ?? "");
  const condText = cur.weather?.[0]?.description ?? "Nhiều mây";

  const list = (fc.list ?? []) as Array<Record<string, unknown>>;
  const hourly: HourlyPoint[] = list.slice(0, 8).map((item, i) => {
    const dt = new Date((Number(item.dt) + tzOffsetSec) * 1000);
    const main = (item.main as Record<string, number>) ?? {};
    const wind = (item.wind as Record<string, number>) ?? {};
    const w0 = ((item.weather as Array<{ main?: string }>) ?? [])[0];
    return {
      label: i === 0 ? "Bây giờ" : `${dt.getUTCHours()}h`,
      tempC: main.temp ?? 0,
      precipProb: Math.round(Number(item.pop ?? 0) * 100),
      windKmh: (wind.speed ?? 0) * 3.6,
      condition: mapTextToKind(w0?.main ?? ""),
      isNight: dt.getUTCHours() < 6 || dt.getUTCHours() >= 18,
    };
  });

  // Group forecast into daily min/max
  const byDay = new Map<string, { min: number; max: number; pop: number; kind: WeatherConditionKind }>();
  for (const item of list) {
    const iso = new Date((Number(item.dt) + tzOffsetSec) * 1000).toISOString().slice(0, 10);
    const main = (item.main as Record<string, number>) ?? {};
    const w0 = ((item.weather as Array<{ main?: string }>) ?? [])[0];
    const prev = byDay.get(iso);
    const pop = Math.round(Number(item.pop ?? 0) * 100);
    if (!prev) {
      byDay.set(iso, {
        min: main.temp_min ?? main.temp ?? 0,
        max: main.temp_max ?? main.temp ?? 0,
        pop,
        kind: mapTextToKind(w0?.main ?? ""),
      });
    } else {
      prev.min = Math.min(prev.min, main.temp_min ?? main.temp ?? prev.min);
      prev.max = Math.max(prev.max, main.temp_max ?? main.temp ?? prev.max);
      prev.pop = Math.max(prev.pop, pop);
    }
  }
  const daily: DailyPoint[] = Array.from(byDay.entries())
    .slice(0, 7)
    .map(([iso, v], i) => ({
      dayLabel: viWeekday(iso, i),
      minC: v.min,
      maxC: v.max,
      precipProb: v.pop,
      condition: v.kind,
    }));

  return {
    city,
    localTimeStr,
    localHour: localHourFloat,
    dayPhase: phase.id,
    dayPhaseLabel: phase.label,
    tempC: cur.main?.temp ?? 0,
    feelsLikeC: cur.main?.feels_like ?? cur.main?.temp ?? 0,
    highC: daily[0]?.maxC ?? cur.main?.temp_max ?? 0,
    lowC: daily[0]?.minC ?? cur.main?.temp_min ?? 0,
    condition: mainKind,
    conditionText: condText.charAt(0).toUpperCase() + condText.slice(1),
    humidity: cur.main?.humidity ?? 0,
    pressureHpa: cur.main?.pressure ?? 1013,
    windKmh: (cur.wind?.speed ?? 0) * 3.6,
    windGustKmh: ((cur.wind?.gust ?? cur.wind?.speed ?? 0) as number) * 3.6,
    windDirDeg: cur.wind?.deg ?? 0,
    uvIndex: 0,
    sunrise,
    sunset,
    aqi,
    aqiSource: "Open-Meteo Air Quality",
    weatherSourceName: "OpenWeatherMap",
    weatherSourceDomain: "openweathermap.org",
    geoSourceName: "Open-Meteo Geocoding",
    hourly,
    daily,
    updatedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  };
}

export async function fetchWeatherForCity(
  city: SavedCity,
  cfg: WeatherConfig
): Promise<WeatherData> {
  if (cfg.provider === "wttr") {
    try {
      return await fetchFromWttr(city);
    } catch {
      return fetchFromOpenMeteo(city);
    }
  }
  if (cfg.provider === "openweathermap" && cfg.owmApiKey.trim()) {
    try {
      return await fetchFromOpenWeatherMap(city, cfg.owmApiKey.trim());
    } catch {
      return fetchFromOpenMeteo(city);
    }
  }
  if (cfg.provider === "weatherapi" && cfg.weatherApiKey.trim()) {
    try {
      return await fetchFromWeatherApi(city, cfg.weatherApiKey.trim());
    } catch {
      return fetchFromOpenMeteo(city);
    }
  }
  return fetchFromOpenMeteo(city);
}

export async function searchCitiesOnline(query: string): Promise<SavedCity[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const res = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=vi`
  );
  if (!res.ok) return [];
  const j = await res.json();
  return (j.results ?? []).map((r: Record<string, unknown>) => ({
    id: `${r.id ?? `${r.latitude}_${r.longitude}`}`,
    name: String(r.name),
    country: r.country_code ? String(r.country_code) : undefined,
    lat: Number(r.latitude),
    lon: Number(r.longitude),
  }));
}
