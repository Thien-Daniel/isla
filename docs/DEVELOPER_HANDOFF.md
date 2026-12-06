# iSla Developer Handoff & Integration Guide

iSla được thiết kế theo kiến trúc **modular (tách lõi hoàn toàn khỏi UI)** để bất kỳ lập trình viên nào cũng có thể đưa iSla — hoặc từng phần của iSla — vào dự án của họ chỉ trong vài phút.

Có **3 cách tích hợp** tùy nhu cầu dự án của bạn:

---

## Cách 1: Đẩy Live Activity từ ứng dụng bất kỳ vào Isla Notch *(Nhanh nhất — 5 phút)*

Nếu bạn đang làm app **Electron, Tauri, Python, C#, Rust, VS Code Extension, OBS plugin, hay CLI tool**, bạn không cần nhúng UI — chỉ cần gọi Local IPC API của Isla.

1. Đảm bảo Isla đang chạy trên máy người dùng (mặc định lắng nghe tại `127.0.0.1:47821` hoặc Named Pipe `\\.\pipe\isla-live-activity`).
2. Gửi request `register` một lần để người dùng bấm **Allow** trực tiếp trên Notch và nhận `token`.
3. Gửi payload `push_activity` tuân theo schema chuẩn tại [`schemas/live-activity.schema.json`](../schemas/live-activity.schema.json).

### Ví dụ tích hợp sẵn (Copy & chạy)
- **JavaScript / Node / Electron / Web:** [`examples/javascript/push-activity.mjs`](../examples/javascript/push-activity.mjs) *(0 dependencies)*
- **Python (AI/ML scripts, CLI, Desktop):** [`examples/python/push_activity.py`](../examples/python/push_activity.py) *(chỉ dùng stdlib)*
- **Rust (`isla-sdk`):** [`examples/rust/push_activity.rs`](../examples/rust/push_activity.rs)

---

## Cách 2: Nhúng trực tiếp các Rust Crate của Isla vào dự án của bạn

Mỗi crate trong `crates/` được thiết kế độc lập, không bị dính cứng vào giao diện Tauri:

| Crate | Dùng khi bạn muốn mang vào dự án của mình... |
| :--- | :--- |
| `isla-core` | State machine của Dynamic Notch (`Idle / Compact / JellySplit / NowBarStack / Expanded`) & tham số Spring/Jelly Physics |
| `isla-os` | Cầu nối Windows native (SMTC Now Playing, System HUD, Global Hotkey) |
| `isla-ipc` | Protocol giao tiếp cục bộ an toàn (Loopback + Permission Gate) |
| `isla-auth` | Luồng Google OAuth 2.0 PKCE (hỗ trợ 2FA/Passkey) + giao diện OS Keyring |
| `isla-sdk` | Client siêu nhẹ để app Rust của bạn nói chuyện với Isla |

Thêm vào `Cargo.toml` của dự án bạn:

```toml
[dependencies]
isla-core = { git = "https://github.com/your-username/isla", package = "isla-core" }
isla-sdk  = { git = "https://github.com/your-username/isla", package = "isla-sdk" }
```

---

## Cách 3: Fork, Custom Theme hoặc Thêm Mini-App mới

Nếu bạn muốn tùy biến toàn bộ Isla thành công cụ riêng cho team hoặc sản phẩm của mình:

1. **Thay nhận diện / theme:** Chỉ cần chỉnh các CSS custom properties trong `apps/desktop/ui/src/styles/tokens.css`.
2. **Thêm 1 Mini-App mới (Lazy-Loaded, 0 tốn RAM khi không mở):**
   - Khai báo biến thể mới trong enum `MiniAppId` tại `apps/desktop/src-tauri/src/lib.rs`.
   - Thêm route `#app/<ten-app>` trong `apps/desktop/ui/src/App.tsx`.
3. **Cấu hình OAuth riêng (BYO Credentials):**
   - Copy `.env.example` → `.env` và điền `ISLA_GOOGLE_CLIENT_ID` thuộc Google Cloud Project của riêng bạn.

---

## Checklist Bảo mật khi tích hợp
- Không bao giờ mở bind IPC ra `0.0.0.0` (chỉ `127.0.0.1` hoặc local Named Pipe).
- Không hardcode `token` hoặc `ISLA_GOOGLE_CLIENT_ID` production vào repo công khai nếu đi kèm secret.
- Luôn đặt `ttl_secs` hợp lý cho Live Activity để Notch tự dọn dẹp nếu app của bạn crash đột ngột.
