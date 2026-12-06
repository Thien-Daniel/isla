import { Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  AirPlayIcon,
  AudioWaveform,
  BatteryRing,
  EarbudsIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
} from "./icons";
import {
  BluetoothAudioSnapshot,
  LiveOsSnapshot,
  MediaCommandPayload,
  MediaSessionSnapshot,
  NotchVisualState,
  formatElapsed,
  formatRemaining,
} from "./types";
import "./notch.css";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Fallback artwork matching the user's spec when a media source has no thumbnail. */
const DEFAULT_ARTWORK = "/isla-icon.png";

/** Preview data used only when opened outside Tauri (e.g. `vite dev` in browser). */
const DEV_DEMO_MEDIA: MediaSessionSnapshot = {
  app_id: "demo.isla",
  title: "iSla",
  artist: "Sebastian",
  album: null,
  is_playing: true,
  position_secs: 50,
  duration_secs: 241,
  artwork_data_url: DEFAULT_ARTWORK,
};

const DEV_DEMO_BLUETOOTH: BluetoothAudioSnapshot = {
  device_name: "Redmi Bud 6 Play",
  connected: true,
  battery_percent: 75,
};

export function NotchShell() {
  const [media, setMedia] = createSignal<MediaSessionSnapshot | null>(
    IS_TAURI ? null : DEV_DEMO_MEDIA
  );
  const [bluetooth, setBluetooth] = createSignal<BluetoothAudioSnapshot | null>(
    IS_TAURI ? null : DEV_DEMO_BLUETOOTH
  );
  const [expandedTarget, setExpandedTarget] = createSignal<"none" | "playdeck" | "connected">("none");
  const [localPosition, setLocalPosition] = createSignal(50);

  let btToastTimer: number | undefined;
  let lastBtConnected = false;

  // Compute canonical 1:1 visual state from live OS signals + user expansion
  const visualState = createMemo<NotchVisualState>(() => {
    const m = media();
    const bt = bluetooth();
    const expanded = expandedTarget();

    if (expanded === "playdeck" && m) return "playdeck";
    if (expanded === "connected" && bt?.connected) return "connected";

    if (m && bt?.connected) return "during_playback";
    if (m) return "playing";
    if (bt?.connected) return "connect";
    return "normal";
  });

  // Keep local position smoothly ticking at 1Hz while playing
  createEffect(() => {
    const m = media();
    if (m) {
      setLocalPosition(m.position_secs);
    }
  });

  onMount(() => {
    const tick = window.setInterval(() => {
      const m = media();
      if (m && m.is_playing && m.duration_secs > 0) {
        setLocalPosition((prev) => Math.min(m.duration_secs, prev + 1));
      }
    }, 1000);
    onCleanup(() => window.clearInterval(tick));

    if (!IS_TAURI) return;

    const applySnapshot = (snap: LiveOsSnapshot) => {
      setMedia(snap.media);
      const nowConnected = Boolean(snap.bluetooth?.connected);
      setBluetooth(snap.bluetooth);

      // Auto-pop "Connected" AirPods-style banner for 3.5s on newly connected earbuds
      if (nowConnected && !lastBtConnected) {
        setExpandedTarget("connected");
        window.clearTimeout(btToastTimer);
        btToastTimer = window.setTimeout(() => {
          setExpandedTarget((cur) => (cur === "connected" ? "none" : cur));
        }, 3500);
      }
      lastBtConnected = nowConnected;
    };

    invoke<LiveOsSnapshot>("get_live_state").then(applySnapshot).catch(() => {});

    let unlistenFn: (() => void) | undefined;
    listen<LiveOsSnapshot>("isla://live-state", (ev) => applySnapshot(ev.payload))
      .then((fn) => {
        unlistenFn = fn;
      })
      .catch(() => {});

    onCleanup(() => {
      window.clearTimeout(btToastTimer);
      unlistenFn?.();
    });
  });

  async function sendMedia(cmd: MediaCommandPayload) {
    if (IS_TAURI) {
      await invoke("media_command", { cmd }).catch(() => {});
      return;
    }
    // Interactive browser preview fallback
    setMedia((cur) => {
      if (!cur) return cur;
      if (cmd.action === "toggle_play_pause") {
        return { ...cur, is_playing: !cur.is_playing };
      }
      if (cmd.action === "seek") {
        setLocalPosition(cmd.position_secs);
        return { ...cur, position_secs: cmd.position_secs };
      }
      if (cmd.action === "next" || cmd.action === "previous") {
        setLocalPosition(0);
        return { ...cur, position_secs: 0 };
      }
      return cur;
    });
  }

  function handlePillClick() {
    const state = visualState();
    if (state === "playing" || state === "during_playback") {
      setExpandedTarget("playdeck");
    } else if (state === "connect") {
      setExpandedTarget("connected");
    } else if (state === "connected") {
      setExpandedTarget("none");
    }
  }

  function handleBubbleClick(e: MouseEvent) {
    e.stopPropagation();
    if (bluetooth()?.connected) {
      setExpandedTarget("connected");
    }
  }

  function handleStageClick(e: MouseEvent) {
    if (e.target === e.currentTarget && expandedTarget() !== "none") {
      setExpandedTarget("none");
    }
  }

  function handleSeek(e: MouseEvent) {
    e.stopPropagation();
    const m = media();
    if (!m || m.duration_secs <= 0) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetSecs = ratio * m.duration_secs;
    setLocalPosition(targetSecs);
    void sendMedia({ action: "seek", position_secs: targetSecs });
  }

  function setPassThrough(ignore: boolean) {
    if (IS_TAURI) {
      void invoke("set_click_through", { ignore }).catch(() => {});
    }
  }

  const progressPercent = createMemo(() => {
    const m = media();
    if (!m || m.duration_secs <= 0) return 0;
    return Math.max(0, Math.min(100, (localPosition() / m.duration_secs) * 100));
  });

  return (
    <main
      class="isla-stage"
      data-component="isla-notch-shell"
      onClick={handleStageClick}
    >
      {/* Liquid Jelly Metaball SVG Filter (applied ONLY to black backdrop layer) */}
      <svg class="isla-goo-defs" aria-hidden="true">
        <defs>
          <filter id="isla-jelly-goo">
            <feGaussianBlur in="SourceGraphic" stdDeviation="6.5" result="blur" />
            <feColorMatrix
              in="blur"
              mode="matrix"
              values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9"
              result="goo"
            />
            <feComposite in="SourceGraphic" in2="goo" operator="atop" />
          </filter>
        </defs>
      </svg>

      <div
        class="isla-notch-cluster"
        data-state={visualState()}
        onMouseEnter={() => setPassThrough(false)}
        onMouseLeave={() => {
          if (expandedTarget() === "none") setPassThrough(true);
        }}
      >
        {/* Layer 1: Liquid Jelly Silhouette */}
        <div class="isla-jelly-backdrop" aria-hidden="true">
          <div class="isla-pill-shape" />
          <div class="isla-bubble-shape" />
        </div>

        {/* Layer 2: Crisp Unfiltered Foreground Content */}
        <div class="isla-foreground">
          <div
            class="isla-pill-content"
            role="button"
            tabIndex={0}
            aria-label="iSla Dynamic Notch"
            onClick={handlePillClick}
          >
            {/* Compact Media: Playing */}
            <Show when={visualState() === "playing" && media()}>
              {(m) => (
                <div class="isla-compact-row">
                  <img
                    class="isla-compact-art"
                    src={m().artwork_data_url || DEFAULT_ARTWORK}
                    alt=""
                  />
                  <AudioWaveform playing={m().is_playing} compact />
                </div>
              )}
            </Show>

            {/* Compact Dual Mode Left Pill: During Playback */}
            <Show when={visualState() === "during_playback" && media()}>
              {(m) => (
                <div class="isla-compact-row">
                  <img
                    class="isla-compact-art"
                    src={m().artwork_data_url || DEFAULT_ARTWORK}
                    alt=""
                  />
                  <span />
                </div>
              )}
            </Show>

            {/* Compact Bluetooth: Connect */}
            <Show when={visualState() === "connect" && bluetooth()}>
              {(bt) => (
                <div class="isla-compact-row">
                  <EarbudsIcon size={20} />
                  <BatteryRing percent={bt().battery_percent ?? 100} size="mini" />
                </div>
              )}
            </Show>

            {/* Expanded Media Card: Playdeck */}
            <Show when={visualState() === "playdeck" && media()}>
              {(m) => (
                <div class="isla-playdeck" onClick={(e) => e.stopPropagation()}>
                  <div class="isla-playdeck-top">
                    <img
                      class="isla-playdeck-art"
                      src={m().artwork_data_url || DEFAULT_ARTWORK}
                      alt={m().title}
                    />
                    <div class="isla-playdeck-meta">
                      <div class="isla-playdeck-title">{m().title}</div>
                      <div class="isla-playdeck-artist">{m().artist || "Unknown Artist"}</div>
                    </div>
                    <div class="isla-playdeck-icon-ring" title="Audio Playing">
                      <AudioWaveform playing={m().is_playing} />
                    </div>
                  </div>

                  <div class="isla-playdeck-progress">
                    <span class="isla-time">{formatElapsed(localPosition())}</span>
                    <div class="isla-scrub-hit" onClick={handleSeek} title="Seek">
                      <div class="isla-scrub-track">
                        <div
                          class="isla-scrub-fill"
                          style={{ width: `${progressPercent()}%` }}
                        />
                      </div>
                    </div>
                    <span class="isla-time is-end">
                      {formatRemaining(localPosition(), m().duration_secs)}
                    </span>
                  </div>

                  <div class="isla-playdeck-controls">
                    <button
                      class="isla-ctrl-btn"
                      aria-label="Previous"
                      onClick={() => void sendMedia({ action: "previous" })}
                    >
                      <PrevIcon />
                    </button>
                    <button
                      class="isla-ctrl-btn"
                      aria-label={m().is_playing ? "Pause" : "Play"}
                      onClick={() => void sendMedia({ action: "toggle_play_pause" })}
                    >
                      <Show when={m().is_playing} fallback={<PlayIcon />}>
                        <PauseIcon />
                      </Show>
                    </button>
                    <button
                      class="isla-ctrl-btn"
                      aria-label="Next"
                      onClick={() => void sendMedia({ action: "next" })}
                    >
                      <NextIcon />
                    </button>
                    <button
                      class="isla-ctrl-btn isla-airplay-btn"
                      aria-label="Audio Output"
                      title={bluetooth()?.device_name ?? "Audio Output"}
                      onClick={() => {
                        if (bluetooth()?.connected) {
                          setExpandedTarget("connected");
                        } else {
                          setExpandedTarget("none");
                        }
                      }}
                    >
                      <AirPlayIcon />
                    </button>
                  </div>
                </div>
              )}
            </Show>

            {/* Expanded Bluetooth Banner: Connected */}
            <Show when={visualState() === "connected" && bluetooth()}>
              {(bt) => (
                <div class="isla-connected">
                  <div class="isla-connected-left">
                    <EarbudsIcon size={34} />
                    <div class="isla-connected-meta">
                      <span class="isla-connected-sub">Connected</span>
                      <span class="isla-connected-name">{bt().device_name}</span>
                    </div>
                  </div>
                  <BatteryRing percent={bt().battery_percent ?? 100} size="large" />
                </div>
              )}
            </Show>
          </div>

          {/* Detached Jelly Split Bubble (During Playback -> Earbuds) */}
          <button
            class="isla-bubble-content"
            aria-label={bluetooth()?.device_name ?? "Bluetooth Earbuds"}
            onClick={handleBubbleClick}
          >
            <EarbudsIcon size={20} />
          </button>
        </div>
      </div>
    </main>
  );
}
