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
use std::collections::{HashMap, HashSet};
use std::mem::size_of;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use windows::core::{w, GUID, PCWSTR, PROPVARIANT, PWSTR};
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;
use windows::Win32::Foundation::{CloseHandle, HINSTANCE, HWND, LPARAM, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWA_CLOAK, DWMWA_EXCLUDED_FROM_PEEK, DWMWA_TRANSITIONS_FORCEDISABLED,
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
    IsIconic, IsWindow, IsWindowVisible, LoadImageW, SendMessageW, SetForegroundWindow,
    SetWindowLongPtrW, SetWindowPos, SetWindowTextW, ShowWindow, ShowWindowAsync, GWLP_HWNDPARENT,
    GWL_EXSTYLE, GWL_STYLE, GW_HWNDPREV, GW_OWNER, HWND_NOTOPMOST, HWND_TOP, HWND_TOPMOST,
    ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_LOADFROMFILE, SWP_ASYNCWINDOWPOS, SWP_FRAMECHANGED,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, SW_HIDE, SW_RESTORE,
    SW_SHOW, SW_SHOWNOACTIVATE, WM_SETICON, WS_CAPTION, WS_EX_APPWINDOW, WS_EX_LAYERED,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_MAXIMIZEBOX,
    WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
};

use crate::{
    NotchHitBounds, OverlayDisplayMode, OverlayHideState, OverlayModeTransition, OverlayTickResult,
};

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

unsafe fn enforce_stealth_styles(hwnd: HWND, passthrough: bool, check_title: bool) {
    // 1. Keep hidden owner attached
    let owner = get_or_create_hidden_owner();
    if owner != 0 && GetWindow(hwnd, GW_OWNER).unwrap_or_default().0.is_null() {
        let _ = SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, owner);
    }

    // 2. Keep window title strictly empty so Mission Control / Alt+Tab / Dock skip it
    if check_title && GetWindowTextLengthW(hwnd) > 0 {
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

        enforce_stealth_styles(hwnd, true, true);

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
        enforce_stealth_styles(hwnd, true, true);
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
        if !IsWindow(hwnd).as_bool() {
            return;
        }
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
        if !IsWindow(hwnd).as_bool() {
            return;
        }
        // 1. Ensure standard top-level taskbar entry (never grouped as a tool window)
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let desired_ex = (ex | WS_EX_APPWINDOW.0 as isize)
            & !(WS_EX_TOOLWINDOW.0 as isize)
            & !(WS_EX_NOACTIVATE.0 as isize);
        if desired_ex != ex {
            let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, desired_ex);
            let _ = SetWindowPos(
                hwnd,
                HWND::default(),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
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

/// Cloaks or uncloaks a window via DWM (`DWMWA_CLOAK`) so WebView2 can render its first frame
/// invisibly without showing an unpainted white/transparent flash.
pub fn set_window_cloaked(raw_hwnd: isize, cloaked: bool) -> bool {
    if raw_hwnd == 0 {
        return false;
    }
    let hwnd = HWND(raw_hwnd as *mut c_void);
    unsafe {
        if !IsWindow(hwnd).as_bool() {
            return false;
        }
        let val: u32 = if cloaked { 1 } else { 0 };
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_CLOAK,
            &val as *const u32 as *const c_void,
            size_of::<u32>() as u32,
        )
        .is_ok()
    }
}

/// Shows a window without stealing keyboard focus (used while cloaked so WebView2 paints offscreen).
pub fn show_window_no_activate(raw_hwnd: isize) {
    if raw_hwnd == 0 {
        return;
    }
    let hwnd = HWND(raw_hwnd as *mut c_void);
    unsafe {
        if !IsWindow(hwnd).as_bool() {
            return;
        }
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    }
}

/// Reliably brings a Mini-App window to the very front and gives it keyboard focus,
/// even when launched from the `WS_EX_NOACTIVATE` Notch overlay (attaching foreground and target
/// thread inputs first, and only using a topmost pulse if `SetForegroundWindow` didn't take).
pub fn bring_mini_app_to_front(raw_hwnd: isize) {
    if raw_hwnd == 0 {
        return;
    }
    let hwnd = HWND(raw_hwnd as *mut c_void);
    unsafe {
        if !IsWindow(hwnd).as_bool() {
            return;
        }
        let _ = set_window_cloaked(raw_hwnd, false);

        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        } else if !IsWindowVisible(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_SHOW);
        }

        let fg = GetForegroundWindow();
        let fg_tid = if !fg.0.is_null() && fg != hwnd {
            GetWindowThreadProcessId(fg, None)
        } else {
            0
        };
        let target_tid = GetWindowThreadProcessId(hwnd, None);
        let cur_tid = GetCurrentThreadId();
        let attached_fg = fg_tid != 0
            && fg_tid != cur_tid
            && AttachThreadInput(cur_tid, fg_tid, true).as_bool();
        let attached_target = target_tid != 0
            && target_tid != cur_tid
            && target_tid != fg_tid
            && AttachThreadInput(cur_tid, target_tid, true).as_bool();

        let _ = SetWindowPos(
            hwnd,
            HWND_TOP,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE,
        );
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
        let _ = SetFocus(hwnd);

        // Only pulse HWND_TOPMOST/HWND_NOTOPMOST if Windows foreground lock prevented activation
        if GetForegroundWindow() != hwnd {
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
            let _ = SetForegroundWindow(hwnd);
            let _ = SetFocus(hwnd);
        }

        if attached_target {
            let _ = AttachThreadInput(cur_tid, target_tid, false);
        }
        if attached_fg {
            let _ = AttachThreadInput(cur_tid, fg_tid, false);
        }
    }
}

/// Brings an external meeting/browser window to the foreground reliably even when invoked from
/// the `WS_EX_NOACTIVATE` Notch overlay (attaches both current/foreground/target thread inputs).
pub(crate) fn focus_external_hwnd_reliable(raw_hwnd: isize) {
    if raw_hwnd == 0 {
        return;
    }
    let hwnd = HWND(raw_hwnd as *mut c_void);
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }

        let fg = GetForegroundWindow();
        let fg_tid = if !fg.0.is_null() && fg != hwnd {
            GetWindowThreadProcessId(fg, None)
        } else {
            0
        };
        let target_tid = GetWindowThreadProcessId(hwnd, None);
        let cur_tid = GetCurrentThreadId();

        let attached_fg = fg_tid != 0
            && fg_tid != cur_tid
            && AttachThreadInput(cur_tid, fg_tid, true).as_bool();
        let attached_target = target_tid != 0
            && target_tid != cur_tid
            && target_tid != fg_tid
            && AttachThreadInput(cur_tid, target_tid, true).as_bool();

        let was_topmost = (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & (WS_EX_TOPMOST.0 as isize)) != 0;
        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
        );
        if !was_topmost {
            let _ = SetWindowPos(
                hwnd,
                HWND_NOTOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            );
        }

        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
        let _ = SetFocus(hwnd);

        if attached_target {
            let _ = AttachThreadInput(cur_tid, target_tid, false);
        }
        if attached_fg {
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

const OVERLAY_HIDE_DELAY: Duration = Duration::from_millis(2150);
const OVERLAY_SILENT_HIDE_DELAY: Duration = Duration::from_millis(450);
const EXIT_FULLSCREEN_CONFIRM: Duration = Duration::from_millis(900);
const GAME_CONFIG_CACHE_TTL: Duration = Duration::from_secs(10);

static GAME_CONFIG_STORE_CACHE: OnceLock<Mutex<(Option<Instant>, HashSet<String>)>> =
    OnceLock::new();

pub fn tick_overlay_cursor(
    raw_hwnd: isize,
    bounds: NotchHitBounds,
    currently_passthrough: bool,
    was_mouse_down: &mut bool,
    tick_counter: &mut u32,
    hide_on_fullscreen: bool,
    hide_state: &mut OverlayHideState,
) -> OverlayTickResult {
    if raw_hwnd == 0 {
        return OverlayTickResult {
            cursor_inside: false,
            passthrough: currently_passthrough,
            clicked_outside: false,
            fullscreen_hidden: false,
            mode_transition: None,
        };
    }

    unsafe {
        let hwnd = HWND(raw_hwnd as *mut c_void);
        *tick_counter = tick_counter.wrapping_add(1);

        // Check fullscreen video / slide presentation / gaming mode every 6 ticks (~150ms), or continuously while active
        let mode_transition = if !hide_on_fullscreen {
            hide_state.notified_hwnds.clear();
            advance_overlay_hide_state(hide_state, OverlayDisplayMode::None, 0, Instant::now())
        } else if *tick_counter % 6 == 0 || hide_state.active_mode != OverlayDisplayMode::None {
            if *tick_counter % 40 == 0 && !hide_state.notified_hwnds.is_empty() {
                hide_state
                    .notified_hwnds
                    .retain(|&h, _| IsWindow(HWND(h as *mut c_void)).as_bool());
            }
            let (detected, fg_hwnd) = detect_overlay_mode(hwnd);
            advance_overlay_hide_state(hide_state, detected, fg_hwnd, Instant::now())
        } else {
            None
        };

        if hide_state.hidden {
            if IsWindowVisible(hwnd).as_bool() {
                enforce_stealth_styles(hwnd, true, false);
                let _ = ShowWindowAsync(hwnd, SW_HIDE);
            }
            return OverlayTickResult {
                cursor_inside: false,
                passthrough: true,
                clicked_outside: false,
                fullscreen_hidden: true,
                mode_transition,
            };
        }

        if hide_state.active_mode != OverlayDisplayMode::None {
            if IsIconic(hwnd).as_bool() || !IsWindowVisible(hwnd).as_bool() {
                let _ = ShowWindowAsync(hwnd, SW_SHOWNOACTIVATE);
                enforce_stealth_styles(hwnd, true, false);
                let _ = SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS,
                );
                delete_shell_tab(hwnd);
            } else {
                enforce_stealth_styles(hwnd, true, false);
                if mode_transition.is_some()
                    || (*tick_counter % 20 == 0 && needs_topmost_reassert(hwnd))
                {
                    let _ = SetWindowPos(
                        hwnd,
                        HWND_TOPMOST,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
                    );
                }
            }
            return OverlayTickResult {
                cursor_inside: false,
                passthrough: true,
                clicked_outside: false,
                fullscreen_hidden: false,
                mode_transition,
            };
        }

        // Re-purge shell tab shortly after WebView2 finishes loading (ticks 15, 60, and periodically)
        if *tick_counter == 15 || *tick_counter == 60 || (*tick_counter % 200 == 0) {
            enforce_stealth_styles(hwnd, currently_passthrough, true);
            delete_shell_tab(hwnd);
        }

        // Cache foreground desktop-shell check so we only call OpenProcess when foreground HWND changes
        let fg = GetForegroundWindow();
        let fg_raw = fg.0 as isize;
        if fg_raw != hide_state.last_fg_hwnd {
            let is_shell = is_desktop_shell_hwnd(fg);
            hide_state.last_fg_hwnd = fg_raw;
            hide_state.last_fg_is_desktop_shell = is_shell;
            if is_shell {
                hide_state.retop_burst_ticks = 6;
            }
        }

        // Check if Win+D or Alt+Tab shell pushed us down / minimized us
        if IsIconic(hwnd).as_bool() || !IsWindowVisible(hwnd).as_bool() {
            let _ = ShowWindowAsync(hwnd, SW_SHOWNOACTIVATE);
            enforce_stealth_styles(hwnd, currently_passthrough, true);
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS,
            );
            delete_shell_tab(hwnd);
        } else if hide_state.retop_burst_ticks > 0 {
            let remaining = hide_state.retop_burst_ticks.saturating_sub(1);
            hide_state.retop_burst_ticks = remaining;
            if matches!(remaining, 5 | 2 | 0) {
                enforce_stealth_styles(hwnd, currently_passthrough, false);
                let _ = SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
                );
            }
        } else if *tick_counter % 40 == 0 && needs_topmost_reassert(hwnd) {
            enforce_stealth_styles(hwnd, currently_passthrough, false);
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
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
                mode_transition,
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
            enforce_stealth_styles(hwnd, want_passthrough, false);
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
            mode_transition,
        }
    }
}

fn advance_overlay_hide_state(
    state: &mut OverlayHideState,
    detected: OverlayDisplayMode,
    fg_hwnd: isize,
    now: Instant,
) -> Option<OverlayModeTransition> {
    if detected == OverlayDisplayMode::None {
        for (&h, (_, exit_since)) in state.notified_hwnds.iter_mut() {
            if h != fg_hwnd {
                *exit_since = None;
            }
        }
        if fg_hwnd != 0 {
            let confirmed_exit = if let Some((_, exit_since)) = state.notified_hwnds.get_mut(&fg_hwnd)
            {
                match *exit_since {
                    None => {
                        *exit_since = Some(now);
                        false
                    }
                    Some(since) => now.saturating_duration_since(since) >= EXIT_FULLSCREEN_CONFIRM,
                }
            } else {
                false
            };
            if confirmed_exit {
                state.notified_hwnds.remove(&fg_hwnd);
            }
        }

        if state.active_mode != OverlayDisplayMode::None {
            state.active_mode = OverlayDisplayMode::None;
            state.active_hwnd = 0;
            state.entered_at = None;
            state.hide_after = Duration::ZERO;
            state.hidden = false;
            return Some(OverlayModeTransition {
                mode: OverlayDisplayMode::None,
                silent: false,
            });
        }
        return None;
    }

    if let Some((_, exit_since)) = state.notified_hwnds.get_mut(&fg_hwnd) {
        *exit_since = None;
    }

    if detected != state.active_mode || fg_hwnd != state.active_hwnd {
        let already_notified = fg_hwnd != 0
            && state
                .notified_hwnds
                .get(&fg_hwnd)
                .is_some_and(|(m, _)| *m == detected);

        state.active_mode = detected;
        state.active_hwnd = fg_hwnd;

        if already_notified {
            if state.hidden {
                return None;
            }
            state.entered_at = Some(now);
            state.hide_after = OVERLAY_SILENT_HIDE_DELAY;
            state.hidden = false;
            return Some(OverlayModeTransition {
                mode: detected,
                silent: true,
            });
        }

        if fg_hwnd != 0 {
            state.notified_hwnds.insert(fg_hwnd, (detected, None));
        }
        state.entered_at = Some(now);
        state.hide_after = OVERLAY_HIDE_DELAY;
        state.hidden = false;
        return Some(OverlayModeTransition {
            mode: detected,
            silent: false,
        });
    }

    if !state.hidden
        && state
            .entered_at
            .is_some_and(|t| now.saturating_duration_since(t) >= state.hide_after)
    {
        state.hidden = true;
    }

    None
}

fn is_in_game_config_store(full_path_lower: &str) -> bool {
    if full_path_lower.is_empty() {
        return false;
    }
    let cache = GAME_CONFIG_STORE_CACHE.get_or_init(|| Mutex::new((None, HashSet::new())));
    let Ok(mut guard) = cache.lock() else {
        return false;
    };
    let now = Instant::now();
    let needs_refresh = guard
        .0
        .is_none_or(|last| now.saturating_duration_since(last) >= GAME_CONFIG_CACHE_TTL);
    if needs_refresh {
        let mut entries = HashSet::new();
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(children) = hkcu.open_subkey("System\\GameConfigStore\\Children") {
            for sub_name in children.enum_keys().flatten() {
                if let Ok(sub_key) = children.open_subkey(&sub_name) {
                    if let Ok(exe_path) = sub_key.get_value::<String, _>("MatchedExeFullPath") {
                        let trimmed = exe_path.trim().to_ascii_lowercase();
                        if !trimmed.is_empty() {
                            entries.insert(trimmed);
                        }
                    }
                }
            }
        }
        guard.0 = Some(now);
        guard.1 = entries;
    }
    guard.1.contains(full_path_lower)
}

fn is_known_fullscreen_media_or_presentation(exe: &str) -> bool {
    matches!(
        exe,
        "chrome.exe"
            | "msedge.exe"
            | "brave.exe"
            | "firefox.exe"
            | "opera.exe"
            | "vivaldi.exe"
            | "arc.exe"
            | "coccoc.exe"
            | "zen.exe"
            | "browser.exe"
            | "vlc.exe"
            | "mpv.exe"
            | "potplayermini64.exe"
            | "potplayermini.exe"
            | "mpc-hc64.exe"
            | "mpc-hc.exe"
            | "mpc-be64.exe"
            | "mpc-be.exe"
            | "wmplayer.exe"
            | "video.ui.exe"
            | "microsoft.media.player.exe"
            | "kodi.exe"
            | "plex.exe"
            | "jellyfinmediaplayer.exe"
            | "stremio.exe"
            | "netflix.exe"
            | "powerpnt.exe"
            | "wps.exe"
            | "wpp.exe"
            | "soffice.bin"
            | "acrobat.exe"
            | "acrord32.exe"
            | "foxitpdfreader.exe"
            | "figma.exe"
            | "canva.exe"
            | "code.exe"
            | "windowsterminal.exe"
            | "mstsc.exe"
            | "obs64.exe"
            | "obs32.exe"
    )
}

fn is_known_game_class(class_name: &str) -> bool {
    matches!(
        class_name,
        "UnityWndClass"
            | "UnrealWindow"
            | "SDL_app"
            | "GLFW30"
            | "LWJGL"
            | "RiotWindowClass"
            | "Valve001"
            | "CryENGINE"
            | "Direct3DWindowClass"
            | "grcWindow"
            | "LaunchUnrealUWindowsClient"
    )
}

fn is_known_game_path(full_path_lower: &str) -> bool {
    const GAME_PATH_MARKERS: &[&str] = &[
        "\\steamapps\\common\\",
        "\\epic games\\",
        "\\riot games\\",
        "\\hoyoplay\\games\\",
        "\\genshin impact\\",
        "\\honkai",
        "\\ubisoft game launcher\\games\\",
        "\\ea games\\",
        "\\origin games\\",
        "\\xboxgames\\",
        "\\gog galaxy\\games\\",
        "\\.minecraft\\",
        "\\roblox\\versions\\",
        "\\garena\\",
    ];
    GAME_PATH_MARKERS
        .iter()
        .any(|marker| full_path_lower.contains(marker))
}

#[allow(clippy::too_many_arguments)]
fn classify_overlay_mode(
    exe: &str,
    full_path: &str,
    class_name: &str,
    quns_presentation: bool,
    quns_d3d_fullscreen: bool,
    quns_busy: bool,
    covers_entire_monitor: bool,
    borderless_or_no_frame: bool,
    window_size_ok_for_game: bool,
    in_game_config_store: bool,
) -> OverlayDisplayMode {
    if is_ignored_shell_class(class_name) || is_ignored_shell_exe(exe) {
        return OverlayDisplayMode::None;
    }

    if quns_presentation || class_name == "screenClass" || (quns_busy && class_name == "screenClass")
    {
        return OverlayDisplayMode::FullScreen;
    }

    if is_known_fullscreen_media_or_presentation(exe) {
        if quns_d3d_fullscreen || (covers_entire_monitor && borderless_or_no_frame) {
            return OverlayDisplayMode::FullScreen;
        }
        return OverlayDisplayMode::None;
    }

    if in_game_config_store && window_size_ok_for_game {
        return OverlayDisplayMode::Gaming;
    }

    if quns_d3d_fullscreen {
        return OverlayDisplayMode::Gaming;
    }

    if covers_entire_monitor && borderless_or_no_frame {
        if is_known_game_class(class_name) || is_known_game_path(full_path) {
            return OverlayDisplayMode::Gaming;
        }
        return OverlayDisplayMode::FullScreen;
    }

    OverlayDisplayMode::None
}

/// Detects Full Screen Mode (YouTube, Netflix, VLC, browser F11, PowerPoint Slide Show) and
/// Gaming Mode (Windows GameConfigStore / D3D fullscreen / game engines) on the Notch's monitor
/// while strictly ignoring Desktop, Taskbar, Alt+Tab, and WacOS shell overlays.
unsafe fn detect_overlay_mode(notch_hwnd: HWND) -> (OverlayDisplayMode, isize) {
    let fg = GetForegroundWindow();
    if fg.0.is_null() || fg == notch_hwnd {
        return (OverlayDisplayMode::None, 0);
    }
    let fg_hwnd = fg.0 as isize;

    let mut class_buf = [0u16; 64];
    let len = GetClassNameW(fg, &mut class_buf);
    let class_name = if len > 0 {
        String::from_utf16_lossy(&class_buf[..len as usize])
    } else {
        String::new()
    };

    if is_ignored_shell_class(&class_name) {
        return (OverlayDisplayMode::None, 0);
    }

    let (full_path, exe) = hwnd_exe_paths(fg).unwrap_or_default();
    if is_ignored_shell_exe(&exe) {
        return (OverlayDisplayMode::None, 0);
    }

    // Check if foreground window is on the same monitor as our Notch
    let notch_mon = MonitorFromWindow(notch_hwnd, MONITOR_DEFAULTTOPRIMARY);
    let fg_mon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
    if notch_mon != fg_mon {
        return (OverlayDisplayMode::None, fg_hwnd);
    }

    let (quns_presentation, quns_d3d_fullscreen, quns_busy) = match SHQueryUserNotificationState() {
        Ok(state) => (
            state == QUNS_PRESENTATION_MODE,
            state == QUNS_RUNNING_D3D_FULL_SCREEN,
            state == QUNS_BUSY,
        ),
        Err(_) => (false, false, false),
    };

    let mut mon_info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    let mut fg_rect = RECT::default();
    let (covers_entire_monitor, window_size_ok_for_game) =
        if GetMonitorInfoW(notch_mon, &mut mon_info).as_bool()
            && GetWindowRect(fg, &mut fg_rect).is_ok()
        {
            let mon = mon_info.rcMonitor;
            let covers = fg_rect.left <= mon.left
                && fg_rect.top <= mon.top
                && fg_rect.right >= mon.right
                && fg_rect.bottom >= mon.bottom;
            let fg_w = fg_rect.right - fg_rect.left;
            let fg_h = fg_rect.bottom - fg_rect.top;
            (covers, fg_w >= 640 && fg_h >= 400)
        } else {
            (false, false)
        };

    let style = GetWindowLongPtrW(fg, GWL_STYLE);
    let has_caption = (style & (WS_CAPTION.0 as isize)) == (WS_CAPTION.0 as isize);
    let has_thickframe = (style & (WS_THICKFRAME.0 as isize)) != 0;
    let borderless_or_no_frame = !has_caption || !has_thickframe;

    let in_game_config_store = is_in_game_config_store(&full_path);

    let mode = classify_overlay_mode(
        &exe,
        &full_path,
        &class_name,
        quns_presentation,
        quns_d3d_fullscreen,
        quns_busy,
        covers_entire_monitor,
        borderless_or_no_frame,
        window_size_ok_for_game,
        in_game_config_store,
    );
    (mode, fg_hwnd)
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

fn is_desktop_shell_exe(exe: &str) -> bool {
    exe == "explorer.exe"
        || exe == "shellexperiencehost.exe"
        || exe == "startmenuexperiencehost.exe"
        || exe == "searchhost.exe"
        || exe == "searchapp.exe"
        || exe == "lockapp.exe"
        || exe == "dwm.exe"
        || exe == "wacosshell.exe"
        || exe.contains("mydock")
        || exe.contains("seelen")
}

fn is_ignored_shell_exe(exe: &str) -> bool {
    is_desktop_shell_exe(exe)
        || exe == "isla.exe"
        || exe == "isla-desktop.exe"
        || exe.contains("wacos")
}

unsafe fn hwnd_exe_paths(hwnd: HWND) -> Option<(String, String)> {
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
    let full = String::from_utf16_lossy(&buf[..size as usize]).to_ascii_lowercase();
    let base = full.rsplit(['\\', '/']).next()?.to_string();
    Some((full, base))
}

unsafe fn hwnd_exe_basename(hwnd: HWND) -> Option<String> {
    hwnd_exe_paths(hwnd).map(|(_, base)| base)
}

unsafe fn is_desktop_shell_hwnd(fg: HWND) -> bool {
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
        if is_desktop_shell_exe(&exe) {
            return true;
        }
    }
    false
}

unsafe fn needs_topmost_reassert(hwnd: HWND) -> bool {
    let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
    if (ex & (WS_EX_TOPMOST.0 as isize)) == 0 {
        return true;
    }
    let mut cur = hwnd;
    let mut class_buf = [0u16; 64];
    for _ in 0..8 {
        let Ok(prev) = GetWindow(cur, GW_HWNDPREV) else {
            break;
        };
        if prev.0.is_null() {
            break;
        }
        if IsWindowVisible(prev).as_bool() {
            let len = GetClassNameW(prev, &mut class_buf);
            if len > 0 {
                let name = String::from_utf16_lossy(&class_buf[..len as usize]);
                if is_ignored_shell_class(&name) {
                    return true;
                }
            }
        }
        cur = prev;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classify_fullscreen_and_gaming_modes() {
        assert_eq!(
            classify_overlay_mode(
                "chrome.exe",
                "c:\\program files\\google\\chrome\\application\\chrome.exe",
                "Chrome_WidgetWin_1",
                false,
                false,
                false,
                true,
                true,
                true,
                false,
            ),
            OverlayDisplayMode::FullScreen
        );

        assert_eq!(
            classify_overlay_mode(
                "chrome.exe",
                "c:\\program files\\google\\chrome\\application\\chrome.exe",
                "Chrome_WidgetWin_1",
                false,
                false,
                false,
                false,
                false,
                true,
                false,
            ),
            OverlayDisplayMode::None
        );

        assert_eq!(
            classify_overlay_mode(
                "powerpnt.exe",
                "c:\\program files\\microsoft office\\root\\office16\\powerpnt.exe",
                "screenClass",
                true,
                false,
                true,
                true,
                true,
                true,
                false,
            ),
            OverlayDisplayMode::FullScreen
        );

        assert_eq!(
            classify_overlay_mode(
                "zenlesszonezero.exe",
                "c:\\program files\\hoyoplay\\games\\zenlesszonezero game\\zenlesszonezero.exe",
                "UnityWndClass",
                false,
                false,
                false,
                false,
                false,
                true,
                true,
            ),
            OverlayDisplayMode::Gaming
        );

        assert_eq!(
            classify_overlay_mode(
                "mygame.exe",
                "d:\\games\\mygame.exe",
                "GameWnd",
                false,
                true,
                false,
                true,
                true,
                true,
                false,
            ),
            OverlayDisplayMode::Gaming
        );

        assert_eq!(
            classify_overlay_mode(
                "eldenring.exe",
                "d:\\steamlibrary\\steamapps\\common\\elden ring\\game\\eldenring.exe",
                "ELDEN RING",
                false,
                false,
                false,
                true,
                true,
                true,
                false,
            ),
            OverlayDisplayMode::Gaming
        );

        assert_eq!(
            classify_overlay_mode(
                "explorer.exe",
                "c:\\windows\\explorer.exe",
                "Progman",
                false,
                true,
                false,
                true,
                true,
                true,
                true,
            ),
            OverlayDisplayMode::None
        );
    }

    #[test]
    fn overlay_hide_state_pops_up_then_hides_and_restores() {
        let mut state = OverlayHideState::default();
        let t0 = Instant::now();

        assert_eq!(
            advance_overlay_hide_state(&mut state, OverlayDisplayMode::Gaming, 1001, t0),
            Some(OverlayModeTransition {
                mode: OverlayDisplayMode::Gaming,
                silent: false,
            })
        );
        assert!(!state.hidden);

        assert_eq!(
            advance_overlay_hide_state(
                &mut state,
                OverlayDisplayMode::Gaming,
                1001,
                t0 + Duration::from_millis(1800)
            ),
            None
        );
        assert!(!state.hidden);

        assert_eq!(
            advance_overlay_hide_state(
                &mut state,
                OverlayDisplayMode::Gaming,
                1001,
                t0 + OVERLAY_HIDE_DELAY
            ),
            None
        );
        assert!(state.hidden);

        assert_eq!(
            advance_overlay_hide_state(
                &mut state,
                OverlayDisplayMode::None,
                2002,
                t0 + Duration::from_millis(3000)
            ),
            Some(OverlayModeTransition {
                mode: OverlayDisplayMode::None,
                silent: false,
            })
        );
        assert!(!state.hidden);
        assert_eq!(state.active_mode, OverlayDisplayMode::None);
    }

    #[test]
    fn per_window_fullscreen_session_suppresses_repeat_popup() {
        let mut state = OverlayHideState::default();
        let t0 = Instant::now();
        let app_a = 111isize;
        let app_b = 222isize;

        // App A enters fullscreen -> notify
        assert_eq!(
            advance_overlay_hide_state(&mut state, OverlayDisplayMode::FullScreen, app_a, t0),
            Some(OverlayModeTransition {
                mode: OverlayDisplayMode::FullScreen,
                silent: false,
            })
        );
        assert_eq!(
            advance_overlay_hide_state(
                &mut state,
                OverlayDisplayMode::FullScreen,
                app_a,
                t0 + OVERLAY_HIDE_DELAY
            ),
            None
        );
        assert!(state.hidden);

        // Switch to App B (non-fullscreen) -> restore notch
        assert_eq!(
            advance_overlay_hide_state(
                &mut state,
                OverlayDisplayMode::None,
                app_b,
                t0 + Duration::from_millis(3000)
            ),
            Some(OverlayModeTransition {
                mode: OverlayDisplayMode::None,
                silent: false,
            })
        );
        assert!(!state.hidden);

        // Switch back to App A -> silent hide without popup
        let t_back = t0 + Duration::from_millis(5000);
        assert_eq!(
            advance_overlay_hide_state(&mut state, OverlayDisplayMode::FullScreen, app_a, t_back),
            Some(OverlayModeTransition {
                mode: OverlayDisplayMode::FullScreen,
                silent: true,
            })
        );
        assert!(!state.hidden);
        assert_eq!(
            advance_overlay_hide_state(
                &mut state,
                OverlayDisplayMode::FullScreen,
                app_a,
                t_back + OVERLAY_SILENT_HIDE_DELAY
            ),
            None
        );
        assert!(state.hidden);

        // Brief non-fullscreen flicker on App A (< EXIT_FULLSCREEN_CONFIRM) keeps session
        let t_flicker = t_back + Duration::from_millis(1000);
        assert_eq!(
            advance_overlay_hide_state(&mut state, OverlayDisplayMode::None, app_a, t_flicker),
            Some(OverlayModeTransition {
                mode: OverlayDisplayMode::None,
                silent: false,
            })
        );
        assert_eq!(
            advance_overlay_hide_state(
                &mut state,
                OverlayDisplayMode::FullScreen,
                app_a,
                t_flicker + Duration::from_millis(400)
            ),
            Some(OverlayModeTransition {
                mode: OverlayDisplayMode::FullScreen,
                silent: true,
            })
        );

        // Sustained exit on App A (>= EXIT_FULLSCREEN_CONFIRM) resets session
        let t_exit = t_flicker + Duration::from_millis(1000);
        assert_eq!(
            advance_overlay_hide_state(&mut state, OverlayDisplayMode::None, app_a, t_exit),
            Some(OverlayModeTransition {
                mode: OverlayDisplayMode::None,
                silent: false,
            })
        );
        assert_eq!(
            advance_overlay_hide_state(
                &mut state,
                OverlayDisplayMode::None,
                app_a,
                t_exit + EXIT_FULLSCREEN_CONFIRM
            ),
            None
        );
        assert_eq!(
            advance_overlay_hide_state(
                &mut state,
                OverlayDisplayMode::FullScreen,
                app_a,
                t_exit + EXIT_FULLSCREEN_CONFIRM + Duration::from_millis(100)
            ),
            Some(OverlayModeTransition {
                mode: OverlayDisplayMode::FullScreen,
                silent: false,
            })
        );
    }

    #[test]
    fn desktop_shell_vs_ignored_exe_classification() {
        assert!(!is_desktop_shell_exe("isla.exe"));
        assert!(!is_desktop_shell_exe("isla-desktop.exe"));
        assert!(!is_desktop_shell_exe("wacoscalculator.exe"));
        assert!(is_desktop_shell_exe("wacosshell.exe"));
        assert!(is_desktop_shell_exe("explorer.exe"));

        assert!(is_ignored_shell_exe("isla.exe"));
        assert!(is_ignored_shell_exe("isla-desktop.exe"));
        assert!(is_ignored_shell_exe("wacoscalculator.exe"));
        assert!(is_ignored_shell_exe("wacosshell.exe"));
        assert!(is_ignored_shell_exe("explorer.exe"));
    }
}
