export interface MediaSessionSnapshot {
  app_id: string;
  title: string;
  artist: string;
  album: string | null;
  is_playing: boolean;
  position_secs: number;
  duration_secs: number;
  artwork_data_url: string | null;
}

export interface BluetoothAudioSnapshot {
  device_name: string;
  connected: boolean;
  battery_percent: number | null;
}

export interface PrivacyDotsSnapshot {
  camera: boolean;
  microphone: boolean;
  location: boolean;
}

export interface MeetingSnapshot {
  title: string;
  platform_id: string;
  platform_label: string;
  is_browser: boolean;
  mic_muted: boolean;
  camera_active: boolean;
  hwnd: number;
  started_at_unix: number;
}

export interface NetworkStatusSnapshot {
  airplane_mode: boolean;
  connected: boolean;
  has_internet: boolean;
  network_name: string | null;
}

export interface BatteryStatusSnapshot {
  has_battery: boolean;
  percent: number;
  is_charging: boolean;
}

export interface LiveOsSnapshot {
  media: MediaSessionSnapshot | null;
  bluetooth: BluetoothAudioSnapshot | null;
  privacy: PrivacyDotsSnapshot;
  meeting: MeetingSnapshot | null;
  network?: NetworkStatusSnapshot;
  battery?: BatteryStatusSnapshot;
}

export type MeetingActionPayload =
  | { action: "toggle_mic" }
  | { action: "open_audio_output" }
  | { action: "focus_window"; hwnd: number }
  | { action: "toggle_camera"; hwnd: number; platform_id: string }
  | { action: "end_call"; hwnd: number; platform_id: string };

export type ArrowDirection = "left" | "up" | "down" | "right";
export type WindowSnapZone =
  | "left_half"
  | "right_half"
  | "top_left"
  | "top_right"
  | "bottom_left"
  | "bottom_right"
  | "top_half"
  | "bottom_half"
  | "maximized"
  | "restored"
  | "minimized";

export type SystemHudEventPayload =
  | { kind: "volume"; level: number; muted: boolean; user_triggered?: boolean }
  | { kind: "mute"; muted: boolean; level: number; user_triggered?: boolean }
  | { kind: "brightness"; level: number }
  | { kind: "clipboard_copied"; preview: string; is_italic_kind: boolean }
  | { kind: "caps_lock"; on: boolean }
  | { kind: "language"; code: string; name: string }
  | { kind: "arrow_key"; direction: ArrowDirection; win_snap?: boolean; snap_zone?: WindowSnapZone | null }
  | { kind: "session_welcome"; reason: "startup" | "unlock" | "lock" | "preview" }
  | { kind: "overlay_mode"; mode: "none" | "full_screen" | "gaming"; silent?: boolean };

export type NotchVisualState =
  | "squish"
  | "normal"
  | "privacy"
  | "privacy_alert"
  | "call"
  | "call_with_bt"
  | "call_card"
  | "call_left"
  | "timer_compact"
  | "timer_setup"
  | "timer_running"
  | "timer_running_right"
  | "playing"
  | "playing_with_call"
  | "playdeck"
  | "connect"
  | "connected"
  | "connected_right"
  | "during_playback"
  | "during_playback_with_call"
  | "hud_volume"
  | "hud_brightness"
  | "hud_silent"
  | "hud_copy"
  | "hud_capslock"
  | "hud_language"
  | "hud_arrows"
  | "hud_airplane"
  | "hud_wifi"
  | "hud_charging"
  | "hud_low_battery"
  | "hud_welcome"
  | "hud_fullscreen"
  | "hud_gaming"
  | "launcher";

export type MiniAppId =
  | "calculator"
  | "weather"
  | "notes"
  | "reminders"
  | "calendar"
  | "settings";

export type MediaCommandPayload =
  | { action: "toggle_play_pause" }
  | { action: "next" }
  | { action: "previous" }
  | { action: "seek"; position_secs: number };

export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatRemaining(position: number, duration: number): string {
  const rem = Math.max(0, Math.floor(duration - position));
  const mins = Math.floor(rem / 60);
  const secs = rem % 60;
  return `-${mins}:${secs.toString().padStart(2, "0")}`;
}
