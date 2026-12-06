//! Isla unified desktop shell (Tauri v2 + Rust Core).
//!
//! Architectural highlights:
//! - Always-on lightweight Notch overlay window (`notch`).
//! - Lazy-loaded mini-app windows (`mini-calendar`, `mini-notes`, `mini-reminders`,
//!   `mini-calculator`, `mini-weather`, `mini-settings`) created on demand and destroyed
//!   on close to keep idle memory footprint minimal.
//! - Global shutdown hotkey (`Ctrl + Alt + Shift + F11`) cleanly exits the entire app.

use std::sync::Mutex;

use isla_core::{NotchEngine, NotchSnapshot, SpringPhysics};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};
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

    /// Default initial window sizes (will be calibrated to exact design specs).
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
}

#[tauri::command]
fn get_notch_snapshot(state: State<'_, IslaAppState>) -> Result<NotchSnapshot, String> {
    let engine = state.engine.lock().map_err(|_| "notch engine lock poisoned")?;
    Ok(engine.snapshot())
}

#[tauri::command]
fn set_notch_expanded(expanded: bool, state: State<'_, IslaAppState>) -> Result<NotchSnapshot, String> {
    let mut engine = state.engine.lock().map_err(|_| "notch engine lock poisoned")?;
    engine.set_expanded(expanded);
    Ok(engine.snapshot())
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
fn quit_isla(app: AppHandle) {
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let exit_shortcut = Shortcut::new(
        Some(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SHIFT),
        Code::F11,
    );

    tauri::Builder::default()
        .manage(IslaAppState {
            engine: Mutex::new(NotchEngine::new(SpringPhysics::default())),
        })
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if shortcut == &exit_shortcut && event.state() == ShortcutState::Pressed {
                        app.exit(0);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            // Register global emergency/quick-exit hotkey: Ctrl + Alt + Shift + F11
            let _ = app.global_shortcut().register(exit_shortcut);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_notch_snapshot,
            set_notch_expanded,
            open_mini_app,
            quit_isla,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Isla desktop application");
}
