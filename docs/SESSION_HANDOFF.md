# iSla — Compact Session Handoff (Phase 1 & Phase 2 Complete → Phase 3)

> Read this file first in any new conversation to restore 100% project context with minimal tokens.

## 1. Project Identity & Environment
- **App Name:** `iSla` — Ultra-lightweight MIT open-source **Dynamic Notch**, **System HUDs**, **Live Activities**, **Google-Synced Mini-Apps Suite**, and **BYO-AI** built with **Rust + Tauri v2 + SolidJS**.
- **Local Repo:** `C:\Users\thien\Downloads\luuvaodrive\PROJECT\isla`
- **GitHub Remote:** `https://github.com/Thien-Daniel/isla` (keep **Private** until the user explicitly says `"mở public"`).
- **Local Toolchain Note:** Rust (`cargo`/`rustc`) and `node` are **NOT** installed locally on the user's PC. `git` and `gh` CLI **ARE** installed & authenticated as `Thien-Daniel`.
- **Build & Delivery Workflow:**
  1. Edit files locally → `git add` → `git commit` → `git push origin main`.
  2. Watch `.github/workflows/build.yml` via `gh run watch <runId> --exit-status`.
  3. Stop running `isla-desktop`/`iSla`, clean `target\ci-release\`, download flat artifact `isla-windows-installer` (`iSla.exe` & `iSla-Setup.exe` directly at top level!) via `gh run download <runId> -n isla-windows-installer -D "C:\Users\thien\Downloads\luuvaodrive\PROJECT\isla\target\ci-release"`.
  4. Copy `iSla.exe` to **BOTH** `target\ci-release\iSla.exe` AND the **top-level project root** `C:\Users\thien\Downloads\luuvaodrive\PROJECT\isla\iSla.exe` (ignored by `.gitignore`) so the user can double-click immediately at the outermost folder.
- **User's OS Environment:** Windows 11 (26H2) running **WacOS** (`WacOSShell`, `WacOSFinder`).
- **Global Exit Hotkey:** `Ctrl + Alt + Shift + F11`.

## 2. Hard Rules & Constraints
1. **Language & Style:** Always reply in **Vietnamese**, concise, with clickable `file:///` forward-slash links for all referenced local files.
2. **Strict 1:1 UI Design:** Never invent/guess UI layouts — implement **1:1** strictly from the user's uploaded Figma/macOS mockups & descriptions. Traffic lights across ALL mini-apps strictly use `cursor: default !important` (zero arrow/hand cursor flicker).
3. **Clean-Room MIT Only (WacOS License):** `https://github.com/Thien-Daniel/WacOS` uses a restrictive Source-Available license prohibiting copying/reusing source code or assets. Every line of code and asset in `iSla` MUST be 100% original clean-room MIT.
4. **Security:** Zero hardcoded secrets/API keys in Git; store OAuth tokens, Google Desktop Client credentials, & BYO-AI keys strictly in Windows Credential Manager (`crates/isla-auth`); Google Sync must use OAuth 2.0 PKCE in system browser for 2FA compatibility.

## 3. Completed Architecture (Phase 1 + Phase 2 Complete)
- **Rust OS Bridge (`crates/isla-os/src/`):**
  - `windows_media.rs`: Native Windows SMTC + MTA `spawn_blocking` controls (`Play/Pause`, `Next`, `Previous`, `Seek` + `SendInput` fallback).
  - `windows_bluetooth.rs`: True-connected Bluetooth audio & battery % (`0..100%`).
  - `windows_privacy.rs`: Live Mic (CoreAudio), Camera (PnP `D0`), Location sensor dots.
  - `windows_meeting.rs`: Live Desktop & Browser meeting detection (including background tabs via `IUIAutomation`) + CoreAudio mic mute, `Win+Ctrl+V` audio output, camera & hangup.
  - `windows_hud.rs`: Master Volume & Mute (`IAudioEndpointVolume`), LCD Brightness (`\\.\LCD`), format-aware Clipboard Copy inspector.
  - `windows_keyboard.rs`: 28Hz watcher for CapsLock, Input Language (with Win-key-alone / Start Menu suppression), Arrow Keys, and **`Win + Arrow` Window Snap Zone detection** (`GetWindowRect` + `GetMonitorInfoW` + `IsZoomed`/`IsIconic`).
  - `windows_session.rs`: Lightweight 2Hz Lock / Unlock / Wake-from-Sleep watcher (`OpenInputDesktop` + wall-clock jump) triggering **`Welcome to iSla`** bloom HUD.
  - `windows_network.rs` & `windows_power.rs`: Airplane Mode, Wi-Fi SSID, Battery Charging & Low Battery HUDs.
  - `windows_overlay.rs`: Stealth Notch overlay (`WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST`, `Win+D` shield, fullscreen video auto-hide), atomic single-call `set_window_bounds_atomic` (zero resize flicker), per-window `configure_mini_app_hwnd` (unique `PKEY_AppUserModel_ID` + display name + `WS_EX_APPWINDOW` for separate Taskbar buttons), and `bring_mini_app_to_front` (reliable foreground activation from `WS_EX_NOACTIVATE` Notch).
- **Auth & Sync (`crates/isla-auth/src/lib.rs`):**
  - Full RFC 7636 Google OAuth 2.0 PKCE loopback (`127.0.0.1:0` + system browser `rundll32 url.dll,FileProtocolHandler`), automatic refresh-token renewal, base64 inline Google Avatar fetch, Windows Credential Manager (`keyring`) storage, and `sync_google_workspace_data()` (Profile + Google Calendar events + Google Tasks).
- **Desktop Shell (`apps/desktop/src-tauri/`):**
  - `src/lib.rs`: Tauri v2 shell, async `open_mini_app` with separate AUMID + procedural 32×32 per-app RGBA taskbar icons + immediate front focus, `resize_mini_window`, Google OAuth/Sync commands, `trigger_welcome_hud`, `open_external_url`, and all live OS pollers.
  - `.github/workflows/build.yml`: Flat `dist-release/` upload putting `iSla.exe` & `iSla-Setup.exe` directly at top level.
- **Frontend (`apps/desktop/ui/src/`):**
  - `notch/NotchShell.tsx`, `notch/AppIcons.tsx`, `notch/icons.tsx`, `notch/notch.css`, `styles/tokens.css`: Complete Dynamic Notch + 7 1:1 squircle app icons (realtime Clock, Weather, Calendar), `Win+Arrow` Window Snap icons, and `Welcome to iSla` startup/unlock/lock bloom pill.
  - `mini-apps/calculator/`: 1:1 Liquid Glass Calculator (Basic, Scientific, 64-bit Programmer, 12-category Unit Converter, RPN stack, flicker-free left History Sidebar with collapse button in sidebar top-right, physical `e.code` Vietnamese/Numpad keyboard input).
  - `mini-apps/weather/`: 1:1 macOS Weather with 7 time-of-day themes + live weather overlays, AQI, Wind Compass, Moon Phase, UV, 7-day bars, source attribution footer, and multi-provider switching (*Open-Meteo*, *wttr.in*, *OpenWeatherMap*, *WeatherAPI.com*).
  - `mini-apps/notes/`: 1:1 3-column Liquid Glass Notes (iCloud folders, gold active card, search, trash recovery).
  - `mini-apps/reminders/`: 1:1 Dark Reminders (5 Smart Lists, custom lists, inline `Enter` entry, flags/today scheduling).
  - `mini-apps/calendar/`: 1:1 Dark Calendar (`Ngày / Tuần / Tháng / Năm`, live red time bar, Vietnamese holidays, event modal).
  - `mini-apps/settings/`: 1:1 macOS System Settings (scrollable content pane, search filter, `‹ | ›` history, Google OAuth 2.0 PKCE Sign-In + JSON import + live Sync Now + Avatar/Name card, live Audio/Brightness sliders, Weather sources, `Welcome to iSla` preview, Quit).

## 4. Next Up (Phase 3)
- Two-way Google Drive `appDataFolder` Notes sync + Calendar/Tasks push-back (create/edit/delete synced to Google).
- BYO-AI Assistant (`✦`) quick popover directly in Notch (Gemini / OpenAI / Anthropic / Ollama with keys stored strictly in Windows Credential Manager).
- 3rd-party Open Live Activity API (`isla-ipc` + `isla-sdk`) with permission prompt UI.
- Polish & public open-source release when user explicitly says `"mở public"`.
