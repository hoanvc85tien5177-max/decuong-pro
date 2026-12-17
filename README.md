# ĐềCươngPro — Hệ Thống Tài Khoản Học Tập & Gói Đề Cương Tương Tác 2 Tháng

Nền tảng web chia sẻ & kinh doanh tài liệu luyện thi tương tác định dạng `.html` với bảng màu Indigo – Ocean Sky – Ngọc Bích hài hòa, hệ thống **Đăng ký / Đăng nhập Tài khoản**, và cơ chế **Mua gói kích hoạt trực tiếp vào Tài khoản (thời hạn 2 tháng = 60 ngày)**.

## 1. Tài khoản Admin của bạn & Tài khoản Học viên mẫu
Mở web tại **http://127.0.0.1:3456** (nháy đúp `Chay-Web-DeCuongPro.bat` hoặc chạy `npm start`), bấm nút **Đăng nhập** góc phải trên:

- **Tài khoản Admin (Chủ web):**
  - Tên đăng nhập: `admin`
  - Mật khẩu: `admin2027` *(đổi mật khẩu tại tab số 4 trong Bảng Quản trị Admin)*
  - Quyền hạn: Xem & tải toàn bộ đề không giới hạn, kéo-thả đăng file `.html` mới, **1 cú nhấp Duyệt đơn VietQR để kích hoạt gói 2 tháng thẳng vào tài khoản học viên**, hoặc kích hoạt/thu hồi gói thủ công trên danh sách tài khoản.
- **Tài khoản Học viên mẫu (để test góc nhìn học sinh):**
  - Tên đăng nhập: `hocsinh11`
  - Mật khẩu: `123456`

## 2. Cơ chế 2 Gói Học Tập (Thời hạn 2 tháng — Không bán riêng lẻ tài liệu)
1. **Gói Nhận File Theo Lớp — `15.000đ / 2 tháng`**
   - Kích hoạt vào tài khoản quyền mở & tải toàn bộ **Tài liệu theo lớp** thuộc khối lớp đã chọn (`Lớp 10`, `Lớp 11` hoặc `Lớp 12`) trong 60 ngày.
   - Không mở mục *Tài liệu ngoài*.
2. **Gói Theo Lớp + Tài Liệu Ngoài — `30.000đ / 2 tháng`**
   - Bao gồm toàn bộ quyền lợi Gói Theo Lớp + **Mở khóa độc quyền kho Tài Liệu Ngoài** (chuyên đề mở rộng, nâng cao, không bán riêng lẻ).

## 3. Đưa lên mạng Internet (Render / Railway / VPS)
- **Start Command:** `HOST=0.0.0.0 PORT=$PORT npm start`
- **Biến môi trường:** `HOST=0.0.0.0`, `ADMIN_PASSWORD=<mật-khẩu-admin-riêng>`, `DATA_DIR=/var/data`
