//! iSla unified desktop shell (Tauri v2 + Rust Core).

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::Duration;

use isla_auth::{
    get_google_auth_status, load_weather_api_keys, run_google_pkce_sign_in,
    save_stored_client_config, save_weather_api_keys, sign_out_google_account,
    sync_google_workspace_data, AccountProfile, GoogleAuthStatus, GoogleSyncSnapshot,
    WeatherApiKeys,
};
use isla_core::{NotchEngine, NotchSnapshot, SpringPhysics};
use isla_os::{
    bring_mini_app_to_front, configure_mini_app_hwnd, configure_notch_overlay_hwnd,
    inspect_clipboard_preview, open_windows_settings, perform_meeting_action,
    poll_audio_and_brightness, poll_live_os_state, read_clipboard_sequence, send_media_command,
    set_lcd_brightness, set_master_mute, set_master_volume, set_window_bounds_atomic,
    switch_input_language, tick_overlay_cursor, toggle_capslock, KeyboardHudPoller, LiveOsSnapshot,
    MediaControlCommand, MeetingAction, NotchHitBounds, SessionHudPoller, SystemHudEvent,
};
use serde::{Deserialize, Serialize};
use tauri::{
    image::Image as TauriImage, AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, State,
    WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MiniAppId {
    Calendar,
    Notes,
    Reminders,
    Calculator,
    Weather,
    Settings,
}

impl MiniAppId {
    fn window_label(self) -> &'static str {
        match self {
            Self::Calendar => "mini-calendar",
            Self::Notes => "mini-notes",
            Self::Reminders => "mini-reminders",
            Self::Calculator => "mini-calculator",
            Self::Weather => "mini-weather",
            Self::Settings => "mini-settings",
        }
    }

    fn title(self) -> &'static str {
        match self {
            Self::Calendar => "Lịch",
            Self::Notes => "Ghi chú",
            Self::Reminders => "Lời nhắc",
            Self::Calculator => "Máy tính",
            Self::Weather => "Thời tiết",
            Self::Settings => "Cài đặt",
        }
    }

    fn aumid(self) -> &'static str {
        match self {
            Self::Calendar => "app.isla.mini.calendar",
            Self::Notes => "app.isla.mini.notes",
            Self::Reminders => "app.isla.mini.reminders",
            Self::Calculator => "app.isla.mini.calculator",
            Self::Weather => "app.isla.mini.weather",
            Self::Settings => "app.isla.mini.settings",
        }
    }

    fn default_size(self) -> (f64, f64) {
        match self {
            Self::Calculator => (244.0, 440.0),
            Self::Weather => (900.0, 580.0),
            Self::Reminders => (780.0, 560.0),
            Self::Notes => (860.0, 540.0),
            Self::Calendar => (1040.0, 620.0),
            Self::Settings => (760.0, 560.0),
        }
    }
}

pub struct IslaAppState {
    pub engine: Mutex<NotchEngine>,
    pub live_os: Mutex<LiveOsSnapshot>,
    pub hit_bounds: Arc<Mutex<NotchHitBounds>>,
    pub hide_on_fullscreen: Arc<AtomicBool>,
    pub running: Arc<AtomicBool>,
}

#[tauri::command]
fn get_notch_snapshot(state: State<'_, IslaAppState>) -> Result<NotchSnapshot, String> {
    let engine = state.engine.lock().map_err(|_| "notch engine lock poisoned")?;
    Ok(engine.snapshot())
}

#[tauri::command]
fn set_notch_expanded(
    expanded: bool,
    state: State<'_, IslaAppState>,
) -> Result<NotchSnapshot, String> {
    let mut engine = state.engine.lock().map_err(|_| "notch engine lock poisoned")?;
    engine.set_expanded(expanded);
    Ok(engine.snapshot())
}

#[tauri::command]
fn get_live_state(state: State<'_, IslaAppState>) -> Result<LiveOsSnapshot, String> {
    let live = state.live_os.lock().map_err(|_| "live state lock poisoned")?;
    Ok(live.clone())
}

/// Runs SMTC media control on a dedicated MTA blocking worker thread (never on the STA UI thread!).
#[tauri::command]
async fn media_command(app: AppHandle, cmd: MediaControlCommand) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let res = send_media_command(cmd).map_err(|e| e.to_string());
        // Refresh media state right after command so Play/Pause & track skip reflect immediately
        std::thread::sleep(Duration::from_millis(120));
        let updated = poll_live_os_state();
        if let Ok(mut guard) = app.state::<IslaAppState>().live_os.lock() {
            *guard = updated.clone();
        }
        let _ = app.emit("isla://live-state", &updated);
        res
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn meeting_action(app: AppHandle, action: MeetingAction) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let res = perform_meeting_action(action).map_err(|e| e.to_string());
        std::thread::sleep(Duration::from_millis(120));
        let updated = poll_live_os_state();
        if let Ok(mut guard) = app.state::<IslaAppState>().live_os.lock() {
            *guard = updated.clone();
        }
        let _ = app.emit("isla://live-state", &updated);
        res
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn open_system_settings(target: String) -> Result<(), String> {
    open_windows_settings(&target).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_hide_on_fullscreen(state: State<'_, IslaAppState>) -> bool {
    state.hide_on_fullscreen.load(Ordering::SeqCst)
}

#[tauri::command]
fn set_hide_on_fullscreen(enabled: bool, state: State<'_, IslaAppState>) {
    state.hide_on_fullscreen.store(enabled, Ordering::SeqCst);
}

#[tauri::command]
fn toggle_system_capslock() -> Result<(), String> {
    toggle_capslock().map_err(|e| e.to_string())
}

#[tauri::command]
fn switch_system_language() -> Result<(), String> {
    switch_input_language().map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_system_volume(percent: u8) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || set_master_volume(percent).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn set_system_mute(muted: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || set_master_mute(muted).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn set_system_brightness(percent: u8) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        set_lcd_brightness(percent).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn update_notch_bounds(
    bounds: NotchHitBounds,
    state: State<'_, IslaAppState>,
) -> Result<(), String> {
    if let Ok(mut guard) = state.hit_bounds.lock() {
        *guard = bounds;
    }
    Ok(())
}

/// Renders a crisp 32x32 RGBA macOS-style squircle taskbar icon per Mini-App so each
/// independent taskbar button has its own recognizable icon instead of sharing `iSla`'s logo.
fn build_mini_app_taskbar_icon(id: MiniAppId) -> TauriImage<'static> {
    const SIZE: usize = 32;
    let mut rgba = vec![0u8; SIZE * SIZE * 4];

    let mut put = |x: usize, y: usize, r: u8, g: u8, b: u8, a: u8| {
        if x >= SIZE || y >= SIZE || a == 0 {
            return;
        }
        let idx = (y * SIZE + x) * 4;
        if a == 255 || rgba[idx + 3] == 0 {
            rgba[idx] = r;
            rgba[idx + 1] = g;
            rgba[idx + 2] = b;
            rgba[idx + 3] = a;
        } else {
            let af = a as f32 / 255.0;
            let inv = 1.0 - af;
            rgba[idx] = (r as f32 * af + rgba[idx] as f32 * inv) as u8;
            rgba[idx + 1] = (g as f32 * af + rgba[idx + 1] as f32 * inv) as u8;
            rgba[idx + 2] = (b as f32 * af + rgba[idx + 2] as f32 * inv) as u8;
            rgba[idx + 3] = 255;
        }
    };

    let in_squircle = |x: f32, y: f32| -> bool {
        let nx = (x - 15.5).abs() / 15.0;
        let ny = (y - 15.5).abs() / 15.0;
        nx.powf(4.2) + ny.powf(4.2) <= 1.0
    };

    for y in 0..SIZE {
        for x in 0..SIZE {
            let fx = x as f32;
            let fy = y as f32;
            if !in_squircle(fx, fy) {
                continue;
            }
            let t = fy / 31.0;
            match id {
                MiniAppId::Calculator => {
                    // Silver squircle + dark calculator body + orange right column dots
                    let bg = (224.0 - 28.0 * t) as u8;
                    put(x, y, bg, bg, bg + 3, 255);
                    if (8..=23).contains(&x) && (4..=27).contains(&y) {
                        put(x, y, 36, 37, 40, 255);
                    }
                    if (10..=21).contains(&x) && (6..=11).contains(&y) {
                        put(x, y, 124, 125, 130, 255);
                    }
                    for &(cx, cy, orange) in &[
                        (11.5f32, 15.5f32, false),
                        (16.0, 15.5, false),
                        (20.5, 15.5, true),
                        (11.5, 20.0, false),
                        (16.0, 20.0, false),
                        (20.5, 20.0, true),
                        (11.5, 24.5, false),
                        (16.0, 24.5, false),
                        (20.5, 24.5, true),
                    ] {
                        if (fx - cx).hypot(fy - cy) <= 1.65 {
                            if orange {
                                put(x, y, 255, 149, 0, 255);
                            } else {
                                put(x, y, 228, 228, 232, 255);
                            }
                        }
                    }
                }
                MiniAppId::Weather => {
                    // Azure sky gradient + golden sun + soft white cloud
                    let r = (46.0 - 34.0 * t) as u8;
                    let g = (162.0 - 74.0 * t) as u8;
                    let b = (255.0 - 50.0 * t) as u8;
                    put(x, y, r, g, b, 255);
                    if (fx - 20.5).hypot(fy - 13.5) <= 6.0 {
                        put(x, y, 255, 208, 42, 255);
                    }
                    let in_cloud = (fx - 13.5).hypot(fy - 17.5) <= 6.2
                        || (fx - 20.0).hypot(fy - 19.5) <= 5.0
                        || (fx - 8.5).hypot(fy - 20.2) <= 4.0
                        || ((8..=21).contains(&x) && (18..=24).contains(&y));
                    if in_cloud {
                        let cg = (252.0 - 24.0 * ((fy - 12.0).max(0.0) / 14.0)) as u8;
                        put(x, y, cg, cg.saturating_add(4), 255, 242);
                    }
                }
                MiniAppId::Notes => {
                    // Warm white notepad + yellow top band + ruled lines
                    if y < 9 {
                        put(x, y, 255, 210, 18, 255);
                    } else {
                        put(x, y, 248, 248, 244, 255);
                        if y == 10 || y == 17 || y == 24 {
                            put(x, y, 206, 206, 212, 255);
                        }
                    }
                }
                MiniAppId::Reminders => {
                    // Clean white + Blue/Red/Orange dots + gray bars
                    put(x, y, 250, 250, 253, 255);
                    for &(cy, col) in &[
                        (8.5f32, (0u8, 122u8, 255u8)),
                        (16.0, (255, 59, 48)),
                        (23.5, (255, 149, 0)),
                    ] {
                        let d = (fx - 8.0).hypot(fy - cy);
                        if d <= 3.0 {
                            put(x, y, col.0, col.1, col.2, 255);
                        }
                        if d <= 1.3 {
                            put(x, y, 235, 242, 252, 255);
                        }
                        if (13..=26).contains(&x) && (fy - cy).abs() <= 0.9 {
                            put(x, y, 174, 174, 180, 255);
                        }
                    }
                }
                MiniAppId::Calendar => {
                    // White card + red header bar + dark calendar date block
                    put(x, y, 250, 250, 253, 255);
                    if y < 10 {
                        put(x, y, 255, 59, 48, 255);
                    } else if (11..=20).contains(&x) && (14..=25).contains(&y) {
                        if x <= 14 || y <= 17 || (x >= 17 && y >= 22) || y == 20 {
                            put(x, y, 36, 36, 40, 255);
                        }
                    }
                }
                MiniAppId::Settings => {
                    // Metallic gray squircle + white gear ring
                    let bg = (150.0 - 44.0 * t) as u8;
                    put(x, y, bg, bg + 1, bg + 5, 255);
                    let d = (fx - 15.5).hypot(fy - 15.5);
                    if (d >= 7.5 && d <= 11.2) || d <= 3.4 {
                        put(x, y, 240, 241, 245, 255);
                    }
                }
            }
        }
    }

    TauriImage::new_owned(rgba, SIZE as u32, SIZE as u32)
}

/// IMPORTANT: `async fn` prevents WebView2 creation deadlock on Windows main STA thread!
/// Uses `index.html` + window label routing (`mini-*`) to avoid URL `#` percent-encoding 404s.
/// Gives each Mini-App its own independent Windows Taskbar entry (AUMID + icon) and pops it
/// immediately to the front & focused even when launched from the `WS_EX_NOACTIVATE` Notch.
#[tauri::command]
async fn open_mini_app(app: AppHandle, id: MiniAppId) -> Result<(), String> {
    let label = id.window_label();
    if let Some(existing) = app.get_webview_window(label) {
        let _ = existing.unminimize();
        let _ = existing.show();
        #[cfg(windows)]
        if let Ok(hwnd) = existing.hwnd() {
            let raw = hwnd.0 as isize;
            configure_mini_app_hwnd(raw, id.aumid(), id.title());
            bring_mini_app_to_front(raw);
        }
        let _ = existing.set_focus();
        return Ok(());
    }

    let (width, height) = id.default_size();
    let resizable = !matches!(id, MiniAppId::Calculator);
    let win = WebviewWindowBuilder::new(&app, label, WebviewUrl::App("index.html".into()))
        .title(id.title())
        .inner_size(width, height)
        .resizable(resizable)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .skip_taskbar(false)
        .visible(false)
        .center()
        .focused(true)
        .build()
        .map_err(|e| e.to_string())?;

    let _ = win.set_icon(build_mini_app_taskbar_icon(id));

    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        let raw = hwnd.0 as isize;
        // Set unique AUMID BEFORE first ShowWindow so Windows Taskbar creates a separate tab immediately!
        configure_mini_app_hwnd(raw, id.aumid(), id.title());
        bring_mini_app_to_front(raw);
        // Second gentle front-focus nudge after WebView2 child HWND initializes
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(160));
            bring_mini_app_to_front(raw);
        });
    }

    let _ = win.show();
    let _ = win.set_focus();

    Ok(())
}

#[tauri::command]
fn resize_mini_window(
    window: WebviewWindow,
    width: f64,
    height: f64,
    shift_x: f64,
) -> Result<(), String> {
    let scale = window.scale_factor().unwrap_or(1.0);
    let phys_w = (width * scale).round() as i32;
    let phys_h = (height * scale).round() as i32;
    let current_pos = window.outer_position().ok();
    let monitor = window.current_monitor().ok().flatten();

    if let Some(pos) = current_pos {
        let mut next_x = pos.x + (shift_x * scale).round() as i32;
        let mut next_y = pos.y;
        if let Some(mon) = monitor {
            let mon_pos = mon.position();
            let mon_size = mon.size();
            let min_x = mon_pos.x + 8;
            let max_x = (mon_pos.x + mon_size.width as i32 - phys_w - 8).max(min_x);
            let min_y = mon_pos.y + 8;
            let max_y = (mon_pos.y + mon_size.height as i32 - phys_h - 8).max(min_y);
            next_x = next_x.clamp(min_x, max_x);
            next_y = next_y.clamp(min_y, max_y);
        }

        #[cfg(windows)]
        if let Ok(hwnd) = window.hwnd() {
            set_window_bounds_atomic(hwnd.0 as isize, next_x, next_y, phys_w, phys_h);
            return Ok(());
        }

        window
            .set_size(LogicalSize::new(width, height))
            .map_err(|e| e.to_string())?;
        if next_x != pos.x || next_y != pos.y {
            let _ = window.set_position(PhysicalPosition::new(next_x, next_y));
        }
        return Ok(());
    }

    window
        .set_size(LogicalSize::new(width, height))
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn get_google_account() -> GoogleAuthStatus {
    get_google_auth_status()
}

#[tauri::command]
fn save_google_oauth_client(
    client_id: String,
    client_secret: Option<String>,
) -> Result<GoogleAuthStatus, String> {
    save_stored_client_config(client_id, client_secret).map_err(|e| e.to_string())?;
    Ok(get_google_auth_status())
}

#[tauri::command]
async fn start_google_sign_in() -> Result<AccountProfile, String> {
    run_google_pkce_sign_in().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn sign_out_google() -> Result<GoogleAuthStatus, String> {
    sign_out_google_account().await.map_err(|e| e.to_string())?;
    Ok(get_google_auth_status())
}

#[tauri::command]
async fn sync_google_now() -> Result<GoogleSyncSnapshot, String> {
    sync_google_workspace_data().await.map_err(|e| e.to_string())
}

#[tauri::command]
fn get_weather_api_keys() -> WeatherApiKeys {
    load_weather_api_keys()
}

#[tauri::command]
fn set_weather_api_keys(
    owm_api_key: Option<String>,
    weather_api_key: Option<String>,
) -> Result<(), String> {
    save_weather_api_keys(owm_api_key, weather_api_key).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("Chỉ cho phép mở liên kết https:// an toàn.".to_string());
    }
    #[cfg(windows)]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn trigger_welcome_hud(app: AppHandle, reason: Option<String>) {
    let r = reason.unwrap_or_else(|| "startup".to_string());
    let _ = app.emit("isla://hud-event", SystemHudEvent::SessionWelcome { reason: r });
}

#[tauri::command]
fn quit_isla(app: AppHandle, state: State<'_, IslaAppState>) {
    state.running.store(false, Ordering::SeqCst);
    app.exit(0);
}

fn setup_notch_window(app: &AppHandle) -> isize {
    let Some(win) = app.get_webview_window("notch") else {
        return 0;
    };

    if let (Ok(Some(monitor)), Ok(win_size)) = (win.primary_monitor(), win.outer_size()) {
        let mon_pos = monitor.position();
        let mon_size = monitor.size();
        let x = mon_pos.x + (mon_size.width as i32 - win_size.width as i32) / 2;
        let y = mon_pos.y;
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }

    #[cfg(windows)]
    {
        if let Ok(hwnd) = win.hwnd() {
            let raw = hwnd.0 as isize;
            configure_notch_overlay_hwnd(raw);
            return raw;
        }
    }

    let _ = win.show();
    0
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let exit_shortcut = Shortcut::new(
        Some(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SHIFT),
        Code::F11,
    );
    let running = Arc::new(AtomicBool::new(true));
    let hit_bounds = Arc::new(Mutex::new(NotchHitBounds::default()));
    let hide_on_fullscreen = Arc::new(AtomicBool::new(true));

    let running_for_shortcut = Arc::clone(&running);
    let running_for_poller = Arc::clone(&running);
    let running_for_cursor = Arc::clone(&running);
    let running_for_hud = Arc::clone(&running);
    let bounds_for_cursor = Arc::clone(&hit_bounds);
    let hide_fs_for_cursor = Arc::clone(&hide_on_fullscreen);

    tauri::Builder::default()
        .manage(IslaAppState {
            engine: Mutex::new(NotchEngine::new(SpringPhysics::default())),
            live_os: Mutex::new(LiveOsSnapshot::default()),
            hit_bounds,
            hide_on_fullscreen,
            running,
        })
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if shortcut == &exit_shortcut && event.state() == ShortcutState::Pressed {
                        running_for_shortcut.store(false, Ordering::SeqCst);
                        app.exit(0);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let _ = app.global_shortcut().register(exit_shortcut);

            let raw_hwnd = setup_notch_window(app.handle());

            // 1. 40Hz Win32 cursor hit-test & Win+D shield
            let cursor_handle = app.handle().clone();
            std::thread::Builder::new()
                .name("isla-win32-cursor".into())
                .spawn(move || {
                    let mut passthrough = true;
                    let mut was_mouse_down = false;
                    let mut was_inside = false;
                    let mut was_fullscreen_hidden = false;
                    let mut tick_counter = 0u32;

                    while running_for_cursor.load(Ordering::SeqCst) {
                        let bounds = bounds_for_cursor
                            .lock()
                            .map(|g| *g)
                            .unwrap_or_default();
                        let hide_fs = hide_fs_for_cursor.load(Ordering::SeqCst);

                        let res = tick_overlay_cursor(
                            raw_hwnd,
                            bounds,
                            passthrough,
                            &mut was_mouse_down,
                            &mut tick_counter,
                            hide_fs,
                            &mut was_fullscreen_hidden,
                        );
                        passthrough = res.passthrough;

                        if res.cursor_inside != was_inside {
                            was_inside = res.cursor_inside;
                            let _ = cursor_handle.emit("isla://cursor-inside", res.cursor_inside);
                        }
                        if res.clicked_outside {
                            let _ = cursor_handle.emit("isla://outside-click", ());
                        }

                        std::thread::sleep(Duration::from_millis(25));
                    }
                })
                .ok();

            // 2. 28Hz System HUD (Volume, Mute, Brightness, Clipboard, CapsLock, Language, Arrow Keys)
            let hud_handle = app.handle().clone();
            std::thread::Builder::new()
                .name("isla-hud-watcher".into())
                .spawn(move || {
                    let mut prev_ab = poll_audio_and_brightness();
                    let mut prev_clip = read_clipboard_sequence();
                    let mut kb_poller = KeyboardHudPoller::default();
                    let mut session_poller = SessionHudPoller::default();
                    let mut tick = 0u32;

                    while running_for_hud.load(Ordering::SeqCst) {
                        std::thread::sleep(Duration::from_millis(35));
                        tick = tick.wrapping_add(1);

                        // Fast 28Hz Keyboard HUD polling (CapsLock, Input Language, Arrow Keys)
                        for kb_ev in kb_poller.poll() {
                            let _ = hud_handle.emit("isla://hud-event", &kb_ev);
                        }

                        // ~2Hz Windows Lock / Unlock / Wake-from-Sleep "Welcome to iSla" watcher
                        if tick % 14 == 0 {
                            if let Some(session_ev) = session_poller.poll() {
                                let _ = hud_handle.emit("isla://hud-event", &session_ev);
                            }
                        }

                        // ~14Hz Volume, Mute, Brightness & Clipboard polling
                        if tick % 2 != 0 {
                            continue;
                        }

                        let ab = poll_audio_and_brightness();
                        if ab.muted != prev_ab.muted {
                            let _ = hud_handle.emit(
                                "isla://hud-event",
                                SystemHudEvent::Mute {
                                    muted: ab.muted,
                                    level: ab.volume_percent,
                                },
                            );
                        } else if ab.volume_percent != prev_ab.volume_percent {
                            let _ = hud_handle.emit(
                                "isla://hud-event",
                                SystemHudEvent::Volume {
                                    level: ab.volume_percent,
                                    muted: ab.muted,
                                },
                            );
                        }

                        if ab.brightness_percent != prev_ab.brightness_percent {
                            if let Some(b) = ab.brightness_percent {
                                let _ = hud_handle
                                    .emit("isla://hud-event", SystemHudEvent::Brightness { level: b });
                            }
                        }
                        prev_ab = ab;

                        let clip = read_clipboard_sequence();
                        if clip != 0 && prev_clip != 0 && clip != prev_clip {
                            let info = inspect_clipboard_preview();
                            let _ = hud_handle.emit(
                                "isla://hud-event",
                                SystemHudEvent::ClipboardCopied {
                                    preview: info.preview,
                                    is_italic_kind: info.is_italic_kind,
                                },
                            );
                        }
                        prev_clip = clip;
                    }
                })
                .ok();

            // 3. SMTC Media + Bluetooth + Privacy Dots poller
            let os_handle = app.handle().clone();
            std::thread::Builder::new()
                .name("isla-os-poller".into())
                .spawn(move || {
                    let mut last_snapshot: Option<LiveOsSnapshot> = None;
                    while running_for_poller.load(Ordering::SeqCst) {
                        let current = poll_live_os_state();
                        if last_snapshot.as_ref() != Some(&current) {
                            if let Ok(mut guard) = os_handle.state::<IslaAppState>().live_os.lock() {
                                *guard = current.clone();
                            }
                            let _ = os_handle.emit("isla://live-state", &current);
                            last_snapshot = Some(current);
                        }
                        std::thread::sleep(Duration::from_millis(850));
                    }
                })
                .ok();

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_notch_snapshot,
            set_notch_expanded,
            get_live_state,
            media_command,
            meeting_action,
            open_system_settings,
            get_hide_on_fullscreen,
            set_hide_on_fullscreen,
            toggle_system_capslock,
            switch_system_language,
            set_system_volume,
            set_system_mute,
            set_system_brightness,
            update_notch_bounds,
            open_mini_app,
            resize_mini_window,
            get_google_account,
            save_google_oauth_client,
            start_google_sign_in,
            sign_out_google,
            sync_google_now,
            get_weather_api_keys,
            set_weather_api_keys,
            open_external_url,
            trigger_welcome_hud,
            quit_isla,
        ])
        .run(tauri::generate_context!())
        .expect("error while running iSla desktop application");
}
