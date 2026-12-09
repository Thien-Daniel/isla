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
use std::collections::HashMap;
use std::mem::size_of;
use std::sync::{Mutex, OnceLock};
use windows::core::{w, GUID, PCWSTR, PROPVARIANT, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HINSTANCE, HWND, LPARAM, POINT, RECT, WPARAM};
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
use windows::Win32::System::Threading::{
    AttachThreadInput, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
    PROCESS_NAME_FORMAT, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, SetFocus, VK_LBUTTON, VK_RBUTTON,
};
use windows::Win32::UI::Shell::PropertiesSystem::{
    IPropertyStore, SHGetPropertyStoreForWindow, PROPERTYKEY,
};
use windows::Win32::UI::Shell::{
    ITaskbarList, SHQueryUserNotificationState, TaskbarList, QUNS_BUSY, QUNS_PRESENTATION_MODE,
    QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, CreateWindowExW, GetClassNameW, GetCursorPos, GetForegroundWindow,
    GetWindow, GetWindowLongPtrW, GetWindowRect, GetWindowTextLengthW, GetWindowThreadProcessId,
    IsIconic, IsWindowVisible, LoadImageW, SendMessageW, SetForegroundWindow, SetWindowLongPtrW,
    SetWindowPos, SetWindowTextW, ShowWindow, GWLP_HWNDPARENT, GWL_EXSTYLE, GWL_STYLE, GW_OWNER,
    HWND_NOTOPMOST, HWND_TOPMOST, ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_LOADFROMFILE,
    SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW,
    SW_HIDE, SW_RESTORE, SW_SHOW, SW_SHOWNOACTIVATE, WM_SETICON, WS_CAPTION, WS_EX_APPWINDOW,
    WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
    WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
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

const PKEY_APP_USER_MODEL_RELAUNCH_COMMAND: PROPERTYKEY = PROPERTYKEY {
    fmtid: GUID::from_u128(0x9F4C2855_9F79_4B39_A8D0_E1D42DE1D5F3),
    pid: 2,
};

const PKEY_APP_USER_MODEL_RELAUNCH_ICON_RESOURCE: PROPERTYKEY = PROPERTYKEY {
    fmtid: GUID::from_u128(0x9F4C2855_9F79_4B39_A8D0_E1D42DE1D5F3),
    pid: 3,
};

const PKEY_APP_USER_MODEL_RELAUNCH_DISPLAY_NAME: PROPERTYKEY = PROPERTYKEY {
    fmtid: GUID::from_u128(0x9F4C2855_9F79_4B39_A8D0_E1D42DE1D5F3),
    pid: 4,
};

const PKEY_APP_USER_MODEL_ID: PROPERTYKEY = PROPERTYKEY {
    fmtid: GUID::from_u128(0x9F4C2855_9F79_4B39_A8D0_E1D42DE1D5F3),
    pid: 5,
};

static MINI_APP_HICON_CACHE: OnceLock<Mutex<HashMap<String, (isize, isize)>>> = OnceLock::new();

unsafe fn load_or_cache_hicons(icon_path: &str) -> Option<(isize, isize)> {
    if icon_path.is_empty() {
        return None;
    }
    let cache = MINI_APP_HICON_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock() {
        if let Some(&pair) = guard.get(icon_path) {
            if pair.0 != 0 || pair.1 != 0 {
                return Some(pair);
            }
        }
    }

    let wide: Vec<u16> = icon_path.encode_utf16().chain(std::iter::once(0)).collect();
    let big = LoadImageW(
        HINSTANCE::default(),
        PCWSTR(wide.as_ptr()),
        IMAGE_ICON,
        64,
        64,
        LR_LOADFROMFILE,
    )
    .map(|h| h.0 as isize)
    .unwrap_or(0);
    let small = LoadImageW(
        HINSTANCE::default(),
        PCWSTR(wide.as_ptr()),
        IMAGE_ICON,
        32,
        32,
        LR_LOADFROMFILE,
    )
    .map(|h| h.0 as isize)
    .unwrap_or(big);

    if big == 0 && small == 0 {
        return None;
    }
    let pair = (if big != 0 { big } else { small }, if small != 0 { small } else { big });
    if let Ok(mut guard) = cache.lock() {
        guard.insert(icon_path.to_string(), pair);
    }
    Some(pair)
}

/// Synchronously applies both `ICON_BIG` (64x64) and `ICON_SMALL` (32x32) `HICON`s to a Mini-App
/// window so Windows Taskbar, Alt+Tab, and third-party Docks (e.g. WacOS Dock) always display
/// the Mini-App's distinct icon instead of falling back to `iSla.exe`'s logo.
pub fn apply_mini_app_icon_hwnd(raw_hwnd: isize, icon_path: &str) {
    if raw_hwnd == 0 || icon_path.is_empty() {
        return;
    }
    let hwnd = HWND(raw_hwnd as *mut c_void);
    unsafe {
        if let Some((hbig, hsmall)) = load_or_cache_hicons(icon_path) {
            let _ = SendMessageW(hwnd, WM_SETICON, WPARAM(ICON_BIG as usize), LPARAM(hbig));
            let _ = SendMessageW(hwnd, WM_SETICON, WPARAM(ICON_SMALL as usize), LPARAM(hsmall));
        }
    }
}

/// Gives a Mini-App its own independent Windows Taskbar / Dock button & distinct icon by assigning
/// `WM_SETICON` (`ICON_BIG` + `ICON_SMALL`), `WS_EX_APPWINDOW`, and all four `System.AppUserModel`
/// properties (`ID`, `RelaunchDisplayNameResource`, `RelaunchIconResource`, `RelaunchCommand`).
pub fn configure_mini_app_hwnd(
    raw_hwnd: isize,
    aumid: &str,
    display_name: &str,
    icon_path: Option<&str>,
    relaunch_cmd: Option<&str>,
) {
    if raw_hwnd == 0 {
        return;
    }
    let hwnd = HWND(raw_hwnd as *mut c_void);
    unsafe {
        // 1. Ensure standard top-level taskbar entry (never grouped as a tool window)
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let desired_ex = (ex | WS_EX_APPWINDOW.0 as isize)
            & !(WS_EX_TOOLWINDOW.0 as isize)
            & !(WS_EX_NOACTIVATE.0 as isize);
        if desired_ex != ex {
            let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, desired_ex);
        }
        let _ = SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);

        // 2. Apply synchronous 64x64 + 32x32 HICONs BEFORE ShowWindow so HSHELL_WINDOWCREATED
        //    immediately reads the Mini-App's custom icon!
        if let Some(ico) = icon_path {
            apply_mini_app_icon_hwnd(raw_hwnd, ico);
        }

        // 3. Assign unique per-app AUMID, Display Name, Icon Resource & Relaunch Command
        let store_res: windows::core::Result<IPropertyStore> = SHGetPropertyStoreForWindow(hwnd);
        if let Ok(store) = store_res {
            let id_prop = PROPVARIANT::from(aumid);
            let name_prop = PROPVARIANT::from(display_name);
            let _ = store.SetValue(&PKEY_APP_USER_MODEL_ID, &id_prop);
            let _ = store.SetValue(&PKEY_APP_USER_MODEL_RELAUNCH_DISPLAY_NAME, &name_prop);
            if let Some(ico) = icon_path {
                let icon_res = format!("{ico},0");
                let icon_prop = PROPVARIANT::from(icon_res.as_str());
                let _ = store.SetValue(&PKEY_APP_USER_MODEL_RELAUNCH_ICON_RESOURCE, &icon_prop);
            }
            if let Some(cmd) = relaunch_cmd {
                let cmd_prop = PROPVARIANT::from(cmd);
                let _ = store.SetValue(&PKEY_APP_USER_MODEL_RELAUNCH_COMMAND, &cmd_prop);
            }
            let _ = store.Commit();
        }
    }
}

/// Reliably brings a Mini-App window to the very front and gives it keyboard focus,
/// even when launched from the `WS_EX_NOACTIVATE` Notch overlay (bypassing Windows' background
/// focus lock cleanly via brief thread input attachment & Z-order promotion).
pub fn bring_mini_app_to_front(raw_hwnd: isize) {
    if raw_hwnd == 0 {
        return;
    }
    let hwnd = HWND(raw_hwnd as *mut c_void);
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        } else {
            let _ = ShowWindow(hwnd, SW_SHOW);
        }

        let fg = GetForegroundWindow();
        let fg_tid = if !fg.0.is_null() && fg != hwnd {
            GetWindowThreadProcessId(fg, None)
        } else {
            0
        };
        let cur_tid = GetCurrentThreadId();
        let attached = fg_tid != 0
            && fg_tid != cur_tid
            && AttachThreadInput(cur_tid, fg_tid, true).as_bool();

        // Brief topmost pulse ensures Z-order rises cleanly above other regular windows
        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
        );
        let _ = SetWindowPos(
            hwnd,
            HWND_NOTOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
        );

        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
        let _ = SetFocus(hwnd);

        if attached {
            let _ = AttachThreadInput(cur_tid, fg_tid, false);
        }
    }
}

/// Atomically updates a window's position and physical pixel size in a single Win32 `SetWindowPos`
/// call (preventing the 2-step resize-then-move flash on frameless transparent WebView2 windows).
pub fn set_window_bounds_atomic(raw_hwnd: isize, x: i32, y: i32, width: i32, height: i32) {
    if raw_hwnd == 0 {
        return;
    }
    let hwnd = HWND(raw_hwnd as *mut c_void);
    unsafe {
        let _ = SetWindowPos(
            hwnd,
            HWND::default(),
            x,
            y,
            width.max(1),
            height.max(1),
            SWP_NOZORDER | SWP_NOACTIVATE,
        );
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

        // Re-purge shell tab shortly after WebView2 finishes loading (ticks 15, 60, and periodically)
        if *tick_counter == 15 || *tick_counter == 60 || (*tick_counter % 200 == 0) {
            enforce_stealth_styles(hwnd, currently_passthrough);
            delete_shell_tab(hwnd);
        }

        // Check if Win+D or Alt+Tab shell pushed us down / minimized us
        let desktop_or_shell_fg = is_desktop_or_shell_foreground();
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
        } else if desktop_or_shell_fg || (*tick_counter % 6 == 0) {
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
/// Alt+Tab / Task Switcher, WacOS shell/Mission Control overlays, and normal maximized windows!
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

    // 1. Never hide for Desktop, Windows Taskbar, Alt+Tab Switcher, Start Menu, or Shell overlays
    if is_ignored_shell_class(&class_name) {
        return false;
    }

    // 2. Never hide for Windows Shell processes, WacOS Shell / Mission Control / Alt+Tab, or iSla itself!
    if let Some(exe) = hwnd_exe_basename(fg) {
        if is_ignored_shell_exe(&exe) {
            return false;
        }
    }

    // Check if foreground window is on the same monitor as our Notch
    let notch_mon = MonitorFromWindow(notch_hwnd, MONITOR_DEFAULTTOPRIMARY);
    let fg_mon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
    if notch_mon != fg_mon {
        return false;
    }

    // 3. Official Windows Shell Presentation / D3D Fullscreen Notification State
    if let Ok(state) = SHQueryUserNotificationState() {
        if state == QUNS_PRESENTATION_MODE || state == QUNS_RUNNING_D3D_FULL_SCREEN {
            return true;
        }
        if state == QUNS_BUSY && class_name == "screenClass" {
            return true;
        }
    }

    // 4. PowerPoint / Browser HTML5 Fullscreen Video / VLC / F11 geometry check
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

    if class_name == "screenClass" {
        return true;
    }

    let style = GetWindowLongPtrW(fg, GWL_STYLE);
    let has_caption = (style & (WS_CAPTION.0 as isize)) == (WS_CAPTION.0 as isize);
    let has_thickframe = (style & (WS_THICKFRAME.0 as isize)) != 0;

    !has_caption || !has_thickframe
}

fn is_ignored_shell_class(class_name: &str) -> bool {
    let lower = class_name.to_lowercase();
    class_name == "WorkerW"
        || class_name == "Progman"
        || class_name == "Shell_TrayWnd"
        || class_name == "Shell_SecondaryTrayWnd"
        || class_name == "MultitaskingViewFrame"
        || class_name == "TaskListThumbnailWnd"
        || class_name == "XamlExplorerHostIslandWindow"
        || class_name == "Windows.UI.Core.CoreWindow"
        || class_name == "ForegroundStaging"
        || lower.contains("wacos")
        || lower.contains("taskswitch")
        || lower.contains("alttab")
}

fn is_ignored_shell_exe(exe: &str) -> bool {
    exe == "explorer.exe"
        || exe == "shellexperiencehost.exe"
        || exe == "startmenuexperiencehost.exe"
        || exe == "searchhost.exe"
        || exe == "searchapp.exe"
        || exe == "lockapp.exe"
        || exe == "dwm.exe"
        || exe == "isla.exe"
        || exe == "isla-desktop.exe"
        || exe.contains("wacos")
        || exe.contains("mydock")
        || exe.contains("seelen")
}

unsafe fn hwnd_exe_basename(hwnd: HWND) -> Option<String> {
    let mut pid = 0u32;
    let _ = GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == 0 {
        return None;
    }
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

unsafe fn is_desktop_or_shell_foreground() -> bool {
    let fg = GetForegroundWindow();
    if fg.0.is_null() {
        return true;
    }
    let mut class_buf = [0u16; 64];
    let len = GetClassNameW(fg, &mut class_buf);
    if len > 0 {
        let name = String::from_utf16_lossy(&class_buf[..len as usize]);
        if is_ignored_shell_class(&name) {
            return true;
        }
    }
    if let Some(exe) = hwnd_exe_basename(fg) {
        if is_ignored_shell_exe(&exe) {
            return true;
        }
    }
    false
}
