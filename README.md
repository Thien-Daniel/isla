# Isla

> Ultra-lightweight, open-source **Dynamic Notch**, **Now Bar**, and **Apple-inspired mini-apps suite** powered by **Rust**.

## Highlights

- **1:1 Dynamic Notch & Jelly Physics** — Fluid spring & metaball split/merge animations supporting 2–3 concurrent Live Activities (Dynamic Island + Now Bar style).
- **Open 3rd-Party Live Activity API (`isla-sdk`)** — Any external app (Rust, Python, JS, CLI, VS Code, OBS...) can push live activities into Isla over permission-gated Local IPC (`127.0.0.1` / Named Pipe).
- **Apple-Inspired Mini-Apps (Lazy-Loaded for Minimal RAM):**
  - *Google Synced (OAuth 2.0 PKCE + Native 2FA):* Calendar, Notes (`appDataFolder`), Reminders.
  - *Offline / Keyless Utilities:* Calculator (`rust_decimal`), Weather (Open-Meteo, no API key required), Settings.
- **Single-Package App & Instant Exit:** Runs as one unified desktop app; press **`Ctrl + Alt + Shift + F11`** anywhere to cleanly shut down all hooks, IPC servers, and windows.
- **Security-First:** Zero plaintext tokens (stored in Windows Credential Manager via OS keyring), zero hardcoded secrets, permission prompt for every 3rd-party plugin.

## Architecture

```text
isla/
├── crates/
│   ├── isla-core/      # Notch state machine, multi-activity queue, spring physics config
│   ├── isla-os/        # Windows native bridge (SMTC media, Global Hotkey, DWM overlay)
│   ├── isla-ipc/       # Localhost/Named-Pipe Open API + 3rd-party permission gate
│   ├── isla-auth/      # Google OAuth 2.0 PKCE loopback + OS Keyring token vault
│   ├── isla-db/        # Local-first SQLite storage (Notes, Permissions, Settings, Cache)
│   └── isla-sdk/       # Public lightweight Rust SDK for 3rd-party Live Activity developers
├── apps/
│   └── desktop/        # Tauri v2 unified binary + Lazy-Loaded SolidJS UI
├── design/             # Design specs, annotated mockups, motion curves, demo assets
└── docs/               # Protocol specs & contributor guides
```

## Roadmap

- [ ] **Phase 0:** Monorepo skeleton, security baseline, design handoff specs *(Current)*
- [ ] **Phase 1:** Core Dynamic Notch (1:1 visual + Jelly multi-activity physics) + Media (SMTC) + System HUD + `Ctrl+Alt+Shift+F11` global exit
- [ ] **Phase 2:** 3rd-Party Open API (`isla-ipc` + `isla-sdk`) + Offline Mini-Apps (Calculator, Weather, Settings)
- [ ] **Phase 3:** Google OAuth2 PKCE (2FA-ready) + Synced Mini-Apps (Calendar, Notes, Reminders) + Single-click installer & CI/CD

## Security

- Never commit `.env` or OAuth secrets. See `.env.example`.
- OAuth authentication uses system browser + PKCE loopback (`127.0.0.1`), natively supporting Google 2FA and Passkeys.
- All third-party Live Activity connections require explicit user approval before rendering in the Notch.
