// ĐềCươngPro Frontend Application (UI/UX Pro Max Compliant — Zero Emojis, Full Keyboard & Screen Reader Support)

const STORAGE_KEYS = {
  THEME: 'decuong_theme',
  PASS_TOKENS: 'decuong_pass_tokens_v1',
  VIP_TOKEN: 'decuong_vip_token_v1',
  ADMIN_KEY: 'decuong_admin_key_v1'
};

const state = {
  decks: [],
  settings: {},
  activeSubject: 'all',
  activePrice: 'all',
  searchQuery: '',
  passTokens: loadJson(STORAGE_KEYS.PASS_TOKENS, {}),
  vipToken: localStorage.getItem(STORAGE_KEYS.VIP_TOKEN) || '',
  adminKey: sessionStorage.getItem(STORAGE_KEYS.ADMIN_KEY) || '',
  checkoutTarget: null, // { type: 'deck', deck } | { type: 'vip' }
  activePlayerDeck: null,
  stagedFiles: [], // [{ filename, htmlContent }]
  adminDashboard: null
};

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function savePassToken(deckId, token) {
  if (deckId === '*') {
    state.vipToken = token;
    localStorage.setItem(STORAGE_KEYS.VIP_TOKEN, token);
  } else {
    state.passTokens[deckId] = token;
    localStorage.setItem(STORAGE_KEYS.PASS_TOKENS, JSON.stringify(state.passTokens));
  }
}

function getEffectiveToken(deck) {
  if (state.vipToken) return state.vipToken;
  return state.passTokens[deck.id] || '';
}

function isDeckUnlocked(deck) {
  return deck.price === 0 || Boolean(state.vipToken) || Boolean(state.passTokens[deck.id]);
}

function formatVnd(amount) {
  const n = Number(amount || 0);
  return n === 0 ? 'Miễn phí 0đ' : `${n.toLocaleString('vi-VN')}đ`;
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

let toastTimer = null;
function showToast(message) {
  const el = document.getElementById('toastRegion');
  el.textContent = message;
  el.classList.remove('opacity-0');
  el.classList.add('opacity-100');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('opacity-100');
    el.classList.add('opacity-0');
  }, 3400);
}

async function copyText(text, label = 'Đã sao chép') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`${label}: ${text}`);
  } catch {
    showToast(label);
  }
}

// --- THEME ---
function initTheme() {
  const saved = localStorage.getItem(STORAGE_KEYS.THEME);
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = saved ? saved === 'dark' : false && prefersDark;
  applyTheme(isDark);

  document.getElementById('btnThemeToggle').addEventListener('click', () => {
    const nextDark = !document.documentElement.classList.contains('dark');
    localStorage.setItem(STORAGE_KEYS.THEME, nextDark ? 'dark' : 'light');
    applyTheme(nextDark);
  });
}

function applyTheme(isDark) {
  document.documentElement.classList.toggle('dark', isDark);
  document.getElementById('iconSun').classList.toggle('hidden', !isDark);
  document.getElementById('iconMoon').classList.toggle('hidden', isDark);
}

// --- BOOTSTRAP & STOREFRONT RENDER ---
async function loadBootstrap() {
  const res = await fetch('/api/bootstrap');
  const data = await res.json();
  if (!data.ok) return;
  state.decks = data.decks || [];
  state.settings = data.settings || {};
  renderHeaderAndHero();
  renderSubjectChips();
  renderDecksGrid();
}

function renderHeaderAndHero() {
  const s = state.settings;
  if (s.shopName) {
    document.getElementById('brandTitle').textContent = s.shopName;
    document.getElementById('footerShopName').textContent = s.shopName;
  }
  if (s.shopTagline) document.getElementById('brandTagline').textContent = s.shopTagline;
  if (s.campaignBanner) document.getElementById('campaignBannerText').textContent = s.campaignBanner;
  if (s.vipComboTitle) document.getElementById('comboCardTitle').textContent = s.vipComboTitle;
  if (s.vipComboPrice !== undefined) document.getElementById('comboPrice').textContent = formatVnd(s.vipComboPrice);
  if (s.vipComboOriginalPrice !== undefined) document.getElementById('comboOldPrice').textContent = formatVnd(s.vipComboOriginalPrice);

  if (s.zaloUrl) document.getElementById('footerZaloLink').href = s.zaloUrl;
  if (s.messengerUrl) document.getElementById('footerMessengerLink').href = s.messengerUrl;

  const vipBadge = document.getElementById('vipActiveBadge');
  vipBadge.classList.toggle('hidden', !state.vipToken);
  vipBadge.classList.toggle('inline-flex', Boolean(state.vipToken));

  const totalQuestions = state.decks.reduce((sum, d) => sum + (d.totalQuestions || 0), 0);
  const totalUnlocks = state.decks.reduce((sum, d) => sum + (d.unlocks || 0), 0);
  document.getElementById('statDeckCount').textContent = state.decks.length;
  document.getElementById('statQuestionCount').textContent = totalQuestions;
  document.getElementById('statUnlockCount').textContent = totalUnlocks;
}

function renderSubjectChips() {
  const subjects = ['all', ...new Set(state.decks.map((d) => d.subject).filter(Boolean))];
  const wrap = document.getElementById('subjectFilterGroup');
  wrap.innerHTML = subjects
    .map((subj) => {
      const label = subj === 'all' ? 'Tất cả môn' : subj;
      const pressed = state.activeSubject === subj ? 'true' : 'false';
      return `<button type="button" class="filter-chip subj-chip" data-subj="${escapeHtml(subj)}" aria-pressed="${pressed}">${escapeHtml(label)}</button>`;
    })
    .join('');

  wrap.querySelectorAll('.subj-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeSubject = btn.getAttribute('data-subj');
      renderSubjectChips();
      renderDecksGrid();
    });
  });
}

function getFilteredDecks() {
  const q = state.searchQuery.trim().toLowerCase();
  return state.decks.filter((d) => {
    if (state.activeSubject !== 'all' && d.subject !== state.activeSubject) return false;
    if (state.activePrice === 'free' && d.price > 0) return false;
    if (state.activePrice === 'paid' && d.price === 0) return false;
    if (q) {
      const hay = `${d.title} ${d.subtitle} ${d.subject} ${d.grade} ${d.badge}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderDecksGrid() {
  const grid = document.getElementById('decksGrid');
  const list = getFilteredDecks();
  document.getElementById('catalogLiveStatus').textContent = `Đang hiển thị ${list.length} bộ đề`;

  if (list.length === 0) {
    grid.innerHTML = `
      <div class="col-span-full surface-card p-10 text-center space-y-3">
        <div class="font-extrabold text-lg">Không tìm thấy bộ đề phù hợp với bộ lọc hiện tại</div>
        <p class="text-sm text-muted">Hãy thử xóa từ khóa tìm kiếm hoặc chuyển sang Tất cả môn.</p>
        <button type="button" id="btnResetFilters" class="btn-base btn-outline">Xem toàn bộ kho đề</button>
      </div>`;
    document.getElementById('btnResetFilters')?.addEventListener('click', () => {
      state.activeSubject = 'all';
      state.activePrice = 'all';
      state.searchQuery = '';
      document.getElementById('searchInput').value = '';
      document.querySelectorAll('.price-chip').forEach((c) => c.setAttribute('aria-pressed', c.dataset.price === 'all' ? 'true' : 'false'));
      renderSubjectChips();
      renderDecksGrid();
    });
    return;
  }

  grid.innerHTML = list
    .map((deck) => {
      const unlocked = isDeckUnlocked(deck);
      const structPills = [];
      if (deck.mcqCount > 0) structPills.push(`${deck.mcqCount} Trắc nghiệm`);
      if (deck.tfCount > 0) structPills.push(`${deck.tfCount} Đúng/Sai (${deck.tfItemCount || deck.tfCount * 4} ý)`);
      if (deck.essayCount > 0) structPills.push(`${deck.essayCount} Tự luận`);

      const statusBadge = unlocked
        ? `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">${deck.price === 0 ? 'Miễn phí 0đ' : 'Đã mở khóa'}</span>`
        : `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">${escapeHtml(deck.badge || 'Đề VIP')}</span>`;

      const priceBlock =
        deck.price === 0
          ? `<div class="text-lg font-black text-emerald-600 dark:text-emerald-400 font-mono-num">Miễn phí 0đ</div>`
          : `<div class="flex items-baseline gap-2">
               <span class="text-xl font-black text-indigo-600 dark:text-indigo-400 font-mono-num">${formatVnd(deck.price)}</span>
               ${deck.originalPrice > deck.price ? `<span class="text-xs line-through text-muted font-mono-num">${formatVnd(deck.originalPrice)}</span>` : ''}
             </div>`;

      const actionsHtml = unlocked
        ? `<div class="grid grid-cols-2 gap-2.5 pt-3">
             <button type="button" class="btn-play-deck btn-base btn-primary !px-3 text-xs" data-id="${deck.id}">
               <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"/></svg>
               <span>Làm Full Đề</span>
             </button>
             <a href="${getDownloadUrl(deck)}" class="btn-base btn-accent !px-3 text-xs">
               <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
               <span>Tải .HTML</span>
             </a>
           </div>`
        : `<div class="grid grid-cols-2 gap-2.5 pt-3">
             <button type="button" class="btn-play-deck btn-base btn-outline !px-3 text-xs" data-id="${deck.id}">
               <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"/></svg>
               <span>Làm thử ${deck.previewLimit || 5} câu</span>
             </button>
             <button type="button" class="btn-unlock-deck btn-base btn-accent !px-3 text-xs" data-id="${deck.id}">
               <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>
               <span>Mở khóa ngay</span>
             </button>
           </div>`;

      return `
        <article class="deck-card p-5 sm:p-6 flex flex-col justify-between">
          <div class="space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-1.5">
                <span class="px-2.5 py-0.5 rounded-lg text-xs font-bold bg-indigo-500/10 text-indigo-700 dark:text-indigo-300">${escapeHtml(deck.subject)}</span>
                <span class="px-2.5 py-0.5 rounded-lg text-xs font-semibold surface-muted">${escapeHtml(deck.grade)}</span>
              </div>
              ${statusBadge}
            </div>

            <h3 class="font-extrabold text-base sm:text-lg leading-snug">${escapeHtml(deck.title)}</h3>
            <p class="text-xs text-muted">${escapeHtml(deck.subtitle)}</p>

            <div class="flex flex-wrap gap-1.5 pt-1">
              ${structPills
                .map(
                  (p) => `<span class="px-2.5 py-1 rounded-lg text-[11px] font-bold surface-muted border border-token font-mono-num">${escapeHtml(p)}</span>`
                )
                .join('')}
            </div>
          </div>

          <div class="pt-4 mt-4 border-t border-token">
            <div class="flex items-center justify-between gap-2">
              ${priceBlock}
              <span class="text-[11px] text-muted font-mono-num">${deck.views || 0} lượt luyện</span>
            </div>
            ${actionsHtml}
          </div>
        </article>`;
    })
    .join('');

  grid.querySelectorAll('.btn-play-deck').forEach((btn) => {
    btn.addEventListener('click', () => {
      const deck = state.decks.find((d) => d.id === btn.dataset.id);
      if (deck) openPlayerModal(deck);
    });
  });

  grid.querySelectorAll('.btn-unlock-deck').forEach((btn) => {
    btn.addEventListener('click', () => {
      const deck = state.decks.find((d) => d.id === btn.dataset.id);
      if (deck) openCheckoutModal({ type: 'deck', deck });
    });
  });
}

function getFullUrl(deck) {
  const token = getEffectiveToken(deck);
  return token ? `/api/decks/${deck.id}/full?token=${encodeURIComponent(token)}` : `/api/decks/${deck.id}/preview`;
}

function getDownloadUrl(deck) {
  const token = getEffectiveToken(deck);
  return token ? `/api/decks/${deck.id}/download?token=${encodeURIComponent(token)}` : `/api/decks/${deck.id}/download`;
}

// --- PLAYER MODAL ---
function openPlayerModal(deck) {
  state.activePlayerDeck = deck;
  const unlocked = isDeckUnlocked(deck);
  const modal = document.getElementById('playerModal');
  const badge = document.getElementById('playerModeBadge');
  const title = document.getElementById('playerModalTitle');
  const btnUnlock = document.getElementById('btnPlayerUnlock');
  const btnUnlockText = document.getElementById('btnPlayerUnlockText');
  const btnDownload = document.getElementById('btnPlayerDownload');
  const btnNewTab = document.getElementById('btnPlayerNewTab');
  const iframe = document.getElementById('quizIframe');

  title.textContent = deck.title;
  const targetUrl = unlocked ? getFullUrl(deck) : `/api/decks/${deck.id}/preview`;

  if (unlocked) {
    badge.textContent = 'Bản Đầy Đủ Đã Mở Khóa';
    badge.className = 'px-2.5 py-1 rounded-full text-xs font-extrabold shrink-0 bg-emerald-600 text-white';
    btnUnlock.classList.add('hidden');
    btnDownload.classList.remove('hidden');
    btnDownload.href = getDownloadUrl(deck);
  } else {
    badge.textContent = `Làm Thử ${deck.previewLimit || 5} Câu Đầu`;
    badge.className = 'px-2.5 py-1 rounded-full text-xs font-extrabold shrink-0 bg-amber-500 text-slate-950';
    btnUnlock.classList.remove('hidden');
    btnUnlockText.textContent = `Mở Khóa Full ${deck.totalQuestions} Câu (${formatVnd(deck.price)})`;
    btnDownload.classList.add('hidden');
  }

  btnNewTab.href = targetUrl;
  iframe.src = targetUrl;
  modal.classList.remove('hidden');
}

function closePlayerModal() {
  document.getElementById('playerModal').classList.add('hidden');
  document.getElementById('quizIframe').src = 'about:blank';
}

// --- VIETQR & UNLOCK CHECKOUT MODAL ---
function openCheckoutModal(target) {
  state.checkoutTarget = target;
  const s = state.settings;
  const isVip = target.type === 'vip';
  const amount = isVip ? Number(s.vipComboPrice || 49000) : Number(target.deck.price || 19000);
  const shortTag = isVip ? 'VIPTET' : target.deck.id.slice(-5).toUpperCase();
  const memo = `DC ${shortTag}`;

  document.getElementById('checkoutModalTitle').textContent = isVip
    ? s.vipComboTitle || 'Mở Khóa Combo VIP Toàn Kho Đề'
    : `Mở Khóa: ${target.deck.title}`;
  document.getElementById('checkoutModalSub').textContent = isVip
    ? '1 mã VIP mở khóa toàn bộ đề trả phí hiện tại & cập nhật mới trên hệ thống.'
    : `Mở khóa toàn bộ ${target.deck.totalQuestions} câu hỏi tương tác + tải file .HTML gốc về máy học Offline.`;

  const bankId = s.bankId || 'MB';
  const accNo = s.accountNo || '0999888777';
  const accName = s.accountName || 'CHU SHOP DE CUONG PRO';
  const qrUrl = `https://img.vietqr.io/image/${encodeURIComponent(bankId)}-${encodeURIComponent(accNo)}-compact2.png?amount=${amount}&addInfo=${encodeURIComponent(memo)}&accountName=${encodeURIComponent(accName)}`;

  document.getElementById('vietQrImg').src = qrUrl;
  document.getElementById('qrBankName').textContent = s.bankName || bankId;
  document.getElementById('qrAccName').textContent = accName;
  document.getElementById('qrAccNo').textContent = accNo;
  document.getElementById('qrAmount').textContent = formatVnd(amount);
  document.getElementById('qrMemo').textContent = memo;

  document.getElementById('checkoutZaloBtn').href = s.zaloUrl || '#';
  document.getElementById('checkoutMessBtn').href = s.messengerUrl || '#';
  document.getElementById('unlockCodeInput').value = '';
  document.getElementById('unlockErrorMsg').classList.add('hidden');
  document.getElementById('orderSuccessMsg').classList.add('hidden');

  document.getElementById('checkoutModal').classList.remove('hidden');
  setTimeout(() => document.getElementById('unlockCodeInput').focus(), 60);
}

function closeCheckoutModal() {
  document.getElementById('checkoutModal').classList.add('hidden');
}

// --- ADMIN STUDIO ---
async function openAdminModal() {
  document.getElementById('adminModal').classList.remove('hidden');
  if (state.adminKey) {
    const ok = await refreshAdminDashboard();
    if (ok) {
      showAdminView(true);
      return;
    }
  }
  showAdminView(false);
}

function closeAdminModal() {
  document.getElementById('adminModal').classList.add('hidden');
}

function showAdminView(authenticated) {
  document.getElementById('adminLoginView').classList.toggle('hidden', authenticated);
  document.getElementById('adminDashboardView').classList.toggle('hidden', !authenticated);
  document.getElementById('btnAdminLogout').classList.toggle('hidden', !authenticated);
}

async function adminFetch(url, options = {}) {
  const headers = {
    ...(options.headers || {}),
    'x-admin-key': state.adminKey
  };
  if (options.body && !headers['content-type']) {
    headers['content-type'] = 'application/json';
  }
  return fetch(url, { ...options, headers });
}

async function refreshAdminDashboard() {
  const res = await adminFetch('/api/admin/dashboard');
  if (res.status === 401) {
    state.adminKey = '';
    sessionStorage.removeItem(STORAGE_KEYS.ADMIN_KEY);
    return false;
  }
  const data = await res.json();
  if (!data.ok) return false;
  state.adminDashboard = data;
  renderAdminDashboard();
  return true;
}

function switchAdminTab(tabName) {
  document.querySelectorAll('.admin-tab').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.className = active
      ? 'admin-tab px-4 py-2.5 rounded-t-xl font-bold text-xs sm:text-sm border-b-2 border-indigo-600 text-indigo-600 bg-white dark:bg-slate-900 cursor-pointer shrink-0'
      : 'admin-tab px-4 py-2.5 rounded-t-xl font-bold text-xs sm:text-sm text-muted hover:text-indigo-600 cursor-pointer shrink-0';
  });
  document.querySelectorAll('.admin-panel').forEach((panel) => {
    panel.classList.toggle('hidden', panel.id !== `admPanel_${tabName}`);
  });
}

function renderAdminDashboard() {
  const d = state.adminDashboard;
  if (!d) return;

  document.getElementById('admKpiRevenue').textContent = `${Number(d.stats.totalRevenue || 0).toLocaleString('vi-VN')}đ`;
  document.getElementById('admKpiPending').textContent = d.stats.pendingOrders;
  document.getElementById('admKpiRequests').textContent = d.stats.newCustomRequests;
  document.getElementById('admKpiTraffic').textContent = `${d.stats.totalViews} / ${d.stats.totalUnlocks}`;
  document.getElementById('admTabDeckCount').textContent = d.decks.length;
  document.getElementById('admTabOrderBadge').textContent = d.stats.pendingOrders + d.stats.newCustomRequests;

  // Render Admin Decks List
  const decksWrap = document.getElementById('admDecksList');
  decksWrap.innerHTML = d.decks
    .map((dk) => {
      const codesHtml = (dk.unlockCodes || [])
        .map(
          (c) =>
            `<button type="button" class="btn-copy-code px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-mono-num text-xs font-bold cursor-pointer" data-code="${escapeHtml(c.code)}">${escapeHtml(c.code)} (${c.usedCount || 0}${c.maxUses ? `/${c.maxUses}` : ''})</button>`
        )
        .join(' ');

      return `
        <div class="surface-muted p-4 rounded-2xl border border-token flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div class="space-y-1.5 min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="px-2 py-0.5 rounded text-xs font-bold bg-indigo-600 text-white">${escapeHtml(dk.subject)} • ${escapeHtml(dk.grade)}</span>
              <strong class="text-sm sm:text-base">${escapeHtml(dk.title)}</strong>
              <span class="font-mono-num text-sm font-black text-emerald-600">${formatVnd(dk.price)}</span>
            </div>
            <div class="text-xs text-muted font-mono-num">
              ${dk.totalQuestions} câu • ${dk.views || 0} lượt xem • ${dk.unlocks || 0} lượt mở khóa
            </div>
            <div class="flex flex-wrap items-center gap-1.5 pt-1">
              <span class="text-xs font-bold text-muted">Mã mở khóa (bấm để copy):</span>
              ${codesHtml || '<span class="text-xs text-muted italic">Đề miễn phí không cần mã</span>'}
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2 shrink-0">
            <button type="button" class="btn-gen-buyer-code btn-base btn-accent !min-h-[36px] !px-3 text-xs" data-id="${dk.id}" data-title="${escapeHtml(dk.title)}">
              + Tạo mã 1 khách &amp; Copy Zalo
            </button>
            <button type="button" class="btn-toggle-free btn-base btn-outline !min-h-[36px] !px-3 text-xs" data-id="${dk.id}" data-price="${dk.price}">
              ${dk.price === 0 ? 'Đặt giá 19k' : 'Chuyển về 0đ'}
            </button>
            <button type="button" class="btn-delete-deck btn-base !min-h-[36px] !px-3 text-xs bg-red-600 hover:bg-red-700 text-white" data-id="${dk.id}">
              Xóa
            </button>
          </div>
        </div>`;
    })
    .join('');

  decksWrap.querySelectorAll('.btn-copy-code').forEach((b) => {
    b.addEventListener('click', () => copyText(b.dataset.code, 'Đã copy mã mở khóa'));
  });

  decksWrap.querySelectorAll('.btn-gen-buyer-code').forEach((b) => {
    b.addEventListener('click', async () => {
      const res = await adminFetch(`/api/admin/decks/${b.dataset.id}/codes`, {
        method: 'POST',
        body: JSON.stringify({ maxUses: 3 })
      });
      const out = await res.json();
      if (out.ok) {
        const msg = `Cảm ơn bạn đã ủng hộ! Mã mở khóa đề "${b.dataset.title}" của bạn là: ${out.entry.code} (hỗ trợ kích hoạt tối đa 3 thiết bị). Chúc bạn ôn thi điểm cao đón Tết nhé!`;
        await copyText(msg, `Đã tạo mã ${out.entry.code} & copy tin nhắn mẫu`);
        await refreshAdminDashboard();
      }
    });
  });

  decksWrap.querySelectorAll('.btn-toggle-free').forEach((b) => {
    b.addEventListener('click', async () => {
      const curPrice = Number(b.dataset.price);
      const nextPrice = curPrice === 0 ? 19000 : 0;
      await adminFetch(`/api/admin/decks/${b.dataset.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          price: nextPrice,
          badge: nextPrice === 0 ? 'Miễn phí 0đ' : 'Đề VIP Tương Tác'
        })
      });
      showToast('Đã cập nhật giá bán bộ đề');
      await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
    });
  });

  decksWrap.querySelectorAll('.btn-delete-deck').forEach((b) => {
    b.addEventListener('click', async () => {
      if (!window.confirm('Bạn chắc chắn muốn xóa bộ đề này khỏi kệ bán?')) return;
      await adminFetch(`/api/admin/decks/${b.dataset.id}`, { method: 'DELETE' });
      showToast('Đã xóa bộ đề');
      await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
    });
  });

  // Render Orders
  const ordersWrap = document.getElementById('admOrdersList');
  ordersWrap.innerHTML =
    d.orders.length === 0
      ? '<div class="surface-muted p-5 rounded-2xl border border-token text-xs text-muted">Chưa có đơn báo chuyển khoản nào.</div>'
      : d.orders
          .map(
            (o) => `
          <div class="surface-muted p-4 rounded-2xl border border-token space-y-2">
            <div class="flex items-center justify-between gap-2">
              <strong class="text-sm">${escapeHtml(o.buyerName)} • <span class="font-mono-num text-indigo-600">${escapeHtml(o.buyerContact)}</span></strong>
              <span class="px-2 py-0.5 rounded text-[11px] font-extrabold ${o.status === 'approved' ? 'bg-emerald-500/15 text-emerald-700' : 'bg-amber-500/20 text-amber-800'}">
                ${o.status === 'approved' ? 'Đã duyệt' : 'Chờ duyệt'}
              </span>
            </div>
            <div class="text-xs text-muted">${escapeHtml(o.deckTitle)} • <strong class="font-mono-num text-emerald-600">${formatVnd(o.amount)}</strong></div>
            ${
              o.status === 'approved'
                ? `<div class="text-xs font-mono-num">Mã đã cấp: <strong>${escapeHtml(o.generatedCode)}</strong></div>`
                : `<button type="button" class="btn-approve-order btn-base btn-accent !min-h-[36px] !px-3 text-xs w-full" data-id="${o.id}" data-title="${escapeHtml(o.deckTitle)}">Duyệt Đơn &amp; Copy Mã Gửi Zalo</button>`
            }
          </div>`
          )
          .join('');

  ordersWrap.querySelectorAll('.btn-approve-order').forEach((b) => {
    b.addEventListener('click', async () => {
      const res = await adminFetch(`/api/admin/orders/${b.dataset.id}/approve`, { method: 'POST' });
      const out = await res.json();
      if (out.ok) {
        const msg = `Shop đã nhận chuyển khoản! Mã mở khóa "${b.dataset.title}" của bạn là: ${out.generatedCode}`;
        await copyText(msg, `Đã duyệt đơn & copy mã ${out.generatedCode}`);
        await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
      }
    });
  });

  // Render Custom Requests
  const reqWrap = document.getElementById('admRequestsList');
  reqWrap.innerHTML =
    d.customRequests.length === 0
      ? '<div class="surface-muted p-5 rounded-2xl border border-token text-xs text-muted">Chưa có yêu cầu đặt làm đề riêng nào.</div>'
      : d.customRequests
          .map(
            (r) => `
          <div class="surface-muted p-4 rounded-2xl border border-token space-y-1.5">
            <div class="flex items-center justify-between gap-2">
              <strong class="text-sm">${escapeHtml(r.name)} (<span class="font-mono-num">${escapeHtml(r.contact)}</span>)</strong>
              <span class="text-xs font-bold px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-700">${escapeHtml(r.budget)}</span>
            </div>
            <div class="text-xs font-semibold">${escapeHtml(r.subject)} • ~${r.questionCount} câu</div>
            ${r.note ? `<p class="text-xs text-muted">${escapeHtml(r.note)}</p>` : ''}
          </div>`
          )
          .join('');

  // Populate Settings Form
  const s = d.settings;
  document.getElementById('setBankId').value = s.bankId || 'MB';
  document.getElementById('setAccountNo').value = s.accountNo || '';
  document.getElementById('setAccountName').value = s.accountName || '';
  document.getElementById('setZaloUrl').value = s.zaloUrl || '';
  document.getElementById('setMessengerUrl').value = s.messengerUrl || '';
  document.getElementById('setComboPrice').value = s.vipComboPrice ?? 49000;
  document.getElementById('setComboCode').value = s.vipComboCode || 'VIPTET2027';
  document.getElementById('setShopName').value = s.shopName || 'ĐềCươngPro';
  document.getElementById('setCampaignBanner').value = s.campaignBanner || '';
  document.getElementById('setAdminPassword').value = '';
}

// --- SMART HTML FILE STAGING & AUTO-ANALYSIS ---
async function handleSelectedHtmlFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => /\.html?$/i.test(f.name));
  if (files.length === 0) {
    showToast('Vui lòng chọn file có đuôi .html');
    return;
  }

  const readItems = [];
  for (const file of files) {
    const htmlContent = await file.text();
    readItems.push({ filename: file.name, htmlContent });
  }
  state.stagedFiles = readItems;

  const first = readItems[0];
  const res = await adminFetch('/api/admin/analyze', {
    method: 'POST',
    body: JSON.stringify(first)
  });
  const out = await res.json();
  if (!out.ok) {
    showToast(out.error || 'Không thể phân tích file HTML');
    return;
  }

  const m = out.meta;
  document.getElementById('upTitle').value = m.title;
  document.getElementById('upSubtitle').value = m.subtitle;
  document.getElementById('upSubject').value = m.subject;
  document.getElementById('upGrade').value = m.grade;

  const banner = document.getElementById('analyzedFileBanner');
  banner.classList.remove('hidden');
  banner.textContent =
    readItems.length === 1
      ? `Đã bóc tách tự động "${first.filename}": ${m.mcqCount} Trắc nghiệm • ${m.tfCount} Đúng/Sai • ${m.essayCount} Tự luận (Tổng ${m.totalQuestions} câu).`
      : `Đã nạp ${readItems.length} file HTML sẵn sàng đăng hàng loạt! Đang hiển thị thông tin mẫu của file đầu tiên "${first.filename}".`;
}

// --- EVENT WIRING ---
function bindEvents() {
  // Search & Price Filter
  document.getElementById('searchInput').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderDecksGrid();
  });

  document.querySelectorAll('.price-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.activePrice = chip.dataset.price;
      document.querySelectorAll('.price-chip').forEach((c) => {
        c.setAttribute('aria-pressed', c === chip ? 'true' : 'false');
      });
      renderDecksGrid();
    });
  });

  // VIP Combo triggers
  const openVip = () => openCheckoutModal({ type: 'vip' });
  document.getElementById('btnTopCombo').addEventListener('click', openVip);
  document.getElementById('btnNavVip').addEventListener('click', openVip);
  document.getElementById('btnBuyCombo').addEventListener('click', openVip);

  // Player controls & iframe message bridge
  document.getElementById('btnClosePlayer').addEventListener('click', closePlayerModal);
  document.getElementById('btnPlayerUnlock').addEventListener('click', () => {
    const deck = state.activePlayerDeck;
    closePlayerModal();
    if (deck) openCheckoutModal({ type: 'deck', deck });
  });

  window.addEventListener('message', (ev) => {
    if (ev.data && ev.data.type === 'DECUONG_REQUEST_UNLOCK' && state.activePlayerDeck) {
      const deck = state.activePlayerDeck;
      closePlayerModal();
      openCheckoutModal({ type: 'deck', deck });
    }
  });

  // Checkout Modal controls
  document.getElementById('btnCloseCheckout').addEventListener('click', closeCheckoutModal);
  document.getElementById('btnCopyAccNo').addEventListener('click', () => {
    copyText(document.getElementById('qrAccNo').textContent, 'Đã sao chép Số tài khoản');
  });
  document.getElementById('btnCopyMemo').addEventListener('click', () => {
    copyText(document.getElementById('qrMemo').textContent, 'Đã sao chép Nội dung CK');
  });

  document.getElementById('unlockCodeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = document.getElementById('unlockCodeInput').value.trim();
    const errEl = document.getElementById('unlockErrorMsg');
    errEl.classList.add('hidden');
    if (!code || !state.checkoutTarget) return;

    const isVip = state.checkoutTarget.type === 'vip';
    const url = isVip ? '/api/vip/unlock' : `/api/decks/${state.checkoutTarget.deck.id}/unlock`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code })
    });
    const out = await res.json();
    if (!out.ok) {
      errEl.textContent = out.error || 'Mã mở khóa chưa chính xác';
      errEl.classList.remove('hidden');
      return;
    }

    if (out.accessType === 'vip_combo') {
      savePassToken('*', out.passToken);
      showToast('Chúc mừng! Đã kích hoạt VIP Toàn Kho Đề!');
    } else if (state.checkoutTarget.deck) {
      savePassToken(state.checkoutTarget.deck.id, out.passToken);
      showToast('Đã mở khóa toàn bộ đề thành công!');
    }

    const unlockedDeck = state.checkoutTarget.deck;
    closeCheckoutModal();
    await loadBootstrap();
    if (unlockedDeck) {
      const fresh = state.decks.find((d) => d.id === unlockedDeck.id) || unlockedDeck;
      openPlayerModal(fresh);
    }
  });

  document.getElementById('orderNotifyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.checkoutTarget) return;
    const isVip = state.checkoutTarget.type === 'vip';
    const payload = {
      deckId: isVip ? 'VIP_COMBO' : state.checkoutTarget.deck.id,
      buyerName: document.getElementById('orderBuyerName').value,
      buyerContact: document.getElementById('orderBuyerContact').value,
      transferNote: document.getElementById('qrMemo').textContent,
      amount: isVip ? state.settings.vipComboPrice : state.checkoutTarget.deck.price
    };

    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const out = await res.json();
    if (out.ok) {
      const msgEl = document.getElementById('orderSuccessMsg');
      msgEl.textContent = `Đã ghi nhận đơn #${out.order.id.slice(-6).toUpperCase()}! Admin sẽ gửi mã mở khóa qua Zalo cho bạn ngay.`;
      msgEl.classList.remove('hidden');
      document.getElementById('orderNotifyForm').reset();
      showToast('Đã gửi thông báo chuyển khoản tới Admin!');
    } else {
      showToast(out.error || 'Không thể gửi đơn');
    }
  });

  // Custom Service Request Form
  document.getElementById('customRequestForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      name: document.getElementById('reqName').value,
      contact: document.getElementById('reqContact').value,
      subject: document.getElementById('reqSubject').value,
      questionCount: Number(document.getElementById('reqCount').value || 60),
      budget: document.getElementById('reqBudget').value,
      note: document.getElementById('reqNote').value
    };
    const res = await fetch('/api/custom-requests', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const out = await res.json();
    if (out.ok) {
      e.target.reset();
      showToast('Đã gửi yêu cầu đặt làm đề HTML! Admin sẽ liên hệ Zalo sớm nhất.');
    } else {
      showToast(out.error || 'Vui lòng kiểm tra lại thông tin');
    }
  });

  // Admin Modal Events
  document.getElementById('btnOpenAdmin').addEventListener('click', openAdminModal);
  document.getElementById('btnFooterAdmin').addEventListener('click', openAdminModal);
  document.getElementById('btnCloseAdmin').addEventListener('click', closeAdminModal);

  document.getElementById('adminLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = document.getElementById('adminPassInput').value;
    const errEl = document.getElementById('adminLoginError');
    errEl.classList.add('hidden');

    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password })
    });
    const out = await res.json();
    if (!out.ok) {
      errEl.textContent = out.error || 'Sai mật khẩu Admin';
      errEl.classList.remove('hidden');
      return;
    }

    state.adminKey = password;
    sessionStorage.setItem(STORAGE_KEYS.ADMIN_KEY, password);
    document.getElementById('adminPassInput').value = '';
    await refreshAdminDashboard();
    showAdminView(true);
  });

  document.getElementById('btnAdminLogout').addEventListener('click', () => {
    state.adminKey = '';
    sessionStorage.removeItem(STORAGE_KEYS.ADMIN_KEY);
    showAdminView(false);
  });

  document.querySelectorAll('.admin-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchAdminTab(btn.dataset.tab));
  });

  // Drag & drop + File input
  const dropzone = document.getElementById('htmlDropzone');
  const fileInput = document.getElementById('htmlFileInput');

  ['dragenter', 'dragover'].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.add('drag-over');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.remove('drag-over');
    });
  });
  dropzone.addEventListener('drop', (e) => {
    if (e.dataTransfer?.files?.length) {
      handleSelectedHtmlFiles(e.dataTransfer.files);
    }
  });
  fileInput.addEventListener('change', (e) => {
    if (e.target.files?.length) {
      handleSelectedHtmlFiles(e.target.files);
    }
  });

  document.querySelectorAll('.price-preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = Number(btn.dataset.p);
      document.getElementById('upPrice').value = p;
      document.getElementById('upOriginalPrice').value = p === 0 ? 19000 : Math.round(p * 2);
    });
  });

  document.getElementById('adminUploadForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.stagedFiles.length === 0) {
      showToast('Hãy kéo-thả hoặc chọn ít nhất 1 file .HTML trước khi đăng');
      return;
    }

    const price = Number(document.getElementById('upPrice').value || 0);
    const originalPrice = Number(document.getElementById('upOriginalPrice').value || 0);
    const previewLimit = Number(document.getElementById('upPreviewLimit').value || 5);
    const unlockCodes = document.getElementById('upCodes').value;
    const badge = document.getElementById('upBadge').value;

    let uploadedCount = 0;
    for (let i = 0; i < state.stagedFiles.length; i++) {
      const f = state.stagedFiles[i];
      const payload = {
        filename: f.filename,
        htmlContent: f.htmlContent,
        price,
        originalPrice,
        previewLimit,
        unlockCodes,
        badge
      };
      if (state.stagedFiles.length === 1) {
        payload.title = document.getElementById('upTitle').value;
        payload.subtitle = document.getElementById('upSubtitle').value;
        payload.subject = document.getElementById('upSubject').value;
        payload.grade = document.getElementById('upGrade').value;
      }
      const res = await adminFetch('/api/admin/decks', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      if (res.ok) uploadedCount++;
    }

    state.stagedFiles = [];
    document.getElementById('adminUploadForm').reset();
    document.getElementById('upPrice').value = 19000;
    document.getElementById('upOriginalPrice').value = 39000;
    document.getElementById('upPreviewLimit').value = 5;
    document.getElementById('analyzedFileBanner').classList.add('hidden');
    showToast(`Đã đăng thành công ${uploadedCount} bộ đề lên kệ bán!`);
    await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
    switchAdminTab('decks');
  });

  document.getElementById('adminSettingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const bankSelect = document.getElementById('setBankId');
    const newPass = document.getElementById('setAdminPassword').value.trim();
    const payload = {
      bankId: bankSelect.value,
      bankName: bankSelect.options[bankSelect.selectedIndex].text.split(' ')[0],
      accountNo: document.getElementById('setAccountNo').value,
      accountName: document.getElementById('setAccountName').value,
      zaloUrl: document.getElementById('setZaloUrl').value,
      messengerUrl: document.getElementById('setMessengerUrl').value,
      vipComboPrice: Number(document.getElementById('setComboPrice').value || 49000),
      vipComboCode: document.getElementById('setComboCode').value,
      shopName: document.getElementById('setShopName').value,
      campaignBanner: document.getElementById('setCampaignBanner').value
    };
    if (newPass.length >= 4) {
      payload.adminPassword = newPass;
    }

    const res = await adminFetch('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
    const out = await res.json();
    if (out.ok) {
      if (newPass.length >= 4) {
        state.adminKey = newPass;
        sessionStorage.setItem(STORAGE_KEYS.ADMIN_KEY, newPass);
      }
      showToast('Đã lưu cấu hình VietQR & Shop thành công!');
      await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
    }
  });

  // Global Escape Key Handler for Modals
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!document.getElementById('checkoutModal').classList.contains('hidden')) {
        closeCheckoutModal();
      } else if (!document.getElementById('playerModal').classList.contains('hidden')) {
        closePlayerModal();
      } else if (!document.getElementById('adminModal').classList.contains('hidden')) {
        closeAdminModal();
      }
    }
  });
}

initTheme();
bindEvents();
loadBootstrap();
