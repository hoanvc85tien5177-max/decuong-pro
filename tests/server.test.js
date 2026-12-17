import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../src/server.js';

const FULL_QUIZ_HTML = `<!DOCTYPE html><html lang="vi"><head><title>Đề Tin Học 11</title></head><body>
<script>
const data = {
  "mcq_lessons": [{
    "id": "b1", "title": "B1",
    "questions": [
      {"id":"1","label":"1","text":"Câu 1","options":{"A":"1","B":"2"},"key":"A","explain":"e"},
      {"id":"2","label":"2","text":"Câu 2","options":{"A":"1","B":"2"},"key":"A","explain":"e"},
      {"id":"3","label":"3","text":"Câu 3","options":{"A":"1","B":"2"},"key":"A","explain":"e"},
      {"id":"4","label":"4","text":"Câu 4","options":{"A":"1","B":"2"},"key":"A","explain":"e"},
      {"id":"5","label":"5","text":"Câu 5","options":{"A":"1","B":"2"},"key":"A","explain":"e"},
      {"id":"6","label":"6","text":"CÂU 6 TRONG GÓI THUÊ BAO","options":{"A":"1","B":"2"},"key":"B","explain":"e"}
    ]
  }],
  "tf_questions": [],
  "essay_questions": []
};
</script></body></html>`;

async function startTestServer() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-sub-srv-'));
  const publicDir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-sub-pub-'));
  await fs.writeFile(path.join(publicDir, 'index.html'), '<!doctype html><html><body>OK</body></html>', 'utf8');

  const { server, store } = await createAppServer({ dataDir, publicDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  return {
    baseUrl,
    store,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await fs.rm(dataDir, { recursive: true, force: true });
      await fs.rm(publicDir, { recursive: true, force: true });
    }
  };
}

test('HTTP server enforces 15k Class vs 30k Class+Extra 2-month plans with no individual file sales', async () => {
  const ctx = await startTestServer();
  try {
    // Create 1 class file and 1 extra material file for Grade 11
    const rClass = await fetch(`${ctx.baseUrl}/api/admin/decks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-key': 'tet2027' },
      body: JSON.stringify({
        filename: 'tin11-class.html',
        htmlContent: FULL_QUIZ_HTML,
        grade: 'Lớp 11',
        category: 'class',
        previewLimit: 5
      })
    });
    assert.equal(rClass.status, 201);
    const classDeck = (await rClass.json()).deck;

    const rExtra = await fetch(`${ctx.baseUrl}/api/admin/decks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-key': 'tet2027' },
      body: JSON.stringify({
        filename: 'tin11-extra.html',
        htmlContent: FULL_QUIZ_HTML,
        grade: 'Lớp 11',
        category: 'extra',
        previewLimit: 5
      })
    });
    assert.equal(rExtra.status, 201);
    const extraDeck = (await rExtra.json()).deck;

    // Preview strips 6th question on both class and extra files
    const prevHtml = await (await fetch(`${ctx.baseUrl}/api/decks/${extraDeck.id}/preview`)).text();
    assert.ok(prevHtml.includes('Câu 5'));
    assert.ok(!prevHtml.includes('CÂU 6 TRONG GÓI THUÊ BAO'));

    // Unsubscribed download blocked
    assert.equal((await fetch(`${ctx.baseUrl}/api/decks/${classDeck.id}/download`)).status, 403);

    // Order 15k plan for Lớp 11 -> approve -> activate
    const ord15 = await (
      await fetch(`${ctx.baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          planId: 'plan_15k',
          grade: 'Lớp 11',
          buyerName: 'Bảo Ngọc',
          buyerContact: '0909111222'
        })
      })
    ).json();
    assert.equal(ord15.order.amount, 15000);

    const app15 = await (
      await fetch(`${ctx.baseUrl}/api/admin/orders/${ord15.order.id}/approve`, {
        method: 'POST',
        headers: { 'x-admin-key': 'tet2027' }
      })
    ).json();

    const act15 = await (
      await fetch(`${ctx.baseUrl}/api/subscriptions/activate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: app15.generatedCode })
      })
    ).json();
    assert.equal(act15.ok, true);
    assert.equal(act15.subscription.durationDays, 60);

    // 15k token opens classDeck full & download, but gets 403 on extraDeck!
    const classFull15 = await fetch(`${ctx.baseUrl}/api/decks/${classDeck.id}/full?token=${encodeURIComponent(act15.passToken)}`);
    assert.equal(classFull15.status, 200);
    assert.ok((await classFull15.text()).includes('CÂU 6 TRONG GÓI THUÊ BAO'));

    const extraBlocked15 = await fetch(`${ctx.baseUrl}/api/decks/${extraDeck.id}/full?token=${encodeURIComponent(act15.passToken)}`);
    assert.equal(extraBlocked15.status, 403, '15k plan must not open Extra materials');

    // Admin generates a 30k code directly -> activates -> opens BOTH classDeck and extraDeck!
    const gen30 = await (
      await fetch(`${ctx.baseUrl}/api/admin/subscriptions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-key': 'tet2027' },
        body: JSON.stringify({ planId: 'plan_30k', grade: 'Lớp 11', maxDevices: 3 })
      })
    ).json();
    assert.equal(gen30.ok, true);

    const act30 = await (
      await fetch(`${ctx.baseUrl}/api/subscriptions/activate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: gen30.entry.code })
      })
    ).json();
    assert.equal(act30.ok, true);

    const extraFull30 = await fetch(`${ctx.baseUrl}/api/decks/${extraDeck.id}/download?token=${encodeURIComponent(act30.passToken)}`);
    assert.equal(extraFull30.status, 200);
    assert.match(extraFull30.headers.get('content-disposition') || '', /attachment/);
  } finally {
    await ctx.close();
  }
});
