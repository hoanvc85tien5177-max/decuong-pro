import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAppServer } from '../src/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

test('POST /api/ai/explain returns 503 with setup instructions when GEMINI_API_KEY is not configured', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-ai-nokey-'));
  const { server } = await createAppServer({ dataDir, publicDir: PUBLIC_DIR });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const res = await fetch(`${baseUrl}/api/ai/explain`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        question: 'Giải thích câu 1 giúp mình',
        deckTitle: 'Tin Học 11 HK1',
        subject: 'Tin học',
        grade: 'Lớp 11'
      })
    });
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.configured, false);
    assert.match(body.error, /GEMINI_API_KEY/);

    const boot = await (await fetch(`${baseUrl}/api/bootstrap`)).json();
    assert.equal(boot.settings.geminiEnabled, false);
    assert.equal('geminiApiKey' in boot.settings, false, 'Public settings must never expose geminiApiKey');
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('POST /api/ai/explain works WITHOUT student login via Gemini Interactions API and never leaks key', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const capturedRequests = [];
  const mockFetch = async (url, init = {}) => {
    capturedRequests.push({
      url: String(url),
      method: init.method,
      headers: init.headers,
      body: JSON.parse(String(init.body || '{}'))
    });
    return new Response(
      JSON.stringify({
        id: 'int_mock_1',
        steps: [
          { type: 'thought', signature: 'sig_1', summary: 'Analyzing' },
          {
            type: 'model_output',
            content: [
              { type: 'text', text: 'Đáp án đúng là B. ' },
              { type: 'text', text: 'Vì thuật toán tìm kiếm nhị phân yêu cầu dãy đã sắp xếp.' }
            ]
          }
        ]
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-ai-ok-'));
  const { server, store } = await createAppServer({ dataDir, publicDir: PUBLIC_DIR, fetchImpl: mockFetch });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // Save key in Admin settings (persistent in DB / Neon)
    const fakeKey = 'AIzaSyTEST_SECRET_KEY_123456';
    const updated = await store.updateSettings({ geminiApiKey: fakeKey });
    assert.equal('geminiApiKey' in updated, false, 'updateSettings must never return raw geminiApiKey');
    assert.equal(updated.geminiConfigured, true);
    assert.equal(updated.geminiKeySource, 'settings');

    // Public bootstrap exposes only boolean flag, never the key
    const boot = await (await fetch(`${baseUrl}/api/bootstrap`)).json();
    assert.equal(boot.settings.geminiEnabled, true);
    assert.equal('geminiApiKey' in boot.settings, false);
    assert.doesNotMatch(JSON.stringify(boot), new RegExp(fakeKey));

    // Admin dashboard exposes only metadata flags, never the raw key
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'PThanhT', password: process.env.ADMIN_PASSWORD || '1605' })
    });
    const { authToken } = await loginRes.json();
    const dash = await (
      await fetch(`${baseUrl}/api/admin/dashboard`, {
        headers: { authorization: `Bearer ${authToken}` }
      })
    ).json();
    assert.equal(dash.settings.geminiConfigured, true);
    assert.equal(dash.settings.geminiKeySource, 'settings');
    assert.equal('geminiApiKey' in dash.settings, false);
    assert.doesNotMatch(JSON.stringify(dash), new RegExp(fakeKey));

    // Anonymous student calls /api/ai/explain with NO Authorization header
    const aiRes = await fetch(`${baseUrl}/api/ai/explain`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        question: 'Tại sao câu 3 chọn B mà không chọn A?',
        deckTitle: 'Đề Cương Ôn Tập HK1 – Tin Học 11',
        subject: 'Tin học',
        grade: 'Lớp 11',
        history: [
          { role: 'user', text: 'Câu 3 nói về tìm kiếm gì?' },
          { role: 'model', text: 'Tìm kiếm nhị phân.' }
        ]
      })
    });
    assert.equal(aiRes.status, 200);
    const aiBody = await aiRes.json();
    assert.equal(aiBody.ok, true);
    assert.equal(aiBody.model, 'gemini-3.5-flash-lite');
    assert.equal(
      aiBody.answer,
      'Đáp án đúng là B. Vì thuật toán tìm kiếm nhị phân yêu cầu dãy đã sắp xếp.'
    );

    assert.equal(capturedRequests.length, 1);
    const reqSent = capturedRequests[0];
    assert.equal(reqSent.url, 'https://generativelanguage.googleapis.com/v1/interactions');
    assert.equal(reqSent.method, 'POST');
    assert.equal(reqSent.headers['x-goog-api-key'], fakeKey);
    assert.equal(reqSent.body.model, 'gemini-3.5-flash-lite');
    assert.equal(reqSent.body.store, false);
    assert.ok(reqSent.body.system_instruction.includes('giải thích'));
    assert.ok(reqSent.body.input.includes('Đề Cương Ôn Tập HK1 – Tin Học 11'));
    assert.ok(reqSent.body.input.includes('Tại sao câu 3 chọn B'));
    assert.ok(reqSent.body.input.includes('Tìm kiếm nhị phân.'));
    assert.equal(reqSent.body.generation_config?.thinking_level, 'low');
    assert.equal(typeof reqSent.body.generation_config?.max_output_tokens, 'number');

    // Validation check: empty or 1-char question rejected with 400
    const badRes = await fetch(`${baseUrl}/api/ai/explain`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'a' })
    });
    assert.equal(badRes.status, 400);

    // Rate limit check: 20 requests/min/IP allowed, 21st returns 429
    let got429 = false;
    for (let i = 0; i < 21; i++) {
      const rlRes = await fetch(`${baseUrl}/api/ai/explain`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: `Hỏi nhanh lần ${i}` })
      });
      if (rlRes.status === 429) {
        got429 = true;
        break;
      }
    }
    assert.equal(got429, true, 'Must rate-limit excessive anonymous AI calls with 429');
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('POST /api/ai/explain falls back to gemini-4-hydrogen when primary model fails with 503', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const modelsTried = [];
  const fallbackFetch = async (_url, init = {}) => {
    const parsed = JSON.parse(String(init.body || '{}'));
    modelsTried.push(parsed.model);
    if (parsed.model === 'gemini-3.5-flash-lite') {
      return new Response(JSON.stringify({ error: { message: 'Model overloaded' } }), {
        status: 503,
        headers: { 'content-type': 'application/json' }
      });
    }
    return new Response(
      JSON.stringify({
        steps: [
          {
            type: 'model_output',
            content: [{ type: 'text', text: 'Chọn **B. HAVING** vì lọc sau GROUP BY.' }]
          }
        ]
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-ai-fb-'));
  const { server, store } = await createAppServer({ dataDir, publicDir: PUBLIC_DIR, fetchImpl: fallbackFetch });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    await store.updateSettings({ geminiApiKey: 'AIzaSyFALLBACK_TEST_KEY' });
    const res = await fetch(`${baseUrl}/api/ai/explain`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'Mệnh đề lọc sau GROUP BY là gì?' })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.model, 'gemini-4-hydrogen');
    assert.match(body.answer, /HAVING/);
    assert.deepEqual(modelsTried, ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']);
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('POST /api/ai/explain handles upstream Gemini errors gracefully and supports clearing saved key', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const failingFetch = async () =>
    new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), {
      status: 401,
      headers: { 'content-type': 'application/json' }
    });

  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-ai-err-'));
  const { server, store } = await createAppServer({ dataDir, publicDir: PUBLIC_DIR, fetchImpl: failingFetch });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    await store.updateSettings({ geminiApiKey: 'BAD_KEY_123456' });
    const res = await fetch(`${baseUrl}/api/ai/explain`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'Giải thích giúp mình' })
    });
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.doesNotMatch(body.error, /BAD_KEY_123456/);

    const cleared = await store.updateSettings({ geminiApiKey: '__CLEAR__' });
    assert.equal(cleared.geminiConfigured, false);
    assert.equal(cleared.geminiKeySource, 'none');
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
