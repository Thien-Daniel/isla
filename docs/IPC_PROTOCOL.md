# iSla Open Live Activity Protocol (Draft v0.1)

External applications communicate with iSla over local-only IPC:
- **Windows Named Pipe:** `\\.\pipe\isla-live-activity`
- **Localhost HTTP/WS (optional):** `http://127.0.0.1:47821` (strictly loopback-only)

## Security & Approval Flow
1. External app sends `Register` (`app_id`, `display_name`, `description`, optional icon).
2. Isla displays an in-Notch permission card: **Allow Once**, **Allow Always**, or **Deny**.
3. Upon user approval, Isla issues an ephemeral or persisted scoped bearer token (only its SHA-256 hash is stored in local SQLite).
4. App pushes `PushActivity` payloads with compact leading/trailing slots, optional progress `[0..1]`, and up to 3 interactive actions.
