//! Public SDK for third-party developers integrating with Isla's Dynamic Notch.
//!
//! # Example (planned Phase 2 ergonomic API)
//! ```ignore
//! use isla_sdk::{LiveActivityBuilder, ActivityPriority};
//!
//! let payload = LiveActivityBuilder::new("Rendering Video")
//!     .subtitle("export_final.mp4")
//!     .progress(0.64)
//!     .priority(ActivityPriority::Normal)
//!     .build();
//! ```

pub use isla_core::{ActivityAction, ActivityPriority};
pub use isla_ipc::{IpcRequest, IpcResponse, PushActivityRequest, RegisterPluginRequest};
use uuid::Uuid;

/// Ergonomic builder for constructing Live Activity payloads for Isla.
#[derive(Debug, Clone)]
pub struct LiveActivityBuilder {
    req: PushActivityRequest,
}

impl LiveActivityBuilder {
    pub fn new(title: impl Into<String>) -> Self {
        Self {
            req: PushActivityRequest {
                activity_id: None,
                priority: ActivityPriority::Normal,
                title: title.into(),
                subtitle: None,
                compact_leading: None,
                compact_trailing: None,
                progress: None,
                accent_color: None,
                actions: Vec::new(),
                ttl_secs: Some(300),
            },
        }
    }

    pub fn id(mut self, id: Uuid) -> Self {
        self.req.activity_id = Some(id);
        self
    }

    pub fn subtitle(mut self, subtitle: impl Into<String>) -> Self {
        self.req.subtitle = Some(subtitle.into());
        self
    }

    pub fn compact(mut self, leading: impl Into<String>, trailing: impl Into<String>) -> Self {
        self.req.compact_leading = Some(leading.into());
        self.req.compact_trailing = Some(trailing.into());
        self
    }

    pub fn progress(mut self, progress: f32) -> Self {
        self.req.progress = Some(progress.clamp(0.0, 1.0));
        self
    }

    pub fn accent(mut self, hex: impl Into<String>) -> Self {
        self.req.accent_color = Some(hex.into());
        self
    }

    pub fn priority(mut self, priority: ActivityPriority) -> Self {
        self.req.priority = priority;
        self
    }

    pub fn ttl_secs(mut self, seconds: u64) -> Self {
        self.req.ttl_secs = Some(seconds);
        self
    }

    pub fn action(mut self, id: impl Into<String>, label: impl Into<String>, icon: Option<String>) -> Self {
        if self.req.actions.len() < 3 {
            self.req.actions.push(ActivityAction {
                id: id.into(),
                label: label.into(),
                icon,
            });
        }
        self
    }

    pub fn build(self) -> PushActivityRequest {
        self.req
    }
}
