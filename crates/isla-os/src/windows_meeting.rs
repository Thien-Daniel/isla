//! Real-time Meeting & Call detector + live controls for Windows (Desktop Apps & Browsers).
//!
//! Detects active calls across:
//! - **Desktop Apps:** Zoom (`zoom.exe`), Discord (`discord*.exe`), Microsoft Teams (`ms-teams.exe`,
//!   `teams.exe`), Zalo (`zalo.exe`), Messenger (`messenger.exe`), Slack (`slack.exe`), Webex.
//! - **Browsers:** Chrome, Edge, Brave, Firefox, Opera, Vivaldi, Arc, CocCoc when a browser process
//!   is actively capturing audio/video on Zoom Web, Discord Web, Google Meet, Microsoft Teams Web,
//!   Messenger Web, or Zalo Web (remembering the active call title even if the user switches tabs!).
//!
//! Also provides real native hardware controls:
//! - **Toggle Microphone Mute:** CoreAudio `IAudioEndpointVolume::SetMute` across active `eCapture` devices.
//! - **Audio Output Picker:** Triggers Windows 11 native Quick Audio Output switcher (`Win + Ctrl + V`).
//! - **Focus Window / Toggle Camera / End Call:** Focuses the live meeting `HWND` cleanly and dispatches
//!   standard platform shortcuts safely.

use core::ffi::c_void;
use std::collections::HashSet;
use std::mem::size_of;
use std::sync::Mutex;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use windows::core::{Interface, PWSTR};
use windows::Win32::Foundation::{BOOL, CloseHandle, HWND, LPARAM};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{
    eCapture, eCommunications, eConsole, AudioSessionStateActive, IAudioSessionControl2,
    IAudioSessionManager2, IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_FORMAT, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_CONTROL,
    VK_E, VK_H, VK_LWIN, VK_MENU, VK_O, VK_Q, VK_SHIFT, VK_V,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
    SetForegroundWindow, ShowWindow, SW_RESTORE,
};

use crate::{MeetingAction, MeetingSnapshot, OsBridgeError, PrivacyDotsSnapshot};

#[derive(Debug, Clone)]
struct RememberedMeeting {
    exe_name: String,
    title: String,
    platform_id: String,
    platform_label: String,
    hwnd: isize,
    started_at_unix: u64,
    last_seen: Instant,
}

static LAST_MEETING: Mutex<Option<RememberedMeeting>> = Mutex::new(None);

#[derive(Debug, Clone)]
struct WindowCandidate {
    hwnd: isize,
    exe_name: String,
    title: String,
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

/// Polls active meetings across both desktop apps and web browsers.
pub fn poll_active_meeting(privacy: PrivacyDotsSnapshot) -> Option<MeetingSnapshot> {
    let capture_exes = collect_active_capture_exes();
    let mic_muted = read_capture_mic_muted();
    let camera_active = privacy.camera;
    let windows = enumerate_visible_windows();

    // 1. Direct match against visible windows (Desktop apps + Browser tabs)
    if let Some((title, platform_id, platform_label, exe_name, hwnd)) =
        find_matching_meeting_window(&windows, &capture_exes, camera_active)
    {
        let started_at_unix = update_remembered_meeting(
            &exe_name,
            &title,
            &platform_id,
            &platform_label,
            hwnd,
        );
        return Some(MeetingSnapshot {
            title,
            platform_id,
            platform_label,
            is_browser: BROWSER_EXES.contains(&exe_name.as_str()),
            mic_muted,
            camera_active,
            hwnd,
            started_at_unix,
        });
    }

    // 2. If the user switched browser tabs (e.g. from Google Meet / Discord Web to Figma),
    // keep the remembered meeting alive as long as that same browser/app exe is still capturing mic or camera!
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

    // 3. Fallback: if a browser is actively capturing audio while on an already-switched tab
    // (e.g., meeting was joined before iSla started), check if any known browser is capturing.
    for exe in &capture_exes {
        if BROWSER_EXES.contains(&exe.as_str()) {
            let browser_win = windows.iter().find(|w| w.exe_name == *exe);
            let hwnd = browser_win.map(|w| w.hwnd).unwrap_or(0);
            let friendly = browser_friendly_name(exe);
            let title = browser_win
                .map(|w| strip_browser_suffix(&w.title))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Cuộc họp đang diễn ra".to_string());
            let platform_label = format!("{} meeting", friendly);
            let started_at_unix =
                update_remembered_meeting(exe, &title, "browser", &platform_label, hwnd);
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
) -> u64 {
    let mut guard = match LAST_MEETING.lock() {
        Ok(g) => g,
        Err(_) => return now_unix_secs(),
    };
    let started = match guard.as_ref() {
        Some(prev) if prev.exe_name == exe_name && prev.platform_id == platform_id => {
            prev.started_at_unix
        }
        _ => now_unix_secs(),
    };
    *guard = Some(RememberedMeeting {
        exe_name: exe_name.to_string(),
        title: title.to_string(),
        platform_id: platform_id.to_string(),
        platform_label: platform_label.to_string(),
        hwnd,
        started_at_unix: started,
        last_seen: Instant::now(),
    });
    started
}

fn find_matching_meeting_window(
    windows: &[WindowCandidate],
    capture_exes: &HashSet<String>,
    camera_active: bool,
) -> Option<(String, String, String, String, isize)> {
    // Priority 1: Desktop Meeting Apps
    for w in windows {
        let exe = w.exe_name.as_str();
        let lower = w.title.to_lowercase();
        let is_capturing = capture_exes.contains(exe);

        // Zoom Desktop (`zoom.exe` / `cpthost.exe`)
        if exe == "zoom.exe" || exe == "cpthost.exe" {
            let is_zoom_call_win = lower.contains("zoom meeting")
                || lower.contains("zoom webinar")
                || (is_capturing && !lower.eq("zoom workplace") && !lower.eq("zoom"));
            if is_zoom_call_win || is_capturing || (camera_active && lower.contains("zoom")) {
                let title = clean_zoom_title(&w.title);
                return Some((
                    title,
                    "zoom".to_string(),
                    "Zoom meeting".to_string(),
                    w.exe_name.clone(),
                    w.hwnd,
                ));
            }
        }

        // Discord Desktop (`discord.exe`, `discordptb.exe`, `discordcanary.exe`)
        if exe == "discord.exe" || exe == "discordptb.exe" || exe == "discordcanary.exe" {
            if is_capturing || (camera_active && capture_exes.is_empty()) {
                let title = clean_discord_title(&w.title);
                return Some((
                    title,
                    "discord".to_string(),
                    "Discord meeting".to_string(),
                    w.exe_name.clone(),
                    w.hwnd,
                ));
            }
        }

        // Microsoft Teams Desktop
        if exe == "ms-teams.exe" || exe == "teams.exe" {
            if is_capturing || lower.contains("meeting |") || lower.contains("call |") {
                let title = clean_generic_title(&w.title, "Microsoft Teams", "Teams Meeting");
                return Some((
                    title,
                    "teams".to_string(),
                    "Teams meeting".to_string(),
                    w.exe_name.clone(),
                    w.hwnd,
                ));
            }
        }

        // Zalo Desktop
        if exe == "zalo.exe" {
            if is_capturing || lower.contains("zalo call") || lower.contains("cuộc gọi") {
                let title = clean_generic_title(&w.title, "Zalo", "Zalo Call");
                return Some((
                    title,
                    "zalo".to_string(),
                    "Zalo call".to_string(),
                    w.exe_name.clone(),
                    w.hwnd,
                ));
            }
        }

        // Messenger Desktop
        if exe == "messenger.exe" {
            if is_capturing || lower.contains("call") {
                let title = clean_generic_title(&w.title, "Messenger", "Messenger Call");
                return Some((
                    title,
                    "messenger".to_string(),
                    "Messenger call".to_string(),
                    w.exe_name.clone(),
                    w.hwnd,
                ));
            }
        }

        // Slack Desktop
        if exe == "slack.exe" && is_capturing {
            let title = clean_generic_title(&w.title, "Slack", "Slack Huddle");
            return Some((
                title,
                "slack".to_string(),
                "Slack huddle".to_string(),
                w.exe_name.clone(),
                w.hwnd,
            ));
        }
    }

    // Priority 2: Browser Meeting Tabs (Zoom Web, Discord Web, Google Meet, Teams Web, Messenger, Zalo)
    for w in windows {
        let exe = w.exe_name.as_str();
        if !BROWSER_EXES.contains(&exe) {
            continue;
        }
        let is_capturing = capture_exes.contains(exe) || camera_active;
        let clean = strip_browser_suffix(&w.title);
        let lower = clean.to_lowercase();

        // Google Meet (`Meet - xxx-yyyy-zzz` or `Google Meet`)
        if (lower.starts_with("meet - ") || lower.starts_with("meet – ") || lower.contains("google meet"))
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
            return Some((
                final_title,
                "meet".to_string(),
                "Google Meet".to_string(),
                w.exe_name.clone(),
                w.hwnd,
            ));
        }

        // Zoom Web (requires active mic/camera OR explicit "Zoom Meeting")
        if lower.contains("zoom meeting") || (lower.contains("zoom") && is_capturing) {
            let title = clean_zoom_title(&clean);
            return Some((
                title,
                "zoom".to_string(),
                "Zoom meeting".to_string(),
                w.exe_name.clone(),
                w.hwnd,
            ));
        }

        // Discord Web (requires active mic/camera)
        if lower.contains("discord") && is_capturing {
            let title = clean_discord_title(&clean);
            return Some((
                title,
                "discord".to_string(),
                "Discord meeting".to_string(),
                w.exe_name.clone(),
                w.hwnd,
            ));
        }

        // Microsoft Teams Web
        if lower.contains("microsoft teams") && is_capturing {
            let title = clean_generic_title(&clean, "Microsoft Teams", "Teams Meeting");
            return Some((
                title,
                "teams".to_string(),
                "Teams meeting".to_string(),
                w.exe_name.clone(),
                w.hwnd,
            ));
        }

        // Messenger Web
        if lower.contains("messenger") && is_capturing {
            let title = clean_generic_title(&clean, "Messenger", "Messenger Call");
            return Some((
                title,
                "messenger".to_string(),
                "Messenger call".to_string(),
                w.exe_name.clone(),
                w.hwnd,
            ));
        }

        // Zalo Web
        if lower.contains("zalo") && is_capturing {
            let title = clean_generic_title(&clean, "Zalo", "Zalo Call");
            return Some((
                title,
                "zalo".to_string(),
                "Zalo call".to_string(),
                w.exe_name.clone(),
                w.hwnd,
            ));
        }
    }

    None
}

fn clean_zoom_title(raw: &str) -> String {
    let cleaned = raw
        .replace(" - Zoom Workplace", "")
        .replace(" - Zoom", "")
        .replace("Zoom Workplace - ", "")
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
    // Strip leading notification badges like "(3) " or "• "
    while s.starts_with('•') || s.starts_with(' ') {
        s = s.trim_start_matches(['•', ' ']).to_string();
    }
    if s.starts_with('(') {
        if let Some(idx) = s.find(") ") {
            s = s[idx + 2..].trim().to_string();
        }
    }
    // Strip leading @ or # for cleaner caller/channel display
    s = s.trim_start_matches('@').trim().to_string();
    // If "Channel | Server", show the channel/caller part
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

/// Collects lowercase executable basenames of every process currently holding an active CoreAudio
/// `eCapture` (microphone) session.
fn collect_active_capture_exes() -> HashSet<String> {
    let mut exes = HashSet::new();
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(enumerator) =
            CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return exes;
        };
        let Ok(collection) = enumerator.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE) else {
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

/// Toggles hardware microphone mute across active capture endpoints (`eCommunications` + `eConsole`).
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

/// Executes an interactive Call Card button action cleanly on Windows.
pub fn perform_meeting_action(action: MeetingAction) -> Result<(), OsBridgeError> {
    match action {
        MeetingAction::ToggleMic => {
            let next = !read_capture_mic_muted();
            set_capture_mic_muted(next)
        }
        MeetingAction::OpenAudioOutput => {
            // Windows 11 native Quick Audio Output switcher flyout (`Win + Ctrl + V`)
            send_chord(&[VK_LWIN, VK_CONTROL], VK_V);
            Ok(())
        }
        MeetingAction::FocusWindow { hwnd } => {
            focus_meeting_hwnd(hwnd);
            Ok(())
        }
        MeetingAction::ToggleCamera { hwnd, platform_id } => {
            focus_meeting_hwnd(hwnd);
            std::thread::sleep(std::time::Duration::from_millis(90));
            match platform_id.as_str() {
                "zoom" => send_chord(&[VK_MENU], VK_V),
                "meet" => send_chord(&[VK_CONTROL], VK_E),
                "teams" => send_chord(&[VK_CONTROL, VK_SHIFT], VK_O),
                "discord" => send_chord(&[VK_CONTROL, VK_SHIFT], VK_V),
                _ => {}
            }
            Ok(())
        }
        MeetingAction::EndCall { hwnd, platform_id } => {
            focus_meeting_hwnd(hwnd);
            std::thread::sleep(std::time::Duration::from_millis(90));
            match platform_id.as_str() {
                "zoom" => send_chord(&[VK_MENU], VK_Q),
                "teams" => send_chord(&[VK_CONTROL, VK_SHIFT], VK_H),
                _ => {}
            }
            Ok(())
        }
    }
}

fn focus_meeting_hwnd(raw_hwnd: isize) {
    if raw_hwnd == 0 {
        return;
    }
    unsafe {
        let hwnd = HWND(raw_hwnd as *mut c_void);
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        let _ = SetForegroundWindow(hwnd);
    }
}

fn send_chord(modifiers: &[VIRTUAL_KEY], key: VIRTUAL_KEY) {
    let mut inputs: Vec<INPUT> = Vec::with_capacity((modifiers.len() + 1) * 2);
    for &m in modifiers {
        inputs.push(make_key_input(m, false));
    }
    inputs.push(make_key_input(key, false));
    inputs.push(make_key_input(key, true));
    for &m in modifiers.iter().rev() {
        inputs.push(make_key_input(m, true));
    }
    unsafe {
        let _ = SendInput(&inputs, size_of::<INPUT>() as i32);
    }
}

fn make_key_input(vk: VIRTUAL_KEY, key_up: bool) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: 0,
                dwFlags: if key_up {
                    KEYEVENTF_KEYUP
                } else {
                    Default::default()
                },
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

fn process_exe_basename(pid: u32) -> Option<String> {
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
