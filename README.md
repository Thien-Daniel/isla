<div align="center">
  <img src="design/brand/isla-logo.png" alt="iSla Icon" width="116" />
  <br />
</div>

# iSla

> Ultra-lightweight, MIT open-source **Dynamic Notch**, **System HUDs**, **Live Activities**, **Google-Synced Mini-Apps Suite**, and **BYO-AI** powered by **Rust + Tauri v2 + SolidJS**.

---

## Highlights

- **1:1 Dynamic Notch & Jelly Goo Physics** — Fluid squish-then-bloom spring choreography with multi-activity split/merge bubbles, stealth Win32 overlay (`Win+D` immune, zero Taskbar/Alt+Tab clutter), automatic hide in fullscreen video & presentations, and **"Welcome to iSla"** greeting on startup, Windows unlock, and lock.
- **Live Activities on Windows:**
  - **Now Playing & Playdeck (SMTC):** Live artwork, 6-bar waveform, seek scrub, Play/Pause/Next/Prev.
  - **Bluetooth Audio & Battery:** True-connected Bluetooth earbuds detection with live battery ring.
  - **Live Meetings & Privacy Dots:** Desktop & background browser tab detection (Zoom, Google Meet, Discord, Teams, Zalo, Messenger, Slack) with hardware CoreAudio Mic Mute, Audio Output picker, and live Camera/Mic/Location dots.
  - **Timer Dial:** Horizontal motion-blur dial + Apple-style Blur Morph digits + background timer bubble.
- **Native System HUDs:** Volume & SilentMode, Laptop LCD Brightness, Clipboard Copy preview, CapsLock, Input Language switch (Win-key-safe), **Arrow Keys + `Win + Arrow` Window Snap Zone icons**, Battery Charging/Low alerts, Airplane Mode & Wi-Fi status.
- **Right-Click Dock with 7 1:1 Squircle App Icons (3 Live Realtime):**
  - **Realtime Analog Clock** (live ticking orange second hand)
  - **Realtime Weather** (sky & sun/moon/cloud/rain updates live with time of day)
  - **Realtime Calendar** (live red weekday & current date)
  - Plus 1:1 **Calculator**, **Notes**, **Reminders**, and **Settings** icons.
- **6 Lazy-Loaded 1:1 macOS-Inspired Mini-Apps (0 MB RAM when closed, separate Taskbar buttons & icons):**
  - **Calculator:** Liquid Glass Basic (`Ctrl+1`), Scientific (`Ctrl+2`), 64-bit Programmer (`Ctrl+3`), 2-way Unit Converter (12 categories), RPN Stack mode (`Ctrl+R`), flicker-free History Sidebar (`Ctrl+H`), and layout-independent keyboard/Numpad input.
  - **Weather:** Dynamic themes across 7 time-of-day phases + live weather overlays, AQI, Hourly Conditions switcher, Wind Compass, Moon Phase, Sunrise/Sunset, UV, 7-day range bars, full **data source attribution**, and multi-provider switching in Settings (*Open-Meteo*, *wttr.in*, *OpenWeatherMap*, *WeatherAPI.com*).
  - **Notes:** 3-column Liquid Glass folders, gold active highlight, search, copy, and Recently Deleted recovery.
  - **Reminders:** 5 Smart Lists (*Hôm nay*, *Đã lên lịch*, *Tất cả*, *Được gắn cờ*, *Đã hoàn tất*), custom lists, inline `Enter` entry.
  - **Calendar:** Full **Day / Week / Month / Year** views, live red current-time bar, Vietnamese holidays, and quick event creation.
  - **System Settings:** macOS Settings layout with live search, navigation history (`‹ | ›`), **Google OAuth 2.0 PKCE Sign-In** (loads real Google Avatar + Display Name, imports Google Cloud JSON, syncs Calendar & Tasks), live Volume/Brightness sliders, and Weather source configuration.
- **Single-Package App & Instant Exit:** Press **`Ctrl + Alt + Shift + F11`** anywhere to cleanly exit iSla.

---

## Quick Start (Windows 10 / 11)

1. Download the latest `isla-windows-installer` build from **GitHub Actions** (or release folder).
2. Double-click **`iSla.exe`** right at the top level of the folder to run portable immediately — or run **`iSla-Setup.exe`** to install.
3. **Right-click** the top Notch pill to open the 7-app launcher; press **`Ctrl + Alt + Shift + F11`** anytime to exit.

---

## Architecture

```text
isla/
├── crates/
│   ├── isla-core/      # Notch state machine, multi-activity queue, spring physics
│   ├── isla-os/        # Native Windows bridge (SMTC, Bluetooth, Privacy, Meetings, HUDs,
│   │                   #   Keyboard/Win+Arrow Snap, Session Lock/Unlock, Win32 Overlay & AUMID)
│   ├── isla-auth/      # Google OAuth 2.0 PKCE loopback + Windows Credential Manager + Sync
│   ├── isla-ipc/       # Localhost/Named-Pipe Open Live Activity API + permission gate
│   ├── isla-db/        # Local-first storage layer
│   └── isla-sdk/       # Public lightweight Rust SDK for 3rd-party Live Activities
├── apps/
│   └── desktop/        # Tauri v2 unified shell + Lazy-Loaded SolidJS UI & 6 Mini-Apps
├── schemas/            # Official JSON Schema for 3rd-party Live Activities
├── examples/           # Zero-dependency JS, Python, and Rust handoff starters
├── design/             # Phase 1–2 design specs & brand assets
└── docs/               # Session Handoff & Developer Handoff guides
```

---

## Roadmap

- [x] **Phase 0:** Monorepo skeleton, security baseline, clean-room MIT architecture
- [x] **Phase 1:** 1:1 Dynamic Notch, Jelly Goo physics, SMTC Playdeck, Bluetooth Battery, Privacy Dots, Live Meetings (incl. background browser tabs), Timer Dial, and full System HUDs
- [x] **Phase 2:** 1:1 Mini-Apps Suite (Calculator, Weather w/ time-of-day themes & configurable sources, Notes, Reminders, Calendar 4-view, macOS System Settings), 7 1:1 Squircle Icons (3 realtime), `Win + Arrow` Window Snap HUD, `Welcome to iSla` startup/lock/unlock greeting, separate per-app Taskbar tabs & icons, and Google OAuth 2.0 PKCE Sign-In + Calendar/Tasks sync
- [ ] **Phase 3:** Two-way Google Drive `appDataFolder` Notes sync, BYO-AI Assistant (`✦`) in Notch, and 3rd-party Open Live Activity API (`isla-sdk`) release

---

## Security & Privacy

- **Zero hardcoded secrets:** Never commit `.env` or OAuth JSON files (ignored via `.gitignore`).
- **OS Keyring Vault:** Google OAuth tokens and optional Desktop Client credentials are stored strictly in **Windows Credential Manager** (`crates/isla-auth`), never plaintext JSON.
- **2FA / Passkey Native:** Google Sign-In uses system browser OAuth 2.0 PKCE (`127.0.0.1` loopback), supporting Google 2FA and hardware passkeys natively.
- **100% Clean-Room MIT:** Original source code and vector assets throughout the repository.
