// ĐềCươngPro — Account-Based 2-Month Subscription Frontend (User + Admin Accounts, Direct Account Activation, Harmonious Theme)

const STORAGE_KEYS = {
  THEME: 'decuong_theme_v3',
  AUTH_TOKEN: 'decuong_auth_token_v3'
};

const state = {
  decks: [],
  settings: {},
  authToken: localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN) || '',
  currentUser: null, // { id, username, displayName, role, defaultGrade, activeSubscriptions }
  myOrders: [],
  selectedPlanGrade: 'Lớp 11',
  filterCategory: 'all',
  filterGrade: 'all',
  filterSubject: 'all',
  searchQuery: '',
  pendingCheckout: null, // { planId, grade, triggerDeck } resumed right after login/register
  activePlayerDeck: null,
  stagedFiles: [],
  adminDashboard: null
};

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

async function copyText(text, label = 'Đã sao chép') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(label);
  } catch {
    showToast(label);
  }
}

function authHeaders(extra = {}) {
  const h = { ...extra };
  if (state.authToken) {
    h.authorization = `Bearer ${state.authToken}`;
  }
  return h;
}

function setSession(token, user) {
  state.authToken = token || '';
  state.currentUser = user || null;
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

// --- ACCESS CHECK AGAINST CURRENT LOGGED-IN ACCOUNT ---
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

function getSubjectBadgeClass(subject = '') {
  const s = subject.toLowerCase();
  if (s.includes('anh') || s.includes('sinh')) return 'badge-jade';
  if (s.includes('lí') || s.includes('lý') || s.includes('hóa')) return 'badge-sky';
  if (s.includes('văn') || s.includes('sử') || s.includes('địa')) return 'badge-violet';
  return 'badge-indigo';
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

// --- LOAD SESSION & STOREFRONT ---
async function refreshCurrentUser() {
  if (!state.authToken) {
    state.currentUser = null;
    state.myOrders = [];
    return;
  }
  try {
    const res = await fetch('/api/auth/me', { headers: authHeaders() });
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
    // Keep offline state gracefully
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

  document.getElementById('btnSelectPlan15').textContent = `Mua & Kích Hoạt Gói ${state.selectedPlanGrade} · ${formatVnd(p15)}`;
  document.getElementById('btnSelectPlan30').textContent = `Mua & Kích Hoạt ${state.selectedPlanGrade} + Tài Liệu Ngoài · ${formatVnd(p30)}`;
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

  // Auth Header Bar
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
      subBadge.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold badge-indigo cursor-pointer';
      subText.textContent = 'Quyền Admin Toàn Hệ Thống';
    } else {
      btnAdmin.classList.add('hidden');
      const subs = u.activeSubscriptions || [];
      const hasPending = state.myOrders.some((o) => o.status === 'pending');
      if (subs.length > 0) {
        const top = subs[0];
        subBadge.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold badge-jade cursor-pointer';
        subText.textContent = `${top.grade}${top.includesExtra ? ' + Ngoài' : ''} · Còn ${top.remainingDays} ngày`;
      } else if (hasPending) {
        subBadge.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold badge-sky cursor-pointer';
        subText.textContent = 'Đang chờ Admin kích hoạt';
      } else {
        subBadge.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium badge-stone cursor-pointer';
        subText.textContent = 'Chưa có gói';
      }
    }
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
        <div class="font-semibold text-base">Không có tài liệu nào khớp với bộ lọc hiện tại</div>
        <p class="text-xs sm:text-sm text-secondary">Hãy thử chọn Mọi khối hoặc xóa từ khóa tìm kiếm.</p>
        <button type="button" id="btnResetFilters" class="btn-ui btn-quiet text-xs">Xem tất cả tài liệu</button>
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
      const unlocked = canCurrentUserAccessDeck(deck);

      const parts = [];
      if (deck.mcqCount > 0) parts.push(`${deck.mcqCount} Trắc nghiệm`);
      if (deck.tfCount > 0) parts.push(`${deck.tfCount} Đúng/Sai`);
      if (deck.essayCount > 0) parts.push(`${deck.essayCount} Tự luận`);
      const structLine = parts.join(' · ') || `${deck.totalQuestions} câu hỏi`;

      const subjBadgeCls = getSubjectBadgeClass(deck.subject);
      let tierTag = '';
      if (unlocked) {
        tierTag = `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold badge-jade">Đã mở trên TK</span>`;
      } else if (isExtra) {
        tierTag = `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold badge-violet">Tài liệu ngoài · Gói 30k</span>`;
      } else {
        tierTag = `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-medium badge-stone">Theo lớp · 15k / 30k</span>`;
      }

      const accessNote = unlocked
        ? 'Tài khoản của bạn đã có quyền làm toàn bộ đề và tải file .HTML gốc.'
        : isExtra
          ? `Tài liệu ngoài chỉ kích hoạt trong Gói ${p30} / 2 tháng (không bán lẻ).`
          : `Mở khóa theo tài khoản với Gói ${deck.grade} (${p15}) hoặc Gói Đầy Đủ (${p30}).`;

      const actionsHtml = unlocked
        ? `<div class="flex items-center gap-2 pt-3">
             <button type="button" class="btn-play-deck btn-ui btn-indigo flex-1 !min-h-[40px] !px-3 text-xs" data-id="${deck.id}">
               <span>Mở toàn bộ đề</span>
             </button>
             <a href="/api/decks/${deck.id}/download?token=${encodeURIComponent(state.authToken)}" class="btn-ui btn-harmonious !min-h-[40px] !px-3.5 text-xs">
               <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
               <span>Tải .HTML</span>
             </a>
           </div>`
        : `<div class="flex items-center gap-2 pt-3">
             <button type="button" class="btn-play-deck btn-ui btn-quiet flex-1 !min-h-[40px] !px-3 text-xs" data-id="${deck.id}">
               <span>Làm thử ${deck.previewLimit || 5} câu</span>
             </button>
             <button type="button" class="btn-subscribe-deck btn-ui ${isExtra ? 'btn-harmonious' : 'btn-indigo'} flex-1 !min-h-[40px] !px-3 text-xs" data-id="${deck.id}">
               <span>${isExtra ? 'Kích hoạt Gói 30k' : 'Kích hoạt Gói'}</span>
             </button>
           </div>`;

      return `
        <article class="doc-card ${isExtra ? 'doc-card-extra' : ''} p-6 flex flex-col justify-between">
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
      requestPlanPurchase({ planId, grade, triggerDeck: deck });
    });
  });
}

// --- AUTH MODAL (LOGIN / REGISTER) ---
function openAuthModal(mode = 'login', hint = '') {
  switchAuthTab(mode);
  document.getElementById('authModalHint').textContent =
    hint || 'Đăng nhập để đồng bộ gói học tập 2 tháng hoặc truy cập quyền Admin.';
  document.getElementById('loginErrorMsg').classList.add('hidden');
  document.getElementById('regErrorMsg').classList.add('hidden');
  document.getElementById('authModal').classList.remove('hidden');
  setTimeout(() => {
    document.getElementById(mode === 'register' ? 'regDisplayName' : 'loginUsername').focus();
  }, 50);
}

function closeAuthModal() {
  document.getElementById('authModal').classList.add('hidden');
}

function switchAuthTab(mode) {
  const isLogin = mode === 'login';
  document.getElementById('tabAuthLogin').setAttribute('aria-pressed', isLogin ? 'true' : 'false');
  document.getElementById('tabAuthRegister').setAttribute('aria-pressed', isLogin ? 'false' : 'true');
  document.getElementById('authModalTitle').textContent = isLogin ? 'Đăng nhập tài khoản' : 'Tạo tài khoản học viên';
  document.getElementById('loginForm').classList.toggle('hidden', !isLogin);
  document.getElementById('registerForm').classList.toggle('hidden', isLogin);
}

// --- PURCHASE GATE: REQUIRE ACCOUNT FIRST SO PLAN ACTIVATES ON ACCOUNT ---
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
  document.getElementById('accountModal').classList.remove('hidden');
}

function closeAccountModal() {
  document.getElementById('accountModal').classList.add('hidden');
}

function renderAccountModalContent() {
  const u = state.currentUser;
  if (!u) return;

  document.getElementById('accAvatarBig').textContent = (u.displayName || u.username || 'U').charAt(0).toUpperCase();
  document.getElementById('accountModalTitle').textContent = u.displayName || u.username;
  document.getElementById('accountModalMeta').textContent = `@${u.username} · ${u.role === 'admin' ? 'Tài khoản Quản trị viên (Admin)' : u.defaultGrade}`;

  const subsWrap = document.getElementById('accActiveSubsList');
  if (u.role === 'admin') {
    subsWrap.innerHTML = `<div class="p-4 rounded-xl badge-indigo text-xs font-semibold">Tài khoản Admin có toàn quyền mở, kiểm thử và tải về mọi tài liệu trên hệ thống.</div>`;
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
}

// --- PLAYER MODAL ---
function openPlayerModal(deck) {
  state.activePlayerDeck = deck;
  const unlocked = canCurrentUserAccessDeck(deck);
  const modal = document.getElementById('playerModal');
  const badge = document.getElementById('playerModeBadge');
  const title = document.getElementById('playerModalTitle');
  const btnSub = document.getElementById('btnPlayerSubscribe');
  const btnSubText = document.getElementById('btnPlayerSubscribeText');
  const btnDownload = document.getElementById('btnPlayerDownload');
  const btnNewTab = document.getElementById('btnPlayerNewTab');
  const iframe = document.getElementById('quizIframe');

  title.textContent = deck.title;
  const targetUrl = unlocked
    ? `/api/decks/${deck.id}/full?token=${encodeURIComponent(state.authToken)}`
    : `/api/decks/${deck.id}/preview`;

  if (unlocked) {
    badge.textContent = 'Đã mở khóa theo tài khoản';
    badge.className = 'px-2.5 py-0.5 rounded-full text-xs font-semibold shrink-0 badge-jade';
    btnSub.classList.add('hidden');
    btnDownload.classList.remove('hidden');
    btnDownload.href = `/api/decks/${deck.id}/download?token=${encodeURIComponent(state.authToken)}`;
  } else {
    badge.textContent = `Làm thử ${deck.previewLimit || 5} câu`;
    badge.className = 'px-2.5 py-0.5 rounded-full text-xs font-semibold shrink-0 badge-indigo';
    btnSub.classList.remove('hidden');
    btnSubText.textContent =
      deck.category === 'extra'
        ? 'Mua Gói 30.000đ (2 tháng) kích hoạt TK'
        : `Mua Gói ${deck.grade} (15.000đ / 2 tháng) kích hoạt TK`;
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

// --- CHECKOUT MODAL (BUY PLAN -> ACTIVATE LOGGED-IN ACCOUNT) ---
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
  document.getElementById('unlockErrorMsg').classList.add('hidden');
  document.getElementById('orderSuccessMsg').classList.add('hidden');
  document.getElementById('checkoutModal').classList.remove('hidden');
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
  document.getElementById('checkoutModal').classList.add('hidden');
}

async function redeemCodeIntoAccount(rawCode, errorElement = null) {
  const code = String(rawCode || '').trim();
  if (!code) return false;
  if (errorElement) errorElement.classList.add('hidden');

  const res = await fetch('/api/subscriptions/activate', {
    method: 'POST',
    headers: authHeaders({ 'content-type': 'application/json' }),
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

// --- ADMIN STUDIO (ADMIN ACCOUNT ONLY) ---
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
  document.getElementById('adminModal').classList.remove('hidden');
}

function closeAdminModal() {
  document.getElementById('adminModal').classList.add('hidden');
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
  document.getElementById('admKpiDecksSplit').textContent = `${d.stats.classDecks} / ${d.stats.extraDecks}`;
  document.getElementById('admTabDeckCount').textContent = d.decks.length;
  document.getElementById('admTabOrderBadge').textContent = d.stats.pendingOrders;

  // 1. Orders list (1-click approve -> direct account activation!)
  const ordersWrap = document.getElementById('admOrdersList');
  ordersWrap.innerHTML =
    d.orders.length === 0
      ? '<div class="bg-subtle p-4 rounded-xl border border-hairline text-xs text-tertiary">Chưa có đơn mua gói mới.</div>'
      : d.orders
          .map(
            (o) => `
          <div class="bg-subtle p-4 rounded-2xl border border-hairline space-y-2">
            <div class="flex items-center justify-between gap-2">
              <strong class="text-xs sm:text-sm">${escapeHtml(o.buyerName)} ${o.username ? `<span class="text-indigo-600 dark:text-sky-400 font-mono-num">(@${escapeHtml(o.username)})</span>` : ''}</strong>
              <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${o.status === 'approved' ? 'badge-jade' : 'badge-indigo'}">
                ${o.status === 'approved' ? 'Đã kích hoạt TK' : 'Chờ duyệt'}
              </span>
            </div>
            <div class="text-xs text-secondary">${escapeHtml(o.planTitle)} · <strong class="font-mono-num text-teal-700 dark:text-teal-400">${formatVnd(o.amount)}</strong></div>
            <div class="text-[11px] text-tertiary font-mono-num">Zalo/LH: ${escapeHtml(o.buyerContact)} · CK: ${escapeHtml(o.transferNote || '--')}</div>
            ${
              o.status === 'approved'
                ? `<div class="text-[11px] text-teal-700 dark:text-teal-400 font-semibold">Tài khoản học viên đã được mở gói tự động 60 ngày.</div>`
                : `<button type="button" class="btn-approve-order btn-ui btn-harmonious !min-h-[36px] !px-3 text-xs w-full" data-id="${o.id}">Duyệt &amp; Kích Hoạt Tài Khoản Ngay</button>`
            }
          </div>`
          )
          .join('');

  ordersWrap.querySelectorAll('.btn-approve-order').forEach((b) => {
    b.addEventListener('click', async () => {
      const res = await adminFetch(`/api/admin/orders/${b.dataset.id}/approve`, { method: 'POST' });
      const out = await res.json();
      if (out.ok) {
        showToast('Đã duyệt đơn & kích hoạt gói 2 tháng trực tiếp vào tài khoản học viên!');
        await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
      }
    });
  });

  // 2. Registered Users list (manual 1-click grant / revoke!)
  const usersWrap = document.getElementById('admUsersList');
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
                        `<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold badge-jade">
                          ${escapeHtml(s.grade)}${s.includesExtra ? ' + Ngoài (30k)' : ' (15k)'} · còn ${s.remainingDays}d
                          <button type="button" class="btn-revoke-sub text-red-600 font-bold ml-1 cursor-pointer" data-uid="${u.id}" data-sid="${s.id}" title="Thu hồi gói">×</button>
                        </span>`
                    )
                    .join(' ')
                : '<span class="text-xs text-tertiary">Chưa có gói</span>';

            return `
              <div class="bg-subtle p-4 rounded-2xl border border-hairline space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong class="text-sm">${escapeHtml(u.displayName)}</strong>
                    <span class="text-xs font-mono-num text-indigo-600 dark:text-sky-400 ml-1">@${escapeHtml(u.username)}</span>
                  </div>
                  <select class="adm-user-grade input-ui !w-auto !min-h-[32px] !py-1 !px-2.5 text-xs" data-uid="${u.id}">
                    <option value="Lớp 10" ${u.defaultGrade === 'Lớp 10' ? 'selected' : ''}>Lớp 10</option>
                    <option value="Lớp 11" ${u.defaultGrade === 'Lớp 11' ? 'selected' : ''}>Lớp 11</option>
                    <option value="Lớp 12" ${u.defaultGrade === 'Lớp 12' ? 'selected' : ''}>Lớp 12</option>
                  </select>
                </div>
                <div class="flex flex-wrap items-center gap-1.5">${subsHtml}</div>
                <div class="flex flex-wrap items-center gap-2 pt-1">
                  <button type="button" class="btn-grant-user btn-ui btn-indigo !min-h-[32px] !px-3 text-xs" data-uid="${u.id}" data-plan="plan_15k">
                    + Kích hoạt Gói 15k (2 tháng)
                  </button>
                  <button type="button" class="btn-grant-user btn-ui btn-harmonious !min-h-[32px] !px-3 text-xs" data-uid="${u.id}" data-plan="plan_30k">
                    + Kích hoạt Gói 30k + Ngoài
                  </button>
                </div>
              </div>`;
          })
          .join('');

  usersWrap.querySelectorAll('.btn-grant-user').forEach((b) => {
    b.addEventListener('click', async () => {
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
    });
  });

  usersWrap.querySelectorAll('.btn-revoke-sub').forEach((b) => {
    b.addEventListener('click', async () => {
      await adminFetch(`/api/admin/users/${b.dataset.uid}/subscriptions/${b.dataset.sid}`, { method: 'DELETE' });
      showToast('Đã thu hồi gói khỏi tài khoản học viên');
      await refreshAdminDashboard();
    });
  });

  // 3. Decks List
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
        body: JSON.stringify({ category: nextCat })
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

  // 4. Settings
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
  // Grade Selector
  document.querySelectorAll('.plan-grade-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedPlanGrade = btn.dataset.grade;
      document.querySelectorAll('.plan-grade-btn').forEach((b) => {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
      renderHeaderAndPlans();
    });
  });

  // Plan Purchase Buttons -> Gate on Account
  document.getElementById('btnSelectPlan15').addEventListener('click', () => {
    requestPlanPurchase({ planId: 'plan_15k', grade: state.selectedPlanGrade });
  });
  document.getElementById('btnSelectPlan30').addEventListener('click', () => {
    requestPlanPurchase({ planId: 'plan_30k', grade: state.selectedPlanGrade });
  });

  // Auth Modal triggers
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

  // Login Submit
  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('loginErrorMsg');
    errEl.classList.add('hidden');

    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: document.getElementById('loginUsername').value,
        password: document.getElementById('loginPassword').value
      })
    });
    const out = await res.json();
    if (!out.ok) {
      errEl.textContent = out.error || 'Sai tên đăng nhập hoặc mật khẩu';
      errEl.classList.remove('hidden');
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

  // Register Submit
  document.getElementById('registerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('regErrorMsg');
    errEl.classList.add('hidden');

    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        displayName: document.getElementById('regDisplayName').value,
        username: document.getElementById('regUsername').value,
        defaultGrade: document.getElementById('regGrade').value,
        password: document.getElementById('regPassword').value
      })
    });
    const out = await res.json();
    if (!out.ok) {
      errEl.textContent = out.error || 'Không thể tạo tài khoản';
      errEl.classList.remove('hidden');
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
  document.getElementById('accRedeemCodeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('accRedeemInput');
    const ok = await redeemCodeIntoAccount(input.value);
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
      requestPlanPurchase({ planId, grade, triggerDeck: deck });
    }
  });

  window.addEventListener('message', (ev) => {
    if (ev.data && ev.data.type === 'DECUONG_REQUEST_UNLOCK' && state.activePlayerDeck) {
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

  document.getElementById('btnCopyAccNo').addEventListener('click', () => {
    copyText(document.getElementById('qrAccNo').textContent, 'Đã sao chép Số tài khoản');
  });
  document.getElementById('btnCopyAmount').addEventListener('click', () => {
    const raw = document.getElementById('qrAmount').dataset.rawAmount || '15000';
    copyText(raw, `Đã sao chép số tiền: ${raw}`);
  });
  document.getElementById('btnCopyMemo').addEventListener('click', () => {
    copyText(document.getElementById('qrMemo').textContent, 'Đã sao chép Nội dung chuyển khoản');
  });

  document.getElementById('orderNotifyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      planId: document.getElementById('modalPlanSelect').value,
      grade: document.getElementById('modalGradeSelect').value,
      buyerContact: document.getElementById('orderBuyerContact').value,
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
      showToast(out.error || 'Không thể gửi đơn');
    }
  });

  document.getElementById('modalActivateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('unlockCodeInput');
    const errEl = document.getElementById('unlockErrorMsg');
    await redeemCodeIntoAccount(input.value, errEl);
  });

  // Admin Studio
  document.getElementById('btnOpenAdmin').addEventListener('click', openAdminModal);
  document.getElementById('btnCloseAdmin').addEventListener('click', closeAdminModal);

  document.querySelectorAll('.admin-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchAdminTab(btn.dataset.tab));
  });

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
    e.target.reset();
    document.getElementById('upPreviewLimit').value = 5;
    document.getElementById('analyzedFileBanner').classList.add('hidden');
    showToast(`Đã đăng ${count} tài liệu mới`);
    await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
    switchAdminTab('decks');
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

  document.getElementById('adminSettingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const newPass = document.getElementById('setAdminPassword').value.trim();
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

    const res = await adminFetch('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
    const out = await res.json();
    if (out.ok) {
      document.getElementById('setAdminPassword').value = '';
      showToast('Đã lưu cấu hình hệ thống & tài khoản Admin');
      await Promise.all([refreshAdminDashboard(), loadBootstrap()]);
    }
  });

  // Auto-refresh account status when student returns to browser tab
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

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!document.getElementById('authModal').classList.contains('hidden')) closeAuthModal();
      else if (!document.getElementById('accountModal').classList.contains('hidden')) closeAccountModal();
      else if (!document.getElementById('checkoutModal').classList.contains('hidden')) closeCheckoutModal();
      else if (!document.getElementById('playerModal').classList.contains('hidden')) closePlayerModal();
      else if (!document.getElementById('adminModal').classList.contains('hidden')) closeAdminModal();
    }
  });
}

initTheme();
bindEvents();
loadBootstrap();
