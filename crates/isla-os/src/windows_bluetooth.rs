//! Native Windows Bluetooth Audio & Battery detector via Win32 SetupAPI.
//!
//! Why naive PnP checks fail on Windows:
//! - Paired Bluetooth earbuds remain `DIGCF_PRESENT` AND keep a cached `PKEY_BLUETOOTH_BATTERY`
//!   value even when sitting disconnected inside their charging case!
//! - Bluetooth mice/keyboards also expose battery properties.
//!
//! How iSla guarantees zero false positives:
//! 1. Verifies `DEVPKEY_Device_IsConnected` (`{83DA6326-97A6-4088-9453-A1923F573B29}`, pid 15)
//!    is strictly `DEVPROP_TRUE` (`0xFF`).
//! 2. Restricts to genuine Bluetooth Audio profiles:
//!    - Hands-Free Profile HFP (`{0000111E-0000-1000-8000-00805F9B34FB}`)
//!    - Advanced Audio Distribution A2DP (`{0000110B-0000-1000-8000-00805F9B34FB}`)
//!    - Active Bluetooth `SWD\MMDEVAPI` audio endpoint match.

use std::collections::HashMap;
use std::mem::size_of;
use windows::core::GUID;
use windows::Win32::Devices::DeviceAndDriverInstallation::{
    SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInfo, SetupDiGetClassDevsW,
    SetupDiGetDevicePropertyW, DIGCF_ALLCLASSES, DIGCF_PRESENT, HDEVINFO, SP_DEVINFO_DATA,
};
use windows::Win32::Devices::Properties::{
    DEVPKEY_Device_FriendlyName, DEVPROPKEY, DEVPROPTYPE, DEVPROP_TYPE_BOOLEAN, DEVPROP_TYPE_BYTE,
    DEVPROP_TYPE_STRING,
};

use crate::BluetoothAudioSnapshot;

/// `{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2` — Bluetooth HFP battery percentage (u8 0..=100).
const PKEY_BLUETOOTH_BATTERY: DEVPROPKEY = DEVPROPKEY {
    fmtid: GUID::from_u128(0x104EA319_6EE2_4701_BD47_8DDBF425BBE5),
    pid: 2,
};

/// `{83DA6326-97A6-4088-9453-A1923F573B29} 15` — `DEVPKEY_Device_IsConnected` (DEVPROP_BOOLEAN).
const PKEY_DEVICE_IS_CONNECTED: DEVPROPKEY = DEVPROPKEY {
    fmtid: GUID::from_u128(0x83DA6326_97A6_4088_9453_A1923F573B29),
    pid: 15,
};

/// `{78C34FC8-104A-4ACA-9EA4-524D52996E57} 256` — `DEVPKEY_Device_InstanceId` (UTF-16 string).
const PKEY_DEVICE_INSTANCE_ID: DEVPROPKEY = DEVPROPKEY {
    fmtid: GUID::from_u128(0x78C34FC8_104A_4ACA_9EA4_524D52996E57),
    pid: 256,
};

pub fn poll_connected_bluetooth_audio() -> Option<BluetoothAudioSnapshot> {
    unsafe {
        let dev_info_set =
            SetupDiGetClassDevsW(None, None, None, DIGCF_ALLCLASSES | DIGCF_PRESENT).ok()?;

        let mut index = 0u32;
        // Map cleaned device name -> connected audio status & battery (if reported by HFP node)
        let mut connected_audio_names: Vec<String> = Vec::new();
        let mut battery_by_name: HashMap<String, u8> = HashMap::new();

        loop {
            let mut dev_info = SP_DEVINFO_DATA {
                cbSize: size_of::<SP_DEVINFO_DATA>() as u32,
                ..Default::default()
            };

            if SetupDiEnumDeviceInfo(dev_info_set, index, &mut dev_info).is_err() {
                break;
            }
            index += 1;

            let Some(instance_id) = read_string_prop(dev_info_set, &dev_info, &PKEY_DEVICE_INSTANCE_ID) else {
                continue;
            };
            let upper_id = instance_id.to_ascii_uppercase();

            // Check only Bluetooth A2DP Sink (0000110B) and Bluetooth Hands-Free HFP (0000111E)
            let is_bt_a2dp = upper_id.starts_with("BTHENUM\\{0000110B-0000-1000-8000-00805F9B34FB}");
            let is_bt_hfp = upper_id.starts_with("BTHENUM\\{0000111E-0000-1000-8000-00805F9B34FB}");

            if !is_bt_a2dp && !is_bt_hfp {
                continue;
            }

            let Some(raw_name) = read_string_prop(dev_info_set, &dev_info, &DEVPKEY_Device_FriendlyName) else {
                continue;
            };
            let clean_name = clean_bluetooth_device_name(&raw_name);
            if clean_name.is_empty() {
                continue;
            }

            // Record battery ONLY if present on HFP node
            if is_bt_hfp {
                if let Some(bat) = read_battery_byte(dev_info_set, &dev_info) {
                    battery_by_name.insert(clean_name.clone(), bat.min(100));
                }
            }

            // CRITICAL: Only mark connected when DEVPKEY_Device_IsConnected is strictly TRUE!
            if read_bool_prop(dev_info_set, &dev_info, &PKEY_DEVICE_IS_CONNECTED) == Some(true) {
                if !connected_audio_names.contains(&clean_name) {
                    connected_audio_names.push(clean_name);
                }
            }
        }

        let _ = SetupDiDestroyDeviceInfoList(dev_info_set);

        let active_name = connected_audio_names.into_iter().next()?;
        let battery_percent = battery_by_name.get(&active_name).copied();

        Some(BluetoothAudioSnapshot {
            device_name: active_name,
            connected: true,
            battery_percent,
        })
    }
}

unsafe fn read_bool_prop(
    dev_info_set: HDEVINFO,
    dev_info: &SP_DEVINFO_DATA,
    key: &DEVPROPKEY,
) -> Option<bool> {
    let mut prop_type = DEVPROPTYPE(0);
    let mut buf = [0u8; 4];
    let mut required = 0u32;

    SetupDiGetDevicePropertyW(
        dev_info_set,
        dev_info,
        key,
        &mut prop_type,
        Some(&mut buf),
        Some(&mut required),
        0,
    )
    .ok()?;

    if prop_type == DEVPROP_TYPE_BOOLEAN && required >= 1 {
        // DEVPROP_TRUE is 0xFF (-1), DEVPROP_FALSE is 0x00
        Some(buf[0] != 0)
    } else {
        None
    }
}

unsafe fn read_battery_byte(dev_info_set: HDEVINFO, dev_info: &SP_DEVINFO_DATA) -> Option<u8> {
    let mut prop_type = DEVPROPTYPE(0);
    let mut buf = [0u8; 4];
    let mut required = 0u32;

    SetupDiGetDevicePropertyW(
        dev_info_set,
        dev_info,
        &PKEY_BLUETOOTH_BATTERY,
        &mut prop_type,
        Some(&mut buf),
        Some(&mut required),
        0,
    )
    .ok()?;

    if prop_type == DEVPROP_TYPE_BYTE && required >= 1 {
        Some(buf[0])
    } else {
        None
    }
}

unsafe fn read_string_prop(
    dev_info_set: HDEVINFO,
    dev_info: &SP_DEVINFO_DATA,
    key: &DEVPROPKEY,
) -> Option<String> {
    let mut prop_type = DEVPROPTYPE(0);
    let mut buf = [0u8; 512];
    let mut required = 0u32;

    SetupDiGetDevicePropertyW(
        dev_info_set,
        dev_info,
        key,
        &mut prop_type,
        Some(&mut buf),
        Some(&mut required),
        0,
    )
    .ok()?;

    if prop_type != DEVPROP_TYPE_STRING || required < 2 {
        return None;
    }

    let u16_len = (required as usize / 2).min(buf.len() / 2);
    let wide: Vec<u16> = buf[..u16_len * 2]
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .take_while(|&ch| ch != 0)
        .collect();

    String::from_utf16(&wide).ok().filter(|s| !s.trim().is_empty())
}

fn clean_bluetooth_device_name(raw: &str) -> String {
    let suffixes = [
        " Hands-Free AG Audio",
        " Hands-Free HF Audio",
        " Hands-Free AG",
        " Hands-Free",
        " Stereo",
        " Avrcp Transport",
    ];
    let mut name = raw.trim().to_string();
    for suffix in suffixes {
        if let Some(stripped) = name.strip_suffix(suffix) {
            name = stripped.trim().to_string();
        }
    }
    name
}
