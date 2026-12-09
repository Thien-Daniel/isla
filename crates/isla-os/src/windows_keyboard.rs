//! Native Windows Keyboard State & Navigation HUD watcher (<0.05ms per poll, zero hooks).
//!
//! Tracks cleanly without installing invasive global keyboard hooks:
//! 1. **CapsLock ON / OFF** via `GetKeyState(VK_CAPITAL)` + real `SendInput(VK_CAPITAL)` toggle.
//! 2. **Input Language Switch** via `GetKeyboardLayout(GetWindowThreadProcessId(GetForegroundWindow()))`
//!    (detects `Win + Space`, `Alt + Shift`, and taskbar language switches cleanly with zero false
//!    triggers when merely focusing another window) + real `SendInput(Win + Space)` switcher.
//! 3. **Arrow Keys (`←`, `↑`, `↓`, `→`)** via `GetAsyncKeyState(VK_LEFT/UP/DOWN/RIGHT)` catching
//!    even ultra-fast taps between ticks!

use std::mem::size_of;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, GetKeyState, GetKeyboardLayout, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD,
    KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_CAPITAL, VK_DOWN, VK_LEFT, VK_LWIN, VK_RIGHT,
    VK_SPACE, VK_UP,
};
use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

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
    pub prev_lang_id: u16,
    pub prev_arrow_mask: u8,
}

#[derive(Debug, Clone)]
pub enum KeyboardHudChange {
    CapsLock { on: bool },
    Language { code: String, name: String },
    Arrow { direction: String },
}

pub fn read_capslock_on() -> bool {
    unsafe { (GetKeyState(VK_CAPITAL.0 as i32) & 1) != 0 }
}

pub fn read_foreground_language() -> (isize, InputLanguageInfo) {
    unsafe {
        let fg = GetForegroundWindow();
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
            InputLanguageInfo {
                lang_id,
                code: code.to_string(),
                name: name.to_string(),
            },
        )
    }
}

/// Polls CapsLock, Input Language changes, and Arrow key taps at ~30–40Hz.
pub fn poll_keyboard_hud_changes(state: &mut KeyboardWatcherState) -> Vec<KeyboardHudChange> {
    let mut events = Vec::new();
    let caps = read_capslock_on();
    let (fg_hwnd, lang) = read_foreground_language();

    if !state.initialized {
        state.initialized = true;
        state.caps_on = caps;
        state.prev_fg_hwnd = fg_hwnd;
        state.prev_lang_id = lang.lang_id;
        // Clear initial async key latch bits
        let _ = read_arrow_pressed(&mut state.prev_arrow_mask);
        return events;
    }

    if caps != state.caps_on {
        state.caps_on = caps;
        events.push(KeyboardHudChange::CapsLock { on: caps });
    }

    // Trigger Language HUD when the layout changes on the same active window (Win+Space / Alt+Shift)
    if lang.lang_id != 0 && lang.lang_id != state.prev_lang_id {
        if fg_hwnd == state.prev_fg_hwnd {
            events.push(KeyboardHudChange::Language {
                code: lang.code.clone(),
                name: lang.name.clone(),
            });
        }
        state.prev_lang_id = lang.lang_id;
    }
    state.prev_fg_hwnd = fg_hwnd;

    if let Some(dir) = read_arrow_pressed(&mut state.prev_arrow_mask) {
        events.push(KeyboardHudChange::Arrow {
            direction: dir.to_string(),
        });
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
