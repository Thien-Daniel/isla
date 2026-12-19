//! Real-time Windows Airplane Mode & Wi-Fi / Network Status detector (<0.2ms, zero child processes).
//!
//! - **Airplane Mode:** Reads `HKLM\SYSTEM\CurrentControlSet\Control\RadioManagement\SystemRadioState`
//!   (`(Default)` DWORD == `1` means Airplane Mode ON, `0` means OFF).
//! - **Wi-Fi / Internet Status & Network Name (SSID):** Queries Windows COM `INetworkListManager`
//!   (`NLM_ENUM_NETWORK_CONNECTED`) for real-time connectivity + active network name (e.g. Wi-Fi SSID
//!   or Ethernet name).
//! - **Open Windows Settings:** Launches `ms-settings:network-airplanemode` or `ms-settings:network-wifi`
//!   directly via `ShellExecuteW`.

use windows::core::HSTRING;
use windows::Win32::Networking::NetworkListManager::{
    INetworkListManager, NetworkListManager, NLM_ENUM_NETWORK_CONNECTED,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use winreg::enums::HKEY_LOCAL_MACHINE;
use winreg::RegKey;

use crate::{NetworkStatusSnapshot, OsBridgeError};

pub fn poll_network_status() -> NetworkStatusSnapshot {
    let airplane_mode = read_airplane_mode();
    let (connected, has_internet, network_name) = read_nlm_connectivity();

    NetworkStatusSnapshot {
        airplane_mode,
        connected,
        has_internet,
        network_name,
    }
}

fn read_airplane_mode() -> bool {
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let Ok(key) = hklm.open_subkey(r"SYSTEM\CurrentControlSet\Control\RadioManagement\SystemRadioState")
    else {
        return false;
    };
    let val: u32 = key.get_value("").unwrap_or(0);
    val == 1
}

fn read_nlm_connectivity() -> (bool, bool, Option<String>) {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(nlm) =
            CoCreateInstance::<_, INetworkListManager>(&NetworkListManager, None, CLSCTX_ALL)
        else {
            return (true, true, None);
        };

        let connected = nlm
            .IsConnected()
            .map(|vb| vb.as_bool())
            .unwrap_or(false);
        let has_internet = nlm
            .IsConnectedToInternet()
            .map(|vb| vb.as_bool())
            .unwrap_or(false);

        let mut network_name: Option<String> = None;
        if connected {
            if let Ok(enum_nets) = nlm.GetNetworks(NLM_ENUM_NETWORK_CONNECTED) {
                let mut arr = [None];
                let mut fetched = 0u32;
                if enum_nets.Next(&mut arr, Some(&mut fetched)).is_ok() && fetched > 0 {
                    if let Some(net) = arr[0].take() {
                        if let Ok(bstr) = net.GetName() {
                            let s = bstr.to_string().trim().to_string();
                            if !s.is_empty() {
                                network_name = Some(s);
                            }
                        }
                    }
                }
            }
        }

        (connected, has_internet, network_name)
    }
}

/// Opens a sanctioned Windows Settings URI (`ms-settings:network-wifi` or `ms-settings:network-airplanemode`).
pub fn open_windows_settings(target: &str) -> Result<(), OsBridgeError> {
    let uri = match target {
        "airplane" => "ms-settings:network-airplanemode",
        "wifi" => "ms-settings:network-wifi",
        "network" => "ms-settings:network-status",
        "bluetooth" => "ms-settings:bluetooth",
        "sound" => "ms-settings:sound",
        _ => "ms-settings:network",
    };

    unsafe {
        let op = HSTRING::from("open");
        let file = HSTRING::from(uri);
        ShellExecuteW(None, &op, &file, None, None, SW_SHOWNORMAL);
    }
    Ok(())
}

/// Opens a validated `https://` URL using Win32 `ShellExecuteW` directly (never spawning `cmd.exe`
/// or `rundll32`). Rejects control chars, whitespace, and quotes to prevent argument injection.
pub fn open_https_url(url: &str) -> Result<(), OsBridgeError> {
    if !url.starts_with("https://")
        || url.len() > 2048
        || url.chars().any(|c| c.is_control() || c.is_whitespace() || c == '"' || c == '\'')
    {
        return Err(OsBridgeError::MediaCommandFailed(
            "URL không hợp lệ hoặc không an toàn.".to_string(),
        ));
    }
    unsafe {
        let op = HSTRING::from("open");
        let file = HSTRING::from(url);
        ShellExecuteW(None, &op, &file, None, None, SW_SHOWNORMAL);
    }
    Ok(())
}
