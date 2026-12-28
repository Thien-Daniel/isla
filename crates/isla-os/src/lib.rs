//! Native OS integration bridge (Windows-first).
//!
//! Responsibilities:
//! - Global shutdown hotkey (`Ctrl + Alt + Shift + F11`)
//! - System Media Transport Controls (SMTC) listener & controls for Now Playing
//! - True-Connected Windows Bluetooth Audio & Battery detector
//! - Hardware-level Privacy Indicator detector (Mic CoreAudio + Camera PowerState + Location)
//! - System Master Volume, Mute (`SilentMode`), Display Brightness (`\\.\LCD`), & Clipboard watcher
//! - `Win + Tab` & `Win + D` immune, non-activating Win32 Notch overlay cursor hit-testing

use std::collections::HashMap;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use thiserror::Error;

#[cfg(windows)]
mod windows_bluetooth;
#[cfg(windows)]
mod windows_hud;
#[cfg(windows)]
mod windows_keyboard;
#[cfg(windows)]
mod windows_media;
#[cfg(windows)]
mod windows_meeting;
#[cfg(windows)]
mod windows_network;
#[cfg(windows)]
mod windows_overlay;
#[cfg(windows)]
mod windows_power;
#[cfg(windows)]
mod windows_privacy;
#[cfg(windows)]
mod windows_session;

pub const GLOBAL_EXIT_HOTKEY_LABEL: &str = "Ctrl+Alt+Shift+F11";

#[derive(Debug, Error)]
pub enum OsBridgeError {
    #[error("failed to register global hotkey '{shortcut}': {reason}")]
    HotkeyRegistrationFailed { shortcut: String, reason: String },
    #[error("OS command failed: {0}")]
    MediaCommandFailed(String),
    #[error("OS feature not supported on this platform: {0}")]
    UnsupportedPlatform(&'static str),
}

/// Logical CSS pixel rectangle of the active Notch pill/card inside the overlay window.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct NotchHitBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Default for NotchHitBounds {
    fn default() -> Self {
        Self {
            x: (520.0 - 114.0) / 2.0,
            y: 6.0,
            width: 114.0,
            height: 32.0,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OverlayDisplayMode {
    #[default]
    None,
    FullScreen,
    Gaming,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OverlayModeTransition {
    pub mode: OverlayDisplayMode,
    pub silent: bool,
}

#[derive(Debug, Clone, Default)]
pub struct OverlayHideState {
    pub active_mode: OverlayDisplayMode,
    pub active_hwnd: isize,
    pub entered_at: Option<Instant>,
    pub hide_after: Duration,
    pub hidden: bool,
    /// HWNDs already notified for their current fullscreen/gaming session:
    /// hwnd -> (mode, optional timestamp since observed non-fullscreen in foreground)
    pub notified_hwnds: HashMap<isize, (OverlayDisplayMode, Option<Instant>)>,
    pub last_fg_hwnd: isize,
    pub last_fg_is_desktop_shell: bool,
    pub retop_burst_ticks: u8,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct OverlayTickResult {
    pub cursor_inside: bool,
    pub passthrough: bool,
    pub clicked_outside: bool,
    pub fullscreen_hidden: bool,
    pub mode_transition: Option<OverlayModeTransition>,
}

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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum MediaControlCommand {
    TogglePlayPause,
    Next,
    Previous,
    Seek { position_secs: f64 },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BluetoothAudioSnapshot {
    pub device_name: String,
    pub connected: bool,
    pub battery_percent: Option<u8>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PrivacyDotsSnapshot {
    pub camera: bool,
    pub microphone: bool,
    pub location: bool,
}

/// Live snapshot of Windows Master Volume, Mute, Default Audio Endpoint ID, and Display Brightness.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SystemAudioBrightnessSnapshot {
    pub volume_percent: u8,
    pub muted: bool,
    pub brightness_percent: Option<u8>,
    pub endpoint_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MeetingSnapshot {
    pub title: String,
    pub platform_id: String,
    pub platform_label: String,
    pub is_browser: bool,
    pub mic_muted: bool,
    pub camera_active: bool,
    pub hwnd: isize,
    pub started_at_unix: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum MeetingAction {
    ToggleMic,
    OpenAudioOutput,
    FocusWindow { hwnd: isize },
    ToggleCamera { hwnd: isize, platform_id: String },
    EndCall { hwnd: isize, platform_id: String },
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct NetworkStatusSnapshot {
    pub airplane_mode: bool,
    pub connected: bool,
    pub has_internet: bool,
    pub network_name: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct BatteryStatusSnapshot {
    pub has_battery: bool,
    pub percent: u8,
    pub is_charging: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct LiveOsSnapshot {
    pub media: Option<MediaSessionSnapshot>,
    pub bluetooth: Option<BluetoothAudioSnapshot>,
    pub privacy: PrivacyDotsSnapshot,
    pub meeting: Option<MeetingSnapshot>,
    pub network: NetworkStatusSnapshot,
    pub battery: BatteryStatusSnapshot,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PrivacySensorKind {
    Location,
    Camera,
    Microphone,
    ScreenCapture,
    BackgroundActivity,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrivacyIndicator {
    pub sensor: PrivacySensorKind,
    pub active: bool,
    pub app_name: Option<String>,
    pub process_id: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClipboardPreview {
    pub preview: String,
    pub is_italic_kind: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SystemHudEvent {
    Volume {
        level: u8,
        muted: bool,
        user_triggered: bool,
    },
    Mute {
        muted: bool,
        level: u8,
        user_triggered: bool,
    },
    Brightness { level: u8 },
    ClipboardCopied {
        preview: String,
        is_italic_kind: bool,
    },
    CapsLock { on: bool },
    Language { code: String, name: String },
    ArrowKey {
        direction: String,
        win_snap: bool,
        snap_zone: Option<String>,
    },
    SessionWelcome {
        reason: String,
    },
    OverlayMode {
        mode: OverlayDisplayMode,
        silent: bool,
    },
}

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

pub fn poll_live_os_state() -> LiveOsSnapshot {
    let privacy = poll_privacy_dots();
    let meeting = poll_active_meeting(privacy);
    LiveOsSnapshot {
        media: poll_current_media(),
        bluetooth: poll_connected_bluetooth_audio(),
        privacy,
        meeting,
        network: poll_network_status(),
        battery: poll_battery_status(),
    }
}

pub fn poll_battery_status() -> BatteryStatusSnapshot {
    #[cfg(windows)]
    {
        windows_power::poll_battery_status()
    }
    #[cfg(not(windows))]
    {
        BatteryStatusSnapshot::default()
    }
}

pub fn poll_network_status() -> NetworkStatusSnapshot {
    #[cfg(windows)]
    {
        windows_network::poll_network_status()
    }
    #[cfg(not(windows))]
    {
        NetworkStatusSnapshot {
            airplane_mode: false,
            connected: true,
            has_internet: true,
            network_name: None,
        }
    }
}

pub fn open_windows_settings(target: &str) -> Result<(), OsBridgeError> {
    #[cfg(windows)]
    {
        windows_network::open_windows_settings(target)
    }
    #[cfg(not(windows))]
    {
        let _ = target;
        Err(OsBridgeError::UnsupportedPlatform("windows settings"))
    }
}

pub fn open_https_url(url: &str) -> Result<(), OsBridgeError> {
    #[cfg(windows)]
    {
        windows_network::open_https_url(url)
    }
    #[cfg(not(windows))]
    {
        let _ = url;
        Err(OsBridgeError::UnsupportedPlatform("open https url"))
    }
}

pub fn poll_active_meeting(privacy: PrivacyDotsSnapshot) -> Option<MeetingSnapshot> {
    #[cfg(windows)]
    {
        windows_meeting::poll_active_meeting(privacy)
    }
    #[cfg(not(windows))]
    {
        let _ = privacy;
        None
    }
}

pub fn is_discord_starting_up() -> bool {
    #[cfg(windows)]
    {
        windows_meeting::is_discord_in_startup_grace()
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub fn perform_meeting_action(action: MeetingAction) -> Result<(), OsBridgeError> {
    #[cfg(windows)]
    {
        windows_meeting::perform_meeting_action(action)
    }
    #[cfg(not(windows))]
    {
        let _ = action;
        Err(OsBridgeError::UnsupportedPlatform("meeting action"))
    }
}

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

pub fn poll_privacy_dots() -> PrivacyDotsSnapshot {
    #[cfg(windows)]
    {
        windows_privacy::poll_privacy_dots()
    }
    #[cfg(not(windows))]
    {
        PrivacyDotsSnapshot::default()
    }
}

pub fn poll_audio_and_brightness() -> SystemAudioBrightnessSnapshot {
    #[cfg(windows)]
    {
        windows_hud::poll_audio_and_brightness()
    }
    #[cfg(not(windows))]
    {
        SystemAudioBrightnessSnapshot::default()
    }
}

pub fn is_volume_key_pressed() -> bool {
    #[cfg(windows)]
    {
        windows_hud::is_volume_key_pressed()
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub fn read_clipboard_sequence() -> u32 {
    #[cfg(windows)]
    {
        windows_hud::read_clipboard_sequence()
    }
    #[cfg(not(windows))]
    {
        0
    }
}

pub fn inspect_clipboard_preview() -> ClipboardPreview {
    #[cfg(windows)]
    {
        windows_hud::inspect_clipboard_preview()
    }
    #[cfg(not(windows))]
    {
        ClipboardPreview {
            preview: "Clipboard".to_string(),
            is_italic_kind: true,
        }
    }
}

pub fn set_master_volume(percent: u8) -> Result<(), OsBridgeError> {
    #[cfg(windows)]
    {
        windows_hud::set_master_volume(percent)
    }
    #[cfg(not(windows))]
    {
        let _ = percent;
        Err(OsBridgeError::UnsupportedPlatform("volume"))
    }
}

pub fn set_master_mute(muted: bool) -> Result<(), OsBridgeError> {
    #[cfg(windows)]
    {
        windows_hud::set_master_mute(muted)
    }
    #[cfg(not(windows))]
    {
        let _ = muted;
        Err(OsBridgeError::UnsupportedPlatform("mute"))
    }
}

pub fn set_lcd_brightness(percent: u8) -> Result<(), OsBridgeError> {
    #[cfg(windows)]
    {
        windows_hud::set_lcd_brightness(percent)
    }
    #[cfg(not(windows))]
    {
        let _ = percent;
        Err(OsBridgeError::UnsupportedPlatform("brightness"))
    }
}

pub fn play_timer_chime() -> Result<(), OsBridgeError> {
    #[cfg(windows)]
    {
        windows_hud::play_timer_chime()
    }
    #[cfg(not(windows))]
    {
        Err(OsBridgeError::UnsupportedPlatform("timer chime"))
    }
}

pub fn stop_timer_chime() {
    #[cfg(windows)]
    {
        windows_hud::stop_timer_chime();
    }
}

#[derive(Debug, Default)]
pub struct KeyboardHudPoller {
    #[cfg(windows)]
    inner: windows_keyboard::KeyboardWatcherState,
}

impl KeyboardHudPoller {
    pub fn poll(&mut self) -> Vec<SystemHudEvent> {
        #[cfg(windows)]
        {
            windows_keyboard::poll_keyboard_hud_changes(&mut self.inner)
                .into_iter()
                .map(|ev| match ev {
                    windows_keyboard::KeyboardHudChange::CapsLock { on } => {
                        SystemHudEvent::CapsLock { on }
                    }
                    windows_keyboard::KeyboardHudChange::Language { code, name } => {
                        SystemHudEvent::Language { code, name }
                    }
                    windows_keyboard::KeyboardHudChange::Arrow {
                        direction,
                        win_snap,
                        snap_zone,
                    } => SystemHudEvent::ArrowKey {
                        direction,
                        win_snap,
                        snap_zone,
                    },
                })
                .collect()
        }
        #[cfg(not(windows))]
        {
            Vec::new()
        }
    }
}

#[derive(Debug, Default)]
pub struct SessionHudPoller {
    #[cfg(windows)]
    inner: windows_session::SessionStatePoller,
}

impl SessionHudPoller {
    pub fn poll(&mut self) -> Option<SystemHudEvent> {
        #[cfg(windows)]
        {
            self.inner.poll().map(|tr| match tr {
                windows_session::SessionTransition::Locked => SystemHudEvent::SessionWelcome {
                    reason: "lock".to_string(),
                },
                windows_session::SessionTransition::Unlocked => SystemHudEvent::SessionWelcome {
                    reason: "unlock".to_string(),
                },
            })
        }
        #[cfg(not(windows))]
        {
            None
        }
    }
}

pub fn toggle_capslock() -> Result<(), OsBridgeError> {
    #[cfg(windows)]
    {
        windows_keyboard::toggle_capslock_key()
    }
    #[cfg(not(windows))]
    {
        Err(OsBridgeError::UnsupportedPlatform("capslock"))
    }
}

pub fn switch_input_language() -> Result<(), OsBridgeError> {
    #[cfg(windows)]
    {
        windows_keyboard::switch_input_language_key()
    }
    #[cfg(not(windows))]
    {
        Err(OsBridgeError::UnsupportedPlatform("input language"))
    }
}

pub fn configure_notch_overlay_hwnd(raw_hwnd: isize) {
    #[cfg(windows)]
    {
        windows_overlay::configure_notch_overlay_hwnd(raw_hwnd);
    }
    #[cfg(not(windows))]
    {
        let _ = raw_hwnd;
    }
}

pub fn set_window_bounds_atomic(raw_hwnd: isize, x: i32, y: i32, width: i32, height: i32) {
    #[cfg(windows)]
    {
        windows_overlay::set_window_bounds_atomic(raw_hwnd, x, y, width, height);
    }
    #[cfg(not(windows))]
    {
        let _ = (raw_hwnd, x, y, width, height);
    }
}

pub fn configure_mini_app_hwnd(
    raw_hwnd: isize,
    aumid: &str,
    display_name: &str,
    icon_path: Option<&str>,
    relaunch_cmd: Option<&str>,
) {
    #[cfg(windows)]
    {
        windows_overlay::configure_mini_app_hwnd(
            raw_hwnd,
            aumid,
            display_name,
            icon_path,
            relaunch_cmd,
        );
    }
    #[cfg(not(windows))]
    {
        let _ = (raw_hwnd, aumid, display_name, icon_path, relaunch_cmd);
    }
}

pub fn apply_mini_app_icon_hwnd(raw_hwnd: isize, icon_path: &str) {
    #[cfg(windows)]
    {
        windows_overlay::apply_mini_app_icon_hwnd(raw_hwnd, icon_path);
    }
    #[cfg(not(windows))]
    {
        let _ = (raw_hwnd, icon_path);
    }
}

pub fn bring_mini_app_to_front(raw_hwnd: isize) {
    #[cfg(windows)]
    {
        windows_overlay::bring_mini_app_to_front(raw_hwnd);
    }
    #[cfg(not(windows))]
    {
        let _ = raw_hwnd;
    }
}

pub fn set_window_cloaked(raw_hwnd: isize, cloaked: bool) -> bool {
    #[cfg(windows)]
    {
        windows_overlay::set_window_cloaked(raw_hwnd, cloaked)
    }
    #[cfg(not(windows))]
    {
        let _ = (raw_hwnd, cloaked);
        false
    }
}

pub fn show_window_no_activate(raw_hwnd: isize) {
    #[cfg(windows)]
    {
        windows_overlay::show_window_no_activate(raw_hwnd);
    }
    #[cfg(not(windows))]
    {
        let _ = raw_hwnd;
    }
}

pub fn tick_overlay_cursor(
    raw_hwnd: isize,
    bounds: NotchHitBounds,
    currently_passthrough: bool,
    was_mouse_down: &mut bool,
    tick_counter: &mut u32,
    hide_on_fullscreen: bool,
    hide_state: &mut OverlayHideState,
) -> OverlayTickResult {
    #[cfg(windows)]
    {
        windows_overlay::tick_overlay_cursor(
            raw_hwnd,
            bounds,
            currently_passthrough,
            was_mouse_down,
            tick_counter,
            hide_on_fullscreen,
            hide_state,
        )
    }
    #[cfg(not(windows))]
    {
        let _ = (
            raw_hwnd,
            bounds,
            currently_passthrough,
            was_mouse_down,
            tick_counter,
            hide_on_fullscreen,
            hide_state,
        );
        OverlayTickResult::default()
    }
}

/// Validates magic bytes and basic structural trailer completeness for browser-renderable image formats.
/// Prevents corrupt, truncated, or unsupported streams (BMP/HEIC/TIFF/arbitrary MIME) from reaching `<img>`.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn detect_browser_image_mime(bytes: &[u8]) -> Option<&'static str> {
    // PNG: 8-byte signature + IEND chunk
    if bytes.len() >= 24
        && bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A])
        && (bytes.windows(4).rev().take(64).any(|w| w == b"IEND")
            || bytes.windows(4).any(|w| w == b"IEND"))
    {
        return Some("image/png");
    }

    // JPEG: SOI + EOI marker in tail
    if bytes.len() >= 16 && bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        let tail = &bytes[bytes.len().saturating_sub(64)..];
        if tail.windows(2).any(|w| w == [0xFF, 0xD9]) {
            return Some("image/jpeg");
        }
        return None;
    }

    // WebP: RIFF header + size check + WEBP signature
    if bytes.len() >= 16 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        let riff_payload_len = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]) as usize;
        if riff_payload_len.saturating_add(8) <= bytes.len() {
            return Some("image/webp");
        }
        return None;
    }

    // GIF: GIF87a/GIF89a header + trailer 0x3B
    if bytes.len() >= 14
        && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"))
        && bytes.last() == Some(&0x3B)
    {
        return Some("image/gif");
    }

    None
}

#[cfg(test)]
mod tests {
    use super::detect_browser_image_mime;

    #[test]
    fn detects_valid_png_and_rejects_truncated() {
        let mut png = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        png.extend_from_slice(&[0u8; 16]);
        png.extend_from_slice(b"IEND\xAE\x42\x60\x82");
        assert_eq!(detect_browser_image_mime(&png), Some("image/png"));

        let truncated_png = &png[..16];
        assert_eq!(detect_browser_image_mime(truncated_png), None);
    }

    #[test]
    fn detects_valid_jpeg_and_rejects_truncated() {
        let mut jpeg = vec![0xFF, 0xD8, 0xFF, 0xE0];
        jpeg.extend_from_slice(&[0u8; 16]);
        jpeg.extend_from_slice(&[0xFF, 0xD9]);
        assert_eq!(detect_browser_image_mime(&jpeg), Some("image/jpeg"));

        let truncated_jpeg = &jpeg[..jpeg.len() - 2];
        assert_eq!(detect_browser_image_mime(truncated_jpeg), None);
    }

    #[test]
    fn detects_valid_webp_and_rejects_truncated() {
        let mut webp = Vec::new();
        webp.extend_from_slice(b"RIFF");
        webp.extend_from_slice(&12u32.to_le_bytes()); // total length = 20 bytes
        webp.extend_from_slice(b"WEBP");
        webp.extend_from_slice(b"VP8 ");
        webp.extend_from_slice(&[0u8; 4]);
        assert_eq!(detect_browser_image_mime(&webp), Some("image/webp"));

        let truncated_webp = &webp[..18];
        assert_eq!(detect_browser_image_mime(truncated_webp), None);
    }

    #[test]
    fn detects_valid_gif_and_rejects_unsupported() {
        let mut gif = b"GIF89a".to_vec();
        gif.extend_from_slice(&[0u8; 10]);
        gif.push(0x3B);
        assert_eq!(detect_browser_image_mime(&gif), Some("image/gif"));

        // Truncated GIF
        assert_eq!(detect_browser_image_mime(&gif[..gif.len() - 1]), None);
        // BMP
        let bmp = b"BM\x00\x00\x00\x00\x00\x00\x00\x00\x36\x00\x00\x00\x28\x00\x00\x00";
        assert_eq!(detect_browser_image_mime(bmp), None);
        // Empty / garbage
        assert_eq!(detect_browser_image_mime(&[]), None);
        assert_eq!(detect_browser_image_mime(b"not an image at all!"), None);
    }
}

