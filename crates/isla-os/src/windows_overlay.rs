//! Clean-room Win32 overlay window manager for iSla's Dynamic Notch.
//!
//! Solves classic Windows overlay bugs:
//! 1. Prevents `WS_EX_TRANSPARENT` permanent lockout by polling physical cursor position
//!    (`GetCursorPos`) against DPI-scaled Notch bounds from Rust instead of relying on DOM
//!    `mouseenter` (which never fires while a window is click-through!).
//! 2. Applies `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE` so clicking Notch media controls never
//!    steals focus from active games/apps and never shows a ghost window in `Alt+Tab`.
//! 3. Detects mouse clicks outside the expanded Notch so `Playdeck` / `Connected` collapses
//!    naturally just like iOS / macOS Dynamic Island.

use core::ffi::c_void;
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, GetWindowLongPtrW, GetWindowRect, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE,
    HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, WS_EX_LAYERED,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
};

use crate::{NotchHitBounds, OverlayTickResult};

/// Applies non-activating, topmost tool-window styles to the Notch HWND.
pub fn configure_notch_overlay_hwnd(raw_hwnd: isize) {
    if raw_hwnd == 0 {
        return;
    }
    unsafe {
        let hwnd = HWND(raw_hwnd as *mut c_void);
        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let desired = ex_style
            | (WS_EX_TOOLWINDOW.0 as isize)
            | (WS_EX_NOACTIVATE.0 as isize)
            | (WS_EX_LAYERED.0 as isize)
            | (WS_EX_TRANSPARENT.0 as isize);
        let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, desired);
        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
}

/// Evaluates physical cursor position against logical CSS bounds of the Notch pill/card,
/// updates `WS_EX_TRANSPARENT` only on transitions, and reports outside mouse clicks.
pub fn tick_overlay_cursor(
    raw_hwnd: isize,
    bounds: NotchHitBounds,
    currently_passthrough: bool,
    was_mouse_down: &mut bool,
) -> OverlayTickResult {
    if raw_hwnd == 0 {
        return OverlayTickResult {
            cursor_inside: false,
            passthrough: currently_passthrough,
            clicked_outside: false,
        };
    }

    unsafe {
        let hwnd = HWND(raw_hwnd as *mut c_void);
        let mut win_rect = RECT::default();
        let mut cursor = POINT::default();

        if GetWindowRect(hwnd, &mut win_rect).is_err() || GetCursorPos(&mut cursor).is_err() {
            return OverlayTickResult {
                cursor_inside: false,
                passthrough: currently_passthrough,
                clicked_outside: false,
            };
        }

        let dpi = GetDpiForWindow(hwnd);
        let scale = if dpi > 0 { dpi as f64 / 96.0 } else { 1.0 };

        // Add a 6px logical cushion around the pill so diagonal cursor approaches feel effortless
        let pad = 6.0 * scale;
        let hit_left = win_rect.left as f64 + (bounds.x * scale) - pad;
        let hit_top = win_rect.top as f64 + (bounds.y * scale) - pad;
        let hit_right = win_rect.left as f64 + ((bounds.x + bounds.width) * scale) + pad;
        let hit_bottom = win_rect.top as f64 + ((bounds.y + bounds.height) * scale) + pad;

        let cx = cursor.x as f64;
        let cy = cursor.y as f64;
        let inside = cx >= hit_left && cx <= hit_right && cy >= hit_top && cy <= hit_bottom;

        let want_passthrough = !inside;
        if want_passthrough != currently_passthrough {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let next_ex = if want_passthrough {
                ex | (WS_EX_TRANSPARENT.0 as isize)
            } else {
                ex & !(WS_EX_TRANSPARENT.0 as isize)
            };
            let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex);
        }

        // Edge-detect primary/secondary mouse button press outside the Notch
        let left_down = (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) != 0;
        let right_down = (GetAsyncKeyState(VK_RBUTTON.0 as i32) as u16 & 0x8000) != 0;
        let mouse_down = left_down || right_down;
        let just_pressed = mouse_down && !*was_mouse_down;
        *was_mouse_down = mouse_down;

        OverlayTickResult {
            cursor_inside: inside,
            passthrough: want_passthrough,
            clicked_outside: just_pressed && !inside,
        }
    }
}
