//! Windows SMTC (GlobalSystemMediaTransportControls) native integration.
//!
//! Important Windows Runtime threading rule:
//! - Calling `.get()` on WinRT `IAsyncOperation` MUST happen on an MTA thread
//!   (`COINIT_MULTITHREADED`), NEVER on a GUI STA thread (where `.get()` fails with
//!   `RPC_E_WRONG_THREAD` / `E_ILLEGAL_METHOD_CALL`).
//! - Both `poll_current_media` and `send_media_command` initialize MTA and prefer the
//!   actively playing session across all open apps, with Win32 `SendInput` media-key
//!   fallback if an app rejects SMTC skip/play commands.

use std::collections::HashSet;
use std::mem::size_of;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use windows::core::{Interface, PWSTR};
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession, GlobalSystemMediaTransportControlsSessionManager,
    GlobalSystemMediaTransportControlsSessionMediaProperties,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus,
};
use windows::Storage::Streams::{DataReader, IRandomAccessStreamReference};
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
use windows::Win32::Media::Audio::{
    eRender, AudioSessionStateActive, IAudioSessionControl2, IAudioSessionManager2,
    IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_FORMAT, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
    VK_MEDIA_NEXT_TRACK, VK_MEDIA_PLAY_PAUSE, VK_MEDIA_PREV_TRACK,
};

use crate::{MediaControlCommand, MediaSessionSnapshot, OsBridgeError};

const TICKS_PER_SECOND: f64 = 10_000_000.0;
const MAX_ARTWORK_BYTES: u32 = 1_500_000;
const AUDIBLE_PEAK_THRESHOLD: f32 = 0.0005;

struct SelectedMediaSession {
    session: GlobalSystemMediaTransportControlsSession,
    props: GlobalSystemMediaTransportControlsSessionMediaProperties,
    app_id: String,
    title: String,
    artist: String,
    album: Option<String>,
    is_playing: bool,
    position_secs: f64,
    duration_secs: f64,
}

/// Picks the best SMTC session across all open media sources by combining SMTC playback state,
/// live CoreAudio render/peak activity, and stale browser-clip filtering.
fn pick_best_session(
    manager: &GlobalSystemMediaTransportControlsSessionManager,
) -> Option<SelectedMediaSession> {
    let current_aumid = manager
        .GetCurrentSession()
        .ok()
        .and_then(|s| s.SourceAppUserModelId().ok())
        .map(|s| s.to_string());

    let (active_render_exes, audible_render_exes) = collect_render_audio_activity();

    let mut candidates: Vec<GlobalSystemMediaTransportControlsSession> = Vec::new();
    if let Ok(sessions) = manager.GetSessions() {
        let count = sessions.Size().unwrap_or(0);
        for i in 0..count {
            if let Ok(s) = sessions.GetAt(i) {
                candidates.push(s);
            }
        }
    }
    if candidates.is_empty() {
        if let Ok(cur) = manager.GetCurrentSession() {
            candidates.push(cur);
        }
    }

    let mut best: Option<(i32, i64, SelectedMediaSession)> = None;

    for session in candidates {
        let Ok(playback_info) = session.GetPlaybackInfo() else {
            continue;
        };
        let Ok(status) = playback_info.PlaybackStatus() else {
            continue;
        };
        if status == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Closed {
            continue;
        }
        let is_playing = status == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing;

        let Ok(props_op) = session.TryGetMediaPropertiesAsync() else {
            continue;
        };
        let Ok(props) = props_op.get() else {
            continue;
        };

        let title = props
            .Title()
            .ok()
            .map(|s| s.to_string())
            .unwrap_or_default();
        let artist = props
            .Artist()
            .ok()
            .map(|s| s.to_string())
            .unwrap_or_default();
        if title.trim().is_empty() && artist.trim().is_empty() {
            continue;
        }
        let album = props
            .AlbumTitle()
            .ok()
            .map(|s| s.to_string())
            .filter(|s| !s.trim().is_empty());

        let app_id = session
            .SourceAppUserModelId()
            .ok()
            .map(|s| s.to_string())
            .unwrap_or_else(|| "system".to_string());

        let (position_secs, duration_secs, last_updated_ticks) = session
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
                let updated = tl.LastUpdatedTime().map(|t| t.UniversalTime).unwrap_or(0);
                ((pos - start).max(0.0), (end - start).max(0.0), updated)
            })
            .unwrap_or((0.0, 0.0, 0));

        let is_browser = is_browser_aumid(&app_id);
        let is_active_render = active_render_exes
            .iter()
            .any(|exe| aumid_matches_exe(&app_id, exe));
        let is_audible = audible_render_exes
            .iter()
            .any(|exe| aumid_matches_exe(&app_id, exe));

        if is_stale_browser_clip(
            is_browser,
            &artist,
            is_playing,
            is_audible,
            is_active_render,
            position_secs,
            duration_secs,
        ) {
            continue;
        }

        let is_current_session = current_aumid
            .as_deref()
            .is_some_and(|cur| cur.eq_ignore_ascii_case(&app_id));

        let score = score_media_session(
            is_playing,
            is_audible,
            is_active_render,
            is_browser,
            is_current_session,
            &artist,
            position_secs,
            duration_secs,
        );

        let replace = match &best {
            None => true,
            Some((best_score, best_updated, _)) => {
                (score, last_updated_ticks) > (*best_score, *best_updated)
            }
        };

        if replace {
            best = Some((
                score,
                last_updated_ticks,
                SelectedMediaSession {
                    session,
                    props,
                    app_id,
                    title,
                    artist,
                    album,
                    is_playing,
                    position_secs,
                    duration_secs,
                },
            ));
        }
    }

    best.map(|(_, _, selected)| selected)
}

fn collect_render_audio_activity() -> (HashSet<String>, HashSet<String>) {
    let mut active_exes = HashSet::new();
    let mut audible_exes = HashSet::new();
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(enumerator) =
            CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return (active_exes, audible_exes);
        };
        let Ok(collection) = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) else {
            return (active_exes, audible_exes);
        };
        let count = collection.GetCount().unwrap_or(0);
        for i in 0..count {
            let Ok(device) = collection.Item(i) else {
                continue;
            };
            let Ok(mgr) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
                continue;
            };
            let Ok(session_enum) = mgr.GetSessionEnumerator() else {
                continue;
            };
            let session_count = session_enum.GetCount().unwrap_or(0);
            for s in 0..session_count {
                let Ok(ctrl) = session_enum.GetSession(s) else {
                    continue;
                };
                if ctrl.GetState().ok() != Some(AudioSessionStateActive) {
                    continue;
                }
                let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                    continue;
                };
                let Ok(pid) = ctrl2.GetProcessId() else {
                    continue;
                };
                if pid == 0 {
                    continue;
                }
                let Some(exe) = process_exe_basename(pid) else {
                    continue;
                };
                active_exes.insert(exe.clone());
                if let Ok(meter) = ctrl.cast::<IAudioMeterInformation>() {
                    if let Ok(peak) = meter.GetPeakValue() {
                        if peak > AUDIBLE_PEAK_THRESHOLD {
                            audible_exes.insert(exe);
                        }
                    }
                }
            }
        }
    }
    (active_exes, audible_exes)
}

fn process_exe_basename(pid: u32) -> Option<String> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 512];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_FORMAT(0),
            PWSTR(buf.as_mut_ptr()),
            &mut size,
        )
        .is_ok();
        let _ = CloseHandle(handle);
        if !ok || size == 0 {
            return None;
        }
        let full = String::from_utf16_lossy(&buf[..size as usize]);
        let base = full.rsplit(['\\', '/']).next()?.to_ascii_lowercase();
        Some(base)
    }
}

fn normalize_token(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn aumid_matches_exe(aumid: &str, exe_basename: &str) -> bool {
    let exe_stem = exe_basename.strip_suffix(".exe").unwrap_or(exe_basename);
    let exe_norm = normalize_token(exe_stem);
    if exe_norm.is_empty() {
        return false;
    }

    let aumid_lower = aumid.to_ascii_lowercase();
    let aumid_base = aumid_lower
        .rsplit(['\\', '/', '!'])
        .next()
        .unwrap_or(&aumid_lower)
        .strip_suffix(".exe")
        .unwrap_or_else(|| {
            aumid_lower
                .rsplit(['\\', '/', '!'])
                .next()
                .unwrap_or(&aumid_lower)
        });

    let aumid_base_norm = normalize_token(aumid_base);
    if aumid_base_norm == exe_norm {
        return true;
    }

    let aumid_full_norm = normalize_token(&aumid_lower);
    if exe_norm.len() >= 4 && aumid_full_norm.contains(&exe_norm) {
        return true;
    }

    false
}

fn is_browser_aumid(aumid: &str) -> bool {
    let lower = aumid.trim().to_ascii_lowercase();
    let base = lower
        .rsplit(['\\', '/', '!'])
        .next()
        .unwrap_or(&lower)
        .strip_suffix(".exe")
        .unwrap_or_else(|| lower.rsplit(['\\', '/', '!']).next().unwrap_or(&lower));

    lower.contains("chrome")
        || lower.contains("msedge")
        || lower.contains("microsoftedge")
        || lower.contains("brave")
        || lower.contains("firefox")
        || lower.contains("308046b0af4a39cb")
        || lower.contains("opera")
        || lower.contains("vivaldi")
        || lower.contains("coccoc")
        || base == "arc"
        || base == "zen"
        || base == "browser"
}

fn is_stale_browser_clip(
    is_browser: bool,
    artist: &str,
    is_playing: bool,
    is_audible: bool,
    is_active_render: bool,
    position_secs: f64,
    duration_secs: f64,
) -> bool {
    if !is_browser || !artist.trim().is_empty() || is_audible {
        return false;
    }
    let is_finished_at_end =
        duration_secs > 0.0 && position_secs >= (duration_secs - 0.5).max(0.0);
    !is_playing || is_finished_at_end || (!is_active_render && duration_secs <= 45.0)
}

#[allow(clippy::too_many_arguments)]
fn score_media_session(
    is_playing: bool,
    is_audible: bool,
    is_active_render: bool,
    is_browser: bool,
    is_current_session: bool,
    artist: &str,
    position_secs: f64,
    duration_secs: f64,
) -> i32 {
    let mut score = if is_playing { 1000 } else { 100 };

    if is_audible {
        score += 600;
    } else if is_active_render {
        score += 250;
    }

    let is_finished_at_end =
        duration_secs > 0.0 && position_secs >= (duration_secs - 0.5).max(0.0);

    if is_browser && !is_active_render {
        score -= 350;
    }
    if is_browser && is_finished_at_end && !is_audible {
        score -= 450;
    }
    if is_current_session {
        score += 180;
    }
    if !is_browser {
        score += 160;
    }
    if !artist.trim().is_empty() {
        score += 120;
    }
    if duration_secs > 30.0 && !is_finished_at_end {
        score += 80;
    }

    score
}

pub fn poll_current_media() -> Option<MediaSessionSnapshot> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }

    let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
        .ok()?
        .get()
        .ok()?;
    let selected = pick_best_session(&manager)?;

    let artwork_data_url = selected
        .props
        .Thumbnail()
        .ok()
        .and_then(|thumb| read_thumbnail_data_url(&thumb));

    Some(MediaSessionSnapshot {
        app_id: selected.app_id,
        title: selected.title,
        artist: selected.artist,
        album: selected.album,
        is_playing: selected.is_playing,
        position_secs: selected.position_secs,
        duration_secs: selected.duration_secs,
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

    let Some(selected) = pick_best_session(&manager) else {
        // Fallback directly to hardware media keys if no SMTC session handle
        match cmd {
            MediaControlCommand::TogglePlayPause => tap_media_key(VK_MEDIA_PLAY_PAUSE),
            MediaControlCommand::Next => tap_media_key(VK_MEDIA_NEXT_TRACK),
            MediaControlCommand::Previous => tap_media_key(VK_MEDIA_PREV_TRACK),
            MediaControlCommand::Seek { .. } => {}
        }
        return Ok(());
    };
    let session = selected.session;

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aumid_matches_common_apps() {
        assert!(aumid_matches_exe("Chrome", "chrome.exe"));
        assert!(aumid_matches_exe("com.hkamori.liner", "liner.exe"));
        assert!(aumid_matches_exe(
            "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify",
            "spotify.exe"
        ));
        assert!(aumid_matches_exe(
            "AppleInc.AppleMusicWin_nzyj5cx40ttqa!App",
            "applemusic.exe"
        ));
        assert!(!aumid_matches_exe("Chrome", "liner.exe"));
    }

    #[test]
    fn filters_stale_browser_clips_only() {
        assert!(is_stale_browser_clip(
            true,
            "",
            false,
            false,
            false,
            5.4,
            27.9
        ));
        assert!(is_stale_browser_clip(
            true,
            "",
            true,
            false,
            true,
            27.9,
            27.9
        ));
        assert!(!is_stale_browser_clip(
            true,
            "Hòa Minzy, Masew",
            true,
            true,
            true,
            22.0,
            205.0
        ));
        assert!(!is_stale_browser_clip(
            false,
            "",
            false,
            false,
            false,
            0.0,
            0.0
        ));
    }

    #[test]
    fn scoring_prefers_audible_active_music_over_stale_browser() {
        let liner_playing = score_media_session(
            true,
            true,
            true,
            false,
            false,
            "Hòa Minzy, Masew",
            22.0,
            205.0,
        );
        let chrome_gemini =
            score_media_session(true, false, false, true, true, "", 27.9, 27.9);
        assert!(liner_playing > chrome_gemini);

        let youtube_playing =
            score_media_session(true, true, true, true, false, "Masew", 45.0, 210.0);
        let liner_paused = score_media_session(
            false,
            false,
            false,
            false,
            true,
            "Hòa Minzy, Masew",
            22.0,
            205.0,
        );
        assert!(youtube_playing > liner_paused);
    }
}
