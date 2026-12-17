import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/lib/store.js';

async function makeTempStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-sub-store-'));
  const store = createStore(dir);
  await store.init();
  return { store, dir };
}

const SAMPLE_HTML = `<!DOCTYPE html><html><head><title>Đề Tin Học 11 HK1</title></head><body>
<script>const data = {"mcq_lessons":[{"id":"b1","title":"B1","questions":[{"id":"1","label":"1","text":"Q1","options":{"A":"1","B":"2"},"key":"A","explain":"E"}]}],"tf_questions":[],"essay_questions":[]};</script>
</body></html>`;

test('store creates class and extra decks without individual retail pricing and hides subscription codes publicly', async () => {
  const { store, dir } = await makeTempStore();
  try {
    const classDeck = await store.createDeck({
      filename: 'tin11.html',
      htmlContent: SAMPLE_HTML,
      grade: 'Lớp 11',
      category: 'class'
    });
    const extraDeck = await store.createDeck({
      filename: 'sql-nang-cao.html',
      htmlContent: SAMPLE_HTML,
      grade: 'Lớp 11',
      category: 'extra'
    });

    assert.equal(classDeck.category, 'class');
    assert.equal(extraDeck.category, 'extra');
    assert.equal(classDeck.price, undefined, 'Individual file purchase must not exist');

    const pub = await store.getPublicSettings();
    assert.equal(pub.planClassPrice, 15000);
    assert.equal(pub.planExtraPrice, 30000);
    assert.equal(pub.planDurationMonths, 2);
    assert.equal(pub.planDurationDays, 60);
    assert.equal(pub.adminPassword, undefined);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('15k class plan unlocks only matching grade class files; 30k plan unlocks matching grade class files AND extra materials', async () => {
  const { store, dir } = await makeTempStore();
  try {
    const d11Class = await store.createDeck({ filename: 'tin11.html', htmlContent: SAMPLE_HTML, grade: 'Lớp 11', category: 'class' });
    const d12Class = await store.createDeck({ filename: 'tin12.html', htmlContent: SAMPLE_HTML, grade: 'Lớp 12', category: 'class' });
    const d11Extra = await store.createDeck({ filename: 'extra11.html', htmlContent: SAMPLE_HTML, grade: 'Lớp 11', category: 'extra' });
    const dCommonExtra = await store.createDeck({ filename: 'extra-chung.html', htmlContent: SAMPLE_HTML, grade: 'Chung', category: 'extra' });

    await store.createSubscriptionCode({ code: 'C11-15K', planId: 'plan_15k', grade: 'Lớp 11', maxDevices: 2 });
    await store.createSubscriptionCode({ code: 'F11-30K', planId: 'plan_30k', grade: 'Lớp 11', maxDevices: 2 });

    const act15 = await store.activateSubscription('  c11-15k ');
    assert.equal(act15.valid, true);
    assert.equal(act15.subscription.planId, 'plan_15k');
    assert.equal(act15.subscription.grade, 'Lớp 11');
    assert.equal(act15.subscription.includesExtra, false);

    // 15k Grade 11 token checks
    assert.equal(await store.canAccessDeck(d11Class, act15.passToken), true, '15k unlocks Grade 11 class file');
    assert.equal(await store.canAccessDeck(d12Class, act15.passToken), false, '15k Grade 11 must not unlock Grade 12');
    assert.equal(await store.canAccessDeck(d11Extra, act15.passToken), false, '15k must NEVER unlock extra materials');
    assert.equal(await store.canAccessDeck(dCommonExtra, act15.passToken), false, '15k must NEVER unlock common extra materials');

    // 30k Grade 11 token checks
    const act30 = await store.activateSubscription('F11-30K');
    assert.equal(act30.valid, true);
    assert.equal(act30.subscription.includesExtra, true);
    assert.equal(await store.canAccessDeck(d11Class, act30.passToken), true);
    assert.equal(await store.canAccessDeck(d11Extra, act30.passToken), true, '30k unlocks Grade 11 extra material');
    assert.equal(await store.canAccessDeck(dCommonExtra, act30.passToken), true, '30k unlocks common extra material');
    assert.equal(await store.canAccessDeck(d12Class, act30.passToken), false, '30k Grade 11 still scoped to Grade 11 class files');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('2-month (60-day) subscription expires strictly after 60 days and enforces maxDevices', async () => {
  const { store, dir } = await makeTempStore();
  try {
    const deck = await store.createDeck({ filename: 'tin11.html', htmlContent: SAMPLE_HTML, grade: 'Lớp 11', category: 'class' });
    await store.createSubscriptionCode({ code: 'TWO-MONTHS', planId: 'plan_30k', grade: 'Lớp 11', maxDevices: 1 });

    const t0 = Date.UTC(2026, 11, 17, 12, 0, 0);
    const act = await store.activateSubscription('TWO-MONTHS', { nowMs: t0 });
    assert.equal(act.valid, true);

    // Day 59: still valid
    const day59 = t0 + 59 * 24 * 60 * 60 * 1000;
    assert.equal(await store.canAccessDeck(deck, act.passToken, { nowMs: day59 }), true);

    // Day 60 + 1 second: expired!
    const after60Days = t0 + 60 * 24 * 60 * 60 * 1000 + 1000;
    assert.equal(await store.canAccessDeck(deck, act.passToken, { nowMs: after60Days }), false, 'Must expire after 2 months (60 days)');

    // Second device activation rejected when maxDevices === 1
    const secondDevice = await store.activateSubscription('TWO-MONTHS', { nowMs: t0 + 5000 });
    assert.equal(secondDevice.valid, false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('plan orders (15k and 30k) generate matching 2-month subscription codes upon approval and block path traversal', async () => {
  const { store, dir } = await makeTempStore();
  try {
    const dExtra = await store.createDeck({ filename: 'extra.html', htmlContent: SAMPLE_HTML, grade: 'Lớp 12', category: 'extra' });

    const order = await store.createOrder({
      planId: 'plan_30k',
      grade: 'Lớp 12',
      buyerName: 'Lê Hoàng Minh',
      buyerContact: '0911222333',
      transferNote: 'GOI30K L12 MINH'
    });
    assert.equal(order.amount, 30000);
    assert.equal(order.planId, 'plan_30k');
    assert.equal(order.grade, 'Lớp 12');

    const approved = await store.approveOrder(order.id);
    assert.ok(approved.generatedCode);

    const act = await store.activateSubscription(approved.generatedCode);
    assert.equal(act.valid, true);
    assert.equal(await store.canAccessDeck(dExtra, act.passToken), true);

    const dash = await store.getAdminDashboard();
    assert.equal(dash.stats.totalRevenue, 30000);
    assert.equal(await store.getDeckHtml('../../package.json'), null);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
