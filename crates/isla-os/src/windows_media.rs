//! Windows SMTC (GlobalSystemMediaTransportControls) native integration.
//! Captures live video/audio playback from Chrome, Edge, YouTube, Spotify, VLC, Apple Music, etc.

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSessionManager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus,
};
use windows::Storage::Streams::{DataReader, IRandomAccessStreamReference};

use crate::{MediaControlCommand, MediaSessionSnapshot, OsBridgeError};

const TICKS_PER_SECOND: f64 = 10_000_000.0;
const MAX_ARTWORK_BYTES: u32 = 1_500_000;

pub fn poll_current_media() -> Option<MediaSessionSnapshot> {
    let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
        .ok()?
        .get()
        .ok()?;
    let session = manager.GetCurrentSession().ok()?;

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
            let pos = tl.Position().map(|t| t.Duration as f64 / TICKS_PER_SECOND).unwrap_or(0.0);
            let end = tl.EndTime().map(|t| t.Duration as f64 / TICKS_PER_SECOND).unwrap_or(0.0);
            (pos.max(0.0), end.max(0.0))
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
    let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
        .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?
        .get()
        .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?;

    let session = manager
        .GetCurrentSession()
        .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?;

    match cmd {
        MediaControlCommand::TogglePlayPause => {
            session
                .TryTogglePlayPauseAsync()
                .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?
                .get()
                .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?;
        }
        MediaControlCommand::Next => {
            session
                .TrySkipNextAsync()
                .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?
                .get()
                .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?;
        }
        MediaControlCommand::Previous => {
            session
                .TrySkipPreviousAsync()
                .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?
                .get()
                .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?;
        }
        MediaControlCommand::Seek { position_secs } => {
            let ticks = (position_secs.max(0.0) * TICKS_PER_SECOND) as i64;
            session
                .TryChangePlaybackPositionAsync(ticks)
                .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?
                .get()
                .map_err(|e| OsBridgeError::MediaCommandFailed(e.to_string()))?;
        }
    }

    Ok(())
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
