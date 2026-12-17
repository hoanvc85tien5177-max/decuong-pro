// ĐềCươngPro — Refined Subscription Frontend (15k Class Plan & 30k Class+Extra Plan, 2-Month Validity, Zero Emojis)

const STORAGE_KEYS = {
  THEME: 'decuong_theme_v2',
  PASSES: 'decuong_passes_v2',
  ADMIN_KEY: 'decuong_admin_key_v2'
};

const state = {
  decks: [],
  settings: {},
  selectedPlanGrade: 'Lớp 11',
  filterCategory: 'all',
  filterGrade: 'all',
  filterSubject: 'all',
  searchQuery: '',
  passes: loadJson(STORAGE_KEYS.PASSES, []), // [{ passToken, planId, planName, grade, includesExtra, expiresAt, remainingDays }]
  adminKey: sessionStorage.getItem(STORAGE_KEYS.ADMIN_KEY) || '',
  activePlayerDeck: null,
  stagedFiles: [],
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

function savePasses() {
  localStorage.setItem(STORAGE_KEYS.PASSES, JSON.stringify(state.passes));
}

function formatVnd(amount) {
  return `${Number(amount || 0).toLocaleString('vi-VN')}đ`;
}

function formatDateVi(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('vi-VN');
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
    showToast(`${label}`);
  } catch {
    showToast(label);
  }
}

// --- SUBSCRIPTION MATCHING ---
function findValidPassForDeck(deck) {
  const now = Date.now();
  const isExtra = deck.category === 'extra';
  for (const p of state.passes) {
    const exp = Date.parse(p.expiresAt || '');
    if (!exp || now >= exp) continue;
    if (isExtra && !p.includesExtra) continue;
    if (p.grade === 'ALL') return p;
    if (isExtra && (deck.grade === 'Chung' || deck.grade === 'THPT')) return p;
    if (p.grade === deck.grade) return p;
  }
  return null;
}

async function refreshSavedPassesStatus() {
  if (!Array.isArray(state.passes) || state.passes.length === 0) return;
  const verified = [];
  for (const p of state.passes) {
    try {
      const res = await fetch(`/api/subscriptions/status?token=${encodeURIComponent(p.passToken)}`);
      const info = await res.json();
      if (info.ok && info.active) {
        verified.push({
          passToken: p.passToken,
          planId: info.planId,
          planName: info.planName,
          grade: info.grade,
          includesExtra: Boolean(info.includesExtra),
          expiresAt: info.expiresAt,
          remainingDays: info.remainingDays
        });
      }
    } catch {
      verified.push(p);
    }
  }
  // Prefer 30k passes first so extra + class resolution picks highest tier
  verified.sort((a, b) => Number(b.includesExtra) - Number(a.includesExtra));
  state.passes = verified;
  savePasses();
}

// --- THEME ---
function initTheme() {
  const saved = localStorage.getItem(STORAGE_KEYS.THEME);
  applyTheme(saved === 'dark');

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

// --- BOOTSTRAP & RENDER ---
async function loadBootstrap() {
  const [bootRes] = await Promise.all([fetch('/api/bootstrap'), refreshSavedPassesStatus()]);
  const data = await bootRes.json();
  if (!data.ok) return;
  state.decks = data.decks || [];
  state.settings = data.settings || {};
  renderHeaderAndPlans();
  renderSubjectChips();
  renderDecksGrid();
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

  document.getElementById('btnSelectPlan15').textContent = `Đăng ký Gói ${state.selectedPlanGrade} · ${formatVnd(p15)}`;
  document.getElementById('btnSelectPlan30').textContent = `Đăng ký ${state.selectedPlanGrade} + Tài Liệu Ngoài · ${formatVnd(p30)}`;
  document.getElementById('card1GradeTag').textContent = state.selectedPlanGrade;
  document.getElementById('card2GradeTag').textContent = `${state.selectedPlanGrade} + Ngoài`;
  document.querySelectorAll('.selected-grade-inline').forEach((el) => {
    el.textContent = state.selectedPlanGrade;
  });

  // Update Modal Plan select labels with live prices
  const sel = document.getElementById('modalPlanSelect');
  sel.options[0].textContent = `Gói Nhận File Theo Lớp — ${formatVnd(p15)} / ${months} tháng`;
  sel.options[1].textContent = `Gói Theo Lớp + Tài Liệu Ngoài — ${formatVnd(p30)} / ${months} tháng`;

  if (s.zaloUrl) {
    document.getElementById('footerZaloLink').href = s.zaloUrl;
    document.getElementById('ctaZaloSupport').href = s.zaloUrl;
  }
  if (s.messengerUrl) document.getElementById('footerMessengerLink').href = s.messengerUrl;

  // Active subscription header pill
  const subBadge = document.getElementById('activeSubBadge');
  const subText = document.getElementById('activeSubText');
  if (state.passes.length > 0) {
    const primary = state.passes[0];
    const extraLabel = primary.includesExtra ? ' + Tài liệu ngoài' : '';
    subText.textContent = `${primary.grade}${extraLabel} · Còn ${primary.remainingDays || 60} ngày`;
    subBadge.classList.remove('hidden');
    subBadge.classList.add('inline-flex');
  } else {
    subBadge.classList.add('hidden');
    subBadge.classList.remove('inline-flex');
  }
}

function renderSubjectChips() {
  const subjects = ['all', ...new Set(state.decks.map((d) => d.subject).filter(Boolean))];
  const wrap = document.getElementById('subjectFilterGroup');
  wrap.innerHTML = subjects
    .map((subj) => {
      const label = subj === 'all' ? 'Tất cả môn học' : subj;
      const pressed = state.filterSubject === subj ? 'true' : 'false';
      return `<button type="button" class="pill-btn subj-chip" data-subj="${escapeHtml(subj)}" aria-pressed="${pressed}">${escapeHtml(label)}</button>`;
    })
    .join('');

  wrap.querySelectorAll('.subj-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filterSubject = btn.dataset.subj;
      renderSubjectChips();
      renderDecksGrid();
    });
  });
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

function renderDecksGrid() {
  const grid = document.getElementById('decksGrid');
  const list = getFilteredDecks();
  document.getElementById('catalogLiveStatus').textContent = `Hiển thị ${list.length} tài liệu`;

  if (list.length === 0) {
    grid.innerHTML = `
      <div class="col-span-full card-editorial p-10 text-center space-y-3">
        <div class="font-semibold text-base">Chưa có tài liệu nào khớp với bộ lọc đang chọn</div>
        <p class="text-xs sm:text-sm text-secondary">Bạn hãy thử chuyển sang Tất cả khối lớp hoặc xóa từ khóa tìm kiếm.</p>
        <button type="button" id="btnResetFilters" class="btn-ui btn-quiet text-xs">Đặt lại bộ lọc</button>
      </div>`;
    document.getElementById('btnResetFilters')?.addEventListener('click', () => {
      state.filterCategory = 'all';
      state.filterGrade = 'all';
      state.filterSubject = 'all';
      state.searchQuery = '';
      document.getElementById('searchInput').value = '';
      document.querySelectorAll('.cat-filter-btn').forEach((b) => b.setAttribute('aria-pressed', b.dataset.cat === 'all' ? 'true' : 'false'));
      document.querySelectorAll('.lib-grade-btn').forEach((b) => b.setAttribute('aria-pressed', b.dataset.grade === 'all' ? 'true' : 'false'));
      renderSubjectChips();
      renderDecksGrid();
    });
    return;
  }

  const p15 = formatVnd(state.settings.planClassPrice ?? 15000);
  const p30 = formatVnd(state.settings.planExtraPrice ?? 30000);

  grid.innerHTML = list
    .map((deck) => {
      const isExtra = deck.category === 'extra';
      const activePass = findValidPassForDeck(deck);
      const unlocked = Boolean(activePass);

      const parts = [];
      if (deck.mcqCount > 0) parts.push(`${deck.mcqCount} Trắc nghiệm`);
      if (deck.tfCount > 0) parts.push(`${deck.tfCount} Đúng/Sai`);
      if (deck.essayCount > 0) parts.push(`${deck.essayCount} Tự luận`);
      const structLine = parts.join(' · ') || `${deck.totalQuestions} câu hỏi`;

      let tierTag = '';
      if (unlocked) {
        tierTag = `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold badge-jade">Đã mở trong gói</span>`;
      } else if (isExtra) {
        tierTag = `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold badge-amber">Tài liệu ngoài · Chỉ Gói 30k</span>`;
      } else {
        tierTag = `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-medium badge-stone">Theo lớp · Gói 15k &amp; 30k</span>`;
      }

      const accessNote = isExtra
        ? `Thuộc kho Tài liệu ngoài (chỉ kèm Gói ${p30} / 2 tháng, không bán lẻ)`
        : `Thuộc Gói ${deck.grade} (${p15} / 2 tháng) hoặc Gói Đầy Đủ (${p30})`;

      const actionsHtml = unlocked
        ? `<div class="flex items-center gap-2 pt-3">
             <button type="button" class="btn-play-deck btn-ui btn-ink flex-1 !min-h-[40px] !px-3 text-xs" data-id="${deck.id}">
               <span>Mở toàn bộ đề</span>
             </button>
             <a href="/api/decks/${deck.id}/download?token=${encodeURIComponent(activePass.passToken)}" class="btn-ui btn-jade !min-h-[40px] !px-3.5 text-xs">
               <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
               <span>Tải .HTML</span>
             </a>
           </div>`
        : `<div class="flex items-center gap-2 pt-3">
             <button type="button" class="btn-play-deck btn-ui btn-quiet flex-1 !min-h-[40px] !px-3 text-xs" data-id="${deck.id}">
               <span>Làm thử ${deck.previewLimit || 5} câu</span>
             </button>
             <button type="button" class="btn-subscribe-deck btn-ui ${isExtra ? 'btn-jade' : 'btn-ink'} flex-1 !min-h-[40px] !px-3 text-xs" data-id="${deck.id}">
               <span>${isExtra ? 'Đăng ký Gói 30k' : 'Nhận theo Gói'}</span>
             </button>
           </div>`;

      return `
        <article class="doc-card p-6 flex flex-col justify-between">
          <div class="space-y-3">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-medium text-secondary">${escapeHtml(deck.subject)} · ${escapeHtml(deck.grade)}</span>
              ${tierTag}
            </div>

            <h3 class="font-semibold text-base leading-snug">${escapeHtml(deck.title)}</h3>

            <div class="text-xs font-mono-num text-secondary bg-subtle px-3 py-1.5 rounded-lg inline-block">
              ${escapeHtml(structLine)}
            </div>
          </div>

          <div class="pt-4 mt-5 border-t border-hairline">
            <p class="text-[11px] text-tertiary leading-normal">${escapeHtml(accessNote)}</p>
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

  grid.querySelectorAll('.btn-subscribe-deck').forEach((btn) => {
    btn.addEventListener('click', () => {
      const deck = state.decks.find((d) => d.id === btn.dataset.id);
      if (!deck) return;
      const planId = deck.category === 'extra' ? 'plan_30k' : 'plan_15k';
      const grade = ['Lớp 10', 'Lớp 11', 'Lớp 12'].includes(deck.grade) ? deck.grade : state.selectedPlanGrade;
      openCheckoutModal({ planId, grade, triggerDeck: deck });
    });
  });
}

// --- PLAYER MODAL ---
function openPlayerModal(deck) {
  state.activePlayerDeck = deck;
  const pass = findValidPassForDeck(deck);
  const modal = document.getElementById('playerModal');
  const badge = document.getElementById('playerModeBadge');
  const title = document.getElementById('playerModalTitle');
  const btnSub = document.getElementById('btnPlayerSubscribe');
  const btnSubText = document.getElementById('btnPlayerSubscribeText');
  const btnDownload = document.getElementById('btnPlayerDownload');
  const btnNewTab = document.getElementById('btnPlayerNewTab');
  const iframe = document.getElementById('quizIframe');

  title.textContent = deck.title;
  const targetUrl = pass
    ? `/api/decks/${deck.id}/full?token=${encodeURIComponent(pass.passToken)}`
    : `/api/decks/${deck.id}/preview`;

  if (pass) {
    badge.textContent = 'Bản đầy đủ trong gói';
    badge.className = 'px-2.5 py-0.5 rounded-full text-xs font-semibold shrink-0 badge-jade';
    btnSub.classList.add('hidden');
    btnDownload.classList.remove('hidden');
    btnDownload.href = `/api/decks/${deck.id}/download?token=${encodeURIComponent(pass.passToken)}`;
  } else {
    badge.textContent = `Làm thử ${deck.previewLimit || 5} câu`;
    badge.className = 'px-2.5 py-0.5 rounded-full text-xs font-semibold shrink-0 badge-amber';
    btnSub.classList.remove('hidden');
    btnSubText.textContent =
      deck.category === 'extra'
        ? `Mở bằng Gói 30.000đ (2 tháng)`
        : `Nhận toàn bộ qua Gói ${deck.grade} (15.000đ / 2 tháng)`;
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

// --- SUBSCRIPTION CHECKOUT & ACTIVATION MODAL ---
let pendingTriggerDeck = null;

function openCheckoutModal({ planId = 'plan_30k', grade = 'Lớp 11', triggerDeck = null } = {}) {
  pendingTriggerDeck = triggerDeck;
  document.getElementById('modalPlanSelect').value = planId;
  document.getElementById('modalGradeSelect').value = ['Lớp 10', 'Lớp 11', 'Lớp 12'].includes(grade) ? grade : 'Lớp 11';
  updateCheckoutQrDetails();

  document.getElementById('unlockCodeInput').value = '';
  document.getElementById('unlockErrorMsg').classList.add('hidden');
  document.getElementById('orderSuccessMsg').classList.add('hidden');
  renderDevicePassesList();

  document.getElementById('checkoutModal').classList.remove('hidden');
  setTimeout(() => document.getElementById('unlockCodeInput').focus(), 50);
}

function updateCheckoutQrDetails() {
  const s = state.settings;
  const planId = document.getElementById('modalPlanSelect').value;
  const grade = document.getElementById('modalGradeSelect').value;
  const is30 = planId === 'plan_30k';
  const amount = is30 ? Number(s.planExtraPrice ?? 30000) : Number(s.planClassPrice ?? 15000);
  const gradeShort = grade.replace(/\D+/g, '') || '11';
  const memo = `${is30 ? 'GOI30K' : 'GOI15K'} LOP${gradeShort}`;

  document.getElementById('checkoutModalTitle').textContent = is30
    ? `Gói ${grade} + Tài Liệu Ngoài (${formatVnd(amount)} / 2 tháng)`
    : `Gói Nhận File ${grade} (${formatVnd(amount)} / 2 tháng)`;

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
}

function renderDevicePassesList() {
  const box = document.getElementById('devicePassesBox');
  if (!state.passes.length) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML =
    `<div class="font-semibold text-secondary">Gói đang hoạt động trên trình duyệt này:</div>` +
    state.passes
      .map(
        (p) =>
          `<div class="flex items-center justify-between gap-2 pt-1">
            <span><strong>${escapeHtml(p.grade)}</strong> · ${p.includesExtra ? 'Gói 30k (Kèm tài liệu ngoài)' : 'Gói 15k (Theo lớp)'}</span>
            <span class="font-mono-num text-[#0F766E] dark:text-teal-400">Hết hạn ${formatDateVi(p.expiresAt)}</span>
          </div>`
      )
      .join('');
}

function closeCheckoutModal() {
  document.getElementById('checkoutModal').classList.add('hidden');
}

async function performCodeActivation(rawCode, errorElement = null) {
  const code = String(rawCode || '').trim();
  if (!code) return false;
  if (errorElement) errorElement.classList.add('hidden');

  const res = await fetch('/api/subscriptions/activate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code })
  });
  const out = await res.json();
  if (!out.ok) {
    if (errorElement) {
      errorElement.textContent = out.error || 'Mã kích hoạt chưa chính xác';
      errorElement.classList.remove('hidden');
    } else {
      showToast(out.error || 'Mã kích hoạt chưa chính xác');
    }
    return false;
  }

  const sub = out.subscription;
  state.passes = state.passes.filter((p) => p.passToken !== out.passToken);
  state.passes.unshift({
    passToken: out.passToken,
    planId: sub.planId,
    planName: sub.planName,
    grade: sub.grade,
    includesExtra: Boolean(sub.includesExtra),
    expiresAt: sub.expiresAt,
    remainingDays: sub.durationDays
  });
  state.passes.sort((a, b) => Number(b.includesExtra) - Number(a.includesExtra));
  savePasses();

  showToast(`Đã kích hoạt ${sub.planName} (${sub.grade}) — hiệu lực đến ${formatDateVi(sub.expiresAt)}`);
  closeCheckoutModal();
  await loadBootstrap();

  if (pendingTriggerDeck) {
    const target = state.decks.find((d) => d.id === pendingTriggerDeck.id);
    pendingTriggerDeck = null;
    if (target && findValidPassForDeck(target)) {
      openPlayerModal(target);
    }
  }
  return true;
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
  document.getElementById('admKpiDecksSplit').textContent = `${d.stats.classDecks} / ${d.stats.extraDecks}`;
  document.getElementById('admKpiTraffic').textContent = `${d.stats.totalViews} / ${d.stats.totalDownloads}`;
  document.getElementById('admTabDeckCount').textContent = d.decks.length;
  document.getElementById('admTabOrderBadge').textContent = d.stats.pendingOrders;

  // Tab 2: Decks list
  const decksWrap = document.getElementById('admDecksList');
  decksWrap.innerHTML = d.decks
    .map((dk) => {
      const isExtra = dk.category === 'extra';
      return `
        <div class="bg-subtle p-4 rounded-2xl border border-hairline flex flex-col md:flex-row md:items-center justify-between gap-3.5">
          <div class="space-y-1 min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${isExtra ? 'badge-amber' : 'badge-stone'}">
                ${isExtra ? 'Tài liệu ngoài · Chỉ Gói 30k' : 'Tài liệu theo lớp · Gói 15k & 30k'}
              </span>
              <span class="text-xs font-medium text-secondary">${escapeHtml(dk.subject)} · ${escapeHtml(dk.grade)}</span>
            </div>
            <div class="font-semibold text-sm sm:text-base truncate">${escapeHtml(dk.title)}</div>
            <div class="text-xs text-tertiary font-mono-num">${dk.totalQuestions} câu · ${dk.views || 0} lượt xem · ${dk.downloads || 0} lượt tải</div>
          </div>

          <div class="flex flex-wrap items-center gap-2 shrink-0">
            <button type="button" class="btn-switch-cat btn-ui btn-quiet !min-h-[34px] !px-3 text-xs" data-id="${dk.id}" data-cat="${dk.category}">
              ${isExtra ? 'Chuyển sang Theo lớp' : 'Chuyển sang Tài liệu ngoài'}
            </button>
            <button type="button" class="btn-delete-deck btn-ui !min-h-[34px] !px-3 text-xs bg-red-600 hover:bg-red-700 text-white" data-id="${dk.id}">
              Xóa
            </button>
          </div>
        </div>`;
    })
    .join('');

  decksWrap.querySelectorAll('.btn-switch-cat').forEach((b) => {
    b.addEventListener('click', async () => {
      const nextCat = b.dataset.cat === 'extra' ? 'class' : 'extra';
      await adminFetch(`/api/admin/decks/${b.dataset.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          category: nextCat,
          badge: nextCat === 'extra' ? 'Tài liệu ngoài • Độc quyền Gói 30k' : 'Tài liệu theo lớp'
        })
      });
      showToast('Đã cập nhật phân loại tài liệu');
      await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
    });
  });

  decksWrap.querySelectorAll('.btn-delete-deck').forEach((b) => {
    b.addEventListener('click', async () => {
      if (!window.confirm('Xóa tài liệu này khỏi thư viện?')) return;
      await adminFetch(`/api/admin/decks/${b.dataset.id}`, { method: 'DELETE' });
      showToast('Đã xóa tài liệu');
      await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
    });
  });

  // Tab 3: Orders
  const ordersWrap = document.getElementById('admOrdersList');
  ordersWrap.innerHTML =
    d.orders.length === 0
      ? '<div class="bg-subtle p-4 rounded-xl border border-hairline text-xs text-tertiary">Chưa có đơn báo chuyển khoản mới.</div>'
      : d.orders
          .map(
            (o) => `
          <div class="bg-subtle p-4 rounded-xl border border-hairline space-y-2">
            <div class="flex items-center justify-between gap-2">
              <strong class="text-xs sm:text-sm">${escapeHtml(o.buyerName)} · <span class="font-mono-num">${escapeHtml(o.buyerContact)}</span></strong>
              <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${o.status === 'approved' ? 'badge-jade' : 'badge-amber'}">
                ${o.status === 'approved' ? 'Đã cấp mã' : 'Chờ duyệt'}
              </span>
            </div>
            <div class="text-xs text-secondary">${escapeHtml(o.planTitle)} · <strong class="font-mono-num">${formatVnd(o.amount)}</strong></div>
            ${
              o.status === 'approved'
                ? `<div class="text-xs font-mono-num">Mã 2 tháng: <strong>${escapeHtml(o.generatedCode)}</strong></div>`
                : `<button type="button" class="btn-approve-order btn-ui btn-jade !min-h-[34px] !px-3 text-xs w-full" data-id="${o.id}" data-plan="${escapeHtml(o.planTitle)}">Duyệt đơn &amp; Copy mã gửi Zalo</button>`
            }
          </div>`
          )
          .join('');

  ordersWrap.querySelectorAll('.btn-approve-order').forEach((b) => {
    b.addEventListener('click', async () => {
      const res = await adminFetch(`/api/admin/orders/${b.dataset.id}/approve`, { method: 'POST' });
      const out = await res.json();
      if (out.ok) {
        const msg = `Chào bạn, mình gửi mã kích hoạt ${b.dataset.plan} là: ${out.generatedCode} (thời hạn sử dụng 2 tháng kể từ lúc bạn nhập mã trên web). Chúc bạn ôn tập tốt nhé!`;
        await copyText(msg, `Đã duyệt & copy mã ${out.generatedCode}`);
        await refreshAdminDashboard();
      }
    });
  });

  // Tab 3: Subscription Codes list
  const subsWrap = document.getElementById('admSubsList');
  subsWrap.innerHTML =
    (d.subscriptionCodes || []).length === 0
      ? '<div class="bg-subtle p-4 rounded-xl border border-hairline text-xs text-tertiary">Chưa có mã gói nào.</div>'
      : d.subscriptionCodes
          .map((c) => {
            const expInfo = c.expiresAt
              ? `Hết hạn ${formatDateVi(c.expiresAt)}`
              : `Chưa kích hoạt (${c.durationDays} ngày)`;
            return `
              <div class="bg-subtle p-3.5 rounded-xl border border-hairline flex items-center justify-between gap-2 text-xs">
                <div class="space-y-0.5 min-w-0">
                  <div class="flex items-center gap-2">
                    <button type="button" class="btn-copy-sub font-mono-num font-bold text-sm hover:underline cursor-pointer" data-code="${escapeHtml(c.code)}">${escapeHtml(c.code)}</button>
                    <span class="px-2 py-0.5 rounded-full text-[11px] ${c.includesExtra ? 'badge-jade' : 'badge-stone'}">${escapeHtml(c.grade)}${c.includesExtra ? ' + Ngoài (30k)' : ' (15k)'}</span>
                  </div>
                  <div class="text-tertiary font-mono-num">${expInfo} · Thiết bị: ${c.usedDevices}/${c.maxDevices ?? '∞'}</div>
                </div>
                <button type="button" class="btn-del-sub text-red-600 hover:underline font-medium shrink-0 cursor-pointer" data-code="${escapeHtml(c.code)}">Thu hồi</button>
              </div>`;
          })
          .join('');

  subsWrap.querySelectorAll('.btn-copy-sub').forEach((b) => {
    b.addEventListener('click', () => copyText(b.dataset.code, `Đã sao chép mã ${b.dataset.code}`));
  });
  subsWrap.querySelectorAll('.btn-del-sub').forEach((b) => {
    b.addEventListener('click', async () => {
      await adminFetch(`/api/admin/subscriptions/${encodeURIComponent(b.dataset.code)}`, { method: 'DELETE' });
      showToast('Đã thu hồi mã gói');
      await refreshAdminDashboard();
    });
  });

  // Tab 4: Settings
  const s = d.settings;
  document.getElementById('setBankId').value = s.bankId || 'MB';
  document.getElementById('setAccountNo').value = s.accountNo || '';
  document.getElementById('setAccountName').value = s.accountName || '';
  document.getElementById('setPlanClassPrice').value = s.planClassPrice ?? 15000;
  document.getElementById('setPlanExtraPrice').value = s.planExtraPrice ?? 30000;
  document.getElementById('setPlanDurationDays').value = s.planDurationDays ?? 60;
  document.getElementById('setZaloUrl').value = s.zaloUrl || '';
  document.getElementById('setMessengerUrl').value = s.messengerUrl || '';
  document.getElementById('setShopName').value = s.shopName || 'ĐềCươngPro';
  document.getElementById('setShopTagline').value = s.shopTagline || '';
  document.getElementById('setAdminPassword').value = '';
}

// --- HTML UPLOAD STAGING ---
async function handleSelectedHtmlFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => /\.html?$/i.test(f.name));
  if (files.length === 0) {
    showToast('Vui lòng chọn file định dạng .html');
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
    showToast(out.error || 'Không đọc được cấu trúc file HTML');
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
      ? `Đã phân tích "${first.filename}": ${m.mcqCount} Trắc nghiệm · ${m.tfCount} Đúng/Sai · ${m.essayCount} Tự luận (Tổng ${m.totalQuestions} câu).`
      : `Đã chọn ${readItems.length} file HTML sẵn sàng đăng hàng loạt.`;
}

// --- EVENTS ---
function bindEvents() {
  // Hero Grade Selector
  document.querySelectorAll('.plan-grade-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedPlanGrade = btn.dataset.grade;
      document.querySelectorAll('.plan-grade-btn').forEach((b) => {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
      renderHeaderAndPlans();
    });
  });

  // Plan buttons
  document.getElementById('btnSelectPlan15').addEventListener('click', () => {
    openCheckoutModal({ planId: 'plan_15k', grade: state.selectedPlanGrade });
  });
  document.getElementById('btnSelectPlan30').addEventListener('click', () => {
    openCheckoutModal({ planId: 'plan_30k', grade: state.selectedPlanGrade });
  });
  document.getElementById('btnNavActivate').addEventListener('click', () => {
    openCheckoutModal({ planId: 'plan_30k', grade: state.selectedPlanGrade });
  });
  document.getElementById('activeSubBadge').addEventListener('click', () => {
    openCheckoutModal({ planId: 'plan_30k', grade: state.selectedPlanGrade });
  });

  // Inline quick activation
  document.getElementById('inlineActivateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('inlineCodeInput');
    const ok = await performCodeActivation(input.value);
    if (ok) input.value = '';
  });

  // Library Filters
  document.getElementById('searchInput').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderDecksGrid();
  });

  document.querySelectorAll('.cat-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filterCategory = btn.dataset.cat;
      document.querySelectorAll('.cat-filter-btn').forEach((b) => {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
      renderDecksGrid();
    });
  });

  document.querySelectorAll('.lib-grade-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filterGrade = btn.dataset.grade;
      document.querySelectorAll('.lib-grade-btn').forEach((b) => {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
      renderDecksGrid();
    });
  });

  // Player controls
  document.getElementById('btnClosePlayer').addEventListener('click', closePlayerModal);
  document.getElementById('btnPlayerSubscribe').addEventListener('click', () => {
    const deck = state.activePlayerDeck;
    closePlayerModal();
    if (deck) {
      const planId = deck.category === 'extra' ? 'plan_30k' : 'plan_15k';
      const grade = ['Lớp 10', 'Lớp 11', 'Lớp 12'].includes(deck.grade) ? deck.grade : state.selectedPlanGrade;
      openCheckoutModal({ planId, grade, triggerDeck: deck });
    }
  });

  window.addEventListener('message', (ev) => {
    if (ev.data && ev.data.type === 'DECUONG_REQUEST_UNLOCK' && state.activePlayerDeck) {
      const deck = state.activePlayerDeck;
      closePlayerModal();
      const planId = deck.category === 'extra' ? 'plan_30k' : 'plan_15k';
      const grade = ['Lớp 10', 'Lớp 11', 'Lớp 12'].includes(deck.grade) ? deck.grade : state.selectedPlanGrade;
      openCheckoutModal({ planId, grade, triggerDeck: deck });
    }
  });

  // Checkout Modal events
  document.getElementById('btnCloseCheckout').addEventListener('click', closeCheckoutModal);
  document.getElementById('modalPlanSelect').addEventListener('change', updateCheckoutQrDetails);
  document.getElementById('modalGradeSelect').addEventListener('change', updateCheckoutQrDetails);

  document.getElementById('btnCopyAccNo').addEventListener('click', () => {
    copyText(document.getElementById('qrAccNo').textContent, 'Đã sao chép Số tài khoản');
  });
  document.getElementById('btnCopyMemo').addEventListener('click', () => {
    copyText(document.getElementById('qrMemo').textContent, 'Đã sao chép Nội dung chuyển khoản');
  });

  document.getElementById('modalActivateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('unlockCodeInput');
    const errEl = document.getElementById('unlockErrorMsg');
    await performCodeActivation(input.value, errEl);
  });

  document.getElementById('orderNotifyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      planId: document.getElementById('modalPlanSelect').value,
      grade: document.getElementById('modalGradeSelect').value,
      buyerName: document.getElementById('orderBuyerName').value,
      buyerContact: document.getElementById('orderBuyerContact').value,
      transferNote: document.getElementById('qrMemo').textContent
    };
    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const out = await res.json();
    if (out.ok) {
      const msg = document.getElementById('orderSuccessMsg');
      msg.textContent = `Đã ghi nhận đơn #${out.order.id.slice(-5).toUpperCase()} (${out.order.planTitle}). Admin sẽ gửi mã kích hoạt qua Zalo ngay.`;
      msg.classList.remove('hidden');
      e.target.reset();
      showToast('Đã gửi xác nhận chuyển khoản thành công');
    } else {
      showToast(out.error || 'Vui lòng điền đủ tên và số Zalo');
    }
  });

  // Admin Modal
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
      errEl.textContent = out.error || 'Mật khẩu chưa chính xác';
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

  // Dropzone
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

  document.getElementById('adminUploadForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.stagedFiles.length) {
      showToast('Vui lòng chọn file .HTML trước khi đăng');
      return;
    }

    const category = document.getElementById('upCategory').value;
    const grade = document.getElementById('upGrade').value;
    const previewLimit = Number(document.getElementById('upPreviewLimit').value || 5);
    const badge = document.getElementById('upBadge').value;

    let count = 0;
    for (const f of state.stagedFiles) {
      const payload = {
        filename: f.filename,
        htmlContent: f.htmlContent,
        category,
        grade,
        previewLimit,
        badge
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
    e.target.reset();
    document.getElementById('upPreviewLimit').value = 5;
    document.getElementById('analyzedFileBanner').classList.add('hidden');
    showToast(`Đã đăng ${count} tài liệu vào thư viện`);
    await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
    switchAdminTab('decks');
  });

  document.getElementById('adminGenSubForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const planId = document.getElementById('genPlanSelect').value;
    const grade = document.getElementById('genGradeSelect').value;
    const maxDevices = Number(document.getElementById('genMaxDevices').value || 3);

    const res = await adminFetch('/api/admin/subscriptions', {
      method: 'POST',
      body: JSON.stringify({ planId, grade, maxDevices })
    });
    const out = await res.json();
    if (out.ok) {
      const eItem = out.entry;
      const msg = `Mã kích hoạt ${eItem.planName} (${eItem.grade} - hiệu lực 2 tháng) của bạn là: ${eItem.code}`;
      await copyText(msg, `Đã tạo mã ${eItem.code} & sao chép lời nhắn Zalo`);
      await refreshAdminDashboard();
    }
  });

  document.getElementById('adminSettingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const bankSel = document.getElementById('setBankId');
    const newPass = document.getElementById('setAdminPassword').value.trim();
    const payload = {
      bankId: bankSel.value,
      bankName: bankSel.options[bankSel.selectedIndex].text,
      accountNo: document.getElementById('setAccountNo').value,
      accountName: document.getElementById('setAccountName').value,
      planClassPrice: Number(document.getElementById('setPlanClassPrice').value || 15000),
      planExtraPrice: Number(document.getElementById('setPlanExtraPrice').value || 30000),
      planDurationDays: Number(document.getElementById('setPlanDurationDays').value || 60),
      zaloUrl: document.getElementById('setZaloUrl').value,
      messengerUrl: document.getElementById('setMessengerUrl').value,
      shopName: document.getElementById('setShopName').value,
      shopTagline: document.getElementById('setShopTagline').value
    };
    if (newPass.length >= 4) payload.adminPassword = newPass;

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
      showToast('Đã lưu cấu hình thành công');
      await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!document.getElementById('checkoutModal').classList.contains('hidden')) closeCheckoutModal();
      else if (!document.getElementById('playerModal').classList.contains('hidden')) closePlayerModal();
      else if (!document.getElementById('adminModal').classList.contains('hidden')) closeAdminModal();
    }
  });
}

initTheme();
bindEvents();
loadBootstrap();
