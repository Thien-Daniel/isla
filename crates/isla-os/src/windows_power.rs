//! Native Windows Battery & Charging status monitor (<0.02ms via `GetSystemPowerStatus`).

use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};

use crate::BatteryStatusSnapshot;

pub fn poll_battery_status() -> BatteryStatusSnapshot {
    unsafe {
        let mut status = SYSTEM_POWER_STATUS::default();
        if GetSystemPowerStatus(&mut status).is_err() {
            return BatteryStatusSnapshot::default();
        }

        // BatteryFlag 128 = No system battery; BatteryLifePercent 255 = Unknown
        let no_battery = (status.BatteryFlag & 128) != 0 || status.BatteryLifePercent == 255;
        if no_battery {
            return BatteryStatusSnapshot {
                has_battery: false,
                percent: 100,
                is_charging: false,
            };
        }

        let is_charging = status.ACLineStatus == 1 || (status.BatteryFlag & 8) != 0;
        let percent = status.BatteryLifePercent.min(100);

        BatteryStatusSnapshot {
            has_battery: true,
            percent,
            is_charging,
        }
    }
}
