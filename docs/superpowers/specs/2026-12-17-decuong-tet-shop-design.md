# ĐềCươngPro (Tết Edition) — Thiết Kế Hệ Thống Web Bán & Luyện Đề Tương Tác `.html`

## 1. Mục tiêu & Lý do (Intent & Why)
Xây dựng một nền tảng web thương mại số gọn nhẹ, tốc độ cao, chuẩn **UI/UX Pro Max** để chủ sở hữu đăng tải các file đề cương/khảo bài tương tác định dạng `.html` (như *Đề Cương Ôn Tập HK1 – Tin Học 11* và *Khảo Bài Tiếng Anh 11 – Unit 5*) và kiếm tiền dịp ôn thi / Tết qua 3 luồng doanh thu:
1. **Bán lẻ từng đề tương tác** (học sinh làm thử miễn phí 5 câu trực tiếp trên web → quét VietQR chuyển khoản → nhập mã mở khóa để làm full trực tuyến & tải file `.html` học offline).
2. **Bán gói Combo VIP Toàn Kho Đề** (1 mã VIP mở khóa toàn bộ kho đề trên hệ thống).
3. **Nhận đặt làm đề cương tương tác theo yêu cầu** (giáo viên/lớp trưởng gửi yêu cầu chuyển file Word/PDF sang web `.html` tương tác).

## 2. Goals, Non-Goals & Anti-Goals
- **Goals:**
  - Kéo-thả file `.html` trong Admin tự động bóc tách tiêu đề, môn học, khối lớp và đếm chính xác số câu Trắc nghiệm / Đúng-Sai / Tự luận.
  - Chế độ **Làm thử (Live Preview)** cắt dữ liệu ngay từ phía Server (chỉ trả về N câu đầu tiên cho đề có phí chưa mở khóa), chống lộ toàn bộ nội dung file gốc qua DevTools.
  - Tự động tạo mã **VietQR** điền sẵn số tiền + nội dung chuyển khoản, hỗ trợ khách báo đã chuyển khoản và Admin duyệt cấp mã 1 chạm.
  - Tích hợp sẵn đề *Tin Học 11* (VIP có phí để test luồng khóa/mở khóa) và *Tiếng Anh 11* (Miễn phí 0đ để làm đề mồi kéo traffic).
- **Non-Goals:**
  - Không xây dựng cổng thanh toán trung gian yêu cầu giấy phép doanh nghiệp phức tạp; ưu tiên VietQR trực tiếp về tài khoản cá nhân + mã mở khóa linh hoạt.
  - Không làm sàn đa người bán (multi-vendor) để giữ vận hành tinh gọn cho 1 chủ shop (Admin).
- **Anti-Goals:**
  - Không lưu file `.html` trả phí trong thư mục `public/` khiến học sinh có thể tải chùa qua đường dẫn tĩnh.
  - Không dùng emoji làm icon giao diện; tuân thủ contrast >= 4.5:1, điều hướng bàn phím và responsive di động.

## 3. Các phương án kiến trúc đã cân nhắc (Approaches)
1. **Web tĩnh hoàn toàn (Static SPA trên GitHub Pages):** Dễ host miễn phí nhưng toàn bộ nội dung file `.html` trả phí nằm phía client nên học sinh mở DevTools là lấy được đề gốc, và mỗi lần up đề mới phải sửa code thủ công. *(Loại)*
2. **Node.js Monolith không phụ thuộc native C++ (`node:http` + JSON Store nguyên tử + Private HTML Storage + Vanilla ES Modules + Tailwind CSS):** Chạy tức thì trên Windows & mọi PaaS (Render, Railway, VPS, Fly.io), không lỗi biên dịch `node-gyp`, bảo vệ tuyệt đối file `.html` gốc ở thư mục riêng của server, cắt đề làm thử an toàn phía server, kiểm thử TDD siêu nhanh bằng `node:test`. *(Được chọn)*
3. **Next.js + PostgreSQL + Prisma + S3:** Quá nặng cho dự án cá nhân kiếm tiền nhanh dịp Tết, tốn thời gian cấu hình DB/Cloud Storage bên ngoài. *(Loại)*

## 4. Thiết kế chi tiết (Architecture & Rules)
- **Bộ phân tích & Cắt đề (`src/lib/htmlParser.js`):**
  - Nhận diện tự động 3 định dạng:
    1. `const data = { mcq_lessons, tf_questions, essay_questions }` (chuẩn Đề cương THPT 3 phần).
    2. `const quizData = { title, subtitle, parts }` (chuẩn Khảo bài Tiếng Anh theo đoạn văn).
    3. Fallback HTML bất kỳ: bóc `<title>` / `<h1>`, suy luận Môn học & Khối lớp, đếm thẻ `.question-card` hoặc mẫu `Câu \d+` / `Question \d+`, tạo bản xem trước an toàn không rò rỉ toàn bộ mã nguồn.
  - `buildPreviewHtml(rawHtml, limit)`: với Schema 1 & 2, giữ nguyên giao diện tương tác (chấm điểm ngay, giải thích từng câu) nhưng cắt mảng câu hỏi trên server chỉ còn tối đa `limit` câu trắc nghiệm (mặc định 5), 1 câu Đúng/Sai và 1 câu Tự luận, kèm thanh thông báo chế độ Làm Thử ở đầu trang.
- **Lưu trữ & Bảo mật (`src/lib/store.js`):**
  - File cấu hình & metadata lưu tại `data/db.json` (ghi nguyên tử qua file tạm), file `.html` gốc lưu tại `data/uploads/<deckId>.html`.
  - Xác thực Admin qua header `x-admin-key` (mặc định `tet2027`, đổi được trong Admin Settings, băm/so sánh an toàn).
  - Mã mở khóa hỗ trợ: mã riêng từng đề (nhiều lượt hoặc giới hạn lượt dùng), mã đơn hàng sinh riêng cho khách, và mã `VIP Combo` mở mọi đề trên shop.
- **Hệ thống Giao diện UI/UX Pro Max (`public/`):**
  - Bảng màu semantic dựa trên `design-system/decuongtetshop/tokens.css` được tinh chỉnh độ tương phản chuẩn WCAG AA (`#4F46E5` Primary với chữ `#FFFFFF` đạt tỷ lệ > 6.2:1; `#16A34A` Emerald CTA; điểm nhấn Amber/Crimson lễ hội Tết tinh tế; hỗ trợ Dark Mode `#0B0F19`).
  - Font chữ: `Be Vietnam Pro` (hiển thị dấu tiếng Việt sắc nét) + `JetBrains Mono` (`tabular-nums` cho giá tiền, mã đơn, bộ đếm câu hỏi).
  - 100% icon bằng inline SVG chuẩn Lucide, có `focus-visible:ring-2`, đóng modal bằng phím `Escape`, vùng chạm >= 44px trên mobile.
