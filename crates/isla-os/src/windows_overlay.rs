//! Clean-room Win32 overlay window manager for iSla's Dynamic Notch.
//!
//! Guarantees 100% invisibility in Windows `Win + Tab`, `Alt + Tab`, Taskbar, AND third-party
//! desktop shells (such as WacOS Dock, Alt+Tab Switcher, and Mission Control):
//! 1. Explicitly strips `WS_EX_APPWINDOW` (which Tauri/`tao` sets on borderless windows and
//!    which otherwise overrides `WS_EX_TOOLWINDOW`!).
//! 2. Enforces `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE` + hidden `GWLP_HWNDPARENT` owner continuously.
//! 3. Keeps the Win32 `HWND` window title strictly empty (`""`) so `EnumWindows` shell filters
//!    treat it as an unnamed system HUD overlay rather than a user document window.
//! 4. Invokes `ITaskbarList::DeleteTab` *after* `ShowWindow` (and again after WebView2 load) so
//!    any `HSHELL_WINDOWCREATED` shell registration is immediately Purged.

use core::ffi::c_void;
use std::mem::size_of;
use std::sync::OnceLock;
use windows::core::w;
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWA_EXCLUDED_FROM_PEEK, DWMWA_TRANSITIONS_FORCEDISABLED,
};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    MONITOR_DEFAULTTOPRIMARY,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_APARTMENTTHREADED,
};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::Shell::{
    ITaskbarList, SHQueryUserNotificationState, TaskbarList, QUNS_BUSY, QUNS_PRESENTATION_MODE,
    QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, GetClassNameW, GetCursorPos, GetForegroundWindow, GetWindow,
    GetWindowLongPtrW, GetWindowRect, GetWindowTextLengthW, IsIconic, IsWindowVisible,
    SetWindowLongPtrW, SetWindowPos, SetWindowTextW, ShowWindow, GWLP_HWNDPARENT, GWL_EXSTYLE,
    GWL_STYLE, GW_OWNER, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    SWP_SHOWWINDOW, SW_HIDE, SW_SHOWNOACTIVATE, WS_CAPTION, WS_EX_APPWINDOW, WS_EX_LAYERED,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_MAXIMIZEBOX,
    WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
};

use crate::{NotchHitBounds, OverlayTickResult};

static HIDDEN_OWNER_HWND: OnceLock<isize> = OnceLock::new();

unsafe fn get_or_create_hidden_owner() -> isize {
    *HIDDEN_OWNER_HWND.get_or_init(|| {
        let hwnd = CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            w!("STATIC"),
            w!(""),
            WS_POPUP,
            0,
            0,
            0,
            0,
            None,
            None,
            None,
            None,
        )
        .unwrap_or_default();
        hwnd.0 as isize
    })
}

unsafe fn delete_shell_tab(hwnd: HWND) {
    let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    if let Ok(taskbar) = CoCreateInstance::<_, ITaskbarList>(&TaskbarList, None, CLSCTX_ALL) {
        if taskbar.HrInit().is_ok() {
            let _ = taskbar.DeleteTab(hwnd);
        }
    }
}

unsafe fn enforce_stealth_styles(hwnd: HWND, passthrough: bool) {
    // 1. Keep hidden owner attached
    let owner = get_or_create_hidden_owner();
    if owner != 0 && GetWindow(hwnd, GW_OWNER).unwrap_or_default().0.is_null() {
        let _ = SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, owner);
    }

    // 2. Keep window title strictly empty so Mission Control / Alt+Tab / Dock skip it
    if GetWindowTextLengthW(hwnd) > 0 {
        let _ = SetWindowTextW(hwnd, w!(""));
    }

    // 3. Enforce WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE and ALWAYS strip WS_EX_APPWINDOW!
    let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
    let mut desired = (ex & !(WS_EX_APPWINDOW.0 as isize))
        | (WS_EX_TOOLWINDOW.0 as isize)
        | (WS_EX_NOACTIVATE.0 as isize)
        | (WS_EX_TOPMOST.0 as isize)
        | (WS_EX_LAYERED.0 as isize);

    if passthrough {
        desired |= WS_EX_TRANSPARENT.0 as isize;
    } else {
        desired &= !(WS_EX_TRANSPARENT.0 as isize);
    }

    if desired != ex {
        let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, desired);
    }
}

/// Configures the Notch HWND and purges any Taskbar / Task View / WacOS Dock registration.
pub fn configure_notch_overlay_hwnd(raw_hwnd: isize) {
    if raw_hwnd == 0 {
        return;
    }
    unsafe {
        let hwnd = HWND(raw_hwnd as *mut c_void);

        let owner = get_or_create_hidden_owner();
        if owner != 0 {
            let _ = SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, owner);
        }

        let _ = SetWindowTextW(hwnd, w!(""));

        let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        let strip_mask = (WS_CAPTION.0
            | WS_THICKFRAME.0
            | WS_MINIMIZEBOX.0
            | WS_MAXIMIZEBOX.0
            | WS_SYSMENU.0) as isize;
        let clean_style = (style & !strip_mask) | (WS_POPUP.0 as isize);
        let _ = SetWindowLongPtrW(hwnd, GWL_STYLE, clean_style);

        enforce_stealth_styles(hwnd, true);

        let flag_true: u32 = 1;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_EXCLUDED_FROM_PEEK,
            &flag_true as *const u32 as *const c_void,
            size_of::<u32>() as u32,
        );
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_TRANSITIONS_FORCEDISABLED,
            &flag_true as *const u32 as *const c_void,
            size_of::<u32>() as u32,
        );

        // Reveal without activation, THEN immediately purge the shell tab created by ShowWindow!
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW,
        );
        enforce_stealth_styles(hwnd, true);
        delete_shell_tab(hwnd);
    }
}

pub fn tick_overlay_cursor(
    raw_hwnd: isize,
    bounds: NotchHitBounds,
    currently_passthrough: bool,
    was_mouse_down: &mut bool,
    tick_counter: &mut u32,
    hide_on_fullscreen: bool,
    was_fullscreen_hidden: &mut bool,
) -> OverlayTickResult {
    if raw_hwnd == 0 {
        return OverlayTickResult {
            cursor_inside: false,
            passthrough: currently_passthrough,
            clicked_outside: false,
            fullscreen_hidden: false,
        };
    }

    unsafe {
        let hwnd = HWND(raw_hwnd as *mut c_void);
        *tick_counter = tick_counter.wrapping_add(1);

        // Check fullscreen video / slide presentation every 6 ticks (~150ms)
        if !hide_on_fullscreen {
            *was_fullscreen_hidden = false;
        } else if *tick_counter % 6 == 0 || *was_fullscreen_hidden {
            *was_fullscreen_hidden = is_fullscreen_video_or_presentation(hwnd);
        }

        if *was_fullscreen_hidden {
            if IsWindowVisible(hwnd).as_bool() {
                enforce_stealth_styles(hwnd, true);
                let _ = ShowWindow(hwnd, SW_HIDE);
            }
            return OverlayTickResult {
                cursor_inside: false,
                passthrough: true,
                clicked_outside: false,
                fullscreen_hidden: true,
            };
        }

        // Re-purge shell tab shortly after WebView2 finishes loading (ticks 15 and 60)
        if *tick_counter == 15 || *tick_counter == 60 {
            enforce_stealth_styles(hwnd, currently_passthrough);
            delete_shell_tab(hwnd);
        }

        if IsIconic(hwnd).as_bool() || !IsWindowVisible(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            enforce_stealth_styles(hwnd, currently_passthrough);
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
            delete_shell_tab(hwnd);
        } else if is_desktop_shell_foreground() || (*tick_counter % 12 == 0) {
            enforce_stealth_styles(hwnd, currently_passthrough);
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
                fullscreen_hidden: false,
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
            enforce_stealth_styles(hwnd, want_passthrough);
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
            fullscreen_hidden: false,
        }
    }
}

/// Detects true fullscreen video playback (YouTube, Netflix, VLC, browser F11),
/// slide presentations (PowerPoint Slide Show, Presentation Mode), and fullscreen Direct3D apps
/// on the Notch's monitor — while strictly ignoring Desktop (`Progman`/`WorkerW`), Taskbar,
/// WacOS shell overlays, and normal maximized windows!
unsafe fn is_fullscreen_video_or_presentation(notch_hwnd: HWND) -> bool {
    let fg = GetForegroundWindow();
    if fg.0.is_null() || fg == notch_hwnd {
        return false;
    }

    let mut class_buf = [0u16; 64];
    let len = GetClassNameW(fg, &mut class_buf);
    let class_name = if len > 0 {
        String::from_utf16_lossy(&class_buf[..len as usize])
    } else {
        String::new()
    };

    // Never hide for Desktop, Windows Taskbar, Start Menu, or third-party desktop shells
    if class_name == "WorkerW"
        || class_name == "Progman"
        || class_name == "Shell_TrayWnd"
        || class_name == "Shell_SecondaryTrayWnd"
        || class_name == "MultitaskingViewFrame"
        || class_name == "TaskListThumbnailWnd"
        || class_name.starts_with("WacOS")
    {
        return false;
    }

    // Check if foreground window is on the same monitor as our Notch
    let notch_mon = MonitorFromWindow(notch_hwnd, MONITOR_DEFAULTTOPRIMARY);
    let fg_mon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
    if notch_mon != fg_mon {
        return false;
    }

    // 1. Official Windows Shell Presentation / D3D Fullscreen Notification State
    if let Ok(state) = SHQueryUserNotificationState() {
        if state == QUNS_PRESENTATION_MODE || state == QUNS_RUNNING_D3D_FULL_SCREEN {
            return true;
        }
        // PowerPoint Slide Show window class (`screenClass`) or full-screen `QUNS_BUSY`
        if state == QUNS_BUSY && class_name == "screenClass" {
            return true;
        }
    }

    // 2. PowerPoint / Keynote / Browser HTML5 Fullscreen Video / VLC / F11 geometry check
    let mut mon_info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if !GetMonitorInfoW(notch_mon, &mut mon_info).as_bool() {
        return false;
    }

    let mut fg_rect = RECT::default();
    if GetWindowRect(fg, &mut fg_rect).is_err() {
        return false;
    }

    let mon = mon_info.rcMonitor;
    let covers_entire_monitor = fg_rect.left <= mon.left
        && fg_rect.top <= mon.top
        && fg_rect.right >= mon.right
        && fg_rect.bottom >= mon.bottom;

    if !covers_entire_monitor {
        return false;
    }

    // PowerPoint Slide Show always uses `screenClass`
    if class_name == "screenClass" {
        return true;
    }

    // True fullscreen videos (YouTube/Netflix/Chrome/Edge/Firefox/VLC/MPC) & F11 strip WS_CAPTION
    // (or cover the entire monitor including taskbar/menubar area when normal maximized stops at rcWork)
    let style = GetWindowLongPtrW(fg, GWL_STYLE);
    let has_caption = (style & (WS_CAPTION.0 as isize)) == (WS_CAPTION.0 as isize);
    let has_thickframe = (style & (WS_THICKFRAME.0 as isize)) != 0;

    !has_caption || !has_thickframe
}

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
