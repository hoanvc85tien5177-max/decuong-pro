import fs from 'node:fs/promises';
import path from 'node:path';

const EXTRA_SQL_WORKBOOK_HTML = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Chuyên Đề Mở Rộng: Sổ Tay Truy Vấn SQL & Bẫy Đề Thi Nâng Cao (Tài Liệu Ngoài)</title>
  <script src="https://cdn.tailwindcss.com/3.4.17"></script>
</head>
<body class="bg-stone-50 text-stone-800 min-h-screen p-4 sm:p-8 font-sans">
  <div class="max-w-3xl mx-auto space-y-5">
    <div class="bg-white border border-stone-200 rounded-2xl p-6 shadow-sm">
      <span class="text-xs font-semibold px-2.5 py-1 rounded-full bg-teal-50 text-teal-800 border border-teal-200">Tài liệu ngoài • Chuyên đề nâng cao</span>
      <h1 class="text-xl sm:text-2xl font-bold mt-3 text-stone-900">Sổ Tay Truy Vấn SQL Thực Chiến & Phân Tích Bẫy Đề Thi</h1>
      <p class="text-sm text-stone-500 mt-1">Tài liệu bổ trợ chuyên sâu dành riêng cho thành viên Gói Theo Lớp + Tài Liệu Ngoài (30.000đ / 2 tháng).</p>
    </div>
    <div id="quizMount" class="space-y-4"></div>
  </div>
  <script>
    const data = {
      "mcq_lessons": [
        {
          "id": "sql_adv",
          "title": "CHUYÊN ĐỀ SQL NÂNG CAO & TỐI ƯU TRUY VẤN",
          "questions": [
            {"id": "ex1", "label": "1", "text": "Trong SQL, mệnh đề nào được dùng để lọc kết quả SAU KHI đã gom nhóm bằng GROUP BY?", "options": {"A": "WHERE", "B": "HAVING", "C": "ORDER BY", "D": "DISTINCT"}, "key": "B", "explain": "WHERE lọc từng bản ghi trước khi nhóm; HAVING lọc các nhóm sau khi thực hiện GROUP BY."},
            {"id": "ex2", "label": "2", "text": "Khi thực hiện INNER JOIN giữa hai bảng A và B, bản ghi ở bảng A không khớp khóa ngoại với bảng B sẽ như thế nào?", "options": {"A": "Vẫn xuất hiện với giá trị NULL", "B": "Bị loại khỏi tập kết quả trả về", "C": "Báo lỗi cú pháp SQL", "D": "Tự động chèn thêm dòng mới"}, "key": "B", "explain": "INNER JOIN chỉ giữ lại các cặp bản ghi thỏa mãn điều kiện kết nối ở cả hai bảng."},
            {"id": "ex3", "label": "3", "text": "Từ khóa nào loại bỏ các dòng trùng lặp hoàn toàn trong kết quả câu lệnh SELECT?", "options": {"A": "UNIQUE", "B": "SINGLE", "C": "DISTINCT", "D": "GROUP"}, "key": "C", "explain": "SELECT DISTINCT giúp loại bỏ các dòng dữ liệu trùng lặp trong bảng kết quả."},
            {"id": "ex4", "label": "4", "text": "Để sắp xếp bảng điểm giảm dần theo cột DiemTB, cú pháp chuẩn là:", "options": {"A": "SORT BY DiemTB DESC", "B": "ORDER BY DiemTB DESC", "C": "ORDER BY DiemTB ASC", "D": "GROUP BY DiemTB DESC"}, "key": "B", "explain": "ORDER BY <tên_cột> DESC sắp xếp theo thứ tự giảm dần."},
            {"id": "ex5", "label": "5", "text": "Vi phạm toàn vẹn tham chiếu xảy ra khi nào?", "options": {"A": "Xóa bản ghi ở bảng cha khi bảng con đang tham chiếu tới khóa chính đó (không bật CASCADE)", "B": "Truy vấn bảng có nhiều hơn 1000 dòng", "C": "Đặt bí danh AS cho cột", "D": "Dùng toán tử LIKE"}, "key": "A", "explain": "Khóa ngoại ở bảng con yêu cầu giá trị tương ứng ở bảng cha phải tồn tại để đảm bảo toàn vẹn tham chiếu."},
            {"id": "ex6", "label": "6", "text": "Câu 6 nâng cao: Hàm tổng hợp COUNT(TenCot) khác COUNT(*) ở điểm nào?", "options": {"A": "Không khác nhau", "B": "COUNT(TenCot) bỏ qua các dòng có giá trị NULL ở cột đó", "C": "COUNT(*) chạy chậm hơn gấp 10 lần mọi lúc", "D": "COUNT(TenCot) chỉ đếm số âm"}, "key": "B", "explain": "COUNT(TenCot) chỉ đếm các bản ghi mà cột đó khác NULL, trong khi COUNT(*) đếm tổng số dòng."},
            {"id": "ex7", "label": "7", "text": "Câu 7 nâng cao: Thứ tự thực thi logic đúng của các mệnh đề trong câu truy vấn SELECT là:", "options": {"A": "SELECT -> FROM -> WHERE -> GROUP BY", "B": "FROM -> WHERE -> GROUP BY -> HAVING -> SELECT -> ORDER BY", "C": "WHERE -> FROM -> SELECT -> ORDER BY", "D": "FROM -> SELECT -> WHERE -> HAVING"}, "key": "B", "explain": "Hệ QTCSDL nạp bảng (FROM), lọc dòng (WHERE), gom nhóm (GROUP BY), lọc nhóm (HAVING), chiếu cột (SELECT) rồi mới sắp xếp (ORDER BY)."},
            {"id": "ex8", "label": "8", "text": "Câu 8 nâng cao: Biểu thức điều kiện kiểm tra giá trị rỗng chuẩn trong SQL là:", "options": {"A": "= NULL", "B": "== NULL", "C": "IS NULL", "D": "EQUALS NULL"}, "key": "C", "explain": "NULL không thể so sánh bằng dấu '=' thông thường mà bắt buộc dùng IS NULL hoặc IS NOT NULL."}
          ]
        }
      ],
      "tf_questions": [],
      "essay_questions": []
    };
    const mount = document.getElementById('quizMount');
    data.mcq_lessons[0].questions.forEach((q) => {
      const card = document.createElement('div');
      card.className = 'bg-white border border-stone-200 rounded-2xl p-5 shadow-sm space-y-3';
      card.innerHTML = '<div class="font-semibold text-stone-900">Câu ' + q.label + ': ' + q.text + '</div><div class="grid grid-cols-1 sm:grid-cols-2 gap-2 opts"></div><div class="fb hidden text-xs pt-2 border-t border-stone-100"></div>';
      const opts = card.querySelector('.opts');
      const fb = card.querySelector('.fb');
      Object.entries(q.options).forEach(([k, v]) => {
        const b = document.createElement('button');
        b.className = 'text-left p-3 rounded-xl border border-stone-200 hover:border-teal-600 text-sm transition-colors';
        b.textContent = k + '. ' + v;
        b.onclick = () => {
          fb.classList.remove('hidden');
          const ok = k === q.key;
          fb.innerHTML = (ok ? '<strong class="text-emerald-700">Chính xác!</strong> ' : '<strong class="text-rose-700">Chưa đúng (Đáp án ' + q.key + ').</strong> ') + q.explain;
        };
        opts.appendChild(b);
      });
      mount.appendChild(card);
    });
  </script>
</body>
</html>`;

const DEFAULT_DESKTOP_FILES = [
  {
    filePath: 'c:/Users/Admin/Desktop/Đề Cương Ôn Tập HK1 – Tin Học 11 (2026–2027).html',
    grade: 'Lớp 11',
    category: 'class',
    previewLimit: 5,
    badge: 'Đề cương theo lớp • 3 phần + SQL',
    featured: true,
    views: 164,
    downloads: 42
  },
  {
    filePath: 'c:/Users/Admin/Desktop/Khảo Bài Tiếng Anh 11 – Unit 5_ Global Warming.html',
    grade: 'Lớp 11',
    category: 'class',
    previewLimit: 5,
    badge: 'Khảo bài theo lớp • Global Success',
    featured: false,
    views: 238,
    downloads: 67
  }
];

export async function seedInitialDecksIfEmpty(store, sampleList = DEFAULT_DESKTOP_FILES) {
  const existing = await store.listAdminDecks();
  if (existing.length > 0) {
    return { seeded: 0 };
  }

  let seeded = 0;
  for (const item of sampleList) {
    try {
      const htmlContent = await fs.readFile(item.filePath, 'utf8');
      await store.createDeck({
        filename: path.basename(item.filePath),
        htmlContent,
        grade: item.grade,
        category: item.category,
        previewLimit: item.previewLimit,
        badge: item.badge,
        featured: item.featured,
        views: item.views,
        downloads: item.downloads
      });
      seeded++;
    } catch {
      // Skip if moved
    }
  }

  // Seed 1 sample "Tài liệu ngoài" (Extra Material - only in 30k plan, never sold individually)
  await store.createDeck({
    filename: 'Chuyen-De-Mo-Rong-SQL-Nang-Cao-Tai-Lieu-Ngoai.html',
    htmlContent: EXTRA_SQL_WORKBOOK_HTML,
    subject: 'Tin học',
    grade: 'Lớp 11',
    category: 'extra',
    previewLimit: 3,
    badge: 'Tài liệu ngoài • Độc quyền Gói 30k',
    featured: true,
    views: 119,
    downloads: 31
  });
  seeded++;

  // Seed 1 sample student account (hocsinh11 / 123456) so owner can test student login vs admin login immediately
  try {
    await store.registerUser({
      username: 'hocsinh11',
      password: '123456',
      displayName: 'Học Sinh Lớp 11 (Mẫu)',
      defaultGrade: 'Lớp 11'
    });
  } catch {
    // Already exists
  }

  // Seed 2 optional gift/promo codes (2 months = 60 days)
  await store.createSubscriptionCode({
    code: 'LOP11-15K',
    planId: 'plan_15k',
    grade: 'Lớp 11',
    maxDevices: 5,
    note: 'Mã mẫu kích hoạt Gói Theo Lớp 15k vào tài khoản'
  });
  await store.createSubscriptionCode({
    code: 'FULL11-30K',
    planId: 'plan_30k',
    grade: 'Lớp 11',
    maxDevices: 5,
    note: 'Mã mẫu kích hoạt Gói Lớp 11 + Tài Liệu Ngoài 30k vào tài khoản'
  });

  return { seeded };
}
