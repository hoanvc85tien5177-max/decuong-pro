import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createStore } from './lib/store.js';
import { analyzeQuizHtml, buildPreviewHtml } from './lib/htmlParser.js';

const MAX_BODY_BYTES = 12 * 1024 * 1024; // 12 MB for large self-contained HTML decks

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

function formatVnd(amount) {
  return `${Number(amount || 0).toLocaleString('vi-VN')}đ`;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  });
  res.end(body);
}

function sendHtml(res, status, html, extraHeaders = {}) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    ...extraHeaders
  });
  res.end(html);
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

  async function isAuthorizedForFullDeck(deck, urlObj) {
    if (deck.price === 0) return true;
    const token = urlObj.searchParams.get('token') || '';
    if (token && (await store.verifyPassToken(deck.id, token))) {
      return true;
    }
    const code = urlObj.searchParams.get('code') || '';
    if (code) {
      const res = await store.verifyUnlockCode(deck.id, code, { consume: false });
      return res.valid;
    }
    return false;
  }

  async function requireAdmin(req, res) {
    const key = req.headers['x-admin-key'] || '';
    const ok = await store.verifyAdminKey(String(key));
    if (!ok) {
      sendJson(res, 401, { ok: false, error: 'Phiên Admin không hợp lệ hoặc sai mật khẩu' });
      return false;
    }
    return true;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', 'http://localhost');
      const pathname = decodeURIComponent(urlObj.pathname);
      const method = req.method || 'GET';

      // --- PUBLIC API ---
      if (method === 'GET' && pathname === '/api/bootstrap') {
        const [decks, settings] = await Promise.all([
          store.listPublicDecks(),
          store.getPublicSettings()
        ]);
        return sendJson(res, 200, { ok: true, decks, settings });
      }

      const deckRoute = pathname.match(/^\/api\/decks\/([a-zA-Z0-9_-]+)\/(preview|full|download|unlock)$/);
      if (deckRoute) {
        const [, deckId, action] = deckRoute;

        if (method === 'POST' && action === 'unlock') {
          const body = await readJsonBody(req);
          const check = await store.verifyUnlockCode(deckId, body.code, { consume: true });
          if (!check.valid) {
            return sendJson(res, 400, { ok: false, error: check.reason || 'Mã mở khóa không đúng' });
          }
          return sendJson(res, 200, {
            ok: true,
            accessType: check.accessType,
            passToken: check.passToken
          });
        }

        const record = await store.getDeckHtml(deckId, { countView: action === 'preview' || action === 'full' });
        if (!record) {
          return sendJson(res, 404, { ok: false, error: 'Không tìm thấy đề này' });
        }

        const { deck, html } = record;

        if (method === 'GET' && action === 'preview') {
          if (await isAuthorizedForFullDeck(deck, urlObj)) {
            return sendHtml(res, 200, html);
          }
          const sliced = buildPreviewHtml(html, {
            mcqLimit: deck.previewLimit || 5,
            tfLimit: 1,
            essayLimit: 1,
            priceFormatted: formatVnd(deck.price)
          });
          return sendHtml(res, 200, sliced);
        }

        if (method === 'GET' && action === 'full') {
          if (!(await isAuthorizedForFullDeck(deck, urlObj))) {
            return sendJson(res, 403, { ok: false, error: 'Đề này cần mở khóa trước khi xem toàn bộ' });
          }
          return sendHtml(res, 200, html);
        }

        if (method === 'GET' && action === 'download') {
          if (!(await isAuthorizedForFullDeck(deck, urlObj))) {
            return sendJson(res, 403, { ok: false, error: 'Vui lòng nhập mã mở khóa để tải file HTML gốc' });
          }
          const safeFileName = (deck.fileName || `${deck.title}.html`).replace(/["\r\n]/g, '');
          const encodedName = encodeURIComponent(safeFileName);
          return sendHtml(res, 200, html, {
            'content-disposition': `attachment; filename="decuong.html"; filename*=UTF-8''${encodedName}`
          });
        }
      }

      if (method === 'POST' && pathname === '/api/vip/unlock') {
        const body = await readJsonBody(req);
        const check = await store.verifyUnlockCode('VIP_COMBO', body.code, { consume: true });
        if (!check.valid || check.accessType !== 'vip_combo') {
          return sendJson(res, 400, { ok: false, error: check.reason || 'Mã Combo VIP không chính xác' });
        }
        return sendJson(res, 200, {
          ok: true,
          accessType: 'vip_combo',
          passToken: check.passToken
        });
      }

      if (method === 'POST' && pathname === '/api/orders') {
        const body = await readJsonBody(req);
        const order = await store.createOrder(body);
        return sendJson(res, 201, { ok: true, order });
      }

      if (method === 'POST' && pathname === '/api/custom-requests') {
        const body = await readJsonBody(req);
        const request = await store.createCustomRequest(body);
        return sendJson(res, 201, { ok: true, request });
      }

      // --- ADMIN API ---
      if (method === 'POST' && pathname === '/api/admin/login') {
        const body = await readJsonBody(req);
        const ok = await store.verifyAdminKey(String(body.password || ''));
        if (!ok) {
          return sendJson(res, 401, { ok: false, error: 'Mật khẩu Admin chưa chính xác' });
        }
        return sendJson(res, 200, { ok: true });
      }

      if (pathname.startsWith('/api/admin/')) {
        if (!(await requireAdmin(req, res))) return;

        if (method === 'GET' && pathname === '/api/admin/dashboard') {
          const dashboard = await store.getAdminDashboard();
          return sendJson(res, 200, { ok: true, ...dashboard });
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

        const adminDeckMatch = pathname.match(/^\/api\/admin\/decks\/([a-zA-Z0-9_-]+)(?:\/(codes))?$/);
        if (adminDeckMatch) {
          const [, deckId, sub] = adminDeckMatch;
          if (!sub && method === 'PATCH') {
            const body = await readJsonBody(req);
            const deck = await store.updateDeck(deckId, body);
            if (!deck) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy đề' });
            return sendJson(res, 200, { ok: true, deck });
          }
          if (!sub && method === 'DELETE') {
            const removed = await store.deleteDeck(deckId);
            if (!removed) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy đề' });
            return sendJson(res, 200, { ok: true });
          }
          if (sub === 'codes' && method === 'POST') {
            const body = await readJsonBody(req);
            const entry = await store.generateUnlockCode(deckId, body);
            if (!entry) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy đề' });
            return sendJson(res, 201, { ok: true, entry });
          }
        }

        const adminOrderApprove = pathname.match(/^\/api\/admin\/orders\/([a-zA-Z0-9_-]+)\/approve$/);
        if (adminOrderApprove && method === 'POST') {
          const result = await store.approveOrder(adminOrderApprove[1]);
          if (!result) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy đơn' });
          return sendJson(res, 200, { ok: true, ...result });
        }

        const adminCustomMatch = pathname.match(/^\/api\/admin\/custom-requests\/([a-zA-Z0-9_-]+)$/);
        if (adminCustomMatch && method === 'PATCH') {
          const body = await readJsonBody(req);
          const updated = await store.updateCustomRequestStatus(adminCustomMatch[1], body.status);
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Không tìm thấy yêu cầu' });
          return sendJson(res, 200, { ok: true, request: updated });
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

      // --- STATIC ASSETS (SPA FRONTEND) ---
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
          // Fall back to index.html for SPA client routes if index.html exists
          if (!path.extname(relPath)) {
            try {
              const indexBuf = await fs.readFile(path.join(resolvedPublicDir, 'index.html'));
              res.writeHead(200, {
                'content-type': 'text/html; charset=utf-8',
                'cache-control': 'no-cache'
              });
              return res.end(method === 'HEAD' ? undefined : indexBuf);
            } catch {
              // Fall through to 404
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
