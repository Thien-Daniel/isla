//! Native OS integration bridge (Windows-first).
//!
//! Responsibilities:
//! - Global shutdown hotkey (`Ctrl + Alt + Shift + F11`) via Win32 `RegisterHotKey`
//! - System Media Transport Controls (SMTC) listener for Now Playing
//! - System HUD observers (Volume, Brightness, Battery/Bluetooth)
//! - Always-on-top, click-through transparent Notch overlay window helpers

use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Canonical emergency/quick-exit shortcut requested for Isla.
pub const GLOBAL_EXIT_HOTKEY_LABEL: &str = "Ctrl+Alt+Shift+F11";

#[derive(Debug, Error)]
pub enum OsBridgeError {
    #[error("failed to register global hotkey '{shortcut}': {reason}")]
    HotkeyRegistrationFailed { shortcut: String, reason: String },
    #[error("OS feature not supported on this platform: {0}")]
    UnsupportedPlatform(&'static str),
}

/// Snapshot of the currently playing system media session (Spotify, Chrome, etc.).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaSessionSnapshot {
    pub app_id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub is_playing: bool,
    pub position_secs: f64,
    pub duration_secs: f64,
    pub artwork_base64: Option<String>,
}

/// Privacy sensor categories represented by the 5 colored status dots on the iSla Notch.
/// Exact color-to-sensor mapping will follow the annotated design spec 1:1.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PrivacySensorKind {
    Location,
    Camera,
    Microphone,
    ScreenCapture,
    BackgroundActivity,
}

/// Active privacy indicator reported by Windows CapabilityAccessManager / OS hooks.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrivacyIndicator {
    pub sensor: PrivacySensorKind,
    pub active: bool,
    pub app_name: Option<String>,
    pub process_id: Option<u32>,
}

/// System HUD change events routed into the Dynamic Notch.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SystemHudEvent {
    Volume { level: u8, muted: bool },
    Brightness { level: u8 },
    PrivacyDots { indicators: Vec<PrivacyIndicator> },
    Battery { percent: u8, charging: bool },
    /// Any Bluetooth earbuds/headphones rendered with an AirPods-style Notch popup.
    BluetoothAudio {
        device_name: String,
        connected: bool,
        battery_percent: Option<u8>,
        left_percent: Option<u8>,
        right_percent: Option<u8>,
        case_percent: Option<u8>,
    },
}

/// Global shortcut descriptor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct GlobalExitShortcut {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub key: &'static str,
}

impl Default for GlobalExitShortcut {
    fn default() -> Self {
        Self {
            ctrl: true,
            alt: true,
            shift: true,
            key: "F11",
        }
    }
}
