//! Native Windows System HUD & Clipboard bridge (<0.1ms per poll, zero external processes):
//! - Master Audio Volume & Mute (`IAudioEndpointVolume`)
//! - Internal Display Brightness (`\\.\LCD` `IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS`)
//! - Privacy-safe Clipboard Copy detector (`GetClipboardSequenceNumber`)

use core::ffi::c_void;
use windows::core::w;
use windows::Win32::Foundation::{CloseHandle, BOOL};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FILE_ATTRIBUTE_NORMAL, FILE_GENERIC_READ, FILE_GENERIC_WRITE, FILE_SHARE_READ,
    FILE_SHARE_WRITE, OPEN_EXISTING,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::System::DataExchange::GetClipboardSequenceNumber;
use windows::Win32::System::IO::DeviceIoControl;

use crate::{OsBridgeError, SystemAudioBrightnessSnapshot};

const IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS: u32 = 0x0023_0498;
const IOCTL_VIDEO_SET_DISPLAY_BRIGHTNESS: u32 = 0x0023_049C;
const DISPLAYPOLICY_BOTH: u8 = 3;

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct DisplayBrightness {
    uc_display_policy: u8,
    uc_ac_brightness: u8,
    uc_dc_brightness: u8,
}

/// Polls live Master Volume (0..=100), Mute state, and Display Brightness (0..=100).
pub fn poll_audio_and_brightness() -> SystemAudioBrightnessSnapshot {
    let (volume_percent, muted) = read_master_volume_and_mute().unwrap_or((0, false));
    let brightness_percent = read_lcd_brightness();

    SystemAudioBrightnessSnapshot {
        volume_percent,
        muted,
        brightness_percent,
    }
}

/// Returns the monotonic Win32 clipboard sequence counter (`0.001ms`, never locks clipboard).
pub fn read_clipboard_sequence() -> u32 {
    unsafe { GetClipboardSequenceNumber() }
}

/// Sets Windows Master Volume (`0..=100`).
pub fn set_master_volume(percent: u8) -> Result<(), OsBridgeError> {
    let clamped = (percent.min(100) as f32) / 100.0;
    unsafe {
        let ep = open_endpoint_volume()
            .ok_or_else(|| OsBridgeError::MediaCommandFailed("audio endpoint unavailable".into()))?;
        ep.SetMasterVolumeLevelScalar(clamped, std::ptr::null())
            .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))
    }
}

/// Sets Windows Master Mute (`true` = SilentMode ON, `false` = SilentMode OFF).
pub fn set_master_mute(muted: bool) -> Result<(), OsBridgeError> {
    unsafe {
        let ep = open_endpoint_volume()
            .ok_or_else(|| OsBridgeError::MediaCommandFailed("audio endpoint unavailable".into()))?;
        ep.SetMute(BOOL::from(muted), std::ptr::null())
            .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))
    }
}

/// Sets laptop panel brightness (`0..=100`) via `\\.\LCD`.
pub fn set_lcd_brightness(percent: u8) -> Result<(), OsBridgeError> {
    let level = percent.min(100);
    unsafe {
        let handle = CreateFileW(
            w!(r"\\.\LCD"),
            FILE_GENERIC_READ.0 | FILE_GENERIC_WRITE.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            None,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            None,
        )
        .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?;

        let payload = DisplayBrightness {
            uc_display_policy: DISPLAYPOLICY_BOTH,
            uc_ac_brightness: level,
            uc_dc_brightness: level,
        };
        let mut returned = 0u32;
        let res = DeviceIoControl(
            handle,
            IOCTL_VIDEO_SET_DISPLAY_BRIGHTNESS,
            Some(&payload as *const DisplayBrightness as *const c_void),
            std::mem::size_of::<DisplayBrightness>() as u32,
            None,
            0,
            Some(&mut returned),
            None,
        );
        let _ = CloseHandle(handle);
        res.map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))
    }
}

unsafe fn open_endpoint_volume() -> Option<IAudioEndpointVolume> {
    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    let enumerator =
        CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
    let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole).ok()?;
    device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None).ok()
}

fn read_master_volume_and_mute() -> Option<(u8, bool)> {
    unsafe {
        let ep = open_endpoint_volume()?;
        let scalar = ep.GetMasterVolumeLevelScalar().ok()?;
        let muted = ep.GetMute().ok()?.as_bool();
        let pct = (scalar.clamp(0.0, 1.0) * 100.0).round() as u8;
        Some((pct, muted))
    }
}

fn read_lcd_brightness() -> Option<u8> {
    unsafe {
        let handle = CreateFileW(
            w!(r"\\.\LCD"),
            FILE_GENERIC_READ.0 | FILE_GENERIC_WRITE.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            None,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            None,
        )
        .ok()?;

        let mut out = DisplayBrightness::default();
        let mut returned = 0u32;
        let ok = DeviceIoControl(
            handle,
            IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS,
            None,
            0,
            Some(&mut out as *mut DisplayBrightness as *mut c_void),
            std::mem::size_of::<DisplayBrightness>() as u32,
            Some(&mut returned),
            None,
        )
        .is_ok();
        let _ = CloseHandle(handle);

        if !ok || returned < 3 {
            return None;
        }
        let active = if out.uc_display_policy == 1 {
            out.uc_ac_brightness
        } else {
            out.uc_dc_brightness
        };
        Some(active.min(100))
    }
}
