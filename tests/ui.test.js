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
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
