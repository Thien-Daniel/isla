//! iSla unified desktop shell (Tauri v2 + Rust Core).

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::Duration;

use isla_auth::{
    get_google_auth_status, run_google_pkce_sign_in, save_stored_client_config,
    sign_out_google_account, AccountProfile, GoogleAuthStatus,
};
use isla_core::{NotchEngine, NotchSnapshot, SpringPhysics};
use isla_os::{
    configure_notch_overlay_hwnd, inspect_clipboard_preview, open_windows_settings,
    perform_meeting_action, poll_audio_and_brightness, poll_live_os_state,
    read_clipboard_sequence, send_media_command, set_lcd_brightness, set_master_mute,
    set_master_volume, set_window_bounds_atomic, switch_input_language, tick_overlay_cursor,
    toggle_capslock, KeyboardHudPoller, LiveOsSnapshot, MediaControlCommand, MeetingAction,
    NotchHitBounds, SystemHudEvent,
};
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, State, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder,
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
            Self::Calendar => "Calendar",
            Self::Notes => "Notes",
            Self::Reminders => "Reminders",
            Self::Calculator => "Calculator",
            Self::Weather => "Weather",
            Self::Settings => "Settings",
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

/// IMPORTANT: `async fn` prevents WebView2 creation deadlock on Windows main STA thread!
/// Uses `index.html` + window label routing (`mini-*`) to avoid URL `#` percent-encoding 404s.
#[tauri::command]
async fn open_mini_app(app: AppHandle, id: MiniAppId) -> Result<(), String> {
    let label = id.window_label();
    if let Some(existing) = app.get_webview_window(label) {
        let _ = existing.unminimize();
        let _ = existing.show();
        existing.set_focus().map_err(|e| e.to_string())?;
        return Ok(());
    }

    let (width, height) = id.default_size();
    let resizable = !matches!(id, MiniAppId::Calculator);
    WebviewWindowBuilder::new(&app, label, WebviewUrl::App("index.html".into()))
        .title(id.title())
        .inner_size(width, height)
        .resizable(resizable)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .center()
        .focused(true)
        .build()
        .map_err(|e| e.to_string())?;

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
fn sign_out_google() -> Result<GoogleAuthStatus, String> {
    sign_out_google_account().map_err(|e| e.to_string())?;
    Ok(get_google_auth_status())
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
                    let mut tick = 0u32;

                    while running_for_hud.load(Ordering::SeqCst) {
                        std::thread::sleep(Duration::from_millis(35));
                        tick = tick.wrapping_add(1);

                        // Fast 28Hz Keyboard HUD polling (CapsLock, Input Language, Arrow Keys)
                        for kb_ev in kb_poller.poll() {
                            let _ = hud_handle.emit("isla://hud-event", &kb_ev);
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
            quit_isla,
        ])
        .run(tauri::generate_context!())
        .expect("error while running iSla desktop application");
}
