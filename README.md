# ĐềCươngPro (Tết Edition) — Nền Tảng Bán & Luyện Đề Cương HTML Tương Tác

Ứng dụng web thương mại số gọn nhẹ giúp bạn tải các file đề cương/khảo bài `.html` tương tác lên bán hoặc chia sẻ miễn phí, thu tiền trực tiếp qua **VietQR** và nhận đặt làm đề theo yêu cầu dịp ôn thi & Tết.

## 1. Chạy nhanh trên máy tính Windows
- Nháy đúp file **`Chay-Web-DeCuongPro.bat`**, hoặc mở Terminal tại thư mục dự án chạy:
  ```powershell
  npm start
  ```
- Mở trình duyệt tại: **http://127.0.0.1:3456**
- Mật khẩu vào **Admin Studio** lần đầu: `tet2027` *(vào tab số 4 trong Admin Studio để đổi mật khẩu và điền Số tài khoản VietQR + Zalo thật của bạn)*.
- Mã mở khóa thử nghiệm có sẵn:
  - Đề **Tin Học 11 HK1**: `TET2027`
  - Mã **Combo VIP Toàn Kho Đề**: `VIPTET2027`

## 2. Điểm mạnh bảo mật & chốt đơn
- **Làm thử 5 câu thật nhưng không lộ source gốc:** File `.html` gốc lưu trong thư mục riêng `data/uploads/` (không nằm trong `public/`). Khi khách bấm *Làm thử*, máy chủ tự động cắt JSON chỉ gửi 5 câu đầu tiên — mở DevTools cũng không thể lấy trộm phần còn lại của đề trả phí.
- **Kéo-thả `.html` tự động bóc tách:** Kéo bất kỳ file `.html` tương tự nào vào Admin Studio, hệ thống tự nhận diện Tên đề, Môn học, Khối lớp và đếm số câu Trắc nghiệm / Đúng-Sai / Tự luận.
- **3 luồng kiếm tiền:** Bán lẻ từng đề qua VietQR, bán gói Combo VIP mở toàn kho, và form nhận chuyển đề Word/PDF sang HTML tương tác (50k–150k/đề).

## 3. Đưa lên mạng Internet (Deploy kiếm tiền thật)
Dự án dùng 100% Node.js 20 chuẩn, không phụ thuộc thư viện C++ nên deploy cực dễ lên **Render.com**, **Railway.app**, **Fly.io** hoặc **VPS Ubuntu**:
- **Build Command:** *(để trống hoặc `npm test`)*
- **Start Command:** `HOST=0.0.0.0 PORT=$PORT npm start`
- **Biến môi trường khuyên dùng:**
  - `HOST=0.0.0.0`
  - `ADMIN_PASSWORD=<mật-khẩu-riêng-của-bạn>`
  - `DATA_DIR=/var/data` *(gắn Persistent Disk / Volume để giữ dữ liệu khi restart)*
