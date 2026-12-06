import { Show } from "solid-js";

/**
 * AirPods / Earbuds crisp white silhouette icon matching the iSla spec.
 */
export function EarbudsIcon(props: { size?: number }) {
  const size = () => props.size ?? 22;
  return (
    <svg
      width={size()}
      height={size()}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {/* Left earbud */}
      <path
        d="M11.6 7.5C8.5 7.5 6.2 9.9 6.2 13.1C6.2 15.6 7.6 17.5 9.6 18.2V27.6C9.6 28.6 10.4 29.4 11.4 29.4C12.4 29.4 13.2 28.6 13.2 27.6V18.1C15.1 17.4 16.5 15.5 16.5 13.1C16.5 9.9 14.5 7.5 11.6 7.5Z"
        fill="#FFFFFF"
      />
      <ellipse cx="13.8" cy="12.6" rx="1.2" ry="1.8" fill="#1C1C1E" />
      <rect x="10.7" y="21.5" width="1.2" height="4.2" rx="0.6" fill="#D1D1D6" />

      {/* Right earbud */}
      <path
        d="M24.4 7.5C27.5 7.5 29.8 9.9 29.8 13.1C29.8 15.6 28.4 17.5 26.4 18.2V27.6C26.4 28.6 25.6 29.4 24.6 29.4C23.6 29.4 22.8 28.6 22.8 27.6V18.1C20.9 17.4 19.5 15.5 19.5 13.1C19.5 9.9 21.5 7.5 24.4 7.5Z"
        fill="#FFFFFF"
      />
      <ellipse cx="22.2" cy="12.6" rx="1.2" ry="1.8" fill="#1C1C1E" />
      <rect x="24.1" y="21.5" width="1.2" height="4.2" rx="0.6" fill="#D1D1D6" />
    </svg>
  );
}

/**
 * 6-bar animated colorful pink/violet audio waveform matching Playing & Playdeck Icon.
 */
export function AudioWaveform(props: { playing: boolean; compact?: boolean }) {
  return (
    <div
      class={`isla-waveform ${props.playing ? "is-playing" : "is-paused"} ${
        props.compact ? "is-compact" : ""
      }`}
      aria-hidden="true"
    >
      <span class="wave-bar b1" />
      <span class="wave-bar b2" />
      <span class="wave-bar b3" />
      <span class="wave-bar b4" />
      <span class="wave-bar b5" />
      <span class="wave-bar b6" />
    </div>
  );
}

/**
 * Apple-green circular battery gauge matching Connect (mini) & Connected (large).
 */
export function BatteryRing(props: { percent: number; size: "mini" | "large" }) {
  const clamped = () => Math.max(0, Math.min(100, Math.round(props.percent)));
  const isLarge = () => props.size === "large";
  const px = () => (isLarge() ? 48 : 22);
  const stroke = () => (isLarge() ? 4 : 2.3);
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
          cx={px() / 2}
          cy={px() / 2}
          r={radius()}
          fill="none"
          stroke="var(--isla-battery-track)"
          stroke-width={stroke()}
        />
        <circle
          cx={px() / 2}
          cy={px() / 2}
          r={radius()}
          fill="none"
          stroke="var(--isla-battery-green)"
          stroke-width={stroke()}
          stroke-linecap="round"
          stroke-dasharray={`${circumference()}`}
          stroke-dashoffset={`${dashOffset()}`}
          transform={`rotate(-90 ${px() / 2} ${px() / 2})`}
          class="isla-battery-arc"
        />
      </svg>
      <span class="isla-battery-label">
        {clamped()}
        <Show when={isLarge()}>%</Show>
      </span>
    </div>
  );
}

export function PrevIcon() {
  return (
    <svg width="24" height="20" viewBox="0 0 24 20" fill="currentColor" aria-hidden="true">
      <path d="M11.6 10.8L20.4 16.2C21.1 16.6 22 16.1 22 15.3V4.7C22 3.9 21.1 3.4 20.4 3.8L11.6 9.2C11 9.6 11 10.4 11.6 10.8Z" />
      <path d="M2.4 10.8L11.2 16.2C11.9 16.6 12.8 16.1 12.8 15.3V4.7C12.8 3.9 11.9 3.4 11.2 3.8L2.4 9.2C1.8 9.6 1.8 10.4 2.4 10.8Z" />
    </svg>
  );
}

export function NextIcon() {
  return (
    <svg width="24" height="20" viewBox="0 0 24 20" fill="currentColor" aria-hidden="true">
      <path d="M12.4 9.2L3.6 3.8C2.9 3.4 2 3.9 2 4.7V15.3C2 16.1 2.9 16.6 3.6 16.2L12.4 10.8C13 10.4 13 9.6 12.4 9.2Z" />
      <path d="M21.6 9.2L12.8 3.8C12.1 3.4 11.2 3.9 11.2 4.7V15.3C11.2 16.1 12.1 16.6 12.8 16.2L21.6 10.8C22.2 10.4 22.2 9.6 21.6 9.2Z" />
    </svg>
  );
}

export function PlayIcon() {
  return (
    <svg width="22" height="24" viewBox="0 0 22 24" fill="currentColor" aria-hidden="true">
      <path d="M4.2 2.4C3 1.7 1.5 2.6 1.5 4V20C1.5 21.4 3 22.3 4.2 21.6L18.4 13.6C19.6 12.9 19.6 11.1 18.4 10.4L4.2 2.4Z" />
    </svg>
  );
}

export function PauseIcon() {
  return (
    <svg width="20" height="22" viewBox="0 0 20 22" fill="currentColor" aria-hidden="true">
      <rect x="2.5" y="2" width="5.2" height="18" rx="2.2" />
      <rect x="12.3" y="2" width="5.2" height="18" rx="2.2" />
    </svg>
  );
}

export function AirPlayIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.9"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M5 17A9 9 0 1 1 19 17" />
      <path d="M8.2 14.8A5.2 5.2 0 1 1 15.8 14.8" />
      <circle cx="12" cy="11.5" r="1.4" fill="currentColor" stroke="none" />
      <path d="M12 15.6L16.4 21H7.6L12 15.6Z" fill="currentColor" stroke="none" />
    </svg>
  );
}
