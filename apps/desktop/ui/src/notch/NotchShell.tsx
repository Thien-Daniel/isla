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

const DEFAULT_ARTWORK = "/isla-icon.png";

/** Idle placeholder shown when user clicks the `Normal` Notch while nothing is playing yet. */
const IDLE_PLAYDECK_MEDIA: MediaSessionSnapshot = {
  app_id: "isla.idle",
  title: "Not Playing",
  artist: "Play music or video to control here",
  album: null,
  is_playing: false,
  position_secs: 0,
  duration_secs: 0,
  artwork_data_url: DEFAULT_ARTWORK,
};

/** Preview data used ONLY in standalone browser dev (`npm run dev` outside Tauri). */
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
  const [hovered, setHovered] = createSignal(false);
  const [useGoo, setUseGoo] = createSignal(false);
  const [localPosition, setLocalPosition] = createSignal(0);

  let clusterRef: HTMLDivElement | undefined;
  let btToastTimer: number | undefined;
  let gooOffTimer: number | undefined;
  let boundsRafId = 0;
  let lastBtConnected = false;

  // Compute canonical 1:1 visual state from live OS signals + user expansion
  const visualState = createMemo<NotchVisualState>(() => {
    const m = media();
    const bt = bluetooth();
    const expanded = expandedTarget();

    if (expanded === "playdeck") return "playdeck";
    if (expanded === "connected" && bt?.connected) return "connected";

    if (m && bt?.connected) return "during_playback";
    if (m) return "playing";
    if (bt?.connected) return "connect";
    return "normal";
  });

  // Enable liquid SVG gooey filter ONLY during dual-bubble Jelly Split & its 520ms morph transitions
  createEffect(() => {
    const state = visualState();
    window.clearTimeout(gooOffTimer);
    if (state === "during_playback") {
      setUseGoo(true);
    } else if (useGoo()) {
      gooOffTimer = window.setTimeout(() => setUseGoo(false), 540);
    }
  });

  // Continuously sync exact Notch bounding rect to Rust's Win32 `GetCursorPos` hit-tester
  function syncBoundsForDuration(durationMs = 560) {
    if (!IS_TAURI) return;
    window.cancelAnimationFrame(boundsRafId);
    const start = performance.now();

    const step = (now: number) => {
      if (clusterRef) {
        const r = clusterRef.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          void invoke("update_notch_bounds", {
            bounds: { x: r.left, y: r.top, width: r.width, height: r.height },
          }).catch(() => {});
        }
      }
      if (now - start < durationMs) {
        boundsRafId = window.requestAnimationFrame(step);
      }
    };

    boundsRafId = window.requestAnimationFrame(step);
  }

  createEffect(() => {
    // Trigger bounds sync whenever visual state or hover swell changes
    visualState();
    hovered();
    syncBoundsForDuration(580);
  });

  createEffect(() => {
    const m = media();
    setLocalPosition(m ? m.position_secs : 0);
  });

  onMount(() => {
    syncBoundsForDuration(300);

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

      // Auto-pop "Connected" AirPods-style banner for 3.5s ONLY when earbuds newly connect
      if (nowConnected && !lastBtConnected) {
        setExpandedTarget("connected");
        window.clearTimeout(btToastTimer);
        btToastTimer = window.setTimeout(() => {
          setExpandedTarget((cur) => (cur === "connected" ? "none" : cur));
        }, 3500);
      } else if (!nowConnected && expandedTarget() === "connected") {
        setExpandedTarget("none");
      }
      lastBtConnected = nowConnected;
    };

    invoke<LiveOsSnapshot>("get_live_state").then(applySnapshot).catch(() => {});

    const cleanups: Array<() => void> = [];
    listen<LiveOsSnapshot>("isla://live-state", (ev) => applySnapshot(ev.payload))
      .then((fn) => cleanups.push(fn))
      .catch(() => {});

    listen<boolean>("isla://cursor-inside", (ev) => setHovered(ev.payload))
      .then((fn) => cleanups.push(fn))
      .catch(() => {});

    // Automatically collapse Playdeck / Connected when user clicks anywhere outside on Windows!
    listen("isla://outside-click", () => {
      if (expandedTarget() !== "none") {
        setExpandedTarget("none");
      }
    })
      .then((fn) => cleanups.push(fn))
      .catch(() => {});

    onCleanup(() => {
      window.clearTimeout(btToastTimer);
      window.clearTimeout(gooOffTimer);
      window.cancelAnimationFrame(boundsRafId);
      cleanups.forEach((fn) => fn());
    });
  });

  async function sendMedia(cmd: MediaCommandPayload) {
    if (!media()) return;
    if (IS_TAURI) {
      await invoke("media_command", { cmd }).catch(() => {});
      return;
    }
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
    if (state === "normal" || state === "playing" || state === "during_playback") {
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

  const activeDeckMedia = createMemo(() => media() ?? IDLE_PLAYDECK_MEDIA);
  const hasRealMedia = createMemo(() => Boolean(media()));

  const progressPercent = createMemo(() => {
    const m = media();
    if (!m || m.duration_secs <= 0) return 0;
    return Math.max(0, Math.min(100, (localPosition() / m.duration_secs) * 100));
  });

  return (
    <main
      class="isla-stage"
      data-component="isla-notch-shell"
      onClick={(e) => {
        if (e.target === e.currentTarget && expandedTarget() !== "none") {
          setExpandedTarget("none");
        }
      }}
    >
      {/* Generous filter region prevents any edge clipping during liquid jelly split/merge */}
      <svg class="isla-goo-defs" aria-hidden="true">
        <defs>
          <filter
            id="isla-jelly-goo"
            x="-35%"
            y="-50%"
            width="170%"
            height="200%"
            color-interpolation-filters="sRGB"
          >
            <feGaussianBlur in="SourceGraphic" stdDeviation="6" result="blur" />
            <feColorMatrix
              in="blur"
              type="matrix"
              values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 21 -9"
              result="goo"
            />
            <feComposite in="SourceGraphic" in2="goo" operator="atop" />
          </filter>
        </defs>
      </svg>

      <div
        ref={clusterRef}
        class={`isla-notch-cluster ${hovered() ? "is-hovered" : ""} ${useGoo() ? "use-goo" : ""}`}
        data-state={visualState()}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        {/* Layer 1: Top-Anchored Black Capsule & Jelly Silhouette */}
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

            {/* Expanded Media Card: Playdeck (Live Media or Idle "Not Playing") */}
            <Show when={visualState() === "playdeck"}>
              <div class="isla-playdeck" onClick={(e) => e.stopPropagation()}>
                <div class="isla-playdeck-top">
                  <img
                    class="isla-playdeck-art"
                    src={activeDeckMedia().artwork_data_url || DEFAULT_ARTWORK}
                    alt={activeDeckMedia().title}
                  />
                  <div class="isla-playdeck-meta">
                    <div class="isla-playdeck-title">{activeDeckMedia().title}</div>
                    <div class="isla-playdeck-artist">
                      {activeDeckMedia().artist || "Unknown Artist"}
                    </div>
                  </div>
                  <div
                    class="isla-playdeck-icon-ring"
                    title="Collapse"
                    onClick={() => setExpandedTarget("none")}
                  >
                    <AudioWaveform playing={activeDeckMedia().is_playing} />
                  </div>
                </div>

                <div class="isla-playdeck-progress">
                  <span class="isla-time">
                    {hasRealMedia() ? formatElapsed(localPosition()) : "0:00"}
                  </span>
                  <div class="isla-scrub-hit" onClick={handleSeek} title="Seek">
                    <div class="isla-scrub-track">
                      <div
                        class="isla-scrub-fill"
                        style={{ width: `${progressPercent()}%` }}
                      />
                    </div>
                  </div>
                  <span class="isla-time is-end">
                    {hasRealMedia()
                      ? formatRemaining(localPosition(), activeDeckMedia().duration_secs)
                      : "-0:00"}
                  </span>
                </div>

                <div class="isla-playdeck-controls">
                  <button
                    class="isla-ctrl-btn"
                    aria-label="Previous"
                    disabled={!hasRealMedia()}
                    onClick={() => void sendMedia({ action: "previous" })}
                  >
                    <PrevIcon />
                  </button>
                  <button
                    class="isla-ctrl-btn"
                    aria-label={activeDeckMedia().is_playing ? "Pause" : "Play"}
                    disabled={!hasRealMedia()}
                    onClick={() => void sendMedia({ action: "toggle_play_pause" })}
                  >
                    <Show when={activeDeckMedia().is_playing} fallback={<PlayIcon />}>
                      <PauseIcon />
                    </Show>
                  </button>
                  <button
                    class="isla-ctrl-btn"
                    aria-label="Next"
                    disabled={!hasRealMedia()}
                    onClick={() => void sendMedia({ action: "next" })}
                  >
                    <NextIcon />
                  </button>
                  <button
                    class="isla-ctrl-btn isla-airplay-btn"
                    aria-label="Audio Output"
                    title={bluetooth()?.device_name ?? "Close"}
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
