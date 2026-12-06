//! Native OS integration bridge (Windows-first).
//!
//! Responsibilities:
//! - Global shutdown hotkey (`Ctrl + Alt + Shift + F11`)
//! - System Media Transport Controls (SMTC) listener & controls for Now Playing
//! - Windows Bluetooth Audio & Battery detector (AirPods-style Notch HUD)
//! - Privacy Indicator dots & System HUD models

use serde::{Deserialize, Serialize};
use thiserror::Error;

#[cfg(windows)]
mod windows_bluetooth;
#[cfg(windows)]
mod windows_media;

/// Canonical emergency/quick-exit shortcut requested for iSla.
pub const GLOBAL_EXIT_HOTKEY_LABEL: &str = "Ctrl+Alt+Shift+F11";

#[derive(Debug, Error)]
pub enum OsBridgeError {
    #[error("failed to register global hotkey '{shortcut}': {reason}")]
    HotkeyRegistrationFailed { shortcut: String, reason: String },
    #[error("media control command failed: {0}")]
    MediaCommandFailed(String),
    #[error("OS feature not supported on this platform: {0}")]
    UnsupportedPlatform(&'static str),
}

/// Snapshot of the currently playing system media session (Spotify, Chrome, YouTube, VLC, etc.).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MediaSessionSnapshot {
    pub app_id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub is_playing: bool,
    pub position_secs: f64,
    pub duration_secs: f64,
    pub artwork_data_url: Option<String>,
}

/// Media playback commands dispatched back to Windows SMTC.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum MediaControlCommand {
    TogglePlayPause,
    Next,
    Previous,
    Seek { position_secs: f64 },
}

/// Snapshot of an active Bluetooth audio device (earbuds / headphones) and its battery.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BluetoothAudioSnapshot {
    pub device_name: String,
    pub connected: bool,
    pub battery_percent: Option<u8>,
}

/// Combined live OS state emitted to the iSla Dynamic Notch UI.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct LiveOsSnapshot {
    pub media: Option<MediaSessionSnapshot>,
    pub bluetooth: Option<BluetoothAudioSnapshot>,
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

/// Polls both current Windows SMTC media session and connected Bluetooth audio battery.
pub fn poll_live_os_state() -> LiveOsSnapshot {
    LiveOsSnapshot {
        media: poll_current_media(),
        bluetooth: poll_connected_bluetooth_audio(),
    }
}

/// Reads the active system media session (title, artist, timeline, artwork).
pub fn poll_current_media() -> Option<MediaSessionSnapshot> {
    #[cfg(windows)]
    {
        windows_media::poll_current_media()
    }
    #[cfg(not(windows))]
    {
        None
    }
}

/// Sends Play/Pause, Next, Previous, or Seek directly to the active media session.
pub fn send_media_command(cmd: MediaControlCommand) -> Result<(), OsBridgeError> {
    #[cfg(windows)]
    {
        windows_media::send_media_command(cmd)
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
        Err(OsBridgeError::UnsupportedPlatform("SMTC media control"))
    }
}

/// Detects connected Bluetooth earbuds/headphones and reads their battery level from Windows PnP.
pub fn poll_connected_bluetooth_audio() -> Option<BluetoothAudioSnapshot> {
    #[cfg(windows)]
    {
        windows_bluetooth::poll_connected_bluetooth_audio()
    }
    #[cfg(not(windows))]
    {
        None
    }
}
