//! Clean-room Win32 overlay window manager for iSla's Dynamic Notch.
//!
//! Capabilities:
//! 1. Eliminates `WS_EX_TRANSPARENT` lockout via 40Hz physical `GetCursorPos` hit-testing.
//! 2. Applies `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE` and strips `WS_MINIMIZEBOX` so clicking
//!    Notch controls never steals focus from active games/apps and stays out of `Alt+Tab`.
//! 3. **`Win + D` (Show Desktop) Immunity:** Detects minimization or Desktop `WorkerW`/`Progman`
//!    Z-order elevation and immediately restores the Notch to un-activated topmost visibility!
//! 4. Detects mouse clicks outside the expanded Notch so `Playdeck` / `Connected` collapses.

use core::ffi::c_void;
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetCursorPos, GetForegroundWindow, GetWindowLongPtrW, GetWindowRect, IsIconic,
    IsWindowVisible, SetWindowLongPtrW, SetWindowPos, ShowWindow, GWL_EXSTYLE, GWL_STYLE,
    HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
    SW_SHOWNOACTIVATE, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
    WS_MAXIMIZEBOX, WS_MINIMIZEBOX,
};

use crate::{NotchHitBounds, OverlayTickResult};

/// Applies non-activating, un-minimizable topmost tool-window styles to the Notch HWND.
pub fn configure_notch_overlay_hwnd(raw_hwnd: isize) {
    if raw_hwnd == 0 {
        return;
    }
    unsafe {
        let hwnd = HWND(raw_hwnd as *mut c_void);

        // Strip minimize/maximize capability so OS shell shortcuts avoid minimizing it
        let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        let clean_style = style & !((WS_MINIMIZEBOX.0 | WS_MAXIMIZEBOX.0) as isize);
        let _ = SetWindowLongPtrW(hwnd, GWL_STYLE, clean_style);

        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let desired_ex = ex_style
            | (WS_EX_TOOLWINDOW.0 as isize)
            | (WS_EX_NOACTIVATE.0 as isize)
            | (WS_EX_LAYERED.0 as isize)
            | (WS_EX_TRANSPARENT.0 as isize);
        let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, desired_ex);

        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW,
        );
    }
}

/// Evaluates physical cursor position, shields against `Win + D` Show Desktop hiding,
/// updates `WS_EX_TRANSPARENT`, and reports outside mouse clicks.
pub fn tick_overlay_cursor(
    raw_hwnd: isize,
    bounds: NotchHitBounds,
    currently_passthrough: bool,
    was_mouse_down: &mut bool,
    tick_counter: &mut u32,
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
        *tick_counter = tick_counter.wrapping_add(1);

        // Shield against `Win + D` / `Win + M`:
        // `Win + D` either minimizes windows or raises `WorkerW` / `Progman` above `HWND_TOPMOST`.
        if IsIconic(hwnd).as_bool() || !IsWindowVisible(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
        } else if is_desktop_shell_foreground() || (*tick_counter % 12 == 0) {
            // Re-assert HWND_TOPMOST above WorkerW immediately on Win+D and every ~300ms
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }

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

/// Returns true when the Windows Desktop host (`WorkerW` or `Progman`) is foreground (e.g. `Win + D`).
unsafe fn is_desktop_shell_foreground() -> bool {
    let fg = GetForegroundWindow();
    if fg.0.is_null() {
        return false;
    }
    let mut class_buf = [0u16; 32];
    let len = GetClassNameW(fg, &mut class_buf);
    if len <= 0 {
        return false;
    }
    let name = String::from_utf16_lossy(&class_buf[..len as usize]);
    name == "WorkerW" || name == "Progman" || name == "Shell_TrayWnd"
}
