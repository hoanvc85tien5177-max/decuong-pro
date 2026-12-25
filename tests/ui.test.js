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
  const seededDash = await store.getAdminDashboard();
  assert.equal(seededDash.subscriptionCodes.length, 0, 'seedInitialDecksIfEmpty must never seed public activation codes');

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
    assert.match(html, /id="btnPlayerFullscreen"/, 'Must include zero-reload fullscreen toggle in player modal');
    assert.doesNotMatch(html, /id="btnPlayerDownload"|Tải file \.HTML về máy/i, 'Must remove HTML file download button from player modal');
    assert.doesNotMatch(html, /tải về học ngoại tuyến|tải file <code>\.html<\/code>/i, 'Must remove offline HTML download promises from storefront copy');
    assert.match(html, /id="btnDownloadQrImg"/, 'Must keep payment QR image download button in checkout modal');
    assert.match(html, /Làm thử miễn phí một số đề/, 'Trust badge must say Làm thử miễn phí một số đề');
    assert.doesNotMatch(html, /Làm thử miễn phí mọi đề/, 'Trust badge must not say Làm thử miễn phí mọi đề');
    assert.doesNotMatch(html, /LOP11-15K|FULL11-30K/, 'UI must never display hardcoded public promo codes');
    assert.match(html, /id="adminCreateCodeForm"/, 'Admin Studio must include form to generate private activation codes');
    assert.match(html, /id="admCodesList"/, 'Admin Studio must list and manage created activation codes');
    assert.match(html, /id="editUserModal"/, 'Admin Studio must include modal to edit user username/password');
    assert.match(html, /id="editUserForm"/, 'Admin Studio must include edit user credentials form');
    assert.match(html, /id="btnToggleAiTutor"/, 'Player modal must include button to open built-in Gemini tutor');
    assert.match(html, /id="aiTutorPanel"/, 'Player modal must include built-in Gemini tutor side drawer');
    assert.match(html, /id="aiChatForm"/, 'Gemini tutor drawer must include chat question form');
    assert.match(html, /id="setGeminiApiKey"/, 'Admin Studio settings must include GEMINI_API_KEY field');
    assert.match(html, /btn-pw-toggle/, 'Must include password visibility toggle buttons');
    assert.match(html, /rel="icon"/, 'Must include SVG brand favicon');
    assert.match(html, /darkMode\s*:\s*['"]class['"]/, 'Tailwind CDN must use darkMode: class so toggle updates all dark:* utilities');
    assert.match(html, /decuong_theme_v3/, 'Head script must restore saved dark theme synchronously before paint to prevent white flash');
    assert.match(html, /decuong_bg_v1/, 'Head script must restore saved background palette synchronously before paint');
    assert.match(html, /id="btnBgPaletteToggle"/, 'Header must include background color switcher next to day/night toggle');
    assert.match(html, /id="bgPalettePopover"/, 'Header must include background color palette popover');
    assert.match(html, /data-bg-choice="warm"/, 'Background switcher must include Warm Paper palette');
    assert.match(html, /data-bg-choice="sage"/, 'Background switcher must include Soft Sage palette');
    assert.match(html, /data-bg-choice="ocean"/, 'Background switcher must include Cool Ocean/Midnight palette');
    assert.match(html, /id="bgPatternLayer"/, 'Page must include permanent decorative background pattern layer');
    assert.doesNotMatch(html, /data-pattern-choice|decuong_pattern_v1|Hoa văn nền khi mở web/, 'Pattern switcher controls must be removed');
    assert.doesNotMatch(html, /text-indigo-|text-sky-/, 'index.html must not use leftover indigo/sky Tailwind text utilities');
    assert.doesNotMatch(html, /style="background:\s*var\(--grad-(harmonious|indigo)\)/, 'index.html must use semantic brand-mark/avatar-mono/toast-surface classes instead of inline gradient styles');
    assert.match(html, /15\.000đ/);
    assert.match(html, /30\.000đ/);
    assert.match(html, /2\s*tháng/i);
    assert.match(html, /không\s+bán\s+riêng\s+lẻ|không\s+mua\s+riêng\s+lẻ/i);
    assert.equal(EMOJI_RE.test(html), false, 'index.html must contain zero emojis');

    const cssText = await (await fetch(`${baseUrl}/styles.css`)).text();
    assert.match(cssText, /--grad-harmonious:/);
    assert.match(cssText, /--bg-canvas:\s*#FAFAFA/i, 'Porcelain white light canvas must be #FAFAFA');
    assert.match(cssText, /--bg-canvas:\s*#0F1216/i, 'Linear dark slate canvas must be #0F1216');
    assert.match(cssText, /#223854/i, 'Denim Blue #223854 must be defined');
    assert.match(cssText, /#9AA3B0/i, 'Slate Gray #9AA3B0 must be defined');
    assert.doesNotMatch(cssText, /#B45309|#F59E0B|#D97706|#FBBF24/i, 'Old Warm Amber tokens must be completely replaced');
    assert.doesNotMatch(html, /text-amber-|border-amber-|bg-amber-|#F59E0B/i, 'index.html must not contain leftover amber colors');
    assert.match(cssText, /\.brand-mark\b/, 'Must define .brand-mark semantic surface');
    assert.match(cssText, /\.avatar-mono\b/, 'Must define .avatar-mono semantic surface');
    assert.match(cssText, /\.toast-surface\b/, 'Must define .toast-surface semantic surface');
    assert.doesNotMatch(cssText, /--color-indigo:\s*#4F46E5/i, 'Old indigo primary token must be removed');
    assert.doesNotMatch(cssText, /\.doc-card::before/, 'Thick colored top bar on deck cards must be removed');
    assert.match(cssText, /color-scheme:\s*dark/, 'Dark mode must set color-scheme: dark for native controls and scrollbars');
    assert.match(cssText, /html\[data-bg="warm"\]/, 'CSS must style warm background palette');
    assert.match(cssText, /html\[data-bg="sage"\]/, 'CSS must style sage background palette');
    assert.match(cssText, /html\[data-bg="ocean"\]/, 'CSS must style ocean background palette');
    assert.match(cssText, /html\.dark\[data-bg="ocean"\]/, 'CSS must pair background palettes cleanly with dark mode');
    assert.match(cssText, /\.bg-pattern-layer\b/, 'CSS must style .bg-pattern-layer overlay');
    assert.doesNotMatch(cssText, /@keyframes\s+bgPatternFade|\.bg-pattern-btn/, 'Pattern fade animation and toggle button styles must be removed');
    assert.match(cssText, /\.seg-indicator\b/, 'CSS must define smooth sliding .seg-indicator pill');
    assert.match(cssText, /@keyframes\s+deckCardEnter/, 'CSS must define smooth deck card filter entrance animation');
    assert.match(cssText, /\.site-header\b/, 'Header must use CSS variable surface instead of hardcoded bg-white');
    assert.match(cssText, /\.site-footer\b/, 'Footer must use CSS variable surface instead of hardcoded bg-white');
    assert.match(cssText, /\.player-toolbar\b/, 'Player toolbar must use CSS variable surface');
    assert.match(cssText, /prefers-reduced-motion/);
    assert.doesNotMatch(cssText, /background-attachment:\s*fixed/i, 'Must avoid background-attachment: fixed to prevent scroll/modal repaint lag');
    assert.equal(EMOJI_RE.test(cssText), false, 'styles.css must contain zero emojis');

    const jsText = await (await fetch(`${baseUrl}/app.js`)).text();
    assert.equal(EMOJI_RE.test(jsText), false, 'app.js must contain zero emojis');
    assert.doesNotMatch(jsText, /text-indigo-|text-sky-|hover:bg-indigo-/, 'app.js must not use leftover indigo/sky Tailwind utilities');
    assert.doesNotMatch(jsText, /text-amber-|hover:bg-amber-/i, 'app.js must not contain leftover amber utility classes');
    assert.match(jsText, /\/api\/auth\/login/);
    assert.match(jsText, /\/api\/auth\/register/);
    assert.match(jsText, /\/api\/admin\/users\//);
    assert.match(jsText, /\/api\/ai\/explain/, 'app.js must call /api/ai/explain for built-in Gemini tutor');
    assert.match(jsText, /decuong_bg_v1/, 'app.js must persist selected background palette');
    assert.doesNotMatch(jsText, /decuong_pattern_v1|applyBgPattern|bg-pattern-btn/, 'app.js must not include pattern switcher logic');
    assert.match(jsText, /syncSlidingIndicator/, 'app.js must smoothly move sliding pill indicator across filter buttons');
    assert.match(jsText, /subjectsKey/, 'app.js must preserve subject chip DOM nodes for silky CSS transitions');
    assert.match(jsText, /DECUONG_PLAYER_READY/, 'app.js must listen for instant player DOM-ready handshake');
    assert.doesNotMatch(jsText, /\/download\?token=|Tải \.HTML|btnPlayerDownload/, 'app.js must have zero HTML file download links or buttons');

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
