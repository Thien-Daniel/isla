//! Windows SMTC (GlobalSystemMediaTransportControls) native integration.
//!
//! Important Windows Runtime threading rule:
//! - Calling `.get()` on WinRT `IAsyncOperation` MUST happen on an MTA thread
//!   (`COINIT_MULTITHREADED`), NEVER on a GUI STA thread (where `.get()` fails with
//!   `RPC_E_WRONG_THREAD` / `E_ILLEGAL_METHOD_CALL`).
//! - Both `poll_current_media` and `send_media_command` initialize MTA and prefer the
//!   actively playing session across all open apps, with Win32 `SendInput` media-key
//!   fallback if an app rejects SMTC skip/play commands.

use std::mem::size_of;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession, GlobalSystemMediaTransportControlsSessionManager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus,
};
use windows::Storage::Streams::{DataReader, IRandomAccessStreamReference};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
    VK_MEDIA_NEXT_TRACK, VK_MEDIA_PLAY_PAUSE, VK_MEDIA_PREV_TRACK,
};

use crate::{MediaControlCommand, MediaSessionSnapshot, OsBridgeError};

const TICKS_PER_SECOND: f64 = 10_000_000.0;
const MAX_ARTWORK_BYTES: u32 = 1_500_000;

/// Picks the actively playing SMTC session if one exists, otherwise falls back to `GetCurrentSession()`.
fn pick_best_session(
    manager: &GlobalSystemMediaTransportControlsSessionManager,
) -> Option<GlobalSystemMediaTransportControlsSession> {
    if let Ok(sessions) = manager.GetSessions() {
        let count = sessions.Size().unwrap_or(0);
        for i in 0..count {
            if let Ok(s) = sessions.GetAt(i) {
                if let Ok(info) = s.GetPlaybackInfo() {
                    if info.PlaybackStatus().ok()
                        == Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
                    {
                        return Some(s);
                    }
                }
            }
        }
    }
    manager.GetCurrentSession().ok()
}

pub fn poll_current_media() -> Option<MediaSessionSnapshot> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }

    let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
        .ok()?
        .get()
        .ok()?;
    let session = pick_best_session(&manager)?;

    let props = session.TryGetMediaPropertiesAsync().ok()?.get().ok()?;
    let title = props.Title().ok()?.to_string();
    let artist = props.Artist().ok().map(|s| s.to_string()).unwrap_or_default();
    let album = props
        .AlbumTitle()
        .ok()
        .map(|s| s.to_string())
        .filter(|s| !s.trim().is_empty());

    if title.trim().is_empty() && artist.trim().is_empty() {
        return None;
    }

    let playback_info = session.GetPlaybackInfo().ok()?;
    let status = playback_info.PlaybackStatus().ok()?;
    let is_playing = status == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing;

    let (position_secs, duration_secs) = session
        .GetTimelineProperties()
        .ok()
        .map(|tl| {
            let start = tl
                .StartTime()
                .map(|t| t.Duration as f64 / TICKS_PER_SECOND)
                .unwrap_or(0.0);
            let pos = tl
                .Position()
                .map(|t| t.Duration as f64 / TICKS_PER_SECOND)
                .unwrap_or(0.0);
            let end = tl
                .EndTime()
                .map(|t| t.Duration as f64 / TICKS_PER_SECOND)
                .unwrap_or(0.0);
            ((pos - start).max(0.0), (end - start).max(0.0))
        })
        .unwrap_or((0.0, 0.0));

    let app_id = session
        .SourceAppUserModelId()
        .ok()
        .map(|s| s.to_string())
        .unwrap_or_else(|| "system".to_string());

    let artwork_data_url = props
        .Thumbnail()
        .ok()
        .and_then(|thumb| read_thumbnail_data_url(&thumb));

    Some(MediaSessionSnapshot {
        app_id,
        title,
        artist,
        album,
        is_playing,
        position_secs,
        duration_secs,
        artwork_data_url,
    })
}

pub fn send_media_command(cmd: MediaControlCommand) -> Result<(), OsBridgeError> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }

    let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
        .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?
        .get()
        .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?;

    let Some(session) = pick_best_session(&manager) else {
        // Fallback directly to hardware media keys if no SMTC session handle
        match cmd {
            MediaControlCommand::TogglePlayPause => tap_media_key(VK_MEDIA_PLAY_PAUSE),
            MediaControlCommand::Next => tap_media_key(VK_MEDIA_NEXT_TRACK),
            MediaControlCommand::Previous => tap_media_key(VK_MEDIA_PREV_TRACK),
            MediaControlCommand::Seek { .. } => {}
        }
        return Ok(());
    };

    match cmd {
        MediaControlCommand::TogglePlayPause => {
            let ok = session
                .TryTogglePlayPauseAsync()
                .ok()
                .and_then(|op| op.get().ok())
                .unwrap_or(false);
            if !ok {
                tap_media_key(VK_MEDIA_PLAY_PAUSE);
            }
        }
        MediaControlCommand::Next => {
            let ok = session
                .TrySkipNextAsync()
                .ok()
                .and_then(|op| op.get().ok())
                .unwrap_or(false);
            if !ok {
                tap_media_key(VK_MEDIA_NEXT_TRACK);
            }
        }
        MediaControlCommand::Previous => {
            let ok = session
                .TrySkipPreviousAsync()
                .ok()
                .and_then(|op| op.get().ok())
                .unwrap_or(false);
            if !ok {
                tap_media_key(VK_MEDIA_PREV_TRACK);
            }
        }
        MediaControlCommand::Seek { position_secs } => {
            let start_ticks = session
                .GetTimelineProperties()
                .ok()
                .and_then(|tl| tl.StartTime().ok())
                .map(|t| t.Duration)
                .unwrap_or(0);
            let target_ticks = start_ticks + (position_secs.max(0.0) * TICKS_PER_SECOND) as i64;
            session
                .TryChangePlaybackPositionAsync(target_ticks)
                .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?
                .get()
                .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?;
        }
    }

    Ok(())
}

fn tap_media_key(vk: VIRTUAL_KEY) {
    unsafe {
        let inputs = [
            INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: vk,
                        ..Default::default()
                    },
                },
            },
            INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: vk,
                        dwFlags: KEYEVENTF_KEYUP,
                        ..Default::default()
                    },
                },
            },
        ];
        let _ = SendInput(&inputs, size_of::<INPUT>() as i32);
    }
}

fn read_thumbnail_data_url(thumb: &IRandomAccessStreamReference) -> Option<String> {
    let stream = thumb.OpenReadAsync().ok()?.get().ok()?;
    let size = stream.Size().ok()?;
    if size == 0 || size > MAX_ARTWORK_BYTES as u64 {
        return None;
    }

    let content_type = stream
        .ContentType()
        .ok()
        .map(|s| s.to_string())
        .filter(|s| s.starts_with("image/"))
        .unwrap_or_else(|| "image/png".to_string());

    let reader = DataReader::CreateDataReader(&stream).ok()?;
    let loaded = reader.LoadAsync(size as u32).ok()?.get().ok()?;
    if loaded == 0 {
        return None;
    }

    let mut bytes = vec![0u8; loaded as usize];
    reader.ReadBytes(&mut bytes).ok()?;
    let _ = reader.Close();

    Some(format!("data:{};base64,{}", content_type, BASE64.encode(bytes)))
}
