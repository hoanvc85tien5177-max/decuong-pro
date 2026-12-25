// ĐềCươngPro — UI/UX Pro Max Polished Frontend
// Features: WAI-ARIA Focus Trap & Return Focus, Async Busy Buttons, Password Toggle, Custom Confirm Dialog, Forgiving Formats, Zero Emojis

const STORAGE_KEYS = {
  THEME: 'decuong_theme_v3',
  BG_PALETTE: 'decuong_bg_v1',
  AUTH_TOKEN: 'decuong_auth_token_v3',
  DEVICE_ID: 'decuong_device_id_v1'
};

function getOrCreateDeviceId() {
  let id = localStorage.getItem(STORAGE_KEYS.DEVICE_ID);
  if (!id || id.length < 8) {
    const rand = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-6);
    const scr = `${window.screen?.width || 0}x${window.screen?.height || 0}`;
    id = `dev_${scr}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
    localStorage.setItem(STORAGE_KEYS.DEVICE_ID, id);
  }
  return id;
}

const SPINNER_SVG = `<svg class="w-4 h-4 icon-spin shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>`;

const state = {
  decks: [],
  settings: {},
  deviceId: getOrCreateDeviceId(),
  authToken: localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN) || '',
  currentUser: null,
  myOrders: [],
  selectedPlanGrade: 'Lớp 11',
  filterCategory: 'all',
  filterGrade: 'all',
  filterSubject: 'all',
  searchQuery: '',
  pendingCheckout: null,
  activePlayerDeck: null,
  playerFullscreen: false,
  aiDrawerOpen: false,
  aiHistory: [],
  aiDeckId: null,
  aiBusy: false,
  studyHeartbeatTimer: null,
  stagedFiles: [],
  adminDashboard: null
};

// Bounded In-Memory Deck HTML Cache for Instant Zero-Lag Re-opens & Hover Previews
const previewHtmlCache = new Map(); // deckId -> { html, ts }
const fullDeckHtmlCache = new Map(); // `${deckId}:${token}` -> { html, ts }
let activePlayerAbort = null;

function clearClientDeckCaches() {
  previewHtmlCache.clear();
  fullDeckHtmlCache.clear();
}

function prefetchPreviewDeck(deckId) {
  if (!deckId) return;
  const cached = previewHtmlCache.get(deckId);
  if (cached && Date.now() - cached.ts < 120000) return;
  fetch(`/api/decks/${encodeURIComponent(deckId)}/preview`, {
    headers: { 'x-device-id': state.deviceId }
  })
    .then((r) => (r.ok ? r.text() : ''))
    .then((html) => {
      if (!html) return;
      if (previewHtmlCache.size >= 15) {
        const oldestKey = previewHtmlCache.keys().next().value;
        previewHtmlCache.delete(oldestKey);
      }
      previewHtmlCache.set(deckId, { html, ts: Date.now() });
    })
    .catch(() => {});
}

// --- ACCESSIBLE MODAL STACK (FOCUS TRAP + BODY SCROLL LOCK + RETURN FOCUS) ---
const modalStack = []; // [{ id, opener }]
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function lockBodyScroll(lock) {
  if (lock) {
    const sbWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = 'hidden';
    if (sbWidth > 0) document.body.style.paddingRight = `${sbWidth}px`;
  } else if (modalStack.length === 0) {
    document.body.style.overflow = '';
    document.body.style.paddingRight = '';
  }
}

function showModal(modalId, initialFocusId = '') {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  const alreadyOpen = !modal.classList.contains('hidden');
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  modal.classList.remove('hidden');
  if (!alreadyOpen) {
    modalStack.push({ id: modalId, opener });
    lockBodyScroll(true);
  }

  requestAnimationFrame(() => {
    const target = initialFocusId ? document.getElementById(initialFocusId) : null;
    syncAllSlidingIndicators({ immediate: true });
    if (target && !target.disabled) {
      target.focus();
      return;
    }
    const firstFocusable = modal.querySelector(FOCUSABLE_SELECTOR);
    if (firstFocusable instanceof HTMLElement) firstFocusable.focus();
  });
}

function hideModal(modalId) {
  const modal = document.getElementById(modalId);
  if (!modal || modal.classList.contains('hidden')) return;
  modal.classList.add('hidden');

  const idx = modalStack.findIndex((m) => m.id === modalId);
  let opener = null;
  if (idx !== -1) {
    opener = modalStack[idx].opener;
    modalStack.splice(idx, 1);
  }
  lockBodyScroll(false);

  if (opener && document.body.contains(opener)) {
    requestAnimationFrame(() => opener.focus());
  }
}

function handleModalFocusTrap(e) {
  if (e.key !== 'Tab' || modalStack.length === 0) return;
  const topModal = document.getElementById(modalStack[modalStack.length - 1].id);
  if (!topModal || topModal.classList.contains('hidden')) return;

  const focusables = Array.from(topModal.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
    (el) => el instanceof HTMLElement && el.offsetParent !== null
  );
  if (focusables.length === 0) return;

  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

// --- ACCESSIBLE CUSTOM CONFIRM DIALOG ---
let confirmResolver = null;
function askConfirm({ title = 'Xác nhận thao tác', description = '', confirmLabel = 'Xác nhận' }) {
  document.getElementById('confirmModalTitle').textContent = title;
  document.getElementById('confirmModalDesc').textContent = description;
  document.getElementById('btnConfirmAccept').textContent = confirmLabel;
  showModal('confirmModal', 'btnConfirmCancel');
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

function resolveConfirm(accepted) {
  hideModal('confirmModal');
  if (confirmResolver) {
    const fn = confirmResolver;
    confirmResolver = null;
    fn(accepted);
  }
}

// --- ASYNC BUTTON BUSY HELPER ---
async function withBusyButton(btn, busyText, fn) {
  if (!btn || btn.disabled) return;
  const originalHtml = btn.innerHTML;
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  btn.innerHTML = `${SPINNER_SVG}<span>${escapeHtml(busyText)}</span>`;
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    btn.innerHTML = originalHtml;
  }
}

// --- UTILITIES ---
function formatVnd(amount) {
  return `${Number(amount || 0).toLocaleString('vi-VN')}đ`;
}

function formatDateVi(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('vi-VN');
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
  }, 3600);
}

async function copyTextWithButtonFeedback(text, btn, toastLabel = 'Đã sao chép') {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Fallback silent
  }
  showToast(toastLabel);
  if (btn) {
    const prev = btn.textContent;
    btn.textContent = 'Đã chép';
    clearTimeout(btn._copyTimer);
    btn._copyTimer = setTimeout(() => {
      btn.textContent = prev;
    }, 1800);
  }
}

function authHeaders(extra = {}) {
  const h = {
    'x-device-id': state.deviceId,
    ...extra
  };
  if (state.authToken) {
    h.authorization = `Bearer ${state.authToken}`;
  }
  return h;
}

function showLockedAccountModal(message) {
  stopStudyHeartbeat();
  if (!document.getElementById('playerModal').classList.contains('hidden')) {
    closePlayerModal();
  }
  setSession('', null);
  state.myOrders = [];
  renderHeaderAndPlans();
  renderDecksGrid();

  const zaloPhone = state.settings.zaloPhone || '0383034255';
  const zaloUrl = state.settings.zaloUrl || `https://zalo.me/${zaloPhone.replace(/\D+/g, '')}`;
  document.getElementById('lockedAlertReason').textContent =
    message || 'Phát hiện tài khoản đăng nhập hoặc sử dụng đồng thời trên nhiều thiết bị vượt quy định.';
  document.getElementById('btnLockedZaloSupport').href = zaloUrl;
  document.getElementById('btnLockedZaloSupport').textContent = `Liên hệ Zalo ${zaloPhone}`;
  showModal('lockedAlertModal', 'btnCloseLockedAlert');
}

function startStudyHeartbeat() {
  stopStudyHeartbeat();
  if (!state.authToken || !state.currentUser || state.currentUser.role === 'admin') return;

  const beat = async () => {
    if (!state.authToken || document.getElementById('playerModal').classList.contains('hidden')) return;
    try {
      const res = await fetch('/api/auth/heartbeat', {
        method: 'POST',
        headers: authHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ activity: 'studying' })
      });
      if (res.status === 403) {
        const body = await res.json().catch(() => ({}));
        if (body.locked) {
          showLockedAccountModal(body.error || body.lockReason);
        }
      }
    } catch {
      // Ignore transient offline hiccup
    }
  };

  beat();
  state.studyHeartbeatTimer = setInterval(beat, 20000);
}

function stopStudyHeartbeat() {
  if (state.studyHeartbeatTimer) {
    clearInterval(state.studyHeartbeatTimer);
    state.studyHeartbeatTimer = null;
  }
}

function setSession(token, user) {
  state.authToken = token || '';
  state.currentUser = user || null;
  fullDeckHtmlCache.clear();
  if (token) {
    localStorage.setItem(STORAGE_KEYS.AUTH_TOKEN, token);
  } else {
    localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
  }
  if (user?.defaultGrade && ['Lớp 10', 'Lớp 11', 'Lớp 12'].includes(user.defaultGrade)) {
    state.selectedPlanGrade = user.defaultGrade;
    document.querySelectorAll('.plan-grade-btn').forEach((b) => {
      b.setAttribute('aria-pressed', b.dataset.grade === state.selectedPlanGrade ? 'true' : 'false');
    });
  }
}

function showInlineError(errorEl, inputEls, message) {
  if (errorEl) {
    errorEl.textContent = message;
    errorEl.classList.remove('hidden');
  }
  (inputEls || []).forEach((inp) => inp?.setAttribute('aria-invalid', 'true'));
}

function clearInlineError(errorEl, inputEls) {
  if (errorEl) errorEl.classList.add('hidden');
  (inputEls || []).forEach((inp) => inp?.removeAttribute('aria-invalid'));
}

// --- ACCESS CHECK ---
function canCurrentUserAccessDeck(deck) {
  if (!state.currentUser) return false;
  if (state.currentUser.role === 'admin') return true;

  const isExtra = deck.category === 'extra';
  const subs = state.currentUser.activeSubscriptions || [];
  const now = Date.now();

  return subs.some((s) => {
    const exp = Date.parse(s.expiresAt || '');
    if (!exp || now >= exp) return false;
    if (isExtra && !s.includesExtra) return false;
    if (s.grade === 'ALL') return true;
    if (isExtra && (deck.grade === 'Chung' || deck.grade === 'THPT')) return true;
    return s.grade === deck.grade;
  });
}

function getSubjectBadgeClass() {
  return 'badge-stone';
}

// --- THEME & BACKGROUND PALETTE ---
const BG_PALETTES = ['default', 'warm', 'sage', 'ocean'];

function applyBgPalette(palette) {
  const safe = BG_PALETTES.includes(palette) ? palette : 'default';
  document.documentElement.dataset.bg = safe;
  document.querySelectorAll('.bg-swatch-btn').forEach((btn) => {
    btn.setAttribute('aria-pressed', btn.dataset.bgChoice === safe ? 'true' : 'false');
  });
}

function setBgPopoverOpen(open) {
  const pop = document.getElementById('bgPalettePopover');
  const btn = document.getElementById('btnBgPaletteToggle');
  if (!pop || !btn) return;
  pop.classList.toggle('hidden', !open);
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function initTheme() {
  const saved = localStorage.getItem(STORAGE_KEYS.THEME);
  applyTheme(saved === 'dark');

  const savedBg = localStorage.getItem(STORAGE_KEYS.BG_PALETTE) || 'default';
  applyBgPalette(savedBg);

  document.getElementById('btnThemeToggle').addEventListener('click', () => {
    const nextDark = !document.documentElement.classList.contains('dark');
    localStorage.setItem(STORAGE_KEYS.THEME, nextDark ? 'dark' : 'light');
    applyTheme(nextDark);
  });

  const bgWrap = document.getElementById('bgThemeWrap');
  const bgBtn = document.getElementById('btnBgPaletteToggle');
  const bgPop = document.getElementById('bgPalettePopover');
  if (bgBtn && bgPop) {
    bgBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = bgPop.classList.contains('hidden');
      setBgPopoverOpen(willOpen);
    });

    bgPop.querySelectorAll('.bg-swatch-btn').forEach((sw) => {
      sw.addEventListener('click', () => {
        const nextBg = sw.dataset.bgChoice || 'default';
        localStorage.setItem(STORAGE_KEYS.BG_PALETTE, nextBg);
        applyBgPalette(nextBg);
        setBgPopoverOpen(false);
        const label = sw.querySelector('strong')?.textContent || nextBg;
        showToast(`Đã đổi màu nền: ${label}`);
      });
    });

    document.addEventListener('click', (e) => {
      if (bgWrap && !bgWrap.contains(e.target) && !bgPop.classList.contains('hidden')) {
        setBgPopoverOpen(false);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !bgPop.classList.contains('hidden')) {
        setBgPopoverOpen(false);
        bgBtn.focus();
      }
    });
  }
}

function applyTheme(isDark) {
  document.documentElement.classList.toggle('dark', isDark);
  document.getElementById('iconSun').classList.toggle('hidden', !isDark);
  document.getElementById('iconMoon').classList.toggle('hidden', isDark);
}

// --- BOOTSTRAP & RENDER ---
async function refreshCurrentUser() {
  if (!state.authToken) {
    state.currentUser = null;
    state.myOrders = [];
    return;
  }
  try {
    const res = await fetch('/api/auth/me', { headers: authHeaders() });
    if (res.status === 403) {
      const errData = await res.json().catch(() => ({}));
      if (errData.locked) {
        showLockedAccountModal(errData.error || errData.lockReason);
        return;
      }
    }
    if (!res.ok) {
      setSession('', null);
      state.myOrders = [];
      return;
    }
    const data = await res.json();
    if (data.ok && data.user) {
      state.currentUser = data.user;
      state.myOrders = data.myOrders || [];
    }
  } catch {
    // Offline fallback
  }
}

async function loadBootstrap() {
  const [bootRes] = await Promise.all([fetch('/api/bootstrap'), refreshCurrentUser()]);
  const data = await bootRes.json();
  if (!data.ok) return;
  state.decks = data.decks || [];
  state.settings = data.settings || {};
  renderHeaderAndPlans();
  renderSubjectChips();
  renderDecksGrid();
  requestAnimationFrame(() => syncAllSlidingIndicators({ immediate: true }));
}

function renderHeaderAndPlans() {
  const s = state.settings;
  if (s.shopName) {
    document.getElementById('brandTitle').textContent = s.shopName;
    document.getElementById('footerShopName').textContent = s.shopName;
  }
  if (s.shopTagline) document.getElementById('brandTagline').textContent = s.shopTagline;

  const p15 = Number(s.planClassPrice ?? 15000);
  const p30 = Number(s.planExtraPrice ?? 30000);
  const months = Number(s.planDurationMonths ?? 2);

  document.getElementById('plan15PriceText').textContent = formatVnd(p15);
  document.getElementById('plan30PriceText').textContent = formatVnd(p30);
  document.querySelectorAll('.plan-duration-label').forEach((el) => {
    el.textContent = `${months} tháng`;
  });

  document.getElementById('btnSelectPlan15').innerHTML = `<span>Mua &amp; Kích Hoạt Gói ${escapeHtml(state.selectedPlanGrade)} · ${formatVnd(p15)}</span>`;
  document.getElementById('btnSelectPlan30').innerHTML = `<span>Mua &amp; Kích Hoạt ${escapeHtml(state.selectedPlanGrade)} + Tài Liệu Ngoài · ${formatVnd(p30)}</span>`;
  document.getElementById('card1GradeTag').textContent = state.selectedPlanGrade;
  document.getElementById('card2GradeTag').textContent = `${state.selectedPlanGrade} + Ngoài`;
  document.querySelectorAll('.selected-grade-inline').forEach((el) => {
    el.textContent = state.selectedPlanGrade;
  });

  const sel = document.getElementById('modalPlanSelect');
  sel.options[0].textContent = `Gói Nhận File Theo Lớp — ${formatVnd(p15)} / ${months} tháng`;
  sel.options[1].textContent = `Gói Theo Lớp + Tài Liệu Ngoài — ${formatVnd(p30)} / ${months} tháng`;

  const zaloPhone = s.zaloPhone || '0383034255';
  const zaloUrl = s.zaloUrl || `https://zalo.me/${zaloPhone.replace(/\D+/g, '')}`;
  document.getElementById('footerZaloLink').href = zaloUrl;
  document.getElementById('ctaZaloSupport').href = zaloUrl;
  document.getElementById('footerZaloPhone').textContent = zaloPhone;
  document.getElementById('ctaZaloPhone').textContent = zaloPhone;

  const guestBox = document.getElementById('guestAuthActions');
  const userBox = document.getElementById('userAuthActions');
  const btnAdmin = document.getElementById('btnOpenAdmin');
  const subBadge = document.getElementById('activeSubBadge');
  const subText = document.getElementById('activeSubText');

  if (!state.currentUser) {
    guestBox.classList.remove('hidden');
    userBox.classList.add('hidden');
    userBox.classList.remove('flex');
    btnAdmin.classList.add('hidden');
  } else {
    guestBox.classList.add('hidden');
    userBox.classList.remove('hidden');
    userBox.classList.add('flex');

    const u = state.currentUser;
    const initial = (u.displayName || u.username || 'U').trim().charAt(0).toUpperCase();
    document.getElementById('navUserAvatar').textContent = initial;
    document.getElementById('navUserName').textContent = u.displayName || u.username;

    if (u.role === 'admin') {
      btnAdmin.classList.remove('hidden');
      subBadge.className = 'inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-xl text-xs font-semibold badge-indigo cursor-pointer';
      subText.textContent = 'Quyền Admin Toàn Hệ Thống';
    } else {
      btnAdmin.classList.add('hidden');
      const subs = u.activeSubscriptions || [];
      const hasPending = state.myOrders.some((o) => o.status === 'pending');
      if (subs.length > 0) {
        const top = subs[0];
        subBadge.className = 'inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-xl text-xs font-semibold badge-jade cursor-pointer';
        subText.textContent = `${top.grade}${top.includesExtra ? ' + Ngoài' : ''} · Còn ${top.remainingDays} ngày`;
      } else if (hasPending) {
        subBadge.className = 'inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-xl text-xs font-semibold badge-sky cursor-pointer';
        subText.textContent = 'Đang chờ Admin kích hoạt';
      } else {
        subBadge.className = 'inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-xl text-xs font-medium badge-stone cursor-pointer';
        subText.textContent = 'Chưa có gói';
      }
    }
  }
}

// --- SMOOTH SLIDING PILL INDICATOR FOR SEGMENTED CONTROLS & FILTER PILLS ---
function syncSlidingIndicator(container, { immediate = false } = {}) {
  if (!container) return;
  const activeBtn = container.querySelector('.segmented-btn[aria-pressed="true"], .pill-btn[aria-pressed="true"]');
  if (!activeBtn || activeBtn.offsetWidth === 0 || activeBtn.offsetHeight === 0) return;

  let indicator = container.querySelector(':scope > .seg-indicator');
  if (!indicator) {
    indicator = document.createElement('span');
    indicator.className = container.classList.contains('pill-group-sliding')
      ? 'seg-indicator pill-indicator'
      : 'seg-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    container.prepend(indicator);
  }

  const x = activeBtn.offsetLeft;
  const y = activeBtn.offsetTop;
  const w = activeBtn.offsetWidth;
  const h = activeBtn.offsetHeight;

  const isFirstReady = container.dataset.indicatorReady !== 'true';
  if (immediate || isFirstReady) {
    indicator.style.transition = 'none';
    indicator.style.width = `${w}px`;
    indicator.style.height = `${h}px`;
    indicator.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    void indicator.offsetWidth;
    indicator.style.transition = '';
    indicator.dataset.ready = 'true';
    container.dataset.indicatorReady = 'true';
    return;
  }

  indicator.style.width = `${w}px`;
  indicator.style.height = `${h}px`;
  indicator.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}

function syncAllSlidingIndicators({ immediate = false } = {}) {
  document.querySelectorAll('.segmented-wrap, .pill-group-sliding').forEach((container) => {
    syncSlidingIndicator(container, { immediate });
  });
}

function renderSubjectChips() {
  const subjects = ['all', ...new Set(state.decks.map((d) => d.subject).filter(Boolean))];
  const subjectsKey = subjects.join('|');
  const wrap = document.getElementById('subjectFilterGroup');
  if (!wrap) return;

  // Preserve DOM nodes so CSS transitions & the sliding indicator glide smoothly
  if (wrap.dataset.subjectsKey !== subjectsKey) {
    wrap.dataset.subjectsKey = subjectsKey;
    delete wrap.dataset.indicatorReady;
    wrap.innerHTML = subjects
      .map((subj) => {
        const label = subj === 'all' ? 'Tất cả môn học' : subj;
        const pressed = state.filterSubject === subj ? 'true' : 'false';
        return `<button type="button" class="pill-btn subj-chip" data-subj="${escapeHtml(subj)}" aria-pressed="${pressed}">${escapeHtml(label)}</button>`;
      })
      .join('');

    wrap.querySelectorAll('.subj-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.filterSubject === btn.dataset.subj) return;
        state.filterSubject = btn.dataset.subj;
        renderSubjectChips();
        renderDecksGrid({ animate: true });
      });
    });
    syncSlidingIndicator(wrap, { immediate: true });
    return;
  }

  wrap.querySelectorAll('.subj-chip').forEach((btn) => {
    btn.setAttribute('aria-pressed', btn.dataset.subj === state.filterSubject ? 'true' : 'false');
  });
  syncSlidingIndicator(wrap);
}

function getFilteredDecks() {
  const q = state.searchQuery.trim().toLowerCase();
  return state.decks.filter((d) => {
    const cat = d.category === 'extra' ? 'extra' : 'class';
    if (state.filterCategory !== 'all' && cat !== state.filterCategory) return false;
    if (state.filterGrade !== 'all' && d.grade !== state.filterGrade && d.grade !== 'Chung') return false;
    if (state.filterSubject !== 'all' && d.subject !== state.filterSubject) return false;
    if (q) {
      const hay = `${d.title} ${d.subtitle} ${d.subject} ${d.grade} ${d.badge}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function resetAllLibraryFilters() {
  state.filterCategory = 'all';
  state.filterGrade = 'all';
  state.filterSubject = 'all';
  state.searchQuery = '';
  document.getElementById('searchInput').value = '';
  document.getElementById('btnClearSearch').classList.add('hidden');
  document.querySelectorAll('.cat-filter-btn').forEach((b) => b.setAttribute('aria-pressed', b.dataset.cat === 'all' ? 'true' : 'false'));
  document.querySelectorAll('.lib-grade-btn').forEach((b) => b.setAttribute('aria-pressed', b.dataset.grade === 'all' ? 'true' : 'false'));
  renderSubjectChips();
  syncAllSlidingIndicators();
  renderDecksGrid({ animate: true });
}

function renderDecksGrid({ animate = false } = {}) {
  const grid = document.getElementById('decksGrid');
  const list = getFilteredDecks();
  const totalQs = list.reduce((sum, d) => sum + (d.totalQuestions || 0), 0);

  document.getElementById('catalogLiveStatus').textContent = `Hiển thị ${list.length} tài liệu`;
  document.getElementById('catalogSummaryBar').textContent = `Hiển thị ${list.length}/${state.decks.length} tài liệu · ${totalQs} câu hỏi tương tác`;

  if (list.length === 0) {
    grid.innerHTML = `
      <div class="col-span-full card-editorial p-10 text-center space-y-3">
        <div class="w-11 h-11 rounded-2xl badge-indigo flex items-center justify-center mx-auto">
          <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        </div>
        <div class="font-bold text-base">Không có tài liệu nào khớp với bộ lọc hiện tại</div>
        <p class="text-xs sm:text-sm text-secondary">Hãy thử chọn Mọi khối hoặc đặt lại bộ lọc tìm kiếm.</p>
        <button type="button" id="btnResetFilters" class="btn-ui btn-quiet text-xs">Đặt lại toàn bộ bộ lọc</button>
      </div>`;
    document.getElementById('btnResetFilters')?.addEventListener('click', resetAllLibraryFilters);
    return;
  }

  const p15 = formatVnd(state.settings.planClassPrice ?? 15000);
  const p30 = formatVnd(state.settings.planExtraPrice ?? 30000);

  grid.innerHTML = list
    .map((deck, idx) => {
      const isExtra = deck.category === 'extra';
      const unlocked = canCurrentUserAccessDeck(deck);

      const parts = [];
      if (deck.mcqCount > 0) parts.push(`${deck.mcqCount} Trắc nghiệm`);
      if (deck.tfCount > 0) parts.push(`${deck.tfCount} Đúng/Sai`);
      if (deck.essayCount > 0) parts.push(`${deck.essayCount} Tự luận`);
      const structLine = parts.join(' · ') || `${deck.totalQuestions} câu hỏi`;

      const subjBadgeCls = getSubjectBadgeClass(deck.subject);
      let tierTag = '';
      if (unlocked) {
        tierTag = `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold badge-jade">
          <svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>
          Đã mở trên TK
        </span>`;
      } else if (isExtra) {
        tierTag = `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold badge-violet">Tài liệu ngoài · Gói 30k</span>`;
      } else {
        tierTag = `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-medium badge-stone">Theo lớp · 15k / 30k</span>`;
      }

      const accessNote = unlocked
        ? 'Đã kích hoạt trên tài khoản — Bấm để làm toàn bộ đề và chấm điểm trực tuyến.'
        : isExtra
          ? `Tài liệu ngoài chỉ kích hoạt trong Gói ${p30} / 2 tháng (không bán lẻ).`
          : `Mở khóa theo tài khoản với Gói ${deck.grade} (${p15}) hoặc Gói Đầy Đủ (${p30}).`;

      const actionsHtml = unlocked
        ? `<div class="flex items-center gap-2 pt-3">
             <button type="button" class="btn-play-deck btn-ui btn-harmonious w-full !px-3.5 text-xs" data-id="${deck.id}">
               <svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"/></svg>
               <span>Mở làm bài toàn bộ đề</span>
             </button>
           </div>`
        : `<div class="flex items-center gap-2 pt-3">
             <button type="button" class="btn-play-deck btn-ui btn-preview-accent flex-1 !px-3 text-xs" data-id="${deck.id}" data-preview="1">
               <svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"/></svg>
               <span>Làm thử ${deck.previewLimit || 5} câu</span>
             </button>
             <button type="button" class="btn-subscribe-deck btn-ui ${isExtra ? 'btn-harmonious' : 'btn-indigo'} flex-1 !px-3 text-xs" data-id="${deck.id}">
               <span>${isExtra ? 'Kích hoạt Gói 30k' : 'Kích hoạt Gói'}</span>
             </button>
           </div>`;

      const animClass = animate ? 'doc-card-animate' : '';
      const animStyle = animate ? ` style="animation-delay:${Math.min(idx * 28, 168)}ms"` : '';
      return `
        <article class="doc-card ${isExtra ? 'doc-card-extra' : ''} ${animClass} p-6 flex flex-col justify-between"${animStyle}>
          <div class="space-y-3">
            <div class="flex items-center justify-between gap-2">
              <span class="px-2.5 py-0.5 rounded-lg text-xs font-semibold ${subjBadgeCls}">${escapeHtml(deck.subject)} · ${escapeHtml(deck.grade)}</span>
              ${tierTag}
            </div>

            <h3 class="font-bold text-base leading-snug">${escapeHtml(deck.title)}</h3>

            <div class="text-xs font-mono-num text-secondary bg-subtle px-3 py-1.5 rounded-lg inline-block">
              ${escapeHtml(structLine)}
            </div>
          </div>

          <div class="pt-4 mt-5 border-t border-hairline">
            <p class="text-xs text-tertiary leading-normal">${escapeHtml(accessNote)}</p>
            ${actionsHtml}
          </div>
        </article>`;
    })
    .join('');

  grid.querySelectorAll('.btn-play-deck').forEach((btn) => {
    if (btn.dataset.preview === '1') {
      btn.addEventListener('pointerenter', () => prefetchPreviewDeck(btn.dataset.id), { passive: true, once: true });
      btn.addEventListener('focus', () => prefetchPreviewDeck(btn.dataset.id), { passive: true, once: true });
    }
    btn.addEventListener('click', () => {
      const deck = state.decks.find((d) => d.id === btn.dataset.id);
      if (deck) openPlayerModal(deck);
    });
  });

  grid.querySelectorAll('.btn-subscribe-deck').forEach((btn) => {
    btn.addEventListener('click', () => {
      const deck = state.decks.find((d) => d.id === btn.dataset.id);
      if (!deck) return;
      const planId = deck.category === 'extra' ? 'plan_30k' : 'plan_15k';
      const grade = ['Lớp 10', 'Lớp 11', 'Lớp 12'].includes(deck.grade) ? deck.grade : state.selectedPlanGrade;
      requestPlanPurchase({ planId, grade, triggerDeck: deck });
    });
  });
}

// --- AUTH MODAL ---
function openAuthModal(mode = 'login', hint = '') {
  switchAuthTab(mode);
  document.getElementById('authModalHint').textContent =
    hint || 'Đăng nhập để đồng bộ gói học tập 2 tháng hoặc truy cập quyền Admin.';
  clearInlineError(document.getElementById('loginErrorMsg'), [
    document.getElementById('loginUsername'),
    document.getElementById('loginPassword')
  ]);
  clearInlineError(document.getElementById('regErrorMsg'), [
    document.getElementById('regDisplayName'),
    document.getElementById('regUsername'),
    document.getElementById('regPassword')
  ]);
  showModal('authModal', mode === 'register' ? 'regDisplayName' : 'loginUsername');
}

function closeAuthModal() {
  hideModal('authModal');
}

function switchAuthTab(mode) {
  const isLogin = mode === 'login';
  document.getElementById('tabAuthLogin').setAttribute('aria-pressed', isLogin ? 'true' : 'false');
  document.getElementById('tabAuthRegister').setAttribute('aria-pressed', isLogin ? 'false' : 'true');
  syncSlidingIndicator(document.getElementById('tabAuthLogin').closest('.segmented-wrap'));
  document.getElementById('authModalTitle').textContent = isLogin ? 'Đăng nhập tài khoản' : 'Tạo tài khoản học viên';
  document.getElementById('loginForm').classList.toggle('hidden', !isLogin);
  document.getElementById('registerForm').classList.toggle('hidden', isLogin);
}

function requestPlanPurchase({ planId = 'plan_30k', grade = 'Lớp 11', triggerDeck = null } = {}) {
  if (!state.currentUser) {
    state.pendingCheckout = { planId, grade, triggerDeck };
    openAuthModal(
      'register',
      'Tạo tài khoản hoặc đăng nhập trước để gói 2 tháng được kích hoạt trực tiếp vào tài khoản của bạn.'
    );
    return;
  }
  openCheckoutModal({ planId, grade, triggerDeck });
}

// --- ACCOUNT PROFILE MODAL ---
async function openAccountModal() {
  if (!state.currentUser) {
    openAuthModal('login');
    return;
  }
  await refreshCurrentUser();
  renderAccountModalContent();
  renderHeaderAndPlans();
  renderDecksGrid();
  showModal('accountModal', 'btnCloseAccount');
}

function closeAccountModal() {
  hideModal('accountModal');
}

function renderAccountModalContent() {
  const u = state.currentUser;
  if (!u) return;

  document.getElementById('accAvatarBig').textContent = (u.displayName || u.username || 'U').charAt(0).toUpperCase();
  document.getElementById('accountModalTitle').textContent = u.displayName || u.username;
  document.getElementById('accountModalMeta').textContent = `@${u.username} · ${u.role === 'admin' ? 'Tài khoản Quản trị viên (Admin)' : u.defaultGrade}`;

  const subsWrap = document.getElementById('accActiveSubsList');
  if (u.role === 'admin') {
    subsWrap.innerHTML = `<div class="p-4 rounded-xl badge-indigo text-xs font-semibold">Tài khoản Admin có toàn quyền mở và kiểm thử trực tuyến mọi bộ đề trên hệ thống.</div>`;
  } else if (!u.activeSubscriptions || u.activeSubscriptions.length === 0) {
    subsWrap.innerHTML = `<div class="bg-subtle p-4 rounded-xl border border-hairline text-xs text-secondary">Tài khoản chưa có gói học tập đang hoạt động. Bạn hãy chọn Gói 15.000đ hoặc 30.000đ trên trang chủ để kích hoạt.</div>`;
  } else {
    subsWrap.innerHTML = u.activeSubscriptions
      .map(
        (s) => `
        <div class="p-4 rounded-xl badge-jade flex flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <div class="font-bold text-sm">${escapeHtml(s.planName)} (${escapeHtml(s.grade)})</div>
            <div class="opacity-85 mt-0.5">Mở toàn bộ tài liệu ${escapeHtml(s.grade)}${s.includesExtra ? ' + Kho Tài liệu ngoài' : ''}</div>
          </div>
          <div class="text-right font-mono-num">
            <div class="font-bold">Còn ${s.remainingDays} ngày</div>
            <div class="opacity-80">Hết hạn: ${formatDateVi(s.expiresAt)}</div>
          </div>
        </div>`
      )
      .join('');
  }

  const ordWrap = document.getElementById('accOrdersList');
  if (!state.myOrders.length) {
    ordWrap.innerHTML = `<div class="bg-subtle p-3.5 rounded-xl border border-hairline text-xs text-tertiary">Chưa có đơn đăng ký gói nào.</div>`;
  } else {
    ordWrap.innerHTML = state.myOrders
      .map(
        (o) => `
        <div class="bg-subtle p-3.5 rounded-xl border border-hairline flex items-center justify-between gap-2 text-xs">
          <div>
            <div class="font-semibold">${escapeHtml(o.planTitle)}</div>
            <div class="text-tertiary font-mono-num">${formatVnd(o.amount)} · ${formatDateVi(o.createdAt)}</div>
          </div>
          <span class="px-2.5 py-0.5 rounded-full font-semibold ${o.status === 'approved' ? 'badge-jade' : 'badge-sky'}">
            ${o.status === 'approved' ? 'Đã kích hoạt TK' : 'Chờ Admin duyệt'}
          </span>
        </div>`
      )
      .join('');
  }

  // Render Trusted Devices on Account
  const maxDevs = Number(state.settings.maxDevicesPerAccount ?? 2);
  const devs = u.devices || [];
  document.getElementById('accDeviceLimitBadge').textContent =
    u.role === 'admin' ? 'Admin không giới hạn' : `${devs.length}/${maxDevs} thiết bị`;
  const devWrap = document.getElementById('accDevicesList');
  devWrap.innerHTML =
    devs.length === 0
      ? `<span class="text-xs text-tertiary">Thiết bị hiện tại đang được bảo vệ.</span>`
      : devs
          .map(
            (dv) =>
              `<span class="px-3 py-1.5 rounded-xl text-xs font-medium bg-subtle border border-hairline">${escapeHtml(dv.label)}${dv.deviceId === state.deviceId ? ' <strong class="text-emerald-700 dark:text-emerald-400">(Thiết bị này)</strong>' : ''}</span>`
          )
          .join('');
}

// --- ZERO-LAG ONLINE QUIZ PLAYER (SRCDOC STREAMING + FULLSCREEN + NO FILE DOWNLOAD) ---
function setPlayerFullscreen(enable) {
  state.playerFullscreen = Boolean(enable);
  const modal = document.getElementById('playerModal');
  const btn = document.getElementById('btnPlayerFullscreen');
  const expandIcon = document.getElementById('iconPlayerExpand');
  const shrinkIcon = document.getElementById('iconPlayerShrink');
  const label = document.getElementById('btnPlayerFullscreenText');

  modal.classList.toggle('is-fullscreen', state.playerFullscreen);
  btn.setAttribute('aria-pressed', state.playerFullscreen ? 'true' : 'false');
  expandIcon.classList.toggle('hidden', state.playerFullscreen);
  shrinkIcon.classList.toggle('hidden', !state.playerFullscreen);
  label.textContent = state.playerFullscreen ? 'Thu gọn khung' : 'Toàn màn hình';
}

function hidePlayerLoader() {
  const loader = document.getElementById('iframeLoader');
  if (loader) loader.classList.add('hidden');
}

// --- BUILT-IN GEMINI AI TUTOR (NO GOOGLE LOGIN REQUIRED FOR STUDENTS) ---
function formatAiMarkdownSafe(rawText = '') {
  let safe = escapeHtml(String(rawText || ''));
  safe = safe.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  safe = safe.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  safe = safe.replace(/\n/g, '<br>');
  return safe;
}

function setAiDrawerOpen(open) {
  state.aiDrawerOpen = Boolean(open);
  const panel = document.getElementById('aiTutorPanel');
  const toggleBtn = document.getElementById('btnToggleAiTutor');
  if (panel) panel.classList.toggle('hidden', !state.aiDrawerOpen);
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', state.aiDrawerOpen ? 'true' : 'false');
  if (state.aiDrawerOpen) {
    renderAiMessages();
    requestAnimationFrame(() => document.getElementById('aiQuestionInput')?.focus());
  }
}

function resetAiChatForDeck(deck) {
  state.aiDeckId = deck?.id || null;
  state.aiHistory = [];
  state.aiBusy = false;
  renderAiMessages();
}

function renderAiMessages() {
  const wrap = document.getElementById('aiMessages');
  if (!wrap) return;

  const deck = state.activePlayerDeck;
  const keyMissing = state.settings && state.settings.geminiEnabled === false;
  const welcomeHtml = `
    <div class="ai-msg ai-msg-bot">
      <strong>Chào bạn!</strong> Mình là trợ lý <strong>Gemini</strong> tích hợp sẵn ngay cạnh đề${deck ? ` <em>${escapeHtml(deck.title)}</em>` : ''} — bạn <strong>không cần đăng nhập Google</strong> để hỏi.
      <br><br>
      Hãy copy/dán câu hỏi khó hoặc đáp án bạn nghi bị sai vào ô bên dưới, mình sẽ giải thích kỹ từng bước và gợi ý cách sửa nhé.
    </div>
    ${
      keyMissing
        ? `<div class="ai-msg ai-msg-error"><strong>Chưa kích hoạt key:</strong> Chủ web hãy vào <strong>Quản trị Admin → Tab 5. Cài Đặt</strong> dán <code>GEMINI_API_KEY</code> miễn phí (hoặc thêm biến môi trường trên Render) để bắt đầu trả lời tự động.</div>`
        : ''
    }`;

  const historyHtml = state.aiHistory
    .map((m) => {
      if (m.role === 'user') {
        return `<div class="ai-msg ai-msg-user">${escapeHtml(m.text).replace(/\n/g, '<br>')}</div>`;
      }
      if (m.role === 'error') {
        return `<div class="ai-msg ai-msg-error">${escapeHtml(m.text)}</div>`;
      }
      return `<div class="ai-msg ai-msg-bot">${formatAiMarkdownSafe(m.text)}</div>`;
    })
    .join('');

  const busyHtml = state.aiBusy
    ? `<div class="ai-msg ai-msg-bot flex items-center gap-2 text-secondary">${SPINNER_SVG}<span>Gemini đang phân tích câu hỏi...</span></div>`
    : '';

  wrap.innerHTML = welcomeHtml + historyHtml + busyHtml;
  wrap.scrollTop = wrap.scrollHeight;
}

async function sendAiQuestion(rawText) {
  const question = String(rawText || '').trim();
  if (state.aiBusy) return;
  if (question.length < 2) {
    showToast('Vui lòng nhập hoặc dán câu hỏi cần giải thích');
    document.getElementById('aiQuestionInput')?.focus();
    return;
  }

  const inputEl = document.getElementById('aiQuestionInput');
  const sendBtn = document.getElementById('btnAiSend');
  const deck = state.activePlayerDeck;
  const priorHistory = state.aiHistory
    .filter((m) => m.role === 'user' || m.role === 'model')
    .slice(-6)
    .map((m) => ({ role: m.role, text: m.text }));

  state.aiHistory.push({ role: 'user', text: question });
  state.aiBusy = true;
  if (inputEl) inputEl.value = '';
  if (sendBtn) sendBtn.disabled = true;
  renderAiMessages();

  try {
    const res = await fetch('/api/ai/explain', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        question,
        deckTitle: deck?.title || '',
        subject: deck?.subject || '',
        grade: deck?.grade || '',
        history: priorHistory
      })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.ok) {
      state.aiHistory.push({
        role: 'error',
        text: out.error || 'Trợ lý Gemini tạm chưa trả lời được. Vui lòng thử lại sau.'
      });
    } else {
      state.aiHistory.push({ role: 'model', text: out.answer });
    }
  } catch {
    state.aiHistory.push({
      role: 'error',
      text: 'Kết nối mạng tạm gián đoạn khi hỏi Gemini. Vui lòng thử gửi lại.'
    });
  } finally {
    state.aiBusy = false;
    if (sendBtn) sendBtn.disabled = false;
    renderAiMessages();
  }
}

function mountQuizHtmlIntoIframe(iframe, html) {
  requestAnimationFrame(() => {
    if (!state.activePlayerDeck) return;
    iframe.onload = () => {
      hidePlayerLoader();
    };
    iframe.srcdoc = html;
  });
}

async function openPlayerModal(deck) {
  if (activePlayerAbort) {
    activePlayerAbort.abort();
    activePlayerAbort = null;
  }

  state.activePlayerDeck = deck;
  if (state.aiDeckId !== deck.id) {
    resetAiChatForDeck(deck);
  }
  const unlocked = canCurrentUserAccessDeck(deck);
  const badge = document.getElementById('playerModeBadge');
  const title = document.getElementById('playerModalTitle');
  const metaEl = document.getElementById('playerModalMeta');
  const btnSub = document.getElementById('btnPlayerSubscribe');
  const btnSubText = document.getElementById('btnPlayerSubscribeText');
  const iframe = document.getElementById('quizIframe');
  const loader = document.getElementById('iframeLoader');

  title.textContent = deck.title;
  metaEl.textContent = `· ${deck.subject} · ${deck.grade} · ${deck.totalQuestions || 0} câu`;

  if (unlocked) {
    badge.textContent = 'Trực tuyến · Đã mở khóa TK';
    badge.className = 'px-2.5 py-1 rounded-full text-xs font-semibold shrink-0 badge-jade';
    btnSub.classList.add('hidden');
    startStudyHeartbeat();
  } else {
    badge.textContent = `Làm thử ${deck.previewLimit || 5} câu`;
    badge.className = 'px-2.5 py-1 rounded-full text-xs font-semibold shrink-0 badge-indigo';
    btnSub.classList.remove('hidden');
    btnSubText.textContent =
      deck.category === 'extra'
        ? 'Mua Gói 30.000đ (2 tháng) kích hoạt TK'
        : `Mua Gói ${deck.grade} (15.000đ / 2 tháng) kích hoạt TK`;
  }

  loader.classList.remove('hidden');
  iframe.onload = null;
  showModal('playerModal', 'btnClosePlayer');

  // Fast path 1: Instant 0ms mount from warmed client cache
  if (!unlocked) {
    const cachedPrev = previewHtmlCache.get(deck.id);
    if (cachedPrev && Date.now() - cachedPrev.ts < 120000) {
      mountQuizHtmlIntoIframe(iframe, cachedPrev.html);
      return;
    }
  } else {
    const fullKey = `${deck.id}:${state.authToken}`;
    const cachedFull = fullDeckHtmlCache.get(fullKey);
    if (cachedFull && Date.now() - cachedFull.ts < 45000) {
      mountQuizHtmlIntoIframe(iframe, cachedFull.html);
      return;
    }
  }

  // Fast path 2: Async gzipped fetch with lock/auth error handling
  const controller = new AbortController();
  activePlayerAbort = controller;
  const endpoint = unlocked
    ? `/api/decks/${encodeURIComponent(deck.id)}/full`
    : `/api/decks/${encodeURIComponent(deck.id)}/preview`;

  try {
    const res = await fetch(endpoint, {
      headers: authHeaders(),
      signal: controller.signal
    });
    if (controller.signal.aborted) return;

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      closePlayerModal();
      if (errBody.locked) {
        showLockedAccountModal(errBody.error || errBody.lockReason);
        return;
      }
      showToast(errBody.error || 'Không thể mở bộ đề này');
      return;
    }

    const html = await res.text();
    if (controller.signal.aborted) return;

    if (!unlocked) {
      previewHtmlCache.set(deck.id, { html, ts: Date.now() });
    } else {
      if (fullDeckHtmlCache.size >= 8) {
        const oldest = fullDeckHtmlCache.keys().next().value;
        fullDeckHtmlCache.delete(oldest);
      }
      fullDeckHtmlCache.set(`${deck.id}:${state.authToken}`, { html, ts: Date.now() });
    }

    mountQuizHtmlIntoIframe(iframe, html);
  } catch (err) {
    if (err?.name === 'AbortError') return;
    closePlayerModal();
    showToast('Kết nối mạng tạm gián đoạn, vui lòng mở lại bộ đề.');
  } finally {
    if (activePlayerAbort === controller) {
      activePlayerAbort = null;
    }
  }
}

function closePlayerModal() {
  if (activePlayerAbort) {
    activePlayerAbort.abort();
    activePlayerAbort = null;
  }
  stopStudyHeartbeat();
  state.activePlayerDeck = null;
  if (state.aiDrawerOpen) {
    setAiDrawerOpen(false);
  }
  if (state.playerFullscreen) {
    setPlayerFullscreen(false);
  }
  hideModal('playerModal');
  const iframe = document.getElementById('quizIframe');
  iframe.onload = null;
  iframe.removeAttribute('srcdoc');
  iframe.src = 'about:blank';
}

// --- CHECKOUT MODAL ---
let pendingTriggerDeck = null;

function openCheckoutModal({ planId = 'plan_30k', grade = 'Lớp 11', triggerDeck = null } = {}) {
  pendingTriggerDeck = triggerDeck;
  document.getElementById('modalPlanSelect').value = planId;
  document.getElementById('modalGradeSelect').value = ['Lớp 10', 'Lớp 11', 'Lớp 12'].includes(grade) ? grade : 'Lớp 11';

  const u = state.currentUser;
  const userTag = u ? `${u.displayName} (@${u.username})` : 'Khách';
  document.getElementById('checkoutAccountLabel').textContent = userTag;
  document.getElementById('orderBoundUserText').textContent = u ? `@${u.username}` : 'của bạn';

  updateCheckoutQrDetails();
  document.getElementById('unlockCodeInput').value = '';
  clearInlineError(document.getElementById('unlockErrorMsg'), [document.getElementById('unlockCodeInput')]);
  clearInlineError(document.getElementById('orderErrorMsg'), [document.getElementById('orderBuyerContact')]);
  document.getElementById('orderSuccessMsg').classList.add('hidden');
  showModal('checkoutModal', 'orderBuyerContact');
}

function updateCheckoutQrDetails() {
  const s = state.settings;
  const planId = document.getElementById('modalPlanSelect').value;
  const grade = document.getElementById('modalGradeSelect').value;
  const is30 = planId === 'plan_30k';
  const amount = is30 ? Number(s.planExtraPrice ?? 30000) : Number(s.planClassPrice ?? 15000);
  const gradeShort = grade.replace(/\D+/g, '') || '11';
  const uname = state.currentUser?.username ? ` ${state.currentUser.username.toUpperCase()}` : '';
  const memo = `${is30 ? 'GOI30K' : 'GOI15K'} L${gradeShort}${uname}`;

  document.getElementById('checkoutModalTitle').textContent = is30
    ? `Gói ${grade} + Tài Liệu Ngoài (${formatVnd(amount)} / 2 tháng)`
    : `Gói Nhận File ${grade} (${formatVnd(amount)} / 2 tháng)`;

  const accName = s.accountName || 'PHAN THANH TUAN';
  const accNo = (s.accountNo || '').trim();
  const qrSrc = s.qrImageUrl || '/payment-qr.jpg';
  const zaloPhone = s.zaloPhone || '0383034255';
  const zaloUrl = s.zaloUrl || `https://zalo.me/${zaloPhone.replace(/\D+/g, '')}`;

  document.getElementById('vietQrImg').src = qrSrc;
  document.getElementById('btnDownloadQrImg').href = qrSrc;
  document.getElementById('checkoutZaloBtn').href = zaloUrl;
  document.getElementById('checkoutZaloPhone').textContent = zaloPhone;

  document.getElementById('qrBankName').textContent = s.bankName || 'QR Đa Năng (50+ Ngân hàng & ZaloPay)';
  document.getElementById('qrAccName').textContent = accName;
  const accNoRow = document.getElementById('qrAccNoRow');
  if (accNo) {
    document.getElementById('qrAccNo').textContent = accNo;
    accNoRow.classList.remove('hidden');
    accNoRow.classList.add('flex');
  } else {
    accNoRow.classList.add('hidden');
    accNoRow.classList.remove('flex');
  }
  document.getElementById('qrAmount').textContent = formatVnd(amount);
  document.getElementById('qrAmount').dataset.rawAmount = String(amount);
  document.getElementById('qrMemo').textContent = memo;
}

function closeCheckoutModal() {
  hideModal('checkoutModal');
}

async function redeemCodeIntoAccount(rawCode, errorElement = null, inputEl = null) {
  const code = String(rawCode || '').replace(/[\s]+/g, '').toUpperCase();
  if (!code) {
    if (errorElement) showInlineError(errorElement, [inputEl], 'Vui lòng nhập mã kích hoạt gói');
    return false;
  }
  clearInlineError(errorElement, [inputEl]);

  const res = await fetch('/api/subscriptions/activate', {
    method: 'POST',
    headers: authHeaders({ 'content-type': 'application/json' }),
    body: JSON.stringify({ code })
  });
  const out = await res.json();
  if (!out.ok) {
    if (errorElement) {
      showInlineError(errorElement, [inputEl], out.error || 'Mã kích hoạt chưa chính xác');
    } else {
      showToast(out.error || 'Mã kích hoạt chưa chính xác');
    }
    return false;
  }

  await loadBootstrap();
  showToast(`Đã kích hoạt ${out.subscription.planName} (${out.subscription.grade}) vào tài khoản!`);
  closeCheckoutModal();
  if (!document.getElementById('accountModal').classList.contains('hidden')) {
    renderAccountModalContent();
  }

  if (pendingTriggerDeck) {
    const target = state.decks.find((d) => d.id === pendingTriggerDeck.id);
    pendingTriggerDeck = null;
    if (target && canCurrentUserAccessDeck(target)) {
      openPlayerModal(target);
    }
  }
  return true;
}

// --- ADMIN STUDIO ---
async function openAdminModal() {
  if (!state.currentUser || state.currentUser.role !== 'admin') {
    openAuthModal('login', 'Đăng nhập bằng Tài khoản Admin để mở Bảng Quản Trị.');
    return;
  }
  const ok = await refreshAdminDashboard();
  if (!ok) {
    openAuthModal('login', 'Phiên Admin đã hết hạn — vui lòng đăng nhập lại.');
    return;
  }
  showModal('adminModal', 'btnCloseAdmin');
}

function closeAdminModal() {
  hideModal('adminModal');
}

async function adminFetch(url, options = {}) {
  const headers = authHeaders(options.headers || {});
  if (options.body && !headers['content-type']) {
    headers['content-type'] = 'application/json';
  }
  return fetch(url, { ...options, headers });
}

async function refreshAdminDashboard() {
  const res = await adminFetch('/api/admin/dashboard');
  if (!res.ok) return false;
  const data = await res.json();
  if (!data.ok) return false;
  state.adminDashboard = data;
  renderAdminDashboard();
  return true;
}

function switchAdminTab(tabName) {
  document.querySelectorAll('.admin-tab').forEach((btn) => {
    btn.setAttribute('aria-pressed', btn.dataset.tab === tabName ? 'true' : 'false');
  });
  document.querySelectorAll('.admin-panel').forEach((panel) => {
    panel.classList.toggle('hidden', panel.id !== `admPanel_${tabName}`);
  });
}

function renderAdminDashboard() {
  const d = state.adminDashboard;
  if (!d) return;

  document.getElementById('admKpiRevenue').textContent = formatVnd(d.stats.totalRevenue || 0);
  document.getElementById('admKpiPending').textContent = d.stats.pendingOrders;
  document.getElementById('admKpiUsers').textContent = `${d.stats.subscribedUsers} / ${d.stats.totalUsers}`;
  document.getElementById('admKpiLocked').textContent = d.stats.lockedUsersCount || 0;
  document.getElementById('admKpiDecksSplit').textContent = `${d.stats.classDecks} / ${d.stats.extraDecks}`;
  document.getElementById('admTabDeckCount').textContent = d.decks.length;
  document.getElementById('admTabOrderBadge').textContent = d.stats.pendingOrders;
  document.getElementById('admTabLockedBadge').textContent = d.stats.lockedUsersCount || 0;
  document.getElementById('secMaxDevicesSelect').value = String(d.settings.maxDevicesPerAccount ?? 2);

  const ordersWrap = document.getElementById('admOrdersList');
  ordersWrap.innerHTML =
    d.orders.length === 0
      ? '<div class="bg-subtle p-4 rounded-xl border border-hairline text-xs text-tertiary">Chưa có đơn mua gói mới.</div>'
      : d.orders
          .map(
            (o) => `
          <div class="bg-subtle p-4 rounded-2xl border border-hairline space-y-2">
            <div class="flex items-center justify-between gap-2">
              <strong class="text-xs sm:text-sm">${escapeHtml(o.buyerName)} ${o.username ? `<span class="text-slate-600 dark:text-slate-300 font-mono-num">(@${escapeHtml(o.username)})</span>` : ''}</strong>
              <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${o.status === 'approved' ? 'badge-jade' : 'badge-indigo'}">
                ${o.status === 'approved' ? 'Đã kích hoạt TK' : 'Chờ duyệt'}
              </span>
            </div>
            <div class="text-xs text-secondary">${escapeHtml(o.planTitle)} · <strong class="font-mono-num text-emerald-700 dark:text-emerald-400">${formatVnd(o.amount)}</strong></div>
            <div class="text-xs text-tertiary font-mono-num">Zalo/LH: ${escapeHtml(o.buyerContact)} · CK: ${escapeHtml(o.transferNote || '--')}</div>
            ${
              o.status === 'approved'
                ? `<div class="text-xs text-emerald-700 dark:text-emerald-400 font-semibold">Tài khoản học viên đã mở gói tự động 60 ngày.</div>`
                : `<button type="button" class="btn-approve-order btn-ui btn-harmonious !px-3 text-xs w-full" data-id="${o.id}">Duyệt &amp; Kích Hoạt Tài Khoản Ngay</button>`
            }
          </div>`
          )
          .join('');

  ordersWrap.querySelectorAll('.btn-approve-order').forEach((b) => {
    b.addEventListener('click', () =>
      withBusyButton(b, 'Đang kích hoạt...', async () => {
        const res = await adminFetch(`/api/admin/orders/${b.dataset.id}/approve`, { method: 'POST' });
        const out = await res.json();
        if (out.ok) {
          showToast('Đã duyệt đơn & kích hoạt gói 2 tháng trực tiếp vào tài khoản học viên!');
          await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
        }
      })
    );
  });

  const usersWrap = document.getElementById('admUsersList');
  const maxDevsAllowed = Number(d.settings.maxDevicesPerAccount ?? 2);
  const studentUsers = (d.users || []).filter((u) => u.role !== 'admin');
  usersWrap.innerHTML =
    studentUsers.length === 0
      ? '<div class="bg-subtle p-4 rounded-xl border border-hairline text-xs text-tertiary">Chưa có tài khoản học viên nào đăng ký.</div>'
      : studentUsers
          .map((u) => {
            const subsHtml =
              u.activeSubscriptions && u.activeSubscriptions.length > 0
                ? u.activeSubscriptions
                    .map(
                      (s) =>
                        `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold badge-jade">
                          <span>${escapeHtml(s.grade)}${s.includesExtra ? ' + Ngoài (30k)' : ' (15k)'} · còn ${s.remainingDays}d</span>
                          <button type="button" class="btn-revoke-sub w-5 h-5 rounded-full hover:bg-red-500/20 text-red-700 dark:text-red-300 font-bold inline-flex items-center justify-center cursor-pointer" data-uid="${u.id}" data-uname="${escapeHtml(u.username)}" data-sid="${s.id}" aria-label="Thu hồi gói của ${escapeHtml(u.username)}">×</button>
                        </span>`
                    )
                    .join(' ')
                : '<span class="text-xs text-tertiary">Chưa có gói</span>';

            const devChips = (u.devices || [])
              .map((dv) => `<span class="px-2 py-0.5 rounded-md text-[11px] badge-stone font-mono-num">${escapeHtml(dv.label)}</span>`)
              .join(' ');

            const lockBadge = u.locked
              ? `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-red-600 text-white">ĐÃ KHÓA (${u.deviceCount}/${maxDevsAllowed} TB)</span>`
              : `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold badge-indigo font-mono-num">${u.deviceCount || 0}/${maxDevsAllowed} thiết bị</span>`;

            const lockActionBtn = u.locked
              ? `<button type="button" class="btn-unlock-user btn-ui btn-quiet !min-h-[38px] !px-3 text-xs text-emerald-700 dark:text-emerald-400 font-bold" data-uid="${u.id}">Mở khóa &amp; Reset TB</button>`
              : `<button type="button" class="btn-lock-user btn-ui btn-danger !min-h-[38px] !px-3 text-xs" data-uid="${u.id}" data-uname="${escapeHtml(u.username)}">Khóa TK</button>`;

            return `
              <div class="bg-subtle p-4 rounded-2xl border ${u.locked ? 'border-red-500/60' : 'border-hairline'} space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex flex-wrap items-center gap-2">
                    <button type="button" class="btn-edit-user inline-flex flex-wrap items-center gap-2 text-left rounded-lg px-1.5 py-1 -mx-1.5 hover:bg-slate-500/10 transition-colors cursor-pointer group" data-uid="${u.id}" data-uname="${escapeHtml(u.username)}" data-dname="${escapeHtml(u.displayName || '')}" title="Bấm để đổi tài khoản / mật khẩu" aria-label="Đổi tài khoản hoặc mật khẩu của ${escapeHtml(u.displayName)} (${escapeHtml(u.username)})">
                      <strong class="text-sm group-hover:underline">${escapeHtml(u.displayName)}</strong>
                      <span class="text-xs font-mono-num text-slate-600 dark:text-slate-300 group-hover:underline">@${escapeHtml(u.username)}</span>
                    </button>
                    ${lockBadge}
                  </div>
                  <select class="adm-user-grade input-ui !w-auto !min-h-[38px] !py-1.5 !px-3 text-xs" aria-label="Chọn khối lớp cho ${escapeHtml(u.username)}" data-uid="${u.id}">
                    <option value="Lớp 10" ${u.defaultGrade === 'Lớp 10' ? 'selected' : ''}>Lớp 10</option>
                    <option value="Lớp 11" ${u.defaultGrade === 'Lớp 11' ? 'selected' : ''}>Lớp 11</option>
                    <option value="Lớp 12" ${u.defaultGrade === 'Lớp 12' ? 'selected' : ''}>Lớp 12</option>
                  </select>
                </div>
                ${u.locked && u.lockReason ? `<div class="text-xs font-semibold text-red-600 dark:text-red-400">${escapeHtml(u.lockReason)}</div>` : ''}
                ${devChips ? `<div class="flex flex-wrap items-center gap-1.5">${devChips}</div>` : ''}
                <div class="flex flex-wrap items-center gap-1.5">${subsHtml}</div>
                <div class="flex flex-wrap items-center gap-2 pt-1">
                  <button type="button" class="btn-grant-user btn-ui btn-indigo !min-h-[38px] !px-3 text-xs" data-uid="${u.id}" data-plan="plan_15k">
                    + Gói 15k (2 tháng)
                  </button>
                  <button type="button" class="btn-grant-user btn-ui btn-harmonious !min-h-[38px] !px-3 text-xs" data-uid="${u.id}" data-plan="plan_30k">
                    + Gói 30k + Ngoài
                  </button>
                  ${lockActionBtn}
                </div>
              </div>`;
          })
          .join('');

  usersWrap.querySelectorAll('.btn-grant-user').forEach((b) => {
    b.addEventListener('click', () =>
      withBusyButton(b, 'Đang cấp gói...', async () => {
        const uid = b.dataset.uid;
        const gradeEl = usersWrap.querySelector(`.adm-user-grade[data-uid="${uid}"]`);
        const grade = gradeEl ? gradeEl.value : 'Lớp 11';
        const res = await adminFetch(`/api/admin/users/${uid}/grant`, {
          method: 'POST',
          body: JSON.stringify({ planId: b.dataset.plan, grade })
        });
        const out = await res.json();
        if (out.ok) {
          showToast(`Đã kích hoạt ${out.subscription.planName} (${grade}) cho @${out.user.username}`);
          await refreshAdminDashboard();
        }
      })
    );
  });

  usersWrap.querySelectorAll('.btn-revoke-sub').forEach((b) => {
    b.addEventListener('click', async () => {
      const confirmed = await askConfirm({
        title: 'Thu hồi gói học tập?',
        description: `Bạn có chắc muốn thu hồi gói đang hoạt động trên tài khoản @${b.dataset.uname}?`,
        confirmLabel: 'Thu hồi gói'
      });
      if (!confirmed) return;
      await adminFetch(`/api/admin/users/${b.dataset.uid}/subscriptions/${b.dataset.sid}`, { method: 'DELETE' });
      showToast('Đã thu hồi gói khỏi tài khoản học viên');
      await refreshAdminDashboard();
    });
  });

  usersWrap.querySelectorAll('.btn-lock-user').forEach((b) => {
    b.addEventListener('click', async () => {
      const confirmed = await askConfirm({
        title: 'Khóa tài khoản học viên?',
        description: `Tài khoản @${b.dataset.uname} sẽ bị khóa ngay lập tức và không thể đăng nhập hoặc mở tài liệu trên mọi thiết bị.`,
        confirmLabel: 'Khóa tài khoản'
      });
      if (!confirmed) return;
      await adminFetch(`/api/admin/users/${b.dataset.uid}/lock`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Khóa bởi Quản trị viên do phát hiện chia sẻ tài khoản' })
      });
      showToast(`Đã khóa tài khoản @${b.dataset.uname}`);
      await refreshAdminDashboard();
    });
  });

  usersWrap.querySelectorAll('.btn-edit-user').forEach((b) => {
    b.addEventListener('click', () => {
      document.getElementById('editUserId').value = b.dataset.uid;
      document.getElementById('editUserUsername').value = b.dataset.uname || '';
      document.getElementById('editUserDisplayName').value = b.dataset.dname || '';
      document.getElementById('editUserPassword').value = '';
      document.getElementById('editUserModalMeta').textContent = `Đang chỉnh sửa: @${b.dataset.uname}`;
      clearInlineError(document.getElementById('editUserErrorMsg'), [
        document.getElementById('editUserUsername'),
        document.getElementById('editUserPassword')
      ]);
      showModal('editUserModal', 'editUserUsername');
    });
  });

  usersWrap.querySelectorAll('.btn-unlock-user').forEach((b) => {
    b.addEventListener('click', () =>
      withBusyButton(b, 'Đang mở khóa...', async () => {
        await adminFetch(`/api/admin/users/${b.dataset.uid}/unlock`, {
          method: 'POST',
          body: JSON.stringify({ resetDevices: true })
        });
        showToast('Đã mở khóa tài khoản & làm mới danh sách thiết bị');
        await refreshAdminDashboard();
      })
    );
  });

  // Render Tab 2: Anti-Sharing Security Panel (Locked & High-Device Accounts + Audit Logs)
  const lockedWrap = document.getElementById('admLockedUsersList');
  const flaggedUsers = studentUsers.filter((u) => u.locked || (u.deviceCount || 0) >= maxDevsAllowed);
  lockedWrap.innerHTML =
    flaggedUsers.length === 0
      ? '<div class="bg-subtle p-4 rounded-xl border border-hairline text-xs text-tertiary">Chưa có tài khoản nào bị khóa hoặc chạm ngưỡng thiết bị.</div>'
      : flaggedUsers
          .map(
            (u) => `
          <div class="bg-subtle p-4 rounded-2xl border ${u.locked ? 'border-red-500/60' : 'border-hairline'} space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <strong class="text-sm">${escapeHtml(u.displayName)}</strong>
                <span class="text-xs font-mono-num text-slate-600 dark:text-slate-300">@${escapeHtml(u.username)}</span>
              </div>
              <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${u.locked ? 'bg-red-600 text-white' : 'badge-sky'}">
                ${u.locked ? 'ĐANG BỊ KHÓA' : `Chạm ngưỡng ${u.deviceCount}/${maxDevsAllowed} TB`}
              </span>
            </div>
            ${u.lockReason ? `<div class="text-xs text-red-600 dark:text-red-400 font-semibold">${escapeHtml(u.lockReason)}</div>` : ''}
            <div class="text-xs text-secondary font-mono-num">
              Thiết bị: ${(u.devices || []).map((dv) => `${escapeHtml(dv.label)} (${escapeHtml(dv.ip)})`).join(' · ') || 'Chưa ghi nhận'}
            </div>
            <div class="pt-1 flex justify-end">
              ${
                u.locked
                  ? `<button type="button" class="btn-sec-unlock btn-ui btn-harmonious !min-h-[36px] !px-3.5 text-xs" data-uid="${u.id}">Mở khóa &amp; Reset thiết bị</button>`
                  : `<button type="button" class="btn-sec-lock btn-ui btn-danger !min-h-[36px] !px-3.5 text-xs" data-uid="${u.id}" data-uname="${escapeHtml(u.username)}">Khóa ngay</button>`
              }
            </div>
          </div>`
          )
          .join('');

  lockedWrap.querySelectorAll('.btn-sec-unlock').forEach((b) => {
    b.addEventListener('click', () =>
      withBusyButton(b, 'Đang mở...', async () => {
        await adminFetch(`/api/admin/users/${b.dataset.uid}/unlock`, {
          method: 'POST',
          body: JSON.stringify({ resetDevices: true })
        });
        showToast('Đã mở khóa & xóa thiết bị cũ');
        await refreshAdminDashboard();
      })
    );
  });

  lockedWrap.querySelectorAll('.btn-sec-lock').forEach((b) => {
    b.addEventListener('click', async () => {
      const confirmed = await askConfirm({
        title: 'Khóa tài khoản đáng ngờ?',
        description: `Xác nhận khóa tài khoản @${b.dataset.uname}?`,
        confirmLabel: 'Khóa ngay'
      });
      if (!confirmed) return;
      await adminFetch(`/api/admin/users/${b.dataset.uid}/lock`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Khóa từ bảng Quét Chống Dùng Chung' })
      });
      showToast(`Đã khóa @${b.dataset.uname}`);
      await refreshAdminDashboard();
    });
  });

  const logsWrap = document.getElementById('admSecurityLogsList');
  const logs = d.securityLogs || [];
  logsWrap.innerHTML =
    logs.length === 0
      ? '<div class="bg-subtle p-4 rounded-xl border border-hairline text-xs text-tertiary">Chưa phát sinh sự kiện khóa tự động nào.</div>'
      : logs
          .map(
            (lg) => `
          <div class="bg-subtle p-3.5 rounded-xl border border-hairline text-xs space-y-1">
            <div class="flex items-center justify-between gap-2">
              <strong class="font-mono-num">@${escapeHtml(lg.username || '')}</strong>
              <span class="text-tertiary font-mono-num">${formatDateVi(lg.createdAt)}</span>
            </div>
            <div class="${lg.type === 'admin_unlock' ? 'text-emerald-700 dark:text-emerald-400' : lg.type === 'admin_edit_credentials' ? 'text-slate-600 dark:text-slate-300' : 'text-red-600 dark:text-red-400'} font-semibold">${escapeHtml(lg.reason)}</div>
            ${lg.devicesSummary?.length ? `<div class="text-tertiary font-mono-num">${escapeHtml(lg.devicesSummary.join(' · '))}</div>` : ''}
          </div>`
          )
          .join('');

  // Render Admin-Only Private Activation Codes
  const codes = d.subscriptionCodes || [];
  const codesBadge = document.getElementById('admCodesCountBadge');
  if (codesBadge) codesBadge.textContent = `${codes.length} mã`;
  const codesWrap = document.getElementById('admCodesList');
  if (codesWrap) {
    codesWrap.innerHTML =
      codes.length === 0
        ? '<div class="md:col-span-2 bg-subtle p-4 rounded-xl border border-hairline text-xs text-tertiary">Chưa có mã kích hoạt riêng nào. Bấm "Tạo mã ngẫu nhiên" phía trên khi bạn muốn cấp mã cho học viên.</div>'
        : codes
            .map((c) => {
              const used = Number(c.usedDevices || 0);
              const max = Number(c.maxDevices || 1);
              const exhausted = used >= max;
              const usedByLine = Array.isArray(c.usedBy) && c.usedBy.length > 0 ? ` · Đã dùng bởi: ${c.usedBy.map((u) => `@${escapeHtml(u)}`).join(', ')}` : '';
              return `
                <div class="bg-subtle p-3.5 rounded-2xl border border-hairline flex flex-wrap items-center justify-between gap-2.5 text-xs">
                  <div class="space-y-1 min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                      <code class="font-mono-num font-bold text-sm text-slate-600 dark:text-slate-300">${escapeHtml(c.code)}</code>
                      <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${exhausted ? 'badge-stone' : 'badge-jade'} font-mono-num">${used}/${max} lượt</span>
                    </div>
                    <div class="text-secondary">${escapeHtml(c.grade)}${c.includesExtra ? ' + Ngoài (30k)' : ' (15k)'}${c.note ? ` · ${escapeHtml(c.note)}` : ''}${usedByLine}</div>
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" class="btn-copy-code btn-ui btn-quiet !min-h-[36px] !px-3 text-xs" data-code="${escapeHtml(c.code)}">Sao chép</button>
                    <button type="button" class="btn-del-code btn-ui btn-danger !min-h-[36px] !px-3 text-xs" data-code="${escapeHtml(c.code)}">Xóa</button>
                  </div>
                </div>`;
            })
            .join('');

    codesWrap.querySelectorAll('.btn-copy-code').forEach((b) => {
      b.addEventListener('click', () => {
        copyTextWithButtonFeedback(b.dataset.code, b, `Đã sao chép mã: ${b.dataset.code}`);
      });
    });

    codesWrap.querySelectorAll('.btn-del-code').forEach((b) => {
      b.addEventListener('click', async () => {
        const confirmed = await askConfirm({
          title: 'Xóa mã kích hoạt?',
          description: `Mã "${b.dataset.code}" sẽ bị vô hiệu hóa ngay lập tức và không thể dùng được nữa.`,
          confirmLabel: 'Xóa mã'
        });
        if (!confirmed) return;
        await adminFetch(`/api/admin/subscriptions/${encodeURIComponent(b.dataset.code)}`, { method: 'DELETE' });
        showToast(`Đã xóa mã ${b.dataset.code}`);
        await refreshAdminDashboard();
      });
    });
  }

  const decksWrap = document.getElementById('admDecksList');
  decksWrap.innerHTML = d.decks
    .map((dk) => {
      const isExtra = dk.category === 'extra';
      return `
        <div class="bg-subtle p-4 rounded-2xl border border-hairline flex flex-col md:flex-row md:items-center justify-between gap-3.5">
          <div class="space-y-1 min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${isExtra ? 'badge-violet' : 'badge-indigo'}">
                ${isExtra ? 'Tài liệu ngoài · Chỉ Gói 30k' : 'Tài liệu theo lớp · Gói 15k & 30k'}
              </span>
              <span class="text-xs font-medium text-secondary">${escapeHtml(dk.subject)} · ${escapeHtml(dk.grade)}</span>
            </div>
            <div class="font-semibold text-sm sm:text-base truncate">${escapeHtml(dk.title)}</div>
            <div class="text-xs text-tertiary font-mono-num">${dk.totalQuestions} câu · ${dk.views || 0} lượt mở học</div>
          </div>

          <div class="flex flex-wrap items-center gap-2 shrink-0">
            <button type="button" class="btn-switch-cat btn-ui btn-quiet !min-h-[38px] !px-3.5 text-xs" data-id="${dk.id}" data-cat="${dk.category}">
              ${isExtra ? 'Chuyển sang Theo lớp' : 'Chuyển sang Tài liệu ngoài'}
            </button>
            <button type="button" class="btn-delete-deck btn-ui btn-danger !min-h-[38px] !px-3.5 text-xs" data-id="${dk.id}" data-title="${escapeHtml(dk.title)}">
              Xóa
            </button>
          </div>
        </div>`;
    })
    .join('');

  decksWrap.querySelectorAll('.btn-switch-cat').forEach((b) => {
    b.addEventListener('click', () =>
      withBusyButton(b, 'Đang lưu...', async () => {
        const nextCat = b.dataset.cat === 'extra' ? 'class' : 'extra';
        await adminFetch(`/api/admin/decks/${b.dataset.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ category: nextCat })
        });
        showToast('Đã cập nhật phân loại tài liệu');
        clearClientDeckCaches();
        await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
      })
    );
  });

  decksWrap.querySelectorAll('.btn-delete-deck').forEach((b) => {
    b.addEventListener('click', async () => {
      const confirmed = await askConfirm({
        title: 'Xóa tài liệu khỏi thư viện?',
        description: `Tài liệu "${b.dataset.title}" sẽ bị gỡ vĩnh viễn khỏi thư viện. Thao tác này không thể hoàn tác.`,
        confirmLabel: 'Xóa vĩnh viễn'
      });
      if (!confirmed) return;
      await adminFetch(`/api/admin/decks/${b.dataset.id}`, { method: 'DELETE' });
      clearClientDeckCaches();
      showToast('Đã xóa tài liệu khỏi thư viện');
      await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
    });
  });

  const s = d.settings;
  document.getElementById('setBankName').value = s.bankName || 'QR Đa Năng (50+ Ngân hàng & ZaloPay)';
  document.getElementById('setAccountNo').value = s.accountNo || '';
  document.getElementById('setAccountName').value = s.accountName || 'PHAN THANH TUAN';
  document.getElementById('setZaloPhone').value = s.zaloPhone || '0383034255';
  document.getElementById('setPlanClassPrice').value = s.planClassPrice ?? 15000;
  document.getElementById('setPlanExtraPrice').value = s.planExtraPrice ?? 30000;
  document.getElementById('setPlanDurationDays').value = s.planDurationDays ?? 60;
  document.getElementById('setZaloUrl').value = s.zaloUrl || 'https://zalo.me/0383034255';
  document.getElementById('setShopName').value = s.shopName || 'ĐềCươngPro';
  document.getElementById('setShopTagline').value = s.shopTagline || '';
  document.getElementById('setAdminPassword').value = '';

  const geminiInput = document.getElementById('setGeminiApiKey');
  const geminiStatus = document.getElementById('admGeminiStatus');
  const btnClearGemini = document.getElementById('btnClearGeminiKey');
  if (geminiInput) geminiInput.value = '';
  if (geminiStatus) {
    if (s.geminiKeySource === 'env') {
      geminiStatus.textContent = 'Đang dùng biến GEMINI_API_KEY (Render/Env)';
      geminiStatus.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold badge-jade';
    } else if (s.geminiConfigured) {
      geminiStatus.textContent = 'Đã gắn key (Lưu trong DB)';
      geminiStatus.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold badge-jade';
    } else {
      geminiStatus.textContent = 'Chưa gắn key';
      geminiStatus.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold badge-stone';
    }
  }
  if (btnClearGemini) {
    btnClearGemini.classList.toggle('hidden', s.geminiKeySource !== 'settings');
  }
}

// --- HTML UPLOAD AUTO-ANALYZE ---
async function handleSelectedHtmlFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => /\.html?$/i.test(f.name));
  if (!files.length) {
    showToast('Vui lòng chọn file có đuôi .html');
    return;
  }

  const readItems = [];
  for (const file of files) {
    readItems.push({ filename: file.name, htmlContent: await file.text() });
  }
  state.stagedFiles = readItems;

  const first = readItems[0];
  const res = await adminFetch('/api/admin/analyze', {
    method: 'POST',
    body: JSON.stringify(first)
  });
  const out = await res.json();
  if (!out.ok) {
    showToast(out.error || 'Không đọc được file HTML');
    return;
  }

  const m = out.meta;
  document.getElementById('upTitle').value = m.title;
  document.getElementById('upSubtitle').value = m.subtitle;
  document.getElementById('upSubject').value = m.subject;
  if (['Lớp 10', 'Lớp 11', 'Lớp 12'].includes(m.grade)) {
    document.getElementById('upGrade').value = m.grade;
  }

  const banner = document.getElementById('analyzedFileBanner');
  banner.classList.remove('hidden');
  banner.textContent =
    readItems.length === 1
      ? `Đã phân tích "${first.filename}": ${m.mcqCount} Trắc nghiệm · ${m.tfCount} Đúng/Sai · ${m.essayCount} Tự luận.`
      : `Đã chọn ${readItems.length} file HTML sẵn sàng đăng hàng loạt.`;
}

// --- EVENT WIRING ---
function bindEvents() {
  // Password Visibility Toggles
  document.querySelectorAll('.btn-pw-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.target);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-pressed', show ? 'true' : 'false');
      btn.setAttribute('aria-label', show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
      btn.querySelector('.icon-eye')?.classList.toggle('hidden', show);
      btn.querySelector('.icon-eye-off')?.classList.toggle('hidden', !show);
    });
  });

  // Confirm & Locked Alert & Edit User Dialog Buttons
  document.getElementById('btnConfirmCancel').addEventListener('click', () => resolveConfirm(false));
  document.getElementById('btnConfirmAccept').addEventListener('click', () => resolveConfirm(true));
  document.getElementById('btnCloseLockedAlert').addEventListener('click', () => hideModal('lockedAlertModal'));
  document.getElementById('btnCloseEditUser').addEventListener('click', () => hideModal('editUserModal'));
  document.getElementById('btnCancelEditUser').addEventListener('click', () => hideModal('editUserModal'));

  ['editUserUsername', 'editUserPassword'].forEach((id) => {
    document.getElementById(id).addEventListener('input', () => {
      clearInlineError(document.getElementById('editUserErrorMsg'), [
        document.getElementById('editUserUsername'),
        document.getElementById('editUserPassword')
      ]);
    });
  });

  document.getElementById('editUserForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const uid = document.getElementById('editUserId').value;
    const uEl = document.getElementById('editUserUsername');
    const dEl = document.getElementById('editUserDisplayName');
    const pEl = document.getElementById('editUserPassword');
    const errEl = document.getElementById('editUserErrorMsg');

    const username = uEl.value.trim();
    const displayName = dEl.value.trim();
    const password = pEl.value;

    if (username.length < 3) {
      showInlineError(errEl, [uEl], 'Tên đăng nhập cần tối thiểu 3 ký tự');
      uEl.focus();
      return;
    }
    if (password && password.length < 4) {
      showInlineError(errEl, [pEl], 'Mật khẩu mới cần tối thiểu 4 ký tự (hoặc để trống)');
      pEl.focus();
      return;
    }

    withBusyButton(document.getElementById('btnSubmitEditUser'), 'Đang lưu...', async () => {
      const payload = { username, displayName };
      if (password) payload.password = password;
      const res = await adminFetch(`/api/admin/users/${encodeURIComponent(uid)}/credentials`, {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      const out = await res.json();
      if (!out.ok) {
        showInlineError(errEl, [uEl, password ? pEl : null], out.error || 'Không thể cập nhật tài khoản');
        return;
      }
      hideModal('editUserModal');
      showToast(`Đã cập nhật tài khoản @${out.user.username}${password ? ' và mật khẩu mới' : ''}!`);
      await refreshAdminDashboard();
    });
  });

  // Backdrop click dismissal on eligible modals
  document.querySelectorAll('.modal-layer[data-backdrop-dismiss="true"]').forEach((layer) => {
    layer.addEventListener('mousedown', (e) => {
      if (e.target === layer) {
        if (layer.id === 'confirmModal') resolveConfirm(false);
        else hideModal(layer.id);
      }
    });
  });

  // Grade Selector
  document.querySelectorAll('.plan-grade-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedPlanGrade = btn.dataset.grade;
      document.querySelectorAll('.plan-grade-btn').forEach((b) => {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
      syncSlidingIndicator(btn.closest('.segmented-wrap'));
      renderHeaderAndPlans();
    });
  });

  document.getElementById('btnSelectPlan15').addEventListener('click', () => {
    requestPlanPurchase({ planId: 'plan_15k', grade: state.selectedPlanGrade });
  });
  document.getElementById('btnSelectPlan30').addEventListener('click', () => {
    requestPlanPurchase({ planId: 'plan_30k', grade: state.selectedPlanGrade });
  });

  // Auth Modal triggers & immediate error clearing on input
  document.getElementById('btnOpenLogin').addEventListener('click', () => {
    state.pendingCheckout = null;
    openAuthModal('login');
  });
  document.getElementById('btnOpenRegister').addEventListener('click', () => {
    state.pendingCheckout = null;
    openAuthModal('register');
  });
  document.getElementById('btnFooterLogin').addEventListener('click', () => {
    if (state.currentUser?.role === 'admin') openAdminModal();
    else if (state.currentUser) openAccountModal();
    else openAuthModal('login');
  });
  document.getElementById('btnCloseAuth').addEventListener('click', closeAuthModal);
  document.getElementById('tabAuthLogin').addEventListener('click', () => switchAuthTab('login'));
  document.getElementById('tabAuthRegister').addEventListener('click', () => switchAuthTab('register'));

  ['loginUsername', 'loginPassword'].forEach((id) => {
    document.getElementById(id).addEventListener('input', () => {
      clearInlineError(document.getElementById('loginErrorMsg'), [
        document.getElementById('loginUsername'),
        document.getElementById('loginPassword')
      ]);
    });
  });
  ['regDisplayName', 'regUsername', 'regPassword'].forEach((id) => {
    document.getElementById(id).addEventListener('input', () => {
      clearInlineError(document.getElementById('regErrorMsg'), [
        document.getElementById('regDisplayName'),
        document.getElementById('regUsername'),
        document.getElementById('regPassword')
      ]);
    });
  });

  // Login Submit
  document.getElementById('loginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const uEl = document.getElementById('loginUsername');
    const pEl = document.getElementById('loginPassword');
    const errEl = document.getElementById('loginErrorMsg');
    const username = uEl.value.trim();
    const password = pEl.value;

    if (!username || !password) {
      showInlineError(errEl, [!username ? uEl : null, !password ? pEl : null], 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu');
      (!username ? uEl : pEl).focus();
      return;
    }

    withBusyButton(document.getElementById('btnSubmitLogin'), 'Đang đăng nhập...', async () => {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: authHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ username, password })
      });
      const out = await res.json();
      if (!out.ok) {
        if (out.locked) {
          closeAuthModal();
          showLockedAccountModal(out.error);
          return;
        }
        showInlineError(errEl, [uEl, pEl], out.error || 'Sai tên đăng nhập hoặc mật khẩu');
        return;
      }

      setSession(out.authToken, out.user);
      e.target.reset();
      closeAuthModal();
      await loadBootstrap();
      showToast(`Xin chào ${out.user.displayName}!`);

      if (out.user.role === 'admin' && !state.pendingCheckout) {
        openAdminModal();
      } else if (state.pendingCheckout) {
        const next = state.pendingCheckout;
        state.pendingCheckout = null;
        openCheckoutModal(next);
      }
    });
  });

  // Register Submit
  document.getElementById('registerForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const nameEl = document.getElementById('regDisplayName');
    const uEl = document.getElementById('regUsername');
    const pEl = document.getElementById('regPassword');
    const errEl = document.getElementById('regErrorMsg');

    const displayName = nameEl.value.trim();
    const username = uEl.value.replace(/\s+/g, '').toLowerCase();
    const password = pEl.value;

    if (!displayName || username.length < 3 || password.length < 4) {
      showInlineError(
        errEl,
        [!displayName ? nameEl : null, username.length < 3 ? uEl : null, password.length < 4 ? pEl : null],
        'Vui lòng nhập Họ tên, Tên đăng nhập (>= 3 ký tự) và Mật khẩu (>= 4 ký tự)'
      );
      return;
    }

    withBusyButton(document.getElementById('btnSubmitRegister'), 'Đang tạo tài khoản...', async () => {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: authHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          displayName,
          username,
          defaultGrade: document.getElementById('regGrade').value,
          password
        })
      });
      const out = await res.json();
      if (!out.ok) {
        showInlineError(errEl, [uEl], out.error || 'Không thể tạo tài khoản');
        return;
      }

      setSession(out.authToken, out.user);
      e.target.reset();
      closeAuthModal();
      await loadBootstrap();
      showToast(`Đã tạo tài khoản @${out.user.username} thành công!`);

      if (state.pendingCheckout) {
        const next = state.pendingCheckout;
        state.pendingCheckout = null;
        openCheckoutModal(next);
      }
    });
  });

  // Account Profile Modal
  document.getElementById('btnOpenAccount').addEventListener('click', openAccountModal);
  document.getElementById('activeSubBadge').addEventListener('click', () => {
    if (state.currentUser?.role === 'admin') openAdminModal();
    else openAccountModal();
  });
  document.getElementById('btnCloseAccount').addEventListener('click', closeAccountModal);
  document.getElementById('btnRefreshAccountStatus').addEventListener('click', async () => {
    await loadBootstrap();
    renderAccountModalContent();
    showToast('Đã cập nhật trạng thái gói mới nhất trên tài khoản');
  });
  document.getElementById('btnLogoutUser').addEventListener('click', async () => {
    setSession('', null);
    state.myOrders = [];
    closeAccountModal();
    await loadBootstrap();
    showToast('Đã đăng xuất tài khoản');
  });
  document.getElementById('accRedeemCodeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('accRedeemInput');
    withBusyButton(document.getElementById('btnSubmitAccRedeem'), 'Đang kích hoạt...', async () => {
      const ok = await redeemCodeIntoAccount(input.value);
      if (ok) input.value = '';
    });
  });

  // Search Input + Clear Button
  const searchInput = document.getElementById('searchInput');
  const btnClearSearch = document.getElementById('btnClearSearch');
  let searchRafId = 0;
  searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    btnClearSearch.classList.toggle('hidden', !state.searchQuery);
    btnClearSearch.classList.toggle('inline-flex', Boolean(state.searchQuery));
    if (searchRafId) cancelAnimationFrame(searchRafId);
    searchRafId = requestAnimationFrame(() => {
      searchRafId = 0;
      renderDecksGrid();
    });
  });
  btnClearSearch.addEventListener('click', () => {
    searchInput.value = '';
    state.searchQuery = '';
    btnClearSearch.classList.add('hidden');
    btnClearSearch.classList.remove('inline-flex');
    renderDecksGrid();
    searchInput.focus();
  });

  document.querySelectorAll('.cat-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.filterCategory === btn.dataset.cat) return;
      state.filterCategory = btn.dataset.cat;
      document.querySelectorAll('.cat-filter-btn').forEach((b) => {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
      syncSlidingIndicator(btn.closest('.segmented-wrap'));
      renderDecksGrid({ animate: true });
    });
  });

  document.querySelectorAll('.lib-grade-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.filterGrade === btn.dataset.grade) return;
      state.filterGrade = btn.dataset.grade;
      document.querySelectorAll('.lib-grade-btn').forEach((b) => {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
      syncSlidingIndicator(btn.closest('.pill-group-sliding'));
      renderDecksGrid({ animate: true });
    });
  });

  // Player controls
  document.getElementById('btnClosePlayer').addEventListener('click', closePlayerModal);
  document.getElementById('btnPlayerFullscreen').addEventListener('click', () => {
    setPlayerFullscreen(!state.playerFullscreen);
  });
  document.getElementById('btnToggleAiTutor').addEventListener('click', () => {
    setAiDrawerOpen(!state.aiDrawerOpen);
  });
  document.getElementById('btnAiClose').addEventListener('click', () => {
    setAiDrawerOpen(false);
  });
  document.getElementById('btnAiClear').addEventListener('click', () => {
    resetAiChatForDeck(state.activePlayerDeck);
  });
  document.querySelectorAll('.ai-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const inp = document.getElementById('aiQuestionInput');
      if (!inp) return;
      inp.value = chip.dataset.prompt || '';
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    });
  });
  document.getElementById('aiQuestionInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendAiQuestion(e.currentTarget.value);
    }
  });
  document.getElementById('aiChatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    sendAiQuestion(document.getElementById('aiQuestionInput').value);
  });
  document.getElementById('btnPlayerSubscribe').addEventListener('click', () => {
    const deck = state.activePlayerDeck;
    closePlayerModal();
    if (deck) {
      const planId = deck.category === 'extra' ? 'plan_30k' : 'plan_15k';
      const grade = ['Lớp 10', 'Lớp 11', 'Lớp 12'].includes(deck.grade) ? deck.grade : state.selectedPlanGrade;
      requestPlanPurchase({ planId, grade, triggerDeck: deck });
    }
  });

  window.addEventListener('message', (ev) => {
    if (!ev.data || typeof ev.data !== 'object') return;
    if (ev.data.type === 'DECUONG_PLAYER_READY') {
      hidePlayerLoader();
      return;
    }
    if (ev.data.type === 'DECUONG_REQUEST_UNLOCK' && state.activePlayerDeck) {
      const deck = state.activePlayerDeck;
      closePlayerModal();
      const planId = deck.category === 'extra' ? 'plan_30k' : 'plan_15k';
      const grade = ['Lớp 10', 'Lớp 11', 'Lớp 12'].includes(deck.grade) ? deck.grade : state.selectedPlanGrade;
      requestPlanPurchase({ planId, grade, triggerDeck: deck });
    }
  });

  // Checkout Modal events
  document.getElementById('btnCloseCheckout').addEventListener('click', closeCheckoutModal);
  document.getElementById('modalPlanSelect').addEventListener('change', updateCheckoutQrDetails);
  document.getElementById('modalGradeSelect').addEventListener('change', updateCheckoutQrDetails);

  document.getElementById('btnCopyAccNo').addEventListener('click', (e) => {
    copyTextWithButtonFeedback(document.getElementById('qrAccNo').textContent, e.currentTarget, 'Đã sao chép Số tài khoản');
  });
  document.getElementById('btnCopyAmount').addEventListener('click', (e) => {
    const raw = document.getElementById('qrAmount').dataset.rawAmount || '15000';
    copyTextWithButtonFeedback(raw, e.currentTarget, `Đã sao chép số tiền: ${raw}`);
  });
  document.getElementById('btnCopyMemo').addEventListener('click', (e) => {
    copyTextWithButtonFeedback(document.getElementById('qrMemo').textContent, e.currentTarget, 'Đã sao chép Nội dung chuyển khoản');
  });

  document.getElementById('orderBuyerContact').addEventListener('input', (e) => {
    clearInlineError(document.getElementById('orderErrorMsg'), [e.target]);
  });

  document.getElementById('orderNotifyForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const contactInput = document.getElementById('orderBuyerContact');
    const errEl = document.getElementById('orderErrorMsg');
    // Forgiving phone format: accept spaces, dots, hyphens
    const cleanPhone = contactInput.value.replace(/[\s.\-()]+/g, '').trim();
    if (cleanPhone.length < 8) {
      showInlineError(errEl, [contactInput], 'Vui lòng nhập số Zalo hoặc SĐT hợp lệ (ít nhất 8 chữ số)');
      contactInput.focus();
      return;
    }

    withBusyButton(document.getElementById('btnSubmitOrder'), 'Đang gửi xác nhận...', async () => {
      const payload = {
        planId: document.getElementById('modalPlanSelect').value,
        grade: document.getElementById('modalGradeSelect').value,
        buyerContact: cleanPhone,
        transferNote: document.getElementById('qrMemo').textContent
      };
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: authHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify(payload)
      });
      const out = await res.json();
      if (out.ok) {
        const msg = document.getElementById('orderSuccessMsg');
        msg.textContent = `Đã ghi nhận đơn cho tài khoản @${state.currentUser?.username || 'của bạn'}! Ngay khi Admin bấm Duyệt, tài khoản sẽ tự động mở khóa gói 2 tháng.`;
        msg.classList.remove('hidden');
        e.target.reset();
        await loadBootstrap();
        showToast('Đã gửi yêu cầu kích hoạt tài khoản tới Admin');
      } else {
        showInlineError(errEl, [contactInput], out.error || 'Không thể gửi đơn');
      }
    });
  });

  document.getElementById('unlockCodeInput').addEventListener('input', (e) => {
    clearInlineError(document.getElementById('unlockErrorMsg'), [e.target]);
  });

  document.getElementById('modalActivateForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('unlockCodeInput');
    const errEl = document.getElementById('unlockErrorMsg');
    withBusyButton(document.getElementById('btnSubmitCodeModal'), 'Đang kích hoạt...', async () => {
      await redeemCodeIntoAccount(input.value, errEl, input);
    });
  });

  // Admin Studio & Security Scanner Events
  document.getElementById('btnOpenAdmin').addEventListener('click', openAdminModal);
  document.getElementById('btnCloseAdmin').addEventListener('click', closeAdminModal);

  document.getElementById('adminCreateCodeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    withBusyButton(document.getElementById('btnCreateAdminCode'), 'Đang tạo mã...', async () => {
      const payload = {
        planId: document.getElementById('admCodePlan').value,
        grade: document.getElementById('admCodeGrade').value,
        maxDevices: Math.max(1, Number(document.getElementById('admCodeMaxUses').value || 1)),
        note: document.getElementById('admCodeNote').value.trim()
      };
      const res = await adminFetch('/api/admin/subscriptions', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      const out = await res.json();
      if (!out.ok) {
        showToast(out.error || 'Không thể tạo mã kích hoạt');
        return;
      }
      document.getElementById('admCodeNote').value = '';
      document.getElementById('admCodeMaxUses').value = '1';
      try {
        await navigator.clipboard.writeText(out.entry.code);
      } catch {
        // Ignore clipboard denial
      }
      showToast(`Đã tạo & sao chép mã riêng: ${out.entry.code}`);
      await refreshAdminDashboard();
    });
  });

  document.getElementById('secMaxDevicesSelect').addEventListener('change', async (e) => {
    const maxDevicesPerAccount = Number(e.target.value || 2);
    const res = await adminFetch('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({ maxDevicesPerAccount })
    });
    if (res.ok) {
      showToast(`Đã đặt giới hạn tối đa ${maxDevicesPerAccount} thiết bị / 1 tài khoản`);
      await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
    }
  });

  document.getElementById('btnRunSecurityScan').addEventListener('click', (e) => {
    withBusyButton(e.currentTarget, 'Đang quét toàn hệ thống...', async () => {
      const res = await adminFetch('/api/admin/security/scan', { method: 'POST' });
      const out = await res.json();
      if (out.ok) {
        const rp = out.report;
        const banner = document.getElementById('scanReportBanner');
        banner.classList.remove('hidden');
        banner.textContent =
          rp.newlyLocked > 0
            ? `Quét hoàn tất ${rp.scannedUsers} tài khoản: Phát hiện vi phạm & ĐÃ KHÓA MỚI ${rp.newlyLocked} tài khoản dùng chung! (Tổng đang khóa: ${rp.totalLocked})`
            : `Quét hoàn tất ${rp.scannedUsers} tài khoản: Chưa phát hiện thêm vi phạm mới. (Tổng tài khoản đang khóa: ${rp.totalLocked})`;
        showToast(`Đã quét xong ${rp.scannedUsers} tài khoản học viên`);
        await refreshAdminDashboard();
      }
    });
  });

  document.querySelectorAll('.admin-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchAdminTab(btn.dataset.tab));
  });

  // Reposition sliding pill indicators cleanly on resize & font load
  let resizeRaf = 0;
  window.addEventListener('resize', () => {
    if (resizeRaf) cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      syncAllSlidingIndicators({ immediate: true });
    });
  }, { passive: true });
  if (document.fonts?.ready) {
    document.fonts.ready.then(() => syncAllSlidingIndicators({ immediate: true })).catch(() => {});
  }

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
    if (e.dataTransfer?.files?.length) handleSelectedHtmlFiles(e.dataTransfer.files);
  });
  fileInput.addEventListener('change', (e) => {
    if (e.target.files?.length) handleSelectedHtmlFiles(e.target.files);
  });

  document.getElementById('adminUploadForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!state.stagedFiles.length) {
      showToast('Vui lòng chọn file .HTML trước khi đăng');
      return;
    }

    withBusyButton(document.getElementById('btnPublishDeck'), 'Đang đăng tài liệu...', async () => {
      const category = document.getElementById('upCategory').value;
      const grade = document.getElementById('upGrade').value;
      const previewLimit = Number(document.getElementById('upPreviewLimit').value || 5);

      let count = 0;
      for (const f of state.stagedFiles) {
        const payload = {
          filename: f.filename,
          htmlContent: f.htmlContent,
          category,
          grade,
          previewLimit
        };
        if (state.stagedFiles.length === 1) {
          payload.title = document.getElementById('upTitle').value;
          payload.subtitle = document.getElementById('upSubtitle').value;
          payload.subject = document.getElementById('upSubject').value;
        }
        const res = await adminFetch('/api/admin/decks', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        if (res.ok) count++;
      }

      state.stagedFiles = [];
      clearClientDeckCaches();
      e.target.reset();
      document.getElementById('upPreviewLimit').value = 5;
      document.getElementById('analyzedFileBanner').classList.add('hidden');
      showToast(`Đã đăng ${count} tài liệu mới`);
      await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
      switchAdminTab('decks');
    });
  });

  let stagedCustomQrDataUrl = '';
  document.getElementById('setQrFileInput').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      stagedCustomQrDataUrl = String(reader.result || '');
      showToast('Đã nạp ảnh QR mới — bấm Lưu toàn bộ cấu hình để áp dụng');
    };
    reader.readAsDataURL(file);
  });

  document.getElementById('setZaloPhone').addEventListener('input', (e) => {
    const digits = e.target.value.replace(/\D+/g, '');
    if (digits.length >= 9) {
      document.getElementById('setZaloUrl').value = `https://zalo.me/${digits}`;
    }
  });

  document.getElementById('btnClearGeminiKey').addEventListener('click', async () => {
    const confirmed = await askConfirm({
      title: 'Gỡ khóa API Gemini?',
      description: 'Trợ lý Gemini trong đề sẽ tạm ngừng trả lời cho đến khi bạn gắn lại key mới.',
      confirmLabel: 'Gỡ key'
    });
    if (!confirmed) return;
    const res = await adminFetch('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({ geminiApiKey: '__CLEAR__' })
    });
    if (res.ok) {
      showToast('Đã gỡ GEMINI_API_KEY khỏi cấu hình');
      await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
    }
  });

  document.getElementById('adminSettingsForm').addEventListener('submit', (e) => {
    e.preventDefault();
    withBusyButton(document.getElementById('btnSaveSettings'), 'Đang lưu...', async () => {
      const newPass = document.getElementById('setAdminPassword').value.trim();
      const newGeminiKey = document.getElementById('setGeminiApiKey').value.trim();
      const zaloPhone = document.getElementById('setZaloPhone').value.trim();
      const payload = {
        bankName: document.getElementById('setBankName').value,
        accountNo: document.getElementById('setAccountNo').value,
        accountName: document.getElementById('setAccountName').value,
        zaloPhone,
        zaloUrl: document.getElementById('setZaloUrl').value || `https://zalo.me/${zaloPhone.replace(/\D+/g, '')}`,
        planClassPrice: Number(document.getElementById('setPlanClassPrice').value || 15000),
        planExtraPrice: Number(document.getElementById('setPlanExtraPrice').value || 30000),
        planDurationDays: Number(document.getElementById('setPlanDurationDays').value || 60),
        shopName: document.getElementById('setShopName').value,
        shopTagline: document.getElementById('setShopTagline').value
      };
      if (stagedCustomQrDataUrl) payload.qrImageUrl = stagedCustomQrDataUrl;
      if (newPass.length >= 4) payload.adminPassword = newPass;
      if (newGeminiKey) payload.geminiApiKey = newGeminiKey;

      const res = await adminFetch('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      const out = await res.json();
      if (out.ok) {
        document.getElementById('setAdminPassword').value = '';
        document.getElementById('setGeminiApiKey').value = '';
        showToast('Đã lưu cấu hình hệ thống & tài khoản Admin');
        await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
      }
    });
  });

  // Auto-refresh account status on window focus
  window.addEventListener('focus', async () => {
    if (state.authToken && state.currentUser?.role === 'user') {
      const prevCount = state.currentUser.activeSubscriptions?.length || 0;
      await refreshCurrentUser();
      const nextCount = state.currentUser?.activeSubscriptions?.length || 0;
      if (nextCount !== prevCount) {
        renderHeaderAndPlans();
        renderDecksGrid();
      }
    }
  });

  // Global Keyboard Focus Trap + Topmost Escape Handler + Anti-Save Guard while Player is open
  document.addEventListener('keydown', (e) => {
    if (state.activePlayerDeck && (e.ctrlKey || e.metaKey) && e.key && e.key.toLowerCase() === 's') {
      e.preventDefault();
      return;
    }
    handleModalFocusTrap(e);
    if (e.key === 'Escape' && modalStack.length > 0) {
      const topId = modalStack[modalStack.length - 1].id;
      if (topId === 'confirmModal') resolveConfirm(false);
      else if (topId === 'playerModal') closePlayerModal();
      else hideModal(topId);
    }
  });
}

initTheme();
bindEvents();
loadBootstrap();
