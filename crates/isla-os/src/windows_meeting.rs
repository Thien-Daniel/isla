//! Real-time Meeting & Call detector + live controls for Windows (Desktop Apps & Browsers).
//!
//! Detects active calls across:
//! - **Desktop Apps:** Zoom (`zoom.exe`), Discord (`discord*.exe`), Microsoft Teams (`ms-teams.exe`,
//!   `teams.exe`), Zalo (`zalo.exe`), Messenger (`messenger.exe`), Slack (`slack.exe`), Webex.
//! - **Browsers (INCLUDING BACKGROUND TABS!):** Chrome, Edge, Brave, Firefox, Opera, Vivaldi, Arc,
//!   CocCoc, Zen. Uses Windows **UI Automation (`IUIAutomation`)** on the browser's top `Tab` strip
//!   whenever a browser is actively capturing mic/camera — reading EVERY open foreground AND
//!   background tab title (plus Chrome/Edge's live `"Microphone recording"` / `"Camera and microphone"`
//!   accessibility indicator!) so a Zoom / Meet / Discord call running in a background tab is ALWAYS
//!   identified accurately (never mislabeling an unrelated active tab!).
//!
//! Also provides real native hardware controls:
//! - **Toggle Microphone Mute:** CoreAudio `IAudioEndpointVolume::SetMute` across active `eCapture` devices.
//! - **Audio Output Picker:** Triggers Windows 11 native Quick Audio Output switcher (`Win + Ctrl + V`).
//! - **Focus Window (+ Switch to Background Tab!) / Toggle Camera / End Call**.

use core::ffi::c_void;
use std::collections::HashSet;
use std::mem::size_of;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use windows::core::{Interface, PWSTR, VARIANT};
use windows::Win32::Foundation::{CloseHandle, BOOL, HWND, LPARAM};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{
    eCapture, eCommunications, eConsole, eRender, AudioSessionStateActive, EDataFlow,
    IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator, MMDeviceEnumerator,
    DEVICE_STATE_ACTIVE,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_FORMAT, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationInvokePattern, IUIAutomationSelectionItemPattern,
    TreeScope_Descendants, UIA_ControlTypePropertyId, UIA_InvokePatternId,
    UIA_SelectionItemPatternId,
};

const UIA_BUTTON_CONTROL_TYPE_I32: i32 = 50000;
const UIA_TAB_CONTROL_TYPE_I32: i32 = 50018;
const UIA_TAB_ITEM_CONTROL_TYPE_I32: i32 = 50019;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS,
    KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, MAPVK_VK_TO_VSC, VIRTUAL_KEY, VK_CONTROL, VK_E,
    VK_H, VK_LWIN, VK_MENU, VK_O, VK_Q, VK_RETURN, VK_SHIFT, VK_V,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetClassNameW, GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
    IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindow, SW_RESTORE,
};

use crate::{MeetingAction, MeetingSnapshot, OsBridgeError, PrivacyDotsSnapshot};

#[derive(Debug, Clone)]
struct RememberedMeeting {
    exe_name: String,
    title: String,
    platform_id: String,
    platform_label: String,
    hwnd: isize,
    tab_name: Option<String>,
    started_at_unix: u64,
    last_seen: Instant,
}

static LAST_MEETING: Mutex<Option<RememberedMeeting>> = Mutex::new(None);

const DISCORD_STARTUP_GRACE: Duration = Duration::from_secs(20);
const DISCORD_DUAL_CONFIRM: Duration = Duration::from_millis(2600);
const DISCORD_CAPTURE_ONLY_CONFIRM: Duration = Duration::from_millis(8000);

const DISCORD_DISCONNECT_KEYWORDS: &[&str] = &[
    "disconnect",
    "ngắt kết nối",
    "déconnexion",
    "trennen",
    "desconectar",
];

#[derive(Debug, Default)]
struct DiscordLifecycleState {
    hydrated: bool,
    active_since: Option<Instant>,
    warming_up: bool,
}

static DISCORD_LIFECYCLE: Mutex<DiscordLifecycleState> = Mutex::new(DiscordLifecycleState {
    hydrated: false,
    active_since: None,
    warming_up: false,
});

#[derive(Debug, Default)]
struct DiscordConfirmGate {
    pending: Option<(String, Instant)>,
}

impl DiscordConfirmGate {
    fn clear(&mut self) {
        self.pending = None;
    }

    fn observe(&mut self, exe_name: &str, has_render: bool, now: Instant) -> Option<Duration> {
        let required = if has_render {
            DISCORD_DUAL_CONFIRM
        } else {
            DISCORD_CAPTURE_ONLY_CONFIRM
        };
        match &self.pending {
            Some((prev_exe, since)) if prev_exe == exe_name => {
                let elapsed = now.saturating_duration_since(*since);
                if elapsed >= required {
                    self.pending = None;
                    Some(elapsed)
                } else {
                    None
                }
            }
            _ => {
                self.pending = Some((exe_name.to_string(), now));
                None
            }
        }
    }
}

static PENDING_DISCORD: Mutex<DiscordConfirmGate> = Mutex::new(DiscordConfirmGate { pending: None });

fn is_discord_exe(exe_name: &str) -> bool {
    matches!(
        exe_name,
        "discord.exe" | "discordptb.exe" | "discordcanary.exe"
    )
}

fn update_discord_lifecycle(
    windows: &[WindowCandidate],
    capture_exes: &HashSet<String>,
    render_exes: &HashSet<String>,
) -> bool {
    let discord_wins: Vec<&WindowCandidate> = windows
        .iter()
        .filter(|w| is_discord_exe(&w.exe_name))
        .collect();
    let has_updater_splash = discord_wins
        .iter()
        .any(|w| w.title.to_lowercase().contains("discord updater"));
    let has_settled_win = discord_wins
        .iter()
        .any(|w| !is_discord_startup_title(&w.title));
    let any_discord_present = !discord_wins.is_empty()
        || capture_exes.iter().any(|e| is_discord_exe(e))
        || render_exes.iter().any(|e| is_discord_exe(e));

    let Ok(mut state) = DISCORD_LIFECYCLE.lock() else {
        return false;
    };
    let now = Instant::now();

    if !state.hydrated {
        state.hydrated = true;
        if has_settled_win && !has_updater_splash {
            // Already open before iSla launched: treat as already warmed up.
            state.active_since = now.checked_sub(Duration::from_secs(30)).or(Some(now));
        } else if any_discord_present {
            state.active_since = Some(now);
        }
    } else if !any_discord_present {
        state.active_since = None;
        state.warming_up = false;
        return false;
    } else if has_updater_splash || state.active_since.is_none() {
        state.active_since = Some(now);
        state.warming_up = true;
        return true;
    }

    let warming = has_updater_splash
        || state
            .active_since
            .is_some_and(|t| now.saturating_duration_since(t) < DISCORD_STARTUP_GRACE);
    state.warming_up = warming;
    warming
}

pub(crate) fn is_discord_in_startup_grace() -> bool {
    DISCORD_LIFECYCLE
        .lock()
        .map(|s| s.warming_up)
        .unwrap_or(false)
}

fn is_discord_startup_title(raw: &str) -> bool {
    let lower = raw.trim().to_lowercase();
    lower.is_empty() || lower == "discord" || lower.contains("discord updater")
}

fn is_remembered_meeting(exe_name: &str, platform_id: &str) -> bool {
    LAST_MEETING
        .lock()
        .ok()
        .and_then(|g| {
            g.as_ref()
                .map(|m| m.exe_name == exe_name && m.platform_id == platform_id)
        })
        .unwrap_or(false)
}

#[derive(Debug, Clone)]
struct WindowCandidate {
    hwnd: isize,
    exe_name: String,
    title: String,
}

struct MatchedMeeting {
    title: String,
    platform_id: String,
    platform_label: String,
    exe_name: String,
    hwnd: isize,
    tab_name: Option<String>,
    backdate_secs: u64,
}

const BROWSER_EXES: &[&str] = &[
    "chrome.exe",
    "msedge.exe",
    "brave.exe",
    "firefox.exe",
    "opera.exe",
    "vivaldi.exe",
    "arc.exe",
    "coccoc.exe",
    "browser.exe",
    "zen.exe",
];

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Polls active meetings across both desktop apps and web browsers (including background tabs!).
pub fn poll_active_meeting(privacy: PrivacyDotsSnapshot) -> Option<MeetingSnapshot> {
    let capture_exes = collect_active_audio_exes(eCapture);
    let render_exes = collect_active_audio_exes(eRender);
    let windows = enumerate_visible_windows();
    let discord_warming = update_discord_lifecycle(&windows, &capture_exes, &render_exes);

    let has_discord_capture = capture_exes.iter().any(|exe| is_discord_exe(exe));
    if !has_discord_capture || discord_warming {
        if let Ok(mut gate) = PENDING_DISCORD.lock() {
            gate.clear();
        }
    }

    let mic_muted = read_capture_mic_muted();
    let camera_active = privacy.camera;

    // 1. Direct match against visible desktop apps + ALL browser foreground & background tabs
    if let Some(m) =
        find_matching_meeting_window(&windows, &capture_exes, &render_exes, camera_active, discord_warming)
    {
        let started_at_unix = update_remembered_meeting(
            &m.exe_name,
            &m.title,
            &m.platform_id,
            &m.platform_label,
            m.hwnd,
            m.tab_name.clone(),
            m.backdate_secs,
        );
        return Some(MeetingSnapshot {
            title: m.title,
            platform_id: m.platform_id,
            platform_label: m.platform_label,
            is_browser: BROWSER_EXES.contains(&m.exe_name.as_str()),
            mic_muted,
            camera_active,
            hwnd: m.hwnd,
            started_at_unix,
        });
    }

    // 2. Keep remembered meeting alive if the same app/browser is still capturing audio/camera
    if let Ok(mut guard) = LAST_MEETING.lock() {
        if let Some(prev) = guard.as_mut() {
            let still_capturing = capture_exes.contains(&prev.exe_name)
                || (camera_active && prev.last_seen.elapsed().as_secs() < 10);
            if still_capturing {
                prev.last_seen = Instant::now();
                return Some(MeetingSnapshot {
                    title: prev.title.clone(),
                    platform_id: prev.platform_id.clone(),
                    platform_label: prev.platform_label.clone(),
                    is_browser: BROWSER_EXES.contains(&prev.exe_name.as_str()),
                    mic_muted,
                    camera_active,
                    hwnd: prev.hwnd,
                    started_at_unix: prev.started_at_unix,
                });
            }
            *guard = None;
        }
    }

    // 3. Clean fallback if a browser is capturing audio from an unknown web app (NEVER copy unrelated tab titles!)
    for exe in &capture_exes {
        if BROWSER_EXES.contains(&exe.as_str()) {
            let browser_win = windows.iter().find(|w| w.exe_name == *exe);
            let hwnd = browser_win.map(|w| w.hwnd).unwrap_or(0);
            let friendly = browser_friendly_name(exe);
            let title = "Cuộc họp đang diễn ra".to_string();
            let platform_label = format!("{} meeting", friendly);
            let started_at_unix =
                update_remembered_meeting(exe, &title, "browser", &platform_label, hwnd, None, 0);
            return Some(MeetingSnapshot {
                title,
                platform_id: "browser".to_string(),
                platform_label,
                is_browser: true,
                mic_muted,
                camera_active,
                hwnd,
                started_at_unix,
            });
        }
    }

    None
}

fn update_remembered_meeting(
    exe_name: &str,
    title: &str,
    platform_id: &str,
    platform_label: &str,
    hwnd: isize,
    tab_name: Option<String>,
    backdate_secs: u64,
) -> u64 {
    let mut guard = match LAST_MEETING.lock() {
        Ok(g) => g,
        Err(_) => return now_unix_secs(),
    };
    let started = match guard.as_ref() {
        Some(prev) if prev.exe_name == exe_name && prev.platform_id == platform_id => {
            prev.started_at_unix
        }
        _ => now_unix_secs().saturating_sub(backdate_secs),
    };
    *guard = Some(RememberedMeeting {
        exe_name: exe_name.to_string(),
        title: title.to_string(),
        platform_id: platform_id.to_string(),
        platform_label: platform_label.to_string(),
        hwnd,
        tab_name,
        started_at_unix: started,
        last_seen: Instant::now(),
    });
    started
}

fn find_matching_meeting_window(
    windows: &[WindowCandidate],
    capture_exes: &HashSet<String>,
    render_exes: &HashSet<String>,
    camera_active: bool,
    discord_warming: bool,
) -> Option<MatchedMeeting> {
    // Priority 1: Desktop Meeting Apps
    for w in windows {
        let exe = w.exe_name.as_str();
        let lower = w.title.to_lowercase();
        let is_capturing = capture_exes.contains(exe);

        if exe == "zoom.exe" || exe == "cpthost.exe" {
            let is_zoom_call_win = lower.contains("zoom meeting")
                || lower.contains("zoom webinar")
                || (is_capturing && !lower.eq("zoom workplace") && !lower.eq("zoom"));
            if is_zoom_call_win || is_capturing || (camera_active && lower.contains("zoom")) {
                return Some(MatchedMeeting {
                    title: clean_zoom_title(&w.title),
                    platform_id: "zoom".to_string(),
                    platform_label: "Zoom meeting".to_string(),
                    exe_name: w.exe_name.clone(),
                    hwnd: w.hwnd,
                    tab_name: None,
                    backdate_secs: 0,
                });
            }
        }

        if is_discord_exe(exe) {
            // Suppress Discord startup device probes & Voice Settings mic tests until a real call is confirmed.
            if is_capturing && !is_discord_startup_title(&w.title) {
                let backdate_secs = if is_remembered_meeting(exe, "discord") {
                    if let Ok(mut gate) = PENDING_DISCORD.lock() {
                        gate.clear();
                    }
                    0
                } else {
                    if discord_warming {
                        if let Ok(mut gate) = PENDING_DISCORD.lock() {
                            gate.clear();
                        }
                        continue;
                    }
                    let has_render = render_exes.contains(exe);
                    let confirmed = PENDING_DISCORD
                        .lock()
                        .ok()
                        .and_then(|mut gate| gate.observe(exe, has_render, Instant::now()));
                    let Some(elapsed) = confirmed else {
                        continue;
                    };
                    if discord_window_rejects_voice_call_uia(w.hwnd) {
                        if let Ok(mut gate) = PENDING_DISCORD.lock() {
                            gate.clear();
                        }
                        continue;
                    }
                    elapsed.as_secs()
                };
                return Some(MatchedMeeting {
                    title: clean_discord_title(&w.title),
                    platform_id: "discord".to_string(),
                    platform_label: "Discord meeting".to_string(),
                    exe_name: w.exe_name.clone(),
                    hwnd: w.hwnd,
                    tab_name: None,
                    backdate_secs,
                });
            }
        }

        if exe == "ms-teams.exe" || exe == "teams.exe" {
            if is_capturing || lower.contains("meeting |") || lower.contains("call |") {
                return Some(MatchedMeeting {
                    title: clean_generic_title(&w.title, "Microsoft Teams", "Teams Meeting"),
                    platform_id: "teams".to_string(),
                    platform_label: "Teams meeting".to_string(),
                    exe_name: w.exe_name.clone(),
                    hwnd: w.hwnd,
                    tab_name: None,
                    backdate_secs: 0,
                });
            }
        }

        if exe == "zalo.exe" {
            if is_capturing || lower.contains("zalo call") || lower.contains("cuộc gọi") {
                return Some(MatchedMeeting {
                    title: clean_generic_title(&w.title, "Zalo", "Zalo Call"),
                    platform_id: "zalo".to_string(),
                    platform_label: "Zalo call".to_string(),
                    exe_name: w.exe_name.clone(),
                    hwnd: w.hwnd,
                    tab_name: None,
                    backdate_secs: 0,
                });
            }
        }

        if exe == "messenger.exe" {
            if is_capturing || lower.contains("call") {
                return Some(MatchedMeeting {
                    title: clean_generic_title(&w.title, "Messenger", "Messenger Call"),
                    platform_id: "messenger".to_string(),
                    platform_label: "Messenger call".to_string(),
                    exe_name: w.exe_name.clone(),
                    hwnd: w.hwnd,
                    tab_name: None,
                    backdate_secs: 0,
                });
            }
        }

        if exe == "slack.exe" && is_capturing {
            return Some(MatchedMeeting {
                title: clean_generic_title(&w.title, "Slack", "Slack Huddle"),
                platform_id: "slack".to_string(),
                platform_label: "Slack huddle".to_string(),
                exe_name: w.exe_name.clone(),
                hwnd: w.hwnd,
                tab_name: None,
                backdate_secs: 0,
            });
        }
    }

    // Priority 2: Browser Meeting Tabs (Foreground AND Background Tabs via Windows UI Automation!)
    let mut best_score = 0u8;
    let mut best_match: Option<MatchedMeeting> = None;

    for w in windows {
        let exe = w.exe_name.as_str();
        if !BROWSER_EXES.contains(&exe) {
            continue;
        }
        let is_capturing = capture_exes.contains(exe) || camera_active;

        // 2a. Check foreground tab title first (zero UIA cost if already on meeting tab)
        let fg_clean = strip_browser_suffix(&w.title);
        if let Some((title, platform_id, platform_label)) =
            classify_browser_meeting_title(&fg_clean, is_capturing)
        {
            let score = if is_capturing { 90 } else { 70 };
            if score > best_score {
                best_score = score;
                best_match = Some(MatchedMeeting {
                    title,
                    platform_id,
                    platform_label,
                    exe_name: w.exe_name.clone(),
                    hwnd: w.hwnd,
                    tab_name: None,
                    backdate_secs: 0,
                });
            }
        }

        // 2b. Whenever this browser IS actively capturing mic/camera, scan ALL open background tabs
        // via UI Automation (`UIA_TabControlTypeId` -> `UIA_TabItemControlTypeId`)!
        if is_capturing {
            let tabs = scan_browser_tabs_uia(w.hwnd);
            for raw_tab in tabs {
                let has_media_badge = tab_has_capture_or_audio_badge(&raw_tab);
                let has_recording_badge = tab_has_recording_badge(&raw_tab);
                let clean_tab = strip_tab_status_suffixes(&raw_tab);

                if let Some((title, platform_id, platform_label)) =
                    classify_browser_meeting_title(&clean_tab, true)
                {
                    // Prefer the exact meeting tab that also carries Chrome/Edge's live mic/cam/audio badge!
                    let score = if has_recording_badge {
                        100
                    } else if has_media_badge {
                        95
                    } else {
                        85
                    };
                    if score > best_score {
                        best_score = score;
                        best_match = Some(MatchedMeeting {
                            title,
                            platform_id,
                            platform_label,
                            exe_name: w.exe_name.clone(),
                            hwnd: w.hwnd,
                            tab_name: Some(raw_tab),
                            backdate_secs: 0,
                        });
                    }
                } else if has_recording_badge && !clean_tab.is_empty() {
                    // Custom WebRTC interview portal actively recording mic/cam in a background tab
                    let score = 75;
                    if score > best_score {
                        best_score = score;
                        best_match = Some(MatchedMeeting {
                            title: clean_tab,
                            platform_id: "browser".to_string(),
                            platform_label: format!("{} meeting", browser_friendly_name(exe)),
                            exe_name: w.exe_name.clone(),
                            hwnd: w.hwnd,
                            tab_name: Some(raw_tab),
                            backdate_secs: 0,
                        });
                    }
                }
            }
        }
    }

    best_match
}

/// Classifies a clean browser tab title into `(title, platform_id, platform_label)`.
fn classify_browser_meeting_title(
    clean: &str,
    is_capturing: bool,
) -> Option<(String, String, String)> {
    let lower = clean.to_lowercase();

    // Google Meet (`Meet - xxx-yyyy-zzz` or `Google Meet`)
    if (lower.starts_with("meet - ")
        || lower.starts_with("meet – ")
        || lower.contains("google meet"))
        && (is_capturing || lower.starts_with("meet - ") || lower.starts_with("meet – "))
    {
        let title = clean
            .trim_start_matches("Meet - ")
            .trim_start_matches("Meet – ")
            .trim_start_matches("Google Meet - ")
            .trim()
            .to_string();
        let final_title = if title.is_empty() || title.eq_ignore_ascii_case("google meet") {
            "Google Meet".to_string()
        } else {
            title
        };
        return Some((final_title, "meet".to_string(), "Google Meet".to_string()));
    }

    // Zoom Web (`Phỏng vấn - Zoom`, `Zoom Meeting`, `Zoom Workplace`, etc.)
    if lower.contains("zoom meeting")
        || lower.contains("zoom workplace")
        || (lower.contains("zoom") && is_capturing)
    {
        return Some((
            clean_zoom_title(clean),
            "zoom".to_string(),
            "Zoom meeting".to_string(),
        ));
    }

    // Discord Web
    if lower.contains("discord") && is_capturing {
        return Some((
            clean_discord_title(clean),
            "discord".to_string(),
            "Discord meeting".to_string(),
        ));
    }

    // Microsoft Teams Web
    if (lower.contains("microsoft teams") || lower.ends_with("| teams")) && is_capturing {
        return Some((
            clean_generic_title(clean, "Microsoft Teams", "Teams Meeting"),
            "teams".to_string(),
            "Teams meeting".to_string(),
        ));
    }

    // Messenger Web
    if lower.contains("messenger") && is_capturing {
        return Some((
            clean_generic_title(clean, "Messenger", "Messenger Call"),
            "messenger".to_string(),
            "Messenger call".to_string(),
        ));
    }

    // Zalo Web
    if lower.contains("zalo") && is_capturing {
        return Some((
            clean_generic_title(clean, "Zalo", "Zalo Call"),
            "zalo".to_string(),
            "Zalo call".to_string(),
        ));
    }

    // Slack Web
    if lower.contains("slack") && is_capturing {
        return Some((
            clean_generic_title(clean, "Slack", "Slack Huddle"),
            "slack".to_string(),
            "Slack huddle".to_string(),
        ));
    }

    None
}

/// Checks if a browser TabItem's UIA Name carries Chrome/Edge/Firefox's live recording badge.
fn tab_has_recording_badge(raw: &str) -> bool {
    let lower = raw.to_lowercase();
    lower.contains("microphone")
        || lower.contains("camera")
        || lower.contains("recording")
        || lower.contains("sharing your screen")
        || lower.contains("sharing this tab")
        || lower.contains("micrô")
        || lower.contains("máy ảnh")
        || lower.contains("ghi âm")
        || lower.contains("ghi hình")
        || lower.contains("đang chia sẻ")
}

fn tab_has_capture_or_audio_badge(raw: &str) -> bool {
    if tab_has_recording_badge(raw) {
        return true;
    }
    let lower = raw.to_lowercase();
    lower.contains("audio playing")
        || lower.contains("playing audio")
        || lower.contains("đang phát âm thanh")
}

/// Strips Chrome / Edge / Firefox accessibility status suffixes from a TabItem Name.
fn strip_tab_status_suffixes(raw: &str) -> String {
    let suffixes = [
        " - Camera and microphone recording",
        " - Microphone recording",
        " - Camera recording",
        " - Audio playing",
        " - Audio muted",
        " - Sharing your screen",
        " - Sharing this tab",
        " - Tab is playing audio",
        " - Memory Saver",
        " - High memory usage",
        " - Đang ghi hình và ghi âm",
        " - Đang ghi âm micrô",
        " - Đang ghi âm",
        " - Đang sử dụng máy ảnh và micrô",
        " - Đang sử dụng micrô",
        " - Đang sử dụng máy ảnh",
        " - Đang phát âm thanh",
        " - Đã tắt âm thanh",
        " - Đang chia sẻ màn hình",
        " - Đang chia sẻ thẻ này",
    ];
    let mut s = raw.trim().to_string();
    loop {
        let mut changed = false;
        for suf in suffixes {
            if let Some(prefix) = strip_suffix_ignore_case(&s, suf) {
                s = prefix.trim().to_string();
                changed = true;
            }
        }
        if !changed {
            break;
        }
    }
    strip_browser_suffix(&s)
}

fn strip_suffix_ignore_case<'a>(s: &'a str, suffix: &str) -> Option<&'a str> {
    let s_lower = s.to_lowercase();
    let suf_lower = suffix.to_lowercase();
    if s_lower.ends_with(&suf_lower) {
        let cut = s.len().saturating_sub(suffix.len());
        if s.is_char_boundary(cut) {
            return Some(&s[..cut]);
        }
    }
    None
}

/// Reads ALL open tab titles (foreground + background!) from a browser window's top Tab Strip
/// using Windows UI Automation (`IUIAutomation`). Fast because it scopes strictly to `UIA_TabControlTypeId`.
fn scan_browser_tabs_uia(raw_hwnd: isize) -> Vec<String> {
    let mut names = Vec::new();
    if raw_hwnd == 0 {
        return names;
    }
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(uia) =
            CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_ALL)
        else {
            return names;
        };
        let Ok(root) = uia.ElementFromHandle(HWND(raw_hwnd as *mut c_void)) else {
            return names;
        };

        // Scope strictly to the browser's top Tab Strip container so we never walk webpage DOMs!
        let Ok(tab_strip_cond) = uia.CreatePropertyCondition(
            UIA_ControlTypePropertyId,
            &VARIANT::from(UIA_TAB_CONTROL_TYPE_I32),
        ) else {
            return names;
        };
        let Ok(tab_strip) = root.FindFirst(TreeScope_Descendants, &tab_strip_cond) else {
            return names;
        };

        let Ok(tab_item_cond) = uia.CreatePropertyCondition(
            UIA_ControlTypePropertyId,
            &VARIANT::from(UIA_TAB_ITEM_CONTROL_TYPE_I32),
        ) else {
            return names;
        };
        let Ok(tab_items) = tab_strip.FindAll(TreeScope_Descendants, &tab_item_cond) else {
            return names;
        };

        let count = tab_items.Length().unwrap_or(0).min(64);
        for i in 0..count {
            if let Ok(item) = tab_items.GetElement(i) {
                if let Ok(bstr) = item.CurrentName() {
                    let s = bstr.to_string().trim().to_string();
                    if !s.is_empty() {
                        names.push(s);
                    }
                }
            }
        }
    }
    names
}

/// Switches a browser window directly to the remembered background meeting tab via UIA `Select()`.
fn select_browser_tab_uia(raw_hwnd: isize, target_tab_name: &str) {
    if raw_hwnd == 0 || target_tab_name.is_empty() {
        return;
    }
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(uia) =
            CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_ALL)
        else {
            return;
        };
        let Ok(root) = uia.ElementFromHandle(HWND(raw_hwnd as *mut c_void)) else {
            return;
        };
        let Ok(tab_strip_cond) = uia.CreatePropertyCondition(
            UIA_ControlTypePropertyId,
            &VARIANT::from(UIA_TAB_CONTROL_TYPE_I32),
        ) else {
            return;
        };
        let Ok(tab_strip) = root.FindFirst(TreeScope_Descendants, &tab_strip_cond) else {
            return;
        };
        let Ok(tab_item_cond) = uia.CreatePropertyCondition(
            UIA_ControlTypePropertyId,
            &VARIANT::from(UIA_TAB_ITEM_CONTROL_TYPE_I32),
        ) else {
            return;
        };
        let Ok(tab_items) = tab_strip.FindAll(TreeScope_Descendants, &tab_item_cond) else {
            return;
        };

        let target_clean = strip_tab_status_suffixes(target_tab_name).to_lowercase();
        let count = tab_items.Length().unwrap_or(0).min(64);
        for i in 0..count {
            if let Ok(item) = tab_items.GetElement(i) {
                if let Ok(bstr) = item.CurrentName() {
                    let name = bstr.to_string();
                    let clean = strip_tab_status_suffixes(&name).to_lowercase();
                    if name == target_tab_name || (!target_clean.is_empty() && clean == target_clean)
                    {
                        if let Ok(pat) = item
                            .GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(
                                UIA_SelectionItemPatternId,
                            )
                        {
                            let _ = pat.Select();
                        }
                        break;
                    }
                }
            }
        }
    }
}

fn clean_zoom_title(raw: &str) -> String {
    let cleaned = raw
        .replace(" - Zoom Workplace", "")
        .replace(" - Zoom", "")
        .replace("Zoom Workplace - ", "")
        .replace("Zoom - ", "")
        .trim()
        .to_string();
    if cleaned.is_empty() || cleaned.eq_ignore_ascii_case("zoom") {
        "Zoom Meeting".to_string()
    } else {
        cleaned
    }
}

fn clean_discord_title(raw: &str) -> String {
    let mut s = raw
        .replace(" - Discord", "")
        .replace("Discord | ", "")
        .trim()
        .to_string();
    while s.starts_with('•') || s.starts_with(' ') {
        s = s.trim_start_matches(['•', ' ']).to_string();
    }
    if s.starts_with('(') {
        if let Some(idx) = s.find(") ") {
            s = s[idx + 2..].trim().to_string();
        }
    }
    s = s.trim_start_matches('@').trim().to_string();
    if let Some((first, _)) = s.split_once(" | ") {
        let first = first.trim();
        if !first.is_empty() {
            s = first.to_string();
        }
    }
    if s.is_empty() || s.eq_ignore_ascii_case("discord") {
        "Voice Channel".to_string()
    } else {
        s
    }
}

fn clean_generic_title(raw: &str, brand: &str, fallback: &str) -> String {
    let s = raw
        .replace(&format!(" - {}", brand), "")
        .replace(&format!(" | {}", brand), "")
        .replace(&format!("{} - ", brand), "")
        .replace(&format!("{} | ", brand), "")
        .trim()
        .to_string();
    if s.is_empty() || s.eq_ignore_ascii_case(brand) {
        fallback.to_string()
    } else {
        s
    }
}

fn strip_browser_suffix(raw: &str) -> String {
    let suffixes = [
        " - Google Chrome",
        " - Microsoft\u{200B} Edge",
        " - Microsoft Edge",
        " - Brave",
        " - Mozilla Firefox",
        " — Mozilla Firefox",
        " - Opera",
        " - Vivaldi",
        " - Arc",
        " - Cốc Cốc",
        " - Zen Browser",
    ];
    let mut out = raw.trim().to_string();
    for suf in suffixes {
        if let Some(stripped) = out.strip_suffix(suf) {
            out = stripped.trim().to_string();
            break;
        }
    }
    out
}

fn browser_friendly_name(exe: &str) -> &'static str {
    match exe {
        "chrome.exe" => "Chrome",
        "msedge.exe" => "Edge",
        "brave.exe" => "Brave",
        "firefox.exe" => "Firefox",
        "opera.exe" => "Opera",
        "vivaldi.exe" => "Vivaldi",
        "arc.exe" => "Arc",
        "coccoc.exe" => "Cốc Cốc",
        _ => "Browser",
    }
}

fn collect_active_audio_exes(flow: EDataFlow) -> HashSet<String> {
    let mut exes = HashSet::new();
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(enumerator) =
            CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return exes;
        };
        let Ok(collection) = enumerator.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE) else {
            return exes;
        };
        let count = collection.GetCount().unwrap_or(0);
        for i in 0..count {
            let Ok(device) = collection.Item(i) else {
                continue;
            };
            let Ok(mgr) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
                continue;
            };
            let Ok(session_enum) = mgr.GetSessionEnumerator() else {
                continue;
            };
            let session_count = session_enum.GetCount().unwrap_or(0);
            for s in 0..session_count {
                let Ok(ctrl) = session_enum.GetSession(s) else {
                    continue;
                };
                if ctrl.GetState().ok() != Some(AudioSessionStateActive) {
                    continue;
                }
                if let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() {
                    if let Ok(pid) = ctrl2.GetProcessId() {
                        if pid != 0 {
                            if let Some(name) = process_exe_basename(pid) {
                                exes.insert(name);
                            }
                        }
                    }
                }
            }
        }
    }
    exes
}

fn read_capture_mic_muted() -> bool {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(enumerator) =
            CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return false;
        };

        // Match set_capture_mic_muted by checking active-session capture devices first.
        if let Ok(collection) = enumerator.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE) {
            let count = collection.GetCount().unwrap_or(0);
            let mut active_count = 0u32;
            let mut all_muted = true;
            for i in 0..count {
                let Ok(device) = collection.Item(i) else {
                    continue;
                };
                let mut has_active_session = false;
                if let Ok(mgr) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) {
                    if let Ok(session_enum) = mgr.GetSessionEnumerator() {
                        let sc = session_enum.GetCount().unwrap_or(0);
                        for s in 0..sc {
                            if let Ok(ctrl) = session_enum.GetSession(s) {
                                if ctrl.GetState().ok() == Some(AudioSessionStateActive) {
                                    let pid = ctrl
                                        .cast::<IAudioSessionControl2>()
                                        .ok()
                                        .and_then(|c2| c2.GetProcessId().ok())
                                        .unwrap_or(0);
                                    if pid != 0 {
                                        has_active_session = true;
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
                if has_active_session {
                    if let Ok(vol) = device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) {
                        if let Ok(muted) = vol.GetMute() {
                            active_count += 1;
                            all_muted &= muted.as_bool();
                        }
                    }
                }
            }
            if active_count > 0 {
                return all_muted;
            }
        }

        let device = enumerator
            .GetDefaultAudioEndpoint(eCapture, eCommunications)
            .or_else(|_| enumerator.GetDefaultAudioEndpoint(eCapture, eConsole));
        let Ok(device) = device else {
            return false;
        };
        let Ok(vol) = device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) else {
            return false;
        };
        vol.GetMute().map(|b| b.as_bool()).unwrap_or(false)
    }
}

pub fn set_capture_mic_muted(muted: bool) -> Result<(), OsBridgeError> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let enumerator =
            CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
                .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?;

        let mut toggled_any = false;
        if let Ok(collection) = enumerator.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE) {
            let count = collection.GetCount().unwrap_or(0);
            for i in 0..count {
                if let Ok(dev) = collection.Item(i) {
                    if let Ok(vol) = dev.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) {
                        if vol.SetMute(BOOL::from(muted), std::ptr::null()).is_ok() {
                            toggled_any = true;
                        }
                    }
                }
            }
        }

        if toggled_any {
            Ok(())
        } else {
            Err(OsBridgeError::MediaCommandFailed(
                "No active microphone endpoint found".to_string(),
            ))
        }
    }
}

fn remembered_tab_for_hwnd(hwnd: isize) -> Option<String> {
    LAST_MEETING
        .lock()
        .ok()
        .and_then(|g| g.as_ref().filter(|m| m.hwnd == hwnd).and_then(|m| m.tab_name.clone()))
}

/// Returns `true` only when Discord's UIA button tree is readable (>= 4 named buttons) and NONE
/// of the buttons match a voice-disconnect keyword (rejects Voice Settings mic tests).
fn discord_window_rejects_voice_call_uia(raw_hwnd: isize) -> bool {
    if raw_hwnd == 0 {
        return false;
    }
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(uia) =
            CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_ALL)
        else {
            return false;
        };
        let Ok(root) = uia.ElementFromHandle(HWND(raw_hwnd as *mut c_void)) else {
            return false;
        };
        let Ok(btn_cond) = uia.CreatePropertyCondition(
            UIA_ControlTypePropertyId,
            &VARIANT::from(UIA_BUTTON_CONTROL_TYPE_I32),
        ) else {
            return false;
        };
        let Ok(buttons) = root.FindAll(TreeScope_Descendants, &btn_cond) else {
            return false;
        };
        let count = buttons.Length().unwrap_or(0).min(160);
        let mut named_count = 0usize;
        for i in 0..count {
            if let Ok(btn) = buttons.GetElement(i) {
                if let Ok(bstr) = btn.CurrentName() {
                    let lower = bstr.to_string().trim().to_lowercase();
                    if lower.is_empty() {
                        continue;
                    }
                    named_count += 1;
                    if DISCORD_DISCONNECT_KEYWORDS.iter().any(|kw| lower.contains(kw)) {
                        return false;
                    }
                }
            }
        }
        named_count >= 4
    }
}

fn invoke_meeting_button_uia(
    raw_hwnd: isize,
    include_keywords: &[&str],
    exclude_keywords: &[&str],
) -> bool {
    if raw_hwnd == 0 {
        return false;
    }
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(uia) =
            CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_ALL)
        else {
            return false;
        };
        let Ok(btn_cond) = uia.CreatePropertyCondition(
            UIA_ControlTypePropertyId,
            &VARIANT::from(UIA_BUTTON_CONTROL_TYPE_I32),
        ) else {
            return false;
        };

        // Two passes: second pass gives Electron/Chromium a moment to hydrate lazy AXTree.
        for attempt in 0..2 {
            if attempt > 0 {
                std::thread::sleep(Duration::from_millis(120));
            }
            let Ok(root) = uia.ElementFromHandle(HWND(raw_hwnd as *mut c_void)) else {
                continue;
            };
            let Ok(buttons) = root.FindAll(TreeScope_Descendants, &btn_cond) else {
                continue;
            };
            let count = buttons.Length().unwrap_or(0).min(160);
            for i in 0..count {
                let Ok(btn) = buttons.GetElement(i) else {
                    continue;
                };
                let Ok(bstr) = btn.CurrentName() else {
                    continue;
                };
                let lower = bstr.to_string().trim().to_lowercase();
                if lower.is_empty()
                    || exclude_keywords.iter().any(|ex| lower.contains(ex))
                    || !include_keywords.iter().any(|inc| lower.contains(inc))
                {
                    continue;
                }
                if let Ok(pat) =
                    btn.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId)
                {
                    if pat.Invoke().is_ok() {
                        return true;
                    }
                }
            }
        }
    }
    false
}

pub fn perform_meeting_action(action: MeetingAction) -> Result<(), OsBridgeError> {
    const CAM_BTNS: &[&str] = &[
        "turn on camera",
        "turn off camera",
        "start video",
        "stop video",
        "bật camera",
        "tắt camera",
        "bật máy ảnh",
        "tắt máy ảnh",
    ];
    const CAM_EXCL: &[&str] = &["settings", "cài đặt", "options", "tùy chọn", "background", "preview"];
    const END_BTNS: &[&str] = &[
        "disconnect",
        "leave call",
        "leave meeting",
        "end call",
        "hang up",
        "leave huddle",
        "end meeting",
        "ngắt kết nối",
        "rời khỏi cuộc gọi",
        "rời khỏi cuộc họp",
        "kết thúc cuộc gọi",
    ];
    const END_EXCL: &[&str] = &["settings", "cài đặt"];

    match action {
        MeetingAction::ToggleMic => {
            let next = !read_capture_mic_muted();
            set_capture_mic_muted(next)
        }
        MeetingAction::OpenAudioOutput => {
            let before_fg = unsafe { GetForegroundWindow() };
            send_chord(&[VK_LWIN, VK_CONTROL], VK_V);

            for _ in 0..5 {
                std::thread::sleep(Duration::from_millis(45));
                let now_fg = unsafe { GetForegroundWindow() };
                if !now_fg.0.is_null() && now_fg != before_fg {
                    return Ok(());
                }
                if !now_fg.0.is_null() {
                    let mut cls = [0u16; 64];
                    let len = unsafe { GetClassNameW(now_fg, &mut cls) };
                    if len > 0 {
                        let name = String::from_utf16_lossy(&cls[..len as usize]);
                        if name == "Windows.UI.Core.CoreWindow"
                            || name == "Xaml_WindowedPopupClass"
                        {
                            return Ok(());
                        }
                    }
                }
            }

            // Fallback when shell replaces Windows 11 Quick Audio flyout (e.g. WacOSShell).
            crate::windows_network::open_windows_settings("sound")
        }
        MeetingAction::FocusWindow { hwnd } => {
            focus_meeting_hwnd(hwnd);
            if let Some(tab) = remembered_tab_for_hwnd(hwnd) {
                select_browser_tab_uia(hwnd, &tab);
            }
            Ok(())
        }
        MeetingAction::ToggleCamera { hwnd, platform_id } => {
            focus_meeting_hwnd(hwnd);
            if let Some(tab) = remembered_tab_for_hwnd(hwnd) {
                select_browser_tab_uia(hwnd, &tab);
            }
            std::thread::sleep(Duration::from_millis(110));
            match platform_id.as_str() {
                "zoom" => send_chord(&[VK_MENU], VK_V),
                "teams" => {
                    if !invoke_meeting_button_uia(hwnd, CAM_BTNS, CAM_EXCL) {
                        send_chord(&[VK_CONTROL, VK_SHIFT], VK_O);
                    }
                }
                "meet" => {
                    if !invoke_meeting_button_uia(hwnd, CAM_BTNS, CAM_EXCL) {
                        send_chord(&[VK_CONTROL], VK_E);
                    }
                }
                "discord" => {
                    if !invoke_meeting_button_uia(hwnd, CAM_BTNS, CAM_EXCL) {
                        send_chord(&[VK_CONTROL, VK_SHIFT], VK_V);
                    }
                }
                _ => {
                    let _ = invoke_meeting_button_uia(hwnd, CAM_BTNS, CAM_EXCL);
                }
            }
            Ok(())
        }
        MeetingAction::EndCall { hwnd, platform_id } => {
            focus_meeting_hwnd(hwnd);
            if let Some(tab) = remembered_tab_for_hwnd(hwnd) {
                select_browser_tab_uia(hwnd, &tab);
            }
            std::thread::sleep(Duration::from_millis(110));
            if let Ok(mut guard) = LAST_MEETING.lock() {
                *guard = None;
            }
            if let Ok(mut gate) = PENDING_DISCORD.lock() {
                gate.clear();
            }
            let clicked = invoke_meeting_button_uia(hwnd, END_BTNS, END_EXCL);
            if !clicked {
                match platform_id.as_str() {
                    "zoom" => {
                        send_chord(&[VK_MENU], VK_Q);
                        std::thread::sleep(Duration::from_millis(160));
                        if !invoke_meeting_button_uia(
                            hwnd,
                            &["leave meeting", "end meeting", "rời khỏi"],
                            &[],
                        ) {
                            send_single_key(VK_RETURN);
                        }
                    }
                    "teams" | "slack" => send_chord(&[VK_CONTROL, VK_SHIFT], VK_H),
                    _ => {}
                }
            }
            Ok(())
        }
    }
}

fn focus_meeting_hwnd(raw_hwnd: isize) {
    crate::windows_overlay::focus_external_hwnd_reliable(raw_hwnd);
}

fn send_single_key(key: VIRTUAL_KEY) {
    unsafe {
        let down = [make_key_input(key, false)];
        let _ = SendInput(&down, size_of::<INPUT>() as i32);
        std::thread::sleep(Duration::from_millis(24));
        let up = [make_key_input(key, true)];
        let _ = SendInput(&up, size_of::<INPUT>() as i32);
    }
}

fn send_chord(modifiers: &[VIRTUAL_KEY], key: VIRTUAL_KEY) {
    unsafe {
        for &m in modifiers {
            let down = [make_key_input(m, false)];
            let _ = SendInput(&down, size_of::<INPUT>() as i32);
        }
        if !modifiers.is_empty() {
            std::thread::sleep(Duration::from_millis(16));
        }
        let key_down = [make_key_input(key, false)];
        let _ = SendInput(&key_down, size_of::<INPUT>() as i32);
        std::thread::sleep(Duration::from_millis(24));
        let key_up = [make_key_input(key, true)];
        let _ = SendInput(&key_up, size_of::<INPUT>() as i32);
        if !modifiers.is_empty() {
            std::thread::sleep(Duration::from_millis(14));
        }
        for &m in modifiers.iter().rev() {
            let up = [make_key_input(m, true)];
            let _ = SendInput(&up, size_of::<INPUT>() as i32);
        }
    }
}

fn make_key_input(vk: VIRTUAL_KEY, key_up: bool) -> INPUT {
    let mut flags = if key_up {
        KEYEVENTF_KEYUP
    } else {
        KEYBD_EVENT_FLAGS(0)
    };
    if vk == VK_LWIN || vk.0 == 0x5B || vk.0 == 0x5C {
        flags |= KEYEVENTF_EXTENDEDKEY;
    }
    let scan = unsafe { MapVirtualKeyW(vk.0 as u32, MAPVK_VK_TO_VSC) as u16 };
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: scan,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

fn enumerate_visible_windows() -> Vec<WindowCandidate> {
    let mut list: Vec<WindowCandidate> = Vec::new();
    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        let mut title_buf = [0u16; 256];
        let len = GetWindowTextW(hwnd, &mut title_buf);
        if len <= 0 {
            return BOOL(1);
        }
        let title = String::from_utf16_lossy(&title_buf[..len as usize]);
        let mut pid = 0u32;
        let _ = GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return BOOL(1);
        }
        if let Some(exe_name) = process_exe_basename(pid) {
            let vec = &mut *(lparam.0 as *mut Vec<WindowCandidate>);
            vec.push(WindowCandidate {
                hwnd: hwnd.0 as isize,
                exe_name,
                title,
            });
        }
        BOOL(1)
    }

    unsafe {
        let _ = EnumWindows(Some(enum_proc), LPARAM(&mut list as *mut _ as isize));
    }
    list
}

pub(crate) fn process_exe_basename(pid: u32) -> Option<String> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 512];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_FORMAT(0),
            PWSTR(buf.as_mut_ptr()),
            &mut size,
        )
        .is_ok();
        let _ = CloseHandle(handle);
        if !ok || size == 0 {
            return None;
        }
        let full = String::from_utf16_lossy(&buf[..size as usize]);
        let base = full.rsplit(['\\', '/']).next()?.to_ascii_lowercase();
        Some(base)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discord_gate_rejects_transient_probe_and_confirms_sustained() {
        let mut gate = DiscordConfirmGate::default();
        let t0 = Instant::now();
        assert_eq!(gate.observe("discord.exe", true, t0), None);
        assert_eq!(
            gate.observe("discord.exe", true, t0 + Duration::from_millis(1200)),
            None
        );
        assert!(gate
            .observe("discord.exe", true, t0 + Duration::from_millis(2700))
            .is_some());
        gate.clear();
        assert_eq!(
            gate.observe("discord.exe", false, t0 + Duration::from_millis(5000)),
            None
        );
        assert_eq!(
            gate.observe("discord.exe", false, t0 + Duration::from_millis(9000)),
            None
        );
        assert!(gate
            .observe("discord.exe", false, t0 + Duration::from_millis(13100))
            .is_some());
    }

    #[test]
    fn discord_gate_resets_when_exe_changes() {
        let mut gate = DiscordConfirmGate::default();
        let t0 = Instant::now();
        assert_eq!(gate.observe("discord.exe", true, t0), None);
        assert_eq!(
            gate.observe("discordptb.exe", true, t0 + Duration::from_millis(3000)),
            None
        );
        assert!(gate
            .observe("discordptb.exe", true, t0 + Duration::from_millis(5700))
            .is_some());
    }

    #[test]
    fn discord_startup_title_detection() {
        assert!(is_discord_startup_title(""));
        assert!(is_discord_startup_title("Discord"));
        assert!(is_discord_startup_title("Discord Updater"));
        assert!(!is_discord_startup_title("General - Discord"));
    }
}
