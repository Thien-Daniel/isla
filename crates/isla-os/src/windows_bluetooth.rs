//! Native Windows Bluetooth Audio & Battery detector via Win32 SetupAPI.
//!
//! Reads the standard Windows Bluetooth Hands-Free battery property key
//! (`{104EA319-6EE2-4701-BD47-8DDBF425BBE5}`, pid 2) directly from currently present
//! PnP devices — ultra-fast (<2ms), zero PowerShell subprocess overhead.

use std::mem::size_of;
use windows::core::GUID;
use windows::Win32::Devices::DeviceAndDriverInstallation::{
    SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInfo, SetupDiGetClassDevsW,
    SetupDiGetDevicePropertyW, DIGCF_ALLCLASSES, DIGCF_PRESENT, SP_DEVINFO_DATA,
};
use windows::Win32::Devices::Properties::{
    DEVPKEY_Device_FriendlyName, DEVPROPKEY, DEVPROPTYPE, DEVPROP_TYPE_BYTE, DEVPROP_TYPE_STRING,
};

use crate::BluetoothAudioSnapshot;

/// Windows Bluetooth Hands-Free battery level property key:
/// `{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2` (returns u8 percentage 0..=100).
const PKEY_BLUETOOTH_BATTERY: DEVPROPKEY = DEVPROPKEY {
    fmtid: GUID::from_u128(0x104EA319_6EE2_4701_BD47_8DDBF425BBE5),
    pid: 2,
};

pub fn poll_connected_bluetooth_audio() -> Option<BluetoothAudioSnapshot> {
    unsafe {
        let dev_info_set =
            SetupDiGetClassDevsW(None, None, None, DIGCF_ALLCLASSES | DIGCF_PRESENT).ok()?;

        let mut index = 0u32;
        let mut found: Option<BluetoothAudioSnapshot> = None;

        loop {
            let mut dev_info = SP_DEVINFO_DATA {
                cbSize: size_of::<SP_DEVINFO_DATA>() as u32,
                ..Default::default()
            };

            if SetupDiEnumDeviceInfo(dev_info_set, index, &mut dev_info).is_err() {
                break;
            }
            index += 1;

            if let Some(battery) = read_battery_byte(dev_info_set, &dev_info) {
                let raw_name = read_friendly_name(dev_info_set, &dev_info)
                    .unwrap_or_else(|| "Bluetooth Audio".to_string());
                let clean_name = clean_bluetooth_device_name(&raw_name);

                found = Some(BluetoothAudioSnapshot {
                    device_name: clean_name,
                    connected: true,
                    battery_percent: Some(battery.min(100)),
                });
                break;
            }
        }

        let _ = SetupDiDestroyDeviceInfoList(dev_info_set);
        found
    }
}

unsafe fn read_battery_byte(
    dev_info_set: windows::Win32::Devices::DeviceAndDriverInstallation::HDEVINFO,
    dev_info: &SP_DEVINFO_DATA,
) -> Option<u8> {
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

unsafe fn read_friendly_name(
    dev_info_set: windows::Win32::Devices::DeviceAndDriverInstallation::HDEVINFO,
    dev_info: &SP_DEVINFO_DATA,
) -> Option<String> {
    let mut prop_type = DEVPROPTYPE(0);
    let mut buf = [0u8; 512];
    let mut required = 0u32;

    SetupDiGetDevicePropertyW(
        dev_info_set,
        dev_info,
        &DEVPKEY_Device_FriendlyName,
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
