import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount, untrack } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  AirPlayIcon,
  AirplaneIcon,
  ArrowHudDownIcon,
  ArrowHudLeftIcon,
  ArrowHudRightIcon,
  ArrowHudUpIcon,
  AudioWaveform,
  BatteryCapsuleBadge,
  BatteryRing,
  BlurMorphDigits,
  BrightnessSunIcon,
  CallCameraIcon,
  CallHangupIcon,
  CallInfoIcon,
  CallMicIcon,
  CallPhoneIcon,
  CallSpeakerIcon,
  CameraSensorIcon,
  ChargingBoltIcon,
  ClipboardLayersIcon,
  CopyCheckCircleIcon,
  Earbuds3DIcon,
  EarbudsIcon,
  LocationSensorIcon,
  MeetingAvatarBadge,
  MicSensorIcon,
  ModeOrbIcon,
  NetworkSignalIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  PrivacyDots,
  SilentBellIcon,
  TimerCancelIcon,
  TimerDialIcon,
  TimerPauseIcon,
  TimerPlayIcon,
  VolumeSpeakerIcon,
  WindowSnapZoneIcon,
} from "./icons";
import {
  CalculatorAppIcon,
  LiveCalendarAppIcon,
  LiveClockAppIcon,
  LiveWeatherAppIcon,
  NotesAppIcon,
  RemindersAppIcon,
  SettingsAppIcon,
} from "./AppIcons";
import { AppleWelcomeIslaEffect } from "./AppleWelcomeIslaEffect";
import { tr } from "../i18n";
import { usePopupPrefs } from "../popupPrefs";
import {
  ArrowDirection,
  BatteryStatusSnapshot,
  BluetoothAudioSnapshot,
  LiveOsSnapshot,
  MediaCommandPayload,
  MediaSessionSnapshot,
  MeetingActionPayload,
  MeetingSnapshot,
  MiniAppId,
  NetworkStatusSnapshot,
  NotchVisualState,
  PrivacyDotsSnapshot,
  SystemHudEventPayload,
  WindowSnapZone,
  formatElapsed,
  formatRemaining,
} from "./types";
import "./notch.css";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const DEFAULT_ARTWORK = "/isla-icon.png";

const IDLE_PLAYDECK_MEDIA: MediaSessionSnapshot = {
  app_id: "isla.idle",
  title: "Not Playing",
  artist: "Right-click Notch for Apps · Play media",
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

const MINI_APP_DOCK: Array<{ id: MiniAppId; vi: string; en: string }> = [
  { id: "calculator", vi: "Máy tính", en: "Calc" },
  { id: "weather", vi: "Thời tiết", en: "Weather" },
  { id: "notes", vi: "Ghi chú", en: "Notes" },
  { id: "reminders", vi: "Lời nhắc", en: "Reminders" },
  { id: "calendar", vi: "Lịch", en: "Calendar" },
  { id: "settings", vi: "Cài đặt", en: "Settings" },
];

function renderDockIcon(id: MiniAppId) {
  switch (id) {
    case "calculator":
      return <CalculatorAppIcon size={38} />;
    case "weather":
      return <LiveWeatherAppIcon size={38} />;
    case "notes":
      return <NotesAppIcon size={38} />;
    case "reminders":
      return <RemindersAppIcon size={38} />;
    case "calendar":
      return <LiveCalendarAppIcon size={38} />;
    case "settings":
      return <SettingsAppIcon size={38} />;
  }
}

const DIAL_TICKS = Array.from({ length: 60 }, (_, i) => i + 1);

interface IpcLiveActivity {
  id: string;
  source_id: string;
  title: string;
  subtitle?: string | null;
  compact_leading?: string | null;
  compact_trailing?: string | null;
}

interface IpcNotchSnapshot {
  primary?: IpcLiveActivity | null;
  stack?: IpcLiveActivity[];
}

function parseTimerClockSecs(text?: string | null): number | null {
  if (!text) return null;
  const parts = text.trim().split(":").map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return Math.round(parts[0] * 60 + parts[1]);
  if (parts.length === 3) return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  return null;
}
const DIAL_STEP_COMPACT_PX = 7.6;
const DIAL_STEP_EXPANDED_PX = 13;
const TIMER_FINISH_HOLD_MS = 3500;

let timerAudioCtx: AudioContext | null = null;
let activeChimeNodes: Array<{ osc: OscillatorNode; gain: GainNode }> = [];

function getTimerAudioContext(): AudioContext | null {
  try {
    if (!timerAudioCtx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      timerAudioCtx = new AudioCtx();
    }
    return timerAudioCtx;
  } catch {
    return null;
  }
}

function unlockTimerAudio() {
  try {
    const ctx = getTimerAudioContext();
    if (ctx && ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
  } catch {
    // ignore audio autoplay restrictions
  }
}

function stopWebChimeNodes() {
  for (const node of activeChimeNodes) {
    try {
      node.osc.stop();
    } catch {}
    try {
      node.osc.disconnect();
      node.gain.disconnect();
    } catch {}
  }
  activeChimeNodes = [];
}

function playTimerChimeWeb() {
  try {
    const ctx = getTimerAudioContext();
    if (!ctx) return;
    const schedule = () => {
      stopWebChimeNodes();
      const offsets = [0, 0.14, 0.28, 0.84, 0.98, 1.12];
      const freqs = [880, 1174.66, 1318.51, 880, 1174.66, 1318.51];
      offsets.forEach((offset, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freqs[idx];
        const start = ctx.currentTime + offset;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.28, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.44);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.46);
        activeChimeNodes.push({ osc, gain });
      });
    };
    if (ctx.state === "suspended") {
      void ctx.resume().then(schedule).catch(() => {});
    } else {
      schedule();
    }
  } catch {
    // ignore audio autoplay restrictions
  }
}

function playTimerChime() {
  if (IS_TAURI) {
    void invoke("play_timer_chime_sound").catch(() => {
      playTimerChimeWeb();
    });
  } else {
    playTimerChimeWeb();
  }
}

function stopTimerChime() {
  if (IS_TAURI) {
    void invoke("stop_timer_chime_sound").catch(() => {});
  }
  stopWebChimeNodes();
}

type ExpandedOverlay =
  | "none"
  | "playdeck"
  | "call_card"
  | "call_left"
  | "timer_setup"
  | "timer_running"
  | "timer_running_right"
  | "connected"
  | "connected_right"
  | "privacy_alert"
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
  const [meeting, setMeeting] = createSignal<MeetingSnapshot | null>(null);
  const [callElapsedSecs, setCallElapsedSecs] = createSignal(0);
  const [network, setNetwork] = createSignal<NetworkStatusSnapshot>({
    airplane_mode: false,
    connected: true,
    has_internet: true,
    network_name: null,
  });
  const [battery, setBattery] = createSignal<BatteryStatusSnapshot>({
    has_battery: false,
    percent: 100,
    is_charging: false,
  });

  // 1:1 Apple Timer Dial & Countdown state
  const [dialMinutes, setDialMinutes] = createSignal(15);
  const [dialDragging, setDialDragging] = createSignal(false);
  const [dialExpanded, setDialExpanded] = createSignal(false);
  const [dialStepPx, setDialStepPx] = createSignal(DIAL_STEP_COMPACT_PX);
  const [dialZooming, setDialZooming] = createSignal(false);
  const [dialBlurPx, setDialBlurPx] = createSignal(0);
  const [timerActive, setTimerActive] = createSignal(false);
  const [timerRunning, setTimerRunning] = createSignal(false);
  const [timerRemainingSecs, setTimerRemainingSecs] = createSignal(15 * 60);
  let externalTimerId: string | null = null;
  let externalTimerFromWacos = false;
  let timerFinishDismissTimer: number | undefined;
  let timerFinishing = false;
  let timerEndsAtMs: number | null = null;

  const [volumePct, setVolumePct] = createSignal(80);
  const [brightnessPct, setBrightnessPct] = createSignal(80);
  const [isMuted, setIsMuted] = createSignal(false);
  const [capsLockOn, setCapsLockOn] = createSignal(false);
  const [langCode, setLangCode] = createSignal("EN");
  const [langName, setLangName] = createSignal("English");
  const [activeArrow, setActiveArrow] = createSignal<ArrowDirection>("right");
  const [arrowWinSnap, setArrowWinSnap] = createSignal<boolean>(false);
  const [arrowSnapZone, setArrowSnapZone] = createSignal<WindowSnapZone>("left_half");
  const [welcomeReason, setWelcomeReason] = createSignal<"startup" | "unlock" | "lock">("startup");
  const [copyPreview, setCopyPreview] = createSignal("");
  const [copyIsItalic, setCopyIsItalic] = createSignal(false);
  const [isScrubbing, setIsScrubbing] = createSignal(false);

  const popupPrefs = usePopupPrefs();
  const [expandedTarget, setExpandedTarget] = createSignal<ExpandedOverlay>("none");
  // Priority boot gate: keep all compact features (mic dot, media, BT, call) & HUD popups
  // hidden until the ~5.5s handwritten "Welcome to iSla" calligraphy finishes completely.
  const [welcomeBootLocked, setWelcomeBootLocked] = createSignal<boolean>(
    IS_TAURI && popupPrefs().welcome
  );
  const [overlayHiding, setOverlayHiding] = createSignal(false);
  const [overlayEntering, setOverlayEntering] = createSignal(false);
  // "Co lại rồi dãn ra" (Squish-then-Bloom) flags
  const [squishing, setSquishing] = createSignal(false);
  const [blooming, setBlooming] = createSignal(false);

  const [absorbingSide, setAbsorbingSide] = createSignal(false);
  const [collapsingStage1, setCollapsingStage1] = createSignal(false);
  const [collapsingRebound, setCollapsingRebound] = createSignal(false);
  const [stretchingWings, setStretchingWings] = createSignal(false);
  const [hudCross, setHudCross] = createSignal(false);
  const [renderedState, setRenderedState] = createSignal<NotchVisualState>("normal");
  const [contentExiting, setContentExiting] = createSignal(false);
  const [lastRightBubbleKind, setLastRightBubbleKind] = createSignal<"timer" | "bluetooth">("bluetooth");
  const [hovered, setHovered] = createSignal(false);
  const [useGoo, setUseGoo] = createSignal(false);
  const [localPosition, setLocalPosition] = createSignal(0);
  // 3D 360° Card-Flip animation state when switching music tracks
  const [artFlipClass, setArtFlipClass] = createSignal("");

  let clusterRef: HTMLDivElement | undefined;
  let btToastTimer: number | undefined;
  let callToastTimer: number | undefined;
  let privacyToastTimer: number | undefined;
  let hudDismissTimer: number | undefined;
  let overlayHideTimer: number | undefined;
  let overlayResetTimer: number | undefined;
  let overlayEnterTimer: number | undefined;
  let overlayEnterRaf1 = 0;
  let overlayEnterRaf2 = 0;
  let overlayFullyHidden = false;
  let dialBlurTimer: number | undefined;
  let dialCollapseTimer: number | undefined;
  let dialZoomRafId = 0;
  let squishTimer: number | undefined;
  let bloomTimer: number | undefined;
  let absorbTimer: number | undefined;
  let collapseTimer1: number | undefined;
  let collapseTimer2: number | undefined;
  let reboundTimer: number | undefined;
  let contentSwapTimer: number | undefined;
  let gooOffTimer: number | undefined;
  let artFlipTimer: number | undefined;
  let artFlipSeq = 0;
  let lastManualFlipAt = 0;
  let prevTrackKey = "";
  let boundsRafId = 0;

  let dialDragLastX = 0;
  let dialDragLastTime = 0;

  let lastBtDeviceKey = "";
  let lastMeetingKey = "";
  let prevPrivacy: PrivacyDotsSnapshot = { camera: false, microphone: false, location: false };
  let prevNetwork: NetworkStatusSnapshot | null = null;
  let prevBattery: BatteryStatusSnapshot | null = null;
  let lowBatteryAlertThreshold = 100;

  const effectiveMedia = createMemo(() => (popupPrefs().media ? media() : null));
  const effectiveMeeting = createMemo(() => (popupPrefs().meeting ? meeting() : null));
  const effectivePrivacy = createMemo<PrivacyDotsSnapshot>(() =>
    popupPrefs().privacy ? privacy() : { camera: false, microphone: false, location: false }
  );

  const rightBubbleKind = createMemo<"timer" | "bluetooth" | null>(() => {
    const hasPrimary = Boolean(effectiveMedia() || effectiveMeeting());
    if (!hasPrimary) return null;
    if (timerActive()) return "timer";
    return null;
  });

  const hasAnyPrivacy = createMemo(() => {
    const p = effectivePrivacy();
    return p.camera || p.microphone || p.location;
  });

  const privacyLabel = createMemo(() => {
    const p = effectivePrivacy();
    if (p.camera && p.microphone) return "Camera & Microphone";
    if (p.camera) return "Camera";
    if (p.microphone) return "Microphone";
    if (p.location) return "Location";
    return "Privacy";
  });

  const underlyingCompactState = createMemo<NotchVisualState>(() => {
    if (welcomeBootLocked()) return "normal";
    const m = effectiveMedia();
    const mt = effectiveMeeting();
    const hasRight = Boolean(rightBubbleKind());
    if (m && mt && hasRight) return "during_playback_with_call";
    if (m && mt) return "playing_with_call";
    if (m && hasRight) return "during_playback";
    if (m) return "playing";
    if (mt && hasRight) return "call_with_bt";
    if (mt) return "call";
    if (timerActive()) return "timer_compact";
    if (hasAnyPrivacy()) return "privacy";
    return "normal";
  });

  const visualState = createMemo<NotchVisualState>(() => {
    if (squishing()) return "squish";
    if (collapsingStage1()) return "normal";
    const expanded = expandedTarget();
    const prefs = popupPrefs();
    if (expanded === "playdeck") return "playdeck";
    if (expanded === "call_card" && effectiveMeeting()) return "call_card";
    if (expanded === "call_left" && effectiveMeeting()) return "call_left";
    if (expanded === "timer_setup") return "timer_setup";
    if (expanded === "timer_running" && timerActive()) return "timer_running";
    if (expanded === "timer_running_right" && timerActive()) return "timer_running_right";
    if (expanded === "connected" && prefs.bluetooth && bluetooth()?.connected) return "connected";
    if (expanded === "connected_right" && prefs.bluetooth && bluetooth()?.connected) {
      return "connected_right";
    }
    if (expanded === "privacy_alert" && hasAnyPrivacy()) return "privacy_alert";
    if (expanded === "hud_volume") return "hud_volume";
    if (expanded === "hud_brightness") return "hud_brightness";
    if (expanded === "hud_silent") return "hud_silent";
    if (expanded === "hud_copy") return "hud_copy";
    if (expanded === "hud_capslock") return "hud_capslock";
    if (expanded === "hud_language") return "hud_language";
    if (expanded === "hud_arrows") return "hud_arrows";
    if (expanded === "hud_airplane") return "hud_airplane";
    if (expanded === "hud_wifi") return "hud_wifi";
    if (expanded === "hud_charging") return "hud_charging";
    if (expanded === "hud_low_battery") return "hud_low_battery";
    if (expanded === "hud_welcome") return "hud_welcome";
    if (expanded === "hud_fullscreen") return "hud_fullscreen";
    if (expanded === "hud_gaming") return "hud_gaming";
    if (expanded === "launcher") return "launcher";
    return underlyingCompactState();
  });

  function isSameSizeStandardHud(target: ExpandedOverlay): boolean {
    return (
      target === "hud_volume" ||
      target === "hud_brightness" ||
      target === "hud_silent" ||
      target === "hud_capslock" ||
      target === "hud_language" ||
      target === "hud_arrows"
    );
  }

  function isSameSizeStandardHudState(s: NotchVisualState): boolean {
    return (
      s === "hud_volume" ||
      s === "hud_brightness" ||
      s === "hud_silent" ||
      s === "hud_capslock" ||
      s === "hud_language" ||
      s === "hud_arrows"
    );
  }

  function canRenderContentState(s: NotchVisualState): boolean {
    if (
      (s === "call" || s === "call_with_bt" || s === "call_card" || s === "call_left") &&
      !effectiveMeeting()
    ) {
      return false;
    }
    if (
      (s === "playing" ||
        s === "playing_with_call" ||
        s === "during_playback" ||
        s === "during_playback_with_call") &&
      !effectiveMedia()
    ) {
      return false;
    }
    if (
      (s === "connect" || s === "connected" || s === "connected_right") &&
      (!popupPrefs().bluetooth || !bluetooth())
    ) {
      return false;
    }
    if (
      (s === "timer_compact" || s === "timer_running" || s === "timer_running_right") &&
      !timerActive()
    ) {
      return false;
    }
    if ((s === "privacy" || s === "privacy_alert") && !hasAnyPrivacy()) {
      return false;
    }
    return true;
  }

  function hasAdjacentSideBubble(state: NotchVisualState): boolean {
    return (
      state === "during_playback" ||
      state === "call_with_bt" ||
      state === "playing_with_call" ||
      state === "during_playback_with_call"
    );
  }

  function compactTaskCount(state: NotchVisualState): number {
    switch (state) {
      case "during_playback_with_call":
        return 3;
      case "playing_with_call":
      case "during_playback":
      case "call_with_bt":
        return 2;
      case "playing":
      case "call":
      case "timer_compact":
      case "connect":
      case "privacy":
        return 1;
      default:
        return 0;
    }
  }

  function clearMotionTimers() {
    window.clearTimeout(squishTimer);
    window.clearTimeout(bloomTimer);
    window.clearTimeout(absorbTimer);
    window.clearTimeout(collapseTimer1);
    window.clearTimeout(collapseTimer2);
    window.clearTimeout(reboundTimer);
    setSquishing(false);
    setBlooming(false);
    setAbsorbingSide(false);
    setCollapsingStage1(false);
    setCollapsingRebound(false);
    setStretchingWings(false);
    setHudCross(false);
  }

  /**
   * 3-Beat Apple Dynamic Island transition when an outer/adjacent live task turns off
   * while ≥1 other task remains active (e.g., Call ends while Music is playing):
   * - Beat 1 (140ms): Outer circular bubble sucks into the main island pill (Jelly Goo active).
   * - Beat 2 (190ms): Entire island retracts smoothly into the base `normal` pill (pass-through).
   * - Beat 3 (395ms): Island springs smoothly back out to reveal the remaining task(s) in full.
   */
  function triggerTaskDropRetractRebloom(hadSideBubble: boolean) {
    clearMotionTimers();
    if (hadSideBubble) {
      setUseGoo(true);
      setAbsorbingSide(true);
      absorbTimer = window.setTimeout(() => {
        setAbsorbingSide(false);
        setCollapsingStage1(true);
        collapseTimer1 = window.setTimeout(() => {
          setCollapsingStage1(false);
          setStretchingWings(true);
          collapseTimer2 = window.setTimeout(() => {
            setStretchingWings(false);
          }, 395);
        }, 190);
      }, 140);
    } else {
      setCollapsingStage1(true);
      collapseTimer1 = window.setTimeout(() => {
        setCollapsingStage1(false);
        setStretchingWings(true);
        collapseTimer2 = window.setTimeout(() => {
          setStretchingWings(false);
        }, 395);
      }, 190);
    }
  }

  /**
   * Collapses any expanded card:
   * Every popup retracts back to the base `normal` pill first, then re-blooms any
   * underlying compact live-activity pill/wings cleanly outward (395ms).
   */
  function collapseExpanded() {
    const current = expandedTarget();
    if (current === "none") return;

    clearMotionTimers();

    if (current === "hud_welcome" && welcomeBootLocked()) {
      setWelcomeBootLocked(false);
    }

    if (
      (current === "timer_running" || current === "timer_running_right") &&
      timerFinishing
    ) {
      clearTimerFinishState(true);
      timerEndsAtMs = null;
      externalTimerId = null;
      externalTimerFromWacos = false;
      setTimerRunning(false);
      setTimerActive(false);
    }

    const targetAfter = underlyingCompactState();
    setExpandedTarget("none");

    if (targetAfter !== "normal") {
      if (
        current === "connected_right" ||
        current === "timer_running_right" ||
        current === "call_left" ||
        hasAdjacentSideBubble(targetAfter)
      ) {
        setUseGoo(true);
      }
      setCollapsingStage1(true);
      collapseTimer1 = window.setTimeout(() => {
        setCollapsingStage1(false);
        setStretchingWings(true);
        collapseTimer2 = window.setTimeout(() => {
          setStretchingWings(false);
        }, 395);
      }, 195);
    } else {
      setCollapsingRebound(true);
      reboundTimer = window.setTimeout(() => setCollapsingRebound(false), 405);
    }
  }

  /**
   * Unified Dynamic Island transition engine:
   * 1. Volume <-> Brightness <-> SilentMode share identical 356x74 geometry -> cross-switch in place!
   * 2. Expanding directly from a side circular bubble (`call_left`, `connected_right`,
   *    `timer_running_right`) blooms straight out of that bubble with liquid goo & inertia!
   * 3. Switching between ANY different expanded modes OR expanding the Main Island when an adjacent
   *    circular bubble is present -> pulls back / absorbs the side bubble into the Normal pill FIRST
   *    (190ms pass-through), then smoothly springs out into the target banner (465ms)!
   */
  function openExpanded(target: ExpandedOverlay, autoDismissMs?: number) {
    window.clearTimeout(hudDismissTimer);

    const curExpanded = expandedTarget();
    const curCompact = underlyingCompactState();

    const sameSizeHudGroup = isSameSizeStandardHud(target) && isSameSizeStandardHud(curExpanded);

    if ((curExpanded === target || sameSizeHudGroup) && !squishing() && !collapsingStage1()) {
      if (curExpanded !== target && sameSizeHudGroup) {
        setHudCross(true);
      }
      setExpandedTarget(target);
      if (autoDismissMs) {
        hudDismissTimer = window.setTimeout(() => {
          if (expandedTarget() === target) collapseExpanded();
        }, autoDismissMs);
      }
      return;
    }

    const isDirectSideBloom =
      curExpanded === "none" &&
      (target === "call_left" || target === "connected_right" || target === "timer_running_right");

    const needsAbsorbToPill =
      !isDirectSideBloom &&
      (curExpanded !== "none" || hasAdjacentSideBubble(curCompact));

    clearMotionTimers();

    if (needsAbsorbToPill) {
      // Keep Jelly Goo enabled while the side bubble gets sucked into the center pill!
      if (hasAdjacentSideBubble(curCompact)) {
        setUseGoo(true);
      }
      setCollapsingStage1(true);
      setExpandedTarget(target);
      collapseTimer1 = window.setTimeout(() => {
        setCollapsingStage1(false);
        setBlooming(true);
        bloomTimer = window.setTimeout(() => setBlooming(false), 465);
      }, 190);

      if (autoDismissMs) {
        hudDismissTimer = window.setTimeout(() => {
          if (expandedTarget() === target) collapseExpanded();
        }, autoDismissMs + 190);
      }
      return;
    }

    if (isDirectSideBloom) {
      setUseGoo(true);
    }
    setExpandedTarget(target);
    setBlooming(true);
    bloomTimer = window.setTimeout(() => setBlooming(false), 465);
    if (autoDismissMs) {
      hudDismissTimer = window.setTimeout(() => {
        if (expandedTarget() === target) collapseExpanded();
      }, autoDismissMs);
    }
  }

  /**
   * "Co lại rồi dãn ra" (Squish -> Bloom -> Hold -> Auto-Collapse) with smart cross-switching
   * for Volume, Brightness, SilentMode, Copy, Battery & Network HUDs.
   */
  function triggerSquishBloom(target: ExpandedOverlay, autoDismissMs?: number) {
    window.clearTimeout(hudDismissTimer);

    const curExpanded = expandedTarget();
    const sameSizeHudGroup = isSameSizeStandardHud(target) && isSameSizeStandardHud(curExpanded);

    if ((curExpanded === target || sameSizeHudGroup) && !squishing() && !collapsingStage1()) {
      if (curExpanded !== target && sameSizeHudGroup) {
        setHudCross(true);
      }
      setExpandedTarget(target);
      if (autoDismissMs) {
        hudDismissTimer = window.setTimeout(() => {
          if (expandedTarget() === target) collapseExpanded();
        }, autoDismissMs);
      }
      return;
    }

    clearMotionTimers();

    // If currently expanded in a different mode, pull back to Normal pill cleanly before blooming
    if (curExpanded !== "none") {
      setCollapsingStage1(true);
      setExpandedTarget(target);
      collapseTimer1 = window.setTimeout(() => {
        setCollapsingStage1(false);
        setBlooming(true);
        bloomTimer = window.setTimeout(() => setBlooming(false), 465);
      }, 190);

      if (autoDismissMs) {
        hudDismissTimer = window.setTimeout(() => {
          if (expandedTarget() === target) collapseExpanded();
        }, autoDismissMs + 190);
      }
      return;
    }

    setSquishing(true);
    setExpandedTarget(target);

    squishTimer = window.setTimeout(() => {
      setSquishing(false);
      setBlooming(true);
      bloomTimer = window.setTimeout(() => setBlooming(false), 465);
    }, 90);

    if (autoDismissMs) {
      hudDismissTimer = window.setTimeout(() => {
        if (expandedTarget() === target) collapseExpanded();
      }, autoDismissMs + 90);
    }
  }

  function openBluetoothBanner() {
    openExpanded("connected", 3400);
  }

  function openCallBanner() {
    openExpanded(effectiveMedia() ? "call_left" : "call_card");
  }

  function clearTimerFinishState(stopSound = false) {
    window.clearTimeout(timerFinishDismissTimer);
    timerFinishing = false;
    if (stopSound) {
      stopTimerChime();
    }
  }

  function finishAndHideTimer() {
    clearTimerFinishState(false);
    timerEndsAtMs = null;
    externalTimerId = null;
    externalTimerFromWacos = false;
    setTimerRunning(false);
    setTimerActive(false);
    const cur = expandedTarget();
    if (cur === "timer_running" || cur === "timer_running_right") {
      collapseExpanded();
    }
  }

  function handleTimerFinished(shouldChime = !externalTimerFromWacos) {
    if (timerFinishing) return;
    timerFinishing = true;
    timerEndsAtMs = null;
    setTimerRunning(false);
    setTimerRemainingSecs(0);
    if (shouldChime) {
      playTimerChime();
    }
    openTimerRunningBanner();
    timerFinishDismissTimer = window.setTimeout(() => {
      finishAndHideTimer();
    }, TIMER_FINISH_HOLD_MS);
  }

  function openTimerRunningBanner() {
    openExpanded(rightBubbleKind() === "timer" ? "timer_running_right" : "timer_running");
  }

  // Track last active right-bubble kind so the departing icon stays intact while absorbing
  createEffect(() => {
    const k = rightBubbleKind();
    if (k) setLastRightBubbleKind(k);
  });

  // Immediately dismiss any active popup or boot lock when the user disables its toggle
  createEffect(() => {
    const prefs = popupPrefs();
    if (!prefs.welcome && untrack(welcomeBootLocked)) {
      setWelcomeBootLocked(false);
    }
    const cur = untrack(expandedTarget);
    const disabledNow =
      (cur === "hud_copy" && !prefs.clipboard) ||
      (cur === "hud_capslock" && !prefs.caps_lock) ||
      (cur === "hud_language" && !prefs.language) ||
      (cur === "hud_arrows" && (untrack(arrowWinSnap) ? !prefs.window_snap : !prefs.arrow_keys)) ||
      (cur === "hud_volume" && !prefs.volume) ||
      (cur === "hud_silent" && !prefs.mute) ||
      (cur === "hud_brightness" && !prefs.brightness) ||
      (cur === "hud_charging" && !prefs.battery_charging) ||
      (cur === "hud_low_battery" && !prefs.low_battery) ||
      (cur === "hud_wifi" && !prefs.wifi) ||
      (cur === "hud_airplane" && !prefs.airplane_mode) ||
      (cur === "privacy_alert" && !prefs.privacy) ||
      ((cur === "connected" || cur === "connected_right") && !prefs.bluetooth) ||
      ((cur === "call_card" || cur === "call_left") && !prefs.meeting) ||
      ((cur === "hud_fullscreen" || cur === "hud_gaming") && !prefs.fullscreen_mode) ||
      (cur === "hud_welcome" && !prefs.welcome);
    if (disabledNow) {
      collapseExpanded();
    }
  });

  // Watch compact live-activity drops (e.g., Call / Timer / Bluetooth turns off while Music remains):
  // Absorb side circle -> retract entire island to base pill -> re-bloom remaining task(s) cleanly!
  let prevCompactState: NotchVisualState | null = null;
  let prevRightKind: "timer" | "bluetooth" | null = null;
  createEffect(() => {
    const nextCompact = underlyingCompactState();
    const nextRight = rightBubbleKind();
    const prevCompact = prevCompactState;
    const oldRight = prevRightKind;
    prevCompactState = nextCompact;
    prevRightKind = nextRight;

    if (!prevCompact) return;
    if (expandedTarget() !== "none") return;

    const prevCount = compactTaskCount(prevCompact);
    const nextCount = compactTaskCount(nextCompact);
    const timerDroppedToBt =
      prevCompact === nextCompact && oldRight === "timer" && nextRight === "bluetooth";

    if ((prevCount > nextCount && nextCount >= 1) || timerDroppedToBt) {
      triggerTaskDropRetractRebloom(hasAdjacentSideBubble(prevCompact));
    }
  });

  // Dissolve departing foreground content briefly instead of hard-unmounting on frame 0
  createEffect(() => {
    const next = visualState();
    const cur = untrack(renderedState);
    const exiting = untrack(contentExiting);

    if (next === cur) {
      window.clearTimeout(contentSwapTimer);
      setContentExiting(false);
      return;
    }

    if (
      cur === "normal" ||
      cur === "squish" ||
      !canRenderContentState(cur) ||
      (isSameSizeStandardHudState(cur) && isSameSizeStandardHudState(next))
    ) {
      window.clearTimeout(contentSwapTimer);
      setContentExiting(false);
      setRenderedState(next);
      return;
    }

    if (!exiting || next === "squish") {
      window.clearTimeout(contentSwapTimer);
      setContentExiting(true);
      contentSwapTimer = window.setTimeout(() => {
        setContentExiting(false);
        setRenderedState(visualState());
      }, next === "squish" ? 75 : 95);
    }
  });

  // Always reset timer dial to compact 10-20-30 ruler when leaving timer_setup
  createEffect(() => {
    if (visualState() !== "timer_setup") {
      window.clearTimeout(dialCollapseTimer);
      window.cancelAnimationFrame(dialZoomRafId);
      setDialExpanded(false);
      setDialStepPx(DIAL_STEP_COMPACT_PX);
      setDialZooming(false);
    }
  });

  createEffect(() => {
    const state = visualState();
    window.clearTimeout(gooOffTimer);
    if (
      absorbingSide() ||
      state === "during_playback" ||
      state === "during_playback_with_call" ||
      state === "playing_with_call" ||
      state === "call_with_bt" ||
      state === "connected_right" ||
      state === "timer_running_right" ||
      state === "call_left"
    ) {
      setUseGoo(true);
    } else if (useGoo()) {
      gooOffTimer = window.setTimeout(() => setUseGoo(false), 480);
    }
  });

  function syncBoundsForDuration(durationMs = 700) {
    if (!IS_TAURI) return;
    window.cancelAnimationFrame(boundsRafId);
    const start = performance.now();
    let lastBounds: { x: number; y: number; width: number; height: number } | null = null;

    const step = (now: number) => {
      if (clusterRef) {
        const r = clusterRef.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const changed =
            !lastBounds ||
            Math.abs(r.left - lastBounds.x) >= 0.5 ||
            Math.abs(r.top - lastBounds.y) >= 0.5 ||
            Math.abs(r.width - lastBounds.width) >= 0.5 ||
            Math.abs(r.height - lastBounds.height) >= 0.5;
          if (changed) {
            lastBounds = { x: r.left, y: r.top, width: r.width, height: r.height };
            void invoke("update_notch_bounds", {
              bounds: lastBounds,
            }).catch(() => {});
          }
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
    absorbingSide();
    hovered();
    syncBoundsForDuration(700);
  });

  function triggerArtFlip(dir: "next" | "prev") {
    window.clearTimeout(artFlipTimer);
    artFlipSeq = (artFlipSeq + 1) % 2;
    const suffix = artFlipSeq === 0 ? "a" : "b";
    setArtFlipClass(dir === "prev" ? `is-flip-rev-${suffix}` : `is-flip-fwd-${suffix}`);
    artFlipTimer = window.setTimeout(() => setArtFlipClass(""), 470);
  }

  createEffect(() => {
    const m = media();
    if (!isScrubbing()) {
      setLocalPosition(m ? m.position_secs : 0);
    }
    const nextKey = m ? `${m.title}::${m.artist}` : "";
    if (nextKey && prevTrackKey && nextKey !== prevTrackKey) {
      if (performance.now() - lastManualFlipAt > 500) {
        triggerArtFlip("next");
      }
    }
    prevTrackKey = nextKey;
  });

  onMount(() => {
    syncBoundsForDuration(350);

    const tick = window.setInterval(() => {
      const m = media();
      if (m && m.is_playing && m.duration_secs > 0) {
        setLocalPosition((prev) => Math.min(m.duration_secs, prev + 1));
      }
      const mt = meeting();
      if (mt && mt.started_at_unix > 0) {
        setCallElapsedSecs(Math.max(0, Math.floor(Date.now() / 1000) - mt.started_at_unix));
      }
      if (timerActive() && timerRunning()) {
        const nextSecs =
          timerEndsAtMs !== null
            ? Math.max(0, Math.ceil((timerEndsAtMs - Date.now()) / 1000))
            : Math.max(0, timerRemainingSecs() - 1);
        if (nextSecs <= 0) {
          handleTimerFinished();
        } else {
          setTimerRemainingSecs(nextSecs);
        }
      }
    }, 1000);
    onCleanup(() => window.clearInterval(tick));

    if (!IS_TAURI) return;

    // Suppress all OS status popups & compact features while the startup Welcome calligraphy
    // animation plays (~5.6s) so nothing (mic dot, Wi-Fi, Airplane, BT, etc.) cuts it off.
    const startupGraceUntil = performance.now() + (popupPrefs().welcome ? 6200 : 800);
    let hasHydratedOsSnapshot = false;
    let btConnectShieldUntil = 0;

    const applySnapshot = (snap: LiveOsSnapshot) => {
      const prefs = popupPrefs();
      const inStartupWarmup =
        welcomeBootLocked() ||
        !hasHydratedOsSnapshot ||
        performance.now() < startupGraceUntil ||
        overlayHiding();
      const inBtShield = performance.now() < btConnectShieldUntil;
      hasHydratedOsSnapshot = true;

      setMedia(snap.media);

      const mt = snap.meeting ?? null;
      const nowMeetingKey = mt ? `${mt.platform_id}:${mt.hwnd}` : "";
      setMeeting(mt);
      if (mt && mt.started_at_unix > 0) {
        setCallElapsedSecs(Math.max(0, Math.floor(Date.now() / 1000) - mt.started_at_unix));
      } else {
        setCallElapsedSecs(0);
      }

      if (prefs.meeting && !inStartupWarmup && nowMeetingKey && nowMeetingKey !== lastMeetingKey) {
        const mode: ExpandedOverlay = prefs.media && snap.media ? "call_left" : "call_card";
        openExpanded(mode);
        window.clearTimeout(callToastTimer);
        callToastTimer = window.setTimeout(() => {
          const cur = expandedTarget();
          if (cur === "call_card" || cur === "call_left") {
            collapseExpanded();
          }
        }, 3800);
      } else if (
        !nowMeetingKey &&
        (expandedTarget() === "call_card" || expandedTarget() === "call_left")
      ) {
        collapseExpanded();
      }
      lastMeetingKey = nowMeetingKey;

      const nextPriv = snap.privacy ?? { camera: false, microphone: false, location: false };
      const newlyActivatedSensor =
        (nextPriv.camera && !prevPrivacy.camera) ||
        (nextPriv.microphone && !prevPrivacy.microphone) ||
        (nextPriv.location && !prevPrivacy.location);
      prevPrivacy = nextPriv;
      setPrivacy(nextPriv);

      if (
        prefs.privacy &&
        !inStartupWarmup &&
        !inBtShield &&
        newlyActivatedSensor &&
        !mt &&
        expandedTarget() !== "playdeck" &&
        expandedTarget() !== "call_card" &&
        expandedTarget() !== "call_left"
      ) {
        triggerSquishBloom("privacy_alert", 2600);
        window.clearTimeout(privacyToastTimer);
      } else if (
        !nextPriv.camera &&
        !nextPriv.microphone &&
        !nextPriv.location &&
        expandedTarget() === "privacy_alert"
      ) {
        collapseExpanded();
      }

      const bt = snap.bluetooth;
      const nowKey = bt?.connected ? bt.device_name : "";
      setBluetooth(bt);

      if (!inStartupWarmup && nowKey && nowKey !== lastBtDeviceKey) {
        btConnectShieldUntil = performance.now() + 2600;
        if (prefs.bluetooth) {
          openExpanded("connected");
          window.clearTimeout(btToastTimer);
          btToastTimer = window.setTimeout(() => {
            const cur = expandedTarget();
            if (cur === "connected" || cur === "connected_right") {
              collapseExpanded();
            }
          }, 3600);
        }
      } else if (
        !nowKey &&
        (expandedTarget() === "connected" || expandedTarget() === "connected_right")
      ) {
        collapseExpanded();
      }
      lastBtDeviceKey = nowKey;

      // Live Windows Airplane Mode & Wi-Fi / Network Status transitions
      // ONLY trigger HUD popups on genuine ON/OFF toggle transitions after startup has settled!
      if (snap.network) {
        const nextNet = snap.network;
        setNetwork(nextNet);
        if (!inStartupWarmup && !inBtShield && prevNetwork) {
          if (nextNet.airplane_mode !== prevNetwork.airplane_mode) {
            if (prefs.airplane_mode) {
              triggerSquishBloom("hud_airplane", nextNet.airplane_mode ? 5500 : 3200);
            }
          } else if (!nextNet.airplane_mode && prefs.wifi) {
            if (!nextNet.connected && prevNetwork.connected) {
              triggerSquishBloom("hud_wifi", 5500);
            } else if (nextNet.connected && !prevNetwork.connected) {
              triggerSquishBloom("hud_wifi", 3600);
            }
          }
        }
        prevNetwork = nextNet;
      }

      // Live Windows Battery Charging & Low Battery HUD triggers
      if (snap.battery && snap.battery.has_battery) {
        const nextBat = snap.battery;
        setBattery(nextBat);
        if (!inStartupWarmup && !inBtShield && prevBattery) {
          if (nextBat.is_charging && !prevBattery.is_charging) {
            lowBatteryAlertThreshold = 100;
            if (prefs.battery_charging) {
              triggerSquishBloom("hud_charging", 3600);
            }
          } else if (!nextBat.is_charging) {
            if (nextBat.percent > 22) {
              lowBatteryAlertThreshold = 100;
            } else if (nextBat.percent <= 10 && lowBatteryAlertThreshold > 10) {
              lowBatteryAlertThreshold = 10;
              if (prefs.low_battery) {
                triggerSquishBloom("hud_low_battery", 4800);
              }
            } else if (nextBat.percent <= 20 && lowBatteryAlertThreshold > 20) {
              lowBatteryAlertThreshold = 20;
              if (prefs.low_battery) {
                triggerSquishBloom("hud_low_battery", 4600);
              }
            }
          }
        } else if (!nextBat.is_charging && nextBat.percent <= 20) {
          // Record initial threshold so we don't spam immediately on startup unless it drops further
          lowBatteryAlertThreshold = nextBat.percent <= 10 ? 10 : 20;
        }
        prevBattery = nextBat;
      }
    };

    const applyHudEvent = (ev: SystemHudEventPayload) => {
      const prefs = popupPrefs();

      if (ev.kind === "overlay_mode") {
        window.clearTimeout(overlayHideTimer);
        window.clearTimeout(overlayResetTimer);
        window.clearTimeout(overlayEnterTimer);
        window.cancelAnimationFrame(overlayEnterRaf1);
        window.cancelAnimationFrame(overlayEnterRaf2);
        if (ev.mode === "none") {
          if (overlayFullyHidden) {
            overlayEnterRaf1 = window.requestAnimationFrame(() => {
              overlayEnterRaf2 = window.requestAnimationFrame(() => {
                overlayFullyHidden = false;
                setOverlayHiding(false);
                setOverlayEntering(true);
                overlayEnterTimer = window.setTimeout(() => setOverlayEntering(false), 320);
              });
            });
          } else if (overlayHiding()) {
            setOverlayHiding(false);
          } else {
            setOverlayEntering(false);
            if (expandedTarget() === "hud_fullscreen" || expandedTarget() === "hud_gaming") {
              collapseExpanded();
            }
          }
          return;
        }
        if (ev.silent || !prefs.fullscreen_mode) {
          setOverlayEntering(false);
          setOverlayHiding(true);
          overlayResetTimer = window.setTimeout(() => {
            overlayFullyHidden = true;
            if (expandedTarget() !== "none") {
              clearMotionTimers();
              setExpandedTarget("none");
              setContentExiting(false);
              setRenderedState(underlyingCompactState());
            }
          }, 330);
          return;
        }
        overlayFullyHidden = false;
        setOverlayEntering(false);
        setOverlayHiding(false);
        if (welcomeBootLocked()) setWelcomeBootLocked(false);
        const target: ExpandedOverlay = ev.mode === "gaming" ? "hud_gaming" : "hud_fullscreen";
        triggerSquishBloom(target);
        overlayHideTimer = window.setTimeout(() => {
          setOverlayHiding(true);
          overlayResetTimer = window.setTimeout(() => {
            overlayFullyHidden = true;
            clearMotionTimers();
            setExpandedTarget("none");
            setContentExiting(false);
            setRenderedState(underlyingCompactState());
          }, 330);
        }, 1650);
        return;
      }

      if (
        overlayHiding() ||
        expandedTarget() === "hud_fullscreen" ||
        expandedTarget() === "hud_gaming"
      ) {
        return;
      }

      // Never let background system HUDs cut off the Welcome calligraphy animation
      if (
        ev.kind !== "session_welcome" &&
        (welcomeBootLocked() || expandedTarget() === "hud_welcome")
      ) {
        return;
      }

      const inBtShield = performance.now() < btConnectShieldUntil;
      if (inBtShield && (ev.kind === "volume" || ev.kind === "mute") && !ev.user_triggered) {
        setIsMuted(ev.muted);
        setVolumePct(ev.level);
        return;
      }

      if (ev.kind === "mute") {
        setIsMuted(ev.muted);
        setVolumePct(ev.level);
        if (prefs.mute) {
          triggerSquishBloom("hud_silent", 2400);
        }
      } else if (ev.kind === "volume") {
        setIsMuted(ev.muted);
        setVolumePct(ev.level);
        if (prefs.volume) {
          triggerSquishBloom("hud_volume", 1900);
        }
      } else if (ev.kind === "brightness") {
        setBrightnessPct(ev.level);
        if (prefs.brightness) {
          triggerSquishBloom("hud_brightness", 1900);
        }
      } else if (ev.kind === "clipboard_copied") {
        if (!prefs.clipboard) return;
        setCopyPreview(ev.preview || "Tệp tin");
        setCopyIsItalic(Boolean(ev.is_italic_kind));
        triggerSquishBloom("hud_copy", 2100);
      } else if (ev.kind === "caps_lock") {
        setCapsLockOn(ev.on);
        if (prefs.caps_lock) {
          triggerSquishBloom("hud_capslock", 2100);
        }
      } else if (ev.kind === "language") {
        setLangCode(ev.code);
        setLangName(ev.name);
        if (prefs.language) {
          triggerSquishBloom("hud_language", 2100);
        }
      } else if (ev.kind === "arrow_key") {
        const isSnap = Boolean(ev.win_snap);
        if (isSnap ? !prefs.window_snap : !prefs.arrow_keys) return;
        setActiveArrow(ev.direction);
        setArrowWinSnap(isSnap);
        if (isSnap) {
          const fallback: WindowSnapZone =
            ev.direction === "left"
              ? "left_half"
              : ev.direction === "right"
                ? "right_half"
                : ev.direction === "up"
                  ? "maximized"
                  : "restored";
          setArrowSnapZone(ev.snap_zone ?? fallback);
        }
        triggerSquishBloom("hud_arrows", isSnap ? 1700 : 1450);
      } else if (ev.kind === "session_welcome") {
        if (ev.reason !== "preview" && !prefs.welcome) return;
        const resolvedReason = ev.reason === "preview" ? "unlock" : ev.reason;
        setWelcomeReason(resolvedReason);
        triggerSquishBloom("hud_welcome", resolvedReason === "lock" ? 4700 : 5650);
      }
    };

    // Greeting bloom "Welcome to iSla" right when iSla launches (~5.5s priority animation)
    let startupWelcomeTimer: number | undefined;
    if (popupPrefs().welcome) {
      startupWelcomeTimer = window.setTimeout(() => {
        if (!popupPrefs().welcome) {
          setWelcomeBootLocked(false);
          return;
        }
        setWelcomeReason("startup");
        triggerSquishBloom("hud_welcome", 5500);
      }, 180);
    } else if (welcomeBootLocked()) {
      setWelcomeBootLocked(false);
    }

    // Failsafe unlock after ~6.2s in case Welcome was dismissed or skipped
    const welcomeUnlockFailsafeTimer = window.setTimeout(() => {
      if (welcomeBootLocked()) setWelcomeBootLocked(false);
    }, 6200);

    const applyNotchSnapshot = (snap: IpcNotchSnapshot | null | undefined) => {
      if (!snap) return;
      const list = snap.stack ?? (snap.primary ? [snap.primary] : []);
      const timerAct =
        list.find((a) => a.compact_leading === "timer" && a.source_id === "com.wacos.shell") ??
        list.find((a) => a.compact_leading === "timer") ??
        null;

      if (timerAct) {
        const secs = parseTimerClockSecs(timerAct.compact_trailing);
        const paused = (timerAct.subtitle ?? "").toLowerCase().includes("paus");
        const isNew = externalTimerId !== timerAct.id;
        externalTimerId = timerAct.id;
        externalTimerFromWacos = timerAct.source_id === "com.wacos.shell";
        if (secs === 0) {
          setTimerActive(true);
          handleTimerFinished(!externalTimerFromWacos);
        } else {
          clearTimerFinishState(true);
          if (secs !== null) {
            setTimerRemainingSecs(secs);
          }
          timerEndsAtMs = !paused && secs !== null ? Date.now() + secs * 1000 : null;
          setTimerActive(true);
          setTimerRunning(!paused);
          if (isNew) {
            openTimerRunningBanner();
          }
        }
      } else if (externalTimerId !== null) {
        const wasFromWacos = externalTimerFromWacos;
        externalTimerId = null;
        externalTimerFromWacos = false;
        timerEndsAtMs = null;
        if (timerRemainingSecs() <= 1) {
          if (!timerFinishing) {
            handleTimerFinished(!wasFromWacos);
          }
        } else {
          clearTimerFinishState(true);
          setTimerActive(false);
          setTimerRunning(false);
          const cur = expandedTarget();
          if (cur === "timer_running" || cur === "timer_running_right") {
            collapseExpanded();
          }
        }
      }
    };

    invoke<LiveOsSnapshot | null>("get_live_state")
      .then((snap) => {
        if (snap) applySnapshot(snap);
      })
      .catch(() => {});

    invoke<IpcNotchSnapshot | null>("get_notch_snapshot")
      .then((snap) => {
        if (snap) applyNotchSnapshot(snap);
      })
      .catch(() => {});

    // Restore persisted "Hide in Fullscreen Video / Presentations" preference (default: true)
    try {
      const savedFs = localStorage.getItem("isla.hide_on_fullscreen");
      if (savedFs !== null) {
        void invoke("set_hide_on_fullscreen", { enabled: savedFs !== "false" }).catch(() => {});
      }
      const savedWacos = localStorage.getItem("isla.wacos_mode");
      if (savedWacos === "true" || savedWacos === "false") {
        void invoke("set_wacos_mode", { enabled: savedWacos === "true" }).catch(() => {});
      }
    } catch {}

    const cleanups: Array<() => void> = [];
    listen<LiveOsSnapshot>("isla://live-state", (ev) => applySnapshot(ev.payload))
      .then((fn) => cleanups.push(fn))
      .catch(() => {});

    listen<IpcNotchSnapshot>("isla://notch-snapshot", (ev) => applyNotchSnapshot(ev.payload))
      .then((fn) => cleanups.push(fn))
      .catch(() => {});

    listen<SystemHudEventPayload>("isla://hud-event", (ev) => applyHudEvent(ev.payload))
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
      window.clearTimeout(startupWelcomeTimer);
      window.clearTimeout(welcomeUnlockFailsafeTimer);
      window.clearTimeout(btToastTimer);
      window.clearTimeout(callToastTimer);
      window.clearTimeout(privacyToastTimer);
      window.clearTimeout(hudDismissTimer);
      window.clearTimeout(overlayHideTimer);
      window.clearTimeout(overlayResetTimer);
      window.clearTimeout(overlayEnterTimer);
      window.cancelAnimationFrame(overlayEnterRaf1);
      window.cancelAnimationFrame(overlayEnterRaf2);
      window.clearTimeout(dialBlurTimer);
      window.clearTimeout(dialCollapseTimer);
      window.cancelAnimationFrame(dialZoomRafId);
      window.clearTimeout(timerFinishDismissTimer);
      stopTimerChime();
      clearMotionTimers();
      window.clearTimeout(contentSwapTimer);
      window.clearTimeout(gooOffTimer);
      window.clearTimeout(artFlipTimer);
      window.cancelAnimationFrame(boundsRafId);
      cleanups.forEach((fn) => fn());
    });
  });

  function scheduleDialBlurClear(delayMs = 110) {
    window.clearTimeout(dialBlurTimer);
    dialBlurTimer = window.setTimeout(() => setDialBlurPx(0), delayMs);
  }

  function animateDialStepTo(target: number) {
    window.cancelAnimationFrame(dialZoomRafId);
    setDialZooming(true);
    let lastTime = performance.now();

    const step = (now: number) => {
      const dt = Math.min(48, Math.max(4, now - lastTime));
      lastTime = now;
      const cur = untrack(dialStepPx);
      const diff = target - cur;
      if (Math.abs(diff) < 0.025) {
        setDialStepPx(target);
        setDialZooming(false);
        return;
      }
      const next = cur + diff * Math.min(1, dt * 0.0115);
      setDialStepPx(next);
      dialZoomRafId = window.requestAnimationFrame(step);
    };

    dialZoomRafId = window.requestAnimationFrame(step);
  }

  function engageDialZoom(idleHoldMs = 240) {
    setDialExpanded(true);
    animateDialStepTo(DIAL_STEP_EXPANDED_PX);
    window.clearTimeout(dialCollapseTimer);
    if (!dialDragging()) {
      dialCollapseTimer = window.setTimeout(() => {
        setDialExpanded(false);
        animateDialStepTo(DIAL_STEP_COMPACT_PX);
        setDialBlurPx(1.65);
        scheduleDialBlurClear(210);
      }, idleHoldMs);
    }
  }

  function handleDialPointerDown(e: PointerEvent) {
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    dialDragLastX = e.clientX;
    dialDragLastTime = performance.now();
    setDialDragging(true);
    engageDialZoom();
    setDialBlurPx(1.5);
    scheduleDialBlurClear(200);
  }

  function handleDialPointerMove(e: PointerEvent) {
    if (!dialDragging()) return;
    e.stopPropagation();
    const now = performance.now();
    const dt = Math.max(8, now - dialDragLastTime);
    const dx = e.clientX - dialDragLastX;
    const velocity = Math.abs(dx) / dt; // px per ms
    dialDragLastX = e.clientX;
    dialDragLastTime = now;

    // Incremental dx divided by live dialStepPx keeps drag 1:1 finger-locked while zooming
    setDialMinutes((prev) => Math.max(1, Math.min(60, prev - dx / dialStepPx())));

    // True Apple horizontal directional motion blur proportional to swipe velocity (X-axis only!)
    const blur = Math.min(4.2, Math.max(0.85, velocity * 2.4));
    setDialBlurPx(blur);
    scheduleDialBlurClear(100);
  }

  function handleDialPointerUp(e: PointerEvent) {
    if (!dialDragging()) return;
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    if (el.hasPointerCapture(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }
    setDialDragging(false);
    setDialMinutes(Math.max(1, Math.min(60, Math.round(dialMinutes()))));
    window.clearTimeout(dialCollapseTimer);
    setDialExpanded(false);
    animateDialStepTo(DIAL_STEP_COMPACT_PX);
    setDialBlurPx(1.85);
    scheduleDialBlurClear(230);
  }

  function handleDialWheel(e: WheelEvent) {
    e.preventDefault();
    e.stopPropagation();
    engageDialZoom(240);
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    const step = delta > 0 ? 1 : -1;
    setDialMinutes((prev) => Math.max(1, Math.min(60, Math.round(prev) + step)));
    setDialBlurPx(1.9);
    scheduleDialBlurClear(210);
  }

  function startConfiguredTimer(e: MouseEvent) {
    e.stopPropagation();
    unlockTimerAudio();
    clearTimerFinishState(true);
    externalTimerId = null;
    externalTimerFromWacos = false;
    const mins = Math.max(1, Math.min(60, Math.round(dialMinutes())));
    setDialMinutes(mins);
    setTimerRemainingSecs(mins * 60);
    timerEndsAtMs = Date.now() + mins * 60 * 1000;
    setTimerActive(true);
    setTimerRunning(true);
    // Unified choreography: timer_setup -> shrinks back to original pill (170ms) -> blooms into timer_running!
    openExpanded("timer_running");
  }

  function toggleTimerPause(e: MouseEvent) {
    e.stopPropagation();
    unlockTimerAudio();
    if (timerRemainingSecs() <= 0 || timerFinishing) {
      clearTimerFinishState(true);
      const mins = Math.max(1, Math.min(60, Math.round(dialMinutes())));
      setTimerRemainingSecs(mins * 60);
      timerEndsAtMs = Date.now() + mins * 60 * 1000;
      setTimerRunning(true);
      return;
    }
    const nextRunning = !timerRunning();
    timerEndsAtMs = nextRunning ? Date.now() + timerRemainingSecs() * 1000 : null;
    setTimerRunning(nextRunning);
  }

  function cancelTimer(e: MouseEvent) {
    e.stopPropagation();
    clearTimerFinishState(true);
    timerEndsAtMs = null;
    externalTimerId = null;
    externalTimerFromWacos = false;
    setTimerActive(false);
    setTimerRunning(false);
    collapseExpanded();
  }

  function openSystemSettings(target: "airplane" | "wifi", e: MouseEvent) {
    e.stopPropagation();
    if (IS_TAURI) {
      void invoke("open_system_settings", { target }).catch(() => {});
    }
    collapseExpanded();
  }

  async function sendMeetingAction(action: MeetingActionPayload) {
    if (action.action === "toggle_mic") {
      setMeeting((cur) => (cur ? { ...cur, mic_muted: !cur.mic_muted } : cur));
    } else if (action.action === "toggle_camera") {
      setMeeting((cur) => (cur ? { ...cur, camera_active: !cur.camera_active } : cur));
    }
    if (IS_TAURI) {
      await invoke("meeting_action", { action }).catch(() => {});
    }
    if (
      action.action === "open_audio_output" ||
      action.action === "focus_window" ||
      action.action === "end_call"
    ) {
      collapseExpanded();
    }
  }

  async function sendMedia(cmd: MediaCommandPayload) {
    if (!media()) return;
    if (cmd.action === "next" || cmd.action === "previous") {
      lastManualFlipAt = performance.now();
      triggerArtFlip(cmd.action === "previous" ? "prev" : "next");
    }
    // Optimistic immediate UI update for zero-latency feel
    setMedia((cur) => {
      if (!cur) return cur;
      if (cmd.action === "toggle_play_pause") return { ...cur, is_playing: !cur.is_playing };
      if (cmd.action === "seek") {
        setLocalPosition(cmd.position_secs);
        return { ...cur, position_secs: cmd.position_secs };
      }
      return cur;
    });
    if (IS_TAURI) {
      await invoke("media_command", { cmd }).catch(() => {});
    }
  }

  function handlePillClick() {
    const state = visualState();
    if (
      state === "normal" ||
      state === "playing" ||
      state === "playing_with_call" ||
      state === "during_playback" ||
      state === "during_playback_with_call"
    ) {
      openExpanded("playdeck");
    } else if (state === "call" || state === "call_with_bt") {
      openExpanded("call_card");
    } else if (state === "timer_compact") {
      openExpanded("timer_running");
    } else if (state === "privacy") {
      triggerSquishBloom("privacy_alert", 2800);
    } else if (state === "connect") {
      openExpanded("connected");
    } else if (
      state === "privacy_alert" ||
      state === "connected" ||
      state === "call_card" ||
      state === "timer_setup" ||
      state === "timer_running" ||
      state === "hud_airplane" ||
      state === "hud_wifi" ||
      state === "hud_charging" ||
      state === "hud_low_battery" ||
      state === "hud_capslock" ||
      state === "hud_language" ||
      state === "hud_arrows" ||
      state === "hud_copy" ||
      state === "launcher"
    ) {
      collapseExpanded();
    }
  }

  function handleLeftBubbleClick(e: MouseEvent) {
    e.stopPropagation();
    const state = visualState();
    if (state === "call_left") {
      collapseExpanded();
    } else if (effectiveMeeting()) {
      openCallBanner();
    }
  }

  function handleContextMenu(e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (expandedTarget() === "launcher") {
      collapseExpanded();
    } else {
      triggerSquishBloom("launcher");
    }
  }

  function handleBubbleClick(e: MouseEvent) {
    e.stopPropagation();
    const state = visualState();
    if (state === "connected_right" || state === "timer_running_right") {
      collapseExpanded();
    } else if (rightBubbleKind() === "timer") {
      openTimerRunningBanner();
    } else if (popupPrefs().bluetooth && bluetooth()?.connected) {
      openBluetoothBanner();
    }
  }

  function computeSeekFromEvent(e: PointerEvent | MouseEvent, el: HTMLElement): number | null {
    const m = media();
    if (!m || m.duration_secs <= 0) return null;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    return ratio * m.duration_secs;
  }

  function handleScrubPointerDown(e: PointerEvent) {
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    const secs = computeSeekFromEvent(e, el);
    if (secs === null) return;
    setIsScrubbing(true);
    setLocalPosition(secs);
    el.setPointerCapture(e.pointerId);
  }

  function handleScrubPointerMove(e: PointerEvent) {
    if (!isScrubbing()) return;
    e.stopPropagation();
    const secs = computeSeekFromEvent(e, e.currentTarget as HTMLElement);
    if (secs !== null) setLocalPosition(secs);
  }

  function handleScrubPointerUp(e: PointerEvent) {
    if (!isScrubbing()) return;
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    if (el.hasPointerCapture(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }
    const secs = computeSeekFromEvent(e, el) ?? localPosition();
    setIsScrubbing(false);
    void sendMedia({ action: "seek", position_secs: secs });
  }

  function handleVolumeSliderClick(e: MouseEvent) {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const pct = Math.round(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * 100);
    setVolumePct(pct);
    if (IS_TAURI) void invoke("set_system_volume", { percent: pct }).catch(() => {});
    triggerSquishBloom("hud_volume", 1900);
  }

  function handleBrightnessSliderClick(e: MouseEvent) {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const pct = Math.round(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * 100);
    setBrightnessPct(pct);
    if (IS_TAURI) void invoke("set_system_brightness", { percent: pct }).catch(() => {});
    triggerSquishBloom("hud_brightness", 1900);
  }

  function handleToggleSilent(e: MouseEvent) {
    e.stopPropagation();
    const nextMute = !isMuted();
    setIsMuted(nextMute);
    if (IS_TAURI) void invoke("set_system_mute", { muted: nextMute }).catch(() => {});
    triggerSquishBloom("hud_silent", 2200);
  }

  function launchMiniApp(id: MiniAppId, e: MouseEvent) {
    e.stopPropagation();
    if (IS_TAURI) {
      void invoke("open_mini_app", { id }).catch(() => {});
    } else {
      window.location.hash = `#app/${id}`;
    }
    collapseExpanded();
  }

  const activeDeckMedia = createMemo(() => media() ?? IDLE_PLAYDECK_MEDIA);
  const hasRealMedia = createMemo(() => Boolean(media()));

  const handleArtworkError = (e: Event) => {
    const img = e.currentTarget as HTMLImageElement;
    if (img.getAttribute("src") !== DEFAULT_ARTWORK) {
      img.src = DEFAULT_ARTWORK;
    }
  };

  const progressPercent = createMemo(() => {
    const m = media();
    if (!m || m.duration_secs <= 0) return 0;
    return Math.max(0, Math.min(100, (localPosition() / m.duration_secs) * 100));
  });

  function renderCallCard(mt: () => MeetingSnapshot) {
    const btConnected = () => Boolean(bluetooth()?.connected);
    return (
      <div class="isla-call-card" onClick={(e) => e.stopPropagation()}>
        <div class="isla-call-top">
          <div class="isla-call-head-left">
            <MeetingAvatarBadge platformId={mt().platform_id} title={mt().title} />
            <div class="isla-call-meta">
              <span class="isla-call-title">{mt().title}</span>
              <span class="isla-call-sub">{mt().platform_label}</span>
            </div>
          </div>
          <button
            class="isla-call-info-btn"
            aria-label="Open Meeting Window"
            title={tr("Chuyển tới cửa sổ cuộc họp", "Focus meeting window")}
            onClick={() => void sendMeetingAction({ action: "focus_window", hwnd: mt().hwnd })}
          >
            <CallInfoIcon />
          </button>
        </div>

        <div class="isla-call-actions">
          {/* 1. Audio Output: White + Black Earbuds when BT connected; Dark + White Speaker otherwise */}
          <button
            class={`isla-call-btn ${btConnected() ? "is-active" : ""}`}
            aria-label="Audio Output"
            title={
              bluetooth()?.device_name ??
              tr("Chuyển đầu ra âm thanh (Win + Ctrl + V)", "Switch audio output (Win + Ctrl + V)")
            }
            onClick={() => void sendMeetingAction({ action: "open_audio_output" })}
          >
            <Show
              when={btConnected()}
              fallback={<CallSpeakerIcon />}
            >
              <EarbudsIcon size={24} color="#000000" />
            </Show>
          </button>

          {/* 2. Microphone Toggle: White + Black Mic when live; Dark + Slash when muted */}
          <button
            class={`isla-call-btn ${!mt().mic_muted ? "is-active" : ""}`}
            aria-label={mt().mic_muted ? "Unmute Microphone" : "Mute Microphone"}
            title={mt().mic_muted ? tr("Bật mic", "Unmute mic") : tr("Tắt mic", "Mute mic")}
            onClick={() => void sendMeetingAction({ action: "toggle_mic" })}
          >
            <CallMicIcon muted={mt().mic_muted} />
          </button>

          {/* 3. Camera Toggle: White when active; Dark when off */}
          <button
            class={`isla-call-btn ${mt().camera_active ? "is-active" : ""}`}
            aria-label={mt().camera_active ? "Turn Camera Off" : "Turn Camera On"}
            title={tr("Bật / Tắt Camera", "Toggle Camera")}
            onClick={() =>
              void sendMeetingAction({
                action: "toggle_camera",
                hwnd: mt().hwnd,
                platform_id: mt().platform_id,
              })
            }
          >
            <CallCameraIcon />
          </button>

          {/* 4. End Call / Hang Up: Wide iOS Red Pill */}
          <button
            class="isla-call-btn is-hangup"
            aria-label="End Call"
            title={tr("Kết thúc / Chuyển tới cuộc họp", "End / Focus meeting")}
            onClick={() =>
              void sendMeetingAction({
                action: "end_call",
                hwnd: mt().hwnd,
                platform_id: mt().platform_id,
              })
            }
          >
            <CallHangupIcon />
          </button>
        </div>
      </div>
    );
  }

  function renderTimerRunningCard() {
    return (
      <div class="isla-timer-running" onClick={(e) => e.stopPropagation()}>
        <div class="isla-timer-run-actions">
          <button
            class="isla-timer-circle-btn is-pause"
            aria-label={timerRunning() ? "Pause Timer" : "Resume Timer"}
            title={timerRunning() ? tr("Tạm dừng", "Pause") : tr("Tiếp tục", "Resume")}
            onClick={toggleTimerPause}
          >
            <Show when={timerRunning()} fallback={<TimerPlayIcon />}>
              <TimerPauseIcon />
            </Show>
          </button>
          <button
            class="isla-timer-circle-btn is-cancel"
            aria-label="Cancel Timer"
            title={tr("Hủy hẹn giờ", "Cancel timer")}
            onClick={cancelTimer}
          >
            <TimerCancelIcon />
          </button>
        </div>
        <BlurMorphDigits value={formatElapsed(timerRemainingSecs())} class="isla-timer-run-digits" />
      </div>
    );
  }

  return (
    <main
      class="isla-stage"
      data-component="isla-notch-shell"
      onClick={(e) => {
        if (e.target === e.currentTarget) collapseExpanded();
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
            <feGaussianBlur in="SourceGraphic" stdDeviation="6.4" result="blur" />
            <feColorMatrix
              in="blur"
              type="matrix"
              values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -11.6"
              result="goo"
            />
            <feComposite in="SourceGraphic" in2="goo" operator="atop" />
          </filter>
          {/* True Apple Horizontal Directional Motion Blur for Timer Dial swipe */}
          <filter id="isla-dial-motion-blur" x="-15%" y="-10%" width="130%" height="120%">
            <feGaussianBlur in="SourceGraphic" stdDeviation={`${dialBlurPx().toFixed(2)} 0`} />
          </filter>
        </defs>
      </svg>

      <div
        ref={clusterRef}
        class={[
          "isla-notch-cluster",
          hovered() ? "is-hovered" : "",
          useGoo() ? "use-goo" : "",
          blooming() ? "is-blooming" : "",
          absorbingSide() ? "is-absorbing-side" : "",
          collapsingStage1() ? "is-collapsing-stage1" : "",
          collapsingRebound() ? "is-collapsing-rebound" : "",
          stretchingWings() ? "is-stretching-wings" : "",
          hudCross() ? "is-hud-cross" : "",
          contentExiting() ? "is-content-exiting" : "",
          overlayHiding() ? "is-overlay-hiding" : "",
          overlayEntering() ? "is-overlay-entering" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        data-state={visualState()}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onContextMenu={handleContextMenu}
      >
        <div class="isla-jelly-backdrop" aria-hidden="true">
          <div class="isla-left-bubble-shape" />
          <div class="isla-pill-shape" />
          <div class="isla-bubble-shape" />
        </div>

        <div class="isla-foreground">
          {/* Left Bubble: Active Meeting Circle when Media is playing OR blooms into `call_left` */}
          <div
            role="button"
            tabIndex={0}
            class="isla-left-bubble-content"
            aria-label={effectiveMeeting()?.title ?? "Active Call"}
            onClick={handleLeftBubbleClick}
          >
            <Show
              when={renderedState() === "call_left" && effectiveMeeting()}
              fallback={<CallPhoneIcon size={17} color="#30D158" />}
            >
              {(mt) => renderCallCard(mt)}
            </Show>
          </div>

          <div
            class="isla-pill-content"
            role="button"
            tabIndex={0}
            aria-label="iSla Dynamic Notch"
            onClick={handlePillClick}
          >
            {/* Compact Privacy-Only Pill */}
            <Show when={renderedState() === "privacy"}>
              <div class="isla-privacy-only-row">
                <PrivacyDots privacy={effectivePrivacy()} />
              </div>
            </Show>

            {/* Privacy Alert Popup */}
            <Show when={renderedState() === "privacy_alert"}>
              <div class="isla-privacy-alert">
                <div class="isla-privacy-alert-left">
                  <div class="isla-privacy-alert-icons">
                    <Show when={effectivePrivacy().camera}>
                      <CameraSensorIcon />
                    </Show>
                    <Show when={effectivePrivacy().microphone}>
                      <MicSensorIcon />
                    </Show>
                    <Show
                      when={
                        effectivePrivacy().location &&
                        !effectivePrivacy().camera &&
                        !effectivePrivacy().microphone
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
                <PrivacyDots privacy={effectivePrivacy()} large />
              </div>
            </Show>

            {/* 1:1 Brightness Slider HUD */}
            <Show when={renderedState() === "hud_brightness"}>
              <div class="isla-hud-slider-card" onClick={(e) => e.stopPropagation()}>
                <BrightnessSunIcon />
                <div class="isla-hud-bar-hit" onClick={handleBrightnessSliderClick}>
                  <div class="isla-hud-bar-track">
                    <div class="isla-hud-bar-fill" style={{ width: `${brightnessPct()}%` }} />
                  </div>
                </div>
                <span class="isla-hud-pct">{brightnessPct()} %</span>
              </div>
            </Show>

            {/* 1:1 Volume Slider HUD */}
            <Show when={renderedState() === "hud_volume"}>
              <div class="isla-hud-slider-card" onClick={(e) => e.stopPropagation()}>
                <VolumeSpeakerIcon level={volumePct()} />
                <div class="isla-hud-bar-hit" onClick={handleVolumeSliderClick}>
                  <div class="isla-hud-bar-track">
                    <div class="isla-hud-bar-fill" style={{ width: `${volumePct()}%` }} />
                  </div>
                </div>
                <span class="isla-hud-pct">{volumePct()} %</span>
              </div>
            </Show>

            {/* 1:1 SilentMode ON / OFF HUD */}
            <Show when={renderedState() === "hud_silent"}>
              <div class="isla-hud-silent-card" onClick={(e) => e.stopPropagation()}>
                <div class="isla-hud-silent-left">
                  <SilentBellIcon muted={isMuted()} />
                  <div class="isla-hud-silent-meta">
                    <span class="isla-hud-silent-label">SilentMode</span>
                    <span class="isla-hud-silent-state">{isMuted() ? "ON" : "OFF"}</span>
                  </div>
                </div>
                <button class="isla-hud-silent-btn" onClick={handleToggleSilent}>
                  {isMuted() ? "Unmute" : "Mute"}
                </button>
              </div>
            </Show>

            {/* 1:1 CapLock ON / OFF HUD */}
            <Show when={renderedState() === "hud_capslock"}>
              <div class="isla-hud-silent-card" onClick={(e) => e.stopPropagation()}>
                <div class="isla-hud-silent-left">
                  <span class="isla-capslock-glyph">{capsLockOn() ? "A" : "a"}</span>
                  <div class="isla-hud-silent-meta">
                    <span class="isla-hud-silent-label">CapLock</span>
                    <span class="isla-hud-silent-state">{capsLockOn() ? "On" : "Off"}</span>
                  </div>
                </div>
                <button
                  class="isla-hud-silent-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCapsLockOn((v) => !v);
                    if (IS_TAURI) void invoke("toggle_system_capslock").catch(() => {});
                    triggerSquishBloom("hud_capslock", 2100);
                  }}
                >
                  {capsLockOn() ? "OFF" : "ON"}
                </button>
              </div>
            </Show>

            {/* 1:1 Input Language Switch HUD */}
            <Show when={renderedState() === "hud_language"}>
              <div class="isla-hud-silent-card" onClick={(e) => e.stopPropagation()}>
                <div class="isla-hud-silent-left">
                  <span class="isla-lang-glyph">{langCode()}</span>
                  <div class="isla-hud-silent-meta">
                    <span class="isla-hud-silent-label">Language</span>
                    <span class="isla-hud-silent-state">{langName()}</span>
                  </div>
                </div>
                <button
                  class="isla-hud-silent-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (IS_TAURI) void invoke("switch_system_language").catch(() => {});
                    triggerSquishBloom("hud_language", 2100);
                  }}
                >
                  Switch
                </button>
              </div>
            </Show>

            {/* 1:1 Arrow Keys & Win+Arrow Window Snap Position HUD */}
            <Show when={renderedState() === "hud_arrows"}>
              <Show
                when={arrowWinSnap()}
                fallback={
                  <div class="isla-hud-arrows-card" onClick={(e) => e.stopPropagation()}>
                    <span class={`isla-arrow-slot ${activeArrow() === "left" ? "is-lit" : ""}`}>
                      <ArrowHudLeftIcon />
                    </span>
                    <span class={`isla-arrow-slot ${activeArrow() === "up" ? "is-lit" : ""}`}>
                      <ArrowHudUpIcon />
                    </span>
                    <span class={`isla-arrow-slot ${activeArrow() === "down" ? "is-lit" : ""}`}>
                      <ArrowHudDownIcon />
                    </span>
                    <span class={`isla-arrow-slot ${activeArrow() === "right" ? "is-lit" : ""}`}>
                      <ArrowHudRightIcon />
                    </span>
                  </div>
                }
              >
                {(_) => {
                  const zone = () => arrowSnapZone();
                  const leftZone = () =>
                    zone() === "top_left" || zone() === "bottom_left" ? zone() : "left_half";
                  const upZone = () => (zone() === "top_half" ? "top_half" : "maximized");
                  const downZone = () =>
                    zone() === "minimized"
                      ? "minimized"
                      : zone() === "bottom_half"
                        ? "bottom_half"
                        : "restored";
                  const rightZone = () =>
                    zone() === "top_right" || zone() === "bottom_right" ? zone() : "right_half";

                  const leftLit = () =>
                    zone() === "left_half" || zone() === "top_left" || zone() === "bottom_left";
                  const upLit = () => zone() === "maximized" || zone() === "top_half";
                  const downLit = () =>
                    zone() === "restored" || zone() === "minimized" || zone() === "bottom_half";
                  const rightLit = () =>
                    zone() === "right_half" || zone() === "top_right" || zone() === "bottom_right";

                  return (
                    <div class="isla-hud-arrows-card" onClick={(e) => e.stopPropagation()}>
                      <span class={`isla-arrow-slot ${leftLit() ? "is-lit" : ""}`}>
                        <WindowSnapZoneIcon zone={leftZone()} />
                      </span>
                      <span class={`isla-arrow-slot ${upLit() ? "is-lit" : ""}`}>
                        <WindowSnapZoneIcon zone={upZone()} />
                      </span>
                      <span class={`isla-arrow-slot ${downLit() ? "is-lit" : ""}`}>
                        <WindowSnapZoneIcon zone={downZone()} />
                      </span>
                      <span class={`isla-arrow-slot ${rightLit() ? "is-lit" : ""}`}>
                        <WindowSnapZoneIcon zone={rightZone()} />
                      </span>
                    </div>
                  );
                }}
              </Show>
            </Show>

            {/* 1:1 Clipboard Copy Toast (Real text with ellipsis, or italic Image/File!) */}
            <Show when={renderedState() === "hud_copy"}>
              <div class="isla-hud-copy-card">
                <div class="isla-hud-copy-left">
                  <ClipboardLayersIcon />
                  <div class="isla-hud-copy-meta">
                    <span
                      class={`isla-hud-copy-title ${copyIsItalic() ? "is-italic" : ""}`}
                    >
                      {copyIsItalic()
                        ? copyPreview() === "Hình ảnh"
                          ? tr("Hình ảnh", "Image")
                          : copyPreview() === "Âm thanh"
                            ? tr("Âm thanh", "Audio")
                            : copyPreview() === "Dữ liệu"
                              ? tr("Dữ liệu", "Data")
                              : tr("Tệp tin", "Files")
                        : copyPreview() || tr("Nội dung sao chép", "Copied content")}
                    </span>
                    <span class="isla-hud-copy-sub">{tr("Đã sao chép", "Copied")}</span>
                  </div>
                </div>
                <CopyCheckCircleIcon />
              </div>
            </Show>

            {/* macOS Mini-App Quick Launcher (Right-Click on Notch — 1:1 Live Squircle Icons) */}
            <Show when={renderedState() === "launcher"}>
              <div class="isla-launcher-card" onClick={(e) => e.stopPropagation()}>
                <button
                  class="isla-app-tile"
                  onClick={(e) => {
                    e.stopPropagation();
                    openExpanded(timerActive() ? "timer_running" : "timer_setup");
                  }}
                  title={tr("Đồng hồ & Hẹn giờ", "Clock & Timer")}
                >
                  <span class="isla-app-icon-box">
                    <LiveClockAppIcon size={38} />
                  </span>
                  <span class="isla-app-tile-label">{tr("Đồng hồ", "Clock")}</span>
                </button>
                <For each={MINI_APP_DOCK}>
                  {(item) => (
                    <button
                      class="isla-app-tile"
                      onClick={(e) => launchMiniApp(item.id, e)}
                      title={tr(item.vi, item.en)}
                    >
                      <span class="isla-app-icon-box">
                        {renderDockIcon(item.id)}
                      </span>
                      <span class="isla-app-tile-label">{tr(item.vi, item.en)}</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>

            {/* 1:1 Airplane Mode Card (Windows Airplane Mode ON/OFF) */}
            <Show when={renderedState() === "hud_airplane"}>
              <div class="isla-net-card" onClick={(e) => e.stopPropagation()}>
                <div class="isla-net-top">
                  <AirplaneIcon />
                  <div class="isla-net-meta">
                    <span class="isla-net-title">
                      {network().airplane_mode
                        ? tr(
                            "Chế độ máy bay đang bật · Tắt để dùng mạng",
                            "Turn Off Airplane Mode or Use Wi-Fi to Access Data"
                          )
                        : tr("Đã tắt Chế độ máy bay", "Airplane Mode Turned Off")}
                    </span>
                  </div>
                </div>
                <div class="isla-net-actions">
                  <button
                    class="isla-net-btn"
                    onClick={(e) => openSystemSettings("airplane", e)}
                  >
                    {tr("Mở Cài đặt", "Open Settings")}
                  </button>
                </div>
              </div>
            </Show>

            {/* 1:1 Wi-Fi / Network Status Card (Adapted for Windows PC/Laptop) */}
            <Show when={renderedState() === "hud_wifi"}>
              <div class="isla-net-card" onClick={(e) => e.stopPropagation()}>
                <div class="isla-net-top">
                  <NetworkSignalIcon connected={network().connected} />
                  <div class="isla-net-meta">
                    <span class="isla-net-title">
                      {network().connected ? "Wi-Fi Connected" : "Wi-Fi is Turned Off"}
                    </span>
                    <span class="isla-net-sub">
                      {network().connected
                        ? `Connected to ${network().network_name ?? "Network"} · Internet access.`
                        : "Turn on Wi-Fi or connect Ethernet to access data."}
                    </span>
                  </div>
                </div>
                <div class="isla-net-actions">
                  <button
                    class="isla-net-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      collapseExpanded();
                    }}
                  >
                    OK
                  </button>
                  <button
                    class="isla-net-btn is-blue"
                    onClick={(e) => openSystemSettings("wifi", e)}
                  >
                    Settings
                  </button>
                </div>
              </div>
            </Show>

            {/* 1:1 Apple "hello"-style Handwritten "Welcome to iSla" Startup / Unlock / Lock Bloom Pill */}
            <Show when={renderedState() === "hud_welcome"}>
              <div class="isla-welcome-hud" onClick={() => collapseExpanded()}>
                <AppleWelcomeIslaEffect
                  speed={welcomeReason() === "lock" ? 0.75 : 0.9}
                  leadDelay={0.22}
                />
              </div>
            </Show>

            {/* 1:1 Full Screen Mode & Gaming Mode Pill (pop up then smoothly retract & hide) */}
            <Show when={renderedState() === "hud_fullscreen" || renderedState() === "hud_gaming"}>
              <div class="isla-mode-hud">
                <ModeOrbIcon />
                <span class="isla-mode-label">
                  {renderedState() === "hud_gaming" ? "Gaming Mode" : "Full Screen Mode"}
                </span>
              </div>
            </Show>

            {/* 1:1 Battery Charging & Low Battery HUD (`hud_charging`, `hud_low_battery`) */}
            <Show
              when={renderedState() === "hud_charging" || renderedState() === "hud_low_battery"}
            >
              {(_) => {
                const isCharging = () => renderedState() === "hud_charging";
                return (
                  <div class="isla-battery-hud" onClick={() => collapseExpanded()}>
                    <div class="isla-battery-hud-left">
                      <div class="isla-battery-hud-top">
                        <span
                          class={`isla-battery-dot ${isCharging() ? "is-green" : "is-red"}`}
                        />
                        <span
                          class={`isla-battery-pct ${isCharging() ? "is-green" : "is-red"}`}
                        >
                          {battery().percent}%
                        </span>
                      </div>
                      <span class="isla-battery-status-text">
                        {isCharging() ? "Charging" : "Low Battery"}
                      </span>
                    </div>
                    <div class="isla-battery-hud-right">
                      <Show when={isCharging()}>
                        <ChargingBoltIcon />
                      </Show>
                      <BatteryCapsuleBadge
                        percent={battery().percent}
                        charging={isCharging()}
                      />
                    </div>
                  </div>
                );
              }}
            </Show>

            {/* Compact Timer on Main Island (when NO media/call is active) */}
            <Show when={renderedState() === "timer_compact" && timerActive()}>
              <div class="isla-compact-row">
                <TimerDialIcon size={20} />
                <div class="isla-compact-right">
                  <PrivacyDots privacy={effectivePrivacy()} />
                  <span class="isla-timer-compact-time">
                    {formatElapsed(timerRemainingSecs())}
                  </span>
                </div>
              </div>
            </Show>

            {/* 1:1 Set Timer Dial Picker (Apple Horizontal Directional Blur + Numeric Blur Morph) */}
            <Show when={renderedState() === "timer_setup"}>
              <div class="isla-timer-setup" onClick={(e) => e.stopPropagation()}>
                <div
                  class="isla-dial-viewport"
                  onPointerDown={handleDialPointerDown}
                  onPointerMove={handleDialPointerMove}
                  onPointerUp={handleDialPointerUp}
                  onPointerCancel={handleDialPointerUp}
                  onWheel={handleDialWheel}
                  title={tr("Kéo trái / phải hoặc lăn chuột để chỉnh phút", "Drag left/right or scroll to adjust minutes")}
                >
                  <div
                    class={`isla-dial-track ${dialExpanded() ? "is-expanded" : ""} ${
                      dialZooming() ? "is-zooming" : ""
                    } ${!dialDragging() && !dialZooming() ? "is-snapping" : ""}`}
                    style={{
                      "--dial-step": `${dialStepPx().toFixed(3)}px`,
                      transform: `translateX(${-(
                        (dialMinutes() - 1) * dialStepPx() +
                        dialStepPx() / 2
                      ).toFixed(2)}px)`,
                      filter: dialBlurPx() > 0.08 ? "url(#isla-dial-motion-blur)" : "none",
                    }}
                  >
                    <For each={DIAL_TICKS}>
                      {(minute) => {
                        const isTen = minute % 10 === 0;
                        const isFiveOnly = minute % 5 === 0 && !isTen;
                        const selected = () => Math.round(dialMinutes());
                        return (
                          <div class="isla-dial-tick-col">
                            <Show when={isTen || isFiveOnly}>
                              <span
                                class={`isla-dial-num ${isFiveOnly ? "is-five-only" : "is-ten"}`}
                              >
                                {minute}
                              </span>
                            </Show>
                            <span
                              class={`isla-dial-bar ${isTen ? "is-major" : ""} ${
                                isFiveOnly ? "is-five" : ""
                              } ${minute <= selected() ? "is-filled" : ""} ${
                                minute === selected() ? "is-current" : ""
                              }`}
                            />
                          </div>
                        );
                      }}
                    </For>
                  </div>
                  <div class="isla-dial-pointer" />
                </div>

                <div class="isla-timer-setup-bottom">
                  <button class="isla-timer-start-btn" onClick={startConfiguredTimer}>
                    Start
                  </button>
                  <BlurMorphDigits
                    value={`${Math.round(dialMinutes())}:00`}
                    class="isla-timer-big-readout"
                  />
                </div>
              </div>
            </Show>

            {/* 1:1 Center-Origin Active Running Timer Card */}
            <Show when={renderedState() === "timer_running" && timerActive()}>
              {renderTimerRunningCard()}
            </Show>

            {/* Compact Meeting on Main Island (when NO media is playing) */}
            <Show
              when={(renderedState() === "call" || renderedState() === "call_with_bt") && effectiveMeeting()}
            >
              {(_) => (
                <div class="isla-compact-row">
                  <div class="isla-call-compact-left">
                    <CallPhoneIcon size={15} color="#30D158" />
                    <span class="isla-call-timer">{formatElapsed(callElapsedSecs())}</span>
                  </div>
                  <div class="isla-compact-right">
                    <PrivacyDots privacy={effectivePrivacy()} />
                    <Show when={renderedState() === "call"}>
                      <AudioWaveform playing={!effectiveMeeting()?.mic_muted} compact tone="call" />
                    </Show>
                  </div>
                </div>
              )}
            </Show>

            {/* Center-Origin 1:1 Call Card (when NO media is playing) */}
            <Show when={renderedState() === "call_card" && effectiveMeeting()}>
              {(mt) => renderCallCard(mt)}
            </Show>

            {/* Compact Media: Playing & Playing-with-Left-Call-Bubble */}
            <Show
              when={
                (renderedState() === "playing" || renderedState() === "playing_with_call") &&
                effectiveMedia()
              }
            >
              {(m) => (
                <div class="isla-compact-row">
                  <div class="isla-art-flip-stage is-compact">
                    <img
                      class={`isla-compact-art ${artFlipClass()}`}
                      src={m().artwork_data_url || DEFAULT_ARTWORK}
                      onError={handleArtworkError}
                      alt=""
                    />
                  </div>
                  <div class="isla-compact-right">
                    <PrivacyDots privacy={effectivePrivacy()} />
                    <AudioWaveform playing={m().is_playing} compact />
                  </div>
                </div>
              )}
            </Show>

            {/* Compact Dual/Triple Mode Center Pill: During Playback (+ optional Left Call Bubble) */}
            <Show
              when={
                (renderedState() === "during_playback" ||
                  renderedState() === "during_playback_with_call") &&
                effectiveMedia()
              }
            >
              {(m) => (
                <div class="isla-compact-row">
                  <div class="isla-art-flip-stage is-compact">
                    <img
                      class={`isla-compact-art ${artFlipClass()}`}
                      src={m().artwork_data_url || DEFAULT_ARTWORK}
                      onError={handleArtworkError}
                      alt=""
                    />
                  </div>
                  <div class="isla-compact-right">
                    <PrivacyDots privacy={effectivePrivacy()} />
                  </div>
                </div>
              )}
            </Show>

            {/* Compact Bluetooth: Connect */}
            <Show when={renderedState() === "connect" && popupPrefs().bluetooth && bluetooth()}>
              {(bt) => (
                <div class="isla-compact-row is-connect">
                  <EarbudsIcon size={21} />
                  <div class="isla-compact-right">
                    <PrivacyDots privacy={effectivePrivacy()} />
                    <BatteryRing percent={bt().battery_percent ?? 100} size="mini" />
                  </div>
                </div>
              )}
            </Show>

            {/* Expanded Media Card: Playdeck */}
            <Show when={renderedState() === "playdeck"}>
              <div class="isla-playdeck" onClick={(e) => e.stopPropagation()}>
                <div class="isla-playdeck-top">
                  <div class="isla-art-flip-stage is-playdeck">
                    <img
                      class={`isla-playdeck-art ${artFlipClass()}`}
                      src={activeDeckMedia().artwork_data_url || DEFAULT_ARTWORK}
                      onError={handleArtworkError}
                      alt={activeDeckMedia().title}
                    />
                  </div>
                  <div class="isla-playdeck-meta">
                    <div class="isla-playdeck-title">{activeDeckMedia().title}</div>
                    <div class="isla-playdeck-artist">
                      {activeDeckMedia().artist || "Unknown Artist"}
                    </div>
                  </div>
                  <div class="isla-compact-right">
                    <PrivacyDots privacy={effectivePrivacy()} />
                    <div
                      class="isla-playdeck-icon-ring"
                      title="Right-click Notch for Apps · Click to collapse"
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
                  <div
                    class="isla-scrub-hit"
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={handleScrubPointerDown}
                    onPointerMove={handleScrubPointerMove}
                    onPointerUp={handleScrubPointerUp}
                    onPointerCancel={handleScrubPointerUp}
                    title="Click or drag to seek"
                  >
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
                    title={bluetooth()?.device_name ?? "Open Apps"}
                    onClick={() => {
                      if (popupPrefs().bluetooth && bluetooth()?.connected) {
                        openBluetoothBanner();
                      } else {
                        triggerSquishBloom("launcher");
                      }
                    }}
                  >
                    <AirPlayIcon />
                  </button>
                </div>
              </div>
            </Show>

            {/* Center-Origin Bluetooth Connected */}
            <Show when={renderedState() === "connected" && popupPrefs().bluetooth && bluetooth()}>
              {(bt) => (
                <div class="isla-connected">
                  <div class="isla-connected-left">
                    <Earbuds3DIcon size={44} />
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

          {/* Right Bubble: Timer (`timer_running_right`) OR Earbuds (`connected_right`) */}
          <div
            role="button"
            tabIndex={0}
            class="isla-bubble-content"
            aria-label={
              rightBubbleKind() === "timer"
                ? "Active Timer"
                : bluetooth()?.device_name ?? "Bluetooth Earbuds"
            }
            onClick={handleBubbleClick}
          >
            <Show
              when={renderedState() === "timer_running_right" && timerActive()}
              fallback={
                <Show
                  when={
                    renderedState() === "connected_right" &&
                    popupPrefs().bluetooth &&
                    bluetooth()
                  }
                  fallback={
                    <Show
                      when={(rightBubbleKind() ?? lastRightBubbleKind()) === "timer"}
                      fallback={<EarbudsIcon size={21} />}
                    >
                      <TimerDialIcon size={19} />
                    </Show>
                  }
                >
                  {(bt) => (
                    <div class="isla-connected">
                      <div class="isla-connected-left">
                        <Earbuds3DIcon size={44} />
                        <div class="isla-connected-meta">
                          <span class="isla-connected-sub">Connected</span>
                          <span class="isla-connected-name">{bt().device_name}</span>
                        </div>
                      </div>
                      <BatteryRing percent={bt().battery_percent ?? 100} size="large" />
                    </div>
                  )}
                </Show>
              }
            >
              {renderTimerRunningCard()}
            </Show>
          </div>
        </div>
      </div>
    </main>
  );
}
