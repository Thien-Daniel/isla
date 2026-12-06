//! iSla unified desktop shell (Tauri v2 + Rust Core).
//!
//! Architectural highlights:
//! - Always-on lightweight Dynamic Notch overlay window (`notch`), auto-centered at top of screen.
//! - Native Windows SMTC media listener + control & Bluetooth audio battery monitor.
//! - Lazy-loaded mini-app windows created on demand and destroyed on close to minimize RAM.
//! - Global shutdown hotkey (`Ctrl + Alt + Shift + F11`) cleanly exits the entire app.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::Duration;

use isla_core::{NotchEngine, NotchSnapshot, SpringPhysics};
use isla_os::{poll_live_os_state, send_media_command, LiveOsSnapshot, MediaControlCommand};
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

/// Toggles cursor pass-through on the transparent Notch overlay window.
#[tauri::command]
fn set_click_through(app: AppHandle, ignore: bool) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("notch") {
        win.set_ignore_cursor_events(ignore)
            .map_err(|e| e.to_string())?;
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

fn position_notch_top_center(app: &AppHandle) {
    let Some(win) = app.get_webview_window("notch") else {
        return;
    };
    let Ok(Some(monitor)) = win.primary_monitor() else {
        return;
    };
    let Ok(win_size) = win.outer_size() else {
        return;
    };

    let mon_pos = monitor.position();
    let mon_size = monitor.size();
    let x = mon_pos.x + (mon_size.width as i32 - win_size.width as i32) / 2;
    let y = mon_pos.y;
    let _ = win.set_position(PhysicalPosition::new(x, y));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let exit_shortcut = Shortcut::new(
        Some(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SHIFT),
        Code::F11,
    );
    let running = Arc::new(AtomicBool::new(true));
    let running_for_shortcut = Arc::clone(&running);
    let running_for_poller = Arc::clone(&running);

    tauri::Builder::default()
        .manage(IslaAppState {
            engine: Mutex::new(NotchEngine::new(SpringPhysics::default())),
            live_os: Mutex::new(LiveOsSnapshot::default()),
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
            // Register global emergency/quick-exit hotkey: Ctrl + Alt + Shift + F11
            let _ = app.global_shortcut().register(exit_shortcut);

            // Place transparent Notch overlay cleanly at top-center of primary display
            position_notch_top_center(app.handle());

            // Lightweight background OS poller (SMTC Media + Bluetooth Earbuds battery)
            let handle = app.handle().clone();
            std::thread::Builder::new()
                .name("isla-os-poller".into())
                .spawn(move || {
                    let mut last_snapshot = LiveOsSnapshot::default();
                    while running_for_poller.load(Ordering::SeqCst) {
                        let current = poll_live_os_state();
                        if current != last_snapshot {
                            if let Ok(mut guard) = handle.state::<IslaAppState>().live_os.lock() {
                                *guard = current.clone();
                            }
                            let _ = handle.emit("isla://live-state", &current);
                            last_snapshot = current;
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
            set_click_through,
            open_mini_app,
            quit_isla,
        ])
        .run(tauri::generate_context!())
        .expect("error while running iSla desktop application");
}
