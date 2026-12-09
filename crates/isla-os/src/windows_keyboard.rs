//! Native Windows Keyboard State & Navigation HUD watcher (<0.05ms per poll, zero hooks).
//!
//! Tracks cleanly without installing invasive global keyboard hooks:
//! 1. **CapsLock ON / OFF** via `GetKeyState(VK_CAPITAL)` + real `SendInput(VK_CAPITAL)` toggle.
//! 2. **Input Language Switch** via `GetKeyboardLayout(GetWindowThreadProcessId(GetForegroundWindow()))`
//!    with Win-key-alone suppression so tapping Start Menu NEVER triggers a false Language HUD.
//! 3. **Arrow Keys (`←`, `↑`, `↓`, `→`)** + **`Win + Arrow` Window Snap detection** inspecting the
//!    real foreground window geometry (`GetWindowRect` + `GetMonitorInfoW` + `IsZoomed`/`IsIconic`).

use std::mem::size_of;
use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, GetKeyState, GetKeyboardLayout, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD,
    KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_CAPITAL, VK_CONTROL, VK_DOWN, VK_LEFT, VK_LWIN,
    VK_MENU, VK_RIGHT, VK_RWIN, VK_SHIFT, VK_SPACE, VK_UP,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetForegroundWindow, GetWindowRect, GetWindowThreadProcessId, IsIconic,
    IsZoomed,
};

use crate::OsBridgeError;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InputLanguageInfo {
    pub lang_id: u16,
    pub code: String,
    pub name: String,
}

#[derive(Debug, Default)]
pub struct KeyboardWatcherState {
    pub initialized: bool,
    pub caps_on: bool,
    pub prev_fg_hwnd: isize,
    pub same_fg_ticks: u16,
    pub prev_lang_id: u16,
    pub prev_arrow_mask: u8,
    pub prev_win_down: bool,
    pub win_used_with_combo: bool,
    pub win_alone_suppress_ticks: u8,
    pub lang_combo_armed_ticks: u8,
    pub pending_snap_direction: Option<&'static str>,
    pub pending_snap_ticks: u8,
}

#[derive(Debug, Clone)]
pub enum KeyboardHudChange {
    CapsLock {
        on: bool,
    },
    Language {
        code: String,
        name: String,
    },
    Arrow {
        direction: String,
        win_snap: bool,
        snap_zone: Option<String>,
    },
}

fn is_vk_down(vk: VIRTUAL_KEY) -> bool {
    unsafe { ((GetAsyncKeyState(vk.0 as i32) as u16) & 0x8000) != 0 }
}

fn is_win_down() -> bool {
    is_vk_down(VK_LWIN) || is_vk_down(VK_RWIN)
}

pub fn read_capslock_on() -> bool {
    unsafe { (GetKeyState(VK_CAPITAL.0 as i32) & 1) != 0 }
}

fn is_shell_or_start_hwnd(hwnd: windows::Win32::Foundation::HWND) -> bool {
    if hwnd.0.is_null() {
        return true;
    }
    let mut buf = [0u16; 128];
    let len = unsafe { GetClassNameW(hwnd, &mut buf) } as usize;
    if len == 0 {
        return true;
    }
    let cls = String::from_utf16_lossy(&buf[..len]);
    matches!(
        cls.as_str(),
        "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "Progman"
            | "WorkerW"
            | "Windows.UI.Core.CoreWindow"
            | "TopLevelWindowForOverflowXamlIsland"
            | "XamlExplorerHostIslandWindow"
    )
}

pub fn read_foreground_language() -> (isize, bool, InputLanguageInfo) {
    unsafe {
        let fg = GetForegroundWindow();
        let is_shell = is_shell_or_start_hwnd(fg);
        let tid = if fg.0.is_null() {
            0
        } else {
            GetWindowThreadProcessId(fg, None)
        };
        let hkl = GetKeyboardLayout(tid);
        let lang_id = ((hkl.0 as usize) & 0xFFFF) as u16;
        let (code, name) = map_lang_id(lang_id);
        (
            fg.0 as isize,
            is_shell,
            InputLanguageInfo {
                lang_id,
                code: code.to_string(),
                name: name.to_string(),
            },
        )
    }
}

/// Inspects the active foreground window's actual monitor snap zone after `Win + Arrow`.
fn detect_foreground_snap_zone(fallback_dir: &str) -> String {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() {
            return fallback_snap_zone(fallback_dir).to_string();
        }
        if IsIconic(fg).as_bool() {
            return "minimized".to_string();
        }
        if IsZoomed(fg).as_bool() {
            return "maximized".to_string();
        }

        let mut rect = RECT::default();
        if GetWindowRect(fg, &mut rect).is_err() {
            return fallback_snap_zone(fallback_dir).to_string();
        }

        let mon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
        let mut mi = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(mon, &mut mi).as_bool() {
            return fallback_snap_zone(fallback_dir).to_string();
        }

        let work = mi.rcWork;
        let work_w = (work.right - work.left).max(1) as f64;
        let work_h = (work.bottom - work.top).max(1) as f64;
        let win_w = (rect.right - rect.left).max(1) as f64;
        let win_h = (rect.bottom - rect.top).max(1) as f64;

        let w_ratio = win_w / work_w;
        let h_ratio = win_h / work_h;

        // Account for Win11 invisible DWM border (~7px)
        let near_left = (rect.left - work.left).abs() <= 24;
        let near_right = (work.right - rect.right).abs() <= 24;
        let near_top = (rect.top - work.top).abs() <= 24;
        let near_bottom = (work.bottom - rect.bottom).abs() <= 28;

        if w_ratio >= 0.92 && h_ratio >= 0.90 {
            return "maximized".to_string();
        }
        if near_left && !near_right && w_ratio <= 0.65 {
            if h_ratio <= 0.60 && near_top {
                return "top_left".to_string();
            }
            if h_ratio <= 0.60 && near_bottom {
                return "bottom_left".to_string();
            }
            return "left_half".to_string();
        }
        if near_right && !near_left && w_ratio <= 0.65 {
            if h_ratio <= 0.60 && near_top {
                return "top_right".to_string();
            }
            if h_ratio <= 0.60 && near_bottom {
                return "bottom_right".to_string();
            }
            return "right_half".to_string();
        }
        if near_top && !near_bottom && h_ratio <= 0.60 && w_ratio >= 0.70 {
            return "top_half".to_string();
        }
        if near_bottom && !near_top && h_ratio <= 0.60 && w_ratio >= 0.70 {
            return "bottom_half".to_string();
        }

        if fallback_dir == "down" {
            return "restored".to_string();
        }
        fallback_snap_zone(fallback_dir).to_string()
    }
}

fn fallback_snap_zone(dir: &str) -> &'static str {
    match dir {
        "left" => "left_half",
        "right" => "right_half",
        "up" => "maximized",
        "down" => "restored",
        _ => "restored",
    }
}

/// Polls CapsLock, Input Language changes, and Arrow / Win+Arrow taps at ~28Hz.
pub fn poll_keyboard_hud_changes(state: &mut KeyboardWatcherState) -> Vec<KeyboardHudChange> {
    let mut events = Vec::new();
    let caps = read_capslock_on();
    let (fg_hwnd, fg_is_shell, lang) = read_foreground_language();

    let win_down = is_win_down();
    let space_down = is_vk_down(VK_SPACE);
    let alt_down = is_vk_down(VK_MENU);
    let ctrl_down = is_vk_down(VK_CONTROL);
    let shift_down = is_vk_down(VK_SHIFT);

    if !state.initialized {
        state.initialized = true;
        state.caps_on = caps;
        state.prev_fg_hwnd = fg_hwnd;
        state.prev_lang_id = lang.lang_id;
        state.prev_win_down = win_down;
        let _ = read_arrow_pressed(&mut state.prev_arrow_mask);
        return events;
    }

    // Track real language-switch shortcuts (Win+Space, Alt+Shift, Ctrl+Shift)
    if (win_down && space_down) || (alt_down && shift_down) || (ctrl_down && shift_down) {
        state.lang_combo_armed_ticks = 32; // ~1.1s window for layout switch to land
        if win_down {
            state.win_used_with_combo = true;
        }
    } else if state.lang_combo_armed_ticks > 0 {
        state.lang_combo_armed_ticks -= 1;
    }

    // Track Win key pressed ALONE (Start Menu tap) to suppress false language popups
    if win_down && !state.prev_win_down {
        state.win_used_with_combo = space_down;
    }
    if win_down && space_down {
        state.win_used_with_combo = true;
    }
    if !win_down && state.prev_win_down && !state.win_used_with_combo {
        // User tapped Win alone -> Start Menu / shell focus dance; suppress language HUD for ~1.1s
        state.win_alone_suppress_ticks = 32;
    }
    if state.win_alone_suppress_ticks > 0 {
        state.win_alone_suppress_ticks -= 1;
    }
    state.prev_win_down = win_down;

    if fg_hwnd == state.prev_fg_hwnd {
        state.same_fg_ticks = state.same_fg_ticks.saturating_add(1);
    } else {
        state.same_fg_ticks = 0;
    }

    if caps != state.caps_on {
        state.caps_on = caps;
        events.push(KeyboardHudChange::CapsLock { on: caps });
    }

    // Trigger Language HUD ONLY when layout changes cleanly (NOT on Win-key Start Menu tap or focus switch!)
    if lang.lang_id != 0 && lang.lang_id != state.prev_lang_id {
        let win_suppressed =
            (win_down && !state.win_used_with_combo) || state.win_alone_suppress_ticks > 0;
        let stable_same_window =
            !fg_is_shell && fg_hwnd == state.prev_fg_hwnd && state.same_fg_ticks >= 2;
        let explicit_combo = state.lang_combo_armed_ticks > 0;

        if !win_suppressed && (explicit_combo || stable_same_window) {
            events.push(KeyboardHudChange::Language {
                code: lang.code.clone(),
                name: lang.name.clone(),
            });
            state.lang_combo_armed_ticks = 0;
        }
        state.prev_lang_id = lang.lang_id;
    }
    state.prev_fg_hwnd = fg_hwnd;

    // Arrow key & Win + Arrow Window Snap detection
    if let Some(dir) = read_arrow_pressed(&mut state.prev_arrow_mask) {
        if win_down {
            state.win_used_with_combo = true;
            // Immediately emit Win-snap HUD, then re-sample ~70ms later once Windows completes snap animation
            let immediate_zone = detect_foreground_snap_zone(dir);
            state.pending_snap_direction = Some(dir);
            state.pending_snap_ticks = 2;
            events.push(KeyboardHudChange::Arrow {
                direction: dir.to_string(),
                win_snap: true,
                snap_zone: Some(immediate_zone),
            });
        } else {
            state.pending_snap_direction = None;
            state.pending_snap_ticks = 0;
            events.push(KeyboardHudChange::Arrow {
                direction: dir.to_string(),
                win_snap: false,
                snap_zone: None,
            });
        }
    } else if let Some(dir) = state.pending_snap_direction {
        if state.pending_snap_ticks > 0 {
            state.pending_snap_ticks -= 1;
        } else {
            state.pending_snap_direction = None;
            let settled_zone = detect_foreground_snap_zone(dir);
            events.push(KeyboardHudChange::Arrow {
                direction: dir.to_string(),
                win_snap: true,
                snap_zone: Some(settled_zone),
            });
        }
    }

    events
}

fn read_arrow_pressed(prev_mask: &mut u8) -> Option<&'static str> {
    let keys: [(VIRTUAL_KEY, u8, &'static str); 4] = [
        (VK_LEFT, 1 << 0, "left"),
        (VK_UP, 1 << 1, "up"),
        (VK_DOWN, 1 << 2, "down"),
        (VK_RIGHT, 1 << 3, "right"),
    ];

    let mut cur_mask = 0u8;
    let mut triggered: Option<&'static str> = None;

    unsafe {
        for (vk, bit, name) in keys {
            let s = GetAsyncKeyState(vk.0 as i32) as u16;
            let is_down = (s & 0x8000) != 0;
            let pressed_since = (s & 0x0001) != 0;
            if is_down {
                cur_mask |= bit;
            }
            let was_down = (*prev_mask & bit) != 0;
            if (is_down && !was_down) || pressed_since {
                triggered = Some(name);
            }
        }
    }

    *prev_mask = cur_mask;
    triggered
}

pub fn toggle_capslock_key() -> Result<(), OsBridgeError> {
    send_key_tap(VK_CAPITAL);
    Ok(())
}

pub fn switch_input_language_key() -> Result<(), OsBridgeError> {
    let inputs = [
        make_key_input(VK_LWIN, false),
        make_key_input(VK_SPACE, false),
        make_key_input(VK_SPACE, true),
        make_key_input(VK_LWIN, true),
    ];
    unsafe {
        let _ = SendInput(&inputs, size_of::<INPUT>() as i32);
    }
    Ok(())
}

fn send_key_tap(vk: VIRTUAL_KEY) {
    let inputs = [make_key_input(vk, false), make_key_input(vk, true)];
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

fn map_lang_id(lang_id: u16) -> (&'static str, &'static str) {
    let primary = lang_id & 0x03FF;
    match primary {
        0x2A => ("VI", "Tiếng Việt"),
        0x09 => ("EN", "English"),
        0x11 => ("JA", "日本語"),
        0x12 => ("KO", "한국어"),
        0x04 => ("ZH", "中文"),
        0x0C => ("FR", "Français"),
        0x07 => ("DE", "Deutsch"),
        0x0A => ("ES", "Español"),
        0x19 => ("RU", "Русский"),
        0x10 => ("IT", "Italiano"),
        0x16 => ("PT", "Português"),
        0x1E => ("TH", "ไทย"),
        0x21 => ("ID", "Bahasa"),
        _ => ("KB", "Input Language"),
    }
}
