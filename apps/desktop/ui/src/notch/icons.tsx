import { Index, Show, createEffect, createSignal, createUniqueId, onCleanup } from "solid-js";
import { PrivacyDotsSnapshot } from "./types";

/** 1:1 Compact flat-white (or black on white pill) AirPods Pro vector icon matching spec. */
export function EarbudsIcon(props: { size?: number; color?: string }) {
  const size = () => props.size ?? 21;
  const fill = () => props.color ?? "#FFFFFF";
  const maskId = createUniqueId();
  return (
    <svg width={size()} height={size()} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <defs>
        <mask id={maskId}>
          <rect width="48" height="48" fill="black" />
          {/* Main earbud dome */}
          <path
            d="M11.2 13.0C12.7 9.4 16.0 7.4 19.2 8.2C21.8 8.9 23.0 11.8 22.8 15.6C22.6 19.6 20.6 23.8 17.6 25.5C15.5 26.6 13.4 26.2 12.2 24.4L11.2 13.0Z"
            fill="white"
          />
          {/* Crisp dark gap around the silicone ear tip */}
          <ellipse
            cx="10.4"
            cy="20.4"
            rx="5.1"
            ry="6.7"
            transform="rotate(-22 10.4 20.4)"
            fill="black"
            stroke="black"
            stroke-width="3.4"
          />
          {/* Silicone ear tip */}
          <ellipse
            cx="10.4"
            cy="20.4"
            rx="5.0"
            ry="6.6"
            transform="rotate(-22 10.4 20.4)"
            fill="white"
          />
          {/* Dark ear-canal opening inside silicone tip */}
          <ellipse
            cx="9.4"
            cy="21.0"
            rx="1.45"
            ry="2.55"
            transform="rotate(-22 9.4 21.0)"
            fill="black"
          />
          {/* Dark acoustic vent pill on upper-inner dome */}
          <rect
            x="17.2"
            y="11.4"
            width="3.2"
            height="1.85"
            rx="0.92"
            transform="rotate(-42 18.8 12.3)"
            fill="black"
          />
          {/* Clean vertical rounded stem with angled top separation */}
          <path
            d="M13.2 28.2L18.1 26.5V39.2C18.1 40.5 17.0 41.5 15.65 41.5C14.3 41.5 13.2 40.5 13.2 39.2V28.2Z"
            fill="white"
          />
        </mask>
      </defs>
      {/* Left earbud */}
      <rect width="24" height="48" fill={fill()} mask={`url(#${maskId})`} />
      {/* Exact symmetric Right earbud */}
      <g transform="translate(48 0) scale(-1 1)">
        <rect width="24" height="48" fill={fill()} mask={`url(#${maskId})`} />
      </g>
    </svg>
  );
}

/** 1:1 Photorealistic 3D AirPods Pro image for Expanded Connected card. */
export function Earbuds3DIcon(props: { size?: number }) {
  const size = () => props.size ?? 44;
  return (
    <img
      src="/airpods-3d.png"
      width={size()}
      height={size()}
      alt=""
      draggable={false}
      class="isla-airpods-3d"
    />
  );
}

export function AudioWaveform(props: { playing: boolean; compact?: boolean; tone?: "music" | "call" }) {
  return (
    <div
      class={`isla-waveform ${props.playing ? "is-playing" : "is-paused"} ${
        props.compact ? "is-compact" : ""
      } ${props.tone === "call" ? "is-call-tone" : ""}`}
      aria-hidden="true"
    >
      <span class="wave-bar b1 is-edge" />
      <span class="wave-bar b2 is-mid" />
      <span class="wave-bar b3 is-core" />
      <span class="wave-bar b4 is-core" />
      <span class="wave-bar b5 is-mid" />
      <span class="wave-bar b6 is-edge" />
    </div>
  );
}

export function PrivacyDots(props: { privacy: PrivacyDotsSnapshot; large?: boolean }) {
  const summary = () => {
    const active: string[] = [];
    if (props.privacy.camera) active.push("Camera");
    if (props.privacy.microphone) active.push("Microphone");
    if (props.privacy.location) active.push("Location");
    return active.length > 0 ? `${active.join(" & ")} in use` : "";
  };

  return (
    <Show when={props.privacy.camera || props.privacy.microphone || props.privacy.location}>
      <div
        class={`isla-privacy-dots ${props.large ? "is-large" : ""}`}
        title={summary()}
        aria-label={summary()}
      >
        <Show when={props.privacy.location}>
          <span class="isla-pdot is-location" />
        </Show>
        <Show when={props.privacy.microphone}>
          <span class="isla-pdot is-mic" />
        </Show>
        <Show when={props.privacy.camera}>
          <span class="isla-pdot is-camera" />
        </Show>
      </div>
    </Show>
  );
}

export function CameraSensorIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="2.5" y="6" width="13.5" height="12" rx="3.2" fill="#30D158" />
      <path
        d="M17.2 10.3L21.1 7.8C21.75 7.38 22.6 7.85 22.6 8.62V15.38C22.6 16.15 21.75 16.62 21.1 16.2L17.2 13.7V10.3Z"
        fill="#30D158"
      />
    </svg>
  );
}

export function MicSensorIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="8.5" y="3" width="7" height="11.5" rx="3.5" fill="#FF9F0A" />
      <path
        d="M5.5 11.2C5.5 14.8 8.4 17.6 12 17.6C15.6 17.6 18.5 14.8 18.5 11.2"
        stroke="#FF9F0A"
        stroke-width="2"
        stroke-linecap="round"
      />
      <path d="M12 17.8V21" stroke="#FF9F0A" stroke-width="2" stroke-linecap="round" />
    </svg>
  );
}

export function LocationSensorIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M20.4 3.6C21.1 3.3 21.7 3.9 21.4 4.6L14.5 20.4C14.1 21.2 12.9 21.1 12.7 20.2L11.1 13.9C11.0 13.4 10.6 13.0 10.1 12.9L3.8 11.3C2.9 11.1 2.8 9.9 3.6 9.5L20.4 3.6Z"
        fill="#0A84FF"
      />
    </svg>
  );
}

/** 1:1 Brightness Sun icon (solid center disc + 12 crisp radiating rays). */
export function BrightnessSunIcon() {
  const rays = Array.from({ length: 12 }, (_, i) => i * 30);
  return (
    <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <circle cx="16" cy="16" r="7.2" fill="#FFFFFF" />
      {rays.map((deg) => (
        <line
          x1="16"
          y1="2.4"
          x2="16"
          y2="5.8"
          stroke="#FFFFFF"
          stroke-width="2.1"
          stroke-linecap="round"
          transform={`rotate(${deg} 16 16)`}
        />
      ))}
    </svg>
  );
}

/** 1:1 Speaker Volume icon matching spec (`speaker.wave.2.fill`). */
export function VolumeSpeakerIcon(props: { level: number }) {
  return (
    <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path
        d="M5.5 12.2H10.2L16.8 6.8C17.6 6.15 18.8 6.72 18.8 7.75V24.25C18.8 25.28 17.6 25.85 16.8 25.2L10.2 19.8H5.5C4.56 19.8 3.8 19.04 3.8 18.1V13.9C3.8 12.96 4.56 12.2 5.5 12.2Z"
        fill="#FFFFFF"
      />
      <Show when={props.level > 0}>
        <path
          d="M22.2 12.2C23.9 14.3 23.9 17.7 22.2 19.8"
          stroke="#FFFFFF"
          stroke-width="2.2"
          stroke-linecap="round"
        />
      </Show>
      <Show when={props.level >= 45}>
        <path
          d="M25.6 9.3C28.5 13.1 28.5 18.9 25.6 22.7"
          stroke="#FFFFFF"
          stroke-width="2.2"
          stroke-linecap="round"
        />
      </Show>
    </svg>
  );
}

/** 1:1 SilentMode Bell icon (`bell.slash.fill` when ON, `bell.fill` when OFF). */
export function SilentBellIcon(props: { muted: boolean }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      class={`isla-bell-svg ${props.muted ? "is-muted" : "is-unmuted"}`}
      aria-hidden="true"
    >
      <path
        d="M12 3.2C8.7 3.2 6.2 5.8 6.2 9.2V13.4L4.4 15.6C3.9 16.2 4.3 17.1 5.1 17.1H18.9C19.7 17.1 20.1 16.2 19.6 15.6L17.8 13.4V9.2C17.8 5.8 15.3 3.2 12 3.2Z"
        fill="#FFFFFF"
      />
      <path d="M9.7 18.4C10.1 19.6 11.0 20.4 12 20.4C13.0 20.4 13.9 19.6 14.3 18.4H9.7Z" fill="#FFFFFF" />
      <Show when={props.muted}>
        <line x1="3.6" y1="3.8" x2="20.4" y2="20.2" stroke="#000000" stroke-width="3.8" stroke-linecap="round" />
        <line x1="3.6" y1="3.8" x2="20.4" y2="20.2" stroke="#FFFFFF" stroke-width="2.1" stroke-linecap="round" />
      </Show>
    </svg>
  );
}

/** 1:1 Clipboard Copy 2-layer stacked rounded diamond icon from spec. */
export function ClipboardLayersIcon() {
  return (
    <svg width="36" height="36" viewBox="0 0 40 40" fill="none" aria-hidden="true">
      {/* Bottom grey rounded diamond */}
      <path
        d="M7.6 24.4L17.3 31.4C18.9 32.55 21.1 32.55 22.7 31.4L32.4 24.4C34.1 23.2 34.1 20.8 32.4 19.6L22.7 12.6C21.1 11.45 18.9 11.45 17.3 12.6L7.6 19.6C5.9 20.8 5.9 23.2 7.6 24.4Z"
        fill="#6E6E73"
      />
      {/* Top crisp white rounded diamond */}
      <path
        d="M7.6 17.8L17.3 24.8C18.9 25.95 21.1 25.95 22.7 24.8L32.4 17.8C34.1 16.6 34.1 14.2 32.4 13.0L22.7 6.0C21.1 4.85 18.9 4.85 17.3 6.0L7.6 13.0C5.9 14.2 5.9 16.6 7.6 17.8Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

/** 1:1 White Checkmark inside White Circular Ring for Clipboard Copy toast. */
export function CopyCheckCircleIcon() {
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <circle cx="20" cy="20" r="17.2" stroke="#FFFFFF" stroke-width="2.6" />
      <path
        d="M13.2 20.6L17.8 25.2L27.0 15.2"
        stroke="#FFFFFF"
        stroke-width="2.7"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="isla-copy-check-path"
      />
    </svg>
  );
}

export function BatteryRing(props: { percent: number; size: "mini" | "large" }) {
  const clamped = () => Math.max(0, Math.min(100, Math.round(props.percent)));
  const isLarge = () => props.size === "large";
  const px = () => (isLarge() ? 50 : 24);
  const stroke = () => (isLarge() ? 3.5 : 2.0);
  const center = () => px() / 2;
  const radius = () => (px() - stroke()) / 2;
  const circumference = () => 2 * Math.PI * radius();
  const dashOffset = () => circumference() * (1 - clamped() / 100);

  return (
    <div
      class={`isla-battery-ring ${isLarge() ? "is-large" : "is-mini"}`}
      style={{ width: `${px()}px`, height: `${px()}px` }}
      aria-label={`Battery ${clamped()}%`}
    >
      <svg width={px()} height={px()} viewBox={`0 0 ${px()} ${px()}`}>
        <circle
          cx={center()}
          cy={center()}
          r={radius()}
          fill="none"
          stroke="var(--isla-battery-track)"
          stroke-width={stroke()}
        />
        <circle
          cx={center()}
          cy={center()}
          r={radius()}
          fill="none"
          stroke="var(--isla-battery-green)"
          stroke-width={stroke()}
          stroke-linecap="round"
          stroke-dasharray={`${circumference()}`}
          stroke-dashoffset={`${dashOffset()}`}
          transform={`rotate(-90 ${center()} ${center()})`}
          class="isla-battery-arc"
        />
        <text
          x={center()}
          y={center()}
          dy="0.355em"
          text-anchor="middle"
          class="isla-battery-svg-text"
        >
          {clamped()}
          <Show when={isLarge()}>%</Show>
        </text>
      </svg>
    </div>
  );
}

export function PrevIcon() {
  return (
    <svg width="28" height="20" viewBox="0 0 22 16" fill="currentColor" aria-hidden="true">
      <path d="M10.4 8.75L18.9 14.1C19.65 14.58 20.6 14.04 20.6 13.15V2.85C20.6 1.96 19.65 1.42 18.9 1.9L10.4 7.25C9.75 7.66 9.75 8.34 10.4 8.75Z" />
      <path d="M1.4 8.75L9.9 14.1C10.65 14.58 11.6 14.04 11.6 13.15V2.85C11.6 1.96 10.65 1.42 9.9 1.9L1.4 7.25C0.75 7.66 0.75 8.34 1.4 8.75Z" />
    </svg>
  );
}

export function NextIcon() {
  return (
    <svg width="28" height="20" viewBox="0 0 22 16" fill="currentColor" aria-hidden="true">
      <path d="M11.6 7.25L3.1 1.9C2.35 1.42 1.4 1.96 1.4 2.85V13.15C1.4 14.04 2.35 14.58 3.1 14.1L11.6 8.75C12.25 8.34 12.25 7.66 11.6 7.25Z" />
      <path d="M20.6 7.25L12.1 1.9C11.35 1.42 10.4 1.96 10.4 2.85V13.15C10.4 14.04 11.35 14.58 12.1 14.1L20.6 8.75C21.25 8.34 21.25 7.66 20.6 8.75Z" />
    </svg>
  );
}

export function PlayIcon() {
  return (
    <svg width="28" height="30" viewBox="0 0 22 24" fill="currentColor" aria-hidden="true">
      <path d="M4.2 2.2C3.0 1.5 1.5 2.36 1.5 3.76V20.24C1.5 21.64 3.0 22.5 4.2 21.8L18.8 13.56C20.0 12.88 20.0 11.12 18.8 10.44L4.2 2.2Z" />
    </svg>
  );
}

export function PauseIcon() {
  return (
    <svg width="26" height="28" viewBox="0 0 20 22" fill="currentColor" aria-hidden="true">
      <rect x="2.6" y="2" width="5.2" height="18" rx="2.2" />
      <rect x="12.2" y="2" width="5.2" height="18" rx="2.2" />
    </svg>
  );
}

export function AirPlayIcon() {
  return (
    <svg
      width="23"
      height="23"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M5.2 16.8A8.8 8.8 0 1 1 18.8 16.8" />
      <path d="M8.3 14.5A5.1 5.1 0 1 1 15.7 14.5" />
      <circle cx="12" cy="11.2" r="1.35" fill="currentColor" stroke="none" />
      <path d="M12 15.4L16.3 20.8H7.7L12 15.4Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/* ============================================================================
   1:1 Live Meeting / Call Icons (Zoom, Discord, Meet, Teams, Zalo, Messenger)
   ============================================================================ */

/** Green active phone handset icon for compact left bubble & compact main call pill. */
export function CallPhoneIcon(props: { size?: number; color?: string }) {
  const size = () => props.size ?? 17;
  const color = () => props.color ?? "#30D158";
  return (
    <svg width={size()} height={size()} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M6.62 10.79C8.06 13.62 10.38 15.94 13.21 17.38L15.41 15.18C15.69 14.9 16.08 14.82 16.43 14.93C17.55 15.3 18.75 15.5 20 15.5C20.55 15.5 21 15.95 21 16.5V20C21 20.55 20.55 21 20 21C10.61 21 3 13.39 3 4C3 3.45 3.45 3 4 3H7.5C8.05 3 8.5 3.45 8.5 4C8.5 5.25 8.7 6.45 9.07 7.57C9.18 7.92 9.1 8.31 8.82 8.59L6.62 10.79Z"
        fill={color()}
      />
    </svg>
  );
}

/** 1:1 Speaker-with-3-waves icon for Call Card when using PC speakers (right mockup). */
export function CallSpeakerIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <path
        d="M4.5 10.8H8.4L13.5 6.4C14.15 5.85 15.1 6.32 15.1 7.18V20.82C15.1 21.68 14.15 22.15 13.5 21.6L8.4 17.2H4.5C3.78 17.2 3.2 16.62 3.2 15.9V12.1C3.2 11.38 3.78 10.8 4.5 10.8Z"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <path d="M18.0 10.8C19.3 12.6 19.3 15.4 18.0 17.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
      <path d="M20.8 8.5C23.0 11.6 23.0 16.4 20.8 19.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
      <path d="M23.6 6.2C26.7 10.6 26.7 17.4 23.6 21.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
    </svg>
  );
}

/** 1:1 Microphone toggle icon (solid black on white when active; slash when muted). */
export function CallMicIcon(props: { muted: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="8.8" y="3.2" width="6.4" height="10.8" rx="3.2" fill="currentColor" />
      <path
        d="M5.8 11.4C5.8 14.9 8.55 17.6 12 17.6C15.45 17.6 18.2 14.9 18.2 11.4"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
      />
      <path d="M12 17.6V20.8" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
      <path d="M9.2 20.8H14.8" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
      <Show when={props.muted}>
        <line x1="4" y1="4" x2="20" y2="20" stroke="#2C2C2E" stroke-width="3.6" stroke-linecap="round" />
        <line x1="4" y1="4" x2="20" y2="20" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
      </Show>
    </svg>
  );
}

/** 1:1 Video Camera icon for Call Card. */
export function CallCameraIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="2.5" y="6.2" width="13.2" height="11.6" rx="2.8" fill="currentColor" />
      <path
        d="M16.9 10.2L20.8 7.7C21.45 7.28 22.3 7.75 22.3 8.52V15.48C22.3 16.25 21.45 16.72 20.8 16.3L16.9 13.8V10.2Z"
        fill="currentColor"
      />
    </svg>
  );
}

/** 1:1 Horizontal Phone Hang-Up handset icon inside Red Pill. */
export function CallHangupIcon() {
  return (
    <svg width="28" height="16" viewBox="0 0 32 16" fill="none" aria-hidden="true">
      <path
        d="M3.2 11.9C2.4 11.1 2.3 9.7 3.1 8.8C6.6 5.2 11.1 3.4 16 3.4C20.9 3.4 25.4 5.2 28.9 8.8C29.7 9.7 29.6 11.1 28.8 11.9L26.5 13.8C25.7 14.4 24.5 14.3 23.8 13.5L21.9 11.3C21.4 10.7 21.4 9.8 21.8 9.2C20.0 8.5 18.0 8.2 16 8.2C14.0 8.2 12.0 8.5 10.2 9.2C10.6 9.8 10.6 10.7 10.1 11.3L8.2 13.5C7.5 14.3 6.3 14.4 5.5 13.8L3.2 11.9Z"
        fill="currentColor"
      />
    </svg>
  );
}

/** 1:1 Circular (i) Info button icon on top-right of Call Card. */
export function CallInfoIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9.6" stroke="currentColor" stroke-width="1.5" />
      <circle cx="12" cy="8.1" r="1.15" fill="currentColor" />
      <path d="M12 11.2V16.4" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" />
    </svg>
  );
}

/** Circular platform avatar badge on top-left of Call Card (44x44). */
export function MeetingAvatarBadge(props: { platformId: string; title: string }) {
  const style = () => {
    switch (props.platformId) {
      case "zoom":
        return { bg: "linear-gradient(145deg, #3B9EFF, #1A6DFF)", label: "Z" };
      case "discord":
        return { bg: "linear-gradient(145deg, #6E7BFF, #4E5BD6)", label: "D" };
      case "meet":
        return { bg: "linear-gradient(145deg, #22C55E, #0D9488)", label: "M" };
      case "teams":
        return { bg: "linear-gradient(145deg, #7B7FD1, #4F52B2)", label: "T" };
      case "zalo":
        return { bg: "linear-gradient(145deg, #1E88FF, #005CE6)", label: "Z" };
      case "messenger":
        return { bg: "linear-gradient(145deg, #00B2FF, #9B30FF)", label: "M" };
      case "slack":
        return { bg: "linear-gradient(145deg, #7C2D82, #4A154B)", label: "#" };
      default:
        return {
          bg: "linear-gradient(145deg, #EA580C, #9A3412)",
          label: (props.title.trim()[0] || "C").toUpperCase(),
        };
    }
  };

  return (
    <div class="isla-call-avatar" style={{ background: style().bg }}>
      <Show
        when={props.platformId === "zoom" || props.platformId === "meet"}
        fallback={
          <Show
            when={props.platformId === "discord"}
            fallback={<span class="isla-call-avatar-letter">{style().label}</span>}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="#FFFFFF" aria-hidden="true">
              <path d="M19.27 5.33C17.94 4.71 16.5 4.26 15 4a.09.09 0 0 0-.07.03c-.18.33-.39.76-.53 1.09a16.09 16.09 0 0 0-4.8 0c-.14-.34-.35-.76-.54-1.09-.01-.02-.04-.03-.07-.03-1.5.26-2.93.71-4.27 1.33-.01 0-.02.01-.03.02-2.72 4.07-3.47 8.03-3.1 11.95 0 .02.01.04.03.05 1.8 1.32 3.53 2.12 5.24 2.65.03.01.06 0 .07-.02.4-.55.76-1.13 1.07-1.74.02-.04 0-.08-.04-.09-.57-.22-1.11-.48-1.64-.78-.04-.02-.04-.08-.01-.11.11-.08.22-.17.33-.25.02-.02.05-.02.07-.01 3.44 1.57 7.15 1.57 10.55 0 .02-.01.05-.01.07.01.11.09.22.17.33.26.04.03.04.09-.01.11-.52.31-1.07.56-1.64.78-.04.01-.05.06-.04.09.32.61.68 1.19 1.07 1.74.03.02.06.03.09.02 1.72-.53 3.45-1.33 5.25-2.65.02-.01.03-.03.03-.05.44-4.53-.73-8.46-3.1-11.95-.01-.01-.02-.02-.04-.02zM8.52 14.91c-1.03 0-1.89-.95-1.89-2.12s.84-2.12 1.89-2.12c1.06 0 1.9.96 1.89 2.12 0 1.17-.84 2.12-1.89 2.12zm6.97 0c-1.03 0-1.89-.95-1.89-2.12s.84-2.12 1.89-2.12c1.06 0 1.9.96 1.89 2.12 0 1.17-.83 2.12-1.89 2.12z" />
            </svg>
          </Show>
        }
      >
        <svg width="21" height="21" viewBox="0 0 24 24" fill="#FFFFFF" aria-hidden="true">
          <rect x="2.5" y="6.5" width="13" height="11" rx="2.6" />
          <path d="M16.8 10.3L20.7 7.8C21.3 7.4 22.1 7.85 22.1 8.6V15.4C22.1 16.15 21.3 16.6 20.7 16.2L16.8 13.7V10.3Z" />
        </svg>
      </Show>
    </div>
  );
}

/* ============================================================================
   1:1 Timer, Airplane Mode & Wi-Fi / Network Icons
   ============================================================================ */

/** 1:1 Apple Orange Timer icon (open top-left arc + angled hand pointing to 11 o'clock). */
export function TimerDialIcon(props: { size?: number }) {
  const size = () => props.size ?? 20;
  return (
    <svg width={size()} height={size()} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 3.2A8.8 8.8 0 1 1 5.75 5.8"
        stroke="#FF9F0A"
        stroke-width="2.1"
        stroke-linecap="round"
      />
      <path
        d="M12 12L7.7 7.7"
        stroke="#FF9F0A"
        stroke-width="2.2"
        stroke-linecap="round"
      />
      <circle cx="12" cy="12" r="1.4" fill="#FF9F0A" />
    </svg>
  );
}

/** 1:1 Enlarged bold Orange Pause bars inside 56px Timer Running button. */
export function TimerPauseIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <rect x="6.2" y="4.8" width="5.6" height="18.4" rx="2.2" fill="#FF9F0A" />
      <rect x="16.2" y="4.8" width="5.6" height="18.4" rx="2.2" fill="#FF9F0A" />
    </svg>
  );
}

/** 1:1 Enlarged bold Orange Play triangle inside 56px Timer Running button. */
export function TimerPlayIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <path
        d="M8.6 5.4C7.4 4.72 6.0 5.56 6.0 6.92V21.08C6.0 22.44 7.4 23.28 8.6 22.6L21.5 15.52C22.7 14.86 22.7 13.14 21.5 12.48L8.6 5.4Z"
        fill="#FF9F0A"
      />
    </svg>
  );
}

/** 1:1 Enlarged bold White Close (×) icon inside 56px Timer Running cancel button. */
export function TimerCancelIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <path
        d="M7.2 7.2L20.8 20.8M20.8 7.2L7.2 20.8"
        stroke="#FFFFFF"
        stroke-width="2.9"
        stroke-linecap="round"
      />
    </svg>
  );
}

/** 1:1 White Lightning Bolt icon for Battery Charging HUD. */
export function ChargingBoltIcon() {
  return (
    <svg width="20" height="28" viewBox="0 0 20 28" fill="none" aria-hidden="true">
      <path
        d="M12.2 1.2L2.4 15.4H9.4L7.8 26.8L17.6 12.6H10.6L12.2 1.2Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

/**
 * 1:1 Stylized Pill Battery Badge from user spec:
 * Outer rounded capsule halo (#6E6E73 when Charging, #2C2C2E when Low Battery)
 * with recessed dark battery body, terminal nub, and mint-emerald liquid fill bar.
 */
export function BatteryCapsuleBadge(props: { percent: number; charging: boolean }) {
  const clamped = () => Math.max(4, Math.min(100, Math.round(props.percent)));
  const fillWidth = () => Math.max(5.5, (clamped() / 100) * 38);

  return (
    <div class={`isla-batt-pill-halo ${props.charging ? "is-charging" : "is-low"}`}>
      <svg width="56" height="28" viewBox="0 0 56 28" fill="none" aria-hidden="true">
        {/* Battery main body */}
        <rect x="2" y="2" width="46" height="24" rx="7" fill="#1C1C1E" />
        {/* Inner liquid charge bar */}
        <rect
          x="6"
          y="6"
          width={fillWidth()}
          height="16"
          rx="4"
          fill="#00EE90"
          class="isla-batt-liquid-fill"
        />
        {/* Battery right terminal nub */}
        <rect x="50" y="9" width="4.2" height="10" rx="2.1" fill="#1C1C1E" />
      </svg>
    </div>
  );
}

/**
 * Apple SwiftUI `.contentTransition(.numericText())` Blur Morph digit renderer.
 * Each individual digit blurs, scales, and glides cleanly into the next digit while
 * unchanged digits and colons stay completely steady!
 */
function BlurMorphSlot(props: { char: string }) {
  const [shown, setShown] = createSignal(props.char);
  const [prev, setPrev] = createSignal<string | null>(null);
  const [morphKey, setMorphKey] = createSignal(0);
  const [dir, setDir] = createSignal<"up" | "down">("up");
  let clearTimer: number | undefined;

  createEffect(() => {
    const next = props.char;
    const cur = shown();
    if (next !== cur) {
      const nNum = Number(next);
      const cNum = Number(cur);
      if (!Number.isNaN(nNum) && !Number.isNaN(cNum)) {
        setDir(nNum > cNum ? "up" : "down");
      }
      setPrev(cur);
      setShown(next);
      setMorphKey((k) => k + 1);
      window.clearTimeout(clearTimer);
      clearTimer = window.setTimeout(() => setPrev(null), 240);
    }
  });

  onCleanup(() => window.clearTimeout(clearTimer));

  const parity = () => (morphKey() % 2 === 0 ? "a" : "b");

  return (
    <span class={`isla-morph-slot ${props.char === ":" ? "is-colon" : ""}`}>
      <Show when={prev() !== null}>
        <span class={`isla-morph-out is-${dir()}-${parity()}`} aria-hidden="true">
          {prev()}
        </span>
      </Show>
      <span
        class={`isla-morph-in ${morphKey() > 0 ? `is-anim-${dir()}-${parity()}` : ""}`}
      >
        {shown()}
      </span>
    </span>
  );
}

export function BlurMorphDigits(props: { value: string; class?: string }) {
  const chars = () => props.value.split("");
  return (
    <span class={`isla-morph-digits ${props.class ?? ""}`}>
      <Index each={chars()}>{(ch) => <BlurMorphSlot char={ch()} />}</Index>
    </span>
  );
}

/* ============================================================================
   1:1 Arrow Keys Navigation Icons (Curved Left, Straight Up, Straight Down, Curved Right)
   ============================================================================ */
export function ArrowHudLeftIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <path
        d="M11.5 7.5L5.2 13.5L11.5 19.5"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M5.8 13.5H17.2C20.2 13.5 22.4 15.7 22.4 18.7V21.2"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function ArrowHudUpIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <path
        d="M7.5 12.2L14 5.7L20.5 12.2"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M14 6.4V22.3"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function ArrowHudDownIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <path
        d="M7.5 15.8L14 22.3L20.5 15.8"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M14 21.6V5.7"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function ArrowHudRightIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <path
        d="M16.5 7.5L22.8 13.5L16.5 19.5"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M22.2 13.5H10.8C7.8 13.5 5.6 15.7 5.6 18.7V21.2"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
      />
    </svg>
  );
}

/**
 * Crisp macOS/Windows Window Snap Zone icons shown in place of default arrows
 * whenever the user presses `Win + Arrow` to tile/snap/maximize/minimize a window.
 */
export function WindowSnapZoneIcon(props: { zone: string }) {
  const tileRect = () => {
    switch (props.zone) {
      case "left_half":
        return { x: 4.5, y: 6.5, w: 9, h: 15 };
      case "right_half":
        return { x: 14.5, y: 6.5, w: 9, h: 15 };
      case "top_left":
        return { x: 4.5, y: 6.5, w: 9, h: 7 };
      case "bottom_left":
        return { x: 4.5, y: 14.5, w: 9, h: 7 };
      case "top_right":
        return { x: 14.5, y: 6.5, w: 9, h: 7 };
      case "bottom_right":
        return { x: 14.5, y: 14.5, w: 9, h: 7 };
      case "top_half":
        return { x: 4.5, y: 6.5, w: 19, h: 7 };
      case "bottom_half":
        return { x: 4.5, y: 14.5, w: 19, h: 7 };
      case "maximized":
        return { x: 4.5, y: 6.5, w: 19, h: 15 };
      case "minimized":
        return { x: 7.5, y: 18.5, w: 13, h: 3 };
      case "restored":
      default:
        return { x: 7.5, y: 9, w: 13, h: 10 };
    }
  };

  return (
    <svg width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      {/* Screen / desktop frame */}
      <rect
        x="2.2"
        y="4.2"
        width="23.6"
        height="19.6"
        rx="4"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-opacity="0.78"
      />
      {/* Active window tile inside frame */}
      <rect
        x={tileRect().x}
        y={tileRect().y}
        width={tileRect().w}
        height={tileRect().h}
        rx="1.8"
        fill="currentColor"
      />
    </svg>
  );
}

/** 1:1 Orange Airplane icon for Airplane Mode HUD. */
export function AirplaneIcon() {
  return (
    <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path
        d="M27.6 16C27.6 17.15 26.6 17.9 25.4 17.9H18.8L13.6 26.8C13.3 27.3 12.8 27.6 12.2 27.6H10.5C9.9 27.6 9.5 27.0 9.7 26.4L12.7 17.9H7.8L5.7 20.9C5.5 21.2 5.1 21.4 4.7 21.4H3.6C3.1 21.4 2.8 20.9 2.9 20.4L4.2 16L2.9 11.6C2.8 11.1 3.1 10.6 3.6 10.6H4.7C5.1 10.6 5.5 10.8 5.7 11.1L7.8 14.1H12.7L9.7 5.6C9.5 5.0 9.9 4.4 10.5 4.4H12.2C12.8 4.4 13.3 4.7 13.6 5.2L18.8 14.1H25.4C26.6 14.1 27.6 14.85 27.6 16Z"
        fill="#FF9F0A"
      />
    </svg>
  );
}

/** 1:1 Green Signal / Wi-Fi Broadcast Antenna icon matching spec. */
export function NetworkSignalIcon(props: { connected: boolean }) {
  const color = () => (props.connected ? "#30D158" : "#30D158");
  return (
    <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      {/* Center antenna mast */}
      <circle cx="16" cy="14" r="2.2" fill={color()} />
      <path d="M16 16V26.2" stroke={color()} stroke-width="2.4" stroke-linecap="round" />
      {/* Inner waves */}
      <path
        d="M11.6 10.2C9.5 12.3 9.5 15.7 11.6 17.8"
        stroke={color()}
        stroke-width="2.2"
        stroke-linecap="round"
      />
      <path
        d="M20.4 10.2C22.5 12.3 22.5 15.7 20.4 17.8"
        stroke={color()}
        stroke-width="2.2"
        stroke-linecap="round"
      />
      {/* Outer waves */}
      <path
        d="M8.1 6.9C4.2 10.8 4.2 17.2 8.1 21.1"
        stroke={color()}
        stroke-width="2.2"
        stroke-linecap="round"
      />
      <path
        d="M23.9 6.9C27.8 10.8 27.8 17.2 23.9 21.1"
        stroke={color()}
        stroke-width="2.2"
        stroke-linecap="round"
      />
    </svg>
  );
}

/** 1:1 Glowing Mint-Emerald Concentric Orb icon for Full Screen Mode & Gaming Mode HUDs. */
export function ModeOrbIcon() {
  return (
    <svg
      class="isla-mode-orb"
      width="44"
      height="44"
      viewBox="0 0 44 44"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="isla-mode-orb-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#36E8AC" stop-opacity="0.34" />
          <stop offset="68%" stop-color="#14805F" stop-opacity="0.26" />
          <stop offset="100%" stop-color="#0B4736" stop-opacity="0.18" />
        </radialGradient>
        <radialGradient id="isla-mode-orb-aura" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#C9FFF0" stop-opacity="0.92" />
          <stop offset="48%" stop-color="#4DF2BC" stop-opacity="0.45" />
          <stop offset="100%" stop-color="#2CE0A4" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="isla-mode-orb-core" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#F2FFFC" />
          <stop offset="65%" stop-color="#C8FFF1" />
          <stop offset="100%" stop-color="#7AF7CE" />
        </radialGradient>
        <filter id="isla-mode-orb-glow" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="1.6" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <circle cx="22" cy="22" r="21" fill="url(#isla-mode-orb-halo)" />
      <circle
        cx="22"
        cy="22"
        r="15.5"
        stroke="#52F0BC"
        stroke-width="1.6"
        filter="url(#isla-mode-orb-glow)"
      />
      <circle cx="22" cy="22" r="9.5" fill="url(#isla-mode-orb-aura)" />
      <circle
        cx="22"
        cy="22"
        r="4.8"
        fill="url(#isla-mode-orb-core)"
        filter="url(#isla-mode-orb-glow)"
      />
    </svg>
  );
}
