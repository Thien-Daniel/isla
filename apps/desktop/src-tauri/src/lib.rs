//! iSla unified desktop shell (Tauri v2 + Rust Core).
//!
//! Architectural highlights:
//! - Non-activating, topmost Dynamic Notch overlay window (`notch`), auto-centered at top of screen.
//! - Rust-driven Win32 `GetCursorPos` hit-test loop (`40Hz`, 0% CPU) eliminating `WS_EX_TRANSPARENT`
//!   lockout and automatically collapsing expanded cards when the user clicks outside.
//! - True-Connected Windows Bluetooth Audio (`DEVPKEY_Device_IsConnected`) & SMTC Media bridge.
//! - Lazy-loaded mini-app windows created on demand and destroyed on close to minimize RAM.
//! - Global shutdown hotkey (`Ctrl + Alt + Shift + F11`) cleanly exits the entire app.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::Duration;

use isla_core::{NotchEngine, NotchSnapshot, SpringPhysics};
use isla_os::{
    configure_notch_overlay_hwnd, poll_live_os_state, send_media_command, tick_overlay_cursor,
    LiveOsSnapshot, MediaControlCommand, NotchHitBounds,
};
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, State, WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// Supported built-in Apple-inspired mini-apps.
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

    fn route_hash(self) -> &'static str {
        match self {
            Self::Calendar => "/#app/calendar",
            Self::Notes => "/#app/notes",
            Self::Reminders => "/#app/reminders",
            Self::Calculator => "/#app/calculator",
            Self::Weather => "/#app/weather",
            Self::Settings => "/#app/settings",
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
            Self::Calculator => (260.0, 380.0),
            Self::Weather => (420.0, 620.0),
            Self::Reminders => (540.0, 560.0),
            Self::Notes => (760.0, 540.0),
            Self::Calendar => (880.0, 620.0),
            Self::Settings => (720.0, 540.0),
        }
    }
}

pub struct IslaAppState {
    pub engine: Mutex<NotchEngine>,
    pub live_os: Mutex<LiveOsSnapshot>,
    pub hit_bounds: Arc<Mutex<NotchHitBounds>>,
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

/// Returns the latest cached Windows SMTC media & Bluetooth earbuds snapshot.
#[tauri::command]
fn get_live_state(state: State<'_, IslaAppState>) -> Result<LiveOsSnapshot, String> {
    let live = state.live_os.lock().map_err(|_| "live state lock poisoned")?;
    Ok(live.clone())
}

/// Sends Play/Pause, Next, Previous, or Seek directly to Windows SMTC.
#[tauri::command]
fn media_command(cmd: MediaControlCommand) -> Result<(), String> {
    send_media_command(cmd).map_err(|e| e.to_string())
}

/// Updates the active logical CSS bounding box of the Notch pill/card for Win32 cursor hit-testing.
#[tauri::command]
fn update_notch_bounds(bounds: NotchHitBounds, state: State<'_, IslaAppState>) -> Result<(), String> {
    if let Ok(mut guard) = state.hit_bounds.lock() {
        *guard = bounds;
    }
    Ok(())
}

/// Opens a mini-app lazily (creates the WebView only when requested, focuses if already open).
#[tauri::command]
fn open_mini_app(app: AppHandle, id: MiniAppId) -> Result<(), String> {
    let label = id.window_label();
    if let Some(existing) = app.get_webview_window(label) {
        existing.set_focus().map_err(|e| e.to_string())?;
        return Ok(());
    }

    let (width, height) = id.default_size();
    WebviewWindowBuilder::new(&app, label, WebviewUrl::App(id.route_hash().into()))
        .title(id.title())
        .inner_size(width, height)
        .decorations(false)
        .transparent(true)
        .center()
        .build()
        .map_err(|e| e.to_string())?;

    Ok(())
}

/// Clean shutdown invoked by `Ctrl + Alt + Shift + F11` or Settings -> Quit.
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

    let running_for_shortcut = Arc::clone(&running);
    let running_for_poller = Arc::clone(&running);
    let running_for_cursor = Arc::clone(&running);
    let bounds_for_cursor = Arc::clone(&hit_bounds);

    tauri::Builder::default()
        .manage(IslaAppState {
            engine: Mutex::new(NotchEngine::new(SpringPhysics::default())),
            live_os: Mutex::new(LiveOsSnapshot::default()),
            hit_bounds,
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
            // 1. Register global emergency/quick-exit hotkey: Ctrl + Alt + Shift + F11
            let _ = app.global_shortcut().register(exit_shortcut);

            // 2. Position Notch top-center & apply Win32 WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE
            let raw_hwnd = setup_notch_window(app.handle());

            // 3. Spawn 40Hz Win32 cursor hit-test & outside-click watcher (0% CPU, zero lockout)
            let cursor_handle = app.handle().clone();
            std::thread::Builder::new()
                .name("isla-win32-cursor".into())
                .spawn(move || {
                    let mut passthrough = true;
                    let mut was_mouse_down = false;
                    let mut was_inside = false;
                    let mut tick_counter = 0u32;

                    while running_for_cursor.load(Ordering::SeqCst) {
                        let bounds = bounds_for_cursor
                            .lock()
                            .map(|g| *g)
                            .unwrap_or_default();

                        let res = tick_overlay_cursor(
                            raw_hwnd,
                            bounds,
                            passthrough,
                            &mut was_mouse_down,
                            &mut tick_counter,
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

            // 4. Spawn lightweight background OS poller (SMTC Media + True-Connected Bluetooth)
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
            update_notch_bounds,
            open_mini_app,
            quit_isla,
        ])
        .run(tauri::generate_context!())
        .expect("error while running iSla desktop application");
}
