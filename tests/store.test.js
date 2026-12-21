import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/lib/store.js';

async function makeTempStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-acc-store-'));
  const store = createStore(dir);
  await store.init();
  return { store, dir };
}

const SAMPLE_HTML = `<!DOCTYPE html><html><head><title>Đề Tin Học 11 HK1</title></head><body>
<script>const data = {"mcq_lessons":[{"id":"b1","title":"B1","questions":[{"id":"1","label":"1","text":"Q1","options":{"A":"1","B":"2"},"key":"A","explain":"E"}]}],"tf_questions":[],"essay_questions":[]};</script>
</body></html>`;

test('store seeds default admin account (PThanhT / 1605) with scrypt hash and grants admin full deck access', async () => {
  const { store, dir } = await makeTempStore();
  try {
    const extraDeck = await store.createDeck({
      filename: 'extra.html',
      htmlContent: SAMPLE_HTML,
      grade: 'Lớp 12',
      category: 'extra'
    });

    const oldLogin = await store.loginUser('admin', 'admin2027');
    assert.equal(oldLogin.ok, false, 'Old admin credentials must be rejected');

    const badLogin = await store.loginUser('PThanhT', 'wrongpass');
    assert.equal(badLogin.ok, false);

    const adminLogin = await store.loginUser('PThanhT', '1605');
    assert.equal(adminLogin.ok, true);
    assert.equal(adminLogin.user.role, 'admin');
    assert.equal(adminLogin.user.username, 'pthanht');
    assert.equal(adminLogin.user.passwordHash, undefined, 'Must never leak passwordHash');
    assert.ok(adminLogin.authToken);

    // Admin account automatically accesses any class or extra deck
    assert.equal(await store.canAccessDeck(extraDeck, adminLogin.authToken), true);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('student registers account, buys 15k or 30k plan, and order approval activates the student account directly for 2 months', async () => {
  const { store, dir } = await makeTempStore();
  try {
    const d11Class = await store.createDeck({ filename: 'tin11.html', htmlContent: SAMPLE_HTML, grade: 'Lớp 11', category: 'class' });
    const d12Class = await store.createDeck({ filename: 'tin12.html', htmlContent: SAMPLE_HTML, grade: 'Lớp 12', category: 'class' });
    const d11Extra = await store.createDeck({ filename: 'extra11.html', htmlContent: SAMPLE_HTML, grade: 'Lớp 11', category: 'extra' });

    // 1. Student registers account
    const reg = await store.registerUser({
      username: 'MinhKhoi11',
      password: 'password123',
      displayName: 'Trần Minh Khôi',
      defaultGrade: 'Lớp 11'
    });
    assert.equal(reg.ok, true);
    assert.equal(reg.user.username, 'minhkhoi11');
    assert.equal(reg.user.role, 'user');

    // Duplicate registration blocked
    await assert.rejects(() =>
      store.registerUser({ username: 'minhkhoi11', password: '123456', displayName: 'Dup' })
    );

    // Before buying a plan, account cannot open full decks
    assert.equal(await store.canAccessDeck(d11Class, reg.authToken), false);

    // 2. Student submits order for 15k Class Plan bound to their userId
    const ord15 = await store.createOrder({
      userId: reg.user.id,
      planId: 'plan_15k',
      grade: 'Lớp 11',
      buyerContact: '0901234567'
    });
    assert.equal(ord15.amount, 15000);
    assert.equal(ord15.username, 'minhkhoi11');

    // 3. Admin approves order -> Student account is IMMEDIATELY activated (even on a brand-new login token!)
    const t0 = Date.UTC(2026, 11, 17, 12, 0, 0);
    const approved15 = await store.approveOrder(ord15.id, { nowMs: t0 });
    assert.equal(approved15.accountActivated, true);

    const freshLogin = await store.loginUser('minhkhoi11', 'password123');
    assert.equal(freshLogin.user.activeSubscriptions.length, 1);
    assert.equal(await store.canAccessDeck(d11Class, freshLogin.authToken, { nowMs: t0 + 1000 }), true);
    assert.equal(await store.canAccessDeck(d12Class, freshLogin.authToken, { nowMs: t0 + 1000 }), false);
    assert.equal(await store.canAccessDeck(d11Extra, freshLogin.authToken, { nowMs: t0 + 1000 }), false, '15k plan must not open Extra materials');

    // Strict 2-month (60-day) expiration check on user account subscription
    const after60Days = t0 + 60 * 24 * 60 * 60 * 1000 + 1000;
    assert.equal(await store.canAccessDeck(d11Class, freshLogin.authToken, { nowMs: after60Days }), false, 'Account plan must expire after 60 days');

    // 4. Admin grants 30k Class + Extra plan directly to student account
    await store.grantPlanToUser(reg.user.id, { planId: 'plan_30k', grade: 'Lớp 11', nowMs: t0 });
    assert.equal(await store.canAccessDeck(d11Extra, freshLogin.authToken, { nowMs: t0 + 5000 }), true, '30k plan on account unlocks Extra materials');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('logged-in student redeeming a gift/promo code binds the 2-month plan permanently to their account', async () => {
  const { store, dir } = await makeTempStore();
  try {
    const extraDeck = await store.createDeck({ filename: 'extra.html', htmlContent: SAMPLE_HTML, grade: 'Lớp 11', category: 'extra' });
    const reg = await store.registerUser({ username: 'lananh', password: '123456', displayName: 'Lan Anh' });
    await store.createSubscriptionCode({ code: 'GIFT30-11', planId: 'plan_30k', grade: 'Lớp 11', maxDevices: 1 });

    const act = await store.activateSubscription('gift30-11', { userId: reg.user.id });
    assert.equal(act.valid, true);

    // Logging in from another device later still has full 30k access on the account!
    const secondDeviceLogin = await store.loginUser('lananh', '123456');
    assert.equal(await store.canAccessDeck(extraDeck, secondDeviceLogin.authToken), true);
    assert.equal(await store.getDeckHtml('../../package.json'), null);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('never seeds public demo codes LOP11-15K or FULL11-30K, purges them on init, and defaults new Admin codes to 1 random use', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-nocode-'));
  try {
    // Simulate legacy DB containing leaked public demo codes
    const legacyDb = {
      settings: { planClassPrice: 15000, planExtraPrice: 30000 },
      users: [],
      decks: [],
      orders: [],
      securityLogs: [],
      subscriptionCodes: [
        { id: 's1', code: 'LOP11-15K', planId: 'plan_15k', grade: 'Lớp 11', maxDevices: 5, usedDevices: 0 },
        { id: 's2', code: 'FULL11-30K', planId: 'plan_30k', grade: 'Lớp 11', maxDevices: 5, usedDevices: 0 }
      ]
    };
    await fs.writeFile(path.join(dir, 'db.json'), JSON.stringify(legacyDb), 'utf8');

    const store = createStore(dir);
    await store.init();

    // Legacy demo codes must be purged automatically and unusable
    const dash = await store.getAdminDashboard();
    assert.equal(dash.subscriptionCodes.length, 0, 'Legacy demo codes must be purged on startup');

    const reg = await store.registerUser({ username: 'hacker', password: 'password', displayName: 'Hacker' });
    assert.equal((await store.activateSubscription('LOP11-15K', { userId: reg.user.id })).valid, false);
    assert.equal((await store.activateSubscription('FULL11-30K', { userId: reg.user.id })).valid, false);

    // Admin cannot accidentally create legacy public demo codes
    await assert.rejects(() => store.createSubscriptionCode({ code: 'LOP11-15K', planId: 'plan_15k', grade: 'Lớp 11' }));
    await assert.rejects(() => store.createSubscriptionCode({ code: 'FULL11-30K', planId: 'plan_30k', grade: 'Lớp 11' }));

    // Auto-generated Admin code must be unpredictable (>= 12 chars) and single-use by default (maxDevices = 1)
    const created = await store.createSubscriptionCode({ planId: 'plan_30k', grade: 'Lớp 11', note: 'Khach Minh' });
    assert.match(created.code, /^G30-[A-F0-9]{10}$/);
    assert.equal(created.maxDevices, 1, 'Admin activation code must default to 1 single use');

    const okFirst = await store.activateSubscription(created.code, { userId: reg.user.id });
    assert.equal(okFirst.valid, true);

    const reg2 = await store.registerUser({ username: 'friend2', password: 'password', displayName: 'Friend 2' });
    const blockedSecond = await store.activateSubscription(created.code, { userId: reg2.user.id });
    assert.equal(blockedSecond.valid, false, 'Single-use code must be rejected on second account');

    const dashAfter = await store.getAdminDashboard();
    assert.deepEqual(dashAfter.subscriptionCodes[0].usedBy, ['hacker']);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('admin updates a student username, displayName, and password without affecting other users or leaking password in logs', async () => {
  const { store, dir } = await makeTempStore();
  try {
    const stu1 = await store.registerUser({ username: 'oldname1', password: 'oldpass1', displayName: 'Tên Cũ' });
    await store.registerUser({ username: 'takenuser', password: 'password2', displayName: 'Người Khác' });
    const ord = await store.createOrder({ userId: stu1.user.id, planId: 'plan_15k', grade: 'Lớp 11', buyerContact: '0909123456' });

    // Reject duplicate username
    await assert.rejects(() =>
      store.updateUserCredentials(stu1.user.id, { username: 'takenuser' })
    );

    // Reject short password
    await assert.rejects(() =>
      store.updateUserCredentials(stu1.user.id, { password: '123' })
    );

    // Update username, displayName, and password cleanly
    const updated = await store.updateUserCredentials(stu1.user.id, {
      username: 'NewName_11',
      displayName: 'Tên Mới',
      password: 'newpassword99'
    });
    assert.equal(updated.username, 'newname_11');
    assert.equal(updated.displayName, 'Tên Mới');
    assert.equal(updated.passwordHash, undefined);

    // Old credentials fail; new credentials succeed
    assert.equal((await store.loginUser('oldname1', 'oldpass1')).ok, false);
    assert.equal((await store.loginUser('newname_11', 'oldpass1')).ok, false);
    assert.equal((await store.loginUser('newname_11', 'newpassword99')).ok, true);

    // Linked order username also updated & password never appears in securityLogs
    const orders = await store.listUserOrders(stu1.user.id);
    assert.equal(orders.find((o) => o.id === ord.id)?.username, 'newname_11');
    const dash = await store.getAdminDashboard();
    assert.ok(dash.securityLogs.some((l) => l.type === 'admin_edit_credentials'));
    assert.ok(!JSON.stringify(dash.securityLogs).includes('newpassword99'), 'Must never log plaintext password');

    // Cannot target admin accounts via student credential editor
    const adminRec = dash.users.find((u) => u.role === 'admin');
    assert.equal(await store.updateUserCredentials(adminRec.id, { username: 'hijack' }), null);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
