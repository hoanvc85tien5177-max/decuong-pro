import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { analyzeQuizHtml } from './htmlParser.js';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const TWO_MONTHS_DAYS = 60;

function normalizeCode(raw = '') {
  return String(raw).trim().toUpperCase();
}

function makeId(prefix = 'dk') {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

function signSubscriptionToken(payloadObj, secret) {
  const payload = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySignedPayload(token, secret) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const bufA = Buffer.from(sig);
  const bufB = Buffer.from(expected);
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function toPublicDeck(deck) {
  const { fileName, price, originalPrice, unlockCodes, ...rest } = deck;
  return {
    ...rest,
    category: deck.category === 'extra' ? 'extra' : 'class'
  };
}

export function getPlanInfo(planId, settings = {}) {
  const durationDays = Number(settings.planDurationDays || TWO_MONTHS_DAYS);
  if (planId === 'plan_30k') {
    return {
      planId: 'plan_30k',
      name: 'Gói Theo Lớp + Tài Liệu Ngoài',
      price: Number(settings.planExtraPrice ?? 30000),
      includesExtra: true,
      durationMonths: Number(settings.planDurationMonths || 2),
      durationDays
    };
  }
  return {
    planId: 'plan_15k',
    name: 'Gói Nhận File Theo Lớp',
    price: Number(settings.planClassPrice ?? 15000),
    includesExtra: false,
    durationMonths: Number(settings.planDurationMonths || 2),
    durationDays
  };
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
        shopTagline: 'Thư viện đề cương & tài liệu tương tác theo khối lớp',
        planClassPrice: 15000,
        planExtraPrice: 30000,
        planDurationMonths: 2,
        planDurationDays: TWO_MONTHS_DAYS,
        bankId: 'MB',
        bankName: 'MBBank',
        accountNo: '0999888777',
        accountName: 'CHU SHOP DE CUONG PRO',
        zaloUrl: 'https://zalo.me/0900000000',
        messengerUrl: 'https://m.me/decuongpro',
        adminPassword: process.env.ADMIN_PASSWORD || 'tet2027',
        hmacSecret: crypto.randomBytes(32).toString('hex')
      },
      decks: [],
      subscriptionCodes: [],
      orders: [],
      customRequests: []
    };
  }

  function normalizeDbShape(db) {
    const def = defaultDb();
    db.settings = { ...def.settings, ...(db.settings || {}) };
    db.settings.planClassPrice = Number(db.settings.planClassPrice ?? 15000);
    db.settings.planExtraPrice = Number(db.settings.planExtraPrice ?? 30000);
    db.settings.planDurationMonths = Number(db.settings.planDurationMonths ?? 2);
    db.settings.planDurationDays = Number(db.settings.planDurationDays ?? TWO_MONTHS_DAYS);
    db.decks = Array.isArray(db.decks)
      ? db.decks.map((d) => {
          const { price, originalPrice, unlockCodes, ...clean } = d;
          return {
            ...clean,
            category: d.category === 'extra' ? 'extra' : 'class'
          };
        })
      : [];
    db.subscriptionCodes = Array.isArray(db.subscriptionCodes) ? db.subscriptionCodes : [];
    db.orders = Array.isArray(db.orders) ? db.orders : [];
    db.customRequests = Array.isArray(db.customRequests) ? db.customRequests : [];
    return db;
  }

  async function readDb() {
    try {
      const txt = await fs.readFile(dbPath, 'utf8');
      return normalizeDbShape(JSON.parse(txt));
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

  function evaluateDeckAccess(deck, tokenPayload) {
    if (!deck || !tokenPayload) return false;
    const isExtra = deck.category === 'extra';
    if (isExtra && !tokenPayload.includesExtra) {
      return false;
    }
    if (tokenPayload.grade === 'ALL') return true;
    if (isExtra && (deck.grade === 'Chung' || deck.grade === 'THPT')) {
      return true;
    }
    return tokenPayload.grade === deck.grade;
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
        const category = input?.category === 'extra' ? 'extra' : 'class';
        const previewLimit = Math.max(1, Math.min(30, Math.round(Number(input?.previewLimit ?? 5))));
        const resolvedGrade = String(input?.grade || meta.grade || 'Lớp 11').trim();

        const deck = {
          id,
          fileName: filename,
          title: String(input?.title || meta.title).trim(),
          subtitle: String(input?.subtitle || meta.subtitle).trim(),
          subject: String(input?.subject || meta.subject).trim(),
          grade: resolvedGrade,
          category,
          schemaType: meta.schemaType,
          mcqCount: meta.mcqCount,
          tfCount: meta.tfCount,
          tfItemCount: meta.tfItemCount,
          essayCount: meta.essayCount,
          totalQuestions: meta.totalQuestions,
          previewLimit,
          badge: String(
            input?.badge ||
              (category === 'extra' ? 'Tài liệu ngoài • Gói 30k' : `Tài liệu ${resolvedGrade}`)
          ).trim(),
          featured: Boolean(input?.featured ?? false),
          views: Number(input?.views ?? 0),
          downloads: Number(input?.downloads ?? 0),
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
        const nextCat = patch.category !== undefined ? (patch.category === 'extra' ? 'extra' : 'class') : cur.category;
        const updated = {
          ...cur,
          title: patch.title !== undefined ? String(patch.title).trim() : cur.title,
          subtitle: patch.subtitle !== undefined ? String(patch.subtitle).trim() : cur.subtitle,
          subject: patch.subject !== undefined ? String(patch.subject).trim() : cur.subject,
          grade: patch.grade !== undefined ? String(patch.grade).trim() : cur.grade,
          category: nextCat,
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

    async getDeckHtml(id, { countView = false, countDownload = false } = {}) {
      if (!SAFE_ID_RE.test(String(id))) return null;
      const db = await readDb();
      const deck = db.decks.find((d) => d.id === id);
      if (!deck) return null;
      try {
        const html = await fs.readFile(path.join(uploadsDir, `${id}.html`), 'utf8');
        if (countView || countDownload) {
          await withLock(async () => {
            const fresh = await readDb();
            const d = fresh.decks.find((x) => x.id === id);
            if (d) {
              if (countView) d.views = (d.views || 0) + 1;
              if (countDownload) d.downloads = (d.downloads || 0) + 1;
              await writeDb(fresh);
            }
          });
        }
        return { deck, html };
      } catch {
        return null;
      }
    },

    async createSubscriptionCode(options = {}) {
      return withLock(async () => {
        const db = await readDb();
        const plan = getPlanInfo(options.planId, db.settings);
        const grade = String(options.grade || 'Lớp 11').trim();
        const prefix = plan.planId === 'plan_30k' ? 'G30' : 'G15';
        const code = normalizeCode(options.code || `${prefix}-${crypto.randomBytes(3).toString('hex')}`);
        const maxDevices = options.maxDevices !== undefined && options.maxDevices !== null ? Math.max(1, Number(options.maxDevices)) : 3;
        const durationDays = Math.max(1, Number(options.durationDays || plan.durationDays || TWO_MONTHS_DAYS));

        const entry = {
          id: makeId('sub'),
          code,
          planId: plan.planId,
          planName: plan.name,
          grade,
          includesExtra: plan.includesExtra,
          durationDays,
          maxDevices,
          usedDevices: 0,
          activatedAt: null,
          expiresAt: null,
          note: String(options.note || '').trim(),
          createdAt: new Date().toISOString()
        };

        db.subscriptionCodes = db.subscriptionCodes.filter((c) => c.code !== code);
        db.subscriptionCodes.unshift(entry);
        await writeDb(db);
        return entry;
      });
    },

    async deleteSubscriptionCode(rawCode) {
      return withLock(async () => {
        const code = normalizeCode(rawCode);
        const db = await readDb();
        const before = db.subscriptionCodes.length;
        db.subscriptionCodes = db.subscriptionCodes.filter((c) => c.code !== code);
        if (db.subscriptionCodes.length === before) return false;
        await writeDb(db);
        return true;
      });
    },

    async activateSubscription(rawCode, { nowMs = Date.now() } = {}) {
      return withLock(async () => {
        const code = normalizeCode(rawCode);
        if (!code) {
          return { valid: false, reason: 'Vui lòng nhập mã kích hoạt gói' };
        }
        const db = await readDb();
        const entry = db.subscriptionCodes.find((c) => c.code === code);
        if (!entry) {
          return { valid: false, reason: 'Mã kích hoạt không tồn tại hoặc chưa chính xác' };
        }

        if (entry.expiresAt && nowMs >= Date.parse(entry.expiresAt)) {
          return { valid: false, reason: 'Gói 2 tháng của mã này đã hết thời hạn sử dụng' };
        }

        if (entry.maxDevices !== null && entry.usedDevices >= entry.maxDevices) {
          return { valid: false, reason: 'Mã gói này đã kích hoạt đủ số thiết bị cho phép' };
        }

        if (!entry.activatedAt || !entry.expiresAt) {
          entry.activatedAt = new Date(nowMs).toISOString();
          entry.expiresAt = new Date(nowMs + entry.durationDays * 24 * 60 * 60 * 1000).toISOString();
        }

        entry.usedDevices = (entry.usedDevices || 0) + 1;
        await writeDb(db);

        const expMs = Date.parse(entry.expiresAt);
        const tokenPayload = {
          subCode: entry.code,
          planId: entry.planId,
          planName: entry.planName,
          grade: entry.grade,
          includesExtra: Boolean(entry.includesExtra),
          durationDays: entry.durationDays,
          iat: nowMs,
          exp: expMs
        };

        const passToken = signSubscriptionToken(tokenPayload, db.settings.hmacSecret);
        return {
          valid: true,
          passToken,
          subscription: {
            code: entry.code,
            planId: entry.planId,
            planName: entry.planName,
            grade: entry.grade,
            includesExtra: Boolean(entry.includesExtra),
            durationDays: entry.durationDays,
            activatedAt: entry.activatedAt,
            expiresAt: entry.expiresAt
          }
        };
      });
    },

    async inspectPassToken(passToken, { nowMs = Date.now() } = {}) {
      const db = await readDb();
      const payload = verifySignedPayload(passToken, db.settings.hmacSecret);
      if (!payload) return { active: false };
      if (!payload.exp || nowMs >= payload.exp) {
        return { active: false, expired: true };
      }
      // Verify code was not revoked by Admin
      if (payload.subCode) {
        const exists = db.subscriptionCodes.some((c) => c.code === payload.subCode);
        if (!exists) return { active: false, revoked: true };
      }
      const remainingDays = Math.max(1, Math.ceil((payload.exp - nowMs) / (24 * 60 * 60 * 1000)));
      return {
        active: true,
        planId: payload.planId,
        planName: payload.planName,
        grade: payload.grade,
        includesExtra: Boolean(payload.includesExtra),
        expiresAt: new Date(payload.exp).toISOString(),
        remainingDays
      };
    },

    async canAccessDeck(deckOrId, passToken, { nowMs = Date.now() } = {}) {
      if (!passToken) return false;
      const db = await readDb();
      const deck =
        typeof deckOrId === 'string'
          ? db.decks.find((d) => d.id === deckOrId)
          : deckOrId;
      if (!deck) return false;

      const payload = verifySignedPayload(passToken, db.settings.hmacSecret);
      if (!payload || !payload.exp || nowMs >= payload.exp) return false;
      if (payload.subCode && !db.subscriptionCodes.some((c) => c.code === payload.subCode)) {
        return false;
      }
      return evaluateDeckAccess(deck, payload);
    },

    async createOrder(input) {
      return withLock(async () => {
        const db = await readDb();
        const plan = getPlanInfo(input?.planId, db.settings);
        const grade = String(input?.grade || 'Lớp 11').trim();
        const buyerName = String(input?.buyerName || '').trim();
        const buyerContact = String(input?.buyerContact || '').trim();
        if (!buyerName || !buyerContact) {
          throw new Error('Vui lòng nhập Họ tên và Zalo/SĐT để nhận mã kích hoạt gói');
        }

        const order = {
          id: makeId('ord'),
          planId: plan.planId,
          planTitle: `${plan.name} (${grade}) • ${plan.durationMonths} tháng`,
          grade,
          includesExtra: plan.includesExtra,
          durationDays: plan.durationDays,
          buyerName,
          buyerContact,
          transferNote: String(input?.transferNote || '').trim(),
          amount: plan.price,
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

        const plan = getPlanInfo(order.planId, db.settings);
        const prefix = plan.planId === 'plan_30k' ? 'G30' : 'G15';
        const generatedCode = `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

        db.subscriptionCodes.unshift({
          id: makeId('sub'),
          code: generatedCode,
          planId: plan.planId,
          planName: plan.name,
          grade: order.grade || 'Lớp 11',
          includesExtra: plan.includesExtra,
          durationDays: plan.durationDays,
          maxDevices: 3,
          usedDevices: 0,
          activatedAt: null,
          expiresAt: null,
          note: `Đơn #${order.id.slice(-5).toUpperCase()} - ${order.buyerName}`,
          createdAt: new Date().toISOString()
        });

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
          throw new Error('Vui lòng điền Họ tên, Zalo/SĐT và Môn học');
        }

        const db = await readDb();
        const reqItem = {
          id: makeId('req'),
          name,
          contact,
          subject,
          questionCount: Math.max(1, Number(input?.questionCount || 50)),
          note: String(input?.note || '').trim(),
          status: 'new',
          createdAt: new Date().toISOString()
        };
        db.customRequests.unshift(reqItem);
        await writeDb(db);
        return reqItem;
      });
    },

    async getPublicSettings() {
      const db = await readDb();
      const { adminPassword, hmacSecret, ...publicSettings } = db.settings;
      return publicSettings;
    },

    async getAdminDashboard() {
      const db = await readDb();
      const approvedOrdersList = db.orders.filter((o) => o.status === 'approved');
      const totalRevenue = approvedOrdersList.reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
      const pendingOrders = db.orders.filter((o) => o.status === 'pending').length;
      const totalViews = db.decks.reduce((sum, d) => sum + (d.views || 0), 0);
      const totalDownloads = db.decks.reduce((sum, d) => sum + (d.downloads || 0), 0);
      const { hmacSecret, ...safeSettings } = db.settings;

      return {
        stats: {
          totalDecks: db.decks.length,
          classDecks: db.decks.filter((d) => d.category !== 'extra').length,
          extraDecks: db.decks.filter((d) => d.category === 'extra').length,
          totalRevenue,
          approvedOrders: approvedOrdersList.length,
          pendingOrders,
          activeCodes: db.subscriptionCodes.length,
          totalViews,
          totalDownloads
        },
        settings: safeSettings,
        decks: db.decks.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        subscriptionCodes: db.subscriptionCodes,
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
          'planClassPrice',
          'planExtraPrice',
          'planDurationMonths',
          'planDurationDays',
          'bankId',
          'bankName',
          'accountNo',
          'accountName',
          'zaloUrl',
          'messengerUrl',
          'adminPassword'
        ];
        for (const key of allowed) {
          if (patch[key] !== undefined) {
            if (['planClassPrice', 'planExtraPrice', 'planDurationMonths', 'planDurationDays'].includes(key)) {
              db.settings[key] = Math.max(1, Math.round(Number(patch[key])));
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
