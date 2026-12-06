//! Local-first persistence models and SQLite schema definitions for Isla.
//!
//! Notes, settings, 3rd-party plugin grants, and offline caches live locally first
//! for instant zero-latency UX, then sync asynchronously when a Google account is linked.

use chrono::{DateTime, Utc};
use isla_core::SpringPhysics;
use isla_ipc::PermissionDecision;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Local-first note record synchronized with Google Drive `appDataFolder`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteRecord {
    pub id: Uuid,
    pub title: String,
    pub body_markdown: String,
    pub pinned: bool,
    pub updated_at: DateTime<Utc>,
    pub synced_at: Option<DateTime<Utc>>,
    pub deleted: bool,
}

/// Persisted authorization record for a 3rd-party Live Activity plugin.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginGrantRecord {
    pub app_id: String,
    pub display_name: String,
    pub decision: PermissionDecision,
    /// SHA-256 hash of the issued local IPC token (raw token is never stored in DB).
    pub token_hash: String,
    pub granted_at: DateTime<Utc>,
}

/// User-configurable Isla preferences managed via the Settings mini-app.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IslaSettings {
    pub launch_at_startup: bool,
    pub enable_third_party_ipc: bool,
    pub weather_city: Option<String>,
    pub weather_unit_celsius: bool,
    pub notch_physics: SpringPhysics,
}

impl Default for IslaSettings {
    fn default() -> Self {
        Self {
            launch_at_startup: false,
            enable_third_party_ipc: true,
            weather_city: None,
            weather_unit_celsius: true,
            notch_physics: SpringPhysics::default(),
        }
    }
}

/// Initial SQLite schema applied on first run.
pub const INITIAL_SCHEMA_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body_markdown TEXT NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    synced_at TEXT,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS plugin_grants (
    app_id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    decision TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    granted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kv_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"#;
