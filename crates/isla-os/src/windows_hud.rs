//! Native Windows System HUD & Clipboard bridge (<0.1ms per poll, zero external processes):
//! - Master Audio Volume & Mute (`IAudioEndpointVolume`)
//! - Internal Display Brightness (`\\.\LCD` `IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS`)
//! - Clipboard Copy detector & format-aware preview (`Text` vs italic *Hình ảnh* / *Tệp tin*)

use core::ffi::c_void;
use std::sync::OnceLock;
use std::time::Duration;
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, BOOL, HGLOBAL};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{
    eConsole, eRender, PlaySoundW, IMMDeviceEnumerator, MMDeviceEnumerator, SND_ASYNC, SND_MEMORY,
    SND_NODEFAULT, SND_PURGE,
};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FILE_ATTRIBUTE_NORMAL, FILE_GENERIC_READ, FILE_GENERIC_WRITE, FILE_SHARE_READ,
    FILE_SHARE_WRITE, OPEN_EXISTING,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, GetClipboardData, GetClipboardSequenceNumber, IsClipboardFormatAvailable,
    OpenClipboard,
};
use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
use windows::Win32::System::IO::DeviceIoControl;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VK_VOLUME_DOWN, VK_VOLUME_MUTE, VK_VOLUME_UP,
};

use crate::{ClipboardPreview, OsBridgeError, SystemAudioBrightnessSnapshot};

const IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS: u32 = 0x0023_0498;
const IOCTL_VIDEO_SET_DISPLAY_BRIGHTNESS: u32 = 0x0023_049C;
const DISPLAYPOLICY_BOTH: u8 = 3;

const CF_BITMAP: u32 = 2;
const CF_DIB: u32 = 8;
const CF_WAVE: u32 = 12;
const CF_UNICODETEXT: u32 = 13;
const CF_HDROP: u32 = 15;
const CF_DIBV5: u32 = 17;

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct DisplayBrightness {
    uc_display_policy: u8,
    uc_ac_brightness: u8,
    uc_dc_brightness: u8,
}

pub fn poll_audio_and_brightness() -> SystemAudioBrightnessSnapshot {
    let (volume_percent, muted, endpoint_id) =
        read_master_volume_and_mute().unwrap_or((0, false, None));
    let brightness_percent = read_lcd_brightness();

    SystemAudioBrightnessSnapshot {
        volume_percent,
        muted,
        brightness_percent,
        endpoint_id,
    }
}

/// Returns true if the user pressed or is holding a hardware/keyboard Volume Up, Volume Down,
/// or Mute key (`VK_VOLUME_UP`, `VK_VOLUME_DOWN`, `VK_VOLUME_MUTE`).
pub fn is_volume_key_pressed() -> bool {
    unsafe {
        let up = (GetAsyncKeyState(VK_VOLUME_UP.0 as i32) as u16 & 0x8001) != 0;
        let down = (GetAsyncKeyState(VK_VOLUME_DOWN.0 as i32) as u16 & 0x8001) != 0;
        let mute = (GetAsyncKeyState(VK_VOLUME_MUTE.0 as i32) as u16 & 0x8001) != 0;
        up || down || mute
    }
}

pub fn read_clipboard_sequence() -> u32 {
    unsafe { GetClipboardSequenceNumber() }
}

/// Inspects the current clipboard content right after a copy event:
/// - Plain text -> returns trimmed single-line text (truncated cleanly with `...` if long), `is_italic_kind = false`.
/// - Copied files (`CF_HDROP`) -> `"Tệp tin"`, `is_italic_kind = true`.
/// - Copied image (`CF_BITMAP` / `CF_DIB` / `CF_DIBV5`) -> `"Hình ảnh"`, `is_italic_kind = true`.
/// - Audio / other formats -> `"Âm thanh"` / `"Dữ liệu"`, `is_italic_kind = true`.
pub fn inspect_clipboard_preview() -> ClipboardPreview {
    unsafe {
        // Retry briefly in case the source application still holds the clipboard lock
        let mut opened = false;
        for _ in 0..5 {
            if OpenClipboard(None).is_ok() {
                opened = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }

        if !opened {
            return ClipboardPreview {
                preview: "Tệp tin".to_string(),
                is_italic_kind: true,
            };
        }

        let result = if IsClipboardFormatAvailable(CF_HDROP).is_ok() {
            ClipboardPreview {
                preview: "Tệp tin".to_string(),
                is_italic_kind: true,
            }
        } else if IsClipboardFormatAvailable(CF_DIB).is_ok()
            || IsClipboardFormatAvailable(CF_DIBV5).is_ok()
            || IsClipboardFormatAvailable(CF_BITMAP).is_ok()
        {
            ClipboardPreview {
                preview: "Hình ảnh".to_string(),
                is_italic_kind: true,
            }
        } else if IsClipboardFormatAvailable(CF_WAVE).is_ok() {
            ClipboardPreview {
                preview: "Âm thanh".to_string(),
                is_italic_kind: true,
            }
        } else if IsClipboardFormatAvailable(CF_UNICODETEXT).is_ok() {
            match read_unicode_clipboard_snippet(26) {
                Some(text) if !text.is_empty() => ClipboardPreview {
                    preview: text,
                    is_italic_kind: false,
                },
                _ => ClipboardPreview {
                    preview: "Văn bản trống".to_string(),
                    is_italic_kind: true,
                },
            }
        } else {
            ClipboardPreview {
                preview: "Dữ liệu".to_string(),
                is_italic_kind: true,
            }
        };

        let _ = CloseClipboard();
        result
    }
}

unsafe fn read_unicode_clipboard_snippet(max_chars: usize) -> Option<String> {
    let handle = GetClipboardData(CF_UNICODETEXT).ok()?;
    if handle.0.is_null() {
        return None;
    }
    let hglobal = HGLOBAL(handle.0);
    let max_bytes = GlobalSize(hglobal);
    if max_bytes < 2 {
        return None;
    }

    let ptr = GlobalLock(hglobal) as *const u16;
    if ptr.is_null() {
        return None;
    }

    // Read at most 200 UTF-16 code units so large clipboard texts cost zero memory
    let cap_units = (max_bytes / 2).min(200);
    let slice = std::slice::from_raw_parts(ptr, cap_units);
    let end = slice.iter().position(|&c| c == 0).unwrap_or(cap_units);
    let raw = String::from_utf16_lossy(&slice[..end]);
    let _ = GlobalUnlock(hglobal);

    // Collapse newlines/tabs/multiple spaces into clean single-line preview
    let normalized: String = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if normalized.is_empty() {
        return None;
    }

    let char_count = normalized.chars().count();
    if char_count > max_chars {
        let head: String = normalized.chars().take(max_chars).collect();
        Some(format!("{}...", head.trim_end()))
    } else {
        Some(normalized)
    }
}

pub fn set_master_volume(percent: u8) -> Result<(), OsBridgeError> {
    let clamped = (percent.min(100) as f32) / 100.0;
    unsafe {
        let (ep, _) = open_endpoint_volume()
            .ok_or_else(|| OsBridgeError::MediaCommandFailed("audio endpoint unavailable".into()))?;
        ep.SetMasterVolumeLevelScalar(clamped, std::ptr::null())
            .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))
    }
}

pub fn set_master_mute(muted: bool) -> Result<(), OsBridgeError> {
    unsafe {
        let (ep, _) = open_endpoint_volume()
            .ok_or_else(|| OsBridgeError::MediaCommandFailed("audio endpoint unavailable".into()))?;
        ep.SetMute(BOOL::from(muted), std::ptr::null())
            .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))
    }
}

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

unsafe fn open_endpoint_volume() -> Option<(IAudioEndpointVolume, Option<String>)> {
    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    let enumerator =
        CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
    let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole).ok()?;
    let endpoint_id = device.GetId().ok().and_then(|pwstr| {
        let s = pwstr.to_string().ok();
        CoTaskMemFree(Some(pwstr.0 as *const c_void));
        s
    });
    let ep = device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None).ok()?;
    Some((ep, endpoint_id))
}

fn read_master_volume_and_mute() -> Option<(u8, bool, Option<String>)> {
    unsafe {
        let (ep, endpoint_id) = open_endpoint_volume()?;
        let scalar = ep.GetMasterVolumeLevelScalar().ok()?;
        let muted = ep.GetMute().ok()?.as_bool();
        let pct = (scalar.clamp(0.0, 1.0) * 100.0).round() as u8;
        Some((pct, muted, endpoint_id))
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

static TIMER_CHIME_WAV: OnceLock<Vec<u16>> = OnceLock::new();

fn build_timer_chime_wav_u16() -> Vec<u16> {
    const SAMPLE_RATE: u32 = 44_100;
    const NUM_SAMPLES: usize = 81_585; // ~1.85s
    const DATA_SIZE: u32 = (NUM_SAMPLES * 2) as u32;
    // Two-phrase ascending 3-note chime: (start_sec, freq_hz, duration_sec)
    const NOTES: [(f64, f64, f64); 6] = [
        (0.00, 880.0, 0.44),
        (0.14, 1174.66, 0.44),
        (0.28, 1318.51, 0.50),
        (0.84, 880.0, 0.44),
        (0.98, 1174.66, 0.44),
        (1.12, 1318.51, 0.62),
    ];

    let mut bytes = Vec::with_capacity(44 + DATA_SIZE as usize);
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&(36 + DATA_SIZE).to_le_bytes());
    bytes.extend_from_slice(b"WAVE");
    bytes.extend_from_slice(b"fmt ");
    bytes.extend_from_slice(&16u32.to_le_bytes()); // PCM chunk size
    bytes.extend_from_slice(&1u16.to_le_bytes()); // PCM format
    bytes.extend_from_slice(&1u16.to_le_bytes()); // mono
    bytes.extend_from_slice(&SAMPLE_RATE.to_le_bytes());
    bytes.extend_from_slice(&(SAMPLE_RATE * 2).to_le_bytes()); // byte rate
    bytes.extend_from_slice(&2u16.to_le_bytes()); // block align
    bytes.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&DATA_SIZE.to_le_bytes());

    let two_pi = std::f64::consts::TAU;
    for i in 0..NUM_SAMPLES {
        let t = i as f64 / SAMPLE_RATE as f64;
        let mut acc = 0.0f64;
        for &(start, freq, dur) in &NOTES {
            let local_t = t - start;
            if local_t >= 0.0 && local_t < dur {
                let attack = (local_t / 0.008).min(1.0);
                let decay = (-5.5 * local_t / dur).exp();
                let wave = 0.78 * (two_pi * freq * local_t).sin()
                    + 0.22 * (two_pi * freq * 2.0 * local_t).sin();
                acc += wave * attack * decay * 0.48;
            }
        }
        let sample = (acc.clamp(-0.92, 0.92) * i16::MAX as f64) as i16;
        bytes.extend_from_slice(&sample.to_le_bytes());
    }

    if bytes.len() % 2 != 0 {
        bytes.push(0);
    }

    bytes
        .chunks_exact(2)
        .map(|chunk| u16::from_le_bytes([chunk[0], chunk[1]]))
        .collect()
}

/// Plays a warm two-phrase ascending chime asynchronously via Win32 `PlaySoundW`
/// so timer completion sounds reliably even inside a `WS_EX_NOACTIVATE` WebView2 overlay.
pub fn play_timer_chime() -> Result<(), OsBridgeError> {
    let wav = TIMER_CHIME_WAV.get_or_init(build_timer_chime_wav_u16);
    let ok = unsafe {
        PlaySoundW(
            PCWSTR(wav.as_ptr()),
            None,
            SND_MEMORY | SND_ASYNC | SND_NODEFAULT,
        )
    };
    if ok.as_bool() {
        Ok(())
    } else {
        Err(OsBridgeError::MediaCommandFailed(
            "PlaySoundW failed".into(),
        ))
    }
}

pub fn stop_timer_chime() {
    unsafe {
        let _ = PlaySoundW(PCWSTR::null(), None, SND_PURGE);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timer_chime_wav_has_valid_header_and_audio() {
        let wav_u16 = build_timer_chime_wav_u16();
        let bytes: Vec<u8> = wav_u16.iter().flat_map(|v| v.to_le_bytes()).collect();

        assert!(bytes.len() > 44);
        assert_eq!(&bytes[0..4], b"RIFF");
        assert_eq!(&bytes[8..12], b"WAVE");
        assert_eq!(&bytes[12..16], b"fmt ");
        assert_eq!(&bytes[36..40], b"data");

        let data_size = u32::from_le_bytes([bytes[40], bytes[41], bytes[42], bytes[43]]) as usize;
        assert_eq!(bytes.len(), 44 + data_size);

        let has_nonzero_sample = bytes[44..].chunks_exact(2).any(|c| c != [0, 0]);
        assert!(has_nonzero_sample);
    }
}
