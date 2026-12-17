# ĐềCươngPro (Tết Edition) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây dựng ứng dụng web thương mại số cho phép Admin kéo-thả các file đề cương/khảo bài `.html` tương tác lên bán hoặc chia sẻ miễn phí, hỗ trợ học sinh làm thử trực tiếp không lộ source gốc, thanh toán VietQR, mở khóa bằng mã kích hoạt và đặt làm đề theo yêu cầu.

**Architecture:** Ứng dụng Node.js ES Modules sử dụng `node:http` router gọn nhẹ không phụ thuộc thư viện C++ bên ngoài, kết hợp bộ phân tích/cắt HTML phía server (`src/lib/htmlParser.js`), kho lưu trữ JSON nguyên tử + thư mục private `data/uploads/` (`src/lib/store.js`), và SPA Frontend chuẩn UI/UX Pro Max (`public/`).

**Tech Stack:** Node.js 20 (`node:http`, `node:fs/promises`, `node:crypto`, `node:test`), HTML5, Tailwind CSS 3.4 + CSS Custom Properties (`tokens.css`), Vanilla JS ES2023, VietQR QuickLink.

**Spec:** `docs/superpowers/specs/2026-12-17-decuong-tet-shop-design.md`

## Global Constraints

- Không lưu trữ bất kỳ file `.html` đề thi trả phí nào trong thư mục `public/`.
- Khi đề có `price > 0` và chưa có mã mở khóa hợp lệ, endpoint `/api/decks/:id/preview` bắt buộc cắt bớt dữ liệu câu hỏi trên server (mặc định tối đa 5 câu TN, 1 câu Đ/S, 1 câu TL).
- Không dùng emoji làm icon giao diện; toàn bộ icon sử dụng inline SVG có `aria-hidden="true"` (hoặc `aria-label` cho nút chỉ có icon).
- Mọi thao tác kéo-thả upload đều phải có nút chọn file hỗ trợ bàn phím và nhãn `<label>` rõ ràng.
- Giao diện hỗ trợ Light/Dark mode, `prefers-reduced-motion`, `focus-visible`, và responsive từ 375px đến 1440px không tràn ngang.

## Review Focus

- File `.html` tải lên chứa JSON lồng ngoặc nhọn hoặc dấu chấm phẩy trong chuỗi giải thích (ví dụ code SQL `SELECT * FROM ...;`) không được làm gãy bộ parser cắt JSON.
- File `.html` định dạng lạ (không có `const data` hay `const quizData`) vẫn phải phân tích được tiêu đề/số câu ước lượng và tạo bản preview an toàn không rò rỉ toàn bộ file gốc.
- Mã mở khóa có khoảng trắng thừa hoặc chữ thường (` tet2027 `) phải được chuẩn hóa trim + uppercase để khách không bị báo lỗi oan.
- Mã mở khóa có giới hạn số lượt dùng (`maxUses`) khi hết lượt phải từ chối mở khóa chính xác.
- Path traversal qua `deckId` (ví dụ `../../package.json`) hoặc upload nội dung rỗng/không phải HTML phải bị chặn với mã lỗi HTTP 400/404 rõ ràng.

---

### Task 1: Bộ phân tích HTML thông minh & cắt đề làm thử (`src/lib/htmlParser.js`)

**Files:**
- Create: `package.json`
- Create: `src/lib/htmlParser.js`
- Test: `tests/htmlParser.test.js`

**Interfaces:**
- Produces:
  - `analyzeQuizHtml(htmlContent: string, filename?: string) -> { title: string, subtitle: string, subject: string, grade: string, schemaType: 'decuong_v1' | 'quizdata_v1' | 'generic_html', mcqCount: number, tfCount: number, tfItemCount: number, essayCount: number, totalQuestions: number }`
  - `buildPreviewHtml(htmlContent: string, options?: { mcqLimit?: number, tfLimit?: number, essayLimit?: number, deckTitle?: string, priceFormatted?: string }) -> string`

- [ ] **Step 1: Tạo `package.json` (ESM + `npm test` chạy `node --test`) và viết failing tests trong `tests/htmlParser.test.js`**
  Kiểm tra đủ 5 ca: (1) phân tích chuẩn schema `const data = {...}` có chứa dấu `;` và `{}` bên trong chuỗi SQL, (2) phân tích chuẩn schema `const quizData = {...}`, (3) fallback cho HTML bất kỳ, (4) `buildPreviewHtml` cắt đúng 5 câu TN + 1 Đ/S + 1 TL và xóa hoàn toàn các câu phía sau khỏi HTML trả về, (5) `buildPreviewHtml` trên generic HTML không rò rỉ các câu hỏi phía cuối file gốc.

- [ ] **Step 2: Chạy test xác nhận FAIL (RED)**
  Run: `node --test tests/htmlParser.test.js`
  Expected: FAIL (`Cannot find module '../src/lib/htmlParser.js'`)

- [ ] **Step 3: Cài đặt `src/lib/htmlParser.js` với bộ quét JSON cân bằng ngoặc có xử lý chuỗi/escape (`extractBalancedJsonAfterMarker`)**
  Tránh dùng regex ngây thơ `const data = ({.*?});` vì sẽ gãy khi gặp `;` trong câu lệnh SQL của đề Tin học 11.

- [ ] **Step 4: Chạy test xác nhận PASS (GREEN)**
  Run: `node --test tests/htmlParser.test.js`
  Expected: PASS (0 failures)

- [ ] **Step 5: Commit Task 1**
  `git add package.json src/lib/htmlParser.js tests/htmlParser.test.js`
  `git commit -m "feat(parser): add smart HTML quiz analyzer and server-side trial slicer"`

---

### Task 2: Kho lưu trữ dữ liệu, Mã mở khóa, Đơn VietQR & Yêu cầu đặt đề (`src/lib/store.js`)

**Files:**
- Create: `src/lib/store.js`
- Test: `tests/store.test.js`

**Interfaces:**
- Consumes: `analyzeQuizHtml` from `src/lib/htmlParser.js`
- Produces:
  - `createStore(dataDir: string)` returning store instance with async methods:
    - `init() -> Promise<void>`
    - `listPublicDecks() -> Promise<Array<PublicDeck>>`
    - `listAdminDecks() -> Promise<Array<AdminDeck>>`
    - `createDeck({ filename, htmlContent, title?, subtitle?, subject?, grade?, price, originalPrice?, previewLimit?, unlockCodes?, badge?, featured? }) -> Promise<AdminDeck>`
    - `updateDeck(id, patch) -> Promise<AdminDeck | null>`
    - `deleteDeck(id) -> Promise<boolean>`
    - `getDeckHtml(id) -> Promise<{ deck: AdminDeck, html: string } | null>`
    - `verifyUnlockCode(deckId, rawCode, consume?: boolean) -> Promise<{ valid: boolean, reason?: string, accessType?: 'free' | 'deck_code' | 'vip_combo' | 'order_code' }>`
    - `generateUnlockCode(deckId, { code?, maxUses? }) -> Promise<{ code: string, maxUses: number | null, usedCount: number }>`
    - `createOrder({ deckId, buyerName, buyerContact, transferNote, amount }) -> Promise<Order>`
    - `approveOrder(orderId) -> Promise<{ order: Order, generatedCode: string } | null>`
    - `createCustomRequest({ name, contact, subject, questionCount, note, budget }) -> Promise<CustomRequest>`
    - `updateCustomRequestStatus(reqId, status) -> Promise<CustomRequest | null>`
    - `getPublicSettings() -> Promise<PublicSettings>`
    - `getAdminDashboard() -> Promise<DashboardData>`
    - `updateSettings(patch) -> Promise<AdminSettings>`
    - `verifyAdminKey(key: string) -> Promise<boolean>`

- [ ] **Step 1: Viết failing tests trong `tests/store.test.js`**
  Kiểm tra: tạo đề lưu HTML vào `uploads/` và ẩn mã mở khóa trong `listPublicDecks()`, chuẩn hóa mã mở khóa chữ thường/khoảng trắng, giới hạn `maxUses`, mã VIP Combo mở được mọi đề, duyệt đơn chuyển khoản tự sinh mã 1-khách và cộng doanh thu, chặn `deckId` bất hợp lệ (`../`).

- [ ] **Step 2: Chạy test xác nhận FAIL (RED)**
  Run: `node --test tests/store.test.js`
  Expected: FAIL (`Cannot find module '../src/lib/store.js'`)

- [ ] **Step 3: Cài đặt `src/lib/store.js` với ghi file nguyên tử và khóa ghi tuần tự trong tiến trình**

- [ ] **Step 4: Chạy test xác nhận PASS (GREEN)**
  Run: `node --test tests/store.test.js`
  Expected: PASS (0 failures)

- [ ] **Step 5: Commit Task 2**
  `git add src/lib/store.js tests/store.test.js`
  `git commit -m "feat(store): implement atomic deck, unlock code, order and settings store"`

---

### Task 3: HTTP Server, Bảo mật Gatekeeper & REST API (`src/server.js`)

**Files:**
- Create: `src/server.js`
- Create: `src/seed.js`
- Test: `tests/server.test.js`

**Interfaces:**
- Consumes: `createStore` from `src/lib/store.js`, `analyzeQuizHtml` & `buildPreviewHtml` from `src/lib/htmlParser.js`
- Produces:
  - `createAppServer({ dataDir, publicDir }) -> http.Server`
  - Endpoints:
    - `GET /api/bootstrap` (public decks + public settings + combo info)
    - `GET /api/decks/:id/preview` (returns trial sliced HTML for paid decks, full HTML for free decks, with CSP/frame-friendly headers)
    - `POST /api/decks/:id/unlock` (`{ code }` -> validates code & returns `{ ok, accessType }`)
    - `GET /api/decks/:id/full?code=...` (serves full interactive HTML if free or valid code; 403 otherwise)
    - `GET /api/decks/:id/download?code=...` (serves attachment `.html` download if free or valid code; 403 otherwise)
    - `POST /api/orders` (customer submits VietQR transfer confirmation)
    - `POST /api/custom-requests` (customer submits Word/PDF-to-HTML custom job request)
    - `POST /api/admin/login` (`{ password }` -> verifies admin key)
    - `GET /api/admin/dashboard` (requires `x-admin-key`)
    - `POST /api/admin/analyze` (requires `x-admin-key`, `{ filename, htmlContent }` -> returns auto-extracted metadata)
    - `POST /api/admin/decks`, `PATCH /api/admin/decks/:id`, `DELETE /api/admin/decks/:id`, `POST /api/admin/decks/:id/codes`
    - `POST /api/admin/orders/:id/approve`
    - `PATCH /api/admin/custom-requests/:id`
    - `PUT /api/admin/settings`

- [ ] **Step 1: Viết failing integration tests trong `tests/server.test.js`**
  Kiểm tra thật qua HTTP: đề trả phí gọi `/preview` chỉ nhận 5 câu (không chứa câu thứ 6+), gọi `/full` không mã trả về `403`, gọi `/unlock` + `/full?code=...` + `/download?code=...` trả về `200` full HTML, tạo đơn chuyển khoản -> Admin duyệt -> mã sinh ra mở khóa được ngay, chặn truy cập `/api/admin/*` khi sai `x-admin-key`.

- [ ] **Step 2: Chạy test xác nhận FAIL (RED)**
  Run: `node --test tests/server.test.js`
  Expected: FAIL (`Cannot find module '../src/server.js'`)

- [ ] **Step 3: Cài đặt `src/server.js` và script nạp đề mẫu `src/seed.js` (tự động nạp 2 file `.html` thực tế trên Desktop của user nếu kho đang trống)**

- [ ] **Step 4: Chạy toàn bộ test suite xác nhận PASS (GREEN)**
  Run: `npm test`
  Expected: PASS (0 failures across all test files)

- [ ] **Step 5: Commit Task 3**
  `git add src/server.js src/seed.js tests/server.test.js`
  `git commit -m "feat(server): add secure preview/unlock HTTP API and desktop deck seeder"`

---

### Task 4: Giao diện Storefront, Live Interactive Player, VietQR Checkout & Admin Studio chuẩn UI/UX Pro Max (`public/`)

**Files:**
- Create: `public/styles.css`
- Create: `public/index.html`
- Create: `public/app.js`
- Create: `src/index.js`
- Test: `tests/ui.test.js`

**Interfaces:**
- Consumes: REST API from `src/server.js`, CSS tokens from `design-system/decuongtetshop/tokens.css`
- Produces: Complete responsive web application served at `/` with Admin Studio modal/panel, Live Quiz Iframe Modal, VietQR Checkout & Instant Code Unlock Modal, VIP Combo Banner, and Custom Word/PDF Order Form.

- [ ] **Step 1: Viết failing UI contract test trong `tests/ui.test.js`**
  Kiểm tra `GET /` trả về HTML có đủ landmark (`<header>`, `<main>`, `<footer>`), skip-link, `viewport` meta chuẩn không khóa zoom, không có emoji trong nút/icon hệ thống, liên kết `styles.css` và `app.js` trả về 200, và kiểm tra seeder nạp thành công 2 đề thực tế từ Desktop.

- [ ] **Step 2: Chạy test xác nhận FAIL (RED)**
  Run: `node --test tests/ui.test.js`
  Expected: FAIL (404 on `/` before `public/index.html` exists)

- [ ] **Step 3: Xây dựng `public/styles.css`, `public/index.html`, `public/app.js` và entrypoint `src/index.js`**
  Tuân thủ chặt chẽ checklist `ui-ux-pro-max`:
  - Semantic tokens Light & Dark mode, font `Be Vietnam Pro` + `JetBrains Mono` (`tabular-nums`).
  - Inline Lucide SVGs sắc nét, `cursor-pointer`, `focus-visible` ring rõ ràng, phím `Escape` đóng mọi modal.
  - Khung **Live Interactive Player** mở toàn màn hình mượt mà (cho phép chuyển đổi nhanh giữa *Làm thử* và *Mở khóa Full*, phóng to toàn màn hình, hoặc tải file `.html` khi đã mở khóa).
  - Bảng **VietQR Thông Minh** tự sinh mã QR chuẩn ngân hàng kèm nút Sao chép STK, Sao chép Nội dung CK, Gửi xác nhận đã chuyển khoản, và ô Nhập Mã Mở Khóa Tức Thì (lưu mã đã mở vào `localStorage` để học sinh quay lại không phải nhập lại).
  - **Admin Studio** đầy đủ: Kéo-thả file `.html` tự động điền form 100%, quản lý đề, tạo mã mở khóa 1 chạm + copy mẫu tin nhắn gửi khách, duyệt đơn chuyển khoản cộng doanh thu Tết, xem yêu cầu đặt làm đề riêng, và cấu hình STK VietQR / Zalo / Mật khẩu Admin.

- [ ] **Step 4: Chạy toàn bộ test suite xác nhận PASS (GREEN)**
  Run: `npm test`
  Expected: PASS (0 failures)

- [ ] **Step 5: Commit Task 4**
  `git add public/ src/index.js tests/ui.test.js design-system/ docs/`
  `git commit -m "feat(ui): build UI/UX Pro Max storefront, live preview player, VietQR checkout and admin studio"`

---

### Task 5: Khởi chạy thực tế & Kiểm thử trực quan trên trình duyệt (E2E Verification)

- [ ] **Step 1: Khởi chạy server thực tế với dữ liệu nạp từ 2 file `.html` trên Desktop**
- [ ] **Step 2: Dùng Browser Subagent mở `localhost`, kiểm thử thực tế giao diện Sáng/Tối, Làm thử đề Tin Học 11 (chế độ 5 câu mẫu), Mở khóa bằng mã, Làm full & Tải đề Tiếng Anh 11, và mở trang Admin Studio kiểm tra kéo-thả/bóc tách đề**
- [ ] **Step 3: Chạy lại `npm test` & `git status` đảm bảo 100% sạch lỗi trước khi bàn giao**
