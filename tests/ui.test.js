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

// Extended Pictographic regex catches emoji icons prohibited by UI/UX Pro Max
const EMOJI_RE = /\p{Extended_Pictographic}/u;

test('Storefront serves accessible UI/UX Pro Max markup, CSS tokens, JS bundle, and seeds Desktop decks', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'decuong-ui-data-'));
  const { server, store } = await createAppServer({ dataDir, publicDir: PUBLIC_DIR });
  await seedInitialDecksIfEmpty(store);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    const html = await res.text();

    // Landmarks & accessibility checks
    assert.match(html, /<a[^>]+href="#mainContent"/i, 'Must include keyboard skip-link');
    assert.match(html, /<header[\s>]/i);
    assert.match(html, /<main[^>]+id="mainContent"/i);
    assert.match(html, /<footer[\s>]/i);
    assert.match(html, /name="viewport"\s+content="width=device-width,\s*initial-scale=1\.0"/i);
    assert.equal(EMOJI_RE.test(html), false, 'index.html must use SVG icons, never emojis');

    // CSS & JS bundles load with 200 and zero emojis
    const cssRes = await fetch(`${baseUrl}/styles.css`);
    assert.equal(cssRes.status, 200);
    const cssText = await cssRes.text();
    assert.match(cssText, /--color-primary:/);
    assert.match(cssText, /prefers-reduced-motion/);

    const jsRes = await fetch(`${baseUrl}/app.js`);
    assert.equal(jsRes.status, 200);
    const jsText = await jsRes.text();
    assert.equal(EMOJI_RE.test(jsText), false, 'app.js must use SVG icons, never emojis');

    // Verify seeded Desktop decks
    const bootRes = await fetch(`${baseUrl}/api/bootstrap`);
    const boot = await bootRes.json();
    assert.ok(boot.decks.length >= 2, 'Should seed Tin Hoc 11 and Tieng Anh 11 from Desktop');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
