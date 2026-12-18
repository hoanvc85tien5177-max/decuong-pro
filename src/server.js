import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createStore } from './lib/store.js';
import { analyzeQuizHtml, buildPreviewHtml } from './lib/htmlParser.js';

const MAX_BODY_BYTES = 12 * 1024 * 1024;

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

function sendHtml(res, status, html, extraHeaders = {}) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    ...extraHeaders
  });
  res.end(html);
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

export async function createAppServer({ dataDir, publicDir }) {
  const store = createStore(dataDir);
  await store.init();
  const resolvedPublicDir = path.resolve(publicDir);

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
        const result = await store.activateSubscription(body.code, {
          userId: currentUser ? currentUser.id : null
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
        const token = urlObj.searchParams.get('token') || extractBearerToken(req) || '';

        const record = await store.getDeckHtml(deckId, {
          countView: action === 'preview' || action === 'full',
          countDownload: action === 'download'
        });
        if (!record) {
          return sendJson(res, 404, { ok: false, error: 'Không tìm thấy tài liệu này' });
        }

        const { deck, html } = record;
        const hasDeviceHint = Boolean(deviceMeta.deviceId || deviceMeta.userAgent);
        const authorized = await store.canAccessDeck(deck, token, {
          deviceMeta: hasDeviceHint ? deviceMeta : null,
          trackStudy: action === 'full' || action === 'download'
        });

        if (action === 'preview') {
          if (authorized) {
            return sendHtml(res, 200, html);
          }
          const planHint =
            deck.category === 'extra'
              ? 'Tài liệu ngoài • Đăng ký Gói 30.000đ (2 tháng) để kích hoạt tài khoản'
              : `Đăng ký Gói ${deck.grade} • 15.000đ / 2 tháng để kích hoạt tài khoản`;
          const sliced = buildPreviewHtml(html, {
            mcqLimit: deck.previewLimit || 5,
            tfLimit: 1,
            essayLimit: 1,
            planHint
          });
          return sendHtml(res, 200, sliced);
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

        if (action === 'full') {
          return sendHtml(res, 200, html);
        }

        if (action === 'download') {
          const safeFileName = (deck.fileName || `${deck.title}.html`).replace(/["\r\n]/g, '');
          const encodedName = encodeURIComponent(safeFileName);
          return sendHtml(res, 200, html, {
            'content-disposition': `attachment; filename="tai-lieu.html"; filename*=UTF-8''${encodedName}`
          });
        }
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
          return sendJson(res, 201, { ok: true, deck });
        }

        const adminDeckMatch = pathname.match(/^\/api\/admin\/decks\/([a-zA-Z0-9_-]+)$/);
        if (adminDeckMatch) {
          const deckId = adminDeckMatch[1];
          if (method === 'PATCH') {
            const body = await readJsonBody(req);
            const deck = await store.updateDeck(deckId, body);
            if (!deck) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy tài liệu' });
            return sendJson(res, 200, { ok: true, deck });
          }
          if (method === 'DELETE') {
            const removed = await store.deleteDeck(deckId);
            if (!removed) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy tài liệu' });
            return sendJson(res, 200, { ok: true });
          }
        }

        const userActionMatch = pathname.match(/^\/api\/admin\/users\/([a-zA-Z0-9_-]+)\/(grant|lock|unlock)$/);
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

  return { server, store };
}
