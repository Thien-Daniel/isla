<div align="center">
  <img src="design/brand/isla-logo.png" alt="iSla Icon" width="116" />
  <br />
  <br />
  <img src="design/brand/isla-banner.png" alt="iSla Banner" width="780" />
</div>

# iSla

> Ultra-lightweight, open-source **Dynamic Notch**, **Now Bar**, **AirPods-style Bluetooth HUD**, **BYO-AI Assistant**, and **Apple-inspired mini-apps suite** powered by **Rust**.

## Highlights

- **1:1 Dynamic Notch & Jelly Physics** — Fluid spring & metaball split/merge animations supporting 2–3 concurrent Live Activities (Dynamic Island + Now Bar style).
- **Open 3rd-Party Live Activity API (`isla-sdk`)** — Any external app (Rust, Python, JS, CLI, VS Code, OBS...) can push live activities into iSla over permission-gated Local IPC (`127.0.0.1` / Named Pipe).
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
├── schemas/            # Official JSON Schema for 3rd-party Live Activities
├── examples/           # Zero-dependency JS, Python, and Rust handoff starters
├── design/             # Design specs, annotated mockups, motion curves, demo assets
└── docs/               # Developer Handoff guide & IPC protocol specs
```

## Developer Handoff (Adopt iSla in Your Own Project)

iSla is modular by design so external developers can integrate it in 3 ways:
1. **Push Live Activities from any app (5-min setup):** Use our permission-gated Local IPC API with [live-activity.schema.json](schemas/live-activity.schema.json) and copy-paste starters in [`examples/`](examples/) (JS, Python, Rust).
2. **Embed individual Rust crates:** Depend directly on `isla-core`, `isla-os`, `isla-ipc`, `isla-auth`, or `isla-sdk` in your own Rust/Tauri app.
3. **Fork & extend:** Swap design tokens or register custom lazy-loaded mini-apps.

👉 Full instructions: **[docs/DEVELOPER_HANDOFF.md](docs/DEVELOPER_HANDOFF.md)**

## Roadmap

- [ ] **Phase 0:** Monorepo skeleton, security baseline, design handoff specs *(Current)*
- [ ] **Phase 1:** Core Dynamic Notch (1:1 visual + Jelly multi-activity physics) + Media (SMTC) + System HUD + `Ctrl+Alt+Shift+F11` global exit
- [ ] **Phase 2:** 3rd-Party Open API (`isla-ipc` + `isla-sdk`) + Offline Mini-Apps (Calculator, Weather, Settings)
- [ ] **Phase 3:** Google OAuth2 PKCE (2FA-ready) + Synced Mini-Apps (Calendar, Notes, Reminders) + Single-click installer & CI/CD

## Security

- Never commit `.env` or OAuth secrets. See `.env.example`.
- OAuth authentication uses system browser + PKCE loopback (`127.0.0.1`), natively supporting Google 2FA and Passkeys.
- All third-party Live Activity connections require explicit user approval before rendering in the Notch.
