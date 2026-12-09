//! Lightweight Windows Lock / Unlock / Wake-from-Sleep session detector (zero hooks).
//!
//! Uses `OpenInputDesktop` (which fails with access denied while the secure `Winlogon` lock
//! screen is active) plus wall-clock jump detection for Sleep/Hibernate wakeups so the Dynamic
//! Notch can gracefully display **"Welcome to iSla"** on lock, unlock, and resume!

use std::time::{Instant, SystemTime};
use windows::Win32::System::StationsAndDesktops::{
    CloseDesktop, OpenInputDesktop, DESKTOP_ACCESS_FLAGS, DESKTOP_CONTROL_FLAGS,
};

const DESKTOP_READOBJECTS_FLAG: DESKTOP_ACCESS_FLAGS = DESKTOP_ACCESS_FLAGS(0x0001);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionTransition {
    Locked,
    Unlocked,
}

#[derive(Debug)]
pub struct SessionStatePoller {
    initialized: bool,
    was_locked: bool,
    last_instant: Instant,
    last_wall: SystemTime,
}

impl Default for SessionStatePoller {
    fn default() -> Self {
        Self {
            initialized: false,
            was_locked: false,
            last_instant: Instant::now(),
            last_wall: SystemTime::now(),
        }
    }
}

fn is_workstation_locked() -> bool {
    unsafe {
        match OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_READOBJECTS_FLAG) {
            Ok(hdesk) => {
                let _ = CloseDesktop(hdesk);
                false
            }
            Err(_) => true,
        }
    }
}

impl SessionStatePoller {
    /// Poll at ~2Hz to detect lock (`Win+L`), unlock, or resume from sleep.
    pub fn poll(&mut self) -> Option<SessionTransition> {
        let locked = is_workstation_locked();
        let now_inst = Instant::now();
        let now_wall = SystemTime::now();

        if !self.initialized {
            self.initialized = true;
            self.was_locked = locked;
            self.last_instant = now_inst;
            self.last_wall = now_wall;
            return None;
        }

        // Detect wake from sleep/hibernate when wall clock jumped >12s ahead of monotonic delta
        let mono_secs = now_inst.saturating_duration_since(self.last_instant).as_secs();
        let wall_secs = now_wall
            .duration_since(self.last_wall)
            .map(|d| d.as_secs())
            .unwrap_or(mono_secs);
        let woke_from_sleep = wall_secs > mono_secs.saturating_add(12);

        self.last_instant = now_inst;
        self.last_wall = now_wall;

        if locked != self.was_locked {
            self.was_locked = locked;
            return Some(if locked {
                SessionTransition::Locked
            } else {
                SessionTransition::Unlocked
            });
        }

        if woke_from_sleep && !locked {
            return Some(SessionTransition::Unlocked);
        }

        None
    }
}
