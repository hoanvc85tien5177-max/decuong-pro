/**
 * Smart HTML Quiz Analyzer & Server-Side Trial Slicer
 * Supports:
 *  - decuong_v1: const data = { mcq_lessons, tf_questions, essay_questions }
 *  - quizdata_v1: const quizData = { title, subtitle, parts: [{ blocks: [{ questions }] }] }
 *  - generic_html: arbitrary interactive HTML quiz/study files
 */

const SUBJECT_PATTERNS = [
  { name: 'Tin học', re: /tin\s*h[oọ]c|\bcsdl\b|\bsql\b|l[aậ]p\s*tr[iì]nh/i },
  { name: 'Tiếng Anh', re: /ti[eế]ng\s*anh|\benglish\b|\bunit\s+\d+|global\s*success|\bielts\b/i },
  { name: 'Toán', re: /\bto[aá]n\b|gi[aả]i\s*t[ií]ch|[đd][aạ]o\s*h[aà]m|h[iì]nh\s*h[oọ]c/i },
  { name: 'Vật lí', re: /v[aậ]t\s*l[iíy]|\bm[oô]n\s*l[iíy]\b|[đd][eề]\s*l[iíy]\b/i },
  { name: 'Hóa học', re: /h[oó]a\s*h[oọ]c|\bm[oô]n\s*h[oó]a\b|[đd][eề]\s*h[oó]a\b/i },
  { name: 'Sinh học', re: /sinh\s*h[oọ]c|\bm[oô]n\s*sinh\b|[đd][eề]\s*sinh\b/i },
  { name: 'Ngữ văn', re: /ng[uữ]\s*v[aă]n|\bm[oô]n\s*v[aă]n\b/i },
  { name: 'Lịch sử', re: /l[iị]ch\s*s[uử]|\bm[oô]n\s*s[uử]\b/i },
  { name: 'Địa lí', re: /[đd][iị]a\s*l[iíy]|\bm[oô]n\s*[đd][iị]a\b/i },
  { name: 'KTPL', re: /kinh\s*t[eế].*ph[aá]p\s*lu[aậ]t|\bktpl\b|\bgdcd\b/i }
];

function decodeBasicEntities(str = '') {
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&ndash;/g, '–')
    .replace(/&mdash;/g, '—')
    .trim();
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function extractTagText(html, tagName) {
  const re = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = html.match(re);
  if (!m) return '';
  return decodeBasicEntities(m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));
}

export function inferSubjectAndGrade(text = '') {
  let subject = 'Tổng hợp';
  for (const item of SUBJECT_PATTERNS) {
    if (item.re.test(text)) {
      subject = item.name;
      break;
    }
  }

  let grade = 'THPT';
  if (/(?:l[oớ]p|kh[oố]i|tin\s*h[oọ]c|ti[eế]ng\s*anh|to[aá]n|l[iíy]|h[oó]a|sinh|v[aă]n|s[uử]|[đd][iị]a|ktpl)\s*12\b|\b12\s*(?:hk|h[oọ]c\s*k)/i.test(text)) {
    grade = 'Lớp 12';
  } else if (/(?:l[oớ]p|kh[oố]i|tin\s*h[oọ]c|ti[eế]ng\s*anh|to[aá]n|l[iíy]|h[oó]a|sinh|v[aă]n|s[uử]|[đd][iị]a|ktpl)\s*11\b|\b11\s*(?:hk|h[oọ]c\s*k|–|-)/i.test(text)) {
    grade = 'Lớp 11';
  } else if (/(?:l[oớ]p|kh[oố]i|tin\s*h[oọ]c|ti[eế]ng\s*anh|to[aá]n|l[iíy]|h[oó]a|sinh|v[aă]n|s[uử]|[đd][iị]a|ktpl)\s*10\b|\b10\s*(?:hk|h[oọ]c\s*k)/i.test(text)) {
    grade = 'Lớp 10';
  } else if (/l[oớ]p\s*[6-9]\b/i.test(text)) {
    grade = 'THCS';
  }

  return { subject, grade };
}

/**
 * Finds `const|let|var <name> = { ... }` using string-aware brace balancing
 * so semicolons or braces inside SQL/HTML strings never break extraction.
 */
export function extractBalancedJsonObject(html, varNames = ['data', 'quizData', 'examData']) {
  if (typeof html !== 'string' || !html) return null;
  const pattern = new RegExp(`(?:const|let|var)\\s+(${varNames.join('|')})\\s*=\\s*\\{`, 'g');
  let match;

  while ((match = pattern.exec(html)) !== null) {
    const varName = match[1];
    const braceStart = html.indexOf('{', match.index);
    if (braceStart === -1) continue;

    let depth = 0;
    let inString = false;
    let escaped = false;
    let braceEnd = -1;

    for (let i = braceStart; i < html.length; i++) {
      const ch = html[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          braceEnd = i + 1;
          break;
        }
      }
    }

    if (braceEnd !== -1) {
      const jsonText = html.slice(braceStart, braceEnd);
      try {
        const parsed = JSON.parse(jsonText);
        return { varName, startIndex: braceStart, endIndex: braceEnd, jsonText, parsed };
      } catch {
        // Continue searching if this variable used non-JSON JS expressions
      }
    }
  }

  return null;
}

export function analyzeQuizHtml(htmlContent, filename = '') {
  if (typeof htmlContent !== 'string' || !htmlContent.trim()) {
    throw new Error('Nội dung file HTML không được để trống');
  }

  const rawTitle =
    extractTagText(htmlContent, 'title') ||
    extractTagText(htmlContent, 'h1') ||
    filename.replace(/\.html?$/i, '').trim() ||
    'Đề Luyện Thi Tương Tác';

  const extracted = extractBalancedJsonObject(htmlContent);
  const hintText = `${rawTitle} ${filename}`;
  const { subject, grade } = inferSubjectAndGrade(hintText);

  if (extracted && Array.isArray(extracted.parsed?.mcq_lessons)) {
    const d = extracted.parsed;
    const mcqCount = d.mcq_lessons.reduce(
      (sum, lesson) => sum + (Array.isArray(lesson.questions) ? lesson.questions.length : 0),
      0
    );
    const tfQuestions = Array.isArray(d.tf_questions) ? d.tf_questions : [];
    const tfCount = tfQuestions.length;
    const tfItemCount = tfQuestions.reduce(
      (sum, tq) => sum + (Array.isArray(tq.items) ? tq.items.length : 0),
      0
    );
    const essayCount = Array.isArray(d.essay_questions) ? d.essay_questions.length : 0;
    const totalQuestions = mcqCount + tfCount + essayCount;

    const parts = [];
    if (mcqCount > 0) parts.push(`${mcqCount} câu Trắc nghiệm`);
    if (tfCount > 0) parts.push(`${tfCount} câu Đúng/Sai (${tfItemCount} ý)`);
    if (essayCount > 0) parts.push(`${essayCount} câu Tự luận`);

    return {
      title: rawTitle,
      subtitle: parts.join(' • ') || 'Đề cương ôn tập tương tác',
      subject,
      grade,
      schemaType: 'decuong_v1',
      mcqCount,
      tfCount,
      tfItemCount,
      essayCount,
      totalQuestions
    };
  }

  if (extracted && Array.isArray(extracted.parsed?.parts)) {
    const qd = extracted.parsed;
    let mcqCount = 0;
    for (const part of qd.parts) {
      const blocks = Array.isArray(part.blocks) ? part.blocks : [];
      for (const blk of blocks) {
        mcqCount += Array.isArray(blk.questions) ? blk.questions.length : 0;
      }
    }
    const resolvedTitle = rawTitle || qd.title || 'Đề Khảo Bài Tương Tác';
    const inferred = inferSubjectAndGrade(`${resolvedTitle} ${qd.subtitle || ''} ${filename}`);

    return {
      title: resolvedTitle,
      subtitle: qd.subtitle || `${mcqCount} câu trắc nghiệm tương tác`,
      subject: inferred.subject,
      grade: inferred.grade,
      schemaType: 'quizdata_v1',
      mcqCount,
      tfCount: 0,
      tfItemCount: 0,
      essayCount: 0,
      totalQuestions: mcqCount
    };
  }

  // Generic HTML fallback
  const cardMatches = htmlContent.match(/class=["'][^"']*question-card[^"']*["']/gi) || [];
  const numberedMatches = htmlContent.match(/(?:Câu|Question)\s+\d+\s*[:.]/gi) || [];
  const estimatedCount = Math.max(cardMatches.length, numberedMatches.length, 1);

  return {
    title: rawTitle,
    subtitle: `${estimatedCount} câu hỏi tương tác trực tuyến`,
    subject,
    grade,
    schemaType: 'generic_html',
    mcqCount: estimatedCount,
    tfCount: 0,
    tfItemCount: 0,
    essayCount: 0,
    totalQuestions: estimatedCount
  };
}

function buildTrialBannerHtml({ shownCount, totalCount, priceFormatted }) {
  const priceLabel = priceFormatted ? ` (${escapeHtml(priceFormatted)})` : '';
  return `
  <div id="decuongTrialBanner" style="background:linear-gradient(90deg,#312e81,#4f46e5,#0f766e);color:#fff;padding:10px 16px;font-family:system-ui,-apple-system,sans-serif;font-size:13px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;border-bottom:2px solid rgba(255,255,255,0.2);position:relative;z-index:9999;">
    <div style="display:flex;align-items:center;gap:8px;font-weight:600;">
      <span style="background:#f59e0b;color:#111827;font-weight:800;font-size:11px;padding:2px 8px;border-radius:999px;letter-spacing:0.03em;">BẢN LÀM THỬ MIỄN PHÍ</span>
      <span>Đang mở thử <strong>${shownCount}/${totalCount}</strong> câu đầu tiên (các câu còn lại đã được khóa trên máy chủ).</span>
    </div>
    <button type="button" onclick="window.parent && window.parent.postMessage({ type: 'DECUONG_REQUEST_UNLOCK' }, '*')" style="background:#16a34a;color:#fff;border:1px solid rgba(255,255,255,0.35);padding:6px 14px;border-radius:10px;font-weight:700;font-size:12px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,0.2);">
      Mở khóa Full ${totalCount} câu &amp; Tải file${priceLabel}
    </button>
  </div>`;
}

function injectBannerIntoBody(html, bannerHtml) {
  const bodyOpenMatch = html.match(/<body[^>]*>/i);
  if (!bodyOpenMatch) {
    return bannerHtml + html;
  }
  const insertPos = bodyOpenMatch.index + bodyOpenMatch[0].length;
  return html.slice(0, insertPos) + bannerHtml + html.slice(insertPos);
}

/**
 * Slices a paid HTML quiz on the server so locked questions never leave the backend.
 */
export function buildPreviewHtml(htmlContent, options = {}) {
  const mcqLimit = Math.max(1, Number(options.mcqLimit ?? 5));
  const tfLimit = Math.max(0, Number(options.tfLimit ?? 1));
  const essayLimit = Math.max(0, Number(options.essayLimit ?? 1));
  const priceFormatted = options.priceFormatted || '';

  const meta = analyzeQuizHtml(htmlContent);
  const extracted = extractBalancedJsonObject(htmlContent);

  if (meta.schemaType === 'decuong_v1' && extracted) {
    const cloned = structuredClone(extracted.parsed);
    let remainingMcq = mcqLimit;
    const slicedLessons = [];

    for (const lesson of cloned.mcq_lessons || []) {
      if (remainingMcq <= 0) break;
      const qs = Array.isArray(lesson.questions) ? lesson.questions.slice(0, remainingMcq) : [];
      if (qs.length > 0) {
        slicedLessons.push({ ...lesson, questions: qs });
        remainingMcq -= qs.length;
      }
    }

    cloned.mcq_lessons = slicedLessons;
    if (Array.isArray(cloned.tf_questions)) {
      cloned.tf_questions = cloned.tf_questions.slice(0, tfLimit);
    }
    if (Array.isArray(cloned.essay_questions)) {
      cloned.essay_questions = cloned.essay_questions.slice(0, essayLimit);
    }

    const shownCount =
      slicedLessons.reduce((s, l) => s + l.questions.length, 0) +
      (cloned.tf_questions?.length || 0) +
      (cloned.essay_questions?.length || 0);

    const replaced =
      htmlContent.slice(0, extracted.startIndex) +
      JSON.stringify(cloned) +
      htmlContent.slice(extracted.endIndex);

    return injectBannerIntoBody(
      replaced,
      buildTrialBannerHtml({ shownCount, totalCount: meta.totalQuestions, priceFormatted })
    );
  }

  if (meta.schemaType === 'quizdata_v1' && extracted) {
    const cloned = structuredClone(extracted.parsed);
    let remaining = mcqLimit;
    const slicedParts = [];

    for (const part of cloned.parts || []) {
      if (remaining <= 0) break;
      const slicedBlocks = [];
      for (const blk of part.blocks || []) {
        if (remaining <= 0) break;
        const qs = Array.isArray(blk.questions) ? blk.questions.slice(0, remaining) : [];
        if (qs.length > 0) {
          slicedBlocks.push({ ...blk, questions: qs });
          remaining -= qs.length;
        }
      }
      if (slicedBlocks.length > 0) {
        slicedParts.push({ ...part, blocks: slicedBlocks });
      }
    }

    cloned.parts = slicedParts;
    const shownCount = mcqLimit - remaining;
    const replaced =
      htmlContent.slice(0, extracted.startIndex) +
      JSON.stringify(cloned) +
      htmlContent.slice(extracted.endIndex);

    return injectBannerIntoBody(
      replaced,
      buildTrialBannerHtml({ shownCount, totalCount: meta.totalQuestions, priceFormatted })
    );
  }

  // Safe generic preview: extract plain-text excerpts of first `mcqLimit` question blocks
  // so arbitrary HTML structure never leaks later locked questions or embedded scripts.
  const blockRe = /<div[^>]*class=["'][^"']*question-card[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi;
  const samples = [];
  let m;
  while ((m = blockRe.exec(htmlContent)) !== null && samples.length < mcqLimit) {
    const cleanText = decodeBasicEntities(m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).slice(0, 320);
    if (cleanText) samples.push(cleanText);
  }

  if (samples.length === 0) {
    const bodyText = decodeBasicEntities(
      htmlContent
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
    ).slice(0, 600);
    samples.push(bodyText || meta.title);
  }

  const banner = buildTrialBannerHtml({
    shownCount: samples.length,
    totalCount: meta.totalQuestions,
    priceFormatted
  });

  const sampleCardsHtml = samples
    .map(
      (txt, idx) => `
      <div style="background:#fff;border:1px solid #cbd5e1;border-radius:16px;padding:16px 20px;margin-bottom:12px;box-shadow:0 1px 3px rgba(15,23,42,0.05);">
        <div style="font-size:12px;font-weight:700;color:#4f46e5;margin-bottom:6px;">Xem trước mẫu #${idx + 1}</div>
        <div style="font-size:14px;color:#1e293b;line-height:1.6;">${escapeHtml(txt)}</div>
      </div>`
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Xem thử: ${escapeHtml(meta.title)}</title>
</head>
<body style="margin:0;background:#f8fafc;font-family:system-ui,-apple-system,sans-serif;color:#0f172a;">
  ${banner}
  <main style="max-width:820px;margin:24px auto;padding:0 16px;">
    <h1 style="font-size:20px;margin-bottom:8px;">${escapeHtml(meta.title)}</h1>
    <p style="font-size:13px;color:#475569;margin-bottom:20px;">Bản xem trước trích xuất an toàn ${samples.length} phần đầu tiên. Mở khóa để tương tác toàn bộ giao diện chấm điểm và tải file HTML gốc.</p>
    ${sampleCardsHtml}
  </main>
</body>
</html>`;
}
