import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { analyzeQuizHtml } from './htmlParser.js';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;

function normalizeCode(raw = '') {
  return String(raw).trim().toUpperCase();
}

function makeId(prefix = 'dk') {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

function signPassToken(scope, secret) {
  const payload = Buffer.from(JSON.stringify({ scope, iat: Date.now() }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyPassTokenWithSecret(deckId, token, secret) {
  if (typeof token !== 'string' || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return false;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const bufA = Buffer.from(sig);
  const bufB = Buffer.from(expected);
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return parsed.scope === '*' || parsed.scope === deckId;
  } catch {
    return false;
  }
}

function toPublicDeck(deck) {
  const { unlockCodes, fileName, ...rest } = deck;
  return rest;
}

export function createStore(dataDir) {
  const uploadsDir = path.join(dataDir, 'uploads');
  const dbPath = path.join(dataDir, 'db.json');

  let writeChain = Promise.resolve();
  function withLock(fn) {
    const next = writeChain.then(fn, fn);
    writeChain = next.catch(() => {});
    return next;
  }

  function defaultDb() {
    return {
      settings: {
        shopName: 'ĐềCươngPro',
        shopTagline: 'Kho Đề Luyện Thi Tương Tác Chấm Ngay • Săn 9+ Ăn Tết Ngon',
        campaignBanner: 'Lì Xì Đầu Xuân: Mua Combo VIP Mở Khóa Toàn Bộ Kho Đề Giảm 45%',
        bankId: 'MB',
        bankName: 'MBBank',
        accountNo: '0999888777',
        accountName: 'CHU SHOP DE CUONG PRO',
        zaloUrl: 'https://zalo.me/0900000000',
        messengerUrl: 'https://m.me/decuongpro',
        contactPhone: '0900.000.000',
        vipComboTitle: 'Combo VIP Toàn Kho Đề Ôn Thi & Đón Tết',
        vipComboPrice: 49000,
        vipComboOriginalPrice: 99000,
        vipComboCode: 'VIPTET2027',
        vipIssuedCodes: [],
        adminPassword: process.env.ADMIN_PASSWORD || 'tet2027',
        hmacSecret: crypto.randomBytes(32).toString('hex')
      },
      decks: [],
      orders: [],
      customRequests: []
    };
  }

  async function readDb() {
    try {
      const txt = await fs.readFile(dbPath, 'utf8');
      return JSON.parse(txt);
    } catch {
      const fresh = defaultDb();
      await writeDb(fresh);
      return fresh;
    }
  }

  async function writeDb(data) {
    await fs.mkdir(uploadsDir, { recursive: true });
    const tmp = `${dbPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
    try {
      await fs.rename(tmp, dbPath);
    } catch {
      await fs.copyFile(tmp, dbPath);
      await fs.unlink(tmp).catch(() => {});
    }
  }

  return {
    async init() {
      await fs.mkdir(uploadsDir, { recursive: true });
      await readDb();
    },

    async listPublicDecks() {
      const db = await readDb();
      return db.decks
        .slice()
        .sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)) || b.createdAt.localeCompare(a.createdAt))
        .map(toPublicDeck);
    },

    async listAdminDecks() {
      const db = await readDb();
      return db.decks.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async createDeck(input) {
      return withLock(async () => {
        const htmlContent = String(input?.htmlContent || '');
        if (!htmlContent.trim() || !/<html|<body|<!doctype|<script|<div/i.test(htmlContent)) {
          throw new Error('File tải lên phải là tài liệu HTML hợp lệ');
        }

        const filename = String(input?.filename || 'deck.html');
        const meta = analyzeQuizHtml(htmlContent, filename);
        const id = makeId('deck');
        const price = Math.max(0, Math.round(Number(input?.price ?? 0)));
        const originalPrice = Math.max(price, Math.round(Number(input?.originalPrice ?? (price > 0 ? Math.round(price * 1.8) : 0))));
        const previewLimit = Math.max(1, Math.min(30, Math.round(Number(input?.previewLimit ?? 5))));

        const rawCodes = Array.isArray(input?.unlockCodes)
          ? input.unlockCodes
          : typeof input?.unlockCodes === 'string' && input.unlockCodes.trim()
            ? input.unlockCodes.split(/[,;\n]+/)
            : [];

        const unlockCodes = rawCodes
          .map((c) => (typeof c === 'string' ? { code: normalizeCode(c), maxUses: null, usedCount: 0 } : {
            code: normalizeCode(c.code),
            maxUses: c.maxUses ?? null,
            usedCount: Number(c.usedCount ?? 0)
          }))
          .filter((c) => c.code.length >= 3);

        if (price > 0 && unlockCodes.length === 0) {
          unlockCodes.push({
            code: `DC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
            maxUses: null,
            usedCount: 0
          });
        }

        const deck = {
          id,
          fileName: filename,
          title: String(input?.title || meta.title).trim(),
          subtitle: String(input?.subtitle || meta.subtitle).trim(),
          subject: String(input?.subject || meta.subject).trim(),
          grade: String(input?.grade || meta.grade).trim(),
          schemaType: meta.schemaType,
          mcqCount: meta.mcqCount,
          tfCount: meta.tfCount,
          tfItemCount: meta.tfItemCount,
          essayCount: meta.essayCount,
          totalQuestions: meta.totalQuestions,
          price,
          originalPrice,
          previewLimit,
          badge: String(input?.badge || (price === 0 ? 'Miễn phí 0đ' : 'Đề VIP Tương Tác')).trim(),
          featured: Boolean(input?.featured ?? price > 0),
          views: Number(input?.views ?? 0),
          unlocks: Number(input?.unlocks ?? 0),
          unlockCodes,
          createdAt: new Date().toISOString()
        };

        await fs.writeFile(path.join(uploadsDir, `${id}.html`), htmlContent, 'utf8');
        const db = await readDb();
        db.decks.push(deck);
        await writeDb(db);
        return deck;
      });
    },

    async updateDeck(id, patch = {}) {
      if (!SAFE_ID_RE.test(String(id))) return null;
      return withLock(async () => {
        const db = await readDb();
        const idx = db.decks.findIndex((d) => d.id === id);
        if (idx === -1) return null;

        const cur = db.decks[idx];
        const nextPrice = patch.price !== undefined ? Math.max(0, Math.round(Number(patch.price))) : cur.price;
        const updated = {
          ...cur,
          title: patch.title !== undefined ? String(patch.title).trim() : cur.title,
          subtitle: patch.subtitle !== undefined ? String(patch.subtitle).trim() : cur.subtitle,
          subject: patch.subject !== undefined ? String(patch.subject).trim() : cur.subject,
          grade: patch.grade !== undefined ? String(patch.grade).trim() : cur.grade,
          price: nextPrice,
          originalPrice: patch.originalPrice !== undefined ? Math.max(nextPrice, Math.round(Number(patch.originalPrice))) : cur.originalPrice,
          previewLimit: patch.previewLimit !== undefined ? Math.max(1, Math.min(30, Math.round(Number(patch.previewLimit)))) : cur.previewLimit,
          badge: patch.badge !== undefined ? String(patch.badge).trim() : cur.badge,
          featured: patch.featured !== undefined ? Boolean(patch.featured) : cur.featured
        };

        db.decks[idx] = updated;
        await writeDb(db);
        return updated;
      });
    },

    async deleteDeck(id) {
      if (!SAFE_ID_RE.test(String(id))) return false;
      return withLock(async () => {
        const db = await readDb();
        const before = db.decks.length;
        db.decks = db.decks.filter((d) => d.id !== id);
        if (db.decks.length === before) return false;
        await writeDb(db);
        await fs.unlink(path.join(uploadsDir, `${id}.html`)).catch(() => {});
        return true;
      });
    },

    async getDeckHtml(id, { countView = false } = {}) {
      if (!SAFE_ID_RE.test(String(id))) return null;
      const db = await readDb();
      const deck = db.decks.find((d) => d.id === id);
      if (!deck) return null;
      try {
        const html = await fs.readFile(path.join(uploadsDir, `${id}.html`), 'utf8');
        if (countView) {
          await withLock(async () => {
            const fresh = await readDb();
            const d = fresh.decks.find((x) => x.id === id);
            if (d) {
              d.views = (d.views || 0) + 1;
              await writeDb(fresh);
            }
          });
        }
        return { deck, html };
      } catch {
        return null;
      }
    },

    async generateUnlockCode(deckId, options = {}) {
      if (!SAFE_ID_RE.test(String(deckId))) return null;
      return withLock(async () => {
        const db = await readDb();
        const deck = db.decks.find((d) => d.id === deckId);
        if (!deck) return null;

        const code = normalizeCode(options.code || `TET-${crypto.randomBytes(3).toString('hex')}`);
        const maxUses = options.maxUses !== undefined && options.maxUses !== null ? Math.max(1, Number(options.maxUses)) : null;

        const entry = { code, maxUses, usedCount: 0, createdAt: new Date().toISOString() };
        deck.unlockCodes = Array.isArray(deck.unlockCodes) ? deck.unlockCodes.filter((c) => c.code !== code) : [];
        deck.unlockCodes.push(entry);
        await writeDb(db);
        return entry;
      });
    },

    async verifyUnlockCode(deckId, rawCode, { consume = false } = {}) {
      return withLock(async () => {
        const db = await readDb();
        const code = normalizeCode(rawCode);

        // Allow wildcard VIP verification even with deckId === 'VIP_COMBO'
        const masterVip = normalizeCode(db.settings.vipComboCode);
        if (code && masterVip && code === masterVip) {
          if (consume && SAFE_ID_RE.test(String(deckId))) {
            const d = db.decks.find((x) => x.id === deckId);
            if (d) {
              d.unlocks = (d.unlocks || 0) + 1;
              await writeDb(db);
            }
          }
          return {
            valid: true,
            accessType: 'vip_combo',
            passToken: signPassToken('*', db.settings.hmacSecret)
          };
        }

        const issuedVipList = Array.isArray(db.settings.vipIssuedCodes) ? db.settings.vipIssuedCodes : [];
        const issuedVip = issuedVipList.find((c) => c.code === code);
        if (issuedVip) {
          if (issuedVip.maxUses !== null && issuedVip.usedCount >= issuedVip.maxUses) {
            return { valid: false, reason: 'Mã VIP này đã hết lượt kích hoạt' };
          }
          if (consume) {
            issuedVip.usedCount += 1;
            await writeDb(db);
          }
          return {
            valid: true,
            accessType: 'vip_combo',
            passToken: signPassToken('*', db.settings.hmacSecret)
          };
        }

        if (!SAFE_ID_RE.test(String(deckId))) {
          return { valid: false, reason: 'Không tìm thấy đề' };
        }
        const deck = db.decks.find((d) => d.id === deckId);
        if (!deck) {
          return { valid: false, reason: 'Không tìm thấy đề' };
        }

        if (deck.price === 0) {
          return {
            valid: true,
            accessType: 'free',
            passToken: signPassToken(deck.id, db.settings.hmacSecret)
          };
        }

        if (!code) {
          return { valid: false, reason: 'Vui lòng nhập mã mở khóa' };
        }

        const matched = (deck.unlockCodes || []).find((c) => c.code === code);
        if (!matched) {
          return { valid: false, reason: 'Mã mở khóa không chính xác' };
        }

        if (matched.maxUses !== null && matched.usedCount >= matched.maxUses) {
          return { valid: false, reason: 'Mã mở khóa này đã hết số lượt kích hoạt' };
        }

        if (consume) {
          matched.usedCount = (matched.usedCount || 0) + 1;
          deck.unlocks = (deck.unlocks || 0) + 1;
          await writeDb(db);
        }

        return {
          valid: true,
          accessType: 'deck_code',
          passToken: signPassToken(deck.id, db.settings.hmacSecret)
        };
      });
    },

    async verifyPassToken(deckId, passToken) {
      const db = await readDb();
      return verifyPassTokenWithSecret(deckId, passToken, db.settings.hmacSecret);
    },

    async createOrder(input) {
      return withLock(async () => {
        const db = await readDb();
        const isCombo = input?.deckId === 'VIP_COMBO';
        let deckTitle = db.settings.vipComboTitle;
        let expectedAmount = db.settings.vipComboPrice;

        if (!isCombo) {
          const deck = db.decks.find((d) => d.id === input?.deckId);
          if (!deck) throw new Error('Đề không tồn tại');
          deckTitle = deck.title;
          expectedAmount = deck.price;
        }

        const buyerName = String(input?.buyerName || '').trim();
        const buyerContact = String(input?.buyerContact || '').trim();
        if (!buyerName || !buyerContact) {
          throw new Error('Vui lòng nhập tên và Zalo/SĐT để nhận mã mở khóa');
        }

        const order = {
          id: makeId('ord'),
          deckId: isCombo ? 'VIP_COMBO' : input.deckId,
          deckTitle,
          buyerName,
          buyerContact,
          transferNote: String(input?.transferNote || '').trim(),
          amount: Number(input?.amount ?? expectedAmount) || expectedAmount,
          status: 'pending',
          generatedCode: null,
          createdAt: new Date().toISOString()
        };

        db.orders.unshift(order);
        await writeDb(db);
        return order;
      });
    },

    async approveOrder(orderId) {
      if (!SAFE_ID_RE.test(String(orderId))) return null;
      return withLock(async () => {
        const db = await readDb();
        const order = db.orders.find((o) => o.id === orderId);
        if (!order) return null;
        if (order.status === 'approved' && order.generatedCode) {
          return { order, generatedCode: order.generatedCode };
        }

        const generatedCode = `TET-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

        if (order.deckId === 'VIP_COMBO') {
          db.settings.vipIssuedCodes = Array.isArray(db.settings.vipIssuedCodes) ? db.settings.vipIssuedCodes : [];
          db.settings.vipIssuedCodes.push({
            code: generatedCode,
            maxUses: 5,
            usedCount: 0,
            orderId: order.id,
            createdAt: new Date().toISOString()
          });
        } else {
          const deck = db.decks.find((d) => d.id === order.deckId);
          if (deck) {
            deck.unlockCodes = Array.isArray(deck.unlockCodes) ? deck.unlockCodes : [];
            deck.unlockCodes.push({
              code: generatedCode,
              maxUses: 3,
              usedCount: 0,
              orderId: order.id,
              createdAt: new Date().toISOString()
            });
          }
        }

        order.status = 'approved';
        order.generatedCode = generatedCode;
        order.approvedAt = new Date().toISOString();
        await writeDb(db);
        return { order, generatedCode };
      });
    },

    async createCustomRequest(input) {
      return withLock(async () => {
        const name = String(input?.name || '').trim();
        const contact = String(input?.contact || '').trim();
        const subject = String(input?.subject || '').trim();
        if (!name || !contact || !subject) {
          throw new Error('Vui lòng điền Họ tên, Zalo/SĐT và Môn học cần làm đề');
        }

        const db = await readDb();
        const reqItem = {
          id: makeId('req'),
          name,
          contact,
          subject,
          questionCount: Math.max(1, Number(input?.questionCount || 50)),
          budget: String(input?.budget || '50.000đ – 150.000đ').trim(),
          note: String(input?.note || '').trim(),
          status: 'new',
          createdAt: new Date().toISOString()
        };
        db.customRequests.unshift(reqItem);
        await writeDb(db);
        return reqItem;
      });
    },

    async updateCustomRequestStatus(reqId, status) {
      if (!SAFE_ID_RE.test(String(reqId))) return null;
      return withLock(async () => {
        const db = await readDb();
        const item = db.customRequests.find((r) => r.id === reqId);
        if (!item) return null;
        item.status = String(status || 'contacted');
        await writeDb(db);
        return item;
      });
    },

    async getPublicSettings() {
      const db = await readDb();
      const {
        adminPassword,
        hmacSecret,
        vipComboCode,
        vipIssuedCodes,
        ...publicSettings
      } = db.settings;
      return publicSettings;
    },

    async getAdminDashboard() {
      const db = await readDb();
      const approvedOrdersList = db.orders.filter((o) => o.status === 'approved');
      const totalRevenue = approvedOrdersList.reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
      const pendingOrders = db.orders.filter((o) => o.status === 'pending').length;
      const totalViews = db.decks.reduce((sum, d) => sum + (d.views || 0), 0);
      const totalUnlocks = db.decks.reduce((sum, d) => sum + (d.unlocks || 0), 0);
      const { hmacSecret, ...safeSettings } = db.settings;

      return {
        stats: {
          totalDecks: db.decks.length,
          totalRevenue,
          approvedOrders: approvedOrdersList.length,
          pendingOrders,
          newCustomRequests: db.customRequests.filter((r) => r.status === 'new').length,
          totalViews,
          totalUnlocks
        },
        settings: safeSettings,
        decks: db.decks.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        orders: db.orders,
        customRequests: db.customRequests
      };
    },

    async updateSettings(patch = {}) {
      return withLock(async () => {
        const db = await readDb();
        const allowed = [
          'shopName',
          'shopTagline',
          'campaignBanner',
          'bankId',
          'bankName',
          'accountNo',
          'accountName',
          'zaloUrl',
          'messengerUrl',
          'contactPhone',
          'vipComboTitle',
          'vipComboPrice',
          'vipComboOriginalPrice',
          'vipComboCode',
          'adminPassword'
        ];
        for (const key of allowed) {
          if (patch[key] !== undefined) {
            if (key === 'vipComboPrice' || key === 'vipComboOriginalPrice') {
              db.settings[key] = Math.max(0, Math.round(Number(patch[key])));
            } else if (key === 'vipComboCode') {
              db.settings[key] = normalizeCode(patch[key]);
            } else if (key === 'adminPassword') {
              const trimmed = String(patch[key]).trim();
              if (trimmed.length >= 4) db.settings[key] = trimmed;
            } else {
              db.settings[key] = String(patch[key]).trim();
            }
          }
        }
        await writeDb(db);
        const { hmacSecret, ...safeSettings } = db.settings;
        return safeSettings;
      });
    },

    async verifyAdminKey(candidate = '') {
      const db = await readDb();
      const actual = String(db.settings.adminPassword || '');
      const input = String(candidate || '');
      if (!actual || !input) return false;
      const a = Buffer.from(actual);
      const b = Buffer.from(input);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    }
  };
}
