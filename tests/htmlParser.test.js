import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { analyzeQuizHtml, buildPreviewHtml, optimizeDeckHtmlForPlayer } from '../src/lib/htmlParser.js';

const SAMPLE_DECUONG_HTML = `<!DOCTYPE html>
<html lang="vi">
<head><title>Đề Cương Ôn Tập HK1 – Tin Học 11 (2026–2027)</title></head>
<body>
  <script>
    const data = {
      "mcq_lessons": [
        {
          "id": "b1",
          "title": "BÀI 1",
          "questions": [
            {"id": "q1", "label": "1", "text": "Câu 1?", "options": {"A":"1","B":"2"}, "key": "A", "explain": "SELECT * FROM T WHERE x = '{a};';"},
            {"id": "q2", "label": "2", "text": "Câu 2?", "options": {"A":"1","B":"2"}, "key": "B", "explain": "ok"},
            {"id": "q3", "label": "3", "text": "Câu 3?", "options": {"A":"1","B":"2"}, "key": "A", "explain": "ok"}
          ]
        },
        {
          "id": "b2",
          "title": "BÀI 2",
          "questions": [
            {"id": "q4", "label": "4", "text": "Câu 4?", "options": {"A":"1","B":"2"}, "key": "A", "explain": "ok"},
            {"id": "q5", "label": "5", "text": "Câu 5?", "options": {"A":"1","B":"2"}, "key": "A", "explain": "ok"},
            {"id": "q6_secret", "label": "6", "text": "BÍ MẬT CÂU 6 TRẢ PHÍ", "options": {"A":"1","B":"2"}, "key": "B", "explain": "bí mật"}
          ]
        }
      ],
      "tf_questions": [
        {"num": 1, "title": "ĐS 1", "items": [{"code":"a","text":"ý a","key":"Đ","explain":"e"},{"code":"b","text":"ý b","key":"S","explain":"e"}]},
        {"num": 2, "title": "ĐS 2 BÍ MẬT", "items": [{"code":"a","text":"bí mật đs 2","key":"Đ","explain":"e"}]}
      ],
      "essay_questions": [
        {"num": 1, "title": "TL 1", "prompt": "Viết SQL", "answer_html": "<pre>SELECT * FROM HS;</pre>"},
        {"num": 2, "title": "TL 2 BÍ MẬT", "prompt": "Câu tự luận khóa", "answer_html": "Đáp án bí mật TL 2"}
      ]
    };
  </script>
</body>
</html>`;

const SAMPLE_QUIZDATA_HTML = `<!DOCTYPE html>
<html lang="vi">
<head><title>Khảo Bài Tiếng Anh 11 – Unit 5: Global Warming</title></head>
<body>
  <script>
    const quizData = {
      "title": "UNIT 5: GLOBAL WARMING",
      "subtitle": "Tiếng Anh 11 • 6 câu trắc nghiệm",
      "parts": [
        {
          "id": "p1",
          "title": "PART 1",
          "blocks": [
            {
              "title": "Block 1",
              "questions": [
                {"num": 1, "text": "Q1", "options": {"A":"a","B":"b"}, "key": "A"},
                {"num": 2, "text": "Q2", "options": {"A":"a","B":"b"}, "key": "B"},
                {"num": 3, "text": "Q3", "options": {"A":"a","B":"b"}, "key": "A"}
              ]
            },
            {
              "title": "Block 2 Secret",
              "questions": [
                {"num": 4, "text": "SECRET_Q4_CONTENT", "options": {"A":"a","B":"b"}, "key": "A"}
              ]
            }
          ]
        }
      ]
    };
  </script>
</body>
</html>`;

test('analyzeQuizHtml parses decuong_v1 schema even with SQL semicolons and braces inside JSON strings', () => {
  const meta = analyzeQuizHtml(SAMPLE_DECUONG_HTML, 'Đề Cương Tin Học 11.html');
  assert.equal(meta.schemaType, 'decuong_v1');
  assert.equal(meta.title, 'Đề Cương Ôn Tập HK1 – Tin Học 11 (2026–2027)');
  assert.equal(meta.subject, 'Tin học');
  assert.equal(meta.grade, 'Lớp 11');
  assert.equal(meta.mcqCount, 6);
  assert.equal(meta.tfCount, 2);
  assert.equal(meta.tfItemCount, 3);
  assert.equal(meta.essayCount, 2);
  assert.equal(meta.totalQuestions, 10);
});

test('analyzeQuizHtml parses quizdata_v1 schema accurately', () => {
  const meta = analyzeQuizHtml(SAMPLE_QUIZDATA_HTML, 'TiengAnh11.html');
  assert.equal(meta.schemaType, 'quizdata_v1');
  assert.equal(meta.subject, 'Tiếng Anh');
  assert.equal(meta.grade, 'Lớp 11');
  assert.equal(meta.mcqCount, 4);
  assert.equal(meta.totalQuestions, 4);
});

test('analyzeQuizHtml handles arbitrary generic HTML quiz files gracefully', () => {
  const generic = `<!DOCTYPE html><html><head><title>Đề Thi Thử Toán 12 HK2</title></head><body>
    <div class="question-card">Câu 1: Đạo hàm của x^2 là 2x</div>
    <div class="question-card">Câu 2: Tích phân</div>
    <div class="question-card">Câu 3: Số phức bí mật cuối đề</div>
  </body></html>`;
  const meta = analyzeQuizHtml(generic, 'toan-12.html');
  assert.equal(meta.schemaType, 'generic_html');
  assert.equal(meta.subject, 'Toán');
  assert.equal(meta.grade, 'Lớp 12');
  assert.equal(meta.totalQuestions, 3);
});

test('buildPreviewHtml strips locked questions from decuong_v1 and quizdata_v1 on the server', () => {
  const preview1 = buildPreviewHtml(SAMPLE_DECUONG_HTML, {
    mcqLimit: 5,
    tfLimit: 1,
    essayLimit: 1,
    priceFormatted: '19.000đ'
  });
  assert.ok(preview1.includes('Câu 5?'));
  assert.ok(!preview1.includes('BÍ MẬT CÂU 6 TRẢ PHÍ'), 'Must physically strip 6th MCQ from preview HTML');
  assert.ok(!preview1.includes('bí mật đs 2'), 'Must physically strip 2nd TF question from preview HTML');
  assert.ok(!preview1.includes('Đáp án bí mật TL 2'), 'Must physically strip 2nd Essay question from preview HTML');
  assert.ok(preview1.includes('BẢN LÀM THỬ MIỄN PHÍ'), 'Must inject trial mode banner');

  const preview2 = buildPreviewHtml(SAMPLE_QUIZDATA_HTML, { mcqLimit: 2 });
  assert.ok(preview2.includes('"num":2') || preview2.includes('"num": 2'));
  assert.ok(!preview2.includes('SECRET_Q4_CONTENT'), 'Must physically strip locked questions in quizdata_v1');
});

test('buildPreviewHtml safely truncates generic HTML without leaking full tail content', () => {
  const cards = Array.from({ length: 12 }, (_, i) => `<div class="question-card">Câu ${i + 1}: Nội dung mật mã #${i + 1}_XYZ</div>`).join('\n');
  const generic = `<!DOCTYPE html><html><head><title>Đề Hóa 10</title></head><body>${cards}</body></html>`;
  const preview = buildPreviewHtml(generic, { mcqLimit: 3 });
  assert.ok(!preview.includes('#12_XYZ'), 'Generic HTML preview must never send the full raw paid file');
  assert.ok(preview.includes('BẢN LÀM THỬ MIỄN PHÍ'));
});

test('analyzeQuizHtml works accurately on the real Desktop Tin Hoc 11 HTML file', async () => {
  const realPath = 'c:/Users/Admin/Desktop/Đề Cương Ôn Tập HK1 – Tin Học 11 (2026–2027).html';
  const html = await fs.readFile(realPath, 'utf8');
  const meta = analyzeQuizHtml(html, 'Đề Cương Ôn Tập HK1 – Tin Học 11 (2026–2027).html');
  assert.equal(meta.schemaType, 'decuong_v1');
  assert.equal(meta.mcqCount, 65);
  assert.equal(meta.tfCount, 8);
  assert.equal(meta.tfItemCount, 32);
  assert.equal(meta.essayCount, 5);
});

test('optimizeDeckHtmlForPlayer unblocks Google Fonts @import, injects content-visibility virtualization, ready handshake, and Ctrl+S guard', () => {
  const rawDeck = `<!DOCTYPE html><html lang="vi"><head>
    <title>Đề Luyện Thi</title>
    <style>
      @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap');
      body { font-family: 'Inter', sans-serif; }
    </style>
  </head><body><div class="question-card">Câu 1</div></body></html>`;

  const optimized = optimizeDeckHtmlForPlayer(rawDeck);

  assert.doesNotMatch(optimized, /@import\s+url\(['"]https:\/\/fonts\.googleapis\.com/i, 'Must remove render-blocking CSS @import for Google Fonts');
  assert.match(optimized, /media="print"\s+onload="this\.media='all'"/, 'Must load Google Fonts asynchronously without blocking first paint');
  assert.match(optimized, /id="decuong-perf-boost"/, 'Must inject CSS virtualization stylesheet');
  assert.match(optimized, /content-visibility:\s*auto/, 'Must enable content-visibility virtualization on question cards');
  assert.match(optimized, /DECUONG_PLAYER_READY/, 'Must post instant DOM ready message to parent player');
  assert.match(optimized, /preventDefault/, 'Must guard against Ctrl+S saving raw HTML file');
  // Calling twice must be idempotent
  const twice = optimizeDeckHtmlForPlayer(optimized);
  assert.equal(twice, optimized);
});
