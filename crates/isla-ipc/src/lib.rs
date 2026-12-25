//! Open 3rd-Party Live Activity IPC protocol and permission gate.
//!
//! Security model:
//! - Strictly bound to loopback (`127.0.0.1`) or local Windows Named Pipe (`\\.\pipe\isla-ipc`).
//! - Unknown 3rd-party applications must request registration and be explicitly approved
//!   by the user via a Notch permission prompt before receiving a scoped bearer token.

use isla_core::{ActivityAction, ActivityPriority};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

pub const DEFAULT_IPC_HOST: &str = "127.0.0.1";
pub const DEFAULT_IPC_PORT: u16 = 47821;
pub const WINDOWS_NAMED_PIPE: &str = r"\\.\pipe\isla-live-activity";

#[derive(Debug, Error)]
pub enum IpcError {
    #[error("unauthorized plugin token")]
    Unauthorized,
    #[error("plugin '{0}' is awaiting user approval")]
    PendingApproval(String),
    #[error("plugin '{0}' was denied by user")]
    Denied(String),
    #[error("invalid payload: {0}")]
    InvalidPayload(String),
}

/// User decision from the Notch permission prompt for a 3rd-party app.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PermissionDecision {
    AllowOnce,
    AllowAlways,
    Deny,
}

/// Handshake request sent by an external app to register with Isla.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegisterPluginRequest {
    pub app_id: String,
    pub display_name: String,
    pub description: String,
    pub icon_svg_or_url: Option<String>,
}

/// Payload pushed by an authorized 3rd-party app to render inside the Notch.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PushActivityRequest {
    pub activity_id: Option<Uuid>,
    pub priority: ActivityPriority,
    pub title: String,
    pub subtitle: Option<String>,
    pub compact_leading: Option<String>,
    pub compact_trailing: Option<String>,
    pub progress: Option<f32>,
    pub accent_color: Option<String>,
    #[serde(default)]
    pub actions: Vec<ActivityAction>,
    /// Auto-dismiss TTL in seconds (prevents stale activities from sticking forever).
    pub ttl_secs: Option<u64>,
}

/// Messages sent from external apps to Isla over Local IPC.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum IpcRequest {
    Register(RegisterPluginRequest),
    PushActivity {
        token: String,
        payload: PushActivityRequest,
    },
    DismissActivity {
        token: String,
        activity_id: Uuid,
    },
    Ping,
}

/// Responses returned by Isla's IPC server.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum IpcResponse {
    Ok {
        activity_id: Option<Uuid>,
    },
    Registered {
        token: String,
    },
    PendingUserApproval {
        request_id: Uuid,
    },
    Error {
        code: String,
        message: String,
    },
}
