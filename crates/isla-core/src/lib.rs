//! Core state machine for Isla's Dynamic Notch & Now Bar.
//!
//! Manages concurrent Live Activities (built-in and 3rd-party), jelly split/merge
//! layout transitions, and spring physics parameters.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Visual presentation mode of the Dynamic Notch.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NotchDisplayMode {
    /// Resting capsule at the top-center of the primary display.
    Idle,
    /// Single active Live Activity in compact pill form.
    Compact,
    /// Two concurrent activities: primary pill + detached jelly bubble.
    JellySplit,
    /// Three or more activities stacked in Now Bar carousel mode.
    NowBarStack,
    /// Expanded card view when hovered/clicked.
    Expanded,
}

/// Priority tier for ordering concurrent Live Activities.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActivityPriority {
    Low = 0,
    Normal = 1,
    High = 2,
    Urgent = 3,
}

/// Spring physics parameters driving the jelly/liquid animation.
/// Values will be calibrated directly against the final design motion spec.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct SpringPhysics {
    pub stiffness: f32,
    pub damping: f32,
    pub mass: f32,
    /// Controls the metaball/gooey bridge threshold during split/merge.
    pub jelly_tension: f32,
}

impl Default for SpringPhysics {
    fn default() -> Self {
        Self {
            stiffness: 380.0,
            damping: 26.0,
            mass: 0.9,
            jelly_tension: 0.65,
        }
    }
}

/// Action button exposed inside an expanded Live Activity card.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivityAction {
    pub id: String,
    pub label: String,
    pub icon: Option<String>,
}

/// A single Live Activity item (media, timer, calendar countdown, or 3rd-party app).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LiveActivity {
    pub id: Uuid,
    /// Identifier of the source plugin or built-in module (e.g. "isla.media", "com.example.obs").
    pub source_id: String,
    pub app_name: String,
    pub priority: ActivityPriority,
    /// Compact left badge (icon key, album art URL/data, or emoji).
    pub compact_leading: Option<String>,
    /// Compact right text/metric (e.g. "02:14", "74%", waveform token).
    pub compact_trailing: Option<String>,
    /// Optional normalized progress [0.0..=1.0] for progress bars/rings.
    pub progress: Option<f32>,
    /// Accent color hex (e.g. "#0A84FF") for subtle glows/rings.
    pub accent_color: Option<String>,
    /// Expanded title & subtitle.
    pub title: String,
    pub subtitle: Option<String>,
    /// Interactive buttons shown in expanded mode (capped at 3 for Apple-clean UX).
    pub actions: Vec<ActivityAction>,
    pub updated_at: DateTime<Utc>,
    pub expires_at: Option<DateTime<Utc>>,
}

/// Snapshot emitted to the UI renderer whenever Notch state changes.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotchSnapshot {
    pub mode: NotchDisplayMode,
    pub primary: Option<LiveActivity>,
    pub secondary_bubble: Option<LiveActivity>,
    pub stack: Vec<LiveActivity>,
    pub active_index: usize,
    pub physics: SpringPhysics,
}

/// In-memory orchestrator for Isla's Dynamic Notch.
#[derive(Debug, Default)]
pub struct NotchEngine {
    activities: Vec<LiveActivity>,
    expanded: bool,
    active_index: usize,
    physics: SpringPhysics,
}

impl NotchEngine {
    pub fn new(physics: SpringPhysics) -> Self {
        Self {
            activities: Vec::new(),
            expanded: false,
            active_index: 0,
            physics,
        }
    }

    /// Inserts or updates a Live Activity and keeps activities sorted by priority & recency.
    pub fn upsert(&mut self, mut activity: LiveActivity) {
        activity.actions.truncate(3);
        if let Some(existing) = self.activities.iter_mut().find(|a| a.id == activity.id) {
            *existing = activity;
        } else {
            self.activities.push(activity);
        }
        self.sort_activities();
    }

    pub fn remove(&mut self, id: Uuid) -> bool {
        let before = self.activities.len();
        self.activities.retain(|a| a.id != id);
        if self.active_index >= self.activities.len() && !self.activities.is_empty() {
            self.active_index = self.activities.len() - 1;
        }
        if self.activities.is_empty() {
            self.expanded = false;
            self.active_index = 0;
        }
        self.activities.len() != before
    }

    pub fn set_expanded(&mut self, expanded: bool) {
        self.expanded = expanded && !self.activities.is_empty();
    }

    /// Cycles the active card in Now Bar mode (e.g. mouse wheel or swipe).
    pub fn cycle_next(&mut self) {
        if !self.activities.is_empty() {
            self.active_index = (self.active_index + 1) % self.activities.len();
        }
    }

    pub fn prune_expired(&mut self, now: DateTime<Utc>) -> usize {
        let before = self.activities.len();
        self.activities
            .retain(|a| a.expires_at.map(|exp| exp > now).unwrap_or(true));
        if self.activities.is_empty() {
            self.expanded = false;
            self.active_index = 0;
        }
        before - self.activities.len()
    }

    pub fn snapshot(&self) -> NotchSnapshot {
        let mode = if self.activities.is_empty() {
            NotchDisplayMode::Idle
        } else if self.expanded {
            NotchDisplayMode::Expanded
        } else {
            match self.activities.len() {
                1 => NotchDisplayMode::Compact,
                2 => NotchDisplayMode::JellySplit,
                _ => NotchDisplayMode::NowBarStack,
            }
        };

        let primary = self.activities.get(self.active_index).cloned();
        let secondary_bubble = if self.activities.len() >= 2 {
            let next_idx = (self.active_index + 1) % self.activities.len();
            self.activities.get(next_idx).cloned()
        } else {
            None
        };

        NotchSnapshot {
            mode,
            primary,
            secondary_bubble,
            stack: self.activities.clone(),
            active_index: self.active_index,
            physics: self.physics,
        }
    }

    fn sort_activities(&mut self) {
        self.activities.sort_by(|a, b| {
            b.priority
                .cmp(&a.priority)
                .then_with(|| b.updated_at.cmp(&a.updated_at))
        });
    }
}
