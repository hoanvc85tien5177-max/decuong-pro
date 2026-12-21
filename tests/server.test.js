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
      {"id":"6","label":"6","text":"CÂU 6 CHỈ MỞ KHI TÀI KHOẢN CÓ GÓI","options":{"A":"1","B":"2"},"key":"B","explain":"e"}
    ]
  }],
  "tf_questions": [],
  "essay_questions": []
};
</script></body></html>`;

async function startTestServer() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-acc-srv-'));
  const publicDir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-acc-pub-'));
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

test('HTTP server authenticates Admin & Student accounts and activates student account upon plan purchase approval', async () => {
  const ctx = await startTestServer();
  try {
    // 1. Admin logs in via unified /api/auth/login with PThanhT / 1605
    const admLogin = await (
      await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'PThanhT', password: '1605' })
      })
    ).json();
    assert.equal(admLogin.ok, true);
    assert.equal(admLogin.user.role, 'admin');
    const adminHeaders = {
      'content-type': 'application/json',
      authorization: `Bearer ${admLogin.authToken}`
    };

    // 2. Admin uploads 1 class file and 1 extra file
    const classDeck = (
      await (
        await fetch(`${ctx.baseUrl}/api/admin/decks`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ filename: 'class11.html', htmlContent: FULL_QUIZ_HTML, grade: 'Lớp 11', category: 'class' })
        })
      ).json()
    ).deck;

    const extraDeck = (
      await (
        await fetch(`${ctx.baseUrl}/api/admin/decks`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ filename: 'extra11.html', htmlContent: FULL_QUIZ_HTML, grade: 'Lớp 11', category: 'extra' })
        })
      ).json()
    ).deck;

    // 3. Student registers a new account via /api/auth/register
    const stuReg = await (
      await fetch(`${ctx.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          username: 'ngocanh11',
          password: '123456',
          displayName: 'Ngọc Ánh',
          defaultGrade: 'Lớp 11'
        })
      })
    ).json();
    assert.equal(stuReg.ok, true);
    const stuToken = stuReg.authToken;

    // Non-admin user blocked from /api/admin/dashboard (403/401)
    const stuTryAdmin = await fetch(`${ctx.baseUrl}/api/admin/dashboard`, {
      headers: { authorization: `Bearer ${stuToken}` }
    });
    assert.equal(stuTryAdmin.status, 401);

    // Before buying plan: preview strips question 6, full returns 403
    const prevText = await (await fetch(`${ctx.baseUrl}/api/decks/${extraDeck.id}/preview?token=${encodeURIComponent(stuToken)}`)).text();
    assert.ok(!prevText.includes('CÂU 6 CHỈ MỞ KHI TÀI KHOẢN CÓ GÓI'));
    assert.equal((await fetch(`${ctx.baseUrl}/api/decks/${classDeck.id}/full?token=${encodeURIComponent(stuToken)}`)).status, 403);

    // 4. Student places order for 30k Plan (logged in!)
    const ordRes = await fetch(`${ctx.baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${stuToken}`
      },
      body: JSON.stringify({
        planId: 'plan_30k',
        grade: 'Lớp 11',
        buyerContact: '0988111222'
      })
    });
    assert.equal(ordRes.status, 201);
    const { order } = await ordRes.json();
    assert.equal(order.userId, stuReg.user.id);
    assert.equal(order.amount, 30000);

    // 5. Admin approves order -> Student account is IMMEDIATELY active without needing any code!
    const approveRes = await fetch(`${ctx.baseUrl}/api/admin/orders/${order.id}/approve`, {
      method: 'POST',
      headers: adminHeaders
    });
    assert.equal(approveRes.status, 200);

    // Check /api/auth/me shows active 2-month plan on student's account
    const me = await (
      await fetch(`${ctx.baseUrl}/api/auth/me`, {
        headers: { authorization: `Bearer ${stuToken}` }
      })
    ).json();
    assert.equal(me.ok, true);
    assert.equal(me.user.activeSubscriptions.length, 1);
    assert.equal(me.user.activeSubscriptions[0].planId, 'plan_30k');

    // Student opens full Extra deck online using their account authToken!
    const fullExtra = await fetch(`${ctx.baseUrl}/api/decks/${extraDeck.id}/full?token=${encodeURIComponent(stuToken)}`);
    assert.equal(fullExtra.status, 200);
    assert.ok((await fullExtra.text()).includes('CÂU 6 CHỈ MỞ KHI TÀI KHOẢN CÓ GÓI'));

    // Downloading .html file to computer is strictly disabled (even for paid accounts & admin)!
    const dlExtra = await fetch(`${ctx.baseUrl}/api/decks/${extraDeck.id}/download?token=${encodeURIComponent(stuToken)}`);
    assert.equal(dlExtra.status, 403);
    assert.equal(dlExtra.headers.get('content-disposition'), null);
    const dlAdmin = await fetch(`${ctx.baseUrl}/api/decks/${extraDeck.id}/download?token=${encodeURIComponent(admLogin.authToken)}`);
    assert.equal(dlAdmin.status, 403);

    // Server serves gzip-compressed, player-optimized HTML with ETag support for zero-lag deck opening
    const rawHttpGzipCheck = await fetch(`${ctx.baseUrl}/api/decks/${extraDeck.id}/full`, {
      headers: {
        authorization: `Bearer ${stuToken}`,
        'accept-encoding': 'gzip'
      }
    });
    assert.equal(rawHttpGzipCheck.status, 200);
    const etag = rawHttpGzipCheck.headers.get('etag');
    assert.ok(etag, 'Deck response must include ETag header for instant repeat opens');
    const optimizedBody = await rawHttpGzipCheck.text();
    assert.match(optimizedBody, /id="decuong-perf-boost"/, 'Served deck HTML must include player anti-lag boost');

    const notModifiedRes = await fetch(`${ctx.baseUrl}/api/decks/${extraDeck.id}/full`, {
      headers: {
        authorization: `Bearer ${stuToken}`,
        'if-none-match': etag
      }
    });
    assert.equal(notModifiedRes.status, 304, 'Repeat deck open with matching ETag must return 304 Not Modified');

    // Anonymous user cannot redeem activation codes without logging in first
    const anonActivate = await fetch(`${ctx.baseUrl}/api/subscriptions/activate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'LOP11-15K' })
    });
    assert.equal(anonActivate.status, 401, 'Activation endpoint must require a logged-in account');

    // Admin creates a single-use random code via API; non-admin cannot create codes
    const stuTryCreateCode = await fetch(`${ctx.baseUrl}/api/admin/subscriptions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${stuToken}` },
      body: JSON.stringify({ planId: 'plan_30k', grade: 'Lớp 11' })
    });
    assert.equal(stuTryCreateCode.status, 401);

    const admCodeRes = await fetch(`${ctx.baseUrl}/api/admin/subscriptions`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ planId: 'plan_15k', grade: 'Lớp 10', note: 'Test Khach' })
    });
    assert.equal(admCodeRes.status, 201);
    const { entry } = await admCodeRes.json();
    assert.match(entry.code, /^G15-[A-F0-9]{10}$/);
    assert.equal(entry.maxDevices, 1);

    // Non-admin cannot change another user's credentials (401)
    const stuTryEdit = await fetch(`${ctx.baseUrl}/api/admin/users/${stuReg.user.id}/credentials`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${stuToken}` },
      body: JSON.stringify({ username: 'hackedname', password: 'hackedpass' })
    });
    assert.equal(stuTryEdit.status, 401);

    // Admin updates student's username + password via API -> old fails, new succeeds
    const admEditRes = await fetch(`${ctx.baseUrl}/api/admin/users/${stuReg.user.id}/credentials`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ username: 'ngocanh_vip', password: 'newpass2027', displayName: 'Ngọc Ánh VIP' })
    });
    assert.equal(admEditRes.status, 200);
    const oldLoginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'ngocanh11', password: '123456' })
    });
    assert.equal(oldLoginRes.status, 401);
    const newLoginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'ngocanh_vip', password: 'newpass2027' })
    });
    assert.equal(newLoginRes.status, 200);
  } finally {
    await ctx.close();
  }
});
