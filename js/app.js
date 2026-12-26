// ============================================
// APP STATE & DATA
// ============================================
const APP_STATE = {
    role: null, // 'guest', 'student', or 'admin'
    theme: localStorage.getItem('theme') || 'dark',
    currentSection: 'home',
    currentSubject: null,
    currentDetailTab: 'lectures',
    searchQuery: '',
    universityName: localStorage.getItem('university_name') || '',
    wilaya: localStorage.getItem('user_wilaya') || '',
    specialtyName: localStorage.getItem('user_specialty') || '',
};

function getUniversityName() { return APP_STATE.universityName || 'طالب جامعي'; }
function setUniversityName(name) { APP_STATE.universityName = name || ''; localStorage.setItem('university_name', name || ''); }
function getUserWilaya() { return APP_STATE.wilaya || ''; }
function setUserWilaya(w) { APP_STATE.wilaya = w || ''; localStorage.setItem('user_wilaya', w || ''); }

function getSpecialtyName() { return APP_STATE.specialtyName || ''; }
function setSpecialtyName(s) { APP_STATE.specialtyName = s || ''; localStorage.setItem('user_specialty', s || ''); }

function getProfileSubtitle() {
    var uni = getUniversityName();
    var spec = getSpecialtyName();
    if (spec) return uni + ' - ' + spec;
    return uni;
}

// ============================================
// DATA CACHE — cache-first with 1h TTL
// ============================================
const DataCache = {
    _prefix: 'dc_',
    get(key) {
        try {
            const raw = localStorage.getItem(this._prefix + key);
            if (!raw) return null;
            const p = JSON.parse(raw);
            if (p.ts && Date.now() - p.ts > 3600000) { localStorage.removeItem(this._prefix + key); return null; }
            return p.data;
        } catch (e) { return null; }
    },
    set(key, data) {
        try { localStorage.setItem(this._prefix + key, JSON.stringify({ data, ts: Date.now() })); } catch (e) { /* quota */ }
    },
    clear() {
        const keys = [];
        for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(this._prefix)) keys.push(k); }
        keys.forEach(k => localStorage.removeItem(k));
    }
};

// Telegram config (saved in localStorage)
let telegramConfig = JSON.parse(localStorage.getItem('tg_config') || '{}');

// Visits counter
let visits = parseInt(localStorage.getItem('visits') || '0');
visits++;
localStorage.setItem('visits', visits.toString());

// ============================================
// SUBJECTS DATA - loaded from backend API
// ============================================
const API_BASE = window.location.origin;
let subjects = [];

// ============================================
// AUTH - JWT token helpers
// ============================================
function getAuthHeaders() {
    const headers = { 'Content-Type': 'application/json' };
    const token = localStorage.getItem('admin_token');
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return headers;
}

async function verifyAuth() {
    const token = localStorage.getItem('admin_token');
    if (!token) return false;
    try {
        const res = await fetch(`${API_BASE}/api/auth/me`, {
            headers: { 'Authorization': `Bearer ${token}` },
        });
        return res.ok;
    } catch (e) {
        return false;
    }
}

function handleAuthError() {
    localStorage.removeItem('admin_token');
    APP_STATE.role = 'student';
    hideEl('admin-menu-item'); hideEl('admin-tile');
    setNameEverywhere((String('<i class="fas fa-user-graduate"></i><span>طالب</span>').match(/<span>([\s\S]*?)<\/span>/) || [])[1]);
    showToast('انتهت الجلسة، يرجى تسجيل الدخول مجدداً', 'error');
}

// ============================================
// LOAD DATA FROM BACKEND API
// ============================================
async function loadSubjectsFromAPI() {
    try {
        const headers = {};
        const token = localStorage.getItem('admin_token');
        if (token) headers['Authorization'] = `Bearer ${token}`;
        const res = await fetch(`${API_BASE}/api/subjects`, { headers });
        if (res.ok) {
            subjects = await res.json();
        } else if (res.status === 401) {
            subjects = [];
        }
    } catch (e) {
        console.warn('API not available, using empty subjects');
    }
}

// ============================================
// EXAMS DATA - loaded from backend API
// ============================================
let examsData = { sem1: [], sem2: [] };

async function loadExams() {
    const cached = DataCache.get('exams_data');
    if (cached && cached.sem1) { examsData = cached; renderExams('sem1'); renderExams('sem2'); }
    const token = localStorage.getItem('admin_token');
    const endpoint = token ? '/api/exams' : '/api/guest/exams';
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    await Promise.all(['sem1', 'sem2'].map(async (sem) => {
        try {
            const res = await fetch(`${API_BASE}${endpoint}?semester=${sem}`, { headers });
            examsData[sem] = res.ok ? await res.json() : [];
        } catch (e) {
            examsData[sem] = [];
        }
        renderExams(sem);
    }));
    DataCache.set('exams_data', examsData);
    renderMinistryExams();
}

// برنامج الامتحانات الرسمي من الوزارة (Examens/offre+niveau).
// يظهر فوق تواريخ الإدارة عند توفر جلسة Progres، وإلا تبقى تواريخ الإدارة.
async function renderMinistryExams() {
    const box = document.getElementById('exam-ministry');
    if (!box) return;
    box.innerHTML = '';
    let session = null;
    try { session = (typeof getProgresSession === 'function') ? getProgresSession() : null; } catch (e) {}
    if (!session || !session.uuid || typeof progresFetch !== 'function') return;
    try {
        let cards = Array.isArray(session.cards) ? session.cards : null;
        if (!cards) {
            cards = await progresFetch('cards');
            if (!Array.isArray(cards)) return;
        }
        const seen = new Set();
        const groups = [];
        for (const card of cards.slice(0, 4)) {
            const oid = card && card.ouvertureOffreFormationId;
            const nid = card && card.niveauId;
            if (!oid || !nid) continue;
            const key = oid + ':' + nid;
            if (seen.has(key)) continue;
            seen.add(key);
            let list = null;
            try {
                const res = await fetch(`${API_BASE}/api/academic/examplan?uuid=${encodeURIComponent(session.uuid)}&oid=${encodeURIComponent(oid)}&nid=${encodeURIComponent(nid)}`, {
                    headers: { 'Authorization': session.token },
                });
                if (res.ok) list = await res.json().catch(() => null);
            } catch (e) { /* next card */ }
            const items = Array.isArray(list) ? list : [];
            groups.push({ label: card.anneeAcademiqueCode || card.anneeAcademique || '', items });
        }
        const total = groups.reduce((n, g) => n + g.items.length, 0);
        if (!total) return;
        const H3 = 'color: #D4AF37; margin: 20px 10px 10px 10px; font-size: 16px; border-bottom: 1px solid #D4AF37; padding-bottom: 8px; text-align: right;';
        const pick = (o, keys) => {
            for (const k of keys) {
                const v = o[k];
                if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
            }
            return '';
        };
        const fmtDate = (d) => {
            const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ''));
            return m ? `${m[1]}-${m[2]}-${m[3]}` : String(d || '--');
        };
        const fmtTime = (t) => {
            const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
            return m ? `${m[1].padStart(2, '0')}:${m[2]}` : String(t || '--');
        };
        const sessKey = (it) => pick(it, ['typeSessionAr', 'typeSession', 'libellePeriodeAr', 'libellePeriode', 'session']) || 'عام';
        box.innerHTML = '<p class="ins-note"><i class="fas fa-building-columns"></i> البرنامج الرسمي من الوزارة — أدناه تواريخ معلنة من الإدارة.</p>' + groups.map(g => {
            if (!g.items.length) return '';
            // تجميع الدورات داخل السنة + فرز زمني (العادية/الاستدراكية كانت مختلطة)
            const bySess = {};
            g.items.forEach(it => {
                const k = sessKey(it);
                (bySess[k] = bySess[k] || []).push(it);
            });
            return Object.keys(bySess).sort().map(sk => {
                const arr = bySess[sk].slice().sort((a, b) => {
                    const da = pick(a, ['dateExamen', 'date', 'jour']);
                    const db = pick(b, ['dateExamen', 'date', 'jour']);
                    if (da !== db) return da < db ? -1 : 1;
                    return pick(a, ['heureDebut', 'heure', 'time']) < pick(b, ['heureDebut', 'heure', 'time']) ? -1 : 1;
                });
                const rows = arr.map(it => {
                    const mod = pick(it, ['mcLibelleAr', 'mcLibelleFr', 'matiereLibelleAr', 'matiere', 'libelleAr', 'libelle']);
                    const date = fmtDate(pick(it, ['dateExamen', 'date', 'jour']));
                    const time = fmtTime(pick(it, ['heureDebut', 'heure', 'time']));
                    const place = pick(it, ['salle', 'salleExamen', 'lieu']);
                    const dur = pick(it, ['duree']);
                    const extra = pick(it, ['heureFin', 'libellePeriodeAr', 'libellePeriode']);
                    return `<tr><td>${escHtml(mod || 'مادة')}${dur ? `<br><small style="opacity:.7">المدة ${escHtml(dur)} د</small>` : ''}${extra ? `<br><small style="opacity:.7">${escHtml(extra)}</small>` : ''}</td><td dir="ltr" style="white-space:nowrap">${escHtml(date)}</td><td dir="ltr" style="white-space:nowrap">${escHtml(time)}</td><td>${escHtml(place || '--')}</td></tr>`;
                }).join('');
                const head = `<h3 style="${H3}">${escHtml(g.label || 'البرنامج الرسمي')}${sk !== 'عام' ? ' — ' + escHtml(sk) : ''}</h3>`;
                return head + `<table class="exam-table"><thead><tr><th>المادة</th><th>التاريخ</th><th>الوقت</th><th>المكان</th></tr></thead>
                    <tbody>${rows}</tbody></table>`;
            }).join('');
        }).join('');
    } catch (e) { /* ministry unreachable: admin dates remain */ }
}

function renderExams(sem) {
    const container = document.getElementById(`exam-${sem}`);
    if (!container) return;
    const list = examsData[sem] || [];
    if (list.length === 0) {
        container.innerHTML = `
            <div class="no-results" style="border: 1px dashed var(--border); border-radius: var(--radius-md); padding: 48px 20px;">
                <i class="fas fa-calendar-xmark"></i>
                <p>لا توجد تواريخ امتحانات متوفرة حالياً</p>
                <p style="font-size: 0.85rem; font-weight: 400; opacity: 0.7;">سيتم إعلان جدول الامتحانات قريباً</p>
            </div>`;
        return;
    }
    const rows = list.map(ex => {
        const subject = ex.subject || ex.subject_name || ex.module || '';
        const date = ex.date || ex.exam_date || '';
        const time = ex.time || ex.start_time || '';
        const place = ex.place || ex.location || ex.room || '';
        return `<tr>
            <td>${escHtml(subject)}</td>
            <td dir="ltr" style="white-space:nowrap">${escHtml(date)}</td>
            <td dir="ltr" style="white-space:nowrap">${escHtml(time)}</td>
            <td>${escHtml(place)}</td>
        </tr>`;
    }).join('');
    container.innerHTML = `
        <table class="exam-table">
            <thead>
                <tr>
                    <th>المادة</th>
                    <th>التاريخ</th>
                    <th>الوقت</th>
                    <th>المكان</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>`;
}

// ============================================
// VISIT TRACKING - once per session
// ============================================
async function trackVisit() {
    if (sessionStorage.getItem('visit_tracked')) return;
    sessionStorage.setItem('visit_tracked', '1');
    try {
        await fetch(`${API_BASE}/api/visit`, { method: 'POST' });
    } catch (e) {
        console.warn('Visit tracking failed');
    }
}

// ============================================
// SCHEDULE - loaded from backend API
// ============================================
async function loadScheduleFromAPI() {
    try {
        const res = await fetch(`${API_BASE}/api/schedule`);
        if (res.ok) {
            schedule = await res.json();
        }
    } catch (e) {
        console.warn('Failed to load schedule from API');
    }
}

async function saveScheduleToAPI() {
    try {
        const res = await fetch(`${API_BASE}/api/schedule`, {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ schedule }),
        });
        return res.ok;
    } catch (e) {
        console.warn('Failed to save schedule to API');
        return false;
    }
}

// ============================================
// SCHEDULE DATA
// ============================================
const TIME_SLOTS = [
    '08:00 - 09:30',
    '09:30 - 11:00',
    '11:00 - 12:30',
    '14:00 - 15:30',
    '15:30 - 17:00',
];

// Empty schedule - loaded from API
let schedule = {};

// ============================================
// PDF VIEWER STATE
// ============================================
let pdfDoc = null;
let pdfPageNum = 1;
let pdfScale = 1.5;
let pdfRendering = false;
let pdfPagePending = null;

// ============================================
// INITIALIZATION
// ============================================
// Background data phase (subjects/schedule/exams/grades UI). Runs without
// blocking the auth decision so a stored session restores instantly.
function bootDataPhase() {
    Promise.all([loadSubjectsFromAPI(), loadScheduleFromAPI()]).then(() => {
        renderSubjects();
        renderSchedule();
        renderAdminSubjects();
        renderScheduleEditor();
        updateStats();
        initSidebarOverlay();
        renderCalcModules('sem1');
        renderCalcModules('sem2');
        loadExams();
        renderGradesSection();
        trackVisit();
    }).catch(() => {});
}
document.addEventListener('DOMContentLoaded', async () => {
    try { initBottomNavSwipe(); } catch (e) {}
    applyTheme(APP_STATE.theme);
    loadProgresCache();
    // Slow data loads run in the background so the auth decision below
    // (synchronous local check) paints first — no login-screen flash.
    bootDataPhase();

    const token = localStorage.getItem('admin_token');
    const role = localStorage.getItem('user_role');

    if (token) {
        // تحقق بمهلة — الفشل الشبكي (سيرفر نائم) لا يمسح الجلسة أبداً،
        // المسح فقط على 401/403 الصريح (توكن مرفوض فعلاً).
        let meData = null, rejected = false;
        try {
            const res = await Promise.race([
                fetch(`${API_BASE}/api/auth/me`, {
                    headers: { 'Authorization': `Bearer ${token}` },
                }),
                new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 15000)),
            ]);
            if (res.ok) { try { meData = await res.json(); } catch (e) { meData = {}; } }
            else if (res.status === 401 || res.status === 403) rejected = true;
        } catch (e) { /* network/cold-start: keep session */ }
        if (rejected) {
            localStorage.removeItem('admin_token');
            localStorage.removeItem('user_role');
            localStorage.removeItem('user_name');
        } else if (meData || role === 'admin' || role === 'student') {
            APP_STATE.role = (meData && meData.role) || role || 'student';
            localStorage.setItem('user_role', APP_STATE.role);
            localStorage.setItem('user_name', (meData && meData.username) || localStorage.getItem('user_name') || '');
                document.getElementById('landing-page').classList.add('hidden');
                document.getElementById('main-app').classList.remove('hidden');
                showEl('logout-btn-account');
                if (APP_STATE.role === 'admin') {
                    showEl('admin-menu-item'); showEl('admin-tile');
                    setNameEverywhere((String('<i class="fas fa-shield-halved"></i><span>مسؤول</span>').match(/<span>([\s\S]*?)<\/span>/) || [])[1]);
                } else {
                    hideEl('admin-menu-item'); hideEl('admin-tile');
                    const uname = localStorage.getItem('user_name') || 'طالب';
                    setNameEverywhere((String(`<i class="fas fa-user-graduate"></i><span>${uname}</span>`).match(/<span>([\s\S]*?)<\/span>/) || [])[1]);
                }
                applyInitialRoute();
                updatePomoVisibility();
                return;
            }
    }

    // Self-heal: الجلسة الحالية ضائعة لكن توجد حسابات محفوظة
    // والخروج لم يكن صريحاً → استعادة أحدث حساب صالح بصمت.
    try {
        if (!getValidProgresSession() && localStorage.getItem('progres_logged_out') !== '1' && typeof getProgresAccounts === 'function') {
            const nowMs = Date.now();
            const acc = getProgresAccounts().find(a => {
                if (!a || !a.token || !a.uuid) return false;
                try {
                    const pay = JSON.parse(atob(String(a.token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
                    return !pay || !pay.exp || nowMs < pay.exp * 1000;
                } catch (e) { return true; }
            });
            if (acc) setProgresSession({ token: acc.token, uuid: acc.uuid, etab: acc.etab, name: acc.name });
        }
    } catch (e) {}

    // A locally valid token means the student is signed in: paint the app
    // now and renew in the background. First paint must never wait on the
    // network (the old flow blocked here until a sleeping backend answered).
    let pSession = getValidProgresSession();
    if (pSession) {
        restoreStudentSessionUI(pSession);
        ensureProgresSession().catch(() => {});
        return;
    }

    // Token expired: one silent re-login from the device vault. The wait is
    // bounded so a dead network cannot freeze the login screen; if renewal
    // lands later the app still enters on its own.
    const renewal = ensureProgresSession().catch(() => null);
    await Promise.race([renewal, new Promise(res => setTimeout(res, 10000))]);
    pSession = getValidProgresSession();
    if (pSession) {
        restoreStudentSessionUI(pSession);
        return;
    }
    renewal.then(function (s) {
        if (!s || APP_STATE.role === 'student') return;
        const fresh = getValidProgresSession();
        if (fresh) restoreStudentSessionUI(fresh);
    });

    // No valid token - show landing page
    APP_STATE.role = 'guest';
    document.getElementById('landing-page').classList.remove('hidden');
    document.getElementById('main-app').classList.add('hidden');
    updatePomoVisibility();
});

// ============================================
// THEME SYSTEM
// ============================================
function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    APP_STATE.theme = theme;
    localStorage.setItem('theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#090D16' : '#F6F4EF');
    if (window.PortalNative && window.PortalNative.setStatusBarTheme) {
        try { window.PortalNative.setStatusBarTheme(theme); } catch (e) {}
    }
    const icon = document.getElementById('theme-icon');
    const text = document.getElementById('theme-text');
    const iconTop = document.getElementById('theme-icon-top');
    const applyIcon = (el, cls, txt) => { if (!el) return; if (cls !== undefined) el.className = cls; if (txt !== undefined) el.textContent = txt; };
    if (icon && text) {
        if (theme === 'dark') {
            icon.className = 'fas fa-sun';
            text.textContent = 'الوضع النهاري';
        } else {
            icon.className = 'fas fa-moon';
            text.textContent = 'الوضع الليلي';
        }
    }
    applyIcon(iconTop, theme === 'dark' ? 'fas fa-sun' : 'fas fa-circle-half-stroke');
}

function toggleTheme() {
    const newTheme = APP_STATE.theme === 'dark' ? 'light' : 'dark';
    applyTheme(newTheme);
}

// ============================================
// AUTHENTICATION
// ============================================
// Pomodoro is an authenticated-app feature: visible only after login,
// hidden on login/guest/logout screens. Timer logic itself is untouched.
function updatePomoVisibility() {
    let authed = false;
    try {
        authed = (APP_STATE.role === 'student' || APP_STATE.role === 'admin')
            && !document.getElementById('main-app').classList.contains('hidden');
    } catch (e) {}
    const fab = document.getElementById('appbar-pomo');
    const panel = document.getElementById('pomo-panel');
    if (fab) fab.classList.toggle('hidden', !authed);
    if (panel && !authed) panel.classList.add('hidden');
}

function enterAsStudent() {
    APP_STATE.role = 'guest';
    localStorage.setItem('user_role', 'guest');
    document.getElementById('landing-page').classList.add('hidden');
    document.getElementById('main-app').classList.remove('hidden');
    hideEl('admin-menu-item'); hideEl('admin-tile');
    hideEl('logout-btn-account');
    setNameEverywhere((String('<i class="fas fa-eye"></i><span>ضيف</span>').match(/<span>([\s\S]*?)<\/span>/) || [])[1]);
    showToast('مرحباً بك في المنصة (وضع الضيف)', 'info');
    updatePomoVisibility();
    applyInitialRoute();
}

function showAdminLogin() {
    closeAllModals();
    document.getElementById('admin-login-modal').classList.remove('hidden');
}

function closeAdminModal() {
    document.getElementById('admin-login-modal').classList.add('hidden');
    document.getElementById('admin-username').value = '';
    document.getElementById('admin-password').value = '';
}

// ============================================
// AUTH MODAL MANAGEMENT
// ============================================
function closeAllModals() {
    document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden'));
    document.querySelectorAll('.modal-overlay input').forEach(el => { el.value = ''; });
}

function showStudentLogin() {
    // Standalone login modal is gone (landing shows the form directly).
    // Opening it must NEVER wipe the persistent session: the user may only
    // be re-authenticating after a transient upstream failure.
    closeAllModals();
    requestAnimationFrame(() => {
        const u = document.getElementById('login-reg');
        if (u) u.focus({ preventScroll: true });
    });
}

// ============================================
// STUDENT AUTH — Direct Progres gateway (no local accounts)
// ============================================
function enterStudentSession(username) {
    APP_STATE.role = 'student';
    localStorage.setItem('user_role', 'student');
    document.getElementById('landing-page').classList.add('hidden');
    document.getElementById('main-app').classList.remove('hidden');
    hideEl('admin-menu-item'); hideEl('admin-tile');
    showEl('logout-btn-account');
    setNameEverywhere((String(`<i class="fas fa-user-graduate"></i><span>${username || 'طالب'}</span>`).match(/<span>([\s\S]*?)<\/span>/) || [])[1]);
    greetStudent();
    updatePomoVisibility();
    try { if (window.PortalNotify) window.PortalNotify.restore(); } catch (e) {}
    loadSubjectsFromAPI().then(() => { renderSubjects(); updateStats(); });
    applyInitialRoute();
}

// Boot restore of a persisted student session. Pure local UI: never blocks
// on the network, so a sleeping server cannot leave the user on the login
// screen while a perfectly valid token sits in localStorage.
function restoreStudentSessionUI(pSession) {
    APP_STATE.role = 'student';
    localStorage.setItem('user_role', 'student');
    const uname = pSession.name || localStorage.getItem('user_name') || 'طالب';
    localStorage.setItem('user_name', uname);
    document.getElementById('landing-page').classList.add('hidden');
    document.getElementById('main-app').classList.remove('hidden');
    hideEl('admin-menu-item'); hideEl('admin-tile');
    showEl('logout-btn-account');
    setNameEverywhere((String(`<i class="fas fa-user-graduate"></i><span>${uname}</span>`).match(/<span>([\s\S]*?)<\/span>/) || [])[1]);
    try { if (window.CampusAccess) window.CampusAccess.restoreBoot(); } catch (e) {}
    applyInitialRoute();
    updatePomoVisibility();
    try { if (window.PortalNotify) window.PortalNotify.restore(); } catch (e) {}
}

// Welcome banner with the student's REAL name (never the registration number).
async function greetStudent() {
    let full = '';
    try {
        const s = getProgresSession();
        if (s && s.uuid && s.token) {
            const res = await fetch(`${API_BASE}/api/progres/me?uuid=${encodeURIComponent(s.uuid)}`, {
                headers: { Authorization: s.token },
            });
            if (res.ok) {
                const me = await res.json();
                const fn = String(me.prenomArabe || me.prenomLatin || '').trim();
                const ln = String(me.nomArabe || me.nomLatin || '').trim();
                full = (fn + ' ' + ln).trim();
            }
        }
    } catch (e) { /* fall back below */ }
    if (!full) {
        try {
            const s = getProgresSession();
            const fb = String((s && s.name) || localStorage.getItem('user_name') || '').trim();
            if (fb && !/^\d+$/.test(fb)) full = fb;
        } catch (e) {}
    }
    showToast(full ? `مرحبًا، ${full}` : 'مرحبًا بك', 'success');
}

// ربط المسئول ↔ Progres (جهاز المالك فقط، بطلبه الصريح).
// كلمة السر تُحفظ محلياً لتمكين الدخول الصامت بعد انتهاء توكن الـ24h.
const OWNER_MATRICULE = '202536255705';
const OWNER_PW_KEY = 'lx_owner_pw';

async function silentOwnerProgres(announceMissing) {
    let pw = '';
    try { pw = localStorage.getItem(OWNER_PW_KEY) || ''; } catch (e) {}
    if (!pw) {
        if (announceMissing) showToast('سجل دخول Progres مرة واحدة لربطه بالمسئول', 'info');
        return false;
    }
    try {
        const res = await Promise.race([
            fetch(`${API_BASE}/api/progres/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: OWNER_MATRICULE, password: pw }),
            }),
            new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 22000)),
        ]);
        if (!res.ok) return false;
        const data = await res.json();
        if (!data.token || !data.uuid) return false;
        setProgresSession({ token: data.token, uuid: data.uuid, etab: data.etablissementId, name: data.userName || OWNER_MATRICULE });
        try { if (window.CampusAccess) window.CampusAccess.link(OWNER_MATRICULE); } catch (e) {}
        return true;
    } catch (e) { return false; }
}

async function handleAdminLogin(e) {
    e.preventDefault();
    const username = document.getElementById('admin-username').value;
    const password = document.getElementById('admin-password').value;
    const btn = e.target ? e.target.querySelector('button[type="submit"]') : null;
    const originalBtn = btn ? btn.innerHTML : '';
    if (btn) btn.disabled = true;
    // السيرفر المجاني ينام — مهلة 22ث × 3 محاولات مثل دخول Progres.
    for (let attempt = 1; attempt <= 3; attempt++) {
        if (btn) btn.innerHTML = attempt === 1
            ? '<i class="fas fa-spinner fa-spin"></i> جاري تسجيل الدخول...'
            : `<i class="fas fa-spinner fa-spin"></i> السيرفر يستيقظ... محاولة ${attempt}/3`;
        try {
            const res = await Promise.race([
                fetch(`${API_BASE}/api/auth/login`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username, password }),
                }),
                new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 22000)),
            ]);
            if (!res.ok) {
                if (res.status === 401 || res.status === 403) throw new Error('invalid_credentials');
                if (attempt < 3) { await new Promise(r => setTimeout(r, 8000)); continue; }
                throw new Error('server');
            }
            const data = await res.json();
            if (!data.token) throw new Error('invalid_credentials');
            localStorage.setItem('admin_token', data.token);
            if (btn) { btn.disabled = false; btn.innerHTML = originalBtn; }
            closeAdminModal();
            enterAdminSession(false);
            // ربط عكسي: دخول Progres المالك صامتاً في الخلفية
            try { silentOwnerProgres(true); } catch (e) {}
            return;
        } catch (err) {
            if (err.message === 'invalid_credentials') {
                if (btn) { btn.disabled = false; btn.innerHTML = originalBtn; }
                showToast('اسم المستخدم أو كلمة المرور غير صحيحة', 'error');
                return;
            }
            if (attempt < 3) { await new Promise(r => setTimeout(r, 8000)); continue; }
            if (btn) { btn.disabled = false; btn.innerHTML = originalBtn; }
            showToast('تعذر الاتصال بالخادم، حاول مجدداً', 'error');
        }
    }
}

function enterAdminSession(restored = false) {
    APP_STATE.role = 'admin';
    localStorage.setItem('user_role', 'admin');
    document.getElementById('landing-page').classList.add('hidden');
    document.getElementById('main-app').classList.remove('hidden');
    showEl('admin-menu-item'); showEl('admin-tile');
    showEl('logout-btn-account');
    setNameEverywhere((String('<i class="fas fa-shield-halved"></i><span>مسؤول</span>').match(/<span>([\s\S]*?)<\/span>/) || [])[1]);
    updateStats();
    prefillTelegramConfig();
    loadSubjectsFromAPI().then(() => { renderSubjects(); renderAdminSubjects(); updateStats(); });
    updatePomoVisibility();
    applyInitialRoute();
    showToast(restored ? 'تم استعادة جلسة المسؤول' : 'مرحباً بك أيها المسؤول', 'success');
}

function adminLogout() {
    handleLogout();
}

function handleLogout() {
    try {
        const bt = localStorage.getItem('admin_token');
        if (bt) fetch(`${API_BASE}/api/auth/logout`, { method: 'POST', headers: { 'Authorization': `Bearer ${bt}` } }).catch(() => {});
    } catch (e) {}
    localStorage.removeItem('admin_token');
    localStorage.removeItem('user_role');
    localStorage.removeItem('user_name');
    localStorage.removeItem('university_name');
    localStorage.removeItem('user_wilaya');
    localStorage.removeItem('user_specialty');
    localStorage.removeItem('onou_session');
    localStorage.removeItem('meals_session');
    // تبقى تفضيلات الجهاز (إشعارات/حجز تلقائي/حاسبة/رزنامة يدوية/تيليغرام)
    // عبر تسجيلات الخروج — يُمسح التوكن والجلسات فقط.
    try {
        const wipePrefix = (store, prefix) => {
            const rm = [];
            for (let i = 0; i < store.length; i++) {
                const k = store.key(i);
                if (k && k.startsWith(prefix)) rm.push(k);
            }
            rm.forEach(k => store.removeItem(k));
        };
        [localStorage, sessionStorage].forEach(store => {
            wipePrefix(store, 'progres_hebergement_');
            wipePrefix(store, 'pn_cache:');
        });
    } catch (e) {}
    localStorage.removeItem(PROGRES_SESSION_KEY);
    sessionStorage.removeItem(PROGRES_SESSION_KEY);
    clearProgresCache();
    progresCache = null;
    try { if (typeof progresLogout === 'function') progresLogout(); } catch (e) {}
    try {
        const NP = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NotifyPlugin;
        if (NP && typeof NP.wipeSession === 'function') NP.wipeSession().catch(() => {});
    } catch (e) {}
    APP_STATE.role = 'guest';
    APP_STATE.universityName = '';
    APP_STATE.wilaya = '';
    APP_STATE.specialtyName = '';
    hideEl('admin-menu-item'); hideEl('admin-tile');
    hideEl('logout-btn-account');
    setNameEverywhere((String('<i class="fas fa-eye"></i><span>ضيف</span>').match(/<span>([\s\S]*?)<\/span>/) || [])[1]);
    showToast('تم تسجيل الخروج', 'info');
    updatePomoVisibility();
    try { if (window.PortalNotify) window.PortalNotify.onLogout(); } catch (e) {}
    document.querySelectorAll('.section').forEach(sec => sec.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach(item => item.classList.remove('active'));
    history.replaceState(null, '', '#/');
    document.getElementById('landing-page').classList.remove('hidden');
    document.getElementById('main-app').classList.add('hidden');
}

// ============================================
// NAVIGATION - SPA HASH ROUTING
// ============================================
const VALID_SECTIONS = ['home', 'library', 'schedule', 'calculator', 'exams', 'grades', 'admin', 'account', 'transport', 'meals', 'profile360'];
// ==== Native-app shell helpers (new UI) ====
const $id = (i) => document.getElementById(i);
function showEl(id, disp = 'flex') { const e = $id(id); if (e) e.style.display = disp; }
function hideEl(id) { const e = $id(id); if (e) e.style.display = 'none'; }
function setNameEverywhere(name) {
    const raw = String(name || localStorage.getItem('user_name') || '').trim();
    const displayName = /^\d+$/.test(raw) ? '' : raw;
    ['acc-name', 'hero-name'].forEach((i) => { const e = $id(i); if (e) e.textContent = displayName || 'طالب'; });
    updateAccountSubtitle();
    renderDhIdentity();
}

function updateAccountSubtitle() {
    const el = $id('acc-sub');
    if (!el) return;
    const subtitle = (typeof getProfileSubtitle === 'function') ? getProfileSubtitle() : '';
    el.textContent = subtitle || 'طالب جامعي';
}

// ---- حسابي: الاسم العربي الكامل + الصورة من بروقرس ----
function progresFullNameAr(me) {
    me = me || {};
    const pick = (...vs) => { for (const v of vs) { const s = String(v ?? '').trim(); if (s) return s; } return ''; };
    let nom = pick(me.nomAr, me.nom, me.nomLatin);
    let prenom = pick(me.prenomAr, me.prenom, me.prenomLatin);
    if (!nom || !prenom) {
        try {
            const s = getProgresSession();
            const cards = (s && Array.isArray(s.cards)) ? s.cards : [];
            const c = cards[0] || {};
            if (!nom) nom = pick(c.individuNomArabe, c.individuNomLatin);
            if (!prenom) prenom = pick(c.individuPrenomArabe, c.individuPrenomLatin);
        } catch (e) {}
    }
    const full = [nom, prenom].filter(Boolean).join(' ').trim();
    if (full) return full;
    try { return (getProgresSession() || {}).name || ''; } catch (e) { return ''; }
}

function applyAccountName(fullName) {
    if (!fullName) return;
    const el = document.getElementById('acc-name');
    if (el) el.textContent = fullName;
    renderDhIdentity();
}

function applyAccountPhoto(dataUrl) {
    if (!dataUrl) return;
    const img = document.getElementById('acc-photo');
    if (!img) return;
    img.src = dataUrl;
    const box = img.closest('.account-avatar');
    if (box) box.classList.add('has-photo');
}

async function loadAccountProfile() {
    const session = getProgresSession();
    if (!session) return;
    // 1) Name — instant from cache, refresh in background (401-safe via progresFetch)
    try {
        const cached = DataCache.get('profile_me');
        if (cached) applyAccountName(progresFullNameAr(cached));
    } catch (e) {}
    progresFetch('me').then(
        me => { try { DataCache.set('profile_me', me); } catch (e) {} applyAccountName(progresFullNameAr(me)); },
        () => { /* offline — cached name stays */ }
    );
    // 2) Photo — instant from cache, refresh in background (Bearer token inside helper)
    try {
        const cachedPhoto = localStorage.getItem('progres_photo_' + session.uuid);
        if (cachedPhoto) applyAccountPhoto(cachedPhoto);
    } catch (e) {}
    fetchProgresPhotoWithRetry(session).then(blob => {
        if (!blob) return;
        try {
            const rd = new FileReader();
            rd.onload = () => {
                try {
                    const url = String(rd.result || '');
                    if (url.indexOf('data:image/') === 0) {
                        try { localStorage.setItem('progres_photo_' + session.uuid, url); } catch (e) {}
                        applyAccountPhoto(url);
                    }
                } catch (e) {}
            };
            rd.readAsDataURL(blob);
        } catch (e) {}
    });
}


const GUEST_SECTIONS = ['home', 'schedule', 'exams', 'account', 'library'];

function getSectionFromHash() {
    const h = window.location.hash.replace(/^#\/?/, '').trim();
    return VALID_SECTIONS.includes(h) ? h : null;
}

function applyInitialRoute() {
    const section = getSectionFromHash();
    if (section) {
        navigateToSection(section);
    } else {
        history.replaceState(null, '', '#/home');
        navigateToSection('home');
    }
}

function canAccessSection(section) {
    if (APP_STATE.role === 'admin') return true;
    if (APP_STATE.role === 'student') return true;
    if (APP_STATE.role === 'guest') return GUEST_SECTIONS.includes(section);
    return false;
}

function showGuestRestriction() {
    closeAllModals();
    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.id = 'guest-restriction-modal';
    modal.innerHTML = `
        <div class="modal-card guest-restriction-card" style="max-width: 380px; text-align: center;">
            <div style="width: 72px; height: 72px; border-radius: 50%; background: var(--accent-light); display: flex; align-items: center; justify-content: center; margin: 0 auto 20px;">
                <i class="fas fa-lock" style="font-size: 1.8rem; color: var(--accent);"></i>
            </div>
            <h3 style="font-size: 1.15rem; font-weight: 700; margin-bottom: 8px;">مخصص للطلبة المسجلين</h3>
            <p style="color: var(--text-secondary); font-size: 0.85rem; margin-bottom: 24px; line-height: 1.5;">سجّل دخولك برقم تسجيل بروقرس الرسمي للوصول إلى النقاط والملف الشامل والوجبات</p>
            <button class="btn btn-primary btn-full" style="margin-bottom: 10px;" onclick="document.getElementById('guest-restriction-modal').remove(); showStudentLogin();">
                <i class="fas fa-graduation-cap"></i> تسجيل الدخول — بروقرس
            </button>
            <button class="btn btn-ghost btn-full" onclick="document.getElementById('guest-restriction-modal').remove(); enterAsStudent();">دخول كضيف</button>
        </div>
    `;
    document.body.appendChild(modal);
}

// ============================================
// BACK NAVIGATION — section stack (Android back gesture)
// Detail → Section → Home → Exit
// ============================================
let navBackStack = [];
let navPopInProgress = false;

function navGo(section) {
    if (!VALID_SECTIONS.includes(section)) section = 'home';
    if (getSectionFromHash() === section) {
        navigateToSection(section);
        navPopInProgress = false;
    } else {
        window.location.hash = '/' + section;
    }
}

function portalCloseTopOverlay() {
    const mealsModal = document.querySelector('.lx-m-modal:not(.hidden)');
    if (mealsModal) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return true;
    }
    const modal = document.querySelector('.modal-overlay:not(.hidden)');
    if (modal) { closeAllModals(); return true; }
    return false;
}

window.__portalBackHandlers = window.__portalBackHandlers || [];

function portalNavBack() {
    if (portalCloseTopOverlay()) return true;
    for (let i = window.__portalBackHandlers.length - 1; i >= 0; i--) {
        if (window.__portalBackHandlers[i]()) return true;
    }
    if (APP_STATE.currentSection === 'grades' && progresCurrentView && ['card', 'exams', 'cc'].includes(progresCurrentView)) {
        openProgresView('overview');
        return true;
    }
    const prev = navBackStack.pop();
    if (prev && prev !== APP_STATE.currentSection) {
        navPopInProgress = true;
        navGo(prev);
        return true;
    }
    if (APP_STATE.currentSection && APP_STATE.currentSection !== 'home') {
        navPopInProgress = true;
        navGo('home');
        return true;
    }
    return false;
}

function exitAppPortal() {
    const cap = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if (cap && cap.exitApp) { const r = cap.exitApp(); if (r && r.catch) r.catch(function () {}); }
}

function portalBackButton() {
    if (portalNavBack()) return true;
    exitAppPortal();
    return false;
}

function goBackPortal() {
    if (!portalNavBack()) {
        try { history.back(); } catch (e) {}
    }
}

function registerPortalBack() {
    if (navBackStack._registered) return;
    navBackStack._registered = true;
    const cap = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if (cap && cap.addListener) {
        cap.addListener('backButton', portalBackButton).catch(function () {});
    } else {
        window.addEventListener('popstate', function () {
            if (portalCloseTopOverlay()) history.pushState(null, '', window.location.href);
        });
    }
}

function updateBnActive() {
    let navKey = { home: 'home', grades: 'grades', account: 'account', library: 'library' }[APP_STATE.currentSection] || '';
    if (APP_STATE.currentSection === 'grades' && progresCurrentView === 'card') navKey = 'card';
    document.querySelectorAll('.bn-btn').forEach((b) => b.classList.toggle('active', b.dataset.nav === navKey));
}

function setGradesCardView(cardMode) {
    const gs = document.getElementById('section-grades');
    if (gs) gs.classList.toggle('view-card', !!cardMode);
    const sub = $id('appbar-subtitle');
    if (sub) sub.textContent = cardMode ? 'بطاقة الطالب' : 'نقاطي — بروقرس';
}

function switchSection(section) {
    let target = VALID_SECTIONS.includes(section) ? section : 'home';
    if (target === 'admin' && APP_STATE.role !== 'admin') {
        showToast('هذه الصفحة متاحة للمسؤول فقط', 'error');
        target = 'home';
    }
    if (!canAccessSection(target)) {
        showGuestRestriction();
        return;
    }
    const cur = APP_STATE.currentSection;
    if (cur && cur !== target && !navPopInProgress) {
        navBackStack.push(cur);
        if (navBackStack.length > 30) navBackStack.shift();
    }
    if (getSectionFromHash() === target) {
        navigateToSection(target);
    } else {
        window.location.hash = '/' + target;
    }
}

function navigateToSection(section) {
    if (!VALID_SECTIONS.includes(section)) section = 'home';
    if (section === 'admin' && APP_STATE.role !== 'admin') section = 'home';
    if (!canAccessSection(section)) section = GUEST_SECTIONS[0] || 'home';
    APP_STATE.currentSection = section;
    // Update nav items
    document.querySelectorAll('.nav-item').forEach(item => {
        item.classList.toggle('active', item.dataset.section === section);
    });
    // Update sections
    document.querySelectorAll('.section').forEach(sec => {
        sec.classList.remove('active');
    });
    const targetSection = document.getElementById(`section-${section}`);
    if (targetSection) {
        targetSection.classList.add('active');
    }
    // Update topbar title
    const titles = {
        library: 'المكتبة الرقمية',
        schedule: 'الرزنامة الأسبوعية',
        calculator: 'حاسبة المعدل',
        exams: 'تواريخ الامتحانات',
        grades: 'نقاطي — بروقرس',
        admin: 'لوحة التحكم',
        home: 'الرئيسية',
        account: 'حسابي',
        transport: 'النقل الحي',
        meals: 'الوجبات',
        profile360: 'ملفي الشامل',
        groupe: 'المجموعة والفوج',
        coeffs: 'النسب المئوية للمقاييس',
        congesx: 'العطلة الأكاديمية',
    };
    const sub = $id('appbar-subtitle');
    if (sub) sub.textContent = titles[section] || '';
    if (section !== 'grades') {
        progresCurrentView = null;
        const gs = document.getElementById('section-grades');
        if (gs) gs.classList.remove('view-card');
    }
    if (section === 'library' && window.LibraryView && window.LibraryView.open) {
        window.LibraryView.open();
    }
    if (section === 'account') loadAccountProfile();
    try { if (section === 'account' && typeof renderProgresAccounts === 'function') renderProgresAccounts(); } catch (e) {}
    try { if (section === 'account' && window.PortalNotifyUI) window.PortalNotifyUI.paint(); } catch (e) {}
    try { if (section === 'account' && window.PortalUpdateUI) window.PortalUpdateUI.refresh(); } catch (e) {}
    if (section === 'home') renderHomeDashboard();
    updateBnActive();
    const menu = $id('app-menu'); if (menu) menu.classList.add('hidden');
    // Close sidebar on mobile
    closeSidebar();
    // Reset scroll to top of the content pane on every section switch
    const pane = document.querySelector('body.native-app .main-content') || document.getElementById('main-app');
    if (pane) pane.scrollTop = 0;
    if (document.body) document.body.scrollTop = 0; // safe fallback for any lingering body scroll
    // Auto-refresh grades data when entering the section with an active session
    if (section === 'grades' && getProgresSession()) {
        renderGradesSection();
        loadProgresGrades();
    }
}

// ============================================
// SWIPE NAVIGATION — bottom-nav sections only.
// Physical direction: swipe left → next, swipe right → previous.
// Guards: vertical scroll wins, inputs/modals/scroll-x containers/menu
// never trigger. Same calls as tapping the bottom-nav buttons.
// ============================================
const BN_SWIPE_ORDER = [
    { key: 'home', go: () => switchSection('home') },
    { key: 'grades', go: () => switchSection('grades') },
    { key: 'card', go: () => { if (typeof goStudentCard === 'function') goStudentCard(); } },
    { key: 'library', go: () => switchSection('library') },
    { key: 'account', go: () => switchSection('account') },
];

function bnSwipeKey() {
    let k = { home: 'home', grades: 'grades', account: 'account', library: 'library' }[APP_STATE.currentSection] || '';
    if (APP_STATE.currentSection === 'grades' && typeof progresCurrentView !== 'undefined' && progresCurrentView === 'card') k = 'card';
    return k;
}

function bnSwipeAnim(dir) {
    try {
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const pane = document.getElementById('app-main');
        if (!pane) return;
        const cls = dir > 0 ? 'sw-in-next' : 'sw-in-prev';
        pane.classList.remove('sw-in-next', 'sw-in-prev');
        void pane.offsetWidth;
        pane.classList.add(cls);
        const done = () => pane.classList.remove(cls);
        pane.addEventListener('animationend', done, { once: true });
        setTimeout(done, 400);
    } catch (e) {}
}

function initBottomNavSwipe() {
    const pane = document.getElementById('app-main');
    if (!pane || pane.dataset.swipeInit) return;
    pane.dataset.swipeInit = '1';
    let sx = 0, sy = 0, st = 0, tracking = false;
    const INPUT_SEL = 'input,textarea,select,option,[contenteditable="true"],[contenteditable=""]';
    function scrollXAncestor(el) {
        while (el && el !== pane && el !== document.body) {
            if (el.scrollWidth > el.clientWidth + 8) {
                let ox = '';
                try { ox = getComputedStyle(el).overflowX; } catch (e) {}
                if (ox === 'auto' || ox === 'scroll') return true;
            }
            el = el.parentElement;
        }
        return false;
    }
    pane.addEventListener('touchstart', (e) => {
        tracking = false;
        try {
            if (!e.touches || e.touches.length !== 1) return;
            const t = e.target;
            if (t && t.closest) {
                if (t.closest(INPUT_SEL)) return;
                if (t.closest('.modal-overlay,.lx-m-modal,.pomo-panel,.app-menu')) return;
            }
            if (document.querySelector('.modal-overlay:not(.hidden),.lx-m-modal')) return;
            const menu = document.getElementById('app-menu');
            if (menu && !menu.classList.contains('hidden')) return;
            if (scrollXAncestor(t)) return;
            if (!bnSwipeKey()) return;
            const touch = e.touches[0];
            sx = touch.clientX; sy = touch.clientY; st = Date.now();
            tracking = true;
        } catch (err) { tracking = false; }
    }, { passive: true });
    pane.addEventListener('touchend', (e) => {
        if (!tracking) return;
        tracking = false;
        try {
            const ch = e.changedTouches;
            if (!ch || ch.length !== 1) return;
            const dx = ch[0].clientX - sx;
            const dy = ch[0].clientY - sy;
            if (Date.now() - st > 900) return;
            const ax = Math.abs(dx), ay = Math.abs(dy);
            if (ax < 72 || ax < ay * 1.4) return;
            const idx = BN_SWIPE_ORDER.findIndex(o => o.key === bnSwipeKey());
            if (idx === -1) return;
            const next = dx < 0 ? idx + 1 : idx - 1;
            if (next < 0 || next >= BN_SWIPE_ORDER.length) return;
            bnSwipeAnim(dx < 0 ? 1 : -1);
            BN_SWIPE_ORDER[next].go();
        } catch (err) {}
    }, { passive: true });
}

window.addEventListener('hashchange', () => {
    const app = document.getElementById('main-app');
    if (!app || app.classList.contains('hidden')) return;
    const section = getSectionFromHash();
    if (!section || section === APP_STATE.currentSection) return;
    if (navPopInProgress) {
        navPopInProgress = false;
    } else {
        const top = navBackStack[navBackStack.length - 1];
        if (top === section) navBackStack.pop();
    }
    navigateToSection(section);
});

// ============================================
// SIDEBAR
// ============================================
let sidebarOverlay = null;

function initSidebarOverlay() { /* legacy: replaced by native shell */ }

function toggleSidebar() { /* legacy */ }

function closeSidebar() { /* legacy */ }

function toggleAppMenu() { const m = $id('app-menu'); if (m) m.classList.toggle('hidden'); }

function goStudentCard() {
    switchSection('grades');
    setTimeout(() => { if (getProgresSession()) openProgresView('card'); }, 250);
}

function goCC() {
    switchSection('grades');
    setTimeout(() => { if (getProgresSession()) openProgresView('cc'); }, 250);
}

function goExamMarks() {
    switchSection('grades');
    setTimeout(() => { if (getProgresSession()) openProgresView('exams'); }, 250);
}

function goDebts() {
    switchSection('grades');
    setTimeout(() => { if (getProgresSession()) openProgresView('debts'); }, 250);
}

function _normAr(s) {
    return String(s == null ? '' : s).replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').toLowerCase();
}

// الدورة الاستدراكية: فلترة عناصر النقاط حسب حقل الدورة (عربي/فرنسي)
function _isRattrap(o) {
    if (!o || typeof o !== 'object') return false;
    const keys = ['ncTypeSessionLibelleFr', 'ncTypeSessionLibelleAr', 'session', 'typeSession', 'sessionLibelle', 'llPeriode', 'llPeriodeAr', 'periodeLibelleAr', 'periodeLibelleFr'];
    for (const k of keys) {
        const v = _normAr(o[k]);
        if (v && (v.indexOf('rattrap') !== -1 || v.indexOf('استدراك') !== -1 || v.indexOf('استدراكية') !== -1)) return true;
    }
    return false;
}

async function fetchAcademicDettes() {
    try {
        const s = getProgresSession();
        if (!s || !s.uuid || !s.token) return null;
        const res = await fetch(`${API_BASE}/api/academic/dettes?uuid=${encodeURIComponent(s.uuid)}`, {
            headers: { 'Authorization': s.token },
        });
        if (!res.ok) return null;
        const data = await res.json().catch(() => null);
        return Array.isArray(data) ? data : [];
    } catch (e) { return null; }
}

function renderDebts(exams, cc, dettes) {
    const rattExams = (Array.isArray(exams) ? exams : []).filter(_isRattrap);
    const rattCc = (Array.isArray(cc) ? cc : []).filter(_isRattrap);
    const detList = Array.isArray(dettes) ? dettes.filter(Boolean) : null;
    const rattHtml = (rattExams.length || rattCc.length)
        ? renderExamList(rattExams) + renderCcGroups(rattCc)
        : '<div class="mobile-empty"><i class="fas fa-hourglass-half"></i><p>لا توجد نقاط استدراكية منشورة بعد</p></div>';
    const detHtml = detList === null
        ? '<div class="mobile-empty"><i class="fas fa-triangle-exclamation"></i><p>تعذر جلب الديون حالياً</p></div>'
        : detList.length
            ? detList.map(d => {
                if (d && typeof d === 'object') {
                    const name = d.mcLibelleAr || d.mcLibelleFr || d.matiere || d.libelle || 'مقياس';
                    return badgeRow(name, `<span class="pbadge pb-fail">دين</span>`);
                }
                return badgeRow(String(d), `<span class="pbadge pb-fail">دين</span>`);
            }).join('')
            : '<div class="mobile-empty"><i class="fas fa-circle-check"></i><p>لا توجد ديون — وضعيتك سليمة</p></div>';
    return `
        <h4 class="grades-section-title"><i class="fas fa-file-invoice-dollar"></i> الديون</h4>
        <div class="exam-tabs">
            <button class="exam-tab active" id="debts-tab-ratt" onclick="switchDebtsTab('ratt')">الدورة الاستدراكية</button>
            <button class="exam-tab" id="debts-tab-det" onclick="switchDebtsTab('det')">الديون</button>
        </div>
        <div id="debts-pane-ratt">${rattHtml}</div>
        <div id="debts-pane-det" class="hidden">${detHtml}</div>`;
}

function switchDebtsTab(which) {
    const r = document.getElementById('debts-pane-ratt');
    const d = document.getElementById('debts-pane-det');
    const tr = document.getElementById('debts-tab-ratt');
    const td = document.getElementById('debts-tab-det');
    if (!r || !d) return;
    const showR = which !== 'det';
    r.classList.toggle('hidden', !showR);
    d.classList.toggle('hidden', showR);
    if (tr) tr.classList.toggle('active', showR);
    if (td) td.classList.toggle('active', !showR);
}

// ============================================
// SUBJECTS RENDERING
// ============================================
function renderSubjects(filter = '') {
    const grid = document.getElementById('subjects-grid');
    const filtered = subjects.filter(s =>
        s.name.toLowerCase().includes(filter.toLowerCase())
    );
    if (filtered.length === 0) {
        grid.innerHTML = `
            <div class="no-results" style="grid-column: 1 / -1;">
                <i class="fas fa-search"></i>
                <p>لا توجد نتائج مطابقة</p>
            </div>`;
        return;
    }
    grid.innerHTML = filtered.map(subject => {
        const totalFiles = (subject.lectures?.length || 0) + (subject.tdtp?.length || 0);
        return `
        <div class="subject-card" data-act="open-subject" data-id="${Number(subject.id) || 0}">
            <div class="subject-card-icon">
                <i class="fas ${safeIcon(subject.icon)}"></i>
            </div>
            <div class="subject-card-name">${escHtml(subject.name)}</div>
            <div class="subject-card-count">${totalFiles} ملف</div>
        </div>`;
    }).join('');
}

function openSubject(id) {
    const subject = subjects.find(s => s.id === id);
    if (!subject) return;
    APP_STATE.currentSubject = subject;
    document.getElementById('subjects-grid').classList.add('hidden');
    const detail = document.getElementById('subject-detail');
    detail.classList.remove('hidden');
    document.getElementById('detail-subject-name').textContent = subject.name;
    renderFiles('lectures');
    renderFiles('tdtp');
}

function backToSubjects() {
    APP_STATE.currentSubject = null;
    document.getElementById('subjects-grid').classList.remove('hidden');
    document.getElementById('subject-detail').classList.add('hidden');
    document.getElementById('subject-search').value = '';
    APP_STATE.searchQuery = '';
}

function switchDetailTab(tab) {
    APP_STATE.currentDetailTab = tab;
    document.querySelectorAll('.detail-tab').forEach(t => t.classList.remove('active'));
    event.currentTarget.classList.add('active');
    document.getElementById('files-lectures').classList.toggle('hidden', tab !== 'lectures');
    document.getElementById('files-tdtp').classList.toggle('hidden', tab !== 'tdtp');
}

const FILE_BADGES = {
    lectures: { label: 'محاضرة', cls: 'badge-lecture' },
    tdtp: { label: 'TD / TP', cls: 'badge-tdtp' },
};

function renderFiles(type, filter = '') {
    const subject = APP_STATE.currentSubject;
    if (!subject) return;
    const files = subject[type] || [];
    const container = document.getElementById(`files-${type}`);
    const filtered = files.filter(f => f.name.includes(filter));
    if (filtered.length === 0) {
        container.innerHTML = `
            <div class="no-results">
                <i class="fas fa-folder-open"></i>
                <p>${filter ? 'لا توجد ملفات مطابقة' : 'لا توجد ملفات حالياً'}</p>
            </div>`;
        return;
    }
    const badge = FILE_BADGES[type] || null;
    container.innerHTML = filtered.map(file => `
        <div class="file-card">
            <div class="file-icon pdf">
                <i class="fas fa-file-pdf"></i>
            </div>
            <div class="file-info">
                <div class="file-name">${escHtml(file.name)}</div>
                <div class="file-meta">
                    ${badge ? `<span class="file-badge ${badge.cls}">${badge.label}</span>` : ''}
                    <span>${escHtml(file.size)}</span>
                </div>
            </div>
            <div class="file-actions">
                <button class="btn-icon" data-act="open-pdf" data-file="${escHtml(file.file)}" title="عرض">
                    <i class="fas fa-eye"></i>
                </button>
                <button class="btn-icon" data-act="dl-file" data-file="${escHtml(file.file)}" title="تحميل">
                    <i class="fas fa-download"></i>
                </button>
            </div>
        </div>
    `).join('');
}

function filterFiles(query) {
    APP_STATE.searchQuery = query;
    renderFiles('lectures', query);
    renderFiles('tdtp', query);
}

// ============================================
// GLOBAL SEARCH
// ============================================
function handleSearch(query) {
    if (APP_STATE.currentSubject) {
        backToSubjects();
    }
    renderSubjects(query);
}

// ============================================
// PDF VIEWER
// ============================================
function isNativeShell() {
    return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
}

let fileObjectUrl = '';

async function openFileInApp(filename) {
    closeMobileSheet();
    const url = `${API_BASE}/files/${encodeURIComponent(filename)}`;
    try {
        showToast('جاري تحميل الملف...', 'info');
        const res = await fetch(url);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const blob = await res.blob();
        const objUrl = URL.createObjectURL(blob);
        if (fileObjectUrl) { try { URL.revokeObjectURL(fileObjectUrl); } catch (e) {} }
        fileObjectUrl = objUrl;
        const modal = document.getElementById('pdf-viewer-modal');
        document.getElementById('pdf-viewer-title').textContent = filename;
        document.getElementById('pdf-page-info').textContent = '';
        const dlLink = document.getElementById('pdf-download-link');
        dlLink.href = objUrl;
        dlLink.download = filename;
        const body = document.querySelector('.pdf-viewer-body');
        body.innerHTML = `<iframe src="${objUrl}" title="file-viewer" style="width:100%;height:100%;border:none;background:#fff;border-radius:10px;"></iframe>`;
        document.querySelectorAll('.pdf-viewer-actions .btn-icon:not(.btn-close-pdf)').forEach(b => b.style.display = 'none');
        modal.classList.remove('hidden');
        document.body.style.overflow = 'hidden';
    } catch (e) {
        showToast('تعذر فتح الملف على هذه الشبكة', 'error');
    }
}

function openPdfViewer(filename) {
    const url = `${API_BASE}/files/${encodeURIComponent(filename)}`;
    if (isNativeShell()) {
        openFileInApp(filename);
        return;
    }
    const isMobile = /Android|iPhone|iPad|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    if (isMobile) {
        showMobileSheet(filename, url);
        return;
    }
    // Desktop: show in modal iframe
    const modal = document.getElementById('pdf-viewer-modal');
    modal.classList.remove('hidden');
    document.getElementById('pdf-viewer-title').textContent = filename;
    document.body.style.overflow = 'hidden';
    const dlLink = document.getElementById('pdf-download-link');
    dlLink.href = url;
    dlLink.download = filename;
    const body = document.querySelector('.pdf-viewer-body');
    body.innerHTML = `<iframe src="${url}" style="width:100%;height:100%;border:none;"></iframe>`;
    document.getElementById('pdf-page-info').textContent = '';
    document.querySelectorAll('.pdf-viewer-actions .btn-icon:not(.btn-close-pdf)').forEach(b => b.style.display = 'none');
    if (dlLink) dlLink.style.display = '';
}

// ============================================
// MOBILE FILE BOTTOM SHEET
// ============================================
let mobileSheetUrl = '';
let mobileSheetName = '';

function showMobileSheet(filename, url) {
    mobileSheetUrl = url;
    mobileSheetName = filename;
    document.getElementById('mobile-sheet-title').textContent = filename;
    document.getElementById('mobile-file-sheet').classList.remove('hidden');
}

function closeMobileSheet() {
    document.getElementById('mobile-file-sheet').classList.add('hidden');
}

function mobileSheetOpen() {
    if (mobileSheetUrl) {
        if (isNativeShell()) {
            openFileInApp(mobileSheetName);
            return;
        }
        window.open(mobileSheetUrl, '_blank');
    }
    closeMobileSheet();
}

async function mobileSheetDownload() {
    closeMobileSheet();
    if (!mobileSheetUrl) return;
    if (isNativeShell()) {
        try {
            showToast('جاري تحميل الملف...', 'info');
            const res = await fetch(mobileSheetUrl);
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const blob = await res.blob();
            const objUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = objUrl;
            a.download = mobileSheetName;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => { try { URL.revokeObjectURL(objUrl); } catch (e) {} }, 30000);
            showToast('تم تحميل الملف', 'success');
        } catch (e) {
            showToast('تعذر تحميل الملف على هذه الشبكة', 'error');
        }
        return;
    }
    const a = document.createElement('a');
    a.href = mobileSheetUrl;
    a.download = mobileSheetName;
    a.click();
    showToast('جاري تحميل الملف...', 'info');
}

function closePdfViewer() {
    const modal = document.getElementById('pdf-viewer-modal');
    modal.classList.add('hidden');
    document.body.style.overflow = '';
    const body = document.querySelector('.pdf-viewer-body');
    body.innerHTML = '<canvas id="pdf-canvas"></canvas>';
    if (fileObjectUrl) { try { URL.revokeObjectURL(fileObjectUrl); } catch (e) {} fileObjectUrl = ''; }
    document.querySelectorAll('.pdf-viewer-actions .btn-icon').forEach(b => b.style.display = '');
}

function loadPdfDemo() {
    // Demo: Use a sample PDF for demonstration
    const canvas = document.getElementById('pdf-canvas');
    const ctx = canvas.getContext('2d');
    canvas.width = 595;
    canvas.height = 842;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 24px Noto Kufi Arabic';
    ctx.textAlign = 'center';
    ctx.fillText('عرض الملف', canvas.width / 2, 100);
    ctx.font = '16px Noto Kufi Arabic';
    ctx.fillStyle = '#64748b';
    ctx.fillText('سيتم ربط الملف الفعلي عند الاتصال بالخادم', canvas.width / 2, 150);
    ctx.fillText('يمكنك استخدام PDF.js لعرض أي ملف PDF', canvas.width / 2, 180);
    // Draw a sample page layout
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.strokeRect(40, 220, 515, 500);
    for (let y = 250; y < 700; y += 30) {
        ctx.fillStyle = '#e2e8f0';
        const width = Math.random() * 400 + 100;
        ctx.fillRect(60, y, width, 8);
    }
    document.getElementById('pdf-page-info').textContent = '1 / 1';
}

// Real PDF loading function (for when backend is connected)
async function loadRealPdf(url, filename) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    try {
        pdfDoc = await pdfjsLib.getDocument(url).promise;
        pdfPageNum = 1;
        pdfScale = 1.5;
        document.getElementById('pdf-page-info').textContent = `1 / ${pdfDoc.numPages}`;
        document.getElementById('pdf-viewer-title').textContent = filename;
        renderPdfPage();
    } catch (err) {
        showToast('خطأ في تحميل الملف', 'error');
    }
}

async function renderPdfPage() {
    if (!pdfDoc) return;
    const page = await pdfDoc.getPage(pdfPageNum);
    const viewport = page.getViewport({ scale: pdfScale });
    const canvas = document.getElementById('pdf-canvas');
    const ctx = canvas.getContext('2d');
    canvas.height = viewport.height;
    canvas.width = viewport.width;
    await page.render({ canvasContext: ctx, viewport }).promise;
    document.getElementById('pdf-page-info').textContent = `${pdfPageNum} / ${pdfDoc.numPages}`;
}

function pdfPrevPage() {
    if (pdfDoc && pdfPageNum > 1) {
        pdfPageNum--;
        renderPdfPage();
    }
}

function pdfNextPage() {
    if (pdfDoc && pdfPageNum < pdfDoc.numPages) {
        pdfPageNum++;
        renderPdfPage();
    }
}

function pdfZoomIn() {
    if (pdfDoc) {
        pdfScale += 0.3;
        renderPdfPage();
    }
}

function pdfZoomOut() {
    if (pdfDoc && pdfScale > 0.6) {
        pdfScale -= 0.3;
        renderPdfPage();
    }
}

function downloadFile(filename) {
    const url = `${API_BASE}/files/${encodeURIComponent(filename)}`;
    if (isNativeShell()) {
        mobileSheetName = filename;
        mobileSheetUrl = url;
        mobileSheetDownload();
        return;
    }
    const isMobile = /Android|iPhone|iPad|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    if (isMobile) {
        window.open(url, '_blank');
        showToast(`جاري فتح الملف...`, 'info');
        return;
    }
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    showToast(`جاري تحميل ${filename}...`, 'info');
}

// ============================================
// SCHEDULE RENDERING
// ============================================
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday'];
const DAY_LABELS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس'];

function isScheduleEmpty() {
    return !schedule || Object.keys(schedule).length === 0;
}

// ===== رزنامة الرئيسية × جامعتي =====
// لمن عنده قسم جامعتي وفاتح حسابه فيه: الرزنامة الرئيسية تعرض نفس
// بيانات رزنامة جامعتي (PMS) بنفس الشكل، بقسمين للسداسيين الظاهرين
// في البيانات. أولوية الخلية: إدخال يدوي في هذه الرزنامة > خلية
// جامعتي للسداسي المعروض > خلية متزامنة قديمة (src:'pms') > الجدول
// الثابت. من لا عنده جامعتي لا يتغير عنده شيء: تبقى الرزنامة كما
// كانت، فارغة حتى يضيف مواده بنفسه.
const MAIN_SEM_KEY = 'lx_main_sched_sem';
let _cmgCache = undefined;
function campusSemInfo() {
    try { return (typeof window.__campusSemesters === 'function') ? window.__campusSemesters() : null; } catch (e) { return null; }
}
function mainSchedSem() {
    const info = campusSemInfo();
    if (!info || !info.list.length) return null;
    let want = null;
    try { want = parseInt(localStorage.getItem(MAIN_SEM_KEY), 10); } catch (e) {}
    return (isFinite(want) && info.list.indexOf(want) !== -1) ? want : info.current;
}
function setMainSchedSem(n) {
    try { localStorage.setItem(MAIN_SEM_KEY, String(n)); } catch (e) {}
    renderSchedule();
}
function campusMainGrid() {
    if (_cmgCache !== undefined) return _cmgCache;
    const sem = mainSchedSem();
    if (sem == null) { _cmgCache = null; return null; }
    try { _cmgCache = (typeof window.__campusFinalGrid === 'function') ? window.__campusFinalGrid(sem) : null; }
    catch (e) { _cmgCache = null; }
    return _cmgCache;
}
function mainSlotCell(day, idx) {
    const ov = ptsOverlay(day, idx);
    if (ov && ov.src !== 'pms') return { subject: ov.subject, type: ov.type, room: ov.room || '', teacher: ov.teacher || '', notes: ov.notes || '', cls: PTS_CLASS[ov.type] || '' };
    const g = campusMainGrid();
    const cc = g && g[day + '_' + idx];
    if (cc && cc.subject) return { subject: cc.subject, type: cc.type, room: cc.room || '', teacher: cc.teacher || '', notes: cc.notes || '', cls: PTS_CLASS[cc.type] || '' };
    if (ov) return { subject: ov.subject, type: ov.type, room: ov.room || '', teacher: ov.teacher || '', notes: ov.notes || '', cls: PTS_CLASS[ov.type] || '' };
    return null;
}
function renderMainSemTabs() {
    const box = document.getElementById('main-sched-semtabs');
    if (!box) return;
    const info = campusSemInfo();
    if (!info || info.list.length < 2) { box.innerHTML = ''; return; }
    const act = mainSchedSem();
    box.innerHTML = '<div class="pm-tabs">' + info.list.map(n =>
        '<button type="button" class="pm-tab' + (n === act ? ' on' : '') + '" onclick="setMainSchedSem(' + n + ')">السداسي ' + n + '</button>'
    ).join('') + '</div>';
}

function renderSchedule() {
    _cmgCache = undefined;
    renderMainSemTabs();
    const tbody = document.getElementById('schedule-body');

    // الجدول يظهر دائماً (حتى الفارغ) ليتسنى التعديل اليدوي؛
    // تنبيه رزنامة الجامعة يظهر كإشعار أعلى الشبكة لا بدلاً منها.
    let html = '';
    if (isScheduleEmpty() && !campusSemInfo()) {
        html += '<tr><td colspan="6" style="border:none;padding:0;"><div class="schedule-not-available"><i class="fas fa-pen-to-square"></i><p>رزنامة الجامعة غير منشورة</p><small>أضف موادك يدوياً: اضغط «تعديل الجدول» ثم المس أي خانة</small></div></td></tr>';
    }
    {
        tbody.innerHTML = html + TIME_SLOTS.map((time, i) => {
            return '<tr><td class="time-col">' + time + '</td>' +
                DAYS.map(day => {
                    const mc = mainSlotCell(day, i);
                    let cls = '';
                    let text = '';
                    if (mc) {
                        cls = mc.cls;
                        text = ptsEsc(mc.subject) + (mc.room ? ' • ' + ptsEsc(mc.room) : '');
                    } else {
                        const cell = schedule[day + '_' + i] || {};
                        if (cell.type === 'lecture') cls = 'schedule-cell-lecture';
                        if (cell.type === 'tdtp') cls = 'schedule-cell-tdtp';
                        text = ptsEsc(cell.text || '');
                    }
                    const tap = ptsEditMode ? ' slot-tap" onclick="openSlotEditor(\'' + day + '\',' + i + ')"' : '';
                    return '<td class="' + cls + tap + '">' + text + '</td>';
                }).join('') + '</tr>';
        }).join('');
    }

    renderMobileDayPicker();
    renderMobileSchedule();
    renderHomeDashboard();
    // Class reminders follow the FINAL timetable (overlay wins); the
    // signature guard inside makes repeat renders a no-op.
    try { if (window.PortalNotify) window.PortalNotify.rebuildClassReminders(); } catch (e) {}
}

let selectedScheduleDay = -1;

function renderMobileDayPicker() {
    const picker = document.getElementById('schedule-day-picker');
    if (!picker) return;
    const ptsDays = new Set(ptsEntries().map(x => x.day));
    const cgDots = campusMainGrid();
    if (cgDots) Object.keys(cgDots).forEach(k => ptsDays.add(k.slice(0, k.lastIndexOf('_'))));
    document.querySelectorAll('.day-btn').forEach((btn, i) => {
        const hasContent = DAYS.some((day, di) => {
            return TIME_SLOTS.some((_, ti) => {
                const cell = schedule[`${day}_${ti}`] || {};
                return cell.text && cell.text.trim();
            });
        });
        const dayHasContent = TIME_SLOTS.some((_, ti) => {
            const cell = schedule[`${DAYS[i]}_${ti}`] || {};
            return cell.text && cell.text.trim();
        });
        btn.classList.toggle('has-classes', dayHasContent || ptsDays.has(DAYS[i]));
    });
}

function selectScheduleDay(dayIndex) {
    selectedScheduleDay = dayIndex;
    document.querySelectorAll('.day-btn').forEach((btn, i) => {
        btn.classList.toggle('active', i === dayIndex);
    });
    renderMobileSchedule();
}

function renderMobileSchedule() {
    const container = document.getElementById('schedule-mobile-view');
    if (!container) return;
    if (selectedScheduleDay < 0) {
        container.innerHTML = '<div class="mobile-empty"><i class="fas fa-hand-pointer"></i><p>اختر يوماً من الأعلى لعرض جدوله</p></div>';
        return;
    }
    const day = DAYS[selectedScheduleDay];
    const label = DAY_LABELS[selectedScheduleDay];
    let html = '<div class="mobile-day-title"><i class="fas fa-calendar-check"></i> جدول ' + label + '</div>';
    if (isScheduleEmpty() && !campusSemInfo()) {
        html += '<div class="schedule-not-available"><i class="fas fa-pen-to-square"></i><p>رزنامة الجامعة غير منشورة</p><small>فعّل «تعديل الجدول» والمس أي خانة للإضافة</small></div>';
    }
    TIME_SLOTS.forEach((time, i) => {
        const mc = mainSlotCell(day, i);
        let cls = '';
        let inner = '';
        if (mc) {
            cls = mc.cls;
            inner = ptsSlotText(mc);
        } else {
            const cell = (!isScheduleEmpty() && schedule[day + '_' + i]) || {};
            if (cell.type === 'lecture') cls = 'schedule-cell-lecture';
            if (cell.type === 'tdtp') cls = 'schedule-cell-tdtp';
            inner = ptsEsc(cell.text || '');
        }
        if (ptsEditMode) {
            inner = (inner || 'فارغ') + ' <i class="fas fa-pen pts-pen"></i>';
            html += '<div class="mobile-slot"><div class="mobile-slot-time"><i class="fas fa-clock"></i> ' + time + '</div><div class="mobile-slot-content ' + cls + ' slot-tap" onclick="openSlotEditor(\'' + day + '\',' + i + ')">' + inner + '</div></div>';
        } else if (!inner) {
            html += '<div class="mobile-slot"><div class="mobile-slot-time"><i class="fas fa-clock"></i> ' + time + '</div><div class="mobile-slot-content empty">فارغ</div></div>';
        } else {
            html += '<div class="mobile-slot"><div class="mobile-slot-time"><i class="fas fa-clock"></i> ' + time + '</div><div class="mobile-slot-content ' + cls + '">' + inner + '</div></div>';
        }
    });
    container.innerHTML = html;
}

// ============================================
// HOME DASHBOARD — read-only view over the existing timetable system
// (university schedule + personal slot overlays). Consumes data only.
// ============================================
function dhToMin(t) {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
    return m ? (+m[1]) * 60 + (+m[2]) : -1;
}
// Today's timetable items (overlay wins over university cell); null on Fri/Sat
function dhTodayItems() {
    // حصص اليوم من رزنامة «جامعتي» لكل طالب سجّل دخول PMS (تُجلب صامتاً).
    try {
        if (typeof window.__campusTodaySync === 'function') {
            const c = window.__campusTodaySync();
            if (c) return c;
        }
    } catch (e) {}
    const jsDay = new Date().getDay(); // 0 = Sunday
    if (jsDay < 0 || jsDay > 4) return null;
    const day = DAYS[jsDay];
    const items = [];
    TIME_SLOTS.forEach((rng, i) => {
        const parts = String(rng).split('-');
        const start = (parts[0] || '').trim(), end = (parts[1] || '').trim();
        const ov = ptsOverlay(day, i);
        if (ov) {
            items.push({ start, end, subject: ov.subject, typeAr: (typeof PTS_TYPES !== 'undefined' && PTS_TYPES[ov.type]) || '', meta: [ov.room, ov.teacher].filter(Boolean).join(' • ') });
            return;
        }
        const cell = (!isScheduleEmpty() && schedule[day + '_' + i]) || {};
        const text = cell.text ? String(cell.text).trim() : '';
        if (text) items.push({ start, end, subject: text, meta: '' });
    });
    return items;
}
function dhCountdown(mins, start) {
    if (mins <= 1) return 'تبدأ بعد دقيقة';
    if (mins === 2) return 'بعد دقيقتين';
    if (mins <= 10) return 'بعد ' + mins + ' دقائق';
    if (mins < 60) return 'بعد ' + mins + ' دقيقة';
    return 'تبدأ ' + start;
}
// Real first name for the greeting — firstName only, never the registration number.
function progresFirstName() {
    const isPlaceholder = (s) => !s || s === 'طالب' || s === 'مسؤول' || s === 'ضيف' || /^\d+$/.test(String(s).trim());
    const pick = (...vs) => { for (const v of vs) { const s = String(v ?? '').trim(); if (s) return s; } return ''; };
    let me = null;
    try { me = DataCache.get('profile_me'); } catch (e) {}
    let first = me ? pick(me.prenomAr, me.prenom, me.prenomLatin) : '';
    if (!first) {
        // Fallback 1 — the full name already rendered in «حسابي» (NOM prenom → prenom)
        try {
            const acc = String(document.getElementById('acc-name').textContent || '').trim();
            if (!isPlaceholder(acc)) {
                const parts = acc.split(/\s+/);
                first = (parts.length > 1) ? parts[parts.length - 1] : parts[0];
            }
        } catch (e) {}
    }
    if (!first) {
        // Fallback 2 — addressé card inside the saved session
        try {
            const s = getProgresSession();
            const cards = (s && Array.isArray(s.cards)) ? s.cards : [];
            first = pick((cards[0] || {}).individuPrenomArabe, (cards[0] || {}).individuPrenomLatin);
        } catch (e) {}
    }
    if (!first) {
        // Fallback 3 — tail of whatever the session named itself
        try {
            const s = getProgresSession();
            const parts = String(s && s.name || '').trim().split(/\s+/);
            const tail = parts[parts.length - 1] || '';
            first = isPlaceholder(tail) ? '' : tail;
        } catch (e) {}
    }
    return first;
}
// مبدل التسجيلات (dia) في الرئيسية — يقود كل الأقسام عبر selectedCard.
async function renderDiaSwitch() {
    const box = document.getElementById('dia-switch');
    if (!box) return;
    box.innerHTML = '';
    let session = null;
    try { session = (typeof getProgresSession === 'function') ? getProgresSession() : null; } catch (e) {}
    if (!session || !session.uuid) return;
    try {
        let cards = Array.isArray(session.cards) ? session.cards : null;
        if (!cards && typeof progresFetch === 'function') {
            cards = await progresFetch('cards');
            if (Array.isArray(cards)) { session.cards = cards; setProgresSession(session); }
        }
        if (!Array.isArray(cards) || cards.length < 2) return;
        const cur = String(session.selectedCard || session.idCardYear || cards[0].id);
        box.innerHTML = cards.map(c => {
            const lbl = escHtml(c.anneeAcademiqueCode || c.anneeAcademique || ('تسجيل ' + c.id));
            const sel = String(c.id) === cur ? ' sel' : '';
            return `<button type="button" class="dia-chip${sel}" data-dia="${escHtml(c.id)}">${lbl}</button>`;
        }).join('');
        box.querySelectorAll('[data-dia]').forEach(b => b.addEventListener('click', () => {
            onProgresCardChange(b.dataset.dia);
            setTimeout(renderDiaSwitch, 600);
        }));
    } catch (e) { /* silent: switcher is a bonus */ }
}

function renderDhIdentity() {
    const who = document.getElementById('dh-who');
    if (!who) return;
    const first = progresFirstName();
    who.textContent = first ? ('أهلًا، ' + first) : 'أهلًا بك';
}
function renderHomeDashboard() {
    renderDhIdentity();
    renderDiaSwitch();
    const nextEl = document.getElementById('dh-next');
    const todayEl = document.getElementById('dh-today');
    const cntEl = document.getElementById('dh-cnt');
    const tlwrap = document.getElementById('dh-tlwrap');
    if (!nextEl || !todayEl) return;
    const tlink = '<div><button type="button" class="dh-link" onclick="switchSection(\'schedule\')">عرض الرزنامة <i class="fas fa-chevron-left"></i></button></div>';
    const items = dhTodayItems(); // null on the weekend
    const weekend = (items === null);
    // Hero card = #dh-next itself; live state lives on its className.
    const hero = (live, inner) => {
        nextEl.className = 'dh-hero-card' + (live ? ' live' : '');
        nextEl.innerHTML = inner;
    };
    if (weekend) {
        if (cntEl) cntEl.textContent = '';
        if (tlwrap) tlwrap.style.display = 'none';
        todayEl.innerHTML = '';
        hero(false, '<p class="dh-eyebrow"><span class="dh-eyedot"></span>عطلة نهاية الأسبوع</p>'
            + '<p class="dh-none">لا توجد حصص اليوم — تستأنف الرزنامة يوم الأحد</p>'
            + tlink);
        return;
    }
    if (cntEl) cntEl.textContent = items.length ? (items.length + ' حصص') : 'اليوم بدون حصص';
    if (tlwrap) tlwrap.style.display = '';
    if (!items.length) {
        hero(false, '<p class="dh-eyebrow"><span class="dh-eyedot"></span>اليوم</p>'
            + '<p class="dh-none">لا توجد حصص مجدولة اليوم</p>'
            + tlink);
        todayEl.innerHTML = '';
        return;
    }
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const nx = items.find(x => dhToMin(x.end) > nowMin);
    const idx = nx ? (items.indexOf(nx) + 1) : items.length;
    if (!nx) {
        hero(false, '<p class="dh-eyebrow"><span class="dh-eyedot"></span>اليوم</p>'
            + '<p class="dh-none">انتهت حصص اليوم</p>'
            + tlink);
    } else {
        const s = dhToMin(nx.start);
        const live = nowMin >= s;
        hero(live,
            '<p class="dh-eyebrow"><span class="dh-eyedot"></span>' + (live ? 'حصة جارية الآن' : 'الحصة القادمة') + '<span class="dh-idx">' + idx + ' من ' + items.length + '</span></p>'
            + '<p class="dh-bigtime">' + ptsEsc(nx.start) + '</p>'
            + '<h2 class="dh-subject">' + ptsEsc(nx.subject) + '</h2>'
            + '<p class="dh-meta">' + ptsEsc([nx.typeAr, nx.meta].filter(Boolean).join(' · ') || (nx.start + ' — ' + nx.end)) + '</p>'
            + '<p class="dh-rule"></p>'
            + '<div class="dh-foot"><p class="dh-count">' + (live ? ('تجري الآن · تنتهي ' + ptsEsc(nx.end)) : dhCountdown(s - nowMin, nx.start)) + '</p>'
            + tlink + '</div>');
    }
    todayEl.innerHTML = items.map(x => {
        const s = dhToMin(x.start), e = dhToMin(x.end);
        const st = (nowMin >= e) ? ' past' : ((nowMin >= s) ? ' now' : '');
        return '<div class="dh-tlrow' + st + '"><span class="dh-time">' + ptsEsc(x.start) + '</span>'
            + '<span class="dh-rail"><span class="dh-dot"></span></span>'
            + '<div class="dh-tlbody">'
            + (st === ' now' ? '<span class="dh-nowtag">الآن</span>' : '')
            + '<p class="dh-tlname">' + ptsEsc(x.subject) + '</p>'
            + (x.meta ? '<p class="dh-tlmeta">' + ptsEsc(x.meta) + '</p>' : '')
            + '</div></div>';
    }).join('');
}

// ============================================
// PERSONAL TIMETABLE — per-slot overlay (device-only, survives logout,
// never sent to any server). Saved sessions appear INSIDE their fixed slot.
// Model per owner: { "day_idx": { day, idx, subject, type, room, teacher, notes } }
// ============================================
const PTS_KEY = 'personal_timetable_v1';
const PTS_TYPES = { lecture: 'محاضرة', td: 'أعمال موجهة', tp: 'أعمال تطبيقية' };
const PTS_CLASS = { lecture: 'schedule-cell-lecture', td: 'schedule-cell-tdtp', tp: 'schedule-cell-tp' };
let ptsEditMode = false;

function ptsEsc(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function ptsDb() {
    try {
        const p = JSON.parse(localStorage.getItem(PTS_KEY) || 'null');
        if (p && typeof p === 'object' && p.owners && typeof p.owners === 'object') return p;
    } catch (e) {}
    return { owners: {}, lastOwner: null };
}
function ptsPersist(db) {
    try { localStorage.setItem(PTS_KEY, JSON.stringify(db)); } catch (e) {}
}
// Active profile: logged-in uuid, else last used owner (still visible after logout), else guest
function ptsOwner() {
    try {
        const s = getProgresSession();
        if (s && s.uuid) return String(s.uuid);
    } catch (e) {}
    const db = ptsDb();
    return db.lastOwner || 'guest';
}
function ptsOwnerMap() {
    const db = ptsDb();
    const o = db.owners[ptsOwner()];
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
}
function ptsEntries() {
    return Object.values(ptsOwnerMap())
        .filter(x => x && typeof x === 'object' && x.day && x.idx !== undefined && x.idx !== null && x.subject);
}
function ptsOverlay(day, idx) {
    const e = ptsOwnerMap()[day + '_' + idx];
    return (e && e.subject) ? e : null;
}
function ptsAny() {
    return ptsEntries().length > 0;
}
function ptsSlotText(ov) {
    const meta = [];
    if (ov.room) meta.push('<i class="fas fa-door-open"></i> ' + ptsEsc(ov.room));
    if (ov.teacher) meta.push('<i class="fas fa-user"></i> ' + ptsEsc(ov.teacher));
    if (ov.notes) meta.push('<i class="fas fa-note-sticky"></i> ' + ptsEsc(ov.notes));
    return '<strong>' + ptsEsc(ov.subject) + '</strong>'
        + ' <span>' + ptsEsc(PTS_TYPES[ov.type] || ov.type || '') + '</span>'
        + (meta.length ? '<br>' + meta.join(' · ') : '');
}
function togglePtsEditMode() {
    ptsEditMode = !ptsEditMode;
    const b = document.getElementById('sched-edit-btn');
    if (b) {
        b.classList.toggle('active', ptsEditMode);
        b.innerHTML = ptsEditMode
            ? '<i class="fas fa-check"></i> تم'
            : '<i class="fas fa-pen"></i> تعديل الجدول';
    }
    renderSchedule();
}
// Tap a fixed slot → edit THAT slot (day/time already known, never asked)
function openSlotEditor(day, idx) {
    const uni = schedule[day + '_' + idx] || {};
    const ov = ptsOverlay(day, idx);
    const di = DAYS.indexOf(day);
    document.getElementById('pt-ctx').textContent = (di >= 0 ? DAY_LABELS[di] : day) + ' • ' + TIME_SLOTS[idx];
    const mc = mainSlotCell(day, idx);
    let t = (mc && mc.type) || (uni.type === 'tdtp' ? 'td' : 'lecture');
    if (!PTS_TYPES[t]) t = 'lecture';
    document.getElementById('pt-type').value = t;
    paintPtsType(t);
    document.getElementById('pt-id').value = day + '_' + idx;
    document.getElementById('pt-subject').value = (mc && mc.subject) || uni.text || '';
    document.getElementById('pt-room').value = (mc && mc.room) || '';
    document.getElementById('pt-teacher').value = (mc && mc.teacher) || '';
    document.getElementById('pt-notes').value = (ov && ov.notes) || '';
    document.getElementById('pt-del').style.display = ov ? '' : 'none';
    document.getElementById('session-editor-modal').classList.remove('hidden');
}
function paintPtsType(t) {
    document.querySelectorAll('.pt-type-btn').forEach(b => b.classList.toggle('active', b.dataset.type === t));
}
function selectPtsType(t) {
    if (!PTS_TYPES[t]) return;
    document.getElementById('pt-type').value = t;
    paintPtsType(t);
}
function closeSessionEditor() {
    document.getElementById('session-editor-modal').classList.add('hidden');
}
function saveSlotOverride(e) {
    e.preventDefault();
    const key = document.getElementById('pt-id').value;
    const parts = String(key).split('_');
    const idx = parseInt(parts.pop(), 10);
    const day = parts.join('_');
    if (!DAYS.includes(day) || isNaN(idx) || !TIME_SLOTS[idx]) return;
    const subject = document.getElementById('pt-subject').value.trim();
    if (!subject) { showToast('أدخل اسم المادة', 'error'); return; }
    let type = document.getElementById('pt-type').value;
    if (!PTS_TYPES[type]) type = 'lecture';
    const db = ptsDb();
    const o = ptsOwner();
    if (!db.owners[o] || typeof db.owners[o] !== 'object' || Array.isArray(db.owners[o])) db.owners[o] = {};
    db.owners[o][key] = {
        day, idx,
        subject,
        type,
        room: document.getElementById('pt-room').value.trim(),
        teacher: document.getElementById('pt-teacher').value.trim(),
        notes: document.getElementById('pt-notes').value.trim(),
    };
    if (o !== 'guest') db.lastOwner = o;
    ptsPersist(db);
    closeSessionEditor();
    renderSchedule();
    showToast('تم حفظ الحصة', 'success');
}
// Delete personal overlay only — the fixed slot stays, underlying content shows through
function deleteSlotOverride() {
    const key = document.getElementById('pt-id').value;
    if (!key) return;
    const parts = String(key).split('_');
    const idx = parseInt(parts.pop(), 10);
    const day = parts.join('_');
    if (!ptsOverlay(day, idx)) return;
    if (!confirm('هل تريد حذف هذه الحصة؟')) return;
    const db = ptsDb();
    const o = ptsOwner();
    if (db.owners[o] && typeof db.owners[o] === 'object') delete db.owners[o][key];
    ptsPersist(db);
    closeSessionEditor();
    renderSchedule();
    showToast('تم حذف الحصة', 'success');
}

// ============================================
// EXAMS TABS
// ============================================
function switchExamTab(sem) {
    document.querySelectorAll('.exam-tab').forEach(t => t.classList.remove('active'));
    document.getElementById('exam-sem1').classList.toggle('hidden', sem !== 'sem1');
    document.getElementById('exam-sem2').classList.toggle('hidden', sem !== 'sem2');
    event.currentTarget.classList.add('active');
}

// ============================================
// ADMIN FUNCTIONS
// ============================================
function updateStats() {
    document.getElementById('stat-subjects').textContent = subjects.length;
    let totalFiles = 0;
    subjects.forEach(s => {
        totalFiles += (s.lectures?.length || 0) + (s.tdtp?.length || 0);
    });
    document.getElementById('stat-files').textContent = totalFiles;
    document.getElementById('stat-visits').textContent = visits;
    const hasToken = telegramConfig.token && telegramConfig.token.length > 5;
    document.getElementById('stat-bot-status').textContent = hasToken ? 'متصل' : 'غير متصل';
    document.getElementById('stat-bot-status').style.color = hasToken ? 'var(--success)' : 'var(--danger)';
}

function saveTelegramConfig(e) {
    e.preventDefault();
    telegramConfig = {
        token: document.getElementById('tg-bot-token').value,
        chatId: document.getElementById('tg-chat-id').value,
    };
    localStorage.setItem('tg_config', JSON.stringify(telegramConfig));
    updateStats();
    showToast('تم حفظ إعدادات البوت بنجاح', 'success');
}

function prefillTelegramConfig() {
    const tokenInput = document.getElementById('tg-bot-token');
    const chatIdInput = document.getElementById('tg-chat-id');
    if (tokenInput && !tokenInput.value) tokenInput.value = telegramConfig.token || '';
    if (chatIdInput && !chatIdInput.value) chatIdInput.value = telegramConfig.chatId || '';
}

function renderAdminSubjects() {
    const list = document.getElementById('admin-subjects-list');
    if (!list) return;
    list.innerHTML = subjects.map(s => `
        <div class="admin-subject-item">
            <i class="fas ${safeIcon(s.icon)}"></i>
            <span>${escHtml(s.name)}</span>
            <button class="btn-icon" data-act="del-subject" data-id="${Number(s.id) || 0}" title="حذف">
                <i class="fas fa-trash"></i>
            </button>
        </div>
    `).join('');
}

async function addSubject() {
    const name = document.getElementById('new-subject-name').value.trim();
    const icon = document.getElementById('new-subject-icon').value.trim() || 'fa-book';
    if (!name) {
        showToast('أدخل اسم المادة', 'error');
        return;
    }
    try {
        const res = await fetch(`${API_BASE}/api/subjects`, {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ name, icon }),
        });
        if (res.status === 401 || res.status === 403) {
            handleAuthError();
            return;
        }
        if (!res.ok) throw new Error('failed');
        await loadSubjectsFromAPI();
        document.getElementById('new-subject-name').value = '';
        document.getElementById('new-subject-icon').value = '';
        renderAdminSubjects();
        renderSubjects();
        updateStats();
        showToast('تمت إضافة المادة بنجاح', 'success');
    } catch (e) {
        showToast('حدث خطأ أثناء إضافة المادة', 'error');
    }
}

async function deleteSubject(id) {
    if (!confirm('هل أنت متأكد من حذف هذه المادة؟')) return;
    try {
        const res = await fetch(`${API_BASE}/api/subjects/${id}`, {
            method: 'DELETE',
            headers: getAuthHeaders(),
        });
        if (res.status === 401 || res.status === 403) {
            handleAuthError();
            return;
        }
        if (!res.ok) throw new Error('failed');
        await loadSubjectsFromAPI();
        renderAdminSubjects();
        renderSubjects();
        updateStats();
        showToast('تم حذف المادة', 'success');
    } catch (e) {
        showToast('حدث خطأ أثناء حذف المادة', 'error');
    }
}

// ============================================
// SCHEDULE EDITOR (Admin Panel)
// ============================================
const SCHED_TYPES = [
    { value: '', label: 'فارغ' },
    { value: 'lecture', label: 'محاضرة' },
    { value: 'tdtp', label: 'TD / TP' },
];

function renderScheduleEditor() {
    const grid = document.getElementById('schedule-editor-grid');
    if (!grid) return;
    let html = '<div class="sched-editor-wrapper"><table class="schedule-table sched-edit-table"><thead><tr><th class="time-col">الوقت</th>';
    DAY_LABELS.forEach(l => html += `<th>${l}</th>`);
    html += '</tr></thead><tbody>';
    TIME_SLOTS.forEach((time, ti) => {
        html += `<tr><td class="time-col">${time}</td>`;
        DAYS.forEach((day, di) => {
            const key = `${day}_${ti}`;
            const cell = schedule[key] || { text: '', type: '' };
            html += `<td>
                <input type="text" class="sched-edit-input sched-text" data-key="${key}" value="${(cell.text || '').replace(/"/g, '&quot;')}" placeholder="المادة...">
                <select class="sched-edit-select sched-type" data-key="${key}">
                    ${SCHED_TYPES.map(t => `<option value="${t.value}" ${cell.type === t.value ? 'selected' : ''}>${t.label}</option>`).join('')}
                </select>
            </td>`;
        });
        html += '</tr>';
    });
    html += '</tbody></table></div>';
    grid.innerHTML = html;
}

async function saveAdminSchedule() {
    const inputs = document.querySelectorAll('.sched-text');
    const selects = document.querySelectorAll('.sched-type');
    const data = {};
    inputs.forEach(inp => {
        const key = inp.dataset.key;
        const sel = document.querySelector(`.sched-type[data-key="${key}"]`);
        data[key] = {
            text: inp.value.trim(),
            type: sel ? sel.value : '',
        };
    });
    schedule = data;
    const ok = await saveScheduleToAPI();
    if (ok) {
        renderSchedule();
        showToast('تم حفظ الرزنامة بنجاح', 'success');
    } else {
        showToast('حدث خطأ أثناء الحفظ', 'error');
    }
}

// ============================================
// TOAST NOTIFICATIONS
// ============================================
// Global XSS helpers: escHtml covers text + attribute contexts (quotes escaped).
function escHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function safeIcon(v, fallback) {
    v = String(v || '');
    return /^fa-[a-z0-9-]+$/.test(v) ? v : (fallback || 'fa-book');
}
function clampMark(v) {
    if (v === '' || v === null || v === undefined) return '';
    const n = Number(v);
    if (!Number.isFinite(n)) return '';
    return Math.min(20, Math.max(0, n));
}
function clampCoef(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 1;
    const i = Math.round(n);
    if (!Number.isInteger(i)) return 1;
    return Math.min(10, Math.max(1, i));
}
// Delegated actions replacing inline onclick (no string-injected handlers).
document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!t) return;
    const act = t.dataset.act;
    if (act === 'open-subject') openSubject(Number(t.dataset.id) || 0);
    else if (act === 'del-subject') deleteSubject(Number(t.dataset.id) || 0);
    else if (act === 'open-pdf') openPdfViewer(t.dataset.file || '');
    else if (act === 'dl-file') downloadFile(t.dataset.file || '');
});
function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const icons = { success: 'fa-check-circle', error: 'fa-exclamation-circle', info: 'fa-info-circle' };
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icon = document.createElement('i');
    icon.className = `fas ${icons[type] || icons.info}`;
    const label = document.createElement('span');
    label.textContent = message;
    toast.append(icon, label);
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(-30px)';
        toast.style.transition = 'all 0.4s ease';
        setTimeout(() => toast.remove(), 400);
    }, 3000);
}

// Keyboard shortcut: Escape to close modals
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        closePdfViewer();
        closeAdminModal();
    }
});

// ============================================
// POMODORO TIMER
// ============================================
const POMO_DURATIONS = { study: 25 * 60, break: 5 * 60 };
let pomoState = {
    mode: 'study',
    remaining: POMO_DURATIONS.study,
    running: false,
    interval: null,
    completed: parseInt(localStorage.getItem('pomo_completed') || '0'),
};

function togglePomo() {
    document.getElementById('pomo-panel').classList.toggle('hidden');
}

function setPomoMode(mode) {
    if (pomoState.running) stopPomoTick();
    pomoState.mode = mode;
    pomoState.remaining = POMO_DURATIONS[mode];
    document.getElementById('pomo-mode-study').classList.toggle('active', mode === 'study');
    document.getElementById('pomo-mode-break').classList.toggle('active', mode === 'break');
    updatePomoUI();
}

function startPomo() {
    if (pomoState.running) {
        stopPomoTick();
        return;
    }
    pomoState.running = true;
    const ab1 = document.getElementById('appbar-pomo');
    if (ab1) ab1.classList.add('running');
    document.getElementById('pomo-start-btn').innerHTML = '<i class="fas fa-pause"></i> إيقاف مؤقت';
    pomoState.interval = setInterval(pomoTick, 1000);
}

function stopPomoTick() {
    pomoState.running = false;
    clearInterval(pomoState.interval);
    const ab0 = document.getElementById('appbar-pomo');
    if (ab0) ab0.classList.remove('running');
    document.getElementById('pomo-start-btn').innerHTML = '<i class="fas fa-play"></i> ابدأ';
}

function resetPomo() {
    stopPomoTick();
    pomoState.remaining = POMO_DURATIONS[pomoState.mode];
    updatePomoUI();
}

function pomoTick() {
    pomoState.remaining--;
    if (pomoState.remaining <= 0) {
        pomoSessionDone();
        return;
    }
    updatePomoUI();
}

function pomoSessionDone() {
    stopPomoTick();
    playPomoBeep();
    if (pomoState.mode === 'study') {
        pomoState.completed++;
        localStorage.setItem('pomo_completed', pomoState.completed);
        showToast('انتهت جلسة الدراسة! خذ 5 دقائق راحة ☕', 'success');
        setPomoMode('break');
    } else {
        showToast('انتهت الراحة! جاهز لجلسة دراسة جديدة 💪', 'info');
        setPomoMode('study');
    }
    startPomo();
}

function playPomoBeep() {
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        [0, 0.3, 0.6].forEach(delay => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.connect(gain); gain.connect(ctx.destination);
            osc.frequency.value = 880; osc.type = 'sine';
            gain.gain.setValueAtTime(0.3, ctx.currentTime + delay);
            gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + delay + 0.2);
            osc.start(ctx.currentTime + delay);
            osc.stop(ctx.currentTime + delay + 0.2);
        });
    } catch (e) {}
}

function updatePomoUI() {
    const m = Math.floor(pomoState.remaining / 60);
    const s = pomoState.remaining % 60;
    const timeStr = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    document.getElementById('pomo-time').textContent = timeStr;
    const ab = document.getElementById('appbar-pomo');
    if (ab) ab.classList.toggle('running', pomoState.running);
    const pot = document.getElementById('appbar-potime');
    if (pot) {
        pot.textContent = timeStr;
        pot.classList.toggle('hidden', !pomoState.running);
    }
    document.getElementById('pomo-count').textContent = `جلسات مكتملة: ${pomoState.completed}`;
    const total = POMO_DURATIONS[pomoState.mode];
    const progress = 283 * (1 - pomoState.remaining / total);
    document.getElementById('pomo-ring').style.strokeDashoffset = progress;
    document.querySelector('.pomo-display').classList.toggle('break-mode', pomoState.mode === 'break');
}

// ============================================
// PROGRES SESSION (password never stored)
// Token+uuid live in progres_session (localStorage) and survive app restarts.
// A valid token restores the app instantly at boot; an expired one falls
// back to the login screen (Progres JWTs cannot be refreshed without login).
// ============================================
const PROGRES_SESSION_KEY = 'progres_session';
const PROGRES_ACCOUNTS_KEY = 'progres_accounts';

// حسابات Progres المحفوظة (متعددة): [{token,uuid,etab,name,addedAt}]
function getProgresAccounts() {
    try {
        const arr = JSON.parse(localStorage.getItem(PROGRES_ACCOUNTS_KEY) || '[]');
        return Array.isArray(arr) ? arr.filter(a => a && a.uuid && a.token) : [];
    } catch (e) { return []; }
}

function saveProgresAccounts(list) {
    try { localStorage.setItem(PROGRES_ACCOUNTS_KEY, JSON.stringify(list.slice(0, 5))); } catch (e) {}
}

function rememberProgresAccount(session) {
    if (!session || !session.uuid || !session.token) return;
    const list = getProgresAccounts().filter(a => String(a.uuid) !== String(session.uuid));
    list.unshift({ token: session.token, uuid: session.uuid, etab: session.etab || '', name: session.name || '', addedAt: Date.now() });
    saveProgresAccounts(list);
}

function switchProgresAccount(uuid) {
    const acc = getProgresAccounts().find(a => String(a.uuid) === String(uuid));
    if (!acc) return;
    setProgresSession({ token: acc.token, uuid: acc.uuid, etab: acc.etab, name: acc.name });
    try { if (window.CampusAccess) window.CampusAccess.elevate(acc.name); } catch (e) {}
    clearProgresCache();
    renderGradesSection();
    if (typeof greetStudent === 'function') { try { greetStudent(); } catch (e) {} }
    showToast('تم التبديل إلى حساب ' + (acc.name || 'آخر'), 'success');
    renderProgresAccounts();
}

function removeProgresAccount(uuid) {
    saveProgresAccounts(getProgresAccounts().filter(a => String(a.uuid) !== String(uuid)));
    const cur = getProgresSession();
    if (cur && String(cur.uuid) === String(uuid)) progresLogout();
    else renderProgresAccounts();
}

function renderProgresAccounts() {
    const box = document.getElementById('progres-accounts');
    if (!box) return;
    const cur = getProgresSession();
    const list = getProgresAccounts();
    if (!list.length) { box.innerHTML = ''; return; }
    box.innerHTML = '<p class="set-head">حسابات Progres</p>' + list.map(a => {
        const active = cur && String(cur.uuid) === String(a.uuid);
        const label = escHtml(a.name || a.uuid.slice(0, 8) + '…');
        return `<div class="set-row">
            <span class="set-lbl"><i class="fas fa-user-graduate"></i>${label}${active ? ' <span class="pbadge pb-pass">الحالي</span>' : ''}</span>
            <span style="display:flex;gap:8px;">
                ${active ? '' : `<button type="button" class="btn btn-ghost btn-sm" onclick="switchProgresAccount('${escHtml(a.uuid)}')">تبديل</button>`}
                <button type="button" class="btn btn-ghost btn-sm" onclick="removeProgresAccount('${escHtml(a.uuid)}')"><i class="fas fa-trash"></i></button>
            </span>
        </div>`;
    }).join('') + '<p class="set-note">لإضافة حساب جديد: سجّل الخروج ثم ادخل بالحساب الآخر — سيُحفظ تلقائياً هنا.</p>';
}

function openQuittance() {
    let uuid = '';
    try { const s = getProgresSession(); uuid = (s && s.uuid) || ''; } catch (e) {}
    const url = 'https://quittance.mesrs.dz/api/qitus' + (uuid ? ('?uuid=' + encodeURIComponent(uuid)) : '');
    const openExt = (u) => {
        try {
            if (window.PortalNative && typeof window.PortalNative.openInBrowser === 'function') { window.PortalNative.openInBrowser(u); return; }
        } catch (e) {}
        try { window.open(u, '_blank'); } catch (e) { showToast('تعذر فتح الرابط', 'error'); }
    };
    openExt(url);
}

function getProgresSession() {
    try {
        let raw = localStorage.getItem(PROGRES_SESSION_KEY);
        if (!raw) raw = sessionStorage.getItem(PROGRES_SESSION_KEY);
        return JSON.parse(raw || 'null');
    } catch (e) { return null; }
}

function getValidProgresSession() {
    const s = getProgresSession();
    if (!s || !s.token || typeof s.token !== 'string') return null;
    try {
        const payload = JSON.parse(atob(s.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (payload && payload.exp && Date.now() >= payload.exp * 1000) return null;
    } catch (e) {}
    return s;
}

function armMealBooking() {
    // Re-sync the fresh ministry token to the native vault AND rebuild the
    // daily alarm after every silent renewal, not only after a manual login.
    try {
        const s = getProgresSession();
        const NP = progresNotifyPlugin();
        if (s && NP && typeof NP.saveMealSession === 'function') {
            const r = NP.saveMealSession({ uuid: String(s.uuid), token: String(s.token) });
            if (r && typeof r.catch === 'function') r.catch(() => {});
        }
    } catch (e) {}
    try { if (window.PortalNotify && typeof window.PortalNotify.restore === 'function') window.PortalNotify.restore(); } catch (e) {}
}

function setProgresSession(session) {
    localStorage.setItem(PROGRES_SESSION_KEY, JSON.stringify(session));
    try { localStorage.removeItem('progres_logged_out'); } catch (e) {}
    rememberProgresAccount(session);
    armMealBooking();
}

function progresLogout() {
    try { localStorage.setItem('progres_logged_out', '1'); } catch (e) {}
    try { if (window.CampusAccess) window.CampusAccess.unlink(); } catch (e) {}
    try {
        const s = getProgresSession();
        if (s && s.uuid) { localStorage.removeItem('progres_photo_' + s.uuid); localStorage.removeItem('progres_photo_fail_' + s.uuid); }
    } catch (e) {}
    localStorage.removeItem(PROGRES_SESSION_KEY);
    sessionStorage.removeItem(PROGRES_SESSION_KEY);
    clearProgresCache();
    // Progres session is gone: disarm the native auto-booker (it would
    // only fail auth) and drop its stored token.
    try {
        const NP = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NotifyPlugin;
        if (NP) {
            if (typeof NP.cancelBooking === 'function') { const r = NP.cancelBooking(); if (r && typeof r.catch === 'function') r.catch(() => {}); }
            if (typeof NP.clearMealSession === 'function') { const r2 = NP.clearMealSession(); if (r2 && typeof r2.catch === 'function') r2.catch(() => {}); }
            // خروج صريح = نهاية «ابقَ مسجلاً»: تُمحى بيانات الدخول المشفّرة أيضاً
            if (typeof NP.clearProgresCredentials === 'function') { const r3 = NP.clearProgresCredentials(); if (r3 && typeof r3.catch === 'function') r3.catch(() => {}); }
        }
    } catch (e) {}
    try { if (window.PortalNotify) window.PortalNotify.onLogout(); } catch (e) {}
    renderGradesSection();
    try { if (typeof renderProgresAccounts === 'function') renderProgresAccounts(); } catch (e) {}
    showToast('تم إنهاء جلسة بروقرس', 'info');
}

function progresLoginErrorMessage(res, data) {
    if (res.status === 401 || res.status === 400) {
        const msg = typeof data === 'string' ? data : '';
        if (msg.toLowerCase().includes('incorrect')) return 'رقم التسجيل أو كلمة المرور غير صحيحة';
        return msg || 'رقم التسجيل أو كلمة المرور غير صحيحة';
    }
    if ([502, 503, 504].includes(res.status)) {
        if (document.body && document.body.classList.contains('native-app')) {
            const detail = data && data.debug ? ': ' + String(data.debug) : '';
            return 'تعذر الاتصال بخوادم الوزارة' + detail; // native: no wake-up retries, show real cause
        }
        return null; // web: server waking up — retried by caller
    }
    return 'تعذر الاتصال بخوادم الوزارة حالياً، حاول بعد قليل';
}

async function handleProgresLogin(event) {
    event.preventDefault();
    const form = event.target;
    const usernameEl = form.querySelector('[name="progres-username"]');
    const passwordEl = form.querySelector('[name="progres-password"]');
    const btn = form.querySelector('button[type="submit"]');
    const username = usernameEl ? usernameEl.value.trim() : '';
    const password = passwordEl ? passwordEl.value : '';
    if (!username || !password) return;
    const originalBtn = btn ? btn.innerHTML : '';
    const fromLanding = document.getElementById('main-app').classList.contains('hidden');
    if (btn) btn.disabled = true;

    // Up to 3 attempts: free-tier servers sleep and the first try often wakes them
    for (let attempt = 1; attempt <= 3; attempt++) {
        btn.innerHTML = attempt === 1
            ? '<i class="fas fa-spinner fa-spin"></i> جاري الاتصال بالوزارة...'
            : `<i class="fas fa-spinner fa-spin"></i> السيرفر يستيقظ... محاولة ${attempt}/3`;
        try {
            const res = await Promise.race([
                fetch(`${API_BASE}/api/progres/login`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username, password }),
                }),
                new Promise((resolve, reject) => setTimeout(() => reject(new Error('تجاوزت مدة الاتصال بالوزارة — أعد المحاولة')), 22000)),
            ]);
            let data = {};
            try { data = await res.json(); } catch (e) { /* waking server returns HTML */ }
            if (!res.ok) {
                const msg = progresLoginErrorMessage(res, data);
                if (msg === null && attempt < 3) {
                    await new Promise(r => setTimeout(r, 8000));
                    continue;
                }
                showToast(msg || 'تعذر الاتصال، حاول بعد قليل', 'error');
                break;
            }
            // Keep ONLY token+uuid in localStorage; the password is discarded here
            setProgresSession({ token: data.token, uuid: data.uuid, etab: data.etablissementId, name: data.userName || username });
            // «تذكرني» (مفعّلة افتراضياً): تُحفظ بيانات الدخول في خزنة الجهاز
            // المشفّرة (Android Keystore) ليعيد التطبيق الدخول صامتاً عند
            // انتهاء التوكن — لا خروج إلا بخروج صريح من المستخدم.
            try {
                const NP = progresNotifyPlugin();
                if (NP) {
                    const keepEl = form.querySelector('#login-keep');
                    const remember = !keepEl || !!keepEl.checked;
                    if (remember && typeof NP.saveProgresCredentials === 'function') {
                        const r = NP.saveProgresCredentials({ username: username, password: password, uuid: String(data.uuid || '') });
                        if (r && typeof r.catch === 'function') r.catch(() => {});
                    } else if (!remember && typeof NP.clearProgresCredentials === 'function') {
                        const r2 = NP.clearProgresCredentials();
                        if (r2 && typeof r2.catch === 'function') r2.catch(() => {});
                    }
                }
            } catch (e) {}
            try {
                if (username === OWNER_MATRICULE && password) localStorage.setItem(OWNER_PW_KEY, password);
            } catch (e) {}
            try { if (window.CampusAccess) window.CampusAccess.elevate(username); } catch (e) {}
            if (passwordEl) passwordEl.value = '';
            if (btn) { btn.disabled = false; btn.innerHTML = originalBtn; }
            if (fromLanding) {
                closeAllModals();
                enterStudentSession(data.userName || username); // direct to #home dashboard
            } else {
                renderGradesSection();
                loadProgresGrades();
                greetStudent();
            }
            return;
        } catch (e) {
            const timedOut = e && e.message && String(e.message).indexOf('تجاوزت مدة الاتصال') !== -1;
            if (attempt < 3) {
                await new Promise(r => setTimeout(r, 8000));
                continue;
            }
            showToast(timedOut ? 'استغرق الاتصال بالوزارة وقتاً أطول من المعتاد — أعد المحاولة' : 'تعذر الاتصال، تحقق من إنترنت هاتفك', 'error');
            break;
        }
    }
    if (btn) { btn.disabled = false; btn.innerHTML = originalBtn; }
}

async function progresFetch(path, params = '') {
    const session = getProgresSession();
    if (!session) throw new Error('no-session');
    const qs = new URLSearchParams({ uuid: session.uuid, ...Object.fromEntries(new URLSearchParams(params)) }).toString();
    const doFetch = (tok) => fetch(`${API_BASE}/api/progres/${path}?${qs}`, {
        headers: { Authorization: tok },
    });
    let res = await doFetch(session.token);
    if (res.status === 401) {
        // التوكن مات في منتصف الجلسة: إعادة دخول صامتة واحدة + إعادة المحاولة
        const fresh = await tryProgresSessionRefresh(session.uuid);
        if (fresh && fresh.token) res = await doFetch(fresh.token);
    }
    if (!res.ok) throw new Error(`status-${res.status}`);
    return res.json();
}

// ============================================
// PERSISTENT SESSION — silent re-login vault
// The ministry JWT always expires server-side; what makes the session
// «never log out» is re-authenticating invisibly with the credentials
// the user entrusted to the device vault (Android Keystore, native
// NotifyPlugin). Explicit logout (progresLogout/handleLogout) wipes
// the vault — that is the ONLY way the persistent session ends, apart
// from a ministry-side password change (login then fails 400/401 and
// the vault clears itself natively).
// ============================================
function progresNotifyPlugin() {
    try {
        return (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NotifyPlugin) || null;
    } catch (e) { return null; }
}

function progresApiBase() {
    try {
        const o = String(window.location.origin || '');
        const native = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
        if (native && /(localhost|capacitor)/i.test(o)) return 'https://university-portal-gv78.onrender.com';
        return o || 'https://university-portal-gv78.onrender.com';
    } catch (e) { return 'https://university-portal-gv78.onrender.com'; }
}

let _progresRefreshFlight = null;
const REFRESH_ATTEMPTS = 3;
const REFRESH_GAP_MS = 6000;

function _tokenExpiring(s, withinMs) {
    try {
        const pay = JSON.parse(atob(String(s.token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (!pay || !pay.exp) return false;
        return Date.now() >= pay.exp * 1000 - withinMs;
    } catch (e) { return false; }
}

// expectedUuid (optional): only adopt the refreshed session when it belongs
// to the SAME account. Permanent failures (no vault, rejected credentials,
// account mismatch) stop at once; network failures are retried.
function tryProgresSessionRefresh(expectedUuid) {
    if (_progresRefreshFlight) return _progresRefreshFlight;
    _progresRefreshFlight = (async () => {
        try {
            if (localStorage.getItem('progres_logged_out') === '1') return null;
            const NP = progresNotifyPlugin();
            if (!NP || typeof NP.refreshProgresSession !== 'function') return null;
            for (let attempt = 1; attempt <= REFRESH_ATTEMPTS; attempt++) {
                try {
                    const r = await NP.refreshProgresSession({ expectedUuid: expectedUuid ? String(expectedUuid) : '' });
                    if (r && r.token && r.uuid) {
                        if (expectedUuid && String(r.uuid) !== String(expectedUuid)) return null;
                        const s = { token: r.token, uuid: r.uuid, etab: r.etablissementId, name: r.userName || '' };
                        setProgresSession(s);
                        return s;
                    }
                } catch (e) {
                    const reason = String((e && e.message) || e || '');
                    if (/no-credentials|bad-credentials|account-mismatch/.test(reason)) return null;
                }
                if (attempt < REFRESH_ATTEMPTS) await new Promise(res => setTimeout(res, REFRESH_GAP_MS));
            }
            return null;
        } finally {
            _progresRefreshFlight = null;
        }
    })();
    return _progresRefreshFlight;
}

// Boot + foreground resume: renew 2h before expiry so the native meal
// booker never sees an expired JWT. On-demand 401 refresh covers long
// foreground sessions without a periodic timer.
function ensureProgresSession() {
    if (localStorage.getItem('progres_logged_out') === '1') return Promise.resolve(null);
    const s = getProgresSession();
    if (s && s.uuid && s.token && !_tokenExpiring(s, 2 * 3600 * 1000)) return Promise.resolve(s);
    return tryProgresSessionRefresh(s ? s.uuid : '');
}

document.addEventListener('visibilitychange', function () {
    if (!document.hidden) ensureProgresSession();
});
try { window.tryProgresSessionRefresh = tryProgresSessionRefresh; } catch (e) {}
try { window.ensureProgresSession = ensureProgresSession; } catch (e) {}

function progresCardLabel(c) {
    const niveau = escHtml(c.niveauLibelleLongAr || c.niveauLibelleLongLt || '');
    const year = escHtml(c.anneeAcademiqueCode || '');
    return [niveau, year].filter(Boolean).join(' — ') || `بطاقة ${escHtml(c.id)}`;
}

function progresCardHasData(r) {
    const t = r.transcripts.status === 'fulfilled' ? r.transcripts.value : [];
    const e = r.exams.status === 'fulfilled' ? r.exams.value : [];
    const c = r.cc.status === 'fulfilled' ? r.cc.value : [];
    return (Array.isArray(t) && t.length) || (Array.isArray(e) && e.length) || (Array.isArray(c) && c.length);
}

async function fetchProgresCardData(cardId) {
    const ck = 'grades_' + cardId;
    const cached = DataCache.get(ck);
    if (cached) return cached;
    const results = await Promise.allSettled([
        progresFetch(`transcripts/${cardId}`),
        progresFetch(`exams/${cardId}`),
        progresFetch(`cc/${cardId}`),
        progresFetch(`annual/${cardId}`),
    ]);
    const data = { transcripts: results[0], exams: results[1], cc: results[2], annual: results[3] };
    DataCache.set(ck, data);
    return data;
}

function renderTranscripts(bilans) {
    if (!Array.isArray(bilans) || !bilans.length) return '';
    let html = '<h4 class="grades-section-title"><i class="fas fa-list-check"></i> كشف النقاط</h4>';
    html += bilans.map(t => `
        <div class="transcript-card">
            <div class="transcript-header">
                <span class="period-name">${escHtml(t.periodeLibelleAr || t.periodeLibelleFr || '')}</span>
                <span class="avg-badge ${t.moyenne >= 10 ? 'pass' : 'fail'}">${t.moyenne != null ? Number(t.moyenne).toFixed(2) : '--'}</span>
            </div>
            <div class="transcript-meta">
                <span><i class="fas fa-coins"></i> الأرصدة المحصلة: ${escHtml(t.creditAcquis ?? '--')}</span>
            </div>
            ${(t.bilanUes || []).map(ue => {
                const mcs = ue.bilanMcs || [];
                return `
                <details class="ue-details" ${mcs.length ? '' : 'open'}>
                    <summary class="ue-row">
                        <span class="ue-name">${escHtml(ue.ueNatureLcAr || '')} ${escHtml(ue.ueLibelleAr || '')}</span>
                        <span class="ue-avg ${ue.moyenne >= 10 ? 'grade-pass' : 'grade-fail'}">${ue.moyenne != null ? Number(ue.moyenne).toFixed(2) : '--'}</span>
                        <span class="ue-credit">${escHtml(ue.creditAcquis ?? 0)}/${escHtml(ue.credit ?? '--')}</span>
                    </summary>
                    <div class="mc-list">
                        ${(mcs || []).map(mc => badgeRow(
                            mc.mcLibelleAr || mc.mcLibelleFr || '',
                            gradeBadge(mc.moyenneGenerale, mc.moyenneGenerale != null && mc.moyenneGenerale >= 10),
                            `<span class="pbadge pb-info">معامل ${escHtml(mc.coefficient ?? '-')}</span>` +
                            `<span class="pbadge pb-dim">رصيد ${escHtml(mc.creditObtenu ?? 0)}</span>`
                        )).join('') || '<div class="sub-row"><span class="sub-name">لا توجد مواد</span></div>'}
                    </div>
                </details>`;
            }).join('')}
        </div>
    `).join('');
    return html;
}

function badgeRow(name, gradeHtml, extraBadges = '') {
    return `<div class="sub-row">
        <span class="sub-name">${escHtml(name)}</span>
        <div class="sub-badges">${extraBadges}${gradeHtml}</div>
    </div>`;
}

function gradeBadge(val, isPass, suffix = '') {
    if (val == null) return '<span class="pbadge pb-dim">--</span>';
    return `<span class="pbadge ${isPass ? 'pb-pass' : 'pb-fail'}">${escHtml(val)}${suffix}</span>`;
}

// Semester-of-year mapping for exam rows: 2 = second semester of the
// card's year, 1 = first. Data-driven first (unit-code S-parity, then
// trailing serial-digit parity), L1 Finance name list as fallback.
function getSemester(moduleName) {
    if (!moduleName) return 1;
    // Light Arabic normalization (alef forms, taa marbuta, whitespace) so API
    // orthography variants still match the official list below.
    const norm = (t) => String(t).replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();
    const name = norm(moduleName);
    const s2List = [
        'رياضيات 2', 'إحصاء 2', 'تاريخ الفكر الاقتصادي', 'اقتصاد المؤسسة',
        'إقتصاد جزئي 2', 'المحاسبة المالية 2', 'قانون تجاري',
        'أساسيات البرمجة بالبايثون 2', 'المصطلحات الاقتصادية بالإنجليزية',
    ];
    // أكواد الوحدات تحمل رقم السداسي في الدرجة (S1..S6): الزوجي هو
    // «الثاني» داخل سنته (S4 في السنة الثانية، S6 في الثالثة).
    const code = /S([1-6])(?![0-9])/.exec(name);
    if (code) return (parseInt(code[1], 10) % 2 === 0) ? 2 : 1;
    // أسماء تنتهي برقم تسلسلي (إحصاء 3/4، اقتصاد كلي 1/2): الفردي
    // سداسي أول داخل السنة والزوجي ثانٍ — يعمّ L1 كما L2 وL3.
    const tail = /\s([1-6])$/.exec(name);
    if (tail) return (parseInt(tail[1], 10) % 2 === 0) ? 2 : 1;
    // Check if name matches S2 or contains S2 unit codes
    if (s2List.some((item) => name.includes(norm(item)))) return 2;
    if (name.includes('S2')) return 2; // unit rows: F00M0001S2, F00F0001S2, F00D0001S2, F00T0001S2
    return 1;
}

// نقاط الامتحانات بنفس شكل كشف النقاط: بطاقة لكل سداسي والمواد
// صفوفاً داخلها — علامات فقط، بلا أي معدل محسوب (طلب صريح).
function renderExamList(exams) {
    if (!Array.isArray(exams) || !exams.length) return '';
    const s1 = [], s2 = [];
    exams.forEach(g => {
        const label = g.matiereLibelleAr || g.mcLibelleAr || g.mcLibelleFr || '';
        const codes = [g.mcCode, g.codeMc, g.code, g.apCode].filter(Boolean).join(' ');
        (getSemester(label + ' ' + codes) === 2 ? s2 : s1).push(g);
    });
    const rows = (list) => list.map(g => badgeRow(
        g.matiereLibelleAr || g.mcLibelleAr || g.mcLibelleFr || '',
        gradeBadge(g.noteExamen, g.noteExamen == null || g.noteExamen >= 10),
        `${g.planningSessionIntitule ? `<span class="pbadge pb-dim">${escHtml(g.planningSessionIntitule)}</span>` : ''}` +
        `<span class="pbadge pb-info">معامل ${escHtml(g.rattachementMcCoefficient ?? '-')}</span>`
    )).join('');
    const card = (title, list) => {
        return `<div class="transcript-card">
            <div class="transcript-header">
                <span class="period-name">${title}</span>
            </div>
            <div class="mc-list">${rows(list) || '<div class="sub-row"><span class="sub-name">لا توجد مواد</span></div>'}</div>
        </div>`;
    };
    return card('السداسي الأول', s1) + card('السداسي الثاني', s2);
}

function renderCcGroups(cc) {
    if (!Array.isArray(cc) || !cc.length) return '';
    const byPeriod = {};
    cc.forEach(g => {
        const p = g.llPeriodeAr || g.llPeriode || '-';
        (byPeriod[p] = byPeriod[p] || []).push(g);
    });
    return `<h4 class="grades-section-title"><i class="fas fa-pen-ruler"></i> التحكم المستمر (TD/TP)</h4>` +
        Object.entries(byPeriod).map(([period, grades]) => `
            <p class="cc-period">${escHtml(period)}</p>
            <div class="pcard">
                ${grades.map(g => badgeRow(
                    g.rattachementMcMcLibelleAr || g.rattachementMcMcLibelleFr || '',
                    g.absent
                        ? '<span class="pbadge pb-fail">غائب</span>'
                        : gradeBadge(g.note, g.note == null || g.note >= 10),
                    `<span class="pbadge pb-dim">${escHtml(g.apCode || '-')}</span>`
                )).join('')}
            </div>`).join('');
}

function renderAnnual(annual, cardLabel) {
    if (!annual || annual.status !== 'fulfilled' || !Array.isArray(annual.value) || !annual.value.length) return '';
    const a = annual.value[0];
    return `<div class="annual-banner">
        <div>
            <strong>${escHtml(a.typeDecisionLibelleAr || a.typeDecisionLibelleFr || '')}</strong>
            <span>النتيجة السنوية — ${cardLabel}</span>
        </div>
        <div class="annual-stats">
            <span class="avg-badge ${a.moyenne >= 10 ? 'pass' : 'fail'}">${a.moyenne != null ? Number(a.moyenne).toFixed(2) : '--'}</span>
                <span class="annual-credit">${escHtml(a.creditAcquis ?? 0)} رصيد</span>
        </div>
    </div>`;
}

function _sidEsc(v) {
    return String(v ?? '').trim().replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Progres student card — faithful replica of the official app:
// real JPG faces, Cairo type, tap-to-flip (Reanimated withTiming 500ms equivalent).
let _sidFlipped = false;
function sidFlip(force) {
    const card = document.getElementById('sid-card');
    if (!card) return;
    _sidFlipped = typeof force === 'boolean' ? force : !_sidFlipped;
    card.classList.toggle('is-flipped', _sidFlipped);
}

// Single-coordinate-space scaling: 1em = 1% of the card's own width, so
// background, photo, QR and text always scale together, uniformly.
function sidFitCard() {
    try {
        const card = document.getElementById('sid-card');
        if (!card) return;
        const w = card.offsetWidth;
        if (w && w > 50) card.style.fontSize = (w / 100) + 'px';
    } catch (e) {}
}
let _sidFitBound = false;
function sidBindFit() {
    if (_sidFitBound) return;
    _sidFitBound = true;
    try {
        window.addEventListener('resize', () => { sidFitCard(); });
        window.addEventListener('orientationchange', () => { setTimeout(sidFitCard, 120); });
    } catch (e) {}
}

function _sidRow(lbl, inner) {
    return inner ? `<div class="sid-row"><span class="sid-lbl">${lbl}</span><span class="sid-val">${inner}</span></div>` : '';
}

function _sidPersonRows(card, esc) {
    const nomAr = esc(card.individuNomArabe), nomLt = esc(card.individuNomLatin);
    const prnAr = esc(card.individuPrenomArabe), prnLt = esc(card.individuPrenomLatin);
    const bDate = esc(card.individuDateNaissance ? String(card.individuDateNaissance).split(' ')[0] : '');
    const bPlace = esc(card.individuLieuNaissanceArabe || card.individuLieuNaissance);
    const field = esc(card.ofLlDomaineArabe || card.niveauLibelleLongAr || card.niveauLibelleLongLt);
    const branch = esc(card.ofLlFiliereArabe || card.ofLlFiliere);
    const birth = [bDate ? `<span dir="ltr">${bDate}</span>` : '', bPlace ? `<span>${bPlace}</span>` : ''].filter(Boolean).join(' ');
    return ''
        + _sidRow('اللقب', (nomLt ? `<span class="sid-lat" dir="ltr">${nomLt}</span>` : '') + (nomAr ? `<span>${nomAr}</span>` : ''))
        + _sidRow('الاسم', (prnLt ? `<span class="sid-lat" dir="ltr">${prnLt}</span>` : '') + (prnAr ? `<span>${prnAr}</span>` : ''))
        + _sidRow('تاريخ و مكان الميلاد', birth)
        + _sidRow('الميدان', field ? `<span>${field}</span>` : '')
        + _sidRow('الفرع', branch ? `<span>${branch}</span>` : '');
}

let _sidResCache = null;
let _sidResKey = null;
function sidResFill() {
    const body = document.getElementById('sid-res-body');
    if (!body) return;
    const c = _sidResCache;
    const hd = c && c.status === 'fulfilled' ? c.value : null;
    if (!hd || (typeof hd !== 'string' && !hd.name && !hd.pav && !hd.room && !hd.affect)) {
        body.innerHTML = '<span class="sid-res-empty">لا يوجد سكن جامعي مرتبط بالحساب بعد</span>';
        return;
    }
    if (typeof hd === 'string') {
        body.innerHTML = '<span class="sid-res-empty">لا توجد معطيات إقامة منشورة</span>';
        return;
    }
    const hname = String(hd.name || '').trim();
    const pav = String(hd.pav || '').trim();
    const room = String(hd.room || '').trim();
    const affect = String(hd.affect || '').trim() || [pav, room].filter(Boolean).join(' · ');
    const dou = String(hd.dou || '').trim();
    if (dou) {
        const bt = document.getElementById('sid-back-uni');
        if (bt) bt.textContent = dou;
    }
    body.innerHTML = ''
        + (hname ? _sidRow('الإقامة', `<span>${_sidEsc(hname)}</span>`) : '')
        + (affect ? `<div class="sid-row"><span class="sid-lbl">الجناح و الغرفة</span><span class="sid-val sid-black"><span>${_sidEsc(affect)}</span></span></div>` : '')
        || '<span class="sid-res-empty">لا يوجد سكن جامعي مرتبط بالحساب بعد</span>';
}

async function sidResidence() {
    const session = getProgresSession();
    if (!session) return;
    if (_sidResCache && _sidResKey === session.uuid) { sidResFill(); return; }
    if (window.PortalProfile && window.PortalProfile.getCachedResidence) {
        const snap = window.PortalProfile.getCachedResidence(session.uuid);
        if (snap) {
            _sidResCache = { status: 'fulfilled', value: snap };
            _sidResKey = session.uuid;
            sidResFill();
        }
    }
    if (window.PortalProfile && window.PortalProfile.getResidence) {
        const res = await window.PortalProfile.getResidence(session.uuid);
        _sidResCache = { status: res ? 'fulfilled' : 'rejected', value: res || null };
        _sidResKey = session.uuid;
        sidResFill();
    }
}

// Official Proges student card faces — data: real Progres card object.
function renderStudentCardPage(card) {
    if (!card) return '';
    const esc = _sidEsc;
    const prnAr = esc(card.individuPrenomArabe), nomAr = esc(card.individuNomArabe);
    const reg = esc(card.numeroInscription);
    const year = esc(card.anneeAcademiqueCode);
    const uni = esc(getUniversityName());
    const sess = getProgresSession();
    const uuid = sess && sess.uuid ? String(sess.uuid) : '';
    const qr = v => `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=0&data=${encodeURIComponent(v + uuid)}`;
    const initial = (prnAr || nomAr || '?').charAt(0);
    const person = _sidPersonRows(card, esc);
    const logoImg = id => `<img id="${id}" class="sid-logo" alt="" onerror="this.style.display='none'">`;
    const photoBox = (boxId, imgId, extra) => `
        <span class="sid-photocol">
            <span class="sid-photo rsc-photo-box${extra ? ' ' + extra : ''}" id="${boxId}">
                <span class="sid-avatar">${initial}</span>
                <img id="${imgId}" class="${extra ? 'sid-photoimg-b' : 'sid-photoimg'}" alt="صورة الطالب">
            </span>
        </span>`;
    return `
    <div class="sid-page">
        <div class="sid-head">
            <div class="sid-titles">
                <h2>بطاقة الطالب</h2>
                <p>${uni}</p>
            </div>
        </div>
        <div class="sid-scene">
            <div class="sid-rotbox">
            <div class="sid-card" id="sid-card" onclick="sidFlip()" role="button" aria-label="اقلب البطاقة" tabindex="0">
                <div class="sid-face sid-front">
                    <img class="sid-bg" src="assets/carteetu.jpg" alt="">
                    <div class="sid-head28">
                        ${logoImg('rsc-logo')}
                        <div class="sid-unititle">${uni}</div>
                    </div>
                    <div class="sid-body50">
                        ${photoBox('rsc-photo-box', 'rsc-photo', '')}
                        <div class="sid-fields">${person}</div>
                        <div class="sid-qrcol"><img class="sid-qr" alt="QR" src="${qr('/checkInscription/')}" onerror="this.style.display='none'"></div>
                    </div>
                    <div class="sid-foot12">
                        <span class="sid-reg" dir="ltr">${reg}</span>
                        <span class="sid-year">السنة الجامعية ${year}</span>
                    </div>
                </div>
                <div class="sid-face sid-backface">
                    <img class="sid-bg" src="assets/carteback.jpg" alt="">
                    <div class="sid-head28">
                        ${logoImg('rsc-logo-b')}
                        <div class="sid-unititle" id="sid-back-uni">${uni}</div>
                    </div>
                    <div class="sid-body50">
                        ${photoBox('rsc-photo-box-b', 'rsc-photo-b', 'rsc-photo-box-b')}
                        <div class="sid-fields">${person}<div id="sid-res-body"><span class="sid-res-empty">جاري جلب بطاقة السكن...</span></div></div>
                        <div class="sid-qrcol"><img class="sid-qr" alt="QR" src="${qr('checkHebergement/')}" onerror="this.style.display='none'"></div>
                    </div>
                    <div class="sid-foot12">
                        <span class="sid-reg" dir="ltr">${reg}</span>
                        <span class="sid-year">السنة الجامعية ${year}</span>
                    </div>
                </div>
            </div>
            </div>
        </div>
    </div>`;
}

let progresPhotoUrl = null;
let _photoPromise = null;
let _photoPromiseUuid = '';
const PHOTO_FAIL_TTL = 6 * 60 * 60 * 1000;

// The ministry image endpoint can fail deterministically (500) for some
// accounts. Share one in-flight request and remember failures for a few
// hours instead of hammering it on every screen.
async function fetchProgresPhotoWithRetry(session) {
    if (!session || !session.uuid) return null;
    const failKey = 'progres_photo_fail_' + session.uuid;
    try {
        const lastFail = Number(localStorage.getItem(failKey) || 0);
        if (lastFail && Date.now() - lastFail < PHOTO_FAIL_TTL) return null;
    } catch (e) {}
    if (_photoPromise && _photoPromiseUuid === session.uuid) return _photoPromise;
    _photoPromiseUuid = session.uuid;
    _photoPromise = _fetchProgresPhotoWithRetry(session).then(blob => {
        try {
            if (blob) localStorage.removeItem(failKey);
            else localStorage.setItem(failKey, String(Date.now()));
        } catch (e) {}
        return blob;
    });
    return _photoPromise;
}

async function _fetchProgresPhotoWithRetry(session, attempts = 3) {
    for (let i = 0; i < attempts; i++) {
        try {
            const res = await fetch(`${API_BASE}/api/progres/photo?uuid=${encodeURIComponent(session.uuid)}`, {
                headers: { Authorization: session.token },
            });
            if (!res.ok) {
                console.error('[progres-photo] فشل الطلب، الكود:', res.status);
                try { console.error('[progres-photo] نص الخطأ:', (await res.text()).slice(0, 120)); } catch (e) {}
                if (res.status === 404) break;
            } else {
                const buf = await res.arrayBuffer();
                const b = new Uint8Array(buf);
                // Sniff real format from magic bytes — headers can lie
                let mime = '';
                if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) mime = 'image/jpeg';
                else if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) mime = 'image/png';
                console.log(`[progres-photo] محاولة ${i + 1}: ${res.status} | ${buf.byteLength} بايت | نوع مكتشف: ${mime || 'غير معروف'}`);
                if (mime && buf.byteLength >= 500) {
                    return new Blob([buf], { type: mime });
                }
            }
        } catch (e) {
            console.error('[progres-photo] استثناء:', e.message);
        }
        await new Promise(r => setTimeout(r, 1200 * (i + 1)));
    }
    return null;
}

async function loadProgresImages() {
    const session = getProgresSession();
    if (!session) return;
    if (document.getElementById('rsc-photo')) {
        const blob = await fetchProgresPhotoWithRetry(session);
        const live = document.getElementById('rsc-photo');
        if (!live) return;
        const box = live.closest('.rsc-photo-box');
        if (blob) {
            if (progresPhotoUrl) URL.revokeObjectURL(progresPhotoUrl);
            progresPhotoUrl = URL.createObjectURL(blob);
            live.onload = () => box?.classList.remove('photo-failed');
            live.onerror = () => box?.classList.add('photo-failed');
            live.src = progresPhotoUrl;
            const back = document.getElementById('rsc-photo-b');
            if (back) back.src = progresPhotoUrl;
        } else {
            box?.classList.add('photo-failed');
        }
    }
    const logo = document.getElementById('rsc-logo');
    if (logo && session.etab && !logo.dataset.tried) {
        logo.dataset.tried = '1';
        try {
            const res = await fetch(`${API_BASE}/api/progres/logo/${session.etab}`, {
                headers: { Authorization: session.token },
            });
            if (res.ok) {
                const blob = await res.blob();
                if (blob.type.startsWith('image/')) {
                    const url = URL.createObjectURL(blob);
                    logo.src = url;
                    const backLogo = document.getElementById('rsc-logo-b');
                    if (backLogo) { backLogo.src = url; backLogo.style.display = ''; }
                }
            }
        } catch (e) { /* logo optional */ }
    }
}

// ---------------------------------------------------------------------------
// Progres sub-views: home grid -> one screen per service, data cached once
// ---------------------------------------------------------------------------
let progresCache = null;
let progresCurrentView = null;

function saveProgresCache() {
    if (!progresCache) return;
    try { localStorage.setItem('progres_cache', JSON.stringify(progresCache)); } catch (e) {}
}
function loadProgresCache() {
    try {
        const raw = localStorage.getItem('progres_cache');
        if (raw) {
            progresCache = JSON.parse(raw);
            if (progresCache.universityName) setUniversityName(progresCache.universityName);
            if (progresCache.specialtyName) setSpecialtyName(progresCache.specialtyName);
            if (progresCache.wilaya) setUserWilaya(progresCache.wilaya);
            updateAccountSubtitle();
        }
    } catch (e) {}
}
function clearProgresCache() {
    progresCache = null;
    try { localStorage.removeItem('progres_cache'); } catch (e) {}
}

async function ensureProgresData() {
    const session = getProgresSession();
    if (!session) throw new Error('no-session');
    if (progresCache && String(progresCache.cardId) === String(session.selectedCard || '')) return progresCache;
    if (!progresCache) loadProgresCache();
    if (progresCache && String(progresCache.cardId) === String(session.selectedCard || '')) return progresCache;
    let cards = session.cards;
    if (!cards) {
        cards = await progresFetch('cards');
        session.cards = cards;
        setProgresSession(session);
    }
    if (!Array.isArray(cards) || cards.length === 0) throw new Error('no-cards');
    const first = cards[0] || {};
    const uni = first.etablissementLibelleAr || first.etablissementLibelle || first.etablissementLibelleLt || '';
    if (uni) setUniversityName(String(uni).trim());
    const spec = first.ofLlFiliereArabe || first.ofLlFiliere || first.filiere || first.specialiteLibelleAr || first.specialty || '';
    if (spec) setSpecialtyName(String(spec).trim());
    const wil = first.wilayaLibelle || first.wilaya || first.wilayaCode || first.etablissementWilaya || '';
    if (wil) setUserWilaya(String(wil).trim());
    const select = document.getElementById('grades-card-select');
    if (select) select.innerHTML = cards.map(c => `<option value="${escHtml(c.id)}">${progresCardLabel(c)}</option>`).join('');
    let cardId = session.selectedCard && cards.some(c => String(c.id) === String(session.selectedCard))
        ? String(session.selectedCard)
        : String(cards[0].id);
    let data = await fetchProgresCardData(cardId);
    let gradesCardId = cardId;
    let notice = '';
    if (!progresCardHasData(data)) {
        for (const other of cards) {
            if (String(other.id) === String(cardId)) continue;
            const alt = await fetchProgresCardData(String(other.id));
            if (progresCardHasData(alt)) {
                data = alt;
                gradesCardId = String(other.id);
                notice = `<div class="grades-notice"><i class="fas fa-circle-info"></i> لا توجد نقاط منشورة لهذه السنة بعد — هذه نقاط <strong>${progresCardLabel(other)}</strong></div>`;
                break;
            }
        }
    }
    if (select) select.value = cardId;
    session.selectedCard = cardId;
    setProgresSession(session);
    const gradesCard = cards.find(c => String(c.id) === String(gradesCardId));
    const selectedCard = cards.find(c => String(c.id) === String(cardId));
    progresCache = {
        cards,
        cardId,
        cardLabel: gradesCard ? progresCardLabel(gradesCard) : '',
        selectedCard,
        data,
        notice,
        universityName: getUniversityName(),
        specialtyName: getSpecialtyName(),
        wilaya: getUserWilaya(),
    };
    saveProgresCache();
    updateAccountSubtitle();
    return progresCache;
}

// Removed: PROGRES_TILES, renderProgresHome(), showProgresHome()
// Entering the grades section now opens transcripts directly.

async function openProgresView(view) {
    const content = document.getElementById('grades-content');
    if (!content) return;
    progresCurrentView = view;
    document.getElementById('grades-toolbar-wrap')?.classList.remove('hidden');
    content.innerHTML = '<div class="mobile-empty"><i class="fas fa-spinner fa-spin"></i><p>جاري جلب البيانات من الوزارة...</p></div>';
    try {
        const c = await ensureProgresData();
        const back = `<button class="btn btn-ghost btn-sm ph-back" onclick="switchSection('home')"><i class="fas fa-arrow-right"></i> الرئيسية</button>`;
        let html = '';
        if (view === 'card') {
            // بطاقة الطالب تابعة للسنة المختارة، لا علاقة لها بتوفر النقاط
            const s0 = getProgresSession();
            const sel0 = document.getElementById('grades-card-select');
            const wanted = (sel0 && sel0.value) || (s0 && s0.idCardYear) || (s0 && s0.selectedCard) || '';
            const cardObj = (wanted && c.cards.find(x => String(x.id) === String(wanted))) || c.cards[0] || c.selectedCard;
            if (s0 && cardObj) {
                s0.idCardYear = String(cardObj.id);
                setProgresSession(s0);
            }
            html = renderStudentCardPage(cardObj);
            setGradesCardView(true);
        } else {
            html = back + (view === 'exams'
                ? (renderExamList(c.data.exams.status === 'fulfilled' ? c.data.exams.value : []) || '<div class="mobile-empty"><i class="fas fa-hourglass-half"></i><p>لا توجد نقاط امتحانات بعد</p></div>')
                : view === 'cc'
                    ? (renderCcGroups(c.data.cc.status === 'fulfilled' ? c.data.cc.value : []) || '<div class="mobile-empty"><i class="fas fa-hourglass-half"></i><p>لا توجد نقاط تحكم مستمر بعد</p></div>')
                    : view === 'debts'
                        ? (await (async () => {
                            const dettes = await fetchAcademicDettes();
                            return renderDebts(
                                c.data.exams.status === 'fulfilled' ? c.data.exams.value : [],
                                c.data.cc.status === 'fulfilled' ? c.data.cc.value : [],
                                dettes);
                        })())
                        : (() => {
                        const body = c.notice + renderAnnual(c.data.annual, c.cardLabel) + renderTranscripts(c.data.transcripts.status === 'fulfilled' ? c.data.transcripts.value : []);
                        return body.trim() ? body : '<div class="mobile-empty"><i class="fas fa-hourglass-half"></i><p>لا توجد نقاط منشورة بعد</p></div>';
                    })());
            setGradesCardView(false);
        }
        content.innerHTML = html;
        if (view === 'card') { loadProgresImages(); sidResidence(); sidBindFit(); requestAnimationFrame(() => { sidFitCard(); }); }
        updateBnActive();
    } catch (e) {
        setGradesCardView(false);
        updateBnActive();
        if (e.message === 'status-401') {
            // 401 عابر (جسر/وزارة) شائع — لا نمسح الجلسة أبداً من هنا؛
            // المسح فقط عند خروج صريح أو دخول جديد. نرشد لإعادة الدخول.
            showToast('تعذر التحقق من الجلسة — إن تكرر أعد تسجيل الدخول', 'error');
        } else {
            content.innerHTML = '<div class="mobile-empty"><i class="fas fa-triangle-exclamation"></i><p>تعذر جلب البيانات حالياً، حاول من جديد</p></div>';
        }
    }
}

async function onProgresCardChange(value) {
    const s = getProgresSession();
    if (!s) return;
    s.selectedCard = value;
    s.idCardYear = value;
    setProgresSession(s);
    clearProgresCache();
    if (progresCurrentView) await openProgresView(progresCurrentView);
}

// Direct entry point: entering grades section opens transcripts view
async function loadProgresGrades() {
    progresCurrentView = 'transcripts';
    openProgresView('transcripts');
}

function renderGradesSection() {
    const loginView = document.getElementById('grades-login-view');
    const dataView = document.getElementById('grades-data-view');
    if (!loginView || !dataView) return;
    const session = getProgresSession();
    loginView.classList.toggle('hidden', !!session);
    dataView.classList.toggle('hidden', !session);
    if (session) {
        const gsn = document.getElementById('grades-student-name');
        if (gsn) gsn.textContent = 'نقاطي — ' + (session.name || '');
    } else {
        setGradesCardView(false);
        progresCurrentView = null;
        updateBnActive();
    }
}

let calcData = JSON.parse(localStorage.getItem('lmd_calc_v2') || '{"sem1":[],"sem2":[]}');

function saveCalc() {
    localStorage.setItem('lmd_calc_v2', JSON.stringify(calcData));
}

function addCalcModule(sem) {
    calcData[sem].push({ name: '', coef: 1, exam: '', hasTd: false, td: '' });
    saveCalc();
    renderCalcModules(sem);
}

function removeCalcModule(sem, idx) {
    const card = document.querySelector(`[data-sem="${sem}"][data-idx="${idx}"]`);
    if (card) {
        card.style.transition = 'all 0.3s ease';
        card.style.opacity = '0';
        card.style.transform = 'translateX(30px) scale(0.95)';
        card.style.maxHeight = card.offsetHeight + 'px';
        setTimeout(() => {
            card.style.maxHeight = '0';
            card.style.padding = '0';
            card.style.margin = '0';
            card.style.border = 'none';
        }, 150);
        setTimeout(() => {
            calcData[sem].splice(idx, 1);
            saveCalc();
            renderCalcModules(sem);
        }, 400);
    } else {
        calcData[sem].splice(idx, 1);
        saveCalc();
        renderCalcModules(sem);
    }
}

function toggleTd(sem, idx) {
    calcData[sem][idx].hasTd = !calcData[sem][idx].hasTd;
    if (!calcData[sem][idx].hasTd) calcData[sem][idx].td = '';
    saveCalc();
    renderCalcModules(sem);
}

function updateCalcField(sem, idx, field, val) {
    if (field === 'coef') val = clampCoef(val);
    else if (field === 'exam' || field === 'td') val = clampMark(val);
    calcData[sem][idx][field] = val;
    saveCalc();
    recalcSingle(sem, idx);
    recalcSemester(sem);
    recalcGPA();
    runAdvisor();
}

function getCalcAvg(mod) {
    const exam = parseFloat(mod.exam);
    if (isNaN(exam)) return null;
    if (mod.hasTd) {
        const td = parseFloat(mod.td);
        if (isNaN(td)) return exam * 0.6;
        return (td * 0.40) + (exam * 0.60);
    }
    return exam;
}

function getSemesterAvg(sem) {
    const modules = calcData[sem].filter(m => getCalcAvg(m) !== null);
    if (modules.length === 0) return null;
    let totalW = 0, totalC = 0;
    modules.forEach(m => {
        const avg = getCalcAvg(m);
        const c = parseFloat(m.coef) || 1;
        totalW += avg * c;
        totalC += c;
    });
    return totalC > 0 ? totalW / totalC : null;
}

function getAvgClass(avg) {
    if (avg === null) return '';
    if (avg >= 16) return 'excellent';
    if (avg >= 14) return 'good';
    if (avg >= 10) return 'average';
    return 'poor';
}

function recalcSingle(sem, idx) {
    const el = document.getElementById(`avg-${sem}-${idx}`);
    if (!el) return;
    const avg = getCalcAvg(calcData[sem][idx]);
    el.textContent = avg !== null ? avg.toFixed(2) : '--';
    el.className = 'calc-module-avg ' + getAvgClass(avg);
}

function recalcSemester(sem) {
    const el = document.getElementById(`calc-${sem}-avg`);
    if (!el) return;
    const avg = getSemesterAvg(sem);
    el.textContent = avg !== null ? avg.toFixed(2) + ' / 20' : '--';
}

function recalcGPA() {
    const s1 = getSemesterAvg('sem1');
    const s2 = getSemesterAvg('sem2');
    const gaugeVal = document.getElementById('gauge-value');
    const gaugeCircle = document.getElementById('gauge-circle');
    const finalEl = document.getElementById('calc-final-gpa');
    const statusEl = document.getElementById('calc-status-msg');

    let gpa = null;
    if (s1 !== null && s2 !== null) gpa = (s1 + s2) / 2;
    else if (s1 !== null) gpa = s1;
    else if (s2 !== null) gpa = s2;

    const circumference = 2 * Math.PI * 52;
    const pct = gpa !== null ? Math.max(0, Math.min(1, gpa / 20)) : 0;
    const offset = circumference * (1 - pct);

    gaugeCircle.style.strokeDasharray = circumference;
    gaugeCircle.style.strokeDashoffset = offset;

    if (gpa !== null) {
        gaugeCircle.style.stroke = gpa >= 10 ? '#28a745' : '#dc3545';
        gaugeVal.textContent = gpa.toFixed(2);
        gaugeVal.style.color = gpa >= 10 ? '#28a745' : '#dc3545';
        finalEl.textContent = gpa.toFixed(2) + ' / 20';
        finalEl.style.color = gpa >= 10 ? 'var(--accent)' : '#dc3545';
        statusEl.className = 'calc-status-msg ' + (gpa >= 10 ? 'pass' : 'fail');
        statusEl.innerHTML = gpa >= 10
            ? '<i class="fas fa-check-circle"></i> مبروك! لقد نجحت في السنة'
            : '<i class="fas fa-times-circle"></i> للأسف لم تحقق النجاح';
    } else {
        gaugeCircle.style.stroke = 'var(--accent)';
        gaugeVal.textContent = '--';
        gaugeVal.style.color = '';
        finalEl.textContent = '--';
        finalEl.style.color = '';
        statusEl.className = 'calc-status-msg';
        statusEl.innerHTML = '';
    }
}

function runAdvisor() {
    const advisor = document.getElementById('calc-advisor');
    const advisorText = document.getElementById('calc-advisor-text');
    // Find the one module with empty exam
    let emptyExamModules = [];
    ['sem1', 'sem2'].forEach(sem => {
        calcData[sem].forEach((m, i) => {
            if (m.exam === '' && m.name) emptyExamModules.push({ sem, idx: i, name: m.name });
        });
    });

    if (emptyExamModules.length === 1) {
        const target = emptyExamModules[0];
        const sem = target.sem;
        const idx = target.idx;
        const mod = calcData[sem][idx];
        const coef = parseFloat(mod.coef) || 1;

        // Calculate what's needed from all other modules
        let totalCoef = 0, totalPoints = 0;
        ['sem1', 'sem2'].forEach(s => {
            calcData[s].forEach((m, i) => {
                if (s === sem && i === idx) return;
                const avg = getCalcAvg(m);
                if (avg !== null) {
                    const c = parseFloat(m.coef) || 1;
                    totalPoints += avg * c;
                    totalCoef += c;
                }
            });
        });
        totalCoef += coef;
        const needed = (10 * totalCoef - totalPoints) / coef;

        if (needed > 0 && needed <= 20) {
            advisor.classList.remove('hidden');
            let tdNote = mod.hasTd && mod.td ? ` (مع TD = ${mod.td})` : '';
            advisorText.innerHTML = `في مادة <strong>${target.name}</strong>${tdNote}: تحتاج <strong>${needed.toFixed(2)}/20</strong> في الامتحان للوصول إلى معدل 10`;
        } else if (needed > 20) {
            advisor.classList.remove('hidden');
            advisorText.innerHTML = `<strong>تنبيه:</strong> حتى لو حصلت على 20 في مادة ${target.name} فلن تتمكن من رفع المعدل إلى 10 بمفردها`;
        } else {
            advisor.classList.add('hidden');
        }
    } else {
        advisor.classList.add('hidden');
    }
}

function renderCalcModules(sem) {
    const container = document.getElementById(`calc-modules-${sem}`);
    container.innerHTML = '';
    calcData[sem].forEach((m, i) => {
        const avg = getCalcAvg(m);
        const card = document.createElement('div');
        card.className = 'calc-module-card';
        card.setAttribute('data-sem', sem);
        card.setAttribute('data-idx', i);

        const examInput = m.hasTd
            ? `<div class="calc-field calc-field-exam"><label>الامتحان (⁄20)</label><input type="number" min="0" max="20" step="0.01" placeholder="0-20" value="${escHtml(m.exam ?? '')}" oninput="updateCalcField('${sem}',${i},'exam',this.value)"></div>
               <div class="calc-field calc-field-td"><label>TD / TP (⁄20)</label><input type="number" min="0" max="20" step="0.01" placeholder="0-20" value="${escHtml(m.td ?? '')}" oninput="updateCalcField('${sem}',${i},'td',this.value)"></div>`
            : `<div class="calc-field calc-field-exam"><label>الامتحان (⁄20)</label><input type="number" min="0" max="20" step="0.01" placeholder="0-20" value="${escHtml(m.exam ?? '')}" oninput="updateCalcField('${sem}',${i},'exam',this.value)"></div>`;

        card.innerHTML = `
            <div class="calc-module-header-row">
                <div class="calc-module-num">${i + 1}</div>
                <button class="calc-remove-btn" onclick="removeCalcModule('${sem}',${i})" title="حذف">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <input class="calc-module-name" type="text" placeholder="اسم المادة..."
                value="${escHtml(m.name ?? '')}" oninput="updateCalcField('${sem}',${i},'name',this.value)">
            <div class="calc-module-fields ${m.hasTd ? 'has-td' : ''}">
                <div class="calc-field calc-field-coef">
                    <label>المعامل</label>
                    <input type="number" min="1" max="10" step="0.5" placeholder="1"
                        value="${escHtml(m.coef ?? '')}" oninput="updateCalcField('${sem}',${i},'coef',this.value)">
                </div>
                ${examInput}
                <div class="calc-module-avg ${getAvgClass(avg)}" id="avg-${sem}-${i}">
                    ${avg !== null ? avg.toFixed(2) : '--'}
                </div>
            </div>
            <div class="calc-td-toggle-row">
                <span class="calc-td-label"> TD / TP</span>
                <div class="calc-switch ${m.hasTd ? 'on' : ''}" onclick="toggleTd('${sem}',${i})"></div>
                <span class="calc-td-hint">${m.hasTd ? 'مفعّل' : 'معطّل'}</span>
            </div>
        `;
        container.appendChild(card);
    });
    recalcGPA();
    runAdvisor();
}

function switchCalcTab(btn, sem) {
    document.querySelectorAll('.calc-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.calc-sem').forEach(c => c.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`calc-${sem}`).classList.add('active');
}

function resetCalculator() {
    if (!confirm('هل تريد مسح جميع البيانات؟')) return;
    calcData = { sem1: [], sem2: [] };
    saveCalc();
    renderCalcModules('sem1');
    renderCalcModules('sem2');
    document.getElementById('calc-advisor').classList.add('hidden');
}

function shareCalcResult() {
    const s1 = getSemesterAvg('sem1');
    const s2 = getSemesterAvg('sem2');
    let gpa = null;
    if (s1 !== null && s2 !== null) gpa = (s1 + s2) / 2;
    else if (s1 !== null) gpa = s1;
    else if (s2 !== null) gpa = s2;

    let text = 'حاسبة المعدل - نظام LMD\n';
    text += 'بوابة الطالب الجامعي\n';
    text += '━━━━━━━━━━━━━━━━━━\n';
    ['sem1', 'sem2'].forEach(sem => {
        const label = sem === 'sem1' ? 'السداسي الأول' : 'السداسي الثاني';
        text += `\n${label}:\n`;
        calcData[sem].forEach((m, i) => {
            const avg = getCalcAvg(m);
            const td = m.hasTd ? `TD=${m.td || '-'}` : '';
            text += `  ${i+1}. ${m.name || 'بدون اسم'} | معامل ${m.coef} ${td} | امتحان ${m.exam || '-'} | ${avg !== null ? avg.toFixed(2) : '--'}\n`;
        });
        const sAvg = getSemesterAvg(sem);
        text += `  → معدل ${label}: ${sAvg !== null ? sAvg.toFixed(2) : '--'}\n`;
    });
    text += `\n━━━━━━━━━━━━━━━━━━\n`;
    text += `المعدل العام: ${gpa !== null ? gpa.toFixed(2) + ' / 20' : '--'}\n`;
    text += gpa !== null ? (gpa >= 10 ? '✅ ناجح' : '❌ راسب') : '';

    if (navigator.share) {
        navigator.share({ title: 'حاسبة المعدل', text });
    } else {
        navigator.clipboard.writeText(text).then(() => showToast('تم نسخ النتيجة', 'success'));
    }
}

// ============================================
// E-LEARNING LIBRARY VIEW — Moodle 5-step flow
// Isolated module. Does not touch login, meals, grades or sessions.
// Uses window.PortalNative.MoodleService when a master token is
// configured; otherwise runs on bundled mock data for testing.
// ============================================
window.LibraryView = (function () {
    'use strict';

    const $ = function (id) { return document.getElementById(id); };
    const escapeHtml = function (s) {
        return String(s || '')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };

    const LEVELS = [
        { id: 'L1', name: 'السنة الأولى', icon: 'fa-seedling', sems: [1, 2] },
        { id: 'L2', name: 'السنة الثانية', icon: 'fa-sprout', sems: [3, 4] },
        { id: 'L3', name: 'السنة الثالثة', icon: 'fa-tree', sems: [5, 6] },
        { id: 'M1', name: 'ماستر 1', icon: 'fa-user-graduate', sems: [1, 2] },
        { id: 'M2', name: 'ماستر 2', icon: 'fa-user-graduate', sems: [3, 4] },
    ];
    const YNAME = function (id) {
        const f = LEVELS.filter(function (l) { return l.id === id; });
        return f.length ? f[0].name : id;
    };
    const SEM_NAMES = { S1: 'السداسي الأول', S2: 'السداسي الثاني' };

    // Headers: a "year" category is one whose (accent-free) name starts with a year
    // phrase. The remainder of the name after the phrase is the actual branch
    // (شعبة/تخصص), e.g. "Première Année Commerce international" -> "commerce international".
    const HEAD_RE = /^(?:premiere|premier|1(?:er|ere|re)?)(?:\s+(?:er|ere|re))?\s+annee\b|^(?:deuxieme|2(?:eme|e)?)(?:\s+eme)?\s+annee\b|^(?:troisieme|3(?:eme|e)?)(?:\s+eme)?\s+annee\b|^master\s+(1|i|2|ii)\b|^1(?:er|ere|re)?\s+annee\s+master\b|^2(?:eme|e)?\s+annee\s+master\b/i;
    const YEAR_HEAD = {
        L1: /^(?:premiere|premier|1(?:er|ere|re)?)(?:\s+(?:er|ere|re))?\s+annee\b/i,
        L2: /^(?:deuxieme|2(?:eme|e)?)(?:\s+eme)?\s+annee\b/i,
        L3: /^(?:troisieme|3(?:eme|e)?)(?:\s+eme)?\s+annee\b/i,
        M1: /^master\s+(1|i)\b|^1(?:er|ere|re)?\s+annee\s+master\b/i,
        M2: /^master\s+(2|ii)\b|^2(?:eme|e)?\s+annee\s+master\b/i,
    };
    const SEM_TAG_RE = /\bsemestr|\bسداسي/i;
    const AR_ORD = { 1: 'اول', 2: 'ثاني', 3: 'ثالث', 4: 'رابع', 5: 'خامس', 6: 'سادس' };

    function normText(s) {
        return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
    }
    function prettyName(s) {
        s = String(s || '');
        return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
    }
    function branchOf(n) {
        return n.replace(HEAD_RE, '').replace(/^[\s:.，,;—-]+|[\s:.，,;—-]+$/g, '').trim();
    }
    function semKidMatch(name, num) {
        const n = normText(name);
        if (new RegExp('(?:semestre\\s*)?\\b' + num + '\\b', 'i').test(n)) return true;
        if (new RegExp('السداسي\\s*(ال)?' + AR_ORD[num], 'i').test(n)) return true;
        return n.indexOf('semestr') === -1 && n.indexOf('سداسي') === -1 ? false : false;
    }
    function libSize(bytes) {
        bytes = Number(bytes) || 0;
        if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' MB';
        if (bytes >= 1024) return (bytes / 1024).toFixed(0) + ' KB';
        return bytes + ' B';
    }
    function cleanName(name) {
        return String(name || 'file').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim() || 'file';
    }
    function mimeOf(name, mime) {
        if (mime && mime.indexOf('application/octet-stream') === -1 && mime) return mime;
        const p = String(name || '').toLowerCase();
        if (p.indexOf('.pdf') !== -1) return 'application/pdf';
        if (p.indexOf('.docx') !== -1) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        if (p.indexOf('.doc') !== -1) return 'application/msword';
        if (p.indexOf('.ppt') !== -1) return 'application/vnd.ms-powerpoint';
        if (p.indexOf('.pptx') !== -1) return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
        if (p.indexOf('.xls') !== -1) return 'application/vnd.ms-excel';
        if (p.indexOf('.xlsx') !== -1) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        if (p.indexOf('.zip') !== -1) return 'application/zip';
        if (p.indexOf('.png') !== -1) return 'image/png';
        if (p.indexOf('.jpg') !== -1 || p.indexOf('.jpeg') !== -1) return 'image/jpeg';
        return mime || 'application/octet-stream';
    }
    function coursesOf(r) {
        return Array.isArray(r) ? r : (r && r.courses) ? r.courses : [];
    }
    function b64ToU8(b64) {
        if (!b64) return new Uint8Array(0);
        const bin = window.atob(b64);
        const len = bin.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
        return bytes;
    }
    function timer(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

    function MoodleService() {
        return window.PortalNative && window.PortalNative.MoodleService ? window.PortalNative.MoodleService : null;
    }
    function liveEnabled() { const m = MoodleService(); return !!(m && m.isConfigured && m.isConfigured()); }
    function libGet(url) {
        const pn = window.PortalNative;
        const fn = pn && pn.libraryFile ? pn.libraryFile : null;
        if (fn) return fn(url);
        return fetch(url).then(function (r) {
            return r.arrayBuffer().then(function (buf) {
                let ct = '';
                try { ct = r.headers.get('content-type') || ''; } catch (e) {}
                return { status: r.status, contentType: ct, bytes: new Uint8Array(buf) };
            });
        });
    }

    // ---- cached platform data ----
    let CATS = [];
    const CATMAP = {};
    let KIDS = {};
    const CONTENT = {};      // category ids (ancestors) that contain descendant courses
    const LEVEL_CATS = {};   // level id -> array of year-category records
    const LEVEL_BRANCHES = {}; // level id -> [{key,name,cats,count}]
    let CATS_LOADED = null;

    function ensureCats() {
        if (CATS_LOADED) return CATS_LOADED;
        CATS_LOADED = new Promise(function (resolve, reject) {
            if (!liveEnabled()) { reject(new Error('moodle-unconfigured')); return; }
            const m = MoodleService();
            const fetchCats = m.getCategories();
            Promise.race([
                fetchCats,
                new Promise(function (_, rej) { setTimeout(function () { rej(new Error('moodle-timeout')); }, 30000); }),
            ]).then(function (arr) {
                if (!Array.isArray(arr) || !arr.length) throw new Error('moodle-empty');
                CATS = arr.filter(function (c) { return String(c.visible !== undefined ? c.visible : 1) !== '0'; });
                CATS.forEach(function (c) {
                    CATMAP[c.id] = c;
                    c._cc = Number(c.coursecount) || 0;
                    (KIDS[c.parent] = KIDS[c.parent] || []).push(c);
                });
                // ancestors of any category that holds courses directly have content
                CATS.forEach(function (c) {
                    if (!c._cc) return;
                    let p = c.parent, depth = 0;
                    while (p != null && p !== 0 && CATMAP[p] && depth < 10) {
                        if (CONTENT[p]) break;
                        CONTENT[p] = true;
                        p = CATMAP[p].parent;
                        depth++;
                    }
                });
                LEVELS.forEach(function (lv) {
                    const yearCats = CATS.filter(function (c) {
                        const n = normText(c.name);
                        const h = YEAR_HEAD[lv.id];
                        if (!h || !h.test(n)) return false;
                        if (SEM_TAG_RE.test(n)) return false;
                        return true;
                    });
                    yearCats.forEach(function (c) { c._branch = branchOf(normText(c.name)); });
                    LEVEL_CATS[lv.id] = yearCats;
                    const grp = {};
                    yearCats.forEach(function (c) {
                        const key = c._branch || 'لم يحدد';
                        grp[key] = grp[key] || { key: key, name: prettyName(key), cats: [], count: 0 };
                        grp[key].cats.push(c);
                        grp[key].count += c._cc;
                    });
                    LEVEL_BRANCHES[lv.id] = Object.keys(grp).map(function (k) { return grp[k]; })
                        .filter(function (g) { return g.cats.some(function (c) { return hasContent(c); }); })
                        .sort(function (a, b) { return b.count - a.count; });
                });
                // best-effort: which courses this account can actually open
                (function () {
                    const m = MoodleService();
                    const mc = m && m.getMyCourses ? m.getMyCourses() : null;
                    if (mc && mc.then) {
                        mc.then(function (list) {
                            (list || []).forEach(function (c) { STATE.myCourses[c.id] = true; });
                        }).catch(function () {});
                    }
                })();
                resolve(CATS);
            }).catch(reject);
        });
        return CATS_LOADED;
    }
    function hasContent(c) {
        return !!c._cc || CONTENT[c.id] === true;
    }

    // ---- state ----
    const STATE = {
        levelId: 'L1',
        branchKey: null,
        branchYear: 'L1',
        sem: 'S1',
        subjects: null,    // { S1:[...], S2:[...] }
        coursesAll: null,
        subject: null,
        files: [],
        myCourses: {},     // course.id -> true when the account is enrolled
        busy: false,
        mode: 'dspace',    // dspace only (moodle retired: needs per-student login)
        dsRepo: 'ummto',
        dsChip: '',
        dsQ: '',
        dsResults: [],
        dsBusy: false,
        dsInputTimer: null,
        scQ: '',
        scResults: [],
        scBusy: false,
        scChip: '',
        scInputTimer: null,
        scCurrent: null,
    };

    function setTitle(n, txt) { const el = $('lib-title-' + n); if (el) el.textContent = txt; }
    function hideAllLibSteps() {
        for (let i = 1; i <= 5; i++) {
            const el = $('lib-step-' + i);
            if (el) el.classList.remove('active');
        }
        const d = $('lib-step-dspace');
        if (d) d.classList.remove('active');
        const s = $('lib-step-scribd');
        if (s) s.classList.remove('active');
    }
    function go(step) {
        hideAllLibSteps();
        const el = $('lib-step-' + step);
        if (el) el.classList.add('active');
    }
    function goDspace() {
        hideAllLibSteps();
        const el = $('lib-step-dspace');
        if (el) el.classList.add('active');
    }
    function goScribd() {
        hideAllLibSteps();
        const el = $('lib-step-scribd');
        if (el) el.classList.add('active');
    }
    function skeletonHTML(kind, n) {
        let out = '';
        for (let i = 0; i < n; i++) out += `<div class="lib-skel ${kind}"></div>`;
        return out;
    }

    // ---- OPEN UNIVERSITY REPOSITORIES (DSpace, registration-free) ----
    // Biggest-benefit / least-harm replacement for the enrolment-gated Moodle:
    // official institutional repositories serve teacher-authored lesson PDFs to
    // anyone via their public REST API, with no account of any kind.
    const DS_REPOS = [
        { key: 'ummto', name: 'مستودع تيزي وزو (الأغنى)', base: 'https://dspace.ummto.dz', desc: 'اقتصاد / حقوق / إنسانيات / علوم' },
        { key: 'ufc', name: 'مستودع التكوين المتواصل UFC', base: 'https://dspace.ufc.dz', desc: 'حقوق / إنسانيات / تسيير' },
    ];
    const DS_CHIPS = [
        { label: 'اقتصاد', q: 'economie' },
        { label: 'محاسبة', q: 'comptabilite' },
        { label: 'قانون', q: 'droit' },
        { label: 'تسيير', q: 'gestion' },
        { label: 'الإعلام والاتصال', q: 'information communication' },
        { label: 'علم الاجتماع', q: 'sociologie' },
        { label: 'إعلام آلي', q: 'informatique' },
        { label: 'رياضيات', q: 'mathematiques' },
        { label: 'جذع مشترك', q: 'tronc commun LMD' },
    ];
    function currentDsRepo() {
        return DS_REPOS.filter(function (r) { return r.key === STATE.dsRepo; })[0] || DS_REPOS[0];
    }
    function renderModeTabs() {
        const t = $('lib-mode-tabs');
        if (!t) return;
        t.innerHTML = `<button type="button" class="lib-tab${STATE.mode !== 'scribd' ? ' active' : ''}" onclick="LibraryView.setMode('dspace')"><i class="fas fa-university"></i>الدروس المفتوحة</button><button type="button" class="lib-tab${STATE.mode === 'scribd' ? ' active' : ''}" onclick="LibraryView.setMode('scribd')"><i class="fas fa-book-open"></i>سكريبـد</button>`;
    }
    function setMode(mode) {
        STATE.mode = mode;
        renderModeTabs();
        if (mode === 'dspace') {
            goDspace();
            renderDsPanel();
            if (STATE.dsQ) dsRun(STATE.dsQ);
        } else if (mode === 'scribd') {
            goScribd();
            renderScPanel();
            if (STATE.scQ) scRun(STATE.scQ);
        } else {
            go(1);
            setTitle(1, '');
            renderStep1();
        }
    }
    function renderDsPanel() {
        const repoBox = $('ds-repos');
        if (repoBox) {
            repoBox.innerHTML = DS_REPOS.map(function (r) {
                return `<button type="button" class="lib-chip${STATE.dsRepo === r.key ? ' active' : ''}" onclick="LibraryView.dsChooseRepo('${r.key}')">${escapeHtml(r.name)}</button>`;
            }).join('');
        }
        const chipBox = $('ds-chips');
        if (chipBox) {
            chipBox.innerHTML = DS_CHIPS.map(function (c) {
                return `<button type="button" class="lib-chip${STATE.dsChip === c.q ? ' active' : ''}" onclick="LibraryView.dsChip('${escapeHtml(c.q.replace(/'/g, ''))}')">${escapeHtml(c.label)}</button>`;
            }).join('');
        }
        const inp = $('ds-input');
        if (inp) {
            inp.value = STATE.dsQ;
            if (!inp.dataset.wired) {
                inp.dataset.wired = '1';
                inp.addEventListener('keyup', function () {
                    if (inp.value.trim() !== STATE.dsQ) {
                        if (STATE.dsInputTimer) clearTimeout(STATE.dsInputTimer);
                        STATE.dsInputTimer = setTimeout(function () { dsRun(inp.value); }, 600);
                    }
                });
                inp.addEventListener('keydown', function (e) {
                    if (e.key === 'Enter') { e.preventDefault(); dsRun(inp.value); }
                });
            }
        }
    }
    function dsChooseRepo(key) {
        STATE.dsRepo = key;
        renderDsPanel();
        if (STATE.dsQ) dsRun(STATE.dsQ);
        else { const r = $('ds-results'); if (r) r.innerHTML = ''; }
    }
    function dsChip(q) {
        STATE.dsChip = String(q || '');
        renderDsPanel();
        const inp = $('ds-input');
        if (inp) inp.value = STATE.dsChip;
        dsRun(STATE.dsChip);
    }
    async function dsJson(url) {
        const pn = window.PortalNative;
        if (pn && typeof pn.dspaceJson === 'function') return pn.dspaceJson(url);
        const r = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
    }
    async function dsRun(q) {
        q = String(q || '').trim();
        STATE.dsQ = q;
        const res = $('ds-results');
        if (!res) return;
        if (!q) { res.innerHTML = ''; return; }
        if (STATE.dsBusy) return;
        STATE.dsBusy = true;
        const repo = currentDsRepo();
        res.innerHTML = skeletonHTML('lib-skel-row', 4);
        try {
            const url = repo.base + '/server/api/discover/search/objects?query=' + encodeURIComponent(q) + '&size=20&page=0';
            const json = await dsJson(url);
            const objWrap = (json && json._embedded && json._embedded.searchResult && json._embedded.searchResult._embedded && json._embedded.searchResult._embedded.objects) || [];
            const items = [];
            objWrap.forEach(function (o) {
                const it = o && o._embedded && o._embedded.indexableObject;
                if (!it || !it.uuid) return;
                const md = it.metadata || {};
                const author = ((md['dc.contributor.author'] || [])[0] || {}).value || '';
                const year = String(((md['dc.date.issued'] || [])[0] || {}).value || '').slice(0, 4);
                const type = String(((md['dc.type'] || [])[0] || {}).value || '');
                items.push({ uuid: it.uuid, name: it.name, author: author, year: year, type: type });
            });
            STATE.dsResults = items;
            renderDsResults(repo, items, res);
        } catch (e) {
            res.innerHTML = `<div class="lib-empty"><i class="fas fa-triangle-exclamation"></i><p>تعذر الوصول إلى المستودع</p><small>${escapeHtml(String((e && e.message) || 'خطأ غير معروف'))} — تحقق من اتصال الإنترنت</small></div>
                <div class="lib-denied-cta"><button class="lib-btn view pressable" onclick="LibraryView.dsChooseRepo('${repo.key}')"><i class="fas fa-rotate-right"></i>إعادة المحاولة</button></div>`;
        }
        STATE.dsBusy = false;
    }
    function dsEmptyHint() {
        return `<div class="lib-empty"><i class="fas fa-folder-open"></i><p>لا نتائج مطابقة</p><small>المستودعات مفهرسة بالفرنسية — جرّب كلمة أخرى (economie، droit، sociologie...) أو اختر تخصصاً من الأعلى</small></div>`;
    }
    function renderDsResults(repo, items, res) {
        if (!items.length) { res.innerHTML = dsEmptyHint(); return; }
        const head = `<div class="ds-note">${items.length} وثيقة من ${escapeHtml(repo.name)}</div>`;
        res.innerHTML = head + items.map(function (d, i) {
            return `<div class="ds-result">
                <span class="ds-ico"><i class="fas fa-file-pdf"></i></span>
                <span class="ds-body">
                    <span class="ds-name">${escapeHtml(d.name)}</span>
                    <span class="ds-meta">${escapeHtml(d.author || 'أستاذ(ة) معروف')}${d.year ? ' · ' + escapeHtml(d.year) : ''}${d.type ? ' · ' + escapeHtml(d.type) : ''}</span>
                </span>
                <span class="lf-actions">
                    <button class="lib-btn view pressable" onclick="LibraryView.dsView(${i})"><i class="fas fa-eye"></i>عرض</button>
                    <button class="lib-btn dl pressable" onclick="LibraryView.dsDownload(${i})"><i class="fas fa-download"></i>تنزيل</button>
                </span>
            </div>`;
        }).join('');
    }
    async function resolveDsBitstream(repo, itemUuid) {
        const bundles = await dsJson(repo.base + '/server/api/core/items/' + itemUuid + '/bundles');
        const bundle = ((bundles._embedded || {}).bundles || []).filter(function (b) { return b.name === 'ORIGINAL'; })[0];
        if (!bundle) return null;
        const bts = await dsJson(repo.base + '/server/api/core/bundles/' + bundle.uuid + '/bitstreams?size=50');
        const list = ((bts._embedded || {}).bitstreams || []);
        const pdf = list.filter(function (b) { return /\.pdf$/i.test(b.name || ''); })[0] || list[0];
        if (!pdf) return null;
        return {
            url: repo.base + '/server/api/core/bitstreams/' + pdf.uuid + '/content',
            name: pdf.name || 'document.pdf',
            size: Number(pdf.sizeBytes) || 0,
        };
    }
    async function dsOpen(i, mode) {
        const d = (STATE.dsResults || [])[i];
        if (!d) return;
        showToast(mode === 'view' ? 'جاري تجهيز الملف للعرض...' : 'جاري التنزيل...', 'info');
        const repo = currentDsRepo();
        let bs;
        try { bs = await resolveDsBitstream(repo, d.uuid); } catch (e) { bs = null; }
        if (!bs || !bs.url) { showToast('تعذر العثور على ملف مرفق في هذه الوثيقة', 'error'); return; }
        // Ensure URL is absolute
        let pdfUrl = String(bs.url || '');
        if (pdfUrl && !/^https?:\/\//i.test(pdfUrl)) pdfUrl = 'https://' + pdfUrl.replace(/^\/+/, '');
        // Bulletproof native handoff — no fetch, no CORS, no sandbox issues.
        // The OS (system browser / PDF viewer) handles BOTH view and download.
        try {
            const cap = window.Capacitor && window.Capacitor.Plugins;
            if (cap && cap.Browser && typeof cap.Browser.open === 'function') {
                await cap.Browser.open({ url: pdfUrl });
            } else {
                window.open(pdfUrl, '_system');
            }
            // Reset UI state immediately after handing off
            showToast(mode === 'view' ? 'تم فتح الملف' : 'تم إرسال الملف للتنزيل', 'success');
        } catch (err) {
            console.error('PDF Open Error:', err);
            showToast('تعذر فتح الملف', 'error');
        }
    }
    function dsView(i) { dsOpen(i, 'view'); }
    function dsDownload(i) { dsOpen(i, 'download'); }

    // ---- SCRIBD (discovery via backend, view-only official embed player) ----
    const SC_CHIPS = [
        { label: 'محاسبة التسيير', q: 'comptabilité de gestion cours' },
        { label: 'إحصاء', q: 'statistiques probabilités cours exercices' },
        { label: 'اقتصاد كلي', q: 'macroéconomie cours' },
        { label: 'رياضيات مالية', q: 'mathématiques financières cours exercices' },
        { label: 'مالية عمومية', q: 'finances publiques cours' },
        { label: 'اقتصاد نقدي', q: 'économie monétaire cours' },
        { label: 'منهجية', q: 'méthodologie de recherche mémoire' },
        { label: 'ذكاء اصطناعي', q: 'intelligence artificielle cours' },
        { label: 'تسيير', q: 'gestion management cours' },
    ];
    function renderScPanel() {
        const chipBox = $('sc-chips');
        if (chipBox) {
            chipBox.innerHTML = SC_CHIPS.map(function (c) {
                return `<button type="button" class="lib-chip${STATE.scChip === c.q ? ' active' : ''}" onclick="LibraryView.scChip('${escapeHtml(c.q.replace(/'/g, ''))}')">${escapeHtml(c.label)}</button>`;
            }).join('');
        }
        const inp = $('sc-input');
        if (inp) {
            inp.value = STATE.scQ;
            if (!inp.dataset.wired) {
                inp.dataset.wired = '1';
                inp.addEventListener('keyup', function () {
                    if (inp.value.trim() !== STATE.scQ) {
                        if (STATE.scInputTimer) clearTimeout(STATE.scInputTimer);
                        STATE.scInputTimer = setTimeout(function () { scRun(inp.value); }, 600);
                    }
                });
                inp.addEventListener('keydown', function (e) {
                    if (e.key === 'Enter') { e.preventDefault(); scRun(inp.value); }
                });
            }
        }
    }
    function scChip(q) {
        STATE.scChip = String(q || '');
        renderScPanel();
        const inp = $('sc-input');
        if (inp) inp.value = STATE.scChip;
        scRun(STATE.scChip);
    }
    async function scRun(q) {
        q = String(q || '').trim();
        STATE.scQ = q;
        const res = $('sc-results');
        if (!res) return;
        if (!q) { res.innerHTML = ''; return; }
        if (STATE.scBusy) return;
        STATE.scBusy = true;
        res.innerHTML = skeletonHTML('lib-skel-row', 4);
        try {
            const r = await fetch(progresApiBase() + '/api/scribd/search', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ q: q }),
            });
            if (r.status === 503) throw new Error('not_configured');
            if (!r.ok) throw new Error('HTTP ' + r.status);
            const json = await r.json();
            const items = (json && json.results) || [];
            STATE.scResults = items;
            renderScResults(items, res);
        } catch (e) {
            const notCfg = String((e && e.message) || '') === 'not_configured';
            res.innerHTML = `<div class="lib-empty"><i class="fas fa-triangle-exclamation"></i><p>${notCfg ? 'بحث سكريبد غير مفعّل بعد' : 'تعذر إجراء البحث'}</p><small>${notCfg ? 'سيُفعَّل قريباً من إدارة التطبيق' : 'تحقق من اتصال الإنترنت ثم أعد المحاولة'}</small></div>`;
        }
        STATE.scBusy = false;
    }
    function renderScResults(items, res) {
        if (!items.length) {
            res.innerHTML = `<div class="lib-empty"><i class="fas fa-folder-open"></i><p>لا نتائج مطابقة</p><small>جرّب كلمات فرنسية أبسط (مثال: comptabilité، macroéconomie) أو اختر مقياساً من الأعلى</small></div>`;
            return;
        }
        res.innerHTML = items.map(function (d, i) {
            return `<div class="ds-result">
                <span class="ds-ico"><i class="fas fa-file-lines"></i></span>
                <span class="ds-body">
                    <span class="ds-name">${escapeHtml(d.title || 'وثيقة')}</span>
                    <span class="ds-meta">${escapeHtml(d.snippet || '')}</span>
                </span>
                <span class="lf-actions">
                    <button class="lib-btn view pressable" onclick="LibraryView.scView(${i})"><i class="fas fa-eye"></i>عرض</button>
                </span>
            </div>`;
        }).join('');
    }
    function scView(i) {
        const d = (STATE.scResults || [])[i];
        if (!d || !d.id) return;
        STATE.scCurrent = d;
        const modal = $('sc-viewer-modal');
        const frame = $('sc-viewer-frame');
        const title = $('sc-viewer-title');
        if (title) title.textContent = d.title || 'وثيقة سكريبد';
        if (frame) frame.src = 'https://www.scribd.com/embeds/' + encodeURIComponent(d.id) + '/content';
        if (modal) modal.classList.remove('hidden');
    }
    function scCloseViewer() {
        const modal = $('sc-viewer-modal');
        const frame = $('sc-viewer-frame');
        if (frame) frame.src = 'about:blank';
        if (modal) modal.classList.add('hidden');
        STATE.scCurrent = null;
    }
    function scOpenExternal() {
        const d = STATE.scCurrent;
        if (!d || !d.id) return;
        const url = 'https://www.scribd.com/' + (d.type === 'presentation' ? 'presentation' : 'document') + '/' + d.id;
        try {
            const cap = window.Capacitor && window.Capacitor.Plugins;
            if (cap && cap.Browser && typeof cap.Browser.open === 'function') { cap.Browser.open({ url: url }); return; }
        } catch (e) {}
        window.open(url, '_system');
    }


    function isLibraryActive() {
        const s = document.getElementById('section-library');
        return !!(s && s.classList.contains('active'));
    }

    // ---- public navigation ----
    function open() {
        STATE.levelId = 'L1';
        STATE.branchKey = null;
        STATE.branchYear = 'L1';
        STATE.sem = 'S1';
        STATE.subject = null;
        STATE.files = [];
        renderModeTabs();
        setMode('dspace');
    }

    async function selectLevel(i) {
        const lv = LEVELS[i];
        if (!lv) return;
        STATE.levelId = lv.id;
        STATE.branchKey = null;
        STATE.branchYear = lv.id;
        go(2);
        setTitle(2, 'شعب ' + lv.name);
        await renderStep2();
    }

    async function selectBranch(i) {
        const arr = LEVEL_BRANCHES[STATE.levelId] || [];
        const b = arr[i];
        if (!b) return;
        STATE.branchKey = b.key;
        STATE.branchYear = STATE.levelId;
        STATE.sem = 'S1';
        STATE.subject = null;
        go(3);
        setTitle(3, b.name);
        await renderStep3();
    }

    async function selectBranchYear(id) {
        const lv = LEVELS.filter(function (l) { return l.id === id; })[0];
        if (!lv) return;
        STATE.branchYear = lv.id;
        STATE.sem = 'S1';
        STATE.subject = null;
        go(4);
        setTitle(4, (STATE.branchKey ? prettyName(STATE.branchKey) : '') + ' — ' + lv.name);
        await renderStep4();
    }

    async function setSem(s) {
        STATE.sem = s;
        go(4);
        setTitle(4, (STATE.branchKey ? prettyName(STATE.branchKey) : '') + ' — ' + YNAME(STATE.branchYear) + ' — ' + SEM_NAMES[s]);
        renderSubjectsFromCache();
    }

    async function openSubject(i) {
        const co = ((STATE.coursesAll || {})[STATE.sem] || [])[i];
        if (!co) return;
        await openSubjectCo(co);
    }

    async function openSubjectCo(co) {
        if (!co) return;
        STATE.subject = co;
        go(5);
        setTitle(5, co.fullname || co.displayname || co.shortname || 'مادة');
        await renderStep5(co);
    }

    function findSubjectById(id) {
        const n = Number(id);
        const all = STATE.coursesAll || {};
        for (const s of Object.keys(all)) {
            const arr = all[s] || [];
            for (let i = 0; i < arr.length; i++) {
                if (Number(arr[i].id) === n) return arr[i];
            }
        }
        return null;
    }

    async function openSubjectById(id) {
        await openSubjectCo(findSubjectById(id));
    }

    function enrolCourse(courseid) {
        const url = 'https://elearning.univ-guelma.dz/course/view.php?id=' + Number(courseid);
        const pn = window.PortalNative;
        if (pn && pn.openInBrowser) {
            pn.openInBrowser(url).catch(function () {
                if (window.open) window.open(url, '_blank');
            });
        } else if (window.open) {
            window.open(url, '_blank');
        }
        showToast('افتح الصفحة، سجّل ذاتياً بنقرة، ثم عد واضغط "إعادة المحاولة"', 'info');
    }

    // ---- rendering ----
    async function renderStep1() {
        const box = $('lib-specialties');
        if (!box) return;
        box.innerHTML = skeletonHTML('lib-skel-card', 5);
        try {
            await ensureCats();
            await timer(350);
            box.innerHTML = LEVELS.map(function (lv, i) {
                const n = (LEVEL_BRANCHES[lv.id] || []).length;
                return `<button class="lib-select pressable" onclick="LibraryView.selectLevel(${i})">
                    <span class="ls-ico"><i class="fas ${lv.icon}"></i></span>
                    <span class="ls-name">${lv.name}</span>
                    <span class="ls-count">${n ? n + ' شعبة' : ''}</span>
                </button>`;
            }).join('');
        } catch (e) {
            box.innerHTML = `<div class="lib-empty"><i class="fas fa-plug-circle-xmark"></i><p>تعذر الاتصال بمنصة التعلم الإلكتروني</p><small>تأكد من اتصالك بالإنترنت وحاول مجدداً</small></div>`;
        }
    }

    async function renderStep2() {
        const box = $('lib-years');
        if (!box) return;
        box.className = 'lib-list';
        box.innerHTML = skeletonHTML('lib-skel-row', 6);
        try {
            await ensureCats();
            const arr = LEVEL_BRANCHES[STATE.levelId] || [];
            await timer(300);
            if (!arr.length) {
                box.innerHTML = `<div class="lib-empty"><i class="fas fa-folder-open"></i><p>لا توجد شعب مسجلة لهذا المستوى</p><small>لا توجد محتويات لهذه السنة على المنصة حالياً</small></div>`;
                return;
            }
            box.innerHTML = arr.map(function (b, i) {
                return `<button class="lib-row pressable" onclick="LibraryView.selectBranch(${i})">
                    <span class="lr-ico"><i class="fas fa-graduation-cap"></i></span>
                    <span class="lr-body">
                        <span class="lr-name">${escapeHtml(b.name)}</span>
                        <span class="lr-meta"><span class="lr-badge">شعبة</span>${b.name ? '' : ''}</span>
                    </span>
                    <i class="fas fa-chevron-left lr-chev"></i>
                </button>`;
            }).join('');
        } catch (e) {
            box.innerHTML = `<div class="lib-empty"><i class="fas fa-plug-circle-xmark"></i><p>تعذر الاتصال بالمنصة</p><small>تأكد من اتصالك ثم أعد المحاولة</small></div>`;
        }
    }

    async function renderStep3() {
        const box = $('lib-semesters');
        if (!box) return;
        box.className = 'lib-chips';
        box.innerHTML = skeletonHTML('lib-skel-chip', 3);
        try {
            await ensureCats();
            const key = STATE.branchKey;
            const avail = LEVELS.filter(function (lv) {
                const cats = (LEVEL_CATS[lv.id] || []).filter(function (c) { return c._branch === key; });
                return cats.some(function (c) { return hasContent(c); });
            });
            await timer(250);
            const arr = avail.map(function (lv) {
                const n = (LEVEL_CATS[lv.id] || []).filter(function (c) {
                    return c._branch === key && hasContent(c);
                }).reduce(function (acc, c) { return acc + c._cc; }, 0);
                return { lv: lv, n: n };
            });
            box.innerHTML = arr.map(function (e) {
                return `<button class="lib-chip pressable" onclick="LibraryView.selectBranchYear('${e.lv.id}')">
                    <i class="fas ${e.lv.icon}"></i>
                    <span>${e.lv.name}</span>
                    <span class="lc-side">${e.n ? e.n + ' مقرر' : 'متوفر'}</span>
                </button>`;
            }).join('');
        } catch (e) {
            box.innerHTML = `<div class="lib-empty"><i class="fas fa-plug-circle-xmark"></i><p>تعذر الاتصال بالمنصة</p></div>`;
        }
    }

    async function renderStep4() {
        const box = $('lib-subjects');
        if (!box) return;
        box.innerHTML = skeletonHTML('lib-skel-row', 5);
        try {
            await ensureCats();
            const key = STATE.branchKey;
            const lvId = STATE.branchYear;
            const semNums = [1, 2];
            const cfg = LEVELS.filter(function (l) { return l.id === lvId; })[0];
            if (cfg) semNums[0] = cfg.sems[0];
            if (cfg) semNums[1] = cfg.sems[1];

            const yearCats = (LEVEL_CATS[lvId] || []).filter(function (c) { return c._branch === key && hasContent(c); });

            // sources per semester
            const sources = { S1: [], S2: [] };
            yearCats.forEach(function (c) {
                const kids = (KIDS[c.id] || []).filter(function (k) { return SEM_TAG_RE.test(normText(k.name)); });
                [['S1', semNums[0]], ['S2', semNums[1]]].forEach(function (pair) {
                    const s = pair[0], num = pair[1];
                    const match = kids.filter(function (k) { return semKidMatch(k.name, num); }).map(function (k) { return k.id; });
                    if (match.length) {
                        sources[s] = sources[s].concat(match);
                        if (c._cc > 0) sources[s].push(c.id);
                    } else {
                        sources[s].push(c.id);
                    }
                });
            });

            const m = MoodleService();
            const out = { S1: [], S2: [] };
            for (const s of Object.keys(sources)) {
                const ids = sources[s].filter(function (v, i, a) { return a.indexOf(v) === i; });
                const fetchAll = Promise.all(ids.map(function (id) { return m.getCoursesByField('category', id); }));
                const rss = await Promise.race([fetchAll, new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, 25000); })]);
                const seen = {};
                rss.forEach(function (r) {
                    coursesOf(r).forEach(function (co) {
                        if (String(co.visible !== undefined ? co.visible : 1) === '0') return;
                        const k = String(co.id || co.fullname);
                        if (seen[k]) return;
                        seen[k] = true;
                        out[s].push(co);
                    });
                });
            }
            STATE.coursesAll = out;
            await timer(300);
            renderSubjectsFromCache();
        } catch (e) {
            box.innerHTML = `<div class="lib-empty"><i class="fas fa-plug-circle-xmark"></i><p>تعذر تحميل المواد</p><small>تحقق من الاتصال وأعد المحاولة</small></div>`;
        }
    }

    function renderSubjectsFromCache() {
        const box = $('lib-subjects');
        if (!box) return;
        const list = ((STATE.coursesAll || {})[STATE.sem] || []);
        const tabs = ['S1', 'S2'].map(function (s) {
            const cnt = ((STATE.coursesAll || {})[s] || []).length;
            return `<button class="lib-chip pressable${STATE.sem === s ? ' active' : ''}" onclick="LibraryView.setSem('${s}')">
                <i class="fas ${s === 'S1' ? 'fa-snowflake' : 'fa-sun'}"></i>
                <span>${SEM_NAMES[s]}</span>
                <span class="lc-side">${cnt || ''}</span>
            </button>`;
        }).join('');
        if (!list.length) {
            box.innerHTML = `<div class="lib-tabs">${tabs}</div>
                <div class="lib-empty"><i class="fas fa-folder-open"></i><p>لا توجد مواد مسجلة لهذه السنة والسداسي</p><small>قد تكون المادة موجودة في سداسي آخر — بدّل من الأعلى</small></div>`;
            return;
        }
        box.innerHTML = `<div class="lib-tabs">${tabs}</div>` + list.map(function (co, i) {
            const mine = STATE.myCourses[Number(co.id)] === true;
            return `<button class="lib-row pressable" onclick="LibraryView.openSubject(${i})">
                <span class="lr-ico"><i class="fas fa-book"></i></span>
                <span class="lr-body">
                    <span class="lr-name">${escapeHtml(co.fullname || co.displayname || co.shortname || 'مادة')}${mine ? ' <i class="fas fa-circle-check lr-ok" title="مسجّل بها"></i>' : ''}</span>
                    <span class="lr-meta"><span class="lr-badge">${escapeHtml(co.shortname || 'مقرر')}</span>${mine ? '<span class="lr-badge lr-badge-mine">متاح لي</span>' : ''}</span>
                </span>
                <i class="fas fa-chevron-left lr-chev"></i>
            </button>`;
        }).join('');
    }

    async function renderStep5(co) {
        const box = $('lib-resources');
        if (!box) return;
        box.innerHTML = skeletonHTML('lib-skel-row', 3);
        let files = [];
        let denied = false;
        let mlib = null;
        try {
            if (liveEnabled()) {
                mlib = MoodleService();
                let sections = [];
                try {
                    const fetched = mlib.getCourseContents(co.id);
                    sections = await Promise.race([fetched, new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, 25000); })]);
                    if (sections && !Array.isArray(sections) && (sections.errorcode || sections.exception)) {
                        const msg = String((sections.errorcode || sections.message || sections.exception) || '');
                        if (/errorcoursecontextnotvalid|access|disponible|notvalid/i.test(msg)) {
                            denied = true;
                        }
                    }
                } catch (e2) {
                    const msg = String((e2 && e2.message) || e2 || '');
                    if (/errorcoursecontextnotvalid|access|disponible|notvalid/i.test(msg)) {
                        denied = true;
                    }
                }
                if (Array.isArray(sections) && !denied) {
                    sections.forEach(function (sec) {
                        (sec.modules || []).forEach(function (mod) {
                            (mod.contents || []).forEach(function (f) {
                                if (f && (f.type === 'file' || f.fileurl)) {
                                    files.push({
                                        name: String(f.filename || f.filepath || mod.name || 'ملف'),
                                        url: String(f.fileurl || ''),
                                        size: f.filesize ? libSize(f.filesize) : '',
                                        mime: String(f.mimetype || ''),
                                    });
                                }
                            });
                        });
                    });
                    const seen = {};
                    files = files.filter(function (f) { const k = f.url || f.name; if (seen[k]) return false; seen[k] = true; return true; });
                }
            }
        } catch (e) { files = []; }
        await timer(300);
        if (!files.length) {
            const mine = STATE.myCourses[Number(co.id)] === true;
            let p, sm, cta = '';
            if (denied && !mine) {
                let openEnrol = false;
                let hasSelf = false;
                try {
                    if (mlib) {
                        const meths = await Promise.race([mlib.getCourseEnrolMethods(co.id), new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, 15000); })]);
                        if (Array.isArray(meths)) {
                            meths.forEach(function (em) {
                                if (!em || !em.status) return;
                                if (em.type === 'self') hasSelf = true;
                                if (em.type === 'self' || em.type === 'guest') openEnrol = true;
                            });
                        }
                    }
                } catch (e3) { /* leave flags false */ }
                if (mlib && mlib.invalidateEnrolment) mlib.invalidateEnrolment();
                if (openEnrol) {
                    p = 'هذه المادة تتطلب تسجيلاً سريعاً';
                    if (hasSelf) {
                        sm = 'المنصة تتيح التسجيل الذاتي (Auto-Inscription) لهذه المادة — افتحها على المنصة، سجّل بنقرة واحدة، ثم اضغط "إعادة المحاولة" لتظهر ملفاتها هنا';
                    } else {
                        sm = 'المنصة تتيح الدخول كضيف لهذه المادة — افتحها على المنصة ثم اضغط "إعادة المحاولة"';
                    }
                    STATE.deniedCourse = co;
                    cta = `<div class="lib-denied-cta">
                        <button class="lib-btn view pressable" onclick="LibraryView.enrolCourse(${co.id})"><i class="fas fa-globe"></i>فتح صفحة المادة على المنصة</button>
                        <button class="lib-btn dl pressable" onclick="LibraryView.openSubjectById(${co.id})"><i class="fas fa-sync-alt"></i>إعادة المحاولة</button>
                    </div>`;
                } else {
                    p = 'هذه المادة غير متاحة لحسابك';
                    sm = 'التسجيل الذاتي غير مفتوح لها على المنصة — يمكنك فتحها بالمتصفح إن أردت';
                    STATE.deniedCourse = co;
                    cta = `<div class="lib-denied-cta">
                        <button class="lib-btn view pressable" onclick="LibraryView.enrolCourse(${co.id})"><i class="fas fa-globe"></i>فتح صفحة المادة على المنصة</button>
                        <button class="lib-btn dl pressable" onclick="LibraryView.openSubjectById(${co.id})"><i class="fas fa-sync-alt"></i>إعادة المحاولة</button>
                    </div>`;
                }
            } else if (denied && mine) {
                p = 'تعذر جلب الملفات حالياً';
                sm = 'يبدو أن خدمة الملفات غير متاحة الآن — حاول مجدداً';
            } else {
                p = 'لا توجد ملفات في هذه المادة';
                sm = 'لم تُرفع ملفات بعد في هذه المادة على المنصة';
            }
            box.innerHTML = `<div class="lib-empty"><i class="fas fa-folder-open"></i><p>${p}</p><small>${sm}</small></div>${cta}`;
            return;
        }
        STATE.files = files;
        box.innerHTML = files.map(function (f, i) {
            const isPdf = /pdf/i.test(f.mime) || /\.pdf$/i.test(f.name) || !f.mime;
            return `<div class="lib-file">
                <span class="lf-ico"><i class="fas ${isPdf ? 'fa-file-pdf' : 'fa-file'}"></i></span>
                <span class="lf-body">
                    <span class="lf-name">${escapeHtml(f.name)}</span>
                    <span class="lf-meta">${escapeHtml(f.size || 'ملف')}</span>
                </span>
                <span class="lf-actions">
                    <button class="lib-btn view pressable" onclick="LibraryView.viewFile(${i})"><i class="fas fa-eye"></i>عرض</button>
                    <button class="lib-btn dl pressable" onclick="LibraryView.downloadFile(${i})"><i class="fas fa-download"></i>تنزيل</button>
                </span>
            </div>`;
        }).join('');
    }

    // ---- file open / download (- real files from the platform) ----
    async function viewFile(i) {
        const f = (STATE.files || [])[i];
        if (!f) return;
        try {
            showToast('جاري فتح الملف...', 'info');
            const res = await libGet(f.url);
            if (!res || !res.status || res.status !== 200) throw new Error('HTTP ' + (res && res.status));
            const pn = window.PortalNative;
            const mime = mimeOf(f.name, f.mime);
            if (pn && pn.viewLibraryFile && (res.base64 || res.bytes)) {
                await pn.viewLibraryFile(cleanName(f.name), mime, res.base64 || arrayBufB64(res));
                showToast('تم فتح الملف', 'success');
                return;
            }
            // web fallback preview
            const bytes = res.bytes || b64ToU8(res.base64);
            const blob = new Blob([bytes], { type: mime });
            useWebViewer(f.name, blob);
        } catch (e) {
            showToast('تعذر فتح الملف', 'error');
        }
    }
    function arrayBufB64(res) {
        if (!res.bytes || !res.bytes.length) return '';
        const bytes = res.bytes;
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        return window.btoa(bin);
    }

    async function downloadFile(i) {
        const f = (STATE.files || [])[i];
        if (!f) return;
        try {
            showToast('جاري تحميل الملف...', 'info');
            const res = await libGet(f.url);
            if (!res || !res.status || res.status !== 200) throw new Error('HTTP ' + (res && res.status));
            const pn = window.PortalNative;
            const mime = mimeOf(f.name, f.mime);
            if (pn && pn.saveLibraryFile && (res.base64 || res.bytes)) {
                const r = await pn.saveLibraryFile(cleanName(f.name), mime, res.base64 || arrayBufB64(res));
                showToast('تم التنزيل: ' + (r && r.path ? r.path : 'Downloads'), 'success');
                return;
            }
            const bytes = res.bytes || b64ToU8(res.base64);
            const objUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
            const a = document.createElement('a');
            a.href = objUrl;
            a.download = cleanName(f.name);
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(function () { try { URL.revokeObjectURL(objUrl); } catch (e) {} }, 30000);
            showToast('تم تحميل الملف', 'success');
        } catch (e) {
            showToast('تعذر تحميل الملف', 'error');
        }
    }

    function useWebViewer(name, blob) {
        const objUrl = URL.createObjectURL(blob);
        const modal = $('pdf-viewer-modal');
        if (!modal) return;
        $('pdf-viewer-title').textContent = name;
        $('pdf-page-info').textContent = '';
        const dl = $('pdf-download-link');
        if (dl) { dl.href = objUrl; dl.download = name; dl.style.display = ''; }
        const body = document.querySelector('.pdf-viewer-body');
        const ifr = document.createElement('iframe');
        ifr.src = objUrl;
        ifr.title = 'library-viewer';
        ifr.style.cssText = 'width:100%;height:100%;border:none;background:#fff;border-radius:10px;';
        body.innerHTML = '';
        body.appendChild(ifr);
        document.querySelectorAll('.pdf-viewer-actions .btn-icon:not(.btn-close-pdf)').forEach(function (b) { b.style.display = 'none'; });
        if (dl) dl.style.display = '';
        modal.classList.remove('hidden');
        document.body.style.overflow = 'hidden';
    }

    // ---- back navigation: one step at a time ----
    function back() {
        // dspace is the library home now (moodle retired): fall through to leave.
        if (STATE.subject && $('lib-step-5') && $('lib-step-5').classList.contains('active')) {
            STATE.subject = null;
            go(4);
            return;
        }
        const active = [1, 2, 3, 4, 5].filter(function (i) { const el = $('lib-step-' + i); return el && el.classList.contains('active'); })[0] || 1;
        if (active > 1) {
            const prev = active - 1;
            go(prev);
            if (prev === 4) { setTitle(4, (STATE.branchKey ? prettyName(STATE.branchKey) : '') + ' — ' + YNAME(STATE.branchYear)); renderSubjectsFromCache(); }
            if (prev === 3) { setTitle(3, STATE.branchKey ? prettyName(STATE.branchKey) : ''); renderStep3(); }
            if (prev === 2) { setTitle(2, 'شعب ' + YNAME(STATE.levelId)); renderStep2(); }
            if (prev === 1) { open(); renderStep1(); }
            return;
        }
        // at the very first library step -> leave the library
        if (typeof switchSection === 'function') switchSection('home');
        else { go(1); }
    }

    function init() {
        window.__portalBackHandlers = window.__portalBackHandlers || [];
        window.__portalBackHandlers.push(function () {
            if (isLibraryActive()) { back(); return true; }
            return false;
        });
        open();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { init(); });
    } else {
        init();
    }

    return {
        init: init,
        open: open,
        back: back,
        selectLevel: selectLevel,
        selectBranch: selectBranch,
        selectBranchYear: selectBranchYear,
        setSem: setSem,
        openSubject: openSubject,
        openSubjectById: openSubjectById,
        enrolCourse: enrolCourse,
        viewFile: viewFile,
        downloadFile: downloadFile,
        setMode: setMode,
        dsChooseRepo: dsChooseRepo,
        dsChip: dsChip,
        dsView: dsView,
        dsDownload: dsDownload,
        scChip: scChip,
        scView: scView,
        scCloseViewer: scCloseViewer,
        scOpenExternal: scOpenExternal,
    };
})();

// ---- boot: single back-button service (Android back gesture) ----
registerPortalBack();

// ---- top bar auto-hide on scroll down, show on scroll up ----
let _hideBarY = 0;
function initHideAppBar() {
    const bar = document.querySelector('.app-bar');
    if (!bar || bar.dataset.hidebound) return;
    bar.dataset.hidebound = '1';
    const nav = document.querySelector('.bottom-nav');
    let tick = false;
    const apply = (y) => {
        if (tick) return;
        tick = true;
        const raf = window.requestAnimationFrame || ((fn) => setTimeout(fn, 16));
        raf(() => {
            tick = false;
            const hide = y > _hideBarY && y > 90;
            bar.classList.toggle('app-hidden', hide);
            if (nav) nav.classList.toggle('nav-hidden', hide);
            bar.classList.toggle('scrolled', y > 10);
            _hideBarY = y;
        });
    };
    const winY = () => window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
    window.addEventListener('scroll', () => apply(winY()), { passive: true });
    // capture-phase: catches any inner scrollable pane too
    document.addEventListener('scroll', (e) => {
        const t = e.target;
        if (t && t !== document && t.scrollTop !== undefined) apply(t.scrollTop);
    }, { capture: true, passive: true });
}
initHideAppBar();

// ---- login screen: keyboard-aware shift (visualViewport, transform-based) ----
function initLoginKeyboard() {
    const page = document.getElementById('landing-page');
    const card = document.getElementById('login-card');
    const btn = document.getElementById('login-submit');
    if (!page || !card || page.dataset.kbinit) return;
    page.dataset.kbinit = '1';
    const vv = window.visualViewport;
    const update = () => {
        if (page.classList.contains('hidden')) return;
        let shift = 0;
        if (vv) {
            const kb = window.innerHeight - vv.height - vv.offsetTop;
            if (kb > 60 && btn) {
                const r = btn.getBoundingClientRect();
                shift = Math.max(0, Math.min(kb, (r.bottom - vv.offsetTop) - vv.height + 20));
            }
        }
        card.style.setProperty('--kb-shift', shift + 'px');
        page.classList.toggle('kb-open', shift > 0);
    };
    if (vv) {
        vv.addEventListener('resize', update);
        vv.addEventListener('scroll', update);
    }
    page.addEventListener('focusin', (e) => {
        if (e.target && e.target.tagName === 'INPUT') requestAnimationFrame(update);
    });
    update();
}
initLoginKeyboard();