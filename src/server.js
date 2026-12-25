import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { createStore } from './lib/store.js';
import { analyzeQuizHtml, buildPreviewHtml, optimizeDeckHtmlForPlayer } from './lib/htmlParser.js';

const MAX_BODY_BYTES = 12 * 1024 * 1024;
const GEMINI_MODEL_CANDIDATES = [
  { model: 'gemini-3.5-flash-lite', thinkingLevel: 'low', timeoutMs: 15_000 },
  { model: 'gemini-4-hydrogen', thinkingLevel: 'low', timeoutMs: 18_000 },
  { model: 'gemini-3.1-flash-lite', thinkingLevel: 'minimal', timeoutMs: 12_000 }
];
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1/interactions';
const AI_RATE_LIMIT_MAX = 20;
const AI_RATE_LIMIT_WINDOW_MS = 60_000;
const AI_SYSTEM_INSTRUCTION =
  'Bạn là trợ lý học tập Gemini tích hợp ngay trong đề cương ĐềCươngPro. ' +
  'Hãy trả lời bằng tiếng Việt rõ ràng, thân thiện, ngắn gọn nhưng giải thích kỹ càng từng bước để học sinh THPT hiểu bản chất. ' +
  'Nếu học sinh nghi ngờ câu hỏi hoặc đáp án trong đề bị sai/chưa chuẩn, hãy kiểm tra lại cẩn thận, chỉ rõ lỗi sai (nếu có) và đề xuất đáp án/cách sửa chính xác kèm lý do. ' +
  'Chỉ dùng chữ thuần, gạch đầu dòng và in đậm (**...**) khi cần; không dùng emoji.';

function sanitizeGeminiError(rawMsg, apiKey) {
  let msg = String(rawMsg || '').replace(/\s+/g, ' ').trim();
  if (apiKey) {
    msg = msg.split(apiKey).join('[REDACTED]');
  }
  msg = msg.replace(/AIza[0-9A-Za-z\-_]{10,}/g, '[REDACTED]');
  return msg.slice(0, 180);
}

function extractGeminiOutputText(data) {
  const parts = [];
  if (Array.isArray(data?.steps)) {
    for (const step of data.steps) {
      if (step?.type !== 'model_output' || !Array.isArray(step.content)) continue;
      for (const item of step.content) {
        if (item?.type === 'text' && typeof item.text === 'string') {
          parts.push(item.text);
        }
      }
    }
  }
  const joined = parts.join('').trim();
  if (joined) return joined;
  if (typeof data?.output_text === 'string') return data.output_text.trim();
  return '';
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  });
  res.end(JSON.stringify(payload));
}

function sendCompiledHtml(req, res, status, compiled) {
  const ifNoneMatch = String(req.headers['if-none-match'] || '').trim();
  if (ifNoneMatch && ifNoneMatch === compiled.etag) {
    res.writeHead(304, {
      etag: compiled.etag,
      'cache-control': 'private, no-cache',
      vary: 'Accept-Encoding'
    });
    return res.end();
  }

  const acceptEnc = String(req.headers['accept-encoding'] || '');
  const useGzip = /\bgzip\b/i.test(acceptEnc) && compiled.gzipBuf;
  const headers = {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'private, no-cache',
    etag: compiled.etag,
    vary: 'Accept-Encoding'
  };

  if (useGzip) {
    headers['content-encoding'] = 'gzip';
    headers['content-length'] = compiled.gzipBuf.length;
    res.writeHead(status, headers);
    return res.end(compiled.gzipBuf);
  }

  headers['content-length'] = compiled.utf8Buf.length;
  res.writeHead(status, headers);
  return res.end(compiled.utf8Buf);
}

function extractBearerToken(req) {
  const auth = String(req.headers.authorization || '');
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function extractDeviceMeta(req, urlObj = null) {
  const headerDid = String(req.headers['x-device-id'] || '').trim();
  const queryDid = urlObj ? String(urlObj.searchParams.get('did') || '').trim() : '';
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = forwarded || req.socket?.remoteAddress || '127.0.0.1';
  const userAgent = String(req.headers['user-agent'] || '');
  return {
    deviceId: headerDid || queryDid,
    ip,
    userAgent
  };
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      const err = new Error('File tải lên vượt quá giới hạn 12MB');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Dữ liệu JSON không hợp lệ');
    err.status = 400;
    throw err;
  }
}

export async function createAppServer({ dataDir, publicDir, fetchImpl = globalThis.fetch }) {
  const store = createStore(dataDir);
  await store.init();
  const resolvedPublicDir = path.resolve(publicDir);
  const compiledDeckCache = new Map();
  const aiRateBuckets = new Map();

  function checkAiRateLimit(ip) {
    const now = Date.now();
    if (aiRateBuckets.size > 500) {
      for (const [k, timestamps] of aiRateBuckets) {
        const fresh = timestamps.filter((t) => now - t < AI_RATE_LIMIT_WINDOW_MS);
        if (fresh.length === 0) aiRateBuckets.delete(k);
        else aiRateBuckets.set(k, fresh);
      }
    }
    const existing = (aiRateBuckets.get(ip) || []).filter((t) => now - t < AI_RATE_LIMIT_WINDOW_MS);
    if (existing.length >= AI_RATE_LIMIT_MAX) {
      aiRateBuckets.set(ip, existing);
      return false;
    }
    existing.push(now);
    aiRateBuckets.set(ip, existing);
    return true;
  }

  function getOrBuildCompiledDeck(deck, rawHtml, mode) {
    const stamp = deck.updatedAt || deck.createdAt || '';
    const cacheKey = `${deck.id}:${mode}:${deck.previewLimit}:${deck.category}:${deck.grade}:${stamp}`;
    const hit = compiledDeckCache.get(cacheKey);
    if (hit) return hit;

    let finalHtml;
    if (mode === 'full') {
      finalHtml = optimizeDeckHtmlForPlayer(rawHtml);
    } else {
      const planHint =
        deck.category === 'extra'
          ? 'Tài liệu ngoài • Đăng ký Gói 30.000đ (2 tháng) để kích hoạt tài khoản'
          : `Đăng ký Gói ${deck.grade} • 15.000đ / 2 tháng để kích hoạt tài khoản`;
      finalHtml = buildPreviewHtml(rawHtml, {
        mcqLimit: deck.previewLimit || 5,
        tfLimit: 1,
        essayLimit: 1,
        planHint
      });
    }

    const utf8Buf = Buffer.from(finalHtml, 'utf8');
    const gzipBuf = zlib.gzipSync(utf8Buf, { level: zlib.constants.Z_BEST_SPEED });
    const hash = crypto.createHash('sha1').update(utf8Buf).digest('hex').slice(0, 16);
    const etag = `W/"${deck.id}-${mode}-${hash}"`;
    const entry = { utf8Buf, gzipBuf, etag };

    if (compiledDeckCache.size > 120) {
      compiledDeckCache.clear();
    }
    compiledDeckCache.set(cacheKey, entry);
    return entry;
  }

  async function requireAdmin(req, res) {
    const bearerToken = extractBearerToken(req);
    const legacyKey = String(req.headers['x-admin-key'] || '');
    const ok = await store.verifyAdminRequest({ bearerToken, legacyKey });
    if (!ok) {
      sendJson(res, 401, { ok: false, error: 'Yêu cầu đăng nhập bằng Tài khoản Admin' });
      return false;
    }
    return true;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', 'http://localhost');
      const pathname = decodeURIComponent(urlObj.pathname);
      const method = req.method || 'GET';
      const deviceMeta = extractDeviceMeta(req, urlObj);

      // --- PUBLIC & AUTH API ---
      if (method === 'GET' && pathname === '/api/bootstrap') {
        const [decks, settings] = await Promise.all([
          store.listPublicDecks(),
          store.getPublicSettings()
        ]);
        return sendJson(res, 200, { ok: true, decks, settings });
      }

      if (method === 'POST' && pathname === '/api/auth/register') {
        const body = await readJsonBody(req);
        const result = await store.registerUser(body, deviceMeta);
        return sendJson(res, 201, result);
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req);
        const result = await store.loginUser(body.username, body.password, deviceMeta);
        if (!result.ok) {
          return sendJson(res, result.locked ? 403 : 401, result);
        }
        return sendJson(res, 200, result);
      }

      if (method === 'GET' && pathname === '/api/auth/me') {
        const token = extractBearerToken(req);
        const rawUser = await store.getUserByToken(token, { includeLocked: true });
        if (!rawUser) {
          return sendJson(res, 401, { ok: false, error: 'Phiên đăng nhập đã hết hạn' });
        }
        if (rawUser.locked && rawUser.role !== 'admin') {
          return sendJson(res, 403, {
            ok: false,
            locked: true,
            lockReason: rawUser.lockReason,
            error: `Tài khoản @${rawUser.username} đã bị khóa: ${rawUser.lockReason}`
          });
        }
        const hb = await store.recordStudyHeartbeat(token, deviceMeta, { isStudying: false });
        if (!hb.ok) {
          return sendJson(res, hb.status || 403, hb);
        }
        const myOrders = await store.listUserOrders(hb.user.id);
        return sendJson(res, 200, { ok: true, user: hb.user, myOrders });
      }

      if (method === 'POST' && pathname === '/api/auth/heartbeat') {
        const token = extractBearerToken(req);
        const body = await readJsonBody(req);
        const isStudying = body.activity === 'studying';
        const hb = await store.recordStudyHeartbeat(token, deviceMeta, { isStudying });
        if (!hb.ok) {
          return sendJson(res, hb.status || 403, hb);
        }
        return sendJson(res, 200, { ok: true, user: hb.user });
      }

      if (method === 'POST' && pathname === '/api/subscriptions/activate') {
        const body = await readJsonBody(req);
        const currentUser = await store.getUserByToken(extractBearerToken(req));
        if (!currentUser) {
          return sendJson(res, 401, {
            ok: false,
            error: 'Vui lòng đăng nhập tài khoản trước khi nhập mã kích hoạt từ Admin'
          });
        }
        const result = await store.activateSubscription(body.code, {
          userId: currentUser.id
        });
        if (!result.valid) {
          return sendJson(res, 400, { ok: false, error: result.reason || 'Mã gói chưa chính xác' });
        }
        return sendJson(res, 200, {
          ok: true,
          passToken: result.passToken,
          user: result.user,
          subscription: result.subscription
        });
      }

      const deckRoute = pathname.match(/^\/api\/decks\/([a-zA-Z0-9_-]+)\/(preview|full|download)$/);
      if (deckRoute && method === 'GET') {
        const [, deckId, action] = deckRoute;

        // Strict copyright & anti-sharing policy: downloading raw .HTML files to computer is disabled
        if (action === 'download') {
          return sendJson(res, 403, {
            ok: false,
            error: 'Chức năng tải file về máy đã bị vô hiệu hóa để bảo vệ bản quyền. Vui lòng đăng nhập tài khoản để làm bài trực tuyến trên web.'
          });
        }

        const token = urlObj.searchParams.get('token') || extractBearerToken(req) || '';
        const record = await store.getDeckHtml(deckId, { countView: true });
        if (!record) {
          return sendJson(res, 404, { ok: false, error: 'Không tìm thấy tài liệu này' });
        }

        const { deck, html } = record;
        const hasDeviceHint = Boolean(deviceMeta.deviceId || deviceMeta.userAgent);
        const authorized = await store.canAccessDeck(deck, token, {
          deviceMeta: hasDeviceHint ? deviceMeta : null,
          trackStudy: action === 'full'
        });

        if (action === 'preview') {
          const compiled = getOrBuildCompiledDeck(deck, html, authorized ? 'full' : 'preview');
          return sendCompiledHtml(req, res, 200, compiled);
        }

        if (!authorized) {
          const maybeUser = await store.getUserByToken(token, { includeLocked: true });
          if (maybeUser?.locked) {
            return sendJson(res, 403, {
              ok: false,
              locked: true,
              lockReason: maybeUser.lockReason,
              error: `Tài khoản @${maybeUser.username} đã bị khóa do dùng chung tài khoản: ${maybeUser.lockReason}`
            });
          }
          const msg =
            deck.category === 'extra'
              ? 'Tài liệu ngoài không bán lẻ — tài khoản của bạn cần kích hoạt Gói Theo Lớp + Tài Liệu Ngoài (30.000đ / 2 tháng).'
              : `Tài khoản của bạn chưa kích hoạt Gói ${deck.grade} (15.000đ hoặc 30.000đ / 2 tháng).`;
          return sendJson(res, 403, { ok: false, error: msg });
        }

        const compiledFull = getOrBuildCompiledDeck(deck, html, 'full');
        return sendCompiledHtml(req, res, 200, compiledFull);
      }

      if (method === 'POST' && pathname === '/api/ai/explain') {
        if (!checkAiRateLimit(deviceMeta.ip)) {
          return sendJson(res, 429, {
            ok: false,
            error: 'Bạn gửi câu hỏi quá nhanh. Vui lòng đợi khoảng 1 phút rồi hỏi tiếp nhé.'
          });
        }

        const rawApiKey = await store.getEffectiveGeminiApiKey();
        const apiKey = String(rawApiKey || '').trim().replace(/^["']|["']$/g, '');
        if (!apiKey) {
          return sendJson(res, 503, {
            ok: false,
            configured: false,
            error: 'Chưa gắn GEMINI_API_KEY. Chủ web hãy vào Quản trị Admin → Tab 5. Cài Đặt (hoặc thêm biến GEMINI_API_KEY trên Render) để bật trợ lý Gemini miễn phí.'
          });
        }

        const body = await readJsonBody(req);
        const question = String(body.question || '').trim().slice(0, 2000);
        if (question.length < 2) {
          return sendJson(res, 400, {
            ok: false,
            error: 'Vui lòng nhập nội dung câu hỏi hoặc đáp án cần giải thích (ít nhất 2 ký tự).'
          });
        }

        const deckTitle = String(body.deckTitle || '').trim().slice(0, 200);
        const subject = String(body.subject || '').trim().slice(0, 80);
        const grade = String(body.grade || '').trim().slice(0, 40);
        const historyItems = Array.isArray(body.history) ? body.history.slice(-6) : [];

        const contextLines = [];
        if (deckTitle || subject || grade) {
          const metaParts = [deckTitle, subject, grade].filter(Boolean).join(' • ');
          contextLines.push(`Bối cảnh tài liệu đang mở: ${metaParts}`);
        }
        if (historyItems.length > 0) {
          contextLines.push('Lịch sử trao đổi gần đây:');
          for (const turn of historyItems) {
            const txt = String(turn?.text || '').trim().slice(0, 1000);
            if (!txt) continue;
            const label = turn?.role === 'model' ? 'Gemini' : 'Học sinh';
            contextLines.push(`${label}: ${txt}`);
          }
        }
        contextLines.push(`Câu hỏi mới của học sinh:\n${question}`);
        const promptInput = contextLines.join('\n\n');

        let lastStatus = 0;
        let lastErrText = '';
        let timedOut = false;

        for (const candidate of GEMINI_MODEL_CANDIDATES) {
          const ac = new AbortController();
          const timer = setTimeout(() => ac.abort(), candidate.timeoutMs);
          try {
            const upstream = await fetchImpl(GEMINI_ENDPOINT, {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'x-goog-api-key': apiKey
              },
              body: JSON.stringify({
                model: candidate.model,
                system_instruction: AI_SYSTEM_INSTRUCTION,
                input: promptInput,
                store: false,
                generation_config: {
                  max_output_tokens: 2048,
                  thinking_level: candidate.thinkingLevel
                }
              }),
              signal: ac.signal
            });

            const rawText = await upstream.text();
            let parsed = null;
            try {
              parsed = rawText ? JSON.parse(rawText) : null;
            } catch {
              parsed = null;
            }

            if (upstream.ok) {
              const answer = extractGeminiOutputText(parsed);
              if (answer) {
                return sendJson(res, 200, { ok: true, model: candidate.model, answer });
              }
              lastStatus = 502;
              lastErrText = 'Phản hồi rỗng từ Gemini';
              console.error('[Gemini AI]', candidate.model, 'empty output');
              continue;
            }

            lastStatus = upstream.status;
            const upstreamMsg = parsed?.error?.message || rawText || '';
            lastErrText = sanitizeGeminiError(upstreamMsg, apiKey);
            console.error('[Gemini AI]', candidate.model, `HTTP ${upstream.status}`, lastErrText);

            if (upstream.status === 401 || upstream.status === 403) {
              return sendJson(res, 502, {
                ok: false,
                error: 'GEMINI_API_KEY chưa hợp lệ hoặc chưa được bật quyền gọi Gemini API. Chủ web vui lòng kiểm tra lại key trong Quản trị Admin → Tab 5.'
              });
            }
          } catch (err) {
            if (err?.name === 'AbortError') {
              timedOut = true;
              lastStatus = 504;
              lastErrText = 'Quá thời gian phản hồi';
              console.error('[Gemini AI]', candidate.model, 'timeout after', candidate.timeoutMs, 'ms');
            } else {
              lastStatus = 502;
              lastErrText = sanitizeGeminiError(err?.message || 'Lỗi mạng', apiKey);
              console.error('[Gemini AI]', candidate.model, 'network error:', lastErrText);
            }
          } finally {
            clearTimeout(timer);
          }
        }

        if (lastStatus === 429) {
          return sendJson(res, 502, {
            ok: false,
            error: 'Hạn mức Gemini miễn phí tạm đầy. Vui lòng đợi khoảng 1 phút rồi thử gửi lại nhé.'
          });
        }
        if (timedOut && lastStatus === 504) {
          return sendJson(res, 502, {
            ok: false,
            error: 'Trợ lý Gemini phản hồi quá lâu. Vui lòng thử gửi lại câu hỏi ngắn gọn hơn.'
          });
        }
        const detailTag = lastStatus ? ` (HTTP ${lastStatus})` : '';
        return sendJson(res, 502, {
          ok: false,
          error: `Không thể kết nối tới trợ lý Gemini lúc này${detailTag}. ${lastErrText ? `Chi tiết: ${lastErrText}` : 'Vui lòng thử lại sau.'}`
        });
      }

      if (method === 'POST' && pathname === '/api/orders') {
        const body = await readJsonBody(req);
        const currentUser = await store.getUserByToken(extractBearerToken(req));
        const order = await store.createOrder({
          ...body,
          userId: currentUser ? currentUser.id : body.userId
        });
        return sendJson(res, 201, { ok: true, order });
      }

      // --- ADMIN PROTECTED API ---
      if (pathname.startsWith('/api/admin/')) {
        if (!(await requireAdmin(req, res))) return;

        if (method === 'GET' && pathname === '/api/admin/dashboard') {
          const dashboard = await store.getAdminDashboard();
          return sendJson(res, 200, { ok: true, ...dashboard });
        }

        if (method === 'POST' && pathname === '/api/admin/security/scan') {
          const report = await store.runSecurityScan();
          return sendJson(res, 200, { ok: true, report });
        }

        if (method === 'POST' && pathname === '/api/admin/analyze') {
          const body = await readJsonBody(req);
          const meta = analyzeQuizHtml(body.htmlContent, body.filename);
          return sendJson(res, 200, { ok: true, meta });
        }

        if (method === 'POST' && pathname === '/api/admin/decks') {
          const body = await readJsonBody(req);
          const deck = await store.createDeck(body);
          compiledDeckCache.clear();
          return sendJson(res, 201, { ok: true, deck });
        }

        const adminDeckMatch = pathname.match(/^\/api\/admin\/decks\/([a-zA-Z0-9_-]+)$/);
        if (adminDeckMatch) {
          const deckId = adminDeckMatch[1];
          if (method === 'PATCH') {
            const body = await readJsonBody(req);
            const deck = await store.updateDeck(deckId, body);
            if (!deck) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy tài liệu' });
            compiledDeckCache.clear();
            return sendJson(res, 200, { ok: true, deck });
          }
          if (method === 'DELETE') {
            const removed = await store.deleteDeck(deckId);
            if (!removed) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy tài liệu' });
            compiledDeckCache.clear();
            return sendJson(res, 200, { ok: true });
          }
        }

        const userActionMatch = pathname.match(/^\/api\/admin\/users\/([a-zA-Z0-9_-]+)\/(grant|lock|unlock|credentials)$/);
        if (userActionMatch && method === 'POST') {
          const [, targetUserId, action] = userActionMatch;
          const body = await readJsonBody(req);
          if (action === 'grant') {
            const granted = await store.grantPlanToUser(targetUserId, body);
            if (!granted) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy tài khoản' });
            return sendJson(res, 200, { ok: true, ...granted });
          }
          if (action === 'lock') {
            const user = await store.lockUserAccount(targetUserId, body);
            if (!user) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy tài khoản học viên' });
            return sendJson(res, 200, { ok: true, user });
          }
          if (action === 'unlock') {
            const user = await store.unlockUserAccount(targetUserId, {
              resetDevices: body.resetDevices !== false
            });
            if (!user) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy tài khoản' });
            return sendJson(res, 200, { ok: true, user });
          }
          if (action === 'credentials') {
            const user = await store.updateUserCredentials(targetUserId, body);
            if (!user) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy tài khoản học viên' });
            return sendJson(res, 200, { ok: true, user });
          }
        }

        const userRevokeMatch = pathname.match(/^\/api\/admin\/users\/([a-zA-Z0-9_-]+)\/subscriptions\/([a-zA-Z0-9_-]+)$/);
        if (userRevokeMatch && method === 'DELETE') {
          const ok = await store.revokeUserSubscription(userRevokeMatch[1], userRevokeMatch[2]);
          if (!ok) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy gói của người dùng' });
          return sendJson(res, 200, { ok: true });
        }

        if (method === 'POST' && pathname === '/api/admin/subscriptions') {
          const body = await readJsonBody(req);
          const entry = await store.createSubscriptionCode(body);
          return sendJson(res, 201, { ok: true, entry });
        }

        const subDeleteMatch = pathname.match(/^\/api\/admin\/subscriptions\/([a-zA-Z0-9_-]+)$/);
        if (subDeleteMatch && method === 'DELETE') {
          const removed = await store.deleteSubscriptionCode(subDeleteMatch[1]);
          if (!removed) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy mã gói' });
          return sendJson(res, 200, { ok: true });
        }

        const adminOrderApprove = pathname.match(/^\/api\/admin\/orders\/([a-zA-Z0-9_-]+)\/approve$/);
        if (adminOrderApprove && method === 'POST') {
          const result = await store.approveOrder(adminOrderApprove[1]);
          if (!result) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy đơn' });
          return sendJson(res, 200, { ok: true, ...result });
        }

        if (method === 'PUT' && pathname === '/api/admin/settings') {
          const body = await readJsonBody(req);
          const settings = await store.updateSettings(body);
          return sendJson(res, 200, { ok: true, settings });
        }
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { ok: false, error: 'API endpoint không tồn tại' });
      }

      // --- STATIC ASSETS ---
      if (method === 'GET' || method === 'HEAD') {
        const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const candidate = path.resolve(resolvedPublicDir, relPath);
        if (!candidate.startsWith(resolvedPublicDir)) {
          return sendJson(res, 403, { ok: false, error: 'Forbidden' });
        }

        try {
          const stat = await fs.stat(candidate);
          if (stat.isFile()) {
            const ext = path.extname(candidate).toLowerCase();
            const content = await fs.readFile(candidate);
            res.writeHead(200, {
              'content-type': MIME_TYPES[ext] || 'application/octet-stream',
              'cache-control': 'no-cache'
            });
            return res.end(method === 'HEAD' ? undefined : content);
          }
        } catch {
          if (!path.extname(relPath)) {
            try {
              const indexBuf = await fs.readFile(path.join(resolvedPublicDir, 'index.html'));
              res.writeHead(200, {
                'content-type': 'text/html; charset=utf-8',
                'cache-control': 'no-cache'
              });
              return res.end(method === 'HEAD' ? undefined : indexBuf);
            } catch {
              // Fall through
            }
          }
        }
      }

      sendJson(res, 404, { ok: false, error: 'Không tìm thấy trang' });
    } catch (err) {
      const status = err.status || 400;
      sendJson(res, status, { ok: false, error: err.message || 'Lỗi máy chủ' });
    }
  });

  server.on('close', () => {
    store.dispose?.();
    compiledDeckCache.clear();
  });

  return { server, store };
}
