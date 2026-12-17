import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../src/server.js';

const PAID_HTML = `<!DOCTYPE html><html lang="vi"><head><title>Đề Tin Học 11 VIP</title></head><body>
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
      {"id":"6","label":"6","text":"BÍ MẬT CÂU 6 CHỈ VIP MỚI THẤY","options":{"A":"1","B":"2"},"key":"B","explain":"e"}
    ]
  }],
  "tf_questions": [],
  "essay_questions": []
};
</script></body></html>`;

async function startTestServer() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-srv-data-'));
  const publicDir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-srv-pub-'));
  await fs.writeFile(path.join(publicDir, 'index.html'), '<!doctype html><html><body>OK</body></html>', 'utf8');

  const { server, store } = await createAppServer({ dataDir, publicDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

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

test('HTTP server protects paid decks in preview/full/download and unlocks via valid code or approved VietQR order', async () => {
  const ctx = await startTestServer();
  try {
    // 1. Unauthorized admin access blocked
    const unauth = await fetch(`${ctx.baseUrl}/api/admin/dashboard`);
    assert.equal(unauth.status, 401);

    // 2. Admin creates paid deck via HTTP API
    const createRes = await fetch(`${ctx.baseUrl}/api/admin/decks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-key': 'tet2027' },
      body: JSON.stringify({
        filename: 'tin11-vip.html',
        htmlContent: PAID_HTML,
        price: 19000,
        previewLimit: 5,
        unlockCodes: ['OPEN19K']
      })
    });
    assert.equal(createRes.status, 201);
    const { deck } = await createRes.json();

    // 3. Bootstrap hides secret codes and passwords
    const bootRes = await fetch(`${ctx.baseUrl}/api/bootstrap`);
    assert.equal(bootRes.status, 200);
    const boot = await bootRes.json();
    assert.equal(boot.decks.length, 1);
    assert.equal(boot.decks[0].unlockCodes, undefined);
    assert.equal(boot.settings.adminPassword, undefined);
    assert.equal(boot.settings.vipComboCode, undefined);

    // 4. Preview serves 5 questions and strips 6th secret question
    const prevRes = await fetch(`${ctx.baseUrl}/api/decks/${deck.id}/preview`);
    assert.equal(prevRes.status, 200);
    const prevHtml = await prevRes.text();
    assert.ok(prevHtml.includes('Câu 5'));
    assert.ok(!prevHtml.includes('BÍ MẬT CÂU 6 CHỈ VIP MỚI THẤY'));

    // 5. Full and download endpoints reject unauthenticated access with 403
    const fullBlocked = await fetch(`${ctx.baseUrl}/api/decks/${deck.id}/full`);
    assert.equal(fullBlocked.status, 403);
    const dlBlocked = await fetch(`${ctx.baseUrl}/api/decks/${deck.id}/download`);
    assert.equal(dlBlocked.status, 403);

    // 6. Customer submits VietQR transfer order -> Admin approves -> Buyer unlocks and downloads full HTML
    const ordRes = await fetch(`${ctx.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        deckId: deck.id,
        buyerName: 'Trần Minh Khôi',
        buyerContact: '0912345678',
        transferNote: 'DC TIN11 KHOI',
        amount: 19000
      })
    });
    assert.equal(ordRes.status, 201);
    const { order } = await ordRes.json();

    const approveRes = await fetch(`${ctx.baseUrl}/api/admin/orders/${order.id}/approve`, {
      method: 'POST',
      headers: { 'x-admin-key': 'tet2027' }
    });
    assert.equal(approveRes.status, 200);
    const { generatedCode } = await approveRes.json();

    const unlockRes = await fetch(`${ctx.baseUrl}/api/decks/${deck.id}/unlock`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: generatedCode })
    });
    assert.equal(unlockRes.status, 200);
    const { passToken } = await unlockRes.json();
    assert.ok(passToken);

    const fullOk = await fetch(`${ctx.baseUrl}/api/decks/${deck.id}/full?token=${encodeURIComponent(passToken)}`);
    assert.equal(fullOk.status, 200);
    const fullHtml = await fullOk.text();
    assert.ok(fullHtml.includes('BÍ MẬT CÂU 6 CHỈ VIP MỚI THẤY'));

    const dlOk = await fetch(`${ctx.baseUrl}/api/decks/${deck.id}/download?token=${encodeURIComponent(passToken)}`);
    assert.equal(dlOk.status, 200);
    assert.match(dlOk.headers.get('content-disposition') || '', /attachment/);
  } finally {
    await ctx.close();
  }
});

test('HTTP server supports global VIP combo unlock and custom Word/PDF-to-HTML requests', async () => {
  const ctx = await startTestServer();
  try {
    const vipBad = await fetch(`${ctx.baseUrl}/api/vip/unlock`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'WRONGCODE' })
    });
    assert.equal(vipBad.status, 400);

    const vipGood = await fetch(`${ctx.baseUrl}/api/vip/unlock`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'vipTet2027' })
    });
    assert.equal(vipGood.status, 200);
    const vipBody = await vipGood.json();
    assert.equal(vipBody.accessType, 'vip_combo');
    assert.ok(vipBody.passToken);

    const customRes = await fetch(`${ctx.baseUrl}/api/custom-requests`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Cô Lan Giáo Viên Sử',
        contact: '0988777666',
        subject: 'Lịch sử 12',
        questionCount: 120,
        budget: '100.000đ',
        note: 'Chuyển file Word đề cương HK2 sang web HTML chấm điểm ngay'
      })
    });
    assert.equal(customRes.status, 201);
  } finally {
    await ctx.close();
  }
});
