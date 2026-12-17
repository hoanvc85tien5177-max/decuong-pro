import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/lib/store.js';

async function makeTempStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-store-'));
  const store = createStore(dir);
  await store.init();
  return { store, dir };
}

const MINI_HTML = `<!DOCTYPE html><html><head><title>Đề Tin Học 11 HK1</title></head><body>
<script>const data = {"mcq_lessons":[{"id":"b1","title":"B1","questions":[{"id":"1","label":"1","text":"Q1","options":{"A":"1","B":"2"},"key":"A","explain":"E"}]}],"tf_questions":[],"essay_questions":[]};</script>
</body></html>`;

test('store creates deck, persists private HTML, and hides unlockCodes from public listing', async () => {
  const { store, dir } = await makeTempStore();
  try {
    const created = await store.createDeck({
      filename: 'tin11.html',
      htmlContent: MINI_HTML,
      price: 19000,
      originalPrice: 35000,
      unlockCodes: ['TET2027']
    });

    assert.equal(created.subject, 'Tin học');
    assert.equal(created.grade, 'Lớp 11');
    assert.equal(created.price, 19000);

    const publicDecks = await store.listPublicDecks();
    assert.equal(publicDecks.length, 1);
    assert.equal(publicDecks[0].unlockCodes, undefined, 'Public listing must never expose unlock codes');

    const loaded = await store.getDeckHtml(created.id);
    assert.ok(loaded);
    assert.ok(loaded.html.includes('Đề Tin Học 11 HK1'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('store normalizes unlock codes, enforces maxUses, and issues reusable signed passToken', async () => {
  const { store, dir } = await makeTempStore();
  try {
    const deck = await store.createDeck({
      filename: 'tin11.html',
      htmlContent: MINI_HTML,
      price: 20000,
      unlockCodes: []
    });

    await store.generateUnlockCode(deck.id, { code: 'SINGLE1', maxUses: 1 });

    // First activation with lowercase + whitespace succeeds and issues passToken
    const res1 = await store.verifyUnlockCode(deck.id, '  single1 ', { consume: true });
    assert.equal(res1.valid, true);
    assert.equal(res1.accessType, 'deck_code');
    assert.ok(res1.passToken);

    // Reusing the issued passToken for viewing/downloading succeeds indefinitely
    assert.equal(await store.verifyPassToken(deck.id, res1.passToken), true);
    assert.equal(await store.verifyPassToken('other_deck', res1.passToken), false);

    // Second distinct activation attempt of maxUses=1 code fails
    const res2 = await store.verifyUnlockCode(deck.id, 'SINGLE1', { consume: true });
    assert.equal(res2.valid, false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('VIP combo code unlocks every paid deck and issues wildcard passToken', async () => {
  const { store, dir } = await makeTempStore();
  try {
    await store.updateSettings({ vipComboCode: 'VIPTET99', vipComboPrice: 49000 });
    const d1 = await store.createDeck({ filename: 'a.html', htmlContent: MINI_HTML, price: 19000 });
    const d2 = await store.createDeck({ filename: 'b.html', htmlContent: MINI_HTML, price: 25000 });

    const res = await store.verifyUnlockCode(d1.id, 'viptet99', { consume: true });
    assert.equal(res.valid, true);
    assert.equal(res.accessType, 'vip_combo');
    assert.equal(await store.verifyPassToken(d1.id, res.passToken), true);
    assert.equal(await store.verifyPassToken(d2.id, res.passToken), true);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('order approval generates buyer code, increments revenue, and rejects path traversal ids', async () => {
  const { store, dir } = await makeTempStore();
  try {
    const deck = await store.createDeck({ filename: 'tin11.html', htmlContent: MINI_HTML, price: 19000 });
    const order = await store.createOrder({
      deckId: deck.id,
      buyerName: 'Nguyễn Văn A',
      buyerContact: '0901234567',
      transferNote: 'DC TIN11',
      amount: 19000
    });
    assert.equal(order.status, 'pending');

    const approved = await store.approveOrder(order.id);
    assert.ok(approved);
    assert.equal(approved.order.status, 'approved');
    assert.ok(approved.generatedCode.startsWith('TET-'));

    // Buyer can unlock immediately with generatedCode
    const unlock = await store.verifyUnlockCode(deck.id, approved.generatedCode, { consume: true });
    assert.equal(unlock.valid, true);

    const dash = await store.getAdminDashboard();
    assert.equal(dash.stats.totalRevenue, 19000);
    assert.equal(dash.stats.approvedOrders, 1);

    // Path traversal check
    const traversal = await store.getDeckHtml('../../package.json');
    assert.equal(traversal, null);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
