import { Show, createUniqueId } from "solid-js";
import { PrivacyDotsSnapshot } from "./types";

/** 1:1 Compact flat-white AirPods Pro vector icon matching spec (symmetric pair with silicone tips & vents). */
export function EarbudsIcon(props: { size?: number }) {
  const size = () => props.size ?? 21;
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
      <rect width="24" height="48" fill="#FFFFFF" mask={`url(#${maskId})`} />
      {/* Exact symmetric Right earbud */}
      <g transform="translate(48 0) scale(-1 1)">
        <rect width="24" height="48" fill="#FFFFFF" mask={`url(#${maskId})`} />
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

export function AudioWaveform(props: { playing: boolean; compact?: boolean }) {
  return (
    <div
      class={`isla-waveform ${props.playing ? "is-playing" : "is-paused"} ${
        props.compact ? "is-compact" : ""
      }`}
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
    <svg width="22" height="16" viewBox="0 0 22 16" fill="currentColor" aria-hidden="true">
      <path d="M10.4 8.75L18.9 14.1C19.65 14.58 20.6 14.04 20.6 13.15V2.85C20.6 1.96 19.65 1.42 18.9 1.9L10.4 7.25C9.75 7.66 9.75 8.34 10.4 8.75Z" />
      <path d="M1.4 8.75L9.9 14.1C10.65 14.58 11.6 14.04 11.6 13.15V2.85C11.6 1.96 10.65 1.42 9.9 1.9L1.4 7.25C0.75 7.66 0.75 8.34 1.4 8.75Z" />
    </svg>
  );
}

export function NextIcon() {
  return (
    <svg width="22" height="16" viewBox="0 0 22 16" fill="currentColor" aria-hidden="true">
      <path d="M11.6 7.25L3.1 1.9C2.35 1.42 1.4 1.96 1.4 2.85V13.15C1.4 14.04 2.35 14.58 3.1 14.1L11.6 8.75C12.25 8.34 12.25 7.66 11.6 7.25Z" />
      <path d="M20.6 7.25L12.1 1.9C11.35 1.42 10.4 1.96 10.4 2.85V13.15C10.4 14.04 11.35 14.58 12.1 14.1L20.6 8.75C21.25 8.34 21.25 7.66 20.6 8.75Z" />
    </svg>
  );
}

export function PlayIcon() {
  return (
    <svg width="22" height="24" viewBox="0 0 22 24" fill="currentColor" aria-hidden="true">
      <path d="M4.2 2.2C3.0 1.5 1.5 2.36 1.5 3.76V20.24C1.5 21.64 3.0 22.5 4.2 21.8L18.8 13.56C20.0 12.88 20.0 11.12 18.8 10.44L4.2 2.2Z" />
    </svg>
  );
}

export function PauseIcon() {
  return (
    <svg width="20" height="22" viewBox="0 0 20 22" fill="currentColor" aria-hidden="true">
      <rect x="2.6" y="2" width="5.2" height="18" rx="2.2" />
      <rect x="12.2" y="2" width="5.2" height="18" rx="2.2" />
    </svg>
  );
}

export function AirPlayIcon() {
  return (
    <svg
      width="19"
      height="19"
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
