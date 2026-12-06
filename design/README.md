# Isla — Design Handoff Guide

Thư mục này dùng để lưu bản thiết kế (ảnh có ghi chú, SVG/icon, thông số màu & animation) theo từng giai đoạn. Kỹ thuật sẽ implement **đúng 1:1 theo thiết kế**, không tự suy đoán.

## Quy ước đặt tên file
- `phase1-notch/` — Toàn bộ trạng thái Dynamic Notch, Jelly Split, Now Bar, HUD & App Launcher
- `phase2-offline-apps/` — Calculator, Weather, Settings & Popup cấp quyền 3rd-party
- `phase3-google-apps/` — Calendar, Notes, Reminders & màn hình kết nối Google Account

## Gợi ý ghi chú ngay trên ảnh (Annotated Spec)
Để code ra khớp tuyệt đối ngay lần đầu, mỗi ảnh chỉ cần chú thích ngắn:
1. **Kích thước & Bo góc:** `W x H` (px), `border-radius`, khoảng cách cách mép trên màn hình (`top offset`).
2. **Màu sắc & Kính mờ:** Mã Hex / RGBA, độ mờ `backdrop-filter: blur(Xpx)`, viền `1px solid ...`.
3. **Typography:** Font ưu tiên, cỡ chữ (`px`), độ đậm (`weight`), màu chữ chính/phụ.
4. **Hiệu ứng & Tương tác:** Hover thì bung cỡ nào, click thì ra gì, cuộn chuột có đổi Now Bar không, độ nảy jelly (mềm / vừa / đanh).
