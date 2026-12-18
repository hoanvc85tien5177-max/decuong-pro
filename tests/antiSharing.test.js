import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../src/server.js';

const QUIZ_HTML = `<!DOCTYPE html><html lang="vi"><head><title>Đề Tin 11</title></head><body>
<script>const data = {"mcq_lessons":[{"id":"b1","title":"B1","questions":[{"id":"1","label":"1","text":"Q1","options":{"A":"1","B":"2"},"key":"A","explain":"E"},{"id":"2","label":"2","text":"Q2","options":{"A":"1","B":"2"},"key":"A","explain":"E"}]}],"tf_questions":[],"essay_questions":[]};</script>
</body></html>`;

async function startTestServer() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-sec-data-'));
  const publicDir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-sec-pub-'));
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

test('auto-locks student account when shared with a 3rd device (exceeding maxDevicesPerAccount=2) and invalidates existing tokens', async () => {
  const ctx = await startTestServer();
  try {
    // Admin logs in and uploads a deck + grants 30k plan to a student
    const adm = await (
      await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-device-id': 'adm-dev-1' },
        body: JSON.stringify({ username: 'admin', password: 'admin2027' })
      })
    ).json();
    const adminHeaders = { 'content-type': 'application/json', authorization: `Bearer ${adm.authToken}` };

    const deck = (
      await (
        await fetch(`${ctx.baseUrl}/api/admin/decks`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ filename: 'tin11.html', htmlContent: QUIZ_HTML, grade: 'Lớp 11', category: 'class' })
        })
      ).json()
    ).deck;

    // Student registers on Device 1 (Laptop)
    const reg = await (
      await fetch(`${ctx.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-device-id': 'dev-laptop-01',
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0'
        },
        body: JSON.stringify({ username: 'student_share', password: '123456', displayName: 'Học Sinh Chia Sẻ', defaultGrade: 'Lớp 11' })
      })
    ).json();
    assert.equal(reg.ok, true);

    await fetch(`${ctx.baseUrl}/api/admin/users/${reg.user.id}/grant`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ planId: 'plan_30k', grade: 'Lớp 11' })
    });

    // Device 1 accesses deck -> 200 OK
    const d1Access = await fetch(`${ctx.baseUrl}/api/decks/${deck.id}/full?token=${encodeURIComponent(reg.authToken)}&did=dev-laptop-01`);
    assert.equal(d1Access.status, 200);

    // Device 2 (Student's own Phone) logs in later -> allowed (2/2 devices)
    const loginD2 = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-device-id': 'dev-iphone-02',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile Safari'
      },
      body: JSON.stringify({ username: 'student_share', password: '123456' })
    });
    assert.equal(loginD2.status, 200);

    // Friend on Device 3 tries to log in with shared credentials -> AUTO-LOCKED (423 / 403)!
    const loginD3 = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-device-id': 'dev-friend-android-03',
        'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile'
      },
      body: JSON.stringify({ username: 'student_share', password: '123456' })
    });
    assert.equal(loginD3.status, 403);
    const d3Body = await loginD3.json();
    assert.equal(d3Body.locked, true);
    assert.match(d3Body.error, /khóa/i);

    // Original Device 1's token is NOW IMMEDIATELY BLOCKED too!
    const d1AfterLock = await fetch(`${ctx.baseUrl}/api/decks/${deck.id}/full?token=${encodeURIComponent(reg.authToken)}&did=dev-laptop-01`);
    assert.equal(d1AfterLock.status, 403);

    // Admin unlocks account & resets devices -> Student can log in cleanly again
    const unlockRes = await fetch(`${ctx.baseUrl}/api/admin/users/${reg.user.id}/unlock`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ resetDevices: true })
    });
    assert.equal(unlockRes.status, 200);

    const loginAfterUnlock = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-device-id': 'dev-laptop-01' },
      body: JSON.stringify({ username: 'student_share', password: '123456' })
    });
    assert.equal(loginAfterUnlock.status, 200);
  } finally {
    await ctx.close();
  }
});

test('auto-locks account when 2 different devices actively study/heartbeat at the exact same time, and Admin scan detects violations', async () => {
  const ctx = await startTestServer();
  try {
    // Admin logs in from 4 different devices -> Admin must NEVER be locked!
    let admToken = '';
    for (let i = 1; i <= 4; i++) {
      const r = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-device-id': `admin-dev-${i}` },
        body: JSON.stringify({ username: 'admin', password: 'admin2027' })
      });
      assert.equal(r.status, 200, 'Admin account must never be auto-locked by device limit');
      admToken = (await r.json()).authToken;
    }
    const adminHeaders = { 'content-type': 'application/json', authorization: `Bearer ${admToken}` };

    // Student registers & gets plan
    const stu1 = await (
      await fetch(`${ctx.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-device-id': 'sim-dev-A', 'user-agent': 'Windows Chrome' },
        body: JSON.stringify({ username: 'concurrent_user', password: '123456', displayName: 'Concurrent' })
      })
    ).json();

    await fetch(`${ctx.baseUrl}/api/admin/users/${stu1.user.id}/grant`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ planId: 'plan_15k', grade: 'Lớp 11' })
    });

    const stu2 = await (
      await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-device-id': 'sim-dev-B', 'user-agent': 'Mac Safari' },
        body: JSON.stringify({ username: 'concurrent_user', password: '123456' })
      })
    ).json();
    assert.equal(stu2.ok, true);

    // Device A sends active study heartbeat
    const hbA = await fetch(`${ctx.baseUrl}/api/auth/heartbeat`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${stu1.authToken}`,
        'x-device-id': 'sim-dev-A',
        'user-agent': 'Windows Chrome'
      },
      body: JSON.stringify({ activity: 'studying' })
    });
    assert.equal(hbA.status, 200);

    // Seconds later, Device B ALSO sends active study heartbeat while Device A is actively studying -> AUTO-LOCK!
    const hbB = await fetch(`${ctx.baseUrl}/api/auth/heartbeat`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${stu2.authToken}`,
        'x-device-id': 'sim-dev-B',
        'user-agent': 'Mac Safari'
      },
      body: JSON.stringify({ activity: 'studying' })
    });
    assert.equal(hbB.status, 403);
    const hbBJson = await hbB.json();
    assert.equal(hbBJson.locked, true);

    // Admin runs full Security Scan endpoint -> returns scan summary & locked accounts report
    const scanRes = await fetch(`${ctx.baseUrl}/api/admin/security/scan`, {
      method: 'POST',
      headers: adminHeaders
    });
    assert.equal(scanRes.status, 200);
    const scanBody = await scanRes.json();
    assert.equal(scanBody.ok, true);
    assert.ok(scanBody.report.totalLocked >= 1);
    assert.ok(Array.isArray(scanBody.report.securityLogs));
  } finally {
    await ctx.close();
  }
});
