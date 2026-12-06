import { Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  AirPlayIcon,
  AudioWaveform,
  BatteryRing,
  CameraSensorIcon,
  EarbudsIcon,
  LocationSensorIcon,
  MicSensorIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  PrivacyDots,
} from "./icons";
import {
  BluetoothAudioSnapshot,
  LiveOsSnapshot,
  MediaCommandPayload,
  MediaSessionSnapshot,
  NotchVisualState,
  PrivacyDotsSnapshot,
  formatElapsed,
  formatRemaining,
} from "./types";
import "./notch.css";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const DEFAULT_ARTWORK = "/isla-icon.png";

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
  device_name: "Redmi Buds 6 Play",
  connected: true,
  battery_percent: 90,
};

type ExpandedOverlay = "none" | "playdeck" | "connected" | "connected_right" | "privacy_alert";

export function NotchShell() {
  const [media, setMedia] = createSignal<MediaSessionSnapshot | null>(
    IS_TAURI ? null : DEV_DEMO_MEDIA
  );
  const [bluetooth, setBluetooth] = createSignal<BluetoothAudioSnapshot | null>(
    IS_TAURI ? null : DEV_DEMO_BLUETOOTH
  );
  const [privacy, setPrivacy] = createSignal<PrivacyDotsSnapshot>({
    camera: false,
    microphone: false,
    location: false,
  });

  const [expandedTarget, setExpandedTarget] = createSignal<ExpandedOverlay>("none");
  const [collapsingStage1, setCollapsingStage1] = createSignal(false);
  const [stretchingWings, setStretchingWings] = createSignal(false);
  const [hovered, setHovered] = createSignal(false);
  const [useGoo, setUseGoo] = createSignal(false);
  const [localPosition, setLocalPosition] = createSignal(0);

  let clusterRef: HTMLDivElement | undefined;
  let btToastTimer: number | undefined;
  let privacyToastTimer: number | undefined;
  let collapseTimer1: number | undefined;
  let collapseTimer2: number | undefined;
  let gooOffTimer: number | undefined;
  let boundsRafId = 0;

  let lastBtDeviceKey = "";
  let prevPrivacy: PrivacyDotsSnapshot = { camera: false, microphone: false, location: false };

  const hasAnyPrivacy = createMemo(() => {
    const p = privacy();
    return p.camera || p.microphone || p.location;
  });

  const privacyLabel = createMemo(() => {
    const p = privacy();
    if (p.camera && p.microphone) return "Camera & Microphone";
    if (p.camera) return "Camera";
    if (p.microphone) return "Microphone";
    if (p.location) return "Location";
    return "Privacy";
  });

  const underlyingCompactState = createMemo<NotchVisualState>(() => {
    const m = media();
    const bt = bluetooth();
    if (m && bt?.connected) return "during_playback";
    if (m) return "playing";
    if (bt?.connected) return "connect";
    if (hasAnyPrivacy()) return "privacy";
    return "normal";
  });

  const visualState = createMemo<NotchVisualState>(() => {
    if (collapsingStage1()) return "normal";
    const expanded = expandedTarget();
    if (expanded === "playdeck") return "playdeck";
    if (expanded === "connected" && bluetooth()?.connected) return "connected";
    if (expanded === "connected_right" && bluetooth()?.connected) return "connected_right";
    if (expanded === "privacy_alert" && hasAnyPrivacy()) return "privacy_alert";
    return underlyingCompactState();
  });

  /**
   * Collapses expanded cards cleanly:
   * - `connected_right` shrinks directly back into the RIGHT earbuds bubble (`during_playback`)!
   * - Center-origin cards (`playdeck`, `connected`, `privacy_alert`) shrink into `Normal` first
   *   (205ms), then stretch both wings outward horizontally (350ms) to reveal compact badges!
   */
  function collapseExpanded() {
    const current = expandedTarget();
    if (current === "none") return;

    window.clearTimeout(collapseTimer1);
    window.clearTimeout(collapseTimer2);

    // Right-origin Bluetooth banner collapses straight back into the right-hand earbuds bubble!
    if (current === "connected_right" && media() && bluetooth()?.connected) {
      setExpandedTarget("none");
      return;
    }

    const targetAfter = underlyingCompactState();
    setExpandedTarget("none");

    if (targetAfter !== "normal") {
      setCollapsingStage1(true);
      setStretchingWings(false);
      collapseTimer1 = window.setTimeout(() => {
        setCollapsingStage1(false);
        setStretchingWings(true);
        collapseTimer2 = window.setTimeout(() => {
          setStretchingWings(false);
        }, 360);
      }, 205);
    }
  }

  function openExpanded(target: ExpandedOverlay) {
    window.clearTimeout(collapseTimer1);
    window.clearTimeout(collapseTimer2);
    setCollapsingStage1(false);
    setStretchingWings(false);
    setExpandedTarget(target);
  }

  /** Opens Bluetooth `Connected`: from RIGHT bubble if a song is active, or from CENTER if idle. */
  function openBluetoothBanner() {
    openExpanded(media() ? "connected_right" : "connected");
  }

  // Enable liquid SVG gooey filter during dual-bubble Jelly Split & right-bubble morphs
  createEffect(() => {
    const state = visualState();
    window.clearTimeout(gooOffTimer);
    if (state === "during_playback" || state === "connected_right") {
      setUseGoo(true);
    } else if (useGoo()) {
      gooOffTimer = window.setTimeout(() => setUseGoo(false), 520);
    }
  });

  function syncBoundsForDuration(durationMs = 640) {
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
    visualState();
    hovered();
    syncBoundsForDuration(650);
  });

  createEffect(() => {
    const m = media();
    setLocalPosition(m ? m.position_secs : 0);
  });

  onMount(() => {
    syncBoundsForDuration(350);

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

      // 1. Check for newly activated Privacy sensor (Mic / Camera / Location) -> pop `privacy_alert`!
      const nextPriv = snap.privacy ?? { camera: false, microphone: false, location: false };
      const newlyActivatedSensor =
        (nextPriv.camera && !prevPrivacy.camera) ||
        (nextPriv.microphone && !prevPrivacy.microphone) ||
        (nextPriv.location && !prevPrivacy.location);
      prevPrivacy = nextPriv;
      setPrivacy(nextPriv);

      if (newlyActivatedSensor && expandedTarget() !== "playdeck") {
        openExpanded("privacy_alert");
        window.clearTimeout(privacyToastTimer);
        privacyToastTimer = window.setTimeout(() => {
          if (expandedTarget() === "privacy_alert") {
            collapseExpanded();
          }
        }, 2600);
      } else if (
        !nextPriv.camera &&
        !nextPriv.microphone &&
        !nextPriv.location &&
        expandedTarget() === "privacy_alert"
      ) {
        setExpandedTarget("none");
      }

      // 2. Check for newly connected Bluetooth earbuds -> pop `connected` (center) or `connected_right` (right)!
      const bt = snap.bluetooth;
      const nowKey = bt?.connected ? bt.device_name : "";
      setBluetooth(bt);

      if (nowKey && nowKey !== lastBtDeviceKey) {
        const mode: ExpandedOverlay = snap.media ? "connected_right" : "connected";
        openExpanded(mode);
        window.clearTimeout(btToastTimer);
        btToastTimer = window.setTimeout(() => {
          const cur = expandedTarget();
          if (cur === "connected" || cur === "connected_right") {
            collapseExpanded();
          }
        }, 3600);
      } else if (
        !nowKey &&
        (expandedTarget() === "connected" || expandedTarget() === "connected_right")
      ) {
        setExpandedTarget("none");
      }
      lastBtDeviceKey = nowKey;
    };

    invoke<LiveOsSnapshot>("get_live_state").then(applySnapshot).catch(() => {});

    const cleanups: Array<() => void> = [];
    listen<LiveOsSnapshot>("isla://live-state", (ev) => applySnapshot(ev.payload))
      .then((fn) => cleanups.push(fn))
      .catch(() => {});

    listen<boolean>("isla://cursor-inside", (ev) => setHovered(ev.payload))
      .then((fn) => cleanups.push(fn))
      .catch(() => {});

    listen("isla://outside-click", () => {
      collapseExpanded();
    })
      .then((fn) => cleanups.push(fn))
      .catch(() => {});

    onCleanup(() => {
      window.clearTimeout(btToastTimer);
      window.clearTimeout(privacyToastTimer);
      window.clearTimeout(collapseTimer1);
      window.clearTimeout(collapseTimer2);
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
      openExpanded("playdeck");
    } else if (state === "privacy") {
      openExpanded("privacy_alert");
    } else if (state === "privacy_alert") {
      collapseExpanded();
    } else if (state === "connect") {
      openExpanded("connected");
    } else if (state === "connected") {
      collapseExpanded();
    }
  }

  function handleBubbleClick(e: MouseEvent) {
    e.stopPropagation();
    const state = visualState();
    if (state === "connected_right") {
      collapseExpanded();
    } else if (bluetooth()?.connected) {
      openBluetoothBanner();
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
        if (e.target === e.currentTarget) {
          collapseExpanded();
        }
      }}
    >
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
        class={[
          "isla-notch-cluster",
          hovered() ? "is-hovered" : "",
          useGoo() ? "use-goo" : "",
          collapsingStage1() ? "is-collapsing-stage1" : "",
          stretchingWings() ? "is-stretching-wings" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        data-state={visualState()}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        {/* Layer 1: Obsidian Capsule & Right Bubble Silhouette */}
        <div class="isla-jelly-backdrop" aria-hidden="true">
          <div class="isla-pill-shape" />
          <div class="isla-bubble-shape" />
        </div>

        {/* Layer 2: Crisp Foreground Content */}
        <div class="isla-foreground">
          <div
            class="isla-pill-content"
            role="button"
            tabIndex={0}
            aria-label="iSla Dynamic Notch"
            onClick={handlePillClick}
          >
            {/* Compact Privacy-Only Pill */}
            <Show when={visualState() === "privacy"}>
              <div class="isla-privacy-only-row">
                <PrivacyDots privacy={privacy()} />
              </div>
            </Show>

            {/* Expanded Privacy Alert Popup: Left = Sensor Icon + Label, Right = Colored Dot */}
            <Show when={visualState() === "privacy_alert"}>
              <div class="isla-privacy-alert">
                <div class="isla-privacy-alert-left">
                  <div class="isla-privacy-alert-icons">
                    <Show when={privacy().camera}>
                      <CameraSensorIcon />
                    </Show>
                    <Show when={privacy().microphone}>
                      <MicSensorIcon />
                    </Show>
                    <Show
                      when={
                        privacy().location && !privacy().camera && !privacy().microphone
                      }
                    >
                      <LocationSensorIcon />
                    </Show>
                  </div>
                  <div class="isla-privacy-alert-meta">
                    <span class="isla-privacy-alert-title">{privacyLabel()}</span>
                    <span class="isla-privacy-alert-sub">In Use</span>
                  </div>
                </div>
                <PrivacyDots privacy={privacy()} large />
              </div>
            </Show>

            {/* Compact Media: Playing */}
            <Show when={visualState() === "playing" && media()}>
              {(m) => (
                <div class="isla-compact-row">
                  <img
                    class="isla-compact-art"
                    src={m().artwork_data_url || DEFAULT_ARTWORK}
                    alt=""
                  />
                  <div class="isla-compact-right">
                    <PrivacyDots privacy={privacy()} />
                    <AudioWaveform playing={m().is_playing} compact />
                  </div>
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
                  <div class="isla-compact-right">
                    <PrivacyDots privacy={privacy()} />
                  </div>
                </div>
              )}
            </Show>

            {/* Compact Bluetooth: Connect */}
            <Show when={visualState() === "connect" && bluetooth()}>
              {(bt) => (
                <div class="isla-compact-row">
                  <EarbudsIcon size={20} />
                  <div class="isla-compact-right">
                    <PrivacyDots privacy={privacy()} />
                    <BatteryRing percent={bt().battery_percent ?? 100} size="mini" />
                  </div>
                </div>
              )}
            </Show>

            {/* Expanded Media Card: Playdeck */}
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
                  <div class="isla-compact-right">
                    <PrivacyDots privacy={privacy()} />
                    <div
                      class="isla-playdeck-icon-ring"
                      title="Collapse"
                      onClick={() => collapseExpanded()}
                    >
                      <AudioWaveform playing={activeDeckMedia().is_playing} />
                    </div>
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
                    class="isla-ctrl-btn is-secondary"
                    aria-label="Previous"
                    disabled={!hasRealMedia()}
                    onClick={() => void sendMedia({ action: "previous" })}
                  >
                    <PrevIcon />
                  </button>
                  <button
                    class="isla-ctrl-btn is-hero"
                    aria-label={activeDeckMedia().is_playing ? "Pause" : "Play"}
                    disabled={!hasRealMedia()}
                    onClick={() => void sendMedia({ action: "toggle_play_pause" })}
                  >
                    <Show when={activeDeckMedia().is_playing} fallback={<PlayIcon />}>
                      <PauseIcon />
                    </Show>
                  </button>
                  <button
                    class="isla-ctrl-btn is-secondary"
                    aria-label="Next"
                    disabled={!hasRealMedia()}
                    onClick={() => void sendMedia({ action: "next" })}
                  >
                    <NextIcon />
                  </button>
                  <button
                    class={`isla-ctrl-btn isla-airplay-btn ${
                      bluetooth()?.connected ? "is-bt-active" : ""
                    }`}
                    aria-label="Audio Output"
                    title={bluetooth()?.device_name ?? "Collapse"}
                    onClick={() => {
                      if (bluetooth()?.connected) {
                        openBluetoothBanner();
                      } else {
                        collapseExpanded();
                      }
                    }}
                  >
                    <AirPlayIcon />
                  </button>
                </div>
              </div>
            </Show>

            {/* Center-Origin Bluetooth Connected (when NO song is playing) */}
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

          {/* Right Bubble: Compact Earbuds in `during_playback`, OR expands directly into `connected_right`! */}
          <div
            role="button"
            tabIndex={0}
            class="isla-bubble-content"
            aria-label={bluetooth()?.device_name ?? "Bluetooth Earbuds"}
            onClick={handleBubbleClick}
          >
            <Show
              when={visualState() === "connected_right" && bluetooth()}
              fallback={<EarbudsIcon size={20} />}
            >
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
        </div>
      </div>
    </main>
  );
}
