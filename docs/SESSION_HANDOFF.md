# iSla — Compact Session Handoff (Phase 1 Complete → Phase 2 Mini-Apps)

> Read this file first in any new conversation to restore 100% project context with minimal tokens.

## 1. Project Identity & Environment
- **App Name:** `iSla` — Ultra-lightweight MIT open-source **Dynamic Notch**, **System HUDs**, **Live Activities**, **BYO-AI**, and **macOS-inspired Mini-Apps Suite** built with **Rust + Tauri v2 + SolidJS**.
- **Local Repo:** `C:\Users\thien\Downloads\luuvaodrive\PROJECT\isla`
- **GitHub Remote:** `https://github.com/Thien-Daniel/isla` (keep **Private** until the user explicitly says `"mở public"`).
- **Local Toolchain Note:** Rust (`cargo`/`rustc`) and `node` are **NOT** installed locally on the user's PC. `git` and `gh` CLI **ARE** installed & authenticated as `Thien-Daniel`.
- **Build & Delivery Workflow:**
  1. Edit files locally → `git add` → `git commit` → `git push origin main`.
  2. Watch `.github/workflows/build.yml` via `gh run watch <runId> --exit-status`.
  3. Stop running `isla-desktop`/`iSla`, clean `target\ci-release\`, download artifact `isla-windows-installer` via `gh run download <runId> -n isla-windows-installer -D "C:\Users\thien\Downloads\luuvaodrive\PROJECT\isla\target\ci-release"`.
  4. Copy `isla-desktop.exe` → `iSla.exe` inside `target\ci-release\` so Finder shows the fresh icon cleanly.
- **User's OS Environment:** Windows 11 (26H2) running **WacOS** (`WacOSShell`, `WacOSFinder`).
- **Global Exit Hotkey:** `Ctrl + Alt + Shift + F11`.

## 2. Hard Rules & Constraints
1. **Language & Style:** Always reply in **Vietnamese**, concise, with clickable `file:///` forward-slash links for all referenced local files.
2. **Strict 1:1 UI Design:** Never invent/guess UI layouts — implement **1:1** strictly from the user's uploaded Figma mockups & descriptions. All Phase 1 specs are archived in `design/phase1-notch/`.
3. **Clean-Room MIT Only (WacOS License):** `https://github.com/Thien-Daniel/WacOS` uses a restrictive Source-Available license prohibiting copying/reusing source code or assets. Every line of code and asset in `iSla` MUST be 100% original clean-room MIT.
4. **Security:** Zero hardcoded secrets/API keys in Git; store OAuth tokens & BYO-AI keys strictly in Windows Credential Manager (`crates/isla-auth`); Google Sync must use OAuth 2.0 PKCE in system browser for 2FA compatibility.

## 3. Completed Architecture (Latest Commit: `e5f9b79`)
- **Rust Backend (`crates/isla-os/src/`):**
  - `windows_media.rs`: Native Windows SMTC (`GlobalSystemMediaTransportControlsSessionManager`) + MTA `spawn_blocking` media controls (`Play/Pause`, `Next`, `Previous`, `Seek` + `SendInput` fallback).
  - `windows_bluetooth.rs`: True-connected Bluetooth audio & battery % (`0..100%`) combining parent `BTHENUM\DEV_` `DEVPKEY_Device_IsConnected == true` + active render `SWD\MMDEVAPI\{0.0.0.00000000}.*` + HFP `{0000111E-...}` battery.
  - `windows_privacy.rs`: Live Mic (CoreAudio `eCapture` `AudioSessionStateActive`), Camera (PnP `DEVPKEY_Device_PowerData` `PowerDeviceD0`), Location (Sensor `D0` + Registry fallback).
  - `windows_meeting.rs`: Live Desktop & Browser meeting detection (Zoom, Discord, Google Meet, Teams, Zalo, Messenger, Slack) including **background browser tabs via Windows UI Automation (`IUIAutomation` `UIA_TabControlTypeId` → `UIA_TabItemControlTypeId`)**, auto tab-select via `IUIAutomationSelectionItemPattern::Select()`, real CoreAudio mic mute toggle, `Win+Ctrl+V` audio output picker, camera & hangup shortcuts.
  - `windows_hud.rs`: Master Volume & Mute (`IAudioEndpointVolume`), Laptop Display Brightness (`\\.\LCD` IOCTL), format-aware Clipboard Copy inspector (`Text` truncated with `...`, italic *Hình ảnh* / *Tệp tin* / *Âm thanh*).
  - `windows_keyboard.rs`: 28Hz watcher for **CapsLock** (`VK_CAPITAL`), **Input Language** (`GetKeyboardLayout` on same foreground HWND), and **Arrow Keys** (`VK_LEFT/UP/DOWN/RIGHT`) + real toggle/switch senders.
  - `windows_network.rs`: Airplane Mode (`HKLM\...\SystemRadioState`) + Wi-Fi/Internet & live SSID (`INetworkListManager`) + `ms-settings:` launcher.
  - `windows_power.rs`: Laptop Battery & Charging status (`GetSystemPowerStatus`).
  - `windows_overlay.rs`: Stealth overlay (`WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST`, strips `WS_EX_APPWINDOW`, empty title `""`, hidden owner HWND, `ITaskbarList::DeleteTab`, 40Hz DPI-aware `GetCursorPos` hit-testing, `Win+D` recovery, fullscreen video/presentation `SW_HIDE` auto-hide with WacOS/Windows shell exclusion).
- **Desktop Shell (`apps/desktop/src-tauri/`):**
  - `src/lib.rs`: Tauri v2 setup, async `open_mini_app` routing via window labels (`mini-*`), `hide_on_fullscreen` toggle, all live OS/HUD/meeting/keyboard pollers & commands.
  - `tauri.conf.json` & `icons/icon.ico`: 6-layer DIB+PNG `icon.ico` + `bundle.windows.nsis.installerIcon`.
- **Frontend (`apps/desktop/ui/src/`):**
  - `notch/NotchShell.tsx`, `notch/icons.tsx`, `notch/notch.css`, `styles/tokens.css`: Complete Phase 1 Dynamic Notch with Jelly Goo left/right bubbles, unified return-to-pill / bubble-absorb choreography, seamless in-place switching across all `356×74` HUDs (`Volume`, `Brightness`, `SilentMode`, `CapLock`, `Language`, `Arrow Keys`), 1:1 `Playdeck`, `Connected` (3D AirPods PNG + vector compact SVG + SVG dead-centered `BatteryRing`), `Call Card` (left-bubble & center bloom), `Timer Dial` (SVG horizontal directional motion blur + Apple `BlurMorphDigits`), `Running Timer` (center & right-bubble bloom), `Airplane Mode` & `Wi-Fi` cards, `Charging` & `Low Battery` cards, and Right-Click App Launcher.
  - `mini-apps/MiniAppPlaceholder.tsx` & `mini-apps.css`: Working clean-room MIT placeholders for 6 mini-apps (`Calculator`, `Weather`, `Notes`, `Reminders`, `Calendar`, `Settings` with working `Hide in Fullscreen` toggle).

## 4. Next Up (Phase 2 & 3)
- **Phase 2 (Immediate Next):** User is gathering/creating the latest designs for the **Mini-Apps** (`Calculator`, `Weather`, `Notes`, `Reminders`, `Calendar`, `Settings`, `Launcher Icons`, plus optional `iSla AI Assistant`, `Clipboard History`, `Drop Shelf`) — implement each app **1:1** as designs arrive!
- **Phase 3:** Google OAuth 2.0 PKCE + 2FA sync (Calendar, Notes/Drive, Tasks), BYO-AI Assistant (`✦`), and 3rd-party Open Live Activity API SDK.
