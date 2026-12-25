# ĐềCươngPro — Hệ Thống Tài Khoản Học Tập & Gói Đề Cương Tương Tác 2 Tháng

Nền tảng web chia sẻ & kinh doanh tài liệu luyện thi tương tác định dạng `.html` với phong cách tối giản Đen–Trắng công nghệ & điểm nhấn Vàng Hổ Phách (chuẩn Apple/Linear), hệ thống **Đăng ký / Đăng nhập Tài khoản**, và cơ chế **Mua gói kích hoạt trực tiếp vào Tài khoản (thời hạn 2 tháng = 60 ngày)**.

## 1. Tài khoản Admin của bạn & Tài khoản Học viên mẫu
Mở web tại **http://127.0.0.1:3456** (nháy đúp `Chay-Web-DeCuongPro.bat` hoặc chạy `npm start`), bấm nút **Đăng nhập** góc phải trên:

- **Tài khoản Admin (Chủ web):**
  - Tên đăng nhập: `PThanhT`
  - Mật khẩu: *(đã đổi theo yêu cầu riêng — có thể đổi lại tại tab số 5 trong Bảng Quản trị Admin)*
  - Quyền hạn: Xem & kiểm thử trực tuyến toàn bộ đề không giới hạn (miễn trừ giới hạn thiết bị), kéo-thả đăng file `.html` mới, **1 cú nhấp Duyệt đơn VietQR để kích hoạt gói 2 tháng thẳng vào tài khoản học viên**, và **Quét chống dùng chung / Khóa - Mở khóa tài khoản**.
- **Tài khoản Học viên mẫu (để test góc nhìn học sinh):**
  - Tên đăng nhập: `hocsinh11`
  - Mật khẩu: `123456`

## 2. Cơ chế 2 Gói Học Tập Trực Tuyến (Thời hạn 2 tháng — Không bán lẻ & Không cho tải file về máy)
1. **Gói Nhận File Theo Lớp — `15.000đ / 2 tháng`**
   - Kích hoạt vào tài khoản quyền mở làm & chấm điểm trực tuyến toàn bộ **Tài liệu theo lớp** thuộc khối lớp đã chọn (`Lớp 10`, `Lớp 11` hoặc `Lớp 12`) trong 60 ngày.
   - Không cho phép tải file `.html` gốc về máy để bảo vệ bản quyền và không mở mục *Tài liệu ngoài*.
2. **Gói Theo Lớp + Tài Liệu Ngoài — `30.000đ / 2 tháng`**
   - Bao gồm toàn bộ quyền lợi Gói Theo Lớp + **Mở khóa độc quyền kho Tài Liệu Ngoài** (chuyên đề mở rộng, nâng cao, không bán riêng lẻ).

## 3. Bảo Vệ Bản Quyền Kép: Chặn Tải File + Quét Chống Dùng Chung Tài Khoản (Auto-Lock)
- **Học 100% trực tuyến & Tối ưu chống lag:** Mọi API tải file (`/download`), nút tải file `.html` và phím tắt `Ctrl+S` trong khung làm bài đều đã bị vô hiệu hóa. Bộ đề được lưu đệm trên RAM, nén Gzip/ETag, nạp trước (`prefetch`) và ảo hóa khung nhìn (`content-visibility: auto`) giúp mở đề lớn cực nhanh và cuộn mượt không giật lag.
- **Định danh thiết bị & giới hạn thiết bị tin cậy:** Mặc định mỗi tài khoản học viên chỉ được dùng tối đa **2 thiết bị cá nhân** (ví dụ 1 máy tính + 1 điện thoại; Admin có thể đổi thành `1`, `2` hoặc `3` thiết bị ngay tại Tab **2. Quét Chống Dùng Chung**).
- **Tự động khóa tài khoản ngay lập tức khi phát hiện share acc:**
  1. **Vượt số thiết bị cho phép:** Ngay khi thiết bị vượt ngưỡng đăng nhập hoặc mở bài, hệ thống lập tức khóa tài khoản và đăng xuất mọi phiên đang mở.
  2. **Học cùng lúc trên 2 thiết bị:** Hệ thống gửi nhịp tim (`heartbeat`) mỗi 20 giây khi đang mở đề trả phí; nếu 2 thiết bị khác nhau cùng mở đề đồng thời (trong cửa sổ 45 giây), tài khoản sẽ bị khóa tự động ngay trên màn hình kèm thông báo liên hệ Zalo Admin `0383034255`.
- **Trạm Quét An Ninh cho Admin (Tab 2):** Cho phép bấm **Quét Toàn Bộ Tài Khoản Ngay** để rà soát toàn hệ thống (phát hiện tài khoản vượt thiết bị hoặc đổi nhiều địa chỉ IP bất thường), xem nhật ký an ninh chi tiết (thời gian, IP, trình duyệt/hệ điều hành) và **Mở khóa & Reset thiết bị** chỉ với 1 cú nhấp.

## 4. Đưa lên mạng Internet (Render / Railway / VPS)
- **Start Command:** `HOST=0.0.0.0 PORT=$PORT npm start`
- **Biến môi trường:** `HOST=0.0.0.0`, `ADMIN_PASSWORD=<mật-khẩu-admin-riêng>`, `DATA_DIR=/var/data`
