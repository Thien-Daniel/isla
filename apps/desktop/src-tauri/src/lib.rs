//! iSla unified desktop shell (Tauri v2 + Rust Core).

mod ipc_server;

use std::collections::{HashMap, HashSet};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex, OnceLock,
};
use std::time::{Duration, Instant};

use isla_auth::{
    get_google_auth_status, load_weather_api_keys, run_google_pkce_sign_in,
    save_stored_client_config, save_weather_api_keys, sign_out_google_account,
    sync_google_workspace_data, AccountProfile, GoogleAuthStatus, GoogleSyncSnapshot,
    WeatherApiKeys,
};
use isla_core::{NotchEngine, NotchSnapshot, PopupPrefs, SpringPhysics};
use isla_os::{
    apply_mini_app_icon_hwnd, bring_mini_app_to_front, configure_mini_app_hwnd,
    configure_notch_overlay_hwnd, inspect_clipboard_preview, is_discord_starting_up,
    is_volume_key_pressed, open_https_url, open_windows_settings, perform_meeting_action,
    play_timer_chime, poll_audio_and_brightness, poll_live_os_state, read_clipboard_sequence,
    send_media_command, set_lcd_brightness, set_master_mute, set_master_volume,
    set_window_bounds_atomic, set_window_cloaked, show_window_no_activate, stop_timer_chime,
    switch_input_language, tick_overlay_cursor, toggle_capslock, KeyboardHudPoller,
    LiveOsSnapshot, MediaControlCommand, MeetingAction, NotchHitBounds, OverlayHideState,
    SystemHudEvent,
};
use serde::{Deserialize, Serialize};
use tauri::{
    image::Image as TauriImage, AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, State,
    WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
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
    fn from_label(label: &str) -> Option<Self> {
        match label {
            "mini-calendar" => Some(Self::Calendar),
            "mini-notes" => Some(Self::Notes),
            "mini-reminders" => Some(Self::Reminders),
            "mini-calculator" => Some(Self::Calculator),
            "mini-weather" => Some(Self::Weather),
            "mini-settings" => Some(Self::Settings),
            _ => None,
        }
    }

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

#[derive(Debug, Clone, Serialize)]
pub struct WacosModeStatus {
    pub enabled: bool,
    pub wacos_installed: bool,
    pub wacos_lang: Option<String>,
}

fn read_wacos_language() -> Option<String> {
    let appdata = std::env::var_os("APPDATA")?;
    let path = std::path::PathBuf::from(appdata).join("Shell").join("ajustes.txt");
    let content = std::fs::read_to_string(path).ok()?;
    for line in content.lines() {
        let trimmed = line.trim();
        if let Some(val) = trimmed.strip_prefix("idioma=") {
            let v = val.trim().to_ascii_lowercase();
            if v.is_empty() || v == "auto" {
                return None;
            }
            return if v.starts_with("vi") {
                Some("vi".to_string())
            } else {
                Some("en".to_string())
            };
        }
    }
    None
}

fn wacos_bin_dir() -> Option<std::path::PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA")?;
    let dir = std::path::PathBuf::from(local).join("Programs").join("WacOS").join("bin");
    if dir.join("WacOSShell.exe").is_file() {
        Some(dir)
    } else {
        None
    }
}

fn wacos_app_exe(id: MiniAppId) -> Option<&'static str> {
    match id {
        MiniAppId::Calculator => Some("WacOSCalculator.exe"),
        MiniAppId::Weather => Some("WacOSWeather.exe"),
        MiniAppId::Notes => Some("WacOSNotes.exe"),
        MiniAppId::Reminders => Some("WacOSReminders.exe"),
        MiniAppId::Calendar => Some("WacOSCalendar.exe"),
        // Keep iSla Settings accessible so users can still configure the notch or toggle WacOS mode.
        MiniAppId::Settings => None,
    }
}

fn popup_prefs_store_path() -> Option<std::path::PathBuf> {
    #[cfg(windows)]
    {
        return std::env::var_os("LOCALAPPDATA")
            .map(|d| std::path::PathBuf::from(d).join("iSla").join("popup-prefs.json"));
    }
    #[cfg(not(windows))]
    {
        std::env::var_os("XDG_DATA_HOME")
            .map(std::path::PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME")
                    .map(|h| std::path::PathBuf::from(h).join(".local").join("share"))
            })
            .map(|d| d.join("iSla").join("popup-prefs.json"))
    }
}

fn load_popup_prefs() -> PopupPrefs {
    let Some(path) = popup_prefs_store_path() else {
        return PopupPrefs::default();
    };
    match std::fs::read_to_string(&path) {
        Ok(raw) => match serde_json::from_str::<PopupPrefs>(&raw) {
            Ok(prefs) => prefs,
            Err(e) => {
                tracing::warn!("failed to parse popup prefs {}: {e}", path.display());
                PopupPrefs::default()
            }
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => PopupPrefs::default(),
        Err(e) => {
            tracing::warn!("failed to read popup prefs {}: {e}", path.display());
            PopupPrefs::default()
        }
    }
}

fn save_popup_prefs(prefs: PopupPrefs) {
    let Some(path) = popup_prefs_store_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        if let Err(e) = std::fs::create_dir_all(parent) {
            tracing::warn!("failed to create popup prefs dir {}: {e}", parent.display());
            return;
        }
    }
    match serde_json::to_string_pretty(&prefs) {
        Ok(json) => {
            if let Err(e) = std::fs::write(&path, json) {
                tracing::warn!("failed to write popup prefs {}: {e}", path.display());
            }
        }
        Err(e) => tracing::warn!("failed to serialize popup prefs: {e}"),
    }
}

pub struct IslaAppState {
    pub engine: Mutex<NotchEngine>,
    pub live_os: Mutex<Option<LiveOsSnapshot>>,
    pub hit_bounds: Arc<Mutex<NotchHitBounds>>,
    pub hide_on_fullscreen: Arc<AtomicBool>,
    pub wacos_mode: Arc<AtomicBool>,
    pub popup_prefs: Arc<Mutex<PopupPrefs>>,
    pub pending_mini_reveals: Arc<Mutex<HashSet<String>>>,
    pub running: Arc<AtomicBool>,
}

#[tauri::command]
fn get_popup_prefs(state: State<'_, IslaAppState>) -> PopupPrefs {
    state.popup_prefs.lock().map(|g| *g).unwrap_or_default()
}

#[tauri::command]
fn set_popup_prefs(
    app: AppHandle,
    state: State<'_, IslaAppState>,
    prefs: PopupPrefs,
) -> PopupPrefs {
    if let Ok(mut guard) = state.popup_prefs.lock() {
        *guard = prefs;
    }
    save_popup_prefs(prefs);
    let _ = app.emit("isla://popup-prefs", prefs);
    prefs
}

#[tauri::command]
async fn get_wacos_mode(state: State<'_, IslaAppState>) -> Result<WacosModeStatus, String> {
    let enabled = state.wacos_mode.load(Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || WacosModeStatus {
        enabled,
        wacos_installed: wacos_bin_dir().is_some(),
        wacos_lang: read_wacos_language(),
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_wacos_mode(
    enabled: bool,
    state: State<'_, IslaAppState>,
) -> Result<WacosModeStatus, String> {
    state.wacos_mode.store(enabled, Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || WacosModeStatus {
        enabled,
        wacos_installed: wacos_bin_dir().is_some(),
        wacos_lang: read_wacos_language(),
    })
    .await
    .map_err(|e| e.to_string())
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
fn get_live_state(state: State<'_, IslaAppState>) -> Result<Option<LiveOsSnapshot>, String> {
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
            *guard = Some(updated.clone());
        }
        let _ = app.emit_to("notch", "isla://live-state", &updated);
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
            *guard = Some(updated.clone());
        }
        let _ = app.emit_to("notch", "isla://live-state", &updated);

        let app_delayed = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(330));
            let settled = poll_live_os_state();
            if let Ok(mut guard) = app_delayed.state::<IslaAppState>().live_os.lock() {
                *guard = Some(settled.clone());
            }
            let _ = app_delayed.emit_to("notch", "isla://live-state", &settled);
        });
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
fn play_timer_chime_sound() -> Result<(), String> {
    play_timer_chime().map_err(|e| e.to_string())
}

#[tauri::command]
fn stop_timer_chime_sound() {
    stop_timer_chime();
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

/// Renders a crisp anti-aliased RGBA macOS-style squircle icon at any target `size` (e.g. 64 or 32)
/// so each Mini-App has its own distinct high-DPI Taskbar / Dock icon instead of sharing `iSla`'s logo.
fn render_mini_app_icon_rgba(id: MiniAppId, size: usize) -> Vec<u8> {
    let mut rgba = vec![0u8; size * size * 4];
    let s = size as f32;
    let half = (s - 1.0) * 0.5;
    let rad = half - 0.5;

    let mut put = |x: usize, y: usize, r: u8, g: u8, b: u8, a: u8| {
        if x >= size || y >= size || a == 0 {
            return;
        }
        let idx = (y * size + x) * 4;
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
            rgba[idx + 3] = ((a as f32 + rgba[idx + 3] as f32 * inv).min(255.0)) as u8;
        }
    };

    for y in 0..size {
        for x in 0..size {
            let fx = x as f32;
            let fy = y as f32;
            let nx = (fx - half).abs() / rad;
            let ny = (fy - half).abs() / rad;
            let sq = nx.powf(4.4) + ny.powf(4.4);
            if sq > 1.06 {
                continue;
            }
            let edge_alpha = if sq <= 0.94 {
                255u8
            } else {
                (((1.06 - sq) / 0.12).clamp(0.0, 1.0) * 255.0) as u8
            };
            // Normalized 0..1 coordinates inside the icon
            let u = fx / (s - 1.0);
            let v = fy / (s - 1.0);

            match id {
                MiniAppId::Calculator => {
                    // Metallic silver squircle + dark bezel + LCD display + orange right operator column
                    let bg = (232.0 - 38.0 * v) as u8;
                    put(x, y, bg, bg, bg.saturating_add(4), edge_alpha);
                    if (0.22..=0.78).contains(&u) && (0.12..=0.88).contains(&v) {
                        put(x, y, 32, 33, 37, edge_alpha);
                    }
                    if (0.27..=0.73).contains(&u) && (0.18..=0.35).contains(&v) {
                        put(x, y, 114, 118, 126, edge_alpha);
                    }
                    for &(cu, cv, orange) in &[
                        (0.35f32, 0.47f32, false),
                        (0.50, 0.47, false),
                        (0.65, 0.47, true),
                        (0.35, 0.62, false),
                        (0.50, 0.62, false),
                        (0.65, 0.62, true),
                        (0.35, 0.77, false),
                        (0.50, 0.77, false),
                        (0.65, 0.77, true),
                    ] {
                        if (u - cu).hypot(v - cv) <= 0.056 {
                            if orange {
                                put(x, y, 255, 149, 0, edge_alpha);
                            } else {
                                put(x, y, 232, 232, 238, edge_alpha);
                            }
                        }
                    }
                }
                MiniAppId::Weather => {
                    // macOS azure sky gradient + warm golden sun + soft white cloud
                    let r = (56.0 - 42.0 * v).max(0.0) as u8;
                    let g = (176.0 - 82.0 * v).max(0.0) as u8;
                    let b = (255.0 - 42.0 * v).max(0.0) as u8;
                    put(x, y, r, g, b, edge_alpha);
                    let sun_d = (u - 0.65).hypot(v - 0.40);
                    if sun_d <= 0.195 {
                        let sg = (224.0 - 50.0 * (sun_d / 0.195)) as u8;
                        put(x, y, 255, sg, 34, edge_alpha);
                    }
                    let in_cloud = (u - 0.43).hypot(v - 0.56) <= 0.195
                        || (u - 0.63).hypot(v - 0.62) <= 0.155
                        || (u - 0.27).hypot(v - 0.64) <= 0.130
                        || ((0.27..=0.64).contains(&u) && (0.58..=0.77).contains(&v));
                    if in_cloud {
                        let cg = (252.0 - 26.0 * ((v - 0.38).max(0.0) / 0.42).min(1.0)) as u8;
                        put(x, y, cg, cg.saturating_add(3), 255, 245);
                    }
                }
                MiniAppId::Notes => {
                    // macOS Notes: golden yellow header + warm ivory paper + subtle ruled lines
                    if v < 0.28 {
                        let yg = (218.0 - 22.0 * (v / 0.28)) as u8;
                        put(x, y, 255, yg, 14, edge_alpha);
                    } else {
                        let paper = (252.0 - 10.0 * v) as u8;
                        put(x, y, paper, paper, paper.saturating_sub(4), edge_alpha);
                        if (v - 0.30).abs() < 0.015
                            || (v - 0.48).abs() < 0.012
                            || (v - 0.66).abs() < 0.012
                            || (v - 0.84).abs() < 0.012
                        {
                            put(x, y, 206, 206, 214, edge_alpha);
                        }
                    }
                }
                MiniAppId::Reminders => {
                    // Crisp white card + Blue/Red/Orange circular checkboxes + list lines
                    let bg = (252.0 - 12.0 * v) as u8;
                    put(x, y, bg, bg, bg.saturating_add(2), edge_alpha);
                    for &(cv, col) in &[
                        (0.26f32, (0u8, 122u8, 255u8)),
                        (0.50, (255, 59, 48)),
                        (0.74, (255, 149, 0)),
                    ] {
                        let d = (u - 0.25).hypot(v - cv);
                        if d <= 0.095 {
                            put(x, y, col.0, col.1, col.2, edge_alpha);
                        }
                        if d <= 0.042 {
                            put(x, y, 244, 248, 255, edge_alpha);
                        }
                        if (0.41..=0.83).contains(&u) && (v - cv).abs() <= 0.028 {
                            put(x, y, 168, 170, 178, edge_alpha);
                        }
                    }
                }
                MiniAppId::Calendar => {
                    // White card + bold macOS crimson header + clean dark date block
                    let bg = (252.0 - 12.0 * v) as u8;
                    put(x, y, bg, bg, bg.saturating_add(2), edge_alpha);
                    if v < 0.31 {
                        let rr = (255.0 - 18.0 * (v / 0.31)) as u8;
                        put(x, y, rr, 56, 48, edge_alpha);
                    } else {
                        // Crisp bold "31" style calendar glyph in center
                        let left_digit = ((0.27..=0.47).contains(&u)
                            && ((0.44..=0.51).contains(&v)
                                || (0.60..=0.67).contains(&v)
                                || (0.76..=0.83).contains(&v)))
                            || ((0.41..=0.48).contains(&u) && (0.44..=0.83).contains(&v));
                        let right_digit = ((0.58..=0.66).contains(&u) && (0.44..=0.83).contains(&v))
                            || ((0.53..=0.66).contains(&u) && (0.44..=0.51).contains(&v));
                        if left_digit || right_digit {
                            put(x, y, 30, 31, 36, edge_alpha);
                        }
                    }
                }
                MiniAppId::Settings => {
                    // Metallic macOS Settings squircle + precision 12-tooth gear
                    let bg = (164.0 - 58.0 * v) as u8;
                    put(x, y, bg, bg.saturating_add(2), bg.saturating_add(7), edge_alpha);
                    let dx = u - 0.5;
                    let dy = v - 0.5;
                    let d = dx.hypot(dy);
                    let angle = dy.atan2(dx);
                    let tooth = (angle * 12.0).cos() > 0.25;
                    let outer_r = if tooth { 0.365 } else { 0.305 };
                    if (d >= 0.17 && d <= outer_r) || d <= 0.085 {
                        let gear = (242.0 - 34.0 * v) as u8;
                        put(x, y, gear, gear, gear.saturating_add(4), edge_alpha);
                    } else if d > 0.085 && d < 0.17 {
                        put(x, y, 66, 68, 74, edge_alpha);
                    }
                }
            }
        }
    }

    rgba
}

/// Encodes a multi-resolution (64x64 + 32x32) 32-bit BGRA Windows `.ico` binary
/// with accurate 1-bpp transparency AND masks.
fn encode_multi_res_ico(images: &[(usize, Vec<u8>)]) -> Vec<u8> {
    let count = images.len() as u16;
    let mut dibs: Vec<(usize, Vec<u8>)> = Vec::with_capacity(images.len());

    for (size, rgba) in images {
        let w = *size;
        let h = *size;
        let mask_stride = ((w + 31) / 32) * 4;
        let xor_size = w * h * 4;
        let and_size = mask_stride * h;
        let mut dib = Vec::with_capacity(40 + xor_size + and_size);

        // BITMAPINFOHEADER (40 bytes)
        dib.extend_from_slice(&40u32.to_le_bytes()); // biSize
        dib.extend_from_slice(&(w as i32).to_le_bytes()); // biWidth
        dib.extend_from_slice(&((h * 2) as i32).to_le_bytes()); // biHeight (XOR + AND)
        dib.extend_from_slice(&1u16.to_le_bytes()); // biPlanes
        dib.extend_from_slice(&32u16.to_le_bytes()); // biBitCount
        dib.extend_from_slice(&0u32.to_le_bytes()); // biCompression = BI_RGB
        dib.extend_from_slice(&((xor_size + and_size) as u32).to_le_bytes()); // biSizeImage
        dib.extend_from_slice(&0i32.to_le_bytes());
        dib.extend_from_slice(&0i32.to_le_bytes());
        dib.extend_from_slice(&0u32.to_le_bytes());
        dib.extend_from_slice(&0u32.to_le_bytes());

        // XOR bitmap (bottom-up BGRA)
        for y in (0..h).rev() {
            for x in 0..w {
                let idx = (y * w + x) * 4;
                dib.push(rgba[idx + 2]); // B
                dib.push(rgba[idx + 1]); // G
                dib.push(rgba[idx]); // R
                dib.push(rgba[idx + 3]); // A
            }
        }

        // AND mask (bottom-up, 1 bit per pixel: 1 = transparent, 0 = opaque)
        for y in (0..h).rev() {
            let mut row = vec![0u8; mask_stride];
            for x in 0..w {
                let a = rgba[(y * w + x) * 4 + 3];
                if a == 0 {
                    row[x / 8] |= 1u8 << (7 - (x % 8));
                }
            }
            dib.extend_from_slice(&row);
        }

        dibs.push((w, dib));
    }

    let mut ico = Vec::new();
    // ICONDIR (6 bytes)
    ico.extend_from_slice(&0u16.to_le_bytes()); // reserved
    ico.extend_from_slice(&1u16.to_le_bytes()); // type = ICO
    ico.extend_from_slice(&count.to_le_bytes()); // count

    // ICONDIRENTRY table (16 bytes each)
    let mut offset: u32 = 6 + (16 * count as u32);
    for (w, dib) in &dibs {
        let dim = if *w >= 256 { 0u8 } else { *w as u8 };
        ico.push(dim); // bWidth
        ico.push(dim); // bHeight
        ico.push(0); // bColorCount
        ico.push(0); // bReserved
        ico.extend_from_slice(&1u16.to_le_bytes()); // wPlanes
        ico.extend_from_slice(&32u16.to_le_bytes()); // wBitCount
        ico.extend_from_slice(&(dib.len() as u32).to_le_bytes()); // dwBytesInRes
        ico.extend_from_slice(&offset.to_le_bytes()); // dwImageOffset
        offset += dib.len() as u32;
    }

    for (_, dib) in dibs {
        ico.extend_from_slice(&dib);
    }
    ico
}

static MINI_APP_ICON_CACHE: OnceLock<Mutex<HashMap<MiniAppId, (Option<String>, Vec<u8>)>>> =
    OnceLock::new();

fn cached_mini_app_icon_path(id: MiniAppId) -> Option<String> {
    let cache = MINI_APP_ICON_CACHE.get()?;
    let guard = cache.lock().ok()?;
    guard.get(&id).and_then(|(p, _)| p.clone())
}

/// Computes and caches each Mini-App's 64x64 RGBA icon buffer and multi-resolution `.ico` on disk
/// at `%LOCALAPPDATA%\iSla\icons\<label>.ico` (re-writing only if missing on disk).
fn prepare_mini_app_icon(id: MiniAppId) -> (Option<String>, TauriImage<'static>) {
    let cache = MINI_APP_ICON_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock() {
        if let Some((path, rgba64)) = guard.get(&id) {
            let file_ok = match path {
                Some(p) => std::path::Path::new(p).is_file(),
                None => true,
            };
            if file_ok {
                return (path.clone(), TauriImage::new_owned(rgba64.clone(), 64, 64));
            }
        }
    }

    let rgba64 = render_mini_app_icon_rgba(id, 64);
    let rgba32 = render_mini_app_icon_rgba(id, 32);

    let icon_path = std::env::var_os("LOCALAPPDATA")
        .map(std::path::PathBuf::from)
        .or_else(|| Some(std::env::temp_dir()))
        .and_then(|base| {
            let dir = base.join("iSla").join("icons");
            std::fs::create_dir_all(&dir).ok()?;
            let file_path = dir.join(format!("{}.ico", id.window_label()));
            let ico_bytes = encode_multi_res_ico(&[(64, rgba64.clone()), (32, rgba32)]);
            std::fs::write(&file_path, ico_bytes).ok()?;
            Some(file_path.to_string_lossy().into_owned())
        });

    if let Ok(mut guard) = cache.lock() {
        guard.insert(id, (icon_path.clone(), rgba64.clone()));
    }

    (icon_path, TauriImage::new_owned(rgba64, 64, 64))
}

fn finish_reveal_mini_app(app: &AppHandle, label: &str, icon_path: Option<String>) {
    let should_reveal = app
        .state::<IslaAppState>()
        .pending_mini_reveals
        .lock()
        .map(|mut set| set.remove(label))
        .unwrap_or(false);
    if !should_reveal {
        return;
    }

    let Some(win) = app.get_webview_window(label) else {
        return;
    };

    let win_for_main = win.clone();
    let _ = win.run_on_main_thread(move || {
        #[cfg(windows)]
        if let Ok(hwnd) = win_for_main.hwnd() {
            let raw = hwnd.0 as isize;
            if let Some(ref ico) = icon_path {
                apply_mini_app_icon_hwnd(raw, ico);
            }
            let _ = set_window_cloaked(raw, false);
            bring_mini_app_to_front(raw);
            return;
        }
        #[cfg(not(windows))]
        {
            let _ = icon_path;
            let _ = win_for_main.show();
            let _ = win_for_main.set_focus();
        }
    });
}

#[tauri::command]
fn reveal_mini_app(app: AppHandle, window: WebviewWindow) {
    let label = window.label();
    let icon_path = MiniAppId::from_label(label).and_then(cached_mini_app_icon_path);
    finish_reveal_mini_app(&app, label, icon_path);
}

/// IMPORTANT: `async fn` prevents WebView2 creation deadlock on Windows main STA thread!
/// Uses `index.html` + window label routing (`mini-*`) to avoid URL `#` percent-encoding 404s.
/// Gives each Mini-App its own independent Windows Taskbar / Dock entry (AUMID + cached 64x64
/// `.ico` via `WM_SETICON` & `PKEY_AppUserModel_RelaunchIconResource`) and keeps the window
/// DWM-cloaked until WebView2 finishes its first paint so opening never flashes or stutters.
#[tauri::command]
async fn open_mini_app(
    app: AppHandle,
    state: State<'_, IslaAppState>,
    id: MiniAppId,
) -> Result<(), String> {
    if state.wacos_mode.load(Ordering::SeqCst) {
        if let (Some(exe_name), Some(bin_dir)) = (wacos_app_exe(id), wacos_bin_dir()) {
            let exe_path = bin_dir.join(exe_name);
            if exe_path.is_file() {
                if std::process::Command::new(&exe_path)
                    .current_dir(&bin_dir)
                    .spawn()
                    .is_ok()
                {
                    return Ok(());
                }
            }
        }
    }

    let label = id.window_label();

    if let Some(existing) = app.get_webview_window(label) {
        let is_pending = state
            .pending_mini_reveals
            .lock()
            .map(|set| set.contains(label))
            .unwrap_or(false);
        if is_pending {
            return Ok(());
        }
        let win_for_main = existing.clone();
        let _ = existing.run_on_main_thread(move || {
            #[cfg(windows)]
            if let Ok(hwnd) = win_for_main.hwnd() {
                bring_mini_app_to_front(hwnd.0 as isize);
                return;
            }
            #[cfg(not(windows))]
            {
                let _ = win_for_main.unminimize();
                let _ = win_for_main.show();
                let _ = win_for_main.set_focus();
            }
        });
        return Ok(());
    }

    let (icon_path, tauri_icon) = prepare_mini_app_icon(id);
    let relaunch_cmd = std::env::current_exe()
        .ok()
        .map(|p| format!("\"{}\" --mini-app {}", p.to_string_lossy(), label));

    if let Ok(mut set) = state.pending_mini_reveals.lock() {
        set.insert(label.to_string());
    }

    let (width, height) = id.default_size();
    let resizable = !matches!(id, MiniAppId::Calculator);
    let win = match WebviewWindowBuilder::new(&app, label, WebviewUrl::App("index.html".into()))
        .title(id.title())
        .inner_size(width, height)
        .resizable(resizable)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .skip_taskbar(false)
        .visible(false)
        .center()
        .focused(false)
        .build()
    {
        Ok(w) => w,
        Err(e) => {
            if let Ok(mut set) = state.pending_mini_reveals.lock() {
                set.remove(label);
            }
            return Err(e.to_string());
        }
    };

    let win_for_init = win.clone();
    let icon_path_for_init = icon_path.clone();
    let _ = win.run_on_main_thread(move || {
        let _ = win_for_init.set_icon(tauri_icon);
        #[cfg(windows)]
        if let Ok(hwnd) = win_for_init.hwnd() {
            let raw = hwnd.0 as isize;
            // Set AUMID, RelaunchIconResource & synchronous WM_SETICON(ICON_BIG/SMALL) BEFORE first show!
            configure_mini_app_hwnd(
                raw,
                id.aumid(),
                id.title(),
                icon_path_for_init.as_deref(),
                relaunch_cmd.as_deref(),
            );
            // Cloak via DWM so WebView2 renders its initial frame invisibly without flashing
            let cloaked = set_window_cloaked(raw, true);
            if cloaked {
                show_window_no_activate(raw);
            }
        }
        #[cfg(not(windows))]
        let _ = (icon_path_for_init, relaunch_cmd);
    });

    // Failsafe reveal in case the frontend fails to invoke `reveal_mini_app`
    let app_clone = app.clone();
    let label_owned = label.to_string();
    let icon_path_clone = icon_path.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(900)).await;
        finish_reveal_mini_app(&app_clone, &label_owned, icon_path_clone);
    });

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
async fn get_google_account() -> Result<GoogleAuthStatus, String> {
    tauri::async_runtime::spawn_blocking(get_google_auth_status)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_google_oauth_client(
    client_id: String,
    client_secret: Option<String>,
) -> Result<GoogleAuthStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        save_stored_client_config(client_id, client_secret).map_err(|e| e.to_string())?;
        Ok(get_google_auth_status())
    })
    .await
    .map_err(|e| e.to_string())?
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
async fn get_weather_api_keys() -> Result<WeatherApiKeys, String> {
    tauri::async_runtime::spawn_blocking(load_weather_api_keys)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_weather_api_keys(
    owm_api_key: Option<String>,
    weather_api_key: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        save_weather_api_keys(owm_api_key, weather_api_key).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    const ALLOWED_HOSTS: &[&str] = &[
        "console.cloud.google.com",
        "accounts.google.com",
        "github.com",
        "open-meteo.com",
        "wttr.in",
        "openweathermap.org",
        "weatherapi.com",
    ];
    let Some(rest) = url.strip_prefix("https://") else {
        return Err("Chỉ cho phép mở liên kết https:// an toàn.".to_string());
    };
    let host = rest.split('/').next().unwrap_or("").to_ascii_lowercase();
    let allowed = ALLOWED_HOSTS
        .iter()
        .any(|h| host == *h || host.ends_with(&format!(".{h}")));
    if !allowed {
        return Err("Tên miền không nằm trong danh sách tin cậy của iSla.".to_string());
    }
    open_https_url(&url).map_err(|e| e.to_string())
}

#[tauri::command]
fn trigger_welcome_hud(app: AppHandle, reason: Option<String>) {
    let r = reason.unwrap_or_else(|| "startup".to_string());
    let _ = app.emit_to("notch", "isla://hud-event", SystemHudEvent::SessionWelcome { reason: r });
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
    let wacos_mode = Arc::new(AtomicBool::new(wacos_bin_dir().is_some()));
    let initial_popup_prefs = load_popup_prefs();
    let popup_prefs = Arc::new(Mutex::new(initial_popup_prefs));

    let running_for_shortcut = Arc::clone(&running);
    let running_for_poller = Arc::clone(&running);
    let running_for_cursor = Arc::clone(&running);
    let running_for_hud = Arc::clone(&running);
    let running_for_ipc = Arc::clone(&running);
    let bounds_for_cursor = Arc::clone(&hit_bounds);
    let hide_fs_for_cursor = Arc::clone(&hide_on_fullscreen);
    let popup_prefs_for_hud = Arc::clone(&popup_prefs);

    tauri::Builder::default()
        .manage(IslaAppState {
            engine: Mutex::new(NotchEngine::new(SpringPhysics::default())),
            live_os: Mutex::new(None),
            hit_bounds,
            hide_on_fullscreen,
            wacos_mode,
            popup_prefs,
            pending_mini_reveals: Arc::new(Mutex::new(HashSet::new())),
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
                    let mut overlay_hide_state = OverlayHideState::default();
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
                            &mut overlay_hide_state,
                        );
                        passthrough = res.passthrough;

                        if let Some(tr) = res.mode_transition {
                            let _ = cursor_handle.emit_to(
                                "notch",
                                "isla://hud-event",
                                SystemHudEvent::OverlayMode {
                                    mode: tr.mode,
                                    silent: tr.silent,
                                },
                            );
                        }

                        if res.cursor_inside != was_inside {
                            was_inside = res.cursor_inside;
                            let _ = cursor_handle.emit_to(
                                "notch",
                                "isla://cursor-inside",
                                res.cursor_inside,
                            );
                        }
                        if res.clicked_outside {
                            let _ = cursor_handle.emit_to("notch", "isla://outside-click", ());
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
                    let mut prev_clip = if initial_popup_prefs.clipboard {
                        read_clipboard_sequence()
                    } else {
                        0
                    };
                    let mut kb_poller = KeyboardHudPoller::default();
                    let _ = is_volume_key_pressed();
                    let mut endpoint_switch_suppress_until: Option<Instant> = None;
                    let mut recent_vol_key_until: Option<Instant> = None;
                    let mut tick = 0u32;

                    while running_for_hud.load(Ordering::SeqCst) {
                        std::thread::sleep(Duration::from_millis(35));
                        tick = tick.wrapping_add(1);

                        let prefs = popup_prefs_for_hud
                            .lock()
                            .map(|g| *g)
                            .unwrap_or_default();

                        if (prefs.volume || prefs.mute) && is_volume_key_pressed() {
                            recent_vol_key_until =
                                Some(Instant::now() + Duration::from_millis(650));
                        }

                        // Fast 28Hz Keyboard HUD polling (CapsLock, Input Language, Arrow Keys)
                        if prefs.any_keyboard_hud_enabled() {
                            for kb_ev in kb_poller.poll() {
                                let should_emit = match &kb_ev {
                                    SystemHudEvent::CapsLock { .. } => prefs.caps_lock,
                                    SystemHudEvent::Language { .. } => prefs.language,
                                    SystemHudEvent::ArrowKey { win_snap, .. } => {
                                        if *win_snap {
                                            prefs.window_snap
                                        } else {
                                            prefs.arrow_keys
                                        }
                                    }
                                    _ => true,
                                };
                                if should_emit {
                                    let _ = hud_handle.emit_to("notch", "isla://hud-event", &kb_ev);
                                }
                            }
                        } else {
                            // Reset poller so re-enabling does not emit stale transitions
                            kb_poller = KeyboardHudPoller::default();
                        }

                        // ~14Hz Volume, Mute, Brightness & Clipboard polling
                        if tick % 2 != 0 {
                            continue;
                        }

                        let ab = poll_audio_and_brightness();
                        if ab.endpoint_id != prev_ab.endpoint_id {
                            // Suppress automatic Windows volume/mute jump during audio endpoint switches (e.g. Bluetooth connect)
                            endpoint_switch_suppress_until =
                                Some(Instant::now() + Duration::from_millis(2600));
                        } else if ab.muted != prev_ab.muted || ab.volume_percent != prev_ab.volume_percent {
                            let now = Instant::now();
                            let user_key = recent_vol_key_until.is_some_and(|t| now < t);
                            let suppressed = endpoint_switch_suppress_until
                                .is_some_and(|t| now < t)
                                || is_discord_starting_up();
                            if !suppressed || user_key {
                                if ab.muted != prev_ab.muted {
                                    if prefs.mute {
                                        let _ = hud_handle.emit_to(
                                            "notch",
                                            "isla://hud-event",
                                            SystemHudEvent::Mute {
                                                muted: ab.muted,
                                                level: ab.volume_percent,
                                                user_triggered: user_key,
                                            },
                                        );
                                    }
                                } else if prefs.volume {
                                    let _ = hud_handle.emit_to(
                                        "notch",
                                        "isla://hud-event",
                                        SystemHudEvent::Volume {
                                            level: ab.volume_percent,
                                            muted: ab.muted,
                                            user_triggered: user_key,
                                        },
                                    );
                                }
                            }
                        }

                        if prefs.brightness && ab.brightness_percent != prev_ab.brightness_percent {
                            if let Some(b) = ab.brightness_percent {
                                let _ = hud_handle.emit_to(
                                    "notch",
                                    "isla://hud-event",
                                    SystemHudEvent::Brightness { level: b },
                                );
                            }
                        }
                        prev_ab = ab;

                        if prefs.clipboard {
                            let clip = read_clipboard_sequence();
                            if clip != 0 && prev_clip != 0 && clip != prev_clip {
                                let info = inspect_clipboard_preview();
                                let _ = hud_handle.emit_to(
                                    "notch",
                                    "isla://hud-event",
                                    SystemHudEvent::ClipboardCopied {
                                        preview: info.preview,
                                        is_italic_kind: info.is_italic_kind,
                                    },
                                );
                            }
                            prev_clip = clip;
                        } else {
                            // Never touch Win32 OpenClipboard / clipboard sequence when disabled
                            prev_clip = 0;
                        }
                    }
                })
                .ok();

            // 3. SMTC Media + Bluetooth + Privacy Dots poller
            let os_handle = app.handle().clone();
            std::thread::Builder::new()
                .name("isla-os-poller".into())
                .spawn(move || {
                    let mut last_snapshot: Option<LiveOsSnapshot> = None;
                    let mut last_wacos_lang: Option<Option<String>> = None;
                    let mut lang_tick: u32 = 0;
                    while running_for_poller.load(Ordering::SeqCst) {
                        let current = poll_live_os_state();
                        if last_snapshot.as_ref() != Some(&current) {
                            if let Ok(mut guard) = os_handle.state::<IslaAppState>().live_os.lock() {
                                *guard = Some(current.clone());
                            }
                            let _ = os_handle.emit_to("notch", "isla://live-state", &current);
                            last_snapshot = Some(current);
                        }
                        if lang_tick % 3 == 0 {
                            let lang = read_wacos_language();
                            if last_wacos_lang.as_ref() != Some(&lang) {
                                let _ = os_handle.emit("isla://wacos-lang", &lang);
                                last_wacos_lang = Some(lang);
                            }
                        }
                        lang_tick = lang_tick.wrapping_add(1);
                        std::thread::sleep(Duration::from_millis(850));
                    }
                })
                .ok();

            // 4. Loopback Live Activity IPC server (127.0.0.1:47821/ipc)
            ipc_server::spawn(app.handle().clone(), running_for_ipc);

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
            get_wacos_mode,
            set_wacos_mode,
            get_popup_prefs,
            set_popup_prefs,
            toggle_system_capslock,
            switch_system_language,
            set_system_volume,
            set_system_mute,
            set_system_brightness,
            play_timer_chime_sound,
            stop_timer_chime_sound,
            update_notch_bounds,
            open_mini_app,
            reveal_mini_app,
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
