import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAppServer } from '../src/server.js';
import { seedInitialDecksIfEmpty } from '../src/seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');
const EMOJI_RE = /\p{Extended_Pictographic}/u;

test('Harmonious storefront renders User/Admin account auth modal, 15k & 30k 2-month plans, and zero emojis', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-acc-ui-'));
  const { server, store } = await createAppServer({ dataDir, publicDir: PUBLIC_DIR });
  await seedInitialDecksIfEmpty(store);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    const html = await res.text();

    assert.match(html, /<a[^>]+href="#mainContent"/i);
    assert.match(html, /id="authModal"/);
    assert.match(html, /id="accountModal"/);
    assert.match(html, /id="confirmModal"/, 'Must include custom accessible confirmation dialog');
    assert.match(html, /id="lockedAlertModal"/, 'Must include locked account alert modal');
    assert.match(html, /id="btnRunSecurityScan"/, 'Must include Admin anti-sharing scanner button');
    assert.match(html, /btn-pw-toggle/, 'Must include password visibility toggle buttons');
    assert.match(html, /rel="icon"/, 'Must include SVG brand favicon');
    assert.match(html, /15\.000đ/);
    assert.match(html, /30\.000đ/);
    assert.match(html, /2\s*tháng/i);
    assert.match(html, /không\s+bán\s+riêng\s+lẻ|không\s+mua\s+riêng\s+lẻ/i);
    assert.equal(EMOJI_RE.test(html), false, 'index.html must contain zero emojis');

    const cssText = await (await fetch(`${baseUrl}/styles.css`)).text();
    assert.match(cssText, /--grad-harmonious:/);
    assert.match(cssText, /prefers-reduced-motion/);

    const jsText = await (await fetch(`${baseUrl}/app.js`)).text();
    assert.equal(EMOJI_RE.test(jsText), false, 'app.js must contain zero emojis');
    assert.match(jsText, /\/api\/auth\/login/);
    assert.match(jsText, /\/api\/auth\/register/);
    assert.match(jsText, /\/api\/admin\/users\//);

    // Verify real QR image asset & PHAN THANH TUAN + Zalo 0383034255 settings
    const qrRes = await fetch(`${baseUrl}/payment-qr.jpg`);
    assert.equal(qrRes.status, 200);
    assert.match(qrRes.headers.get('content-type') || '', /image\/jpeg/);

    const boot = await (await fetch(`${baseUrl}/api/bootstrap`)).json();
    assert.equal(boot.settings.accountName, 'PHAN THANH TUAN');
    assert.equal(boot.settings.zaloPhone, '0383034255');
    assert.equal(boot.settings.zaloUrl, 'https://zalo.me/0383034255');
    assert.equal(boot.settings.qrImageUrl, '/payment-qr.jpg');
    assert.notEqual(boot.settings.accountNo, '0999888777');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
