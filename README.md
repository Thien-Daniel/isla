<div align="center">
  <img src="design/brand/isla-logo.png" alt="iSla Icon" width="116" />
  <br />
  <h1>iSla</h1>
  <p>
    <strong>Dynamic Notch</strong>, <strong>System HUDs</strong>, <strong>Live Activities</strong> và <strong>Bộ Mini-Apps đồng bộ Google</strong> siêu nhẹ cho Windows — xây dựng bằng <strong>Rust + Tauri v2 + SolidJS</strong> (mã nguồn mở MIT).
  </p>
</div>

## Demo tổng quan

<div align="center">
  <video src="Demo%20footage/demo%20video%201%20final.mp4" controls width="100%"></video>
  <p>
    <a href="Demo%20footage/demo%20video%201%20final.mp4">▶ Xem video demo tổng quan Dynamic Notch, System HUDs & Bộ Mini-Apps (MP4)</a>
  </p>
</div>

---

## Tính năng nổi bật

### 1. Dynamic Notch
- Hiệu ứng đàn hồi co-giãn (**squish-then-bloom**) mượt mà, tự động tách/gộp bong bóng khi có nhiều hoạt động chạy song song.
- Lớp phủ Win32 tàng hình: không bị ẩn khi bấm `Win + D`, không làm rác Taskbar hay `Alt + Tab`, tự động ẩn khi xem video hoặc thuyết trình toàn màn hình.

### 2. Live Activities trên Windows
- **Phát nhạc (Now Playing & Playdeck - SMTC):** Hiển thị ảnh bìa, thanh tua nhạc và các nút điều khiển (`Play / Pause / Next / Prev / Audio Output`).
- **Bluetooth & Pin tai nghe:** Nhận diện kết nối tai nghe Bluetooth thực tế kèm vòng tròn hiển thị phần trăm pin trực tiếp.
- **Cuộc gọi & Chấm quyền riêng tư (Privacy Dots):** Tự nhận diện cuộc gọi trên ứng dụng desktop và tab trình duyệt chạy nền (*Zoom, Google Meet, Discord, Teams, Zalo, Messenger, Slack*), hỗ trợ tắt mic phần cứng (CoreAudio), chọn thiết bị âm thanh và hiển thị chấm Camera / Mic / Vị trí theo thời gian thực.

### 3. System HUDs gốc cho Windows
- Thanh trượt **Âm lượng & Chế độ Im lặng**, **Độ sáng màn hình**.
- Xem trước **Clipboard Copy**, trạng thái **CapsLock**, chuyển **Bộ gõ / Ngôn ngữ nhập**.
- Hiển thị phím mũi tên & biểu tượng **Window Snap Zone (`Win + Mũi tên`)**.
- Cảnh báo **Sạc pin / Pin yếu**, **Chế độ máy bay** & trạng thái **Wi-Fi**.

### 4. Bộ 6 Mini-Apps kiểu macOS
Click chuột phải vào Notch để mở thanh Dock với **7 biểu tượng** (trong đó 3 icon cập nhật theo thời gian thực: **Đồng hồ kim**, **Thời tiết**, **Lịch**).

Tất cả 6 Mini-Apps đều **lazy-load (0 MB RAM khi đóng)** và có **biểu tượng + tab Taskbar Windows riêng biệt**:

- **Máy tính (Calculator):** Giao diện Liquid Glass với 3 chế độ Cơ bản (`Ctrl+1`), Khoa học (`Ctrl+2`), Lập trình viên 64-bit (`Ctrl+3`), Chuyển đổi đơn vị 2 chiều (12 danh mục), chế độ RPN (`Ctrl+R`) và Lịch sử tính toán (`Ctrl+H`).
- **Thời tiết (Weather):** Giao diện biến đổi theo 7 khung giờ trong ngày kèm hiệu ứng hạt mưa kiểu Apple, chỉ số AQI, dự báo theo giờ, La bàn gió, Chu kỳ Mặt Trăng chuẩn xác, Mặt trời mọc/lặn, tia UV, dự báo 7 ngày và cho phép đổi nguồn dữ liệu (*Open-Meteo, wttr.in, OpenWeatherMap, WeatherAPI.com*).
- **Ghi chú (Notes):** Bố cục 3 cột Liquid Glass, tìm kiếm nhanh, sao chép và khôi phục ghi chú trong mục Đã xóa gần đây.
- **Lời nhắc (Reminders):** 5 danh sách thông minh (*Hôm nay, Đã lên lịch, Tất cả, Được gắn cờ, Đã hoàn tất*), danh sách tùy chỉnh và nhập nhanh bằng phím `Enter`.
- **Lịch (Calendar):** Đầy đủ 4 chế độ xem **Ngày / Tuần / Tháng / Năm**, vạch đỏ thời gian thực, ngày lễ Việt Nam và tạo sự kiện nhanh.
- **Cài đặt hệ thống (System Settings):** Bố cục Settings kiểu macOS có tìm kiếm trực tiếp, lịch sử điều hướng (`‹ | ›`), chuyển ngôn ngữ **Tiếng Việt / English** trực tiếp đồng bộ toàn bộ Notch & Mini-Apps, đăng nhập **Google OAuth 2.0 PKCE** (đồng bộ Lịch & Công việc, hiển thị Avatar & tên Google).

---

## Cài đặt & Sử dụng nhanh (Windows 10 / 11)

1. Tải bản build mới nhất `isla-windows-installer` từ mục **Releases** hoặc **GitHub Actions**.
2. Chạy trực tiếp **`iSla.exe`** (bản portable không cần cài đặt) hoặc chạy **`iSla-Setup.exe`** để cài vào máy.
3. **Click chuột phải** vào thanh Notch ở cạnh trên màn hình để mở Dock ứng dụng.
4. Nhấn tổ hợp **`Ctrl + Alt + Shift + F11`** bất cứ lúc nào để thoát iSla hoàn toàn.

---

## Đăng nhập Google & Đồng bộ dữ liệu

iSla hỗ trợ đồng bộ **Lịch (Google Calendar)** và **Lời nhắc (Google Tasks)** thông qua chuẩn **Google OAuth 2.0 PKCE** ngay trên trình duyệt hệ thống (hỗ trợ đầy đủ 2FA và Passkey):

1. Click chuột phải vào Notch → mở **Cài đặt hệ thống (System Settings)** → chọn mục **Tài khoản Google**.
2. *(Nếu dùng bản tự build chưa nhúng sẵn OAuth Client)* Cấu hình OAuth Desktop Client của bạn theo 1 trong 2 cách:
   - Nhấn **Nhập file JSON** tải từ Google Cloud Console (*OAuth 2.0 Client ID → loại Desktop app*), hoặc
   - Dán trực tiếp **Client ID** (và **Client Secret** nếu có) rồi lưu — thông tin được mã hóa an toàn trong **Windows Credential Manager**, không lưu file plaintext.
3. Nhấn **Đăng nhập bằng Google** → xác nhận trên trình duyệt hệ thống (`127.0.0.1` loopback).
4. Sau khi đăng nhập thành công, iSla tự động hiển thị **Avatar + Tên tài khoản Google** và đồng bộ sự kiện Lịch & Công việc về Mini-App tương ứng. Bạn có thể nhấn **Đồng bộ ngay** bất cứ lúc nào.
5. Khi nhấn **Đăng xuất**, iSla tự động thu hồi quyền trên Google, xóa token khỏi **Windows Credential Manager** và dọn sạch dữ liệu đồng bộ trong bộ nhớ đệm cục bộ.

---

## Tài liệu Handoff & Tích hợp cho Lập trình viên

iSla tách lõi độc lập khỏi UI để các dự án khác có thể tích hợp hoặc mở rộng dễ dàng. Xem hướng dẫn đầy đủ tại [`docs/DEVELOPER_HANDOFF.md`](docs/DEVELOPER_HANDOFF.md):

1. **Đẩy Live Activity từ ứng dụng bất kỳ vào iSla Notch (5 phút):**
   - Giao tiếp qua Local IPC API (`127.0.0.1:47821` hoặc Named Pipe `\\.\pipe\isla-live-activity`), người dùng bấm **Allow** trực tiếp trên Notch để cấp quyền.
   - Schema chuẩn: [`schemas/live-activity.schema.json`](schemas/live-activity.schema.json).
   - Code mẫu chạy ngay (không cần cài thêm thư viện ngoài):
     - **JavaScript / Node / Electron:** [`examples/javascript/push-activity.mjs`](examples/javascript/push-activity.mjs)
     - **Python:** [`examples/python/push_activity.py`](examples/python/push_activity.py)
     - **Rust (`isla-sdk`):** [`examples/rust/push_activity.rs`](examples/rust/push_activity.rs)
2. **Nhúng trực tiếp các Rust Crate:** Có thể dùng riêng lẻ `isla-core`, `isla-os`, `isla-ipc`, `isla-auth` hoặc `isla-sdk` trong `Cargo.toml`.
3. **Fork / Tùy biến Theme & Thêm Mini-App mới:**
   - Đổi màu sắc/kích thước Notch tại `apps/desktop/ui/src/styles/tokens.css`.
   - Thêm Mini-App lazy-load mới bằng cách khai báo trong `MiniAppId` (`apps/desktop/src-tauri/src/lib.rs`) và thêm route trong `apps/desktop/ui/src/App.tsx`.
   - Với cấu hình OAuth riêng khi phát triển local: copy `.env.example` → `.env` và điền `ISLA_GOOGLE_CLIENT_ID`.

---

## Kiến trúc dự án

```text
isla/
├── crates/
│   ├── isla-core/      # State machine cho Notch, hàng đợi multi-activity, vật lý lò xo
│   ├── isla-os/        # Cầu nối Windows native (SMTC, Bluetooth, Privacy, Meetings, HUDs, Win32 Overlay)
│   ├── isla-auth/      # Google OAuth 2.0 PKCE loopback + Windows Credential Manager + Đồng bộ
│   ├── isla-ipc/       # Open Live Activity API qua Localhost / Named-Pipe
│   ├── isla-db/        # Lưu trữ local-first
│   └── isla-sdk/       # Rust SDK nhẹ dành cho bên thứ 3 tích hợp Live Activities
├── apps/
│   └── desktop/        # Tauri v2 shell + SolidJS UI & 6 Mini-Apps lazy-load
├── schemas/            # JSON Schema chuẩn cho Live Activities bên thứ 3
├── examples/           # Ví dụ tích hợp nhanh bằng JS, Python và Rust
└── docs/               # Tài liệu bàn giao & hướng dẫn phát triển
```

---

## Lộ trình phát triển (Roadmap)

- [x] **Giai đoạn 0:** Khung monorepo, nền tảng bảo mật, kiến trúc clean-room MIT.
- [x] **Giai đoạn 1:** Dynamic Notch 1:1, vật lý Jelly Goo, SMTC Playdeck, Pin Bluetooth, Privacy Dots, Live Meetings, Timer Dial & đầy đủ System HUDs.
- [x] **Giai đoạn 2:** Bộ 6 Mini-Apps kiểu macOS, 7 Squircle Icons (3 icon realtime), đa ngôn ngữ Tiếng Việt / English, icon Taskbar riêng từng Mini-App, Google OAuth 2.0 PKCE + đồng bộ Calendar/Tasks.
- [ ] **Giai đoạn 3:** Đồng bộ Ghi chú 2 chiều qua Google Drive `appDataFolder`, Trợ lý **iSAi** (`✦`) tích hợp ngay trên Notch và phát hành Open Live Activity API (`isla-sdk`).

---

## Bảo mật & Quyền riêng tư

- **Không hardcode secret:** Không lưu `.env` hay file OAuth JSON trong mã nguồn.
- **Lưu trữ chuẩn OS Keyring:** Token Google OAuth được lưu hoàn toàn trong **Windows Credential Manager**, tự động xóa cache khi đăng xuất.
- **Hỗ trợ 2FA / Passkey:** Đăng nhập Google qua trình duyệt hệ thống theo chuẩn OAuth 2.0 PKCE (`127.0.0.1` loopback).
- **100% mã nguồn mở MIT.**
