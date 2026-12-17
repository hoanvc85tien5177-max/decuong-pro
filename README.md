# ĐềCươngPro — Thư Viện Đề Cương & Tài Liệu Tương Tác Theo Khối Lớp

Nền tảng web chia sẻ và kinh doanh tài liệu học tập tương tác định dạng `.html` với giao diện tinh tế, nhẹ nhàng và cơ chế **Gói Học Tập 2 Tháng (60 ngày)** — không bán riêng lẻ từng tài liệu.

## 1. Mô hình 2 Gói Đăng Ký (Hiệu lực 2 tháng = 60 ngày)
1. **Gói Nhận File Theo Lớp — `15.000đ / 2 tháng`**
   - Học sinh chọn khối lớp của mình (`Lớp 10`, `Lớp 11`, hoặc `Lớp 12`).
   - Mở toàn bộ & tải file `.html` của tất cả **Tài liệu theo lớp** thuộc khối lớp đã chọn trong 60 ngày (bao gồm mọi file mới cập nhật).
   - *Không bao gồm chuyên mục Tài liệu ngoài.*
2. **Gói Theo Lớp + Tài Liệu Ngoài — `30.000đ / 2 tháng`**
   - Bao gồm toàn bộ quyền lợi **Gói Theo Lớp** của khối lớp đã chọn.
   - **Mở khóa độc quyền kho Tài Liệu Ngoài** (chuyên đề mở rộng, nâng cao, bẫy đề thi — chỉ đi kèm gói 30k, không bán riêng lẻ).

## 2. Chạy nhanh trên máy tính Windows
- Nháy đúp file **`Chay-Web-DeCuongPro.bat`** (hoặc chạy `npm start`) rồi mở **http://127.0.0.1:3456**.
- **Mật khẩu Quản trị (`Quản trị` góc phải trên):** `tet2027` *(vào tab số 4 để đổi mật khẩu và điền Số tài khoản VietQR, Zalo thật của bạn)*.
- **Mã kích hoạt 2 tháng có sẵn để bạn test ngay:**
  - `LOP11-15K`: Gói Nhận File Lớp 11 (`15.000đ`, 2 tháng) — mở được các đề Lớp 11, chặn mục *Tài liệu ngoài*.
  - `FULL11-30K`: Gói Lớp 11 + Tài Liệu Ngoài (`30.000đ`, 2 tháng) — mở được toàn bộ đề Lớp 11 **và** kho *Tài liệu ngoài*.

## 3. Đưa lên mạng Internet (Render / Railway / VPS)
- **Start Command:** `HOST=0.0.0.0 PORT=$PORT npm start`
- **Biến môi trường:** `HOST=0.0.0.0`, `ADMIN_PASSWORD=<mật-khẩu-riêng>`, `DATA_DIR=/var/data`
