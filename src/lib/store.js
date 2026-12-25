import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';
import { analyzeQuizHtml } from './htmlParser.js';

function normalizePgConnectionString(rawUrl = '') {
  try {
    const parsed = new URL(rawUrl);
    // node-postgres manages TLS cleanly with ssl option; strip libpq-only channel_binding param if present
    parsed.searchParams.delete('channel_binding');
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{3,64}$/;
const USERNAME_RE = /^[a-z0-9._@-]{3,32}$/;
const TWO_MONTHS_DAYS = 60;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LEGACY_DEMO_CODES = new Set(['LOP11-15K', 'FULL11-30K']);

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

export function describeUserAgent(ua = '') {
  const s = String(ua);
  if (!s.trim()) return 'Trình duyệt Web';

  let os = 'Thiết bị';
  if (/iPhone/i.test(s)) os = 'iPhone';
  else if (/iPad/i.test(s)) os = 'iPad';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/Windows/i.test(s)) os = 'Windows';
  else if (/Macintosh|Mac OS|Mac/i.test(s)) os = 'Mac';
  else if (/Linux/i.test(s)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/CocCoc/i.test(s)) browser = 'Cốc Cốc';
  else if (/Chrome/i.test(s)) browser = 'Chrome';
  else if (/Firefox/i.test(s)) browser = 'Firefox';
  else if (/Safari/i.test(s)) browser = 'Safari';

  return `${os} · ${browser}`;
}

function resolveDeviceMeta(deviceMeta = {}) {
  const rawId = String(deviceMeta?.deviceId || '').trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64);
  const ip = String(deviceMeta?.ip || '127.0.0.1').trim().slice(0, 64);
  const ua = String(deviceMeta?.userAgent || '').trim().slice(0, 240);
  const label = describeUserAgent(ua);
  const deviceId =
    rawId.length >= 4
      ? rawId
      : ua
        ? `fp_${crypto.createHash('sha256').update(`${ip}|${ua}`).digest('hex').slice(0, 14)}`
        : 'local_default_device';
  return { deviceId, ip, label, userAgent: ua };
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

  const devices = Array.isArray(user.devices)
    ? user.devices.map((d) => ({
        deviceId: d.deviceId,
        label: d.label,
        ip: d.ip,
        firstSeenAt: d.firstSeenAt,
        lastSeenAt: d.lastSeenAt,
        lastStudyAt: d.lastStudyAt || null
      }))
    : [];

  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role === 'admin' ? 'admin' : 'user',
    defaultGrade: user.defaultGrade || 'Lớp 11',
    locked: Boolean(user.locked),
    lockReason: user.lockReason || '',
    lockedAt: user.lockedAt || null,
    deviceCount: devices.length,
    devices,
    activeSubscriptions,
    createdAt: user.createdAt
  };
}

export function createStore(dataDir, options = {}) {
  const uploadsDir = path.join(dataDir, 'uploads');
  const dbPath = path.join(dataDir, 'db.json');
  const rawDbUrl = String(options.databaseUrl ?? process.env.DATABASE_URL ?? '').trim();
  const usePg = Boolean(rawDbUrl);
  const pgPool = usePg
    ? new pg.Pool({
        connectionString: normalizePgConnectionString(rawDbUrl),
        ssl: { rejectUnauthorized: false },
        max: 5,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000
      })
    : null;
  let pgSchemaReady = false;

  let dbCache = null;
  const rawHtmlCache = new Map();
  let flushTimer = null;
  let disposed = false;

  let writeChain = Promise.resolve();
  function withLock(fn) {
    const next = writeChain.then(fn, fn);
    writeChain = next.catch(() => {});
    return next;
  }

  async function ensurePgSchema() {
    if (!pgPool || pgSchemaReady) return;
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS dc_state (
        id TEXT PRIMARY KEY,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS dc_deck_files (
        deck_id TEXT PRIMARY KEY,
        html_content TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    pgSchemaReady = true;
  }

  function scheduleBackgroundFlush() {
    if (disposed || flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      if (disposed || !dbCache) return;
      withLock(async () => {
        if (disposed || !dbCache) return;
        try {
          if (!usePg) {
            await fs.access(dataDir);
          }
          await writeDb(dbCache, { ensureDir: false });
        } catch {
          // Ignore if temp test directory was already torn down
        }
      });
    }, 300);
    if (typeof flushTimer.unref === 'function') {
      flushTimer.unref();
    }
  }

  function defaultDb() {
    const defaultAdminPass = process.env.ADMIN_PASSWORD || '1605';
    return {
      settings: {
        shopName: 'ĐềCươngPro',
        shopTagline: 'Nền tảng đề cương & tài liệu tương tác theo khối lớp',
        planClassPrice: 15000,
        planExtraPrice: 30000,
        planDurationMonths: 2,
        planDurationDays: TWO_MONTHS_DAYS,
        maxDevicesPerAccount: 2,
        concurrentWindowSec: 45,
        autoLockOnShare: true,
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
          username: 'pthanht',
          displayName: 'Quản Trị Viên (Admin)',
          role: 'admin',
          defaultGrade: 'Lớp 11',
          passwordHash: hashPassword(defaultAdminPass),
          locked: false,
          lockReason: '',
          lockedAt: null,
          devices: [],
          subscriptions: [],
          createdAt: new Date().toISOString()
        }
      ],
      decks: [],
      subscriptionCodes: [],
      orders: [],
      securityLogs: []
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
    db.settings.maxDevicesPerAccount = Math.max(1, Number(db.settings.maxDevicesPerAccount ?? 2));
    db.settings.concurrentWindowSec = Math.max(10, Number(db.settings.concurrentWindowSec ?? 45));
    db.settings.autoLockOnShare = db.settings.autoLockOnShare !== false;

    db.users = Array.isArray(db.users)
      ? db.users.map((u) => ({
          ...u,
          locked: Boolean(u.locked),
          lockReason: u.lockReason || '',
          lockedAt: u.lockedAt || null,
          devices: Array.isArray(u.devices) ? u.devices : [],
          subscriptions: Array.isArray(u.subscriptions) ? u.subscriptions : []
        }))
      : [];

    const existingAdmin = db.users.find((u) => u.role === 'admin');
    if (!existingAdmin) {
      db.users.unshift({
        id: makeId('usr'),
        username: 'pthanht',
        displayName: 'Quản Trị Viên (Admin)',
        role: 'admin',
        defaultGrade: 'Lớp 11',
        passwordHash: hashPassword(db.settings.adminPassword || '1605'),
        locked: false,
        lockReason: '',
        lockedAt: null,
        devices: [],
        subscriptions: [],
        createdAt: new Date().toISOString()
      });
    } else if (existingAdmin.username === 'admin') {
      existingAdmin.username = 'pthanht';
      existingAdmin.passwordHash = hashPassword('1605');
      db.settings.adminPassword = '1605';
      db._adminMigrated = true;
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
    const rawCodes = Array.isArray(db.subscriptionCodes) ? db.subscriptionCodes : [];
    const cleanedCodes = rawCodes
      .filter((c) => c && c.code && !LEGACY_DEMO_CODES.has(normalizeCode(c.code)))
      .map((c) => ({
        ...c,
        usedBy: Array.isArray(c.usedBy) ? c.usedBy : []
      }));
    if (cleanedCodes.length !== rawCodes.length) {
      db._legacyCodesPurged = true;
    }
    db.subscriptionCodes = cleanedCodes;
    db.orders = Array.isArray(db.orders) ? db.orders : [];
    db.securityLogs = Array.isArray(db.securityLogs) ? db.securityLogs : [];
    return db;
  }

  async function readDb() {
    if (dbCache) {
      return dbCache;
    }
    if (usePg) {
      await ensurePgSchema();
      const res = await pgPool.query('SELECT payload FROM dc_state WHERE id = $1 LIMIT 1', ['main']);
      if (res.rows.length > 0 && res.rows[0].payload) {
        dbCache = normalizeDbShape(res.rows[0].payload);
        return dbCache;
      }
      const fresh = defaultDb();
      dbCache = fresh;
      await writeDb(fresh, { ensureDir: false });
      return fresh;
    }
    try {
      const txt = await fs.readFile(dbPath, 'utf8');
      dbCache = normalizeDbShape(JSON.parse(txt));
      return dbCache;
    } catch {
      const fresh = defaultDb();
      dbCache = fresh;
      await writeDb(fresh);
      return fresh;
    }
  }

  async function writeDb(data, { ensureDir = true } = {}) {
    dbCache = data;
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (disposed) return;
    if (usePg) {
      await ensurePgSchema();
      await pgPool.query(
        `INSERT INTO dc_state (id, payload, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (id)
         DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
        ['main', JSON.stringify(data)]
      );
      return;
    }
    if (ensureDir) {
      await fs.mkdir(uploadsDir, { recursive: true });
    }
    const tmp = `${dbPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
    try {
      await fs.rename(tmp, dbPath);
    } catch {
      await fs.copyFile(tmp, dbPath);
      await fs.unlink(tmp).catch(() => {});
    }
  }

  function appendSecurityLog(db, entry) {
    db.securityLogs = Array.isArray(db.securityLogs) ? db.securityLogs : [];
    db.securityLogs.unshift({
      id: makeId('sec'),
      createdAt: new Date().toISOString(),
      ...entry
    });
    if (db.securityLogs.length > 200) {
      db.securityLogs.length = 200;
    }
  }

  function lockUserRecord(db, user, type, reason, nowMs = Date.now()) {
    user.locked = true;
    user.lockReason = reason;
    user.lockedAt = new Date(nowMs).toISOString();
    appendSecurityLog(db, {
      type,
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      reason,
      deviceCount: (user.devices || []).length,
      devicesSummary: (user.devices || []).map((d) => `${d.label} (${d.ip})`)
    });
  }

  /**
   * Multi-layer Anti-Sharing Guard:
   *  - Admin accounts are exempt.
   *  - Already-locked accounts are immediately rejected.
   *  - Exceeding maxDevicesPerAccount auto-locks the account.
   *  - Two distinct devices studying simultaneously within concurrentWindowSec auto-locks the account.
   */
  function trackDeviceAndEnforceAntiSharing(db, user, rawDeviceMeta = {}, { isStudying = false, nowMs = Date.now() } = {}) {
    if (user.role === 'admin') {
      return { allowed: true, changed: false };
    }
    if (user.locked) {
      return { allowed: false, locked: true, reason: user.lockReason, changed: false };
    }

    const dev = resolveDeviceMeta(rawDeviceMeta);
    const nowIso = new Date(nowMs).toISOString();
    user.devices = Array.isArray(user.devices) ? user.devices : [];

    let existing = user.devices.find((d) => d.deviceId === dev.deviceId);
    let changed = false;
    let critical = false;
    const maxDevices = Math.max(1, Number(db.settings.maxDevicesPerAccount ?? 2));
    const autoLock = db.settings.autoLockOnShare !== false;

    if (!existing) {
      if (user.devices.length >= maxDevices && autoLock) {
        // Record offending 3rd device in list for audit trail, then lock immediately
        user.devices.push({
          deviceId: dev.deviceId,
          label: `${dev.label} [Thiết bị vượt ngưỡng]`,
          ip: dev.ip,
          firstSeenAt: nowIso,
          lastSeenAt: nowIso,
          lastStudyAt: isStudying ? nowIso : null
        });
        const reason = `Phát hiện chia sẻ tài khoản trên ${user.devices.length} thiết bị khác nhau (vượt giới hạn tối đa ${maxDevices} thiết bị)`;
        lockUserRecord(db, user, 'auto_lock_device_limit', reason, nowMs);
        return { allowed: false, locked: true, reason, changed: true, critical: true };
      }

      existing = {
        deviceId: dev.deviceId,
        label: dev.label,
        ip: dev.ip,
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        lastStudyAt: isStudying ? nowIso : null
      };
      user.devices.push(existing);
      changed = true;
      critical = true;
    } else {
      existing.lastSeenAt = nowIso;
      if (dev.ip && dev.ip !== '127.0.0.1') existing.ip = dev.ip;
      if (dev.userAgent) existing.label = dev.label;
      if (isStudying) existing.lastStudyAt = nowIso;
      changed = true;
    }

    // Concurrent multi-device active study detection
    if (isStudying && autoLock) {
      const windowMs = Math.max(10, Number(db.settings.concurrentWindowSec ?? 45)) * 1000;
      const otherActive = user.devices.find((d) => {
        if (d.deviceId === dev.deviceId || !d.lastStudyAt) return false;
        const delta = Math.abs(nowMs - Date.parse(d.lastStudyAt));
        return delta <= windowMs;
      });

      if (otherActive) {
        const reason = `Phát hiện 2 thiết bị (${otherActive.label} và ${existing.label}) mở học cùng một thời điểm — Khóa chống dùng chung`;
        lockUserRecord(db, user, 'auto_lock_concurrent', reason, nowMs);
        return { allowed: false, locked: true, reason, changed: true, critical: true };
      }
    }

    return { allowed: true, changed, critical };
  }

  function formatLockedError(user, settings) {
    const zalo = settings?.zaloPhone || '0383034255';
    return `Tài khoản @${user.username} đã bị KHÓA tự động: ${user.lockReason || 'Phát hiện dùng chung tài khoản'}. Liên hệ Zalo Admin ${zalo} để được kiểm tra.`;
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
    storageMode: usePg ? 'postgres' : 'file',

    async init() {
      if (usePg) {
        await ensurePgSchema();
      } else {
        await fs.mkdir(uploadsDir, { recursive: true });
      }
      const db = await readDb();
      if (db._legacyCodesPurged || db._adminMigrated) {
        delete db._legacyCodesPurged;
        delete db._adminMigrated;
        await writeDb(db, { ensureDir: !usePg });
      }
    },

    async dispose() {
      disposed = true;
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      rawHtmlCache.clear();
      if (pgPool) {
        await pgPool.end().catch(() => {});
      }
    },

    // --- USER & ADMIN AUTHENTICATION WITH DEVICE GUARD ---
    async registerUser(input = {}, deviceMeta = {}) {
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

        const nowIso = new Date().toISOString();
        const dev = resolveDeviceMeta(deviceMeta);
        const newUser = {
          id: makeId('usr'),
          username,
          displayName,
          role: 'user',
          defaultGrade,
          passwordHash: hashPassword(password),
          locked: false,
          lockReason: '',
          lockedAt: null,
          devices: [
            {
              deviceId: dev.deviceId,
              label: dev.label,
              ip: dev.ip,
              firstSeenAt: nowIso,
              lastSeenAt: nowIso,
              lastStudyAt: null
            }
          ],
          subscriptions: [],
          createdAt: nowIso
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

    async loginUser(rawUsername, rawPassword, deviceMeta = {}) {
      return withLock(async () => {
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

        if (user.locked && user.role !== 'admin') {
          return {
            ok: false,
            locked: true,
            lockReason: user.lockReason,
            error: formatLockedError(user, db.settings)
          };
        }

        const guard = trackDeviceAndEnforceAntiSharing(db, user, deviceMeta, { isStudying: false });
        if (guard.changed) {
          await writeDb(db);
        }
        if (!guard.allowed) {
          return {
            ok: false,
            locked: true,
            lockReason: user.lockReason,
            error: formatLockedError(user, db.settings)
          };
        }

        return {
          ok: true,
          authToken: issueUserSessionToken(user, db.settings.hmacSecret),
          user: sanitizeUser(user)
        };
      });
    },

    async recordStudyHeartbeat(authToken, deviceMeta = {}, { isStudying = true, nowMs = Date.now() } = {}) {
      if (!authToken) return { ok: false, status: 401, error: 'Chưa đăng nhập' };
      return withLock(async () => {
        const db = await readDb();
        const payload = verifySignedPayload(authToken, db.settings.hmacSecret);
        if (!payload || payload.kind !== 'user_session' || !payload.exp || nowMs >= payload.exp) {
          return { ok: false, status: 401, error: 'Phiên đăng nhập hết hạn' };
        }
        const user = db.users.find((u) => u.id === payload.userId);
        if (!user) return { ok: false, status: 401, error: 'Tài khoản không tồn tại' };

        const guard = trackDeviceAndEnforceAntiSharing(db, user, deviceMeta, { isStudying, nowMs });
        if (guard.critical) {
          await writeDb(db);
        } else if (guard.changed) {
          scheduleBackgroundFlush();
        }
        if (!guard.allowed) {
          return {
            ok: false,
            status: 403,
            locked: true,
            lockReason: user.lockReason,
            error: formatLockedError(user, db.settings)
          };
        }

        return { ok: true, user: sanitizeUser(user, nowMs) };
      });
    },

    async getUserByToken(authToken, { nowMs = Date.now(), includeLocked = false } = {}) {
      if (!authToken) return null;
      const db = await readDb();
      const payload = verifySignedPayload(authToken, db.settings.hmacSecret);
      if (!payload || payload.kind !== 'user_session') return null;
      if (!payload.exp || nowMs >= payload.exp) return null;

      const user = db.users.find((u) => u.id === payload.userId);
      if (!user) return null;
      if (user.locked && user.role !== 'admin' && !includeLocked) return null;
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

    // --- ADMIN ANTI-SHARING SCANNER & LOCK/UNLOCK CONTROLS ---
    async lockUserAccount(userId, { reason = 'Khóa bởi Quản trị viên do vi phạm quy định dùng chung tài khoản' } = {}) {
      if (!SAFE_ID_RE.test(String(userId))) return null;
      return withLock(async () => {
        const db = await readDb();
        const user = db.users.find((u) => u.id === userId && u.role !== 'admin');
        if (!user) return null;
        lockUserRecord(db, user, 'manual_lock', String(reason).trim() || 'Khóa bởi Quản trị viên');
        await writeDb(db);
        return sanitizeUser(user);
      });
    },

    async unlockUserAccount(userId, { resetDevices = true } = {}) {
      if (!SAFE_ID_RE.test(String(userId))) return null;
      return withLock(async () => {
        const db = await readDb();
        const user = db.users.find((u) => u.id === userId);
        if (!user) return null;
        user.locked = false;
        user.lockReason = '';
        user.lockedAt = null;
        if (resetDevices) {
          user.devices = [];
        }
        appendSecurityLog(db, {
          type: 'admin_unlock',
          userId: user.id,
          username: user.username,
          displayName: user.displayName,
          reason: resetDevices ? 'Admin mở khóa tài khoản & làm mới danh sách thiết bị' : 'Admin mở khóa tài khoản',
          deviceCount: user.devices.length,
          devicesSummary: []
        });
        await writeDb(db);
        return sanitizeUser(user);
      });
    },

    async updateUserCredentials(userId, input = {}) {
      if (!SAFE_ID_RE.test(String(userId))) return null;
      return withLock(async () => {
        const db = await readDb();
        const user = db.users.find((u) => u.id === userId && u.role !== 'admin');
        if (!user) return null;

        const changes = [];
        const oldUsername = user.username;

        if (input.username !== undefined && String(input.username).trim() !== '') {
          const nextUsername = normalizeUsername(input.username);
          if (!USERNAME_RE.test(nextUsername)) {
            throw new Error('Tên đăng nhập cần từ 3–32 ký tự (chữ thường, số, dấu chấm hoặc gạch dưới)');
          }
          if (db.users.some((u) => u.id !== user.id && u.username === nextUsername)) {
            throw new Error('Tên đăng nhập này đã có tài khoản khác sử dụng');
          }
          if (nextUsername !== user.username) {
            user.username = nextUsername;
            for (const o of db.orders || []) {
              if (o.userId === user.id || o.username === oldUsername) {
                o.username = nextUsername;
              }
            }
            changes.push(`tên đăng nhập (@${oldUsername} -> @${nextUsername})`);
          }
        }

        if (input.displayName !== undefined) {
          const nextDisplay = String(input.displayName).trim();
          if (nextDisplay && nextDisplay !== user.displayName) {
            user.displayName = nextDisplay;
            changes.push('họ tên hiển thị');
          }
        }

        if (input.password !== undefined && String(input.password) !== '') {
          const nextPass = String(input.password);
          if (nextPass.length < 4) {
            throw new Error('Mật khẩu mới cần ít nhất 4 ký tự');
          }
          user.passwordHash = hashPassword(nextPass);
          changes.push('mật khẩu');
        }

        if (changes.length === 0) {
          throw new Error('Chưa có thay đổi nào để lưu');
        }

        appendSecurityLog(db, {
          type: 'admin_edit_credentials',
          userId: user.id,
          username: user.username,
          displayName: user.displayName,
          reason: `Admin đã cập nhật ${changes.join(', ')} cho @${user.username}`,
          deviceCount: (user.devices || []).length,
          devicesSummary: []
        });

        await writeDb(db);
        return sanitizeUser(user);
      });
    },

    async runSecurityScan({ nowMs = Date.now() } = {}) {
      return withLock(async () => {
        const db = await readDb();
        const maxDevices = Math.max(1, Number(db.settings.maxDevicesPerAccount ?? 2));
        const windowMs = Math.max(10, Number(db.settings.concurrentWindowSec ?? 45)) * 1000;
        const students = db.users.filter((u) => u.role !== 'admin');

        let newlyLocked = 0;
        const newlyLockedAccounts = [];

        for (const u of students) {
          if (u.locked) continue;
          const devs = Array.isArray(u.devices) ? u.devices : [];

          // Check 1: Device count exceeds policy
          if (devs.length > maxDevices) {
            const reason = `Quét an ninh: Tài khoản đăng nhập trên ${devs.length} thiết bị (vượt giới hạn ${maxDevices} thiết bị)`;
            lockUserRecord(db, u, 'scan_lock', reason, nowMs);
            newlyLocked++;
            newlyLockedAccounts.push(sanitizeUser(u, nowMs));
            continue;
          }

          // Check 2: Overlapping simultaneous study timestamps across distinct devices
          let concurrentPair = null;
          for (let i = 0; i < devs.length; i++) {
            for (let j = i + 1; j < devs.length; j++) {
              const t1 = Date.parse(devs[i].lastStudyAt || '');
              const t2 = Date.parse(devs[j].lastStudyAt || '');
              if (t1 && t2 && Math.abs(t1 - t2) <= windowMs) {
                concurrentPair = [devs[i], devs[j]];
                break;
              }
            }
            if (concurrentPair) break;
          }

          if (concurrentPair) {
            const reason = `Quét an ninh: 2 thiết bị (${concurrentPair[0].label} và ${concurrentPair[1].label}) hoạt động học cùng lúc`;
            lockUserRecord(db, u, 'scan_lock', reason, nowMs);
            newlyLocked++;
            newlyLockedAccounts.push(sanitizeUser(u, nowMs));
            continue;
          }

          // Check 3: Distinct non-local IP sprawl (>= 3 distinct public IPs)
          const publicIps = new Set(
            devs.map((d) => d.ip).filter((ip) => ip && ip !== '127.0.0.1' && ip !== '::1' && ip !== 'local')
          );
          if (publicIps.size >= Math.max(3, maxDevices + 1)) {
            const reason = `Quét an ninh: Truy cập từ ${publicIps.size} địa chỉ mạng IP khác nhau — Nghi vấn phát tán tài khoản`;
            lockUserRecord(db, u, 'scan_lock', reason, nowMs);
            newlyLocked++;
            newlyLockedAccounts.push(sanitizeUser(u, nowMs));
          }
        }

        if (newlyLocked > 0) {
          await writeDb(db);
        }

        const lockedUsers = students.filter((u) => u.locked).map((u) => sanitizeUser(u, nowMs));
        return {
          scannedUsers: students.length,
          newlyLocked,
          totalLocked: lockedUsers.length,
          newlyLockedAccounts,
          lockedUsers,
          securityLogs: (db.securityLogs || []).slice(0, 40)
        };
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

        if (usePg) {
          await ensurePgSchema();
          await pgPool.query(
            `INSERT INTO dc_deck_files (deck_id, html_content, updated_at)
             VALUES ($1, $2, NOW())
             ON CONFLICT (deck_id)
             DO UPDATE SET html_content = EXCLUDED.html_content, updated_at = NOW()`,
            [id, htmlContent]
          );
        } else {
          await fs.writeFile(path.join(uploadsDir, `${id}.html`), htmlContent, 'utf8');
        }
        rawHtmlCache.set(id, htmlContent);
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
          featured: patch.featured !== undefined ? Boolean(patch.featured) : cur.featured,
          updatedAt: new Date().toISOString()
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
        rawHtmlCache.delete(id);
        await writeDb(db);
        if (usePg) {
          await ensurePgSchema();
          await pgPool.query('DELETE FROM dc_deck_files WHERE deck_id = $1', [id]).catch(() => {});
        } else {
          await fs.unlink(path.join(uploadsDir, `${id}.html`)).catch(() => {});
        }
        return true;
      });
    },

    async getDeckHtml(id, { countView = false } = {}) {
      if (!SAFE_ID_RE.test(String(id))) return null;
      const db = await readDb();
      const deck = db.decks.find((d) => d.id === id);
      if (!deck) return null;
      try {
        let html = rawHtmlCache.get(id);
        if (typeof html !== 'string') {
          if (usePg) {
            await ensurePgSchema();
            const fileRes = await pgPool.query('SELECT html_content FROM dc_deck_files WHERE deck_id = $1 LIMIT 1', [id]);
            if (fileRes.rows.length === 0) return null;
            html = String(fileRes.rows[0].html_content || '');
          } else {
            html = await fs.readFile(path.join(uploadsDir, `${id}.html`), 'utf8');
          }
          rawHtmlCache.set(id, html);
        }
        if (countView) {
          deck.views = (deck.views || 0) + 1;
          scheduleBackgroundFlush();
        }
        return { deck, html };
      } catch {
        return null;
      }
    },

    // --- ADMIN-ONLY ACTIVATION CODES ---
    async createSubscriptionCode(options = {}) {
      return withLock(async () => {
        const db = await readDb();
        const plan = getPlanInfo(options.planId, db.settings);
        const grade = String(options.grade || 'Lớp 11').trim();
        const prefix = plan.planId === 'plan_30k' ? 'G30' : 'G15';
        const customRaw = String(options.code || '').replace(/\s+/g, '').trim();
        const code = customRaw
          ? normalizeCode(customRaw)
          : `${prefix}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;

        if (LEGACY_DEMO_CODES.has(code)) {
          throw new Error('Không được sử dụng mã mẫu công khai cũ. Vui lòng để trống để hệ thống tạo mã ngẫu nhiên.');
        }
        if (code.length < 6 || !/^[A-Z0-9_-]{6,32}$/.test(code)) {
          throw new Error('Mã kích hoạt tùy chỉnh cần dài 6–32 ký tự (chỉ gồm chữ in hoa, số, dấu gạch ngang).');
        }

        const maxDevices =
          options.maxDevices !== undefined && options.maxDevices !== null && options.maxDevices !== ''
            ? Math.max(1, Math.min(200, Math.round(Number(options.maxDevices))))
            : 1;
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
          usedBy: [],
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
        const code = normalizeCode(rawCode).replace(/\s+/g, '');
        if (!code || LEGACY_DEMO_CODES.has(code)) {
          return { valid: false, reason: 'Mã kích hoạt không tồn tại hoặc chưa chính xác' };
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

        let updatedUser = null;
        if (userId) {
          const user = db.users.find((u) => u.id === userId);
          if (user) {
            if (user.locked && user.role !== 'admin') {
              return { valid: false, reason: formatLockedError(user, db.settings) };
            }
            const plan = getPlanInfo(entry.planId, db.settings);
            plan.durationDays = entry.durationDays;
            attachPlanToUserRecord(user, plan, entry.grade, {
              nowMs,
              source: `code_${entry.code}`
            });
            entry.usedBy = Array.isArray(entry.usedBy) ? entry.usedBy : [];
            if (!entry.usedBy.includes(user.username)) {
              entry.usedBy.push(user.username);
            }
            updatedUser = sanitizeUser(user, nowMs);
          }
        }

        if (!entry.activatedAt || !entry.expiresAt) {
          entry.activatedAt = new Date(nowMs).toISOString();
          entry.expiresAt = new Date(nowMs + entry.durationDays * 24 * 60 * 60 * 1000).toISOString();
        }
        entry.usedDevices = (entry.usedDevices || 0) + 1;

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

    async canAccessDeck(deckOrId, token, { nowMs = Date.now(), deviceMeta = null, trackStudy = false } = {}) {
      if (!token) return false;
      const db = await readDb();
      const deck =
        typeof deckOrId === 'string'
          ? db.decks.find((d) => d.id === deckOrId)
          : deckOrId;
      if (!deck) return false;

      const payload = verifySignedPayload(token, db.settings.hmacSecret);
      if (!payload || !payload.exp || nowMs >= payload.exp) return false;

      if (payload.kind === 'user_session') {
        const user = db.users.find((u) => u.id === payload.userId);
        if (!user) return false;
        if (user.role === 'admin') return true;
        if (user.locked) return false;

        if (deviceMeta) {
          const guard = trackDeviceAndEnforceAntiSharing(db, user, deviceMeta, {
            isStudying: trackStudy,
            nowMs
          });
          if (guard.critical) {
            await withLock(async () => writeDb(db));
          } else if (guard.changed) {
            scheduleBackgroundFlush();
          }
          if (!guard.allowed) return false;
        }

        const subs = Array.isArray(user.subscriptions) ? user.subscriptions : [];
        return subs.some((s) => {
          const exp = Date.parse(s.expiresAt || '');
          if (!exp || nowMs >= exp) return false;
          return evaluateDeckAccess(deck, s);
        });
      }

      if (payload.subCode && !db.subscriptionCodes.some((c) => c.code === payload.subCode)) {
        return false;
      }
      return evaluateDeckAccess(deck, payload);
    },

    // --- ORDERS ---
    async createOrder(input) {
      return withLock(async () => {
        const db = await readDb();
        const plan = getPlanInfo(input?.planId, db.settings);
        const grade = String(input?.grade || 'Lớp 11').trim();

        let linkedUser = null;
        if (input?.userId) {
          linkedUser = db.users.find((u) => u.id === input.userId) || null;
          if (linkedUser?.locked) {
            throw new Error(formatLockedError(linkedUser, db.settings));
          }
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

        const prefix = plan.planId === 'plan_30k' ? 'G30' : 'G15';
        const generatedCode = `${prefix}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
        if (!accountActivated) {
          db.subscriptionCodes.unshift({
            id: makeId('sub'),
            code: generatedCode,
            planId: plan.planId,
            planName: plan.name,
            grade: order.grade || 'Lớp 11',
            includesExtra: plan.includesExtra,
            durationDays: plan.durationDays,
            maxDevices: 1,
            usedDevices: 0,
            usedBy: [],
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

    async getEffectiveGeminiApiKey() {
      const envKey = String(process.env.GEMINI_API_KEY || '').trim();
      if (envKey) return envKey;
      const db = await readDb();
      return String(db.settings.geminiApiKey || '').trim();
    },

    async getPublicSettings() {
      const db = await readDb();
      const envKey = String(process.env.GEMINI_API_KEY || '').trim();
      const savedKey = String(db.settings.geminiApiKey || '').trim();
      const { adminPassword, hmacSecret, geminiApiKey, ...publicSettings } = db.settings;
      publicSettings.geminiEnabled = Boolean(envKey || savedKey);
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
      const studentUsers = sanitizedUsers.filter((u) => u.role !== 'admin');
      const subscribedUsers = studentUsers.filter((u) => u.activeSubscriptions.length > 0).length;
      const lockedUsersCount = studentUsers.filter((u) => u.locked).length;
      const envKey = String(process.env.GEMINI_API_KEY || '').trim();
      const savedKey = String(db.settings.geminiApiKey || '').trim();
      const { hmacSecret, adminPassword, geminiApiKey, ...safeSettings } = db.settings;
      safeSettings.geminiConfigured = Boolean(envKey || savedKey);
      safeSettings.geminiKeySource = envKey ? 'env' : savedKey ? 'settings' : 'none';

      return {
        stats: {
          totalDecks: db.decks.length,
          classDecks: db.decks.filter((d) => d.category !== 'extra').length,
          extraDecks: db.decks.filter((d) => d.category === 'extra').length,
          totalUsers: studentUsers.length,
          subscribedUsers,
          lockedUsersCount,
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
        orders: db.orders,
        securityLogs: (db.securityLogs || []).slice(0, 40)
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
          'maxDevicesPerAccount',
          'concurrentWindowSec',
          'autoLockOnShare',
          'qrImageUrl',
          'bankId',
          'bankName',
          'accountNo',
          'accountName',
          'zaloPhone',
          'zaloUrl',
          'messengerUrl',
          'adminPassword',
          'geminiApiKey'
        ];
        for (const key of allowed) {
          if (patch[key] !== undefined) {
            if (['planClassPrice', 'planExtraPrice', 'planDurationMonths', 'planDurationDays', 'maxDevicesPerAccount', 'concurrentWindowSec'].includes(key)) {
              db.settings[key] = Math.max(1, Math.round(Number(patch[key])));
            } else if (key === 'autoLockOnShare') {
              db.settings[key] = Boolean(patch[key]);
            } else if (key === 'geminiApiKey') {
              const trimmed = String(patch[key] || '').trim();
              if (trimmed === '__CLEAR__') {
                delete db.settings.geminiApiKey;
              } else if (trimmed.length > 0) {
                db.settings.geminiApiKey = trimmed;
              }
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
        const envKey = String(process.env.GEMINI_API_KEY || '').trim();
        const savedKey = String(db.settings.geminiApiKey || '').trim();
        const { hmacSecret, adminPassword, geminiApiKey, ...safeSettings } = db.settings;
        safeSettings.geminiConfigured = Boolean(envKey || savedKey);
        safeSettings.geminiKeySource = envKey ? 'env' : savedKey ? 'settings' : 'none';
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
