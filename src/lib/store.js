import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { analyzeQuizHtml } from './htmlParser.js';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{3,64}$/;
const USERNAME_RE = /^[a-z0-9._@-]{3,32}$/;
const TWO_MONTHS_DAYS = 60;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days login session

function normalizeCode(raw = '') {
  return String(raw).trim().toUpperCase();
}

function normalizeUsername(raw = '') {
  return String(raw).trim().toLowerCase();
}

function makeId(prefix = 'dk') {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(password), salt, 32, { N: 4096, r: 8, p: 1 }).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash = '') {
  const [salt, keyHex] = String(storedHash).split(':');
  if (!salt || !keyHex) return false;
  const derivedHex = crypto.scryptSync(String(password), salt, 32, { N: 4096, r: 8, p: 1 }).toString('hex');
  const bufA = Buffer.from(keyHex, 'hex');
  const bufB = Buffer.from(derivedHex, 'hex');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function signToken(payloadObj, secret) {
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

function sanitizeUser(user, nowMs = Date.now()) {
  const subs = Array.isArray(user.subscriptions) ? user.subscriptions : [];
  const activeSubscriptions = subs
    .filter((s) => {
      const exp = Date.parse(s.expiresAt || '');
      return exp && nowMs < exp;
    })
    .map((s) => ({
      ...s,
      remainingDays: Math.max(1, Math.ceil((Date.parse(s.expiresAt) - nowMs) / (24 * 60 * 60 * 1000)))
    }))
    .sort((a, b) => Number(Boolean(b.includesExtra)) - Number(Boolean(a.includesExtra)));

  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role === 'admin' ? 'admin' : 'user',
    defaultGrade: user.defaultGrade || 'Lớp 11',
    activeSubscriptions,
    createdAt: user.createdAt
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
    const defaultAdminPass = process.env.ADMIN_PASSWORD || 'admin2027';
    return {
      settings: {
        shopName: 'ĐềCươngPro',
        shopTagline: 'Nền tảng đề cương & tài liệu tương tác theo khối lớp',
        planClassPrice: 15000,
        planExtraPrice: 30000,
        planDurationMonths: 2,
        planDurationDays: TWO_MONTHS_DAYS,
        qrImageUrl: '/payment-qr.jpg',
        bankId: 'ZALOPAY',
        bankName: 'QR Đa Năng (50+ Ngân hàng & ZaloPay)',
        accountNo: '',
        accountName: 'PHAN THANH TUAN',
        zaloPhone: '0383034255',
        zaloUrl: 'https://zalo.me/0383034255',
        messengerUrl: 'https://zalo.me/0383034255',
        adminPassword: defaultAdminPass,
        hmacSecret: crypto.randomBytes(32).toString('hex')
      },
      users: [
        {
          id: makeId('usr'),
          username: 'admin',
          displayName: 'Quản Trị Viên (Admin)',
          role: 'admin',
          defaultGrade: 'Lớp 11',
          passwordHash: hashPassword(defaultAdminPass),
          subscriptions: [],
          createdAt: new Date().toISOString()
        }
      ],
      decks: [],
      subscriptionCodes: [],
      orders: [],
      customRequests: []
    };
  }

  function normalizeDbShape(db) {
    const def = defaultDb();
    db.settings = { ...def.settings, ...(db.settings || {}) };
    if (db.settings.accountNo === '0999888777' || db.settings.accountName === 'CHU SHOP DE CUONG PRO') {
      db.settings.accountNo = '';
      db.settings.accountName = 'PHAN THANH TUAN';
      db.settings.bankName = 'QR Đa Năng (50+ Ngân hàng & ZaloPay)';
      db.settings.qrImageUrl = '/payment-qr.jpg';
    }
    if (!db.settings.zaloPhone || db.settings.zaloUrl === 'https://zalo.me/0900000000') {
      db.settings.zaloPhone = '0383034255';
      db.settings.zaloUrl = 'https://zalo.me/0383034255';
    }
    if (!db.settings.qrImageUrl) {
      db.settings.qrImageUrl = '/payment-qr.jpg';
    }
    db.settings.planClassPrice = Number(db.settings.planClassPrice ?? 15000);
    db.settings.planExtraPrice = Number(db.settings.planExtraPrice ?? 30000);
    db.settings.planDurationMonths = Number(db.settings.planDurationMonths ?? 2);
    db.settings.planDurationDays = Number(db.settings.planDurationDays ?? TWO_MONTHS_DAYS);

    db.users = Array.isArray(db.users) ? db.users : [];
    if (!db.users.some((u) => u.role === 'admin')) {
      db.users.unshift({
        id: makeId('usr'),
        username: 'admin',
        displayName: 'Quản Trị Viên (Admin)',
        role: 'admin',
        defaultGrade: 'Lớp 11',
        passwordHash: hashPassword(db.settings.adminPassword || 'admin2027'),
        subscriptions: [],
        createdAt: new Date().toISOString()
      });
    }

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

  function evaluateDeckAccess(deck, subLike) {
    if (!deck || !subLike) return false;
    const isExtra = deck.category === 'extra';
    if (isExtra && !subLike.includesExtra) {
      return false;
    }
    if (subLike.grade === 'ALL') return true;
    if (isExtra && (deck.grade === 'Chung' || deck.grade === 'THPT')) {
      return true;
    }
    return subLike.grade === deck.grade;
  }

  function attachPlanToUserRecord(user, plan, grade, { nowMs = Date.now(), source = 'direct' } = {}) {
    user.subscriptions = Array.isArray(user.subscriptions) ? user.subscriptions : [];
    const activatedAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + plan.durationDays * 24 * 60 * 60 * 1000).toISOString();
    const subEntry = {
      id: makeId('usub'),
      planId: plan.planId,
      planName: plan.name,
      grade: grade || user.defaultGrade || 'Lớp 11',
      includesExtra: Boolean(plan.includesExtra),
      durationDays: plan.durationDays,
      activatedAt,
      expiresAt,
      source
    };
    user.subscriptions.unshift(subEntry);
    return subEntry;
  }

  function issueUserSessionToken(user, secret, nowMs = Date.now()) {
    return signToken(
      {
        kind: 'user_session',
        userId: user.id,
        role: user.role,
        iat: nowMs,
        exp: nowMs + SESSION_TTL_MS
      },
      secret
    );
  }

  return {
    async init() {
      await fs.mkdir(uploadsDir, { recursive: true });
      await readDb();
    },

    // --- USER & ADMIN AUTHENTICATION ---
    async registerUser(input = {}) {
      return withLock(async () => {
        const username = normalizeUsername(input.username);
        if (!USERNAME_RE.test(username)) {
          throw new Error('Tên đăng nhập cần từ 3–32 ký tự (chữ thường, số, dấu chấm hoặc gạch dưới)');
        }
        const password = String(input.password || '');
        if (password.length < 4) {
          throw new Error('Mật khẩu cần ít nhất 4 ký tự');
        }
        const displayName = String(input.displayName || username).trim();
        const defaultGrade = ['Lớp 10', 'Lớp 11', 'Lớp 12'].includes(input.defaultGrade)
          ? input.defaultGrade
          : 'Lớp 11';

        const db = await readDb();
        if (db.users.some((u) => u.username === username)) {
          throw new Error('Tên đăng nhập này đã được sử dụng, vui lòng chọn tên khác');
        }

        const newUser = {
          id: makeId('usr'),
          username,
          displayName,
          role: 'user',
          defaultGrade,
          passwordHash: hashPassword(password),
          subscriptions: [],
          createdAt: new Date().toISOString()
        };

        db.users.push(newUser);
        await writeDb(db);

        return {
          ok: true,
          authToken: issueUserSessionToken(newUser, db.settings.hmacSecret),
          user: sanitizeUser(newUser)
        };
      });
    },

    async loginUser(rawUsername, rawPassword) {
      const username = normalizeUsername(rawUsername);
      const password = String(rawPassword || '');
      if (!username || !password) {
        return { ok: false, error: 'Vui lòng nhập tên đăng nhập và mật khẩu' };
      }

      const db = await readDb();
      const user = db.users.find((u) => u.username === username);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        return { ok: false, error: 'Tên đăng nhập hoặc mật khẩu chưa chính xác' };
      }

      return {
        ok: true,
        authToken: issueUserSessionToken(user, db.settings.hmacSecret),
        user: sanitizeUser(user)
      };
    },

    async getUserByToken(authToken, { nowMs = Date.now() } = {}) {
      if (!authToken) return null;
      const db = await readDb();
      const payload = verifySignedPayload(authToken, db.settings.hmacSecret);
      if (!payload || payload.kind !== 'user_session') return null;
      if (!payload.exp || nowMs >= payload.exp) return null;

      const user = db.users.find((u) => u.id === payload.userId);
      if (!user) return null;
      return sanitizeUser(user, nowMs);
    },

    async listUserOrders(userId) {
      if (!userId) return [];
      const db = await readDb();
      return db.orders.filter((o) => o.userId === userId);
    },

    async grantPlanToUser(userId, options = {}) {
      if (!SAFE_ID_RE.test(String(userId))) return null;
      return withLock(async () => {
        const db = await readDb();
        const user = db.users.find((u) => u.id === userId);
        if (!user) return null;

        const plan = getPlanInfo(options.planId, db.settings);
        const grade = String(options.grade || user.defaultGrade || 'Lớp 11').trim();
        const nowMs = options.nowMs ?? Date.now();
        const sub = attachPlanToUserRecord(user, plan, grade, {
          nowMs,
          source: options.source || 'admin_grant'
        });

        await writeDb(db);
        return { user: sanitizeUser(user, nowMs), subscription: sub };
      });
    },

    async revokeUserSubscription(userId, subId) {
      if (!SAFE_ID_RE.test(String(userId)) || !SAFE_ID_RE.test(String(subId))) return false;
      return withLock(async () => {
        const db = await readDb();
        const user = db.users.find((u) => u.id === userId);
        if (!user || !Array.isArray(user.subscriptions)) return false;
        const before = user.subscriptions.length;
        user.subscriptions = user.subscriptions.filter((s) => s.id !== subId);
        if (user.subscriptions.length === before) return false;
        await writeDb(db);
        return true;
      });
    },

    // --- DECKS ---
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

    // --- GIFT / PROMO SUBSCRIPTION CODES ---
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

    async activateSubscription(rawCode, { userId = null, nowMs = Date.now() } = {}) {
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
          return { valid: false, reason: 'Mã gói này đã được sử dụng hết số lượt cho phép' };
        }

        if (!entry.activatedAt || !entry.expiresAt) {
          entry.activatedAt = new Date(nowMs).toISOString();
          entry.expiresAt = new Date(nowMs + entry.durationDays * 24 * 60 * 60 * 1000).toISOString();
        }
        entry.usedDevices = (entry.usedDevices || 0) + 1;

        // If user is logged in, bind permanently to their User Account!
        let updatedUser = null;
        if (userId) {
          const user = db.users.find((u) => u.id === userId);
          if (user) {
            const plan = getPlanInfo(entry.planId, db.settings);
            plan.durationDays = entry.durationDays;
            attachPlanToUserRecord(user, plan, entry.grade, {
              nowMs,
              source: `code_${entry.code}`
            });
            updatedUser = sanitizeUser(user, nowMs);
          }
        }

        await writeDb(db);

        const expMs = Date.parse(entry.expiresAt);
        const passToken = signToken(
          {
            kind: 'sub_pass',
            subCode: entry.code,
            planId: entry.planId,
            planName: entry.planName,
            grade: entry.grade,
            includesExtra: Boolean(entry.includesExtra),
            durationDays: entry.durationDays,
            iat: nowMs,
            exp: expMs
          },
          db.settings.hmacSecret
        );

        return {
          valid: true,
          passToken,
          user: updatedUser,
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

    async canAccessDeck(deckOrId, token, { nowMs = Date.now() } = {}) {
      if (!token) return false;
      const db = await readDb();
      const deck =
        typeof deckOrId === 'string'
          ? db.decks.find((d) => d.id === deckOrId)
          : deckOrId;
      if (!deck) return false;

      const payload = verifySignedPayload(token, db.settings.hmacSecret);
      if (!payload || !payload.exp || nowMs >= payload.exp) return false;

      // Primary path: Authenticated User / Admin Account session token
      if (payload.kind === 'user_session') {
        const user = db.users.find((u) => u.id === payload.userId);
        if (!user) return false;
        if (user.role === 'admin') return true;

        const subs = Array.isArray(user.subscriptions) ? user.subscriptions : [];
        return subs.some((s) => {
          const exp = Date.parse(s.expiresAt || '');
          if (!exp || nowMs >= exp) return false;
          return evaluateDeckAccess(deck, s);
        });
      }

      // Secondary path: Direct subscription pass token
      if (payload.subCode && !db.subscriptionCodes.some((c) => c.code === payload.subCode)) {
        return false;
      }
      return evaluateDeckAccess(deck, payload);
    },

    // --- ORDERS (BUY PLAN -> ACTIVATE ACCOUNT DIRECTLY) ---
    async createOrder(input) {
      return withLock(async () => {
        const db = await readDb();
        const plan = getPlanInfo(input?.planId, db.settings);
        const grade = String(input?.grade || 'Lớp 11').trim();

        let linkedUser = null;
        if (input?.userId) {
          linkedUser = db.users.find((u) => u.id === input.userId) || null;
        }

        const buyerName = String(input?.buyerName || linkedUser?.displayName || linkedUser?.username || '').trim();
        const buyerContact = String(input?.buyerContact || '').trim();
        if (!buyerName) {
          throw new Error('Vui lòng đăng nhập tài khoản hoặc nhập họ tên');
        }
        if (!buyerContact && !linkedUser) {
          throw new Error('Vui lòng nhập số Zalo/SĐT liên hệ');
        }

        const order = {
          id: makeId('ord'),
          userId: linkedUser ? linkedUser.id : null,
          username: linkedUser ? linkedUser.username : null,
          planId: plan.planId,
          planTitle: `${plan.name} (${grade}) • ${plan.durationMonths} tháng`,
          grade,
          includesExtra: plan.includesExtra,
          durationDays: plan.durationDays,
          buyerName,
          buyerContact: buyerContact || (linkedUser ? `@${linkedUser.username}` : ''),
          transferNote: String(input?.transferNote || '').trim(),
          amount: plan.price,
          status: 'pending',
          accountActivated: false,
          generatedCode: null,
          createdAt: new Date().toISOString()
        };

        db.orders.unshift(order);
        await writeDb(db);
        return order;
      });
    },

    async approveOrder(orderId, { nowMs = Date.now() } = {}) {
      if (!SAFE_ID_RE.test(String(orderId))) return null;
      return withLock(async () => {
        const db = await readDb();
        const order = db.orders.find((o) => o.id === orderId);
        if (!order) return null;
        if (order.status === 'approved') {
          return {
            order,
            accountActivated: Boolean(order.accountActivated),
            generatedCode: order.generatedCode
          };
        }

        const plan = getPlanInfo(order.planId, db.settings);
        let accountActivated = false;

        // Direct Account Activation!
        if (order.userId) {
          const user = db.users.find((u) => u.id === order.userId);
          if (user) {
            attachPlanToUserRecord(user, plan, order.grade || 'Lớp 11', {
              nowMs,
              source: `order_${order.id}`
            });
            accountActivated = true;
          }
        }

        // Also issue a backup code in case needed
        const prefix = plan.planId === 'plan_30k' ? 'G30' : 'G15';
        const generatedCode = `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        if (!accountActivated) {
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
            createdAt: new Date(nowMs).toISOString()
          });
        }

        order.status = 'approved';
        order.accountActivated = accountActivated;
        order.generatedCode = generatedCode;
        order.approvedAt = new Date(nowMs).toISOString();
        await writeDb(db);

        return { order, accountActivated, generatedCode };
      });
    },

    async getPublicSettings() {
      const db = await readDb();
      const { adminPassword, hmacSecret, ...publicSettings } = db.settings;
      return publicSettings;
    },

    async getAdminDashboard() {
      const db = await readDb();
      const nowMs = Date.now();
      const approvedOrdersList = db.orders.filter((o) => o.status === 'approved');
      const totalRevenue = approvedOrdersList.reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
      const pendingOrders = db.orders.filter((o) => o.status === 'pending').length;
      const totalViews = db.decks.reduce((sum, d) => sum + (d.views || 0), 0);
      const totalDownloads = db.decks.reduce((sum, d) => sum + (d.downloads || 0), 0);
      const sanitizedUsers = db.users.map((u) => sanitizeUser(u, nowMs));
      const subscribedUsers = sanitizedUsers.filter((u) => u.role !== 'admin' && u.activeSubscriptions.length > 0).length;
      const { hmacSecret, adminPassword, ...safeSettings } = db.settings;

      return {
        stats: {
          totalDecks: db.decks.length,
          classDecks: db.decks.filter((d) => d.category !== 'extra').length,
          extraDecks: db.decks.filter((d) => d.category === 'extra').length,
          totalUsers: sanitizedUsers.filter((u) => u.role !== 'admin').length,
          subscribedUsers,
          totalRevenue,
          approvedOrders: approvedOrdersList.length,
          pendingOrders,
          totalViews,
          totalDownloads
        },
        settings: safeSettings,
        users: sanitizedUsers,
        decks: db.decks.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        subscriptionCodes: db.subscriptionCodes,
        orders: db.orders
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
          'qrImageUrl',
          'bankId',
          'bankName',
          'accountNo',
          'accountName',
          'zaloPhone',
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
              if (trimmed.length >= 4) {
                db.settings[key] = trimmed;
                const adminUser = db.users.find((u) => u.role === 'admin');
                if (adminUser) {
                  adminUser.passwordHash = hashPassword(trimmed);
                }
              }
            } else {
              db.settings[key] = String(patch[key]).trim();
            }
          }
        }
        await writeDb(db);
        const { hmacSecret, adminPassword, ...safeSettings } = db.settings;
        return safeSettings;
      });
    },

    async verifyAdminRequest({ bearerToken = '', legacyKey = '' } = {}) {
      if (bearerToken) {
        const user = await this.getUserByToken(bearerToken);
        if (user && user.role === 'admin') return true;
      }
      if (legacyKey) {
        const db = await readDb();
        const actual = String(db.settings.adminPassword || '');
        const input = String(legacyKey);
        if (!actual || !input) return false;
        const a = Buffer.from(actual);
        const b = Buffer.from(input);
        return a.length === b.length && crypto.timingSafeEqual(a, b);
      }
      return false;
    }
  };
}
