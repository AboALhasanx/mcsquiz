/* MCQ Portal — app.js
 * Standalone student quiz app. Static data only (data/index.json + banks).
 * No server calls, no telemetry, no Master-Studio sync. Device-local only.
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const DEBUG = new URLSearchParams(location.search).has('debug');

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[c]);
  }

  // Arabic-aware counts. English-style "1 أسئلة" is the fastest way to look machine-made.
  function arCount(n, forms) {
    if (n === 1) return forms.one;
    if (n === 2) return forms.two;
    if (n >= 3 && n <= 10) return n + ' ' + forms.few;
    return n + ' ' + forms.many;
  }
  const qCount = (n) => arCount(n, { one: 'سؤال واحد', two: 'سؤالان', few: 'أسئلة', many: 'سؤالاً' });
  const chCount = (n) => arCount(n, { one: 'جابتر واحد', two: 'جابترين', few: 'جابترات', many: 'جابتراً' });
  const savedCount = (n) => (n === 1 ? 'سؤال واحد محفوظ'
    : n === 2 ? 'سؤالان محفوظان'
      : n >= 3 && n <= 10 ? n + ' أسئلة محفوظة'
        : n + ' سؤالاً محفوظاً');
  // The league talks in correct answers, not an abstract currency.
  const ansCount = (n) => (n === 1 ? 'إجابة واحدة' : n === 2 ? 'إجابتان'
    : n >= 3 && n <= 10 ? n + ' إجابات' : n + ' إجابة');
  const accuracyOf = (r) => {
    if (!r) return null;
    const meta = r.per_subject && r.per_subject._meta;
    if (meta && Number(meta.answers) > 0) {
      return Math.round((Number(meta.correct) || 0) / Number(meta.answers) * 100);
    }
    return r.answered > 0 ? Math.round((r.xp / r.answered) * 100) : null;
  };

  function dbg(...args) {
    if (!DEBUG) return;
    const el = $('debug-output');
    if (el) el.textContent += args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ') + '\n';
    console.log('[portal-debug]', ...args);
  }

  function toast(msg, kind) {
    const region = $('toast-region');
    if (!region) return;
    region.innerHTML = ''; // single-toast policy: replace, never stack
    const type = kind === 'error' || kind === 'success' ? kind : 'info';
    const t = document.createElement('div');
    t.className = 'portal-toast toast-' + type;
    const icon = type === 'error' ? 'alert-circle' : (type === 'success' ? 'check-circle-2' : 'info');
    t.innerHTML = '<i data-lucide="' + icon + '" class="toast-icon" aria-hidden="true"></i><span></span>';
    t.querySelector('span').textContent = msg;
    t.setAttribute('role', type === 'error' ? 'alert' : 'status');
    region.appendChild(t);
    try { if (window.lucide && window.lucide.createIcons) window.lucide.createIcons(); } catch (e) {}
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => { if (t.parentNode === region) region.innerHTML = ''; }, 260); }, 2800);
    try { if (window.PortalLog) window.PortalLog.info('toast', msg); } catch (e) {}
  }

  function icons() {
    if (window.lucide && window.lucide.createIcons) {
      try { window.lucide.createIcons(); } catch (e) { /* icons optional */ }
    }
  }

  // ---------------- state ----------------
  const S = {
    index: null,
    banks: {},          // quiz_id -> bank json
    subjectFilter: null,   // subject_id — always selected, no "all"
    chapterFilter: null,   // chapter_no — always selected, no "all"
    lang: 'ar',
    explanationLang: 'auto', // 'ar' | 'en' | 'auto' (follow the question language)
    sound: true,
    session: null,      // {sub, ch, title, chapterLabel, questions, picks, dwells, idx, hash, finished, ..., replay}
    saved: {},          // saveKey -> {origin, snapshot, savedAt}
    history: [],        // [{t, subjectId, subjectTitle, chapterNo, chapterLabel, quizId, topic, correct, total, pct, secs, kind}]
    savedChapterOpen: null, // open chapter in saved view
    savedSubject: null, // saved-view filter
    savedChapter: null, // saved-view filter
    savedExpanded: null, // saved-view accordion
    leagueSubject: null, // league filter: null = overall
    leagueWeek: 'current', // league week filter: 'current' | 'prev'
    leagueMode: 'weekly', // league mode: 'weekly' | 'alltime'
    cloudName: null, // linked Telegram account display name
  };

  try { window.__portalState = S; } catch (e) {} // audit-ignore: portal state expose

  const SAVED_KEY = 'portal_saved_v1';
  const HISTORY_KEY = 'portal_history_v1';
  const UI_KEY = 'portal_ui_v1';
  const TOUR_KEY = 'portal_tour_done';
  const QUIZ_HINT_KEY = 'portal_quiz_hint';

  function saveUI() {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify({
        subject: S.subjectFilter, chapter: S.chapterFilter,
        savedSubject: S.savedSubject, savedChapter: S.savedChapter, savedChapterOpen: null, savedExpanded: S.savedExpanded,
        savedHideAnswers: S.savedHideAnswers,
        lang: S.lang,
        explanationLang: S.explanationLang,
        statsRange: S.statsRange,
      }));
    } catch (e) {}
  }
  function loadUI() {
    try {
      const u = JSON.parse(localStorage.getItem(UI_KEY) || 'null');
      if (!u) return;
      if (u.subject) S.subjectFilter = u.subject;
      if (u.chapter) S.chapterFilter = u.chapter;
      if (u.savedSubject) S.savedSubject = u.savedSubject;
      if (u.savedExpanded) S.savedExpanded = u.savedExpanded;
      if (u.savedChapter) S.savedChapter = u.savedChapter;
      if (u.savedHideAnswers !== undefined) S.savedHideAnswers = Boolean(u.savedHideAnswers);
      if (u.statsRange !== undefined && u.statsRange !== null) S.statsRange = Number(u.statsRange);
      if (u.lang === 'en' || u.lang === 'ar') S.lang = u.lang;
      S.explanationLang = ['ar', 'en', 'auto'].includes(u.explanationLang) ? u.explanationLang : 'auto';
    } catch (e) {}
  }

  // the bookmarks and their removal markers are one record (js/saved_store.js)
  function savedStore() { return window.PortalSavedStore || null; }
  function loadSaved() {
    const store = savedStore();
    try {
      const snap = store ? store.snapshot() : JSON.parse(localStorage.getItem(SAVED_KEY) || '{}');
      S.saved = (snap && snap.saved) || {};
    } catch (e) { S.saved = {}; }
    try { S.history = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]') || []; }
    catch (e) { S.history = []; }
    if (!Array.isArray(S.history)) S.history = [];
  }
  // Hydrates the atomic store before the first save can happen. Callers that
  // can wait use savedStoreReady(); the rest read the synchronous snapshot.
  function savedStoreReady() {
    const store = savedStore();
    if (!store) return Promise.resolve({ saved: S.saved, removed: savedRemovedMap() });
    return store.load().then((state) => {
      S.saved = state.saved || {};
      return state;
    });
  }
  let savedStorePending = savedStoreReady().catch(() => null);
  savedStorePending.then(() => { try { loadSaved(); updateSavedBadge(); } catch (e) {} });

  // One atomic step for save + removal marker; the store is the source of truth.
  async function toggleSavedKey(key, item) {
    const store = savedStore();
    if (!store) return false;
    try {
      await savedStorePending;
      const next = await store.toggle(key, item);
      S.saved = JSON.parse(JSON.stringify(next.saved || {}));
      touchData();
      cloudPush();
      return true;
    } catch (e) { return false; }
  }
  async function removeSavedKey(key) {
    const store = savedStore();
    if (!store) return false;
    try {
      await savedStorePending;
      const next = await store.remove(key);
      S.saved = JSON.parse(JSON.stringify(next.saved || {}));
      touchData();
      cloudPush();
      return true;
    } catch (e) { return false; }
  }

  async function persistSaved() {
    const store = savedStore();
    if (!store) return false;
    try {
      await savedStorePending;
      const next = typeof store.merge === 'function'
        ? await store.merge(S.saved, savedRemovedMap())
        : await store.setAll(S.saved, savedRemovedMap());
      S.saved = JSON.parse(JSON.stringify(next.saved || {}));
    } catch (e) {
      return false;
    }
    S.saved = JSON.parse(JSON.stringify(S.saved || {}));
    touchData();
    cloudPush();
    return true;
  }

  // Backup restore is an explicit replacement, unlike routine persistence and
  // cloud reconciliation, which must preserve writes from sibling tabs.
  async function replaceSaved(saved, removed) {
    const store = savedStore();
    if (!store) return false;
    try {
      await savedStorePending;
      const next = await store.setAll(saved || {}, removed || {});
      S.saved = JSON.parse(JSON.stringify(next.saved || {}));
    } catch (e) {
      return false;
    }
    touchData();
    cloudPush();
    return true;
  }

  // the moment the personal data really changed — the sync compares this with
  // the server's write time, so a stale device can never clobber a newer one
  function touchData() {
    try { localStorage.setItem('portal_data_touched_v1', String(Date.now())); } catch (e) {}
  }

  // a removal is a fact too: it travels as a timestamp so the other device
  // cannot bring the bookmark back on the next merge
  function savedRemovedMap() {
    const store = savedStore();
    if (store) { try { return store.snapshot().removed || {}; } catch (e) { return {}; } }
    try { return JSON.parse(localStorage.getItem('portal_saved_removed_v1') || '{}') || {}; } catch (e) { return {}; }
  }
  function writeSavedRemoved(m) {
    const store = savedStore();
    if (store) {
      const write = typeof store.merge === 'function'
        ? store.merge(S.saved, m || {}) : store.setAll(S.saved, m || {});
      write.catch(() => {});
      return;
    }
    try { localStorage.setItem('portal_saved_removed_v1', JSON.stringify(m)); } catch (e) {}
  }
  function markSavedRemoved(key) { const m = savedRemovedMap(); m[key] = Date.now(); writeSavedRemoved(m); }
  function clearSavedRemoved(key) { const m = savedRemovedMap(); if (m[key]) { delete m[key]; writeSavedRemoved(m); } }
  function saveKeyOf(origin, qid) { return origin.subjectId + '|' + origin.quizId + '|' + qid; }

  const VIEWS = ['deck-catalog', 'quiz-loading', 'quiz-error', 'quiz-start-view', 'quiz-view',
    'results-view', 'saved-view', 'review-view', 'search-view', 'stats-view', 'league-view', 'account-view', 'vs-view'];
  function show(viewId) {
    VIEWS.forEach((v) => $(v).classList.toggle('hidden', v !== viewId));
    const inQuiz = viewId === 'quiz-start-view' || viewId === 'quiz-view';
    $('quiz-session-topbar').style.display = inQuiz ? 'block' : 'none';
    // the question grid is meaningless before the quiz starts
    const matrixBtn = $('btn-open-matrix');
    if (matrixBtn) matrixBtn.style.display = (viewId === 'quiz-view') ? '' : 'none';
    // the saved shortcut is part of the top bar: always reachable, one tap
    // (the sound toggle is not — it lives in the burger menu only)
    // the language toggle lives in every app bar and is always visible
    const catalogViews = ['deck-catalog', 'saved-view', 'review-view', 'search-view', 'stats-view', 'league-view', 'account-view', 'vs-view'];
    $('header-catalog-view').style.display = catalogViews.includes(viewId) ? 'flex' : 'none';
    $('header-session-view').style.display = catalogViews.includes(viewId) ? 'none' : 'flex';
    document.body.dataset.quizlive = (inQuiz && S.session && !S.session.finished) ? 'yes' : 'no';
    // the pause overlay belongs to a running question: never let it survive a
    // view change (a paused quiz that is left behind used to block the next one)
    const pauseOv = $('pause-overlay');
    if (pauseOv && viewId !== 'quiz-view') pauseOv.classList.add('hidden');
    // and a session clock never outlives the quiz view (defensive: every exit
    // path — the guard, the browser back button, a route change — lands here)
    if (viewId !== 'quiz-view' && S.session && S.session.timerId) {
      try { clearInterval(S.session.timerId); } catch (e) {}
      S.session.timerId = null;
    }
    closeDrawers();
    icons();
  }

  // ---------------- audio ----------------
  const sounds = {};
  function playSound(name) {
    if (!S.sound) return;
    try {
      if (!sounds[name]) sounds[name] = new Audio('sounds/' + name + '.mp3');
      sounds[name].currentTime = 0;
      sounds[name].play().catch(() => {});
    } catch (e) { /* audio optional */ }
  }

  // ---------------- data ----------------
  // The content is versioned: data/index.json carries a version, every chapter
  // carries its own. The app keeps the banks it already has (localStorage), and
  // only downloads the ones that actually changed — that is what makes
  // "new questions published" appear without a redeploy of the whole app.
  const BANKS_KEY = 'portal_banks_v1';
  const SEEN_KEY = 'portal_seen_v1';
  let bankStore = {};
  let bankStoreSaveTimer = null;
  const bankLoads = new Map();

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function loadBankStore() {
    try {
      const s = JSON.parse(lsGet(BANKS_KEY) || '{}');
      return (s && typeof s === 'object') ? s : {};
    } catch (e) { return {}; }
  }

  function saveBankStore(store) {
    try { lsSet(BANKS_KEY, JSON.stringify(store)); } catch (e) {}
  }

  function scheduleBankStoreSave() {
    if (bankStoreSaveTimer) return;
    bankStoreSaveTimer = setTimeout(() => {
      bankStoreSaveTimer = null;
      saveBankStore(bankStore);
    }, 500);
  }

  function loadSeen() {
    try {
      const s = JSON.parse(lsGet(SEEN_KEY) || '{}');
      return (s && typeof s === 'object') ? s : {};
    } catch (e) { return {}; }
  }

  function saveSeen(seen) {
    try { lsSet(SEEN_KEY, JSON.stringify(seen)); } catch (e) {}
  }

  // v3 is the canonical shape; older banks are read through the same normaliser
  // the publish tool uses (the pairs may be plain strings in a hand-edited file)
  function normalizeBank(raw, fallbackTitle) {
    const b = raw && typeof raw === 'object' ? raw : {};
    const pair = (v, arFallback, enFallback) => {
      if (v && typeof v === 'object') return { ar: v.ar || '', en: v.en || '' };
      return { ar: arFallback || '', en: enFallback || (typeof v === 'string' ? v : '') };
    };
    const out = {
      schema_version: 3,
      quiz_id: b.quiz_id || '',
      subject_id: b.subject_id || b.subject || '',
      subject_title: b.subject_title || '',
      bank_kind: b.bank_kind || 'practice',
      topic: pair(b.topic, b.topic_ar, b.topic),
      instructor: pair(b.instructor, b.instructor_ar, b.instructor),
      updated_at: b.updated_at || '',
      has_math: !!b.has_math,
      questions: [],
    };
    (b.questions || []).forEach((q) => {
      const opts = (q.options || []).map((o) => {
        if (o && typeof o === 'object') return { ar: o.ar || '', en: o.en || '' };
        return { ar: '', en: o || '' };
      });
      const optAr = (q.options_ar && q.options_ar.length ? q.options_ar : null);
      const optEn = (q.options_en && q.options_en.length ? q.options_en : null);
      if (optAr || optEn) {
        const ar = optAr || [];
        const en = optEn || [];
        for (let i = 0; i < 4; i++) {
          opts[i] = { ar: (ar[i] || ''), en: (en[i] || '') };
        }
      }
      const displayAr = Array.isArray(q.display_options_ar) ? q.display_options_ar : [];
      const displayEn = Array.isArray(q.display_options_en) ? q.display_options_en : [];
      for (let i = 0; i < 4; i++) {
        if (typeof displayAr[i] === 'string' && displayAr[i].trim()) opts[i].ar = displayAr[i];
        if (typeof displayEn[i] === 'string' && displayEn[i].trim()) opts[i].en = displayEn[i];
      }
      let answer = q.answer;
      if (typeof answer === 'string' && 'ABCD'.indexOf(answer.toUpperCase()) >= 0) {
        answer = 'ABCD'.indexOf(answer.toUpperCase());
      }
      if (typeof answer !== 'number' && typeof q.correct === 'number') answer = q.correct;
      const ungraded = out.bank_kind === 'source' && q.source && q.source.key_status === 'disputed' &&
        q.answer === null && (q.correct === null || q.correct === undefined);
      const answerIdx = ungraded ? null : (typeof answer === 'number' ? answer : -1);
      out.questions.push({
        id: q.id || '',
        concept_id: q.concept_id || '',
        bloom: q.bloom || q.bloom_level || '',
        stem: pair(q.stem, q.question_ar, q.question_en || q.question),
        options: opts,
        answer: answerIdx,
        correct: answerIdx,
        explanation: pair(q.explanation, q.explanation_ar, q.explanation_en),
        bank_kind: out.bank_kind,
        source: q.source && typeof q.source === 'object' ? JSON.parse(JSON.stringify(q.source)) : null,
      });
    });
    if (!out.topic.ar && !out.topic.en) out.topic = { ar: fallbackTitle || '', en: '' };
    return out;
  }

  async function loadData() {
    const t0 = performance.now();
    const store = loadBankStore();
    bankStore = store;
    const seen = loadSeen();
    let idx = null;
    let source = 'static';
    // 1) the content portal (Supabase): tiny manifest, then only what changed
    try {
      if (window.PortalContent && window.PortalContent.configured()) {
        const m = await window.PortalContent.manifest();
        if (m && Array.isArray(m.subjects)) {
          idx = m; source = 'portal';
          try { lsSet('portal_manifest_v1', JSON.stringify(m)); } catch (e) {}
        }
      }
    } catch (e) { dbg('content portal unreachable'); }
    // 2) offline: the manifest this device saw last time
    if (!idx) {
      try {
        const m = JSON.parse(lsGet('portal_manifest_v1') || 'null');
        if (m && Array.isArray(m.subjects)) { idx = m; source = 'cache'; }
      } catch (e) {}
    }
    // 3) the bundled copy that ships with the shell (first visit, no network)
    if (!idx) {
      try {
        const r = await fetch('data/index.json?v=' + Date.now(), { cache: 'no-store' });
        if (r.ok) idx = await r.json();
      } catch (e) { /* offline */ }
      if (!idx) {
        try { idx = await (await fetch('data/index.json', { cache: 'no-store' })).json(); }
        catch (e) { throw new Error('no content'); }
      }
    }
    S.index = idx;
    // Chapters stay plain numbers (1, 2, 3 …). Every bank within a chapter
    // gets a regular topic number, shown beside its title.
    try {
      idx.subjects.forEach((sub) => {
        const groups = {};
        (sub.chapters || []).forEach((ch) => {
          const k = String(ch.chapter_no);
          (groups[k] = groups[k] || []).push(ch);
        });
        Object.keys(groups).forEach((k) => {
          groups[k].sort((a, b) => String(a.quiz_id).localeCompare(String(b.quiz_id)));
          groups[k].forEach((ch, i) => {
            ch.label = String(ch.chapter_no);
            ch.topicNum = String(i + 1);
            ch.topicLabel = 'موضوع: ' + (i + 1);
          });
        });
      });
    } catch (e) {}
    // a chapter can hold two papers (النموذج أ / النموذج ب): keep a stable
    // order so "أ" is always listed before "ب"
    try {
      idx.subjects.sort((a, b) => String(a.subject_id).localeCompare(String(b.subject_id)));
      idx.subjects.forEach((sub) => {
        (sub.chapters || []).sort((a, b) =>
          ((Number(a.chapter_no) || 0) - (Number(b.chapter_no) || 0)) ||
          String(a.quiz_id).localeCompare(String(b.quiz_id)));
      });
    } catch (e) {}
    S.contentVersion = Number(idx.version || 0);
    S.contentSource = source;

    idx.subjects.forEach((sub) => sub.chapters.forEach((ch) => {
      const want = Number(ch.version || 1);
      const cached = store[ch.quiz_id];
      if (cached && Number(cached.v) === want) {
        S.banks[ch.quiz_id] = cached.b;
      }
    }));

    // the first run sets the baseline: what is there now is not "new"
    const seenExisted = !!lsGet(SEEN_KEY);
    if (!seenExisted) {
      idx.subjects.forEach((sub) => sub.chapters.forEach((ch) => {
        seen[ch.quiz_id] = Number(ch.version || 1);
      }));
      saveSeen(seen);
    }

    // which chapters carry questions the student has not seen yet
    const freshChapters = [];
    idx.subjects.forEach((sub) => sub.chapters.forEach((ch) => {
      const want = Number(ch.version || 1);
      if (Number(seen[ch.quiz_id] || 0) < want) {
        freshChapters.push({
          read: false,
          quiz_id: ch.quiz_id,
          subject_id: sub.subject_id,
          subject: sub.subject_title,
          chapterLabel: ch.topicLabel || ch.label || String(ch.chapter_no || ''),
          chapter: ch.chapter_no,
          topic: (ch.topic && (ch.topic.ar || ch.topic.en)) || (typeof ch.topic === 'string' ? ch.topic : ''),
          count: ch.count || 0,
          updated_at: ch.updated_at || '',
        });
      }
    }));
    S.freshChapters = freshChapters;
    setTimeout(notifyNewContent, 1200);
    dbg('manifest loaded in ms:', Math.round(performance.now() - t0), 'cached banks:', Object.keys(S.banks).length, 'fresh:', freshChapters.length);
  }

  function validateBank(b) {
    const errs = [];
    if (b.bank_kind && !['source', 'practice'].includes(b.bank_kind)) errs.push('unknown bank kind');
    if (!Array.isArray(b.questions) || b.questions.length === 0) errs.push('no questions');
    (b.questions || []).forEach((q) => {
      const opts = q.options || [];
      if (opts.length !== 4) errs.push(q.id + ':optlen');
      opts.forEach((o, i) => {
        const v = (o && typeof o === 'object') ? (o.ar || o.en) : o;
        if (!v) errs.push(q.id + ':opt' + i + 'empty');
      });
      if (window.PortalAnalytics.isScorable(q) && !(Number.isInteger(q.answer) && q.answer >= 0 && q.answer <= 3)) errs.push(q.id + ':keysync');
      const ex = (q.explanation && typeof q.explanation === 'object') ? (q.explanation.ar || q.explanation.en) : q.explanation;
      if (!ex) errs.push(q.id + ':noexpl');
      const stem = (q.stem && typeof q.stem === 'object') ? (q.stem.ar || q.stem.en) : '';
      if (!stem) errs.push(q.id + ':nostem');
      if (b.bank_kind === 'source') {
        const src = q.source || {};
        if (!src.id || !src.reference) errs.push(q.id + ':source missing');
        if (!['confirmed', 'derived', 'disputed'].includes(src.key_status)) errs.push(q.id + ':source key unresolved');
        if (src.key_status === 'disputed' && (window.PortalAnalytics.isScorable(q) || !src.note || !src.note.ar || !src.note.en)) errs.push(q.id + ':source dispute must be ungraded and explained');
      }
    });
    return errs;
  }

  function ensureBank(quizId) {
    if (S.banks[quizId]) return Promise.resolve(S.banks[quizId]);
    if (bankLoads.has(quizId)) return bankLoads.get(quizId);
    const ch = findChapter(quizId);
    if (!ch) return Promise.reject(new Error('unknown quiz'));
    const want = Number(ch.version || 1);
    const cached = bankStore[quizId];
    const load = (S.contentSource === 'portal' && window.PortalContent && window.PortalContent.configured())
      ? window.PortalContent.bank(quizId)
      : fetch('data/' + ch.bank + '?v=' + want, { cache: 'no-store' })
        .then((r) => { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
        .catch(() => fetch('data/' + ch.bank, { cache: 'no-store' })
          .then((r) => { if (!r.ok) throw new Error('http ' + r.status); return r.json(); }));
    const pending = Promise.resolve(load).then((raw) => {
      if (!raw) throw new Error('empty bank ' + quizId);
      const bank = normalizeBank(raw, (ch.topic && ch.topic.ar) || '');
      const errs = validateBank(bank);
      if (errs.length) throw new Error(quizId + ': ' + errs.join('; '));
      S.banks[quizId] = bank;
      bankStore[quizId] = { v: want, b: bank };
      scheduleBankStoreSave();
      const catalog = $('deck-catalog');
      if (catalog && !catalog.classList.contains('hidden')) renderCatalog();
      return bank;
    }).catch((err) => {
      if (cached && cached.b) {
        S.banks[quizId] = cached.b;
        return cached.b;
      }
      dbg('bank load failed:', quizId, (err && err.message) || err);
      throw err;
    }).finally(() => bankLoads.delete(quizId));
    bankLoads.set(quizId, pending);
    return pending;
  }

  async function ensureAllBanks() {
    const chapters = [];
    ((S.index && S.index.subjects) || []).forEach((sub) =>
      (sub.chapters || []).forEach((ch) => chapters.push(ch.quiz_id)));
    let next = 0;
    const worker = async () => {
      while (next < chapters.length) {
        const id = chapters[next++];
        try { await ensureBank(id); }
        catch (e) { dbg('background bank unavailable:', id, (e && e.message) || e); }
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
  }

  // ---------------- catalog ----------------
  function bestKey(quizId) { return 'portal_best_' + quizId; }
  function getBest(quizId) {
    try { return JSON.parse(localStorage.getItem(bestKey(quizId)) || 'null'); } catch (e) { return null; }
  }
  function setBest(quizId, pct, frac) {
    try {
      const prev = getBest(quizId);
      if (!prev || pct > prev.pct) localStorage.setItem(bestKey(quizId), JSON.stringify({ pct: pct, frac: frac }));
    } catch (e) { /* storage optional */ }
    touchData();
    cloudPush();
  }
  function cloudPush() {
    try {
      if (window.PortalCloud && window.PortalCloud.configured() && window.PortalCloud.linked()) {
        window.PortalCloud.pushSoon();
      }
      updateAccountRow();
    } catch (e) {}
  }

  // A sibling tab (including a legacy localStorage-only build) may have
  // committed saved-question changes. Refresh this tab's view and sync marker.
  window.addEventListener('portal-saved-store-change', (event) => {
    const detail = event && event.detail;
    if (!detail || !detail.saved) return;
    S.saved = detail.saved;
    if (detail.source === 'storage') {
      touchData();
      cloudPush();
    }
    updateSavedBadge();
    const ui = getSavedUI();
    if (ui) {
      ui.updateSaveBtn();
      const view = $('saved-view');
      if (view && !view.classList.contains('hidden')) ui.renderSaved();
    }
  });

  // ---- hierarchy: subject -> chapter -> topic (the finest unit) ----
  const DIFF_LABELS = { 1: 'سهل', 2: 'سهل-متوسط', 3: 'متوسط', 4: 'فوق المتوسط', 5: 'صعب' };
  const DIFF_COLORS = { 1: '#34d399', 2: '#a3e635', 3: '#fbbf24', 4: '#f97316', 5: '#ef4444' };

  function isRtlText(t) { return /[\u0600-\u06FF]/.test(String(t || '')); }

  function cleanTopic(t) {
    let s = String(t || '').trim();
    s = s.replace(/^(chapter|week|unit|lecture|lesson|module)\s*\.?\s*\d+\s*[:.\-\u2013\u2014]\s*/i, '');
    s = s.replace(/[,،]\s*\d+\s*MCQ bank requested by the instructor\s*$/i, '');
    return s.trim();
  }

  function topicTitle(bank) {
    if (!bank) return '';
    const t = bank.topic;
    // v3 keeps the topic as an {ar, en} pair; follow the language switch and
    // keep the English side clean (the raw label carries a chapter prefix and
    // an instructor note)
    if (t && typeof t === 'object') {
      const ar = String(t.ar || '').trim();
      const en = cleanTopic(t.en || '');
      if (S.lang === 'en') return en || ar;
      return ar || en;
    }
    if (S.lang === 'en') return cleanTopic(t) || String(bank.topic_ar || '').trim();
    if (bank.topic_ar) return String(bank.topic_ar).trim();
    return cleanTopic(t);
  }

  function crumbHtml(sub, ch) {
    return '<span class="crumb-subject">' + escapeHtml(sub.subject_title) + '</span>' +
      '<span class="crumb-sep" aria-hidden="true">\u2039</span>' +
      '<span class="crumb-chapter">' + escapeHtml(chLabel(ch)) + '</span>';
  }

  function detailGridHtml(rows) {
    return (rows || []).filter(Boolean).map((r) => {
      const label = r[0] ? '<span class="detail-label">' + escapeHtml(r[0]) + '</span>' : '';
      return '<div class="detail-item' + (r[2] === 'span2' ? ' span-2' : '') + (r[0] ? '' : ' no-label') + '">' +
        label + '<span class="detail-value ' + (r[3] || '') + '">' + r[1] + '</span></div>';
    }).join('');
  }

  function attemptsFor(quizId) {
    let count = 0; let last = null;
    try {
      (S.history || []).forEach((h) => {
        if (h && h.quizId === quizId) { count++; if (!last || (h.t || 0) > (last.t || 0)) last = h; }
      });
    } catch (e) {}
    return { count: count, last: last };
  }

  function savedCountFor(quizId) {
    let n = 0;
    try {
      Object.keys(S.saved || {}).forEach((k) => {
        const parts = String(k).split('|');
        if (parts[1] === quizId) n++;
      });
    } catch (e) {}
    return n;
  }

  function bankDetailRows(sub, ch, bank) {
    if (!bank) return [];
    const n = bank.questions.length;
    const best = getBest(ch.quiz_id);
    const att = attemptsFor(ch.quiz_id);
    const rows = [];
    rows.push(['عدد الأسئلة', escapeHtml(qCount(n))]);
    rows.push(['الوقت المقدّر', escapeHtml(Math.max(1, Math.round(n * 1.5)) + ' دقيقة')]);
    if (best) rows.push(['أفضل نتيجة', '<span class="is-good">' + Math.round(best.pct) + '%</span> <span class="muted">(' + escapeHtml(best.frac) + ')</span>']);
    else rows.push(['أفضل نتيجة', '<span class="muted">لم تبدأ بعد</span>']);
    rows.push(['عدد المحاولات', att.count ? escapeHtml(att.count + ' ' + (att.count === 1 ? 'محاولة' : 'محاولات')) : '<span class="muted">لا محاولات سابقة</span>']);
    if (bank.instructor_ar) rows.push(['دكتور المادة', escapeHtml(bank.instructor_ar), 'span2']);
    const material = bank.material_url || '';
    if (material) {
      rows.push([null, '<a class="material-link" href="' + escapeHtml(material) +
        '" target="_blank" rel="noopener">اضغط هنا للانتقال للجابتر</a>', 'span2']);
    }
    return rows;
  }

  function chLabel(ch) { return (ch && ch.label) ? ch.label : String((ch && ch.chapter_no) || ''); }
  function chLabelLong(ch) { return 'جابتر ' + chLabel(ch); }

  function currentSubject() {
    if (S.index && Array.isArray(S.index.subjects) && S.index.subjects.some((s) => s.subject_id === S.subjectFilter)) {
      return S.index.subjects.find((s) => s.subject_id === S.subjectFilter);
    }
    return (S.index && Array.isArray(S.index.subjects) && S.index.subjects.length) ? S.index.subjects[0] : null;
  }

  function currentChapter(sub) {
    sub = sub || currentSubject();
    if (!sub || !Array.isArray(sub.chapters) || !sub.chapters.length) return null;
    const match = sub.chapters.find((c) => c.chapter_no === S.chapterFilter);
    return match || sub.chapters[0];
  }

  function renderSubjectChips() {
    const bar = $('subject-filter-bar');
    bar.innerHTML = '';
    const subjects = (S.index && Array.isArray(S.index.subjects)) ? S.index.subjects : [];
    if (!subjects.length) { bar.style.display = 'none'; return; }
    bar.style.display = '';
    if (!S.subjectFilter || !subjects.some((s) => s.subject_id === S.subjectFilter)) {
      S.subjectFilter = subjects[0].subject_id;
      S.chapterFilter = null;
    }
    const mk = (id, label) => {
      const b = document.createElement('button');
      b.className = 'filter-chip' + (S.subjectFilter === id ? ' active' : '');
      b.dataset.subject = id;
      b.textContent = label;
      b.setAttribute('aria-pressed', S.subjectFilter === id ? 'true' : 'false');
      b.addEventListener('click', () => {
        S.subjectFilter = id;
        S.chapterFilter = null;
        saveUI();
        renderSubjectChips(); renderChapterChips(); renderCatalog();
      });
      return b;
    };
    subjects.forEach((s) => bar.appendChild(mk(s.subject_id, s.subject_title)));
  }
  function visibleChapters() {
    const sub = currentSubject();
    const ch = currentChapter(sub);
    if (!sub || !ch) return [];
    return sub.chapters
      .filter((c) => c.chapter_no === ch.chapter_no)
      .map((c2) => ({ sub: sub, ch: c2 }));
  }

  function filterBarLabel(text) {
    const lab = document.createElement('span');
    lab.className = 'filter-bar-label';
    lab.textContent = text;
    return lab;
  }

  function renderChapterChips() {
    const bar = $('chapter-filter-bar');
    const sub = currentSubject();
    if (!sub || !Array.isArray(sub.chapters) || !sub.chapters.length) {
      if (bar) { bar.innerHTML = ''; bar.style.display = 'none'; }
      return;
    }
    // several banks can share one chapter (النموذج أ / النموذج ب) — the bar
    // lists every chapter number once, and keeps the first bank as its label
    const chapters = [];
    const seenChapters = new Set();
    sub.chapters.forEach((c) => {
      if (seenChapters.has(c.chapter_no)) return;
      seenChapters.add(c.chapter_no);
      chapters.push(c);
    });
    if (!chapters.length) {
      if (bar) { bar.innerHTML = ''; bar.style.display = 'none'; }
      return;
    }
    if (!S.chapterFilter || !chapters.some((c) => c.chapter_no === S.chapterFilter)) {
      S.chapterFilter = chapters[0].chapter_no;
    }
    bar.innerHTML = '';
    if (chapters.length <= 1) { bar.style.display = 'none'; return; }
    bar.style.display = '';
    bar.appendChild(filterBarLabel('جابتر'));
    chapters.forEach((c) => {
      const b = document.createElement('button');
      b.className = 'filter-chip chapter-chip' + (S.chapterFilter === c.chapter_no ? ' active' : '');
      b.textContent = chLabel(c);
      b.setAttribute('aria-label', chLabelLong(c));
      b.title = chLabelLong(c);
      b.setAttribute('aria-pressed', S.chapterFilter === c.chapter_no ? 'true' : 'false');
      b.addEventListener('click', () => { S.chapterFilter = c.chapter_no; saveUI(); renderChapterChips(); renderCatalog(); });
      bar.appendChild(b);
    });
    const active = bar.querySelector('.filter-chip.active');
    if (active) {
      const allChips = Array.from(bar.querySelectorAll('.chapter-chip'));
      const activeIdx = allChips.indexOf(active);
      if (activeIdx <= 1) {
        // Chapters 1 and 2: keep start of rail ('جابتر' + '1') cleanly in view
        bar.scrollTo({ left: 0 });
      } else {
        const barRect = bar.getBoundingClientRect();
        const actRect = active.getBoundingClientRect();
        if (actRect.left < barRect.left || actRect.right > barRect.right) {
          try { active.scrollIntoView({ inline: 'nearest', block: 'nearest' }); } catch (e) {}
        }
      }
    }
  }

  // the bell carries the "new questions" state; the list lives in a sheet.
  // Every item has a read flag: tapping one marks it read, "قراءة الكل" clears
  // the lot, and the badge counts only what is still unread.
  function unreadCount() {
    return (S.freshChapters || []).filter((f) => !f.read).length;
  }

  function renderBell() {
    const fresh = S.freshChapters || [];
    const n = unreadCount();
    ['bell-dot', 'bell-dot-session'].forEach((id) => {
      const dot = $(id);
      if (!dot) return;
      dot.classList.toggle('hidden', n === 0);
      dot.textContent = n > 9 ? '9+' : String(n);
    });
    ['btn-bell', 'btn-bell-session'].forEach((id) => {
      const b = $(id);
      if (!b) return;
      b.classList.toggle('has-new', n > 0);
      b.setAttribute('aria-label', n ? ('التنبيهات — ' + n + ' جديد') : 'التنبيهات');
    });
    renderNotifList();
  }

  function renderNotifList() {
    const list = $('notif-list');
    const empty = $('notif-empty');
    if (!list) return;
    // a notification that has been opened (or cleared) leaves the sheet at once
    const fresh = (S.freshChapters || []).filter((f) => !f.read);
    const readAllBtn = $('notif-read-all');
    if (readAllBtn) readAllBtn.classList.toggle('hidden', fresh.length === 0);
    const countBadge = $('notif-unread-badge');
    if (countBadge) {
      countBadge.textContent = fresh.length ? String(fresh.length) : '';
      countBadge.classList.toggle('hidden', fresh.length === 0);
    }
    if (!fresh.length) {
      list.innerHTML = '';
      if (empty) empty.classList.remove('hidden');
      return;
    }
    if (empty) empty.classList.add('hidden');
    list.innerHTML = fresh.map((f) => {
      const title = f.topic || f.chapterLabel || ('موضوع ' + (f.chapter || 1));
      const subMeta = f.subject ? (escapeHtml(f.subject) + ' · ') : '';
      const chMeta = escapeHtml(chLabelLong({ chapter_no: f.chapter }));
      const countMeta = f.count ? (' · ' + f.count + ' سؤال') : '';
      return '<div class="notif-row" data-quiz="' + escapeHtml(f.quiz_id) + '">' +
        '<a class="notif-link" href="#/quiz/' + encodeURIComponent(f.subject_id || '') + '/' + encodeURIComponent(f.quiz_id) + '"' +
        ' data-quiz="' + escapeHtml(f.quiz_id) + '">' +
        '<span class="notif-icon"><i data-lucide="sparkles"></i></span>' +
        '<span class="notif-text">' +
        '<span class="notif-title">' + escapeHtml(title) + '</span>' +
        '<span class="notif-sub">' + subMeta + chMeta + countMeta + '</span>' +
        '</span>' +
        '</a>' +
        '<button class="notif-check-btn" type="button" aria-label="تحديد كمقروء" title="تحديد كمقروء" data-quiz="' + escapeHtml(f.quiz_id) + '">' +
        '<i data-lucide="check"></i>' +
        '</button>' +
        '</div>';
    }).join('');
    icons();
  }

  // tapping a notification marks it read; the bell count follows
  function markNotifRead(quizId, skipCatalog) {
    const item = (S.freshChapters || []).find((f) => f.quiz_id === quizId);
    if (!item || item.read) return;
    item.read = true;
    const seen = loadSeen();
    const ch = findChapter(quizId);
    if (ch) {
      seen[quizId] = Number(ch.version || 1);
      saveSeen(seen);
    }
    renderBell();
    if (!skipCatalog) renderCatalog();
  }

  function markAllNotifsRead() {
    const unread = (S.freshChapters || []).filter((f) => !f.read);
    if (!unread.length) return;

    // Single-pass batch update for instant, lag-free performance
    const seen = loadSeen();
    const idx = S.index || {};
    const verMap = {};
    (idx.subjects || []).forEach((sub) => (sub.chapters || []).forEach((ch) => {
      verMap[ch.quiz_id] = Number(ch.version || 1);
    }));

    unread.forEach((f) => {
      f.read = true;
      seen[f.quiz_id] = verMap[f.quiz_id] || 1;
    });

    saveSeen(seen);
    renderBell();
    renderCatalog();
    toast('تم تحديد الكل كمقروء', 'success');
  }

  // one toast when new content actually lands on this device
  function notifyNewContent() {
    const fresh = (S.freshChapters || []).filter((f) => !f.read);
    if (!fresh.length) return;
    if (lsGet('portal_notified_v' + (S.contentVersion || 0))) return;
    lsSet('portal_notified_v' + (S.contentVersion || 0), '1');
    if (fresh.length === 1) {
      const f = fresh[0];
      toast('تمت إضافة أسئلة ل' + (f.chapterLabel || '') + ' في ' + chLabelLong({ chapter_no: f.chapter }) +
        ' لمادة ' + (f.subject || '') + ' (' + (f.count || 0) + ' سؤال) — افتح الجرس', 'info');
    } else {
      const total = fresh.reduce((n, f) => n + (f.count || 0), 0);
      toast('تمت إضافة أسئلة لـ' + fresh.length + ' مواضيع جديدة (' + total + ' سؤال) — افتح الجرس', 'info');
    }
  }

  function findChapter(quizId) {
    const idx = S.index || {};
    const subjects = idx.subjects || [];
    for (let i = 0; i < subjects.length; i++) {
      const chapters = subjects[i].chapters || [];
      for (let j = 0; j < chapters.length; j++) {
        if (chapters[j].quiz_id === quizId) return chapters[j];
      }
    }
    return null;
  }

  // a chapter counts as seen once the student opens it
  function markChapterSeen(quizId) {
    const seen = loadSeen();
    const ch = findChapter(quizId);
    if (!ch) return;
    if (Number(seen[quizId] || 0) >= Number(ch.version || 1)) return;
    seen[quizId] = Number(ch.version || 1);
    saveSeen(seen);
    // the item stays in the sheet, flagged read (the badge follows the unread
    // count); it disappears on the next load
    const item = (S.freshChapters || []).find((f) => f.quiz_id === quizId);
    if (item) item.read = true;
    renderCatalog();
  }

  function renderCatalog() {
    renderBell();
    const box = $('catalog-cards-container');
    box.innerHTML = '';
    let count = 0;
    visibleChapters().forEach(({ sub, ch }) => {
      count++;
      const bank = S.banks[ch.quiz_id] || null;
      const best = getBest(ch.quiz_id);
      const row = document.createElement('div');
      row.className = 'sketch-row';
      const title = bank ? topicTitle(bank) :
        (typeof ch.topic === 'object' ? ((S.lang === 'en' && ch.topic.en) || ch.topic.ar || ch.topic.en || '') : String(ch.topic || ''));
      const topicLabel = ch.topicLabel || 'موضوع: 1';
      const isFresh = !!(S.freshChapters || []).some((f) => f.quiz_id === ch.quiz_id && !f.read);
      row.innerHTML =
        '<button type="button" class="sketch-cell sketch-info-cell row-info-cell" aria-label="تفاصيل الكوز">' +
          '<i data-lucide="info"></i></button>' +
        '<a href="#/quiz/' + encodeURIComponent(sub.subject_id) + '/' + encodeURIComponent(ch.quiz_id) + '" class="sketch-cell sketch-content-cell">' +
          '<div class="sketch-eyebrow">' +
            '<span class="sketch-subject-tag">' + escapeHtml(sub.subject_title) + '</span>' +
            '<span class="sketch-chip">' + escapeHtml(chLabelLong(ch)) + '</span>' +
            (topicLabel ? '<span class="sketch-topic-num" dir="auto">' + escapeHtml(topicLabel) + '</span>' : '') +
            (isFresh ? '<span class="sketch-chip sketch-chip-new">جديد</span>' : '') +
          '</div>' +
          '<div class="sketch-title" dir="' + (isRtlText(title) ? 'rtl' : 'ltr') + '">' + escapeHtml(title) + '</div>' +
          '<div class="sketch-meta-line">' +
            '<span class="sketch-count-tag">' + qCount(bank ? bank.questions.length : Number(ch.count || 0)) + '</span>' +
            (best ? '<span class="sketch-meta-dot">·</span><span class="sketch-score-label ' + pctClass(best.pct) + '">' + Math.round(best.pct) + '%</span>' : '') +
          '</div></a>' +
        '<a href="#/quiz/' + encodeURIComponent(sub.subject_id) + '/' + encodeURIComponent(ch.quiz_id) + '" class="sketch-cell sketch-play-cell" aria-label="بدء الكوز مباشرة"><i data-lucide="play"></i></a>';
      row.querySelector('.row-info-cell').addEventListener('click', async () => {
        try { openInfo(sub, ch, await ensureBank(ch.quiz_id)); }
        catch (e) { toast('تعذر تحميل تفاصيل الكوز. تحقق من الاتصال ثم أعد المحاولة.', 'error'); }
      });
      box.appendChild(row);
    });
    $('catalog-empty-state').classList.toggle('hidden', count !== 0);
    icons();
  }

  // ---------------- drawers ----------------
  function openDrawer(id) { $(id).classList.add('open'); $(id).setAttribute('aria-hidden', 'false'); $('drawer-overlay').classList.add('active'); $('drawer-overlay').setAttribute('aria-hidden', 'false'); }
  function closeDrawers() {
    document.querySelectorAll('.drawer.open').forEach((d) => { d.classList.remove('open'); d.setAttribute('aria-hidden', 'true'); });
    $('drawer-overlay').classList.remove('active'); $('drawer-overlay').setAttribute('aria-hidden', 'true');
  }

  function openInfo(sub, ch, bank) {
    const title = topicTitle(bank);
    const crumb = $('info-sheet-crumb');
    if (crumb) crumb.innerHTML = crumbHtml(sub, ch);
    const topicEl = $('info-sheet-topic');
    const tNum = ch.topicLabel || 'موضوع: 1';
    topicEl.innerHTML = (tNum ? '<span class="sketch-topic-num">' + escapeHtml(tNum) + '</span> ' : '') + escapeHtml(title);
    topicEl.setAttribute('dir', isRtlText(title) ? 'rtl' : 'ltr');
    $('info-sheet-list').innerHTML = detailGridHtml(bankDetailRows(sub, ch, bank));
    const startBtn = $('info-sheet-start');
    if (startBtn) startBtn.setAttribute('href', '#/quiz/' + encodeURIComponent(sub.subject_id) + '/' + encodeURIComponent(ch.quiz_id));
    openDrawer('quiz-info-drawer');
    icons();
  }
  // ---------------- quiz session ----------------
  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function originOf(sub, ch, bank) {
    return {
      subjectId: sub.subject_id, subjectTitle: sub.subject_title,
      chapterNo: ch.chapter_no, quizId: ch.quiz_id, topic: bank ? bank.topic : '',
    };
  }

  function preparePool(pool) {
    if (!pool.some((q) => q.bank_kind === 'source')) shuffle(pool);
    pool.forEach((q) => {
      const order = shuffle([0, 1, 2, 3]);
      if (Array.isArray(q.options) && q.options.length && q.options[0] && typeof q.options[0] === 'object') {
        // v3: keep each bilingual choice together while shuffling.
        q.options = order.map((i) => q.options[i]);
      } else {
        q.options = order.map((i) => q.options[i]);
        if (Array.isArray(q.options_ar)) q.options_ar = order.map((i) => q.options_ar[i]);
        if (Array.isArray(q.options_en)) q.options_en = order.map((i) => q.options_en[i]);
      }
      // Source display alternatives remove positional wording before reaching
      // this point. Keep an ungraded source item ungraded while moving choices.
      const ungradedSource = q.bank_kind === 'source' && q.correct == null && q.answer == null;
      if (ungradedSource) return;
      // v3 calls it "answer", the session has always used "correct".
      const key = (typeof q.correct === 'number' && q.correct >= 0) ? q.correct
        : (typeof q.answer === 'number' ? q.answer : -1);
      q.correct = order.indexOf(key);
      q.answer = q.correct;
    });
    return pool;
  }

  const SNAP_KEY = 'portal_session_v1';
  function clearSessionSnapshot() {
    try { sessionStorage.removeItem(SNAP_KEY); } catch (e) {}
  }

  // a refresh (or a swipe down on the page) must not throw a half-finished quiz
  // away: every answer/navigation writes a snapshot, and boot can rebuild it
  function saveSessionSnapshot() {
    const ses = S.session;
    if (!ses || !ses.started || ses.finished) { clearSessionSnapshot(); return; }
    try {
      const elapsed = Math.max(0, Date.now() - ses.startEpoch - ses.pauseAccum -
        (ses.pauseStart ? Date.now() - ses.pauseStart : 0));
      sessionStorage.setItem(SNAP_KEY, JSON.stringify({
        at: Date.now(), hash: ses.hash, sub: ses.sub, ch: ses.ch, title: ses.title,
        chapterLabel: ses.chapterLabel, questions: ses.questions, picks: ses.picks,
        dwells: ses.dwells, idx: ses.idx, maxIdx: ses.maxIdx, lang: S.lang,
        kind: ses.kind || (ses.ch && ses.ch.quiz_id ? 'bank' : 'saved'),
        retryWrong: !!ses.retryWrong, replay: ses.replay || null, elapsed,
      }));
    } catch (e) { /* audit-ignore: a full sessionStorage only costs the resume */ }
  }

  function restoreSessionSnapshot(hash, quizId) {
    let snap = null;
    try { snap = JSON.parse(sessionStorage.getItem(SNAP_KEY) || 'null'); } catch (e) {}
    if (!snap || !Array.isArray(snap.questions) || !snap.questions.length) return false;
    if (String(hash || '').replace(/\/$/, '') !== String(snap.hash || '').replace(/\/$/, '')) return false;
    if (quizId && snap.ch && snap.ch.quiz_id !== quizId) return false;
    if (Date.now() - Number(snap.at || 0) > 6 * 60 * 60 * 1000) { clearSessionSnapshot(); return false; }
    S.session = {
      sub: snap.sub, ch: snap.ch, title: snap.title, chapterLabel: snap.chapterLabel,
      questions: snap.questions, picks: snap.picks, dwells: snap.dwells,
      idx: Math.min(Number(snap.idx) || 0, snap.questions.length - 1),
      maxIdx: Number(snap.maxIdx) || 0,
      kind: snap.kind || (snap.ch && snap.ch.quiz_id ? 'bank' : 'saved'),
      retryWrong: !!snap.retryWrong, replay: snap.replay || null,
      hash: snap.hash, finished: false, started: true,
      startEpoch: Date.now() - Number(snap.elapsed || 0), pauseAccum: 0, pauseStart: null,
      qStart: Date.now(), timerId: null,
    };
    S.subjectFilter = snap.sub && snap.sub.subject_id || S.subjectFilter;
    S.chapterFilter = snap.ch && snap.ch.chapter_no || S.chapterFilter;
    if (snap.lang === 'en' || snap.lang === 'ar') {
      S.lang = snap.lang;
    }
    try { document.documentElement.setAttribute('lang', S.lang); } catch (e) {}
    syncLangButtons();
    const chapterNo = (snap.ch && snap.ch.chapter_no !== undefined) ? snap.ch.chapter_no : 1;
    const chapterLabel = snap.chapterLabel || chLabel({ chapter_no: chapterNo });
    const chapterNum = 'جابتر ' + chapterNo;
    const subjectTitle = (snap.sub && snap.sub.subject_title) || 'المادة الدراسية';
    if ($('quiz-subtitle')) $('quiz-subtitle').textContent = subjectTitle + ' · ' + chapterNum + ' · ' + chapterLabel;
    if ($('quiz-title')) $('quiz-title').textContent = snap.title || 'كوز تفاعلي';
    try { $('pause-overlay').classList.add('hidden'); } catch (e) {}
    try { if ($('timer-icon')) $('timer-icon').setAttribute('data-lucide', 'pause'); } catch (e) {}
    $('question-total-label').textContent = snap.questions.length;
    show('quiz-view');
    clearInterval(S.session.timerId);
    S.session.timerId = setInterval(tickTimer, 500);
    renderQuestion();
    renderMatrix();
    icons();
    tickTimer();
    toast('رجعت للكوز من حيث وقفت', 'success');
    dbg('session restored at', S.session.idx + 1, 'of', snap.questions.length);
    return true;
  }

  function launchSession(pool, meta) {
    // meta: {subjectId, subjectTitle, chapterNo, chapterLabel?, topic, quizId|null, retryWrong, replay, kind?}
    preparePool(pool);
    const kind = meta.kind || (meta.quizId ? 'bank' : ((meta.replay && meta.replay.type === 'saved') ? 'saved' : 'bank'));
    S.session = {
      sub: { subject_id: meta.subjectId, subject_title: meta.subjectTitle },
      ch: { chapter_no: meta.chapterNo, quiz_id: meta.quizId },
      kind: kind,
      title: meta.topic,
      chapterLabel: meta.chapterLabel || chLabel({ chapter_no: meta.chapterNo }),
      questions: pool,
      picks: new Array(pool.length).fill(null),
      dwells: new Array(pool.length).fill(0),
      idx: 0, maxIdx: 0, retryWrong: !!meta.retryWrong,
      replay: meta.replay || null,
      hash: location.hash, finished: false, started: false,
      startEpoch: Date.now(), pauseAccum: 0, pauseStart: null,
      qStart: Date.now(), timerId: null,
    };

    const chapterLabel = meta.chapterLabel || chLabel({ chapter_no: meta.chapterNo });
    const chapterNum = 'جابتر ' + meta.chapterNo;
    $('quiz-subtitle').textContent = meta.subjectTitle + ' · ' + chapterNum + ' · ' + chapterLabel;
    $('quiz-title').textContent = meta.topic;
    $('start-subject-badge').textContent = meta.subjectTitle;
    $('start-chapter-badge').textContent = chapterNum + ' · ' + chapterLabel;
    const startTitle = $('start-quiz-title');
    startTitle.textContent = meta.topic;
    startTitle.setAttribute('dir', isRtlText(meta.topic) ? 'rtl' : 'ltr');
    const startCount = $('start-questions-count');
    if (startCount) startCount.textContent = qCount(pool.length);
    const startTime = $('start-estimated-time');
    if (startTime) startTime.textContent = Math.max(1, Math.round(pool.length * 1.5)) + ' دقيقة';
    // the pre-exam card carries every detail a student needs before committing
    const bank = meta.bank || null;
    const details = $('start-details');
    if (details) {
      details.innerHTML = bank
        ? detailGridHtml(bankDetailRows({ subject_title: meta.subjectTitle }, { chapter_no: meta.chapterNo, quiz_id: meta.quizId }, bank))
        : '';
    }
    const note = $('start-note');
    if (note) {
      const att = attemptsFor(meta.quizId);
      const saved = savedCountFor(meta.quizId);
      if (att.count) {
        note.textContent = 'لديك ' + att.count + ' محاولة سابقة على هذا الكوز — آخر نتيجة ' +
          Math.round((att.last && att.last.pct) || 0) + '%. البدء من جديد يعيد ضبط المحاولة.';
      } else if (saved) {
        note.textContent = 'لديك ' + saved + ' سؤال محفوظ من هذا الكوز في «الأسئلة المحفوظة».';
      } else {
        note.textContent = '';
      }
    }
    $('question-total-label').textContent = pool.length;
    $('live-feedback-box').classList.add('hidden');
    updateSaveBtn();
    show('quiz-start-view');
    dbg('session start:', meta.quizId, 'n=', pool.length, 'retryWrong=', !!meta.retryWrong);
  }

  function startSession(subjectId, quizId, wrongOnlyFrom) {
    const sub = (S.index && S.index.subjects || []).find((s) => s.subject_id === subjectId);
    const ch = sub && (sub.chapters || []).find((c) => c.quiz_id === quizId);
    const bank = S.banks[quizId];
    if (!sub || !ch || !bank) { showError('لم يتم العثور على الكوز المطلوب.'); return; }
    S.subjectFilter = sub.subject_id;
    S.chapterFilter = ch.chapter_no;
    saveUI();

    let pool = bank.questions.map((q) => {
      const c = JSON.parse(JSON.stringify(q));
      c.origin = originOf(sub, ch, bank);
      return c;
    });
    let retryWrong = false;
    if (wrongOnlyFrom) {
      const sub2 = window.PortalAnalytics.buildWrongOnly(wrongOnlyFrom.questions, wrongOnlyFrom.picks);
      if (!sub2) { toast('لا توجد أخطاء لإعادتها — أحسنت!'); return; }
      pool = sub2; retryWrong = true;
    }
    const origin = originOf(sub, ch, bank);
    markChapterSeen(ch.quiz_id);
    launchSession(pool, {
      subjectId: sub.subject_id, subjectTitle: sub.subject_title,
      chapterNo: ch.chapter_no, chapterLabel: ch.topicLabel || ch.label || chLabel(ch), topic: topicTitle(bank), quizId: ch.quiz_id, bank: bank,
      kind: 'bank',
      retryWrong: retryWrong, replay: { type: 'bank', subjectId: sub.subject_id, quizId: ch.quiz_id },
    });
  }

  // Practice session built from saved-question snapshots (device-local).
  function startSavedPractice(items, title, chapterLabel) {
    if (!items.length) return;
    const pool = items.map((it) => JSON.parse(JSON.stringify(it.snapshot || it)));
    const first = (items[0] && items[0].origin) || {};
    const safeTitle = title || ('اختبار محفوظ ' + (first.subjectTitle || 'الأسئلة المحفوظة'));
    launchSession(pool, {
      subjectId: first.subjectId || 'saved', subjectTitle: first.subjectTitle || 'الأسئلة المحفوظة',
      chapterNo: first.chapterNo !== undefined ? first.chapterNo : 1, chapterLabel: chapterLabel,
      topic: safeTitle,
      quizId: null, retryWrong: false,
      kind: 'saved',
      replay: { type: 'saved', keys: items.map((it) => it.key) },
    });
    S.session.hash = '#/practice';
    if (location.hash !== '#/practice') location.hash = '#/practice';
    saveSessionSnapshot();
  }

  // Spaced repetition & Custom review session (device-local, does not pollute history/XP).
  function startReviewPractice(questions, title, kind) {
    if (!questions || !questions.length) return;
    const pool = questions.map((q) => JSON.parse(JSON.stringify(q)));
    const first = (pool[0] && pool[0].origin) || {};
    const safeKind = kind || 'review';
    const safeTitle = title || (safeKind === 'review' ? 'مراجعة الأسئلة المستحقة' : 'كوز مخصص');
    launchSession(pool, {
      subjectId: first.subjectId || 'review',
      subjectTitle: first.subjectTitle || (safeKind === 'review' ? 'المراجعة المتباعدة' : 'كوز مخصص'),
      chapterNo: first.chapterNo !== undefined ? first.chapterNo : 1,
      chapterLabel: first.chapterLabel || 'مراجعة',
      topic: safeTitle,
      quizId: null,
      retryWrong: false,
      kind: safeKind,
      replay: { type: safeKind, keys: pool.map((q) => (q.origin ? saveKeyOf(q.origin, q.id) : q.id)) },
    });
    S.session.hash = '#/practice';
    if (location.hash !== '#/practice') location.hash = '#/practice';
    saveSessionSnapshot();
  }

  function renderReview() {
    if (window.PortalReviewUI && window.PortalReviewUI.render) {
      window.PortalReviewUI.render(S.index, S.banks, S.saved, startReviewPractice);
    }
  }

  function renderSearch() {
    if (window.PortalSearchUI && window.PortalSearchUI.render) {
      window.PortalSearchUI.render(S.index, S.banks, startReviewPractice, renderExplanation);
    }
  }

  // ---------------- saved questions (delegated to js/saved_ui.js) ----------------
  let _savedUI = null;
  function getSavedUI() {
    if (!_savedUI && window.PortalSavedUI && window.PortalSavedUI.create) {
      _savedUI = window.PortalSavedUI.create({
        $: $,
        S: S,
        SAVED_KEY: SAVED_KEY,
        escapeHtml: escapeHtml,
        arCount: arCount,
        qCount: qCount,
        savedCount: savedCount,
        icons: icons,
        toast: toast,
        saveUI: saveUI,
        persistSaved: persistSaved,
        toggleSavedKey: toggleSavedKey,
        removeSavedKey: removeSavedKey,
        markSavedRemoved: markSavedRemoved,
        clearSavedRemoved: clearSavedRemoved,
        saveKeyOf: saveKeyOf,
        updateMenuCounts: updateMenuCounts,
        startSavedPractice: startSavedPractice,
        stemPair: stemPair,
        optsPair: optsPair,
        explText: explText,
        renderExplanation: renderExplanation,
        lettersFor: lettersFor,
        richHtml: richHtml
      });
    }
    return _savedUI;
  }

  function updateSaveBtn() { const ui = getSavedUI(); if (ui) ui.updateSaveBtn(); }
  function toggleSaveCurrent() { const ui = getSavedUI(); if (ui) ui.toggleSaveCurrent(); }
  function updateSavedBadge() { const ui = getSavedUI(); if (ui) ui.updateSavedBadge(); }
  function renderSaved() { const ui = getSavedUI(); if (ui) ui.renderSaved(); }

  // Admin Flag / QA Management (@aboalhasan)
  let activeFlagKey = null;
  let activeFlagOrigin = null;
  let activeFlagQ = null;

  function pauseSessionTimer() {
    const ses = S.session;
    if (!ses || ses.pauseStart) return;
    ses.pauseStart = Date.now();
    try { if ($('timer-icon')) $('timer-icon').setAttribute('data-lucide', 'play'); } catch (e) {}
    icons();
  }

  function resumeSessionTimer() {
    const ses = S.session;
    if (!ses || !ses.pauseStart) return;
    ses.pauseAccum += Date.now() - ses.pauseStart;
    ses.pauseStart = null;
    ses.qStart = Date.now();
    try { if ($('timer-icon')) $('timer-icon').setAttribute('data-lucide', 'pause'); } catch (e) {}
    icons();
  }

  function updateFlagBtn() {
    const btn = $('btn-flag-question');
    if (!btn) return;
    const isAdm = window.PortalAdminFlags && window.PortalAdminFlags.isAdmin();
    btn.classList.toggle('hidden', !isAdm);
    if (!isAdm) return;

    const ses = S.session;
    const q = ses && ses.questions ? ses.questions[ses.idx] : null;
    const key = q && q.origin ? saveKeyOf(q.origin, q.id) : (q ? q.id : null);
    const existing = key && window.PortalAdminFlags ? window.PortalAdminFlags.getFlag(key) : null;
    btn.classList.toggle('is-flagged', !!existing);
    btn.setAttribute('aria-pressed', existing ? 'true' : 'false');
    btn.setAttribute('title', existing ? 'تم تسجيل ملاحظة لهذا السؤال (اضغط للتعديل)' : 'تسجيل ملاحظة تدقيق (Admin)');
  }

  function openFlagModal() {
    const ses = S.session;
    if (!ses || !ses.questions) return;
    const q = ses.questions[ses.idx];
    if (!q) return;

    activeFlagQ = q;
    activeFlagOrigin = q.origin || {
      subjectId: ses.sub ? ses.sub.subject_id : 'unknown',
      subjectTitle: ses.sub ? ses.sub.subject_title : 'مادة',
      chapterNo: ses.ch ? ses.ch.chapter_no : 1,
      quizId: ses.ch ? ses.ch.quiz_id : (ses.topic || 'custom')
    };
    activeFlagKey = saveKeyOf(activeFlagOrigin, q.id);

    pauseSessionTimer();

    const metaEl = $('flag-modal-meta');
    if (metaEl) {
      metaEl.textContent = (activeFlagOrigin.subjectTitle || activeFlagOrigin.subjectId) +
        ' · ' + (activeFlagOrigin.quizId || 'quiz') + ' · [' + q.id + ']';
    }

    const existing = window.PortalAdminFlags ? window.PortalAdminFlags.getFlag(activeFlagKey) : null;
    const tagChips = document.querySelectorAll('#flag-tags-grid .flag-tag-chip');
    let curTag = existing ? existing.tag : 'wrong_answer';

    tagChips.forEach(chip => {
      chip.classList.toggle('active', chip.dataset.tag === curTag);
    });

    const noteInput = $('flag-note-input');
    if (noteInput) {
      noteInput.value = existing ? (existing.note || '') : '';
    }

    const delBtn = $('btn-delete-flag');
    if (delBtn) {
      delBtn.classList.toggle('hidden', !existing);
    }

    const modal = $('flag-modal');
    if (modal) {
      modal.classList.remove('hidden');
      modal.setAttribute('aria-hidden', 'false');
    }
    icons();
  }

  function closeFlagModal() {
    const modal = $('flag-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.setAttribute('aria-hidden', 'true');
    }
    resumeSessionTimer();
    updateFlagBtn();
  }

  async function saveCurrentFlag() {
    if (!activeFlagKey || !activeFlagQ) {
      closeFlagModal();
      return;
    }
    const activeChip = document.querySelector('#flag-tags-grid .flag-tag-chip.active');
    const tag = activeChip ? activeChip.dataset.tag : 'wrong_answer';
    const tagLabel = activeChip ? activeChip.textContent.trim() : 'إجابة غير صحيحة';
    const note = ($('flag-note-input') ? $('flag-note-input').value : '').trim();

    const stemPairObj = stemPair(activeFlagQ);
    const stemText = stemPairObj && stemPairObj[0] ? stemPairObj[0].t : '';

    let savedFlag = null;
    if (window.PortalAdminFlags) {
      savedFlag = window.PortalAdminFlags.setFlag(activeFlagKey, {
        subjectId: activeFlagOrigin.subjectId,
        subjectTitle: activeFlagOrigin.subjectTitle,
        chapterNo: activeFlagOrigin.chapterNo,
        quizId: activeFlagOrigin.quizId,
        qid: activeFlagQ.id,
        stem: stemText,
        tag: tag,
        tagLabel: tagLabel,
        note: note
      });
    }

    closeFlagModal();
    updateFlagBtn();
    updateAdminFlagsUI();
    if (savedFlag && window.PortalAdminFlags.syncPending) {
      try {
        await window.PortalAdminFlags.syncPending();
        toast('تم حفظ ملاحظة التدقيق ومزامنتها', 'success');
      } catch (e) {
        toast('حُفظت الملاحظة محليًا؛ ستُزامن عند الاتصال وإدخال رمز حساب المالك.', 'info');
      }
    }
  }

  async function deleteCurrentFlag() {
    let removed = false;
    if (activeFlagKey && window.PortalAdminFlags) {
      removed = window.PortalAdminFlags.removeFlag(activeFlagKey);
    }
    closeFlagModal();
    updateFlagBtn();
    updateAdminFlagsUI();
    if (removed && window.PortalAdminFlags.syncPending) {
      try {
        await window.PortalAdminFlags.syncPending();
        toast('تم حذف ملاحظة التدقيق من المركز', 'info');
      } catch (e) {
        toast('حُذفت الملاحظة محليًا؛ ستُزامن عند الاتصال وإدخال رمز حساب المالك.', 'info');
      }
    }
  }

  function updateAdminFlagsUI() {
    const isAdm = window.PortalAdminFlags && window.PortalAdminFlags.isAdmin();
    const exportBtn = $('account-export-flags');
    const clearBtn = $('account-clear-flags');
    const badge = $('admin-flags-count');
    if (!exportBtn) return;

    if (!isAdm) {
      exportBtn.classList.add('hidden');
      if (clearBtn) clearBtn.classList.add('hidden');
      return;
    }

    const n = window.PortalAdminFlags.count();
    exportBtn.classList.remove('hidden');
    if (badge) {
      badge.textContent = n;
      badge.classList.toggle('hidden', n === 0);
    }
    if (clearBtn) {
      clearBtn.classList.toggle('hidden', n === 0);
    }
  }

  function beginAnswering() {
    const ses = S.session;
    if (!ses) return;
    ses.started = true;
    show('quiz-view');
    updateSaveBtn();
    maybeQuizHint();
    tourNotify('start');
    ses.startEpoch = Date.now(); ses.pauseAccum = 0; ses.pauseStart = null;
    // a pause from an earlier attempt must never cover the new question
    try { $('pause-overlay').classList.add('hidden'); } catch (e) {}
    ses.qStart = Date.now();
    clearInterval(ses.timerId);
    ses.timerId = setInterval(tickTimer, 500);
    renderQuestion();
    renderMatrix();
    icons();
    saveSessionSnapshot();
  }

  function elapsedSec() {
    const ses = S.session;
    let extra = ses.pauseAccum;
    if (ses.pauseStart) extra += Date.now() - ses.pauseStart;
    return Math.max(0, (Date.now() - ses.startEpoch - extra) / 1000);
  }

  function tickTimer() {
    const ses = S.session;
    if (!ses || ses.pauseStart) return;
    const s = Math.floor(elapsedSec());
    $('session-timer').textContent = window.PortalAnalytics.fmtClock(s);
  }

  function qLetters() { return S.lang === 'en' ? ['A', 'B', 'C', 'D'] : ['أ', 'ب', 'ج', 'د']; }

  // Bilingual pairs for 'both' mode: [{t, lang}] — primary first.
  // Bidi-safe text: inside Arabic text, Latin/numeric runs (numbers, formulas,
  // English terms) are isolated so they never reverse or tear the sentence.
  const AR_RE = /[\u0600-\u06FF]/;
  function setExplOpen(box, toggle, body, open) {
    if (!box) return;
    box.classList.toggle('collapsed', !open);
    if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (body) body.hidden = !open;
  }

  function bidiHtml(text) {
    let s = String(text == null ? '' : text);
    if (!AR_RE.test(s)) return escapeHtml(s);
    s = s.replace(/\s*->\s*/g, ' \u2190 ');
    return s.split(/([\x20-\x7E\u00C0-\u024F]+)/g).map(function (part) {
      // isolate a Latin/number run, but keep outer spaces and sentence-final
      // punctuation (. : ; ! ?) in the surrounding Arabic RTL flow
      if (/^[\x20-\x7E\u00C0-\u024F]+$/.test(part) && /[A-Za-z0-9\u00C0-\u024F]/.test(part)) {
        const m = part.match(/^(\s*)([\s\S]*?)([.:;!?]*\s*)$/);
        if (m && m[2]) {
          return escapeHtml(m[1]) + '<bdi dir="ltr">' + escapeHtml(m[2]) + '</bdi>' + escapeHtml(m[3]);
        }
        return '<bdi dir="ltr">' + escapeHtml(part) + '</bdi>';
      }
      return escapeHtml(part);
    }).join('');
  }

  // ---------------- math + mixed text ----------------
  // A question may mix Arabic prose, English technical terms and LaTeX:
  //   $x^2 + 1$        inline math
  //   $$\sum_{i=1}^n$$  display math
  // The math is pulled out first (so the bidi pass never touches it), then
  // rendered with KaTeX and wrapped in <bdi dir="ltr"> so it keeps its own
  // direction inside the Arabic line.
  const MATH_RE = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;

  function hasMath(text) {
    MATH_RE.lastIndex = 0;
    return MATH_RE.test(String(text == null ? '' : text));
  }

  function katexReady() {
    return !!(window.katex && typeof window.katex.renderToString === 'function');
  }

  function renderMath(src, display) {
    if (!katexReady()) {
      // no math engine (or it failed): show the source, still readable
      return '<bdi dir="ltr">' + escapeHtml(src) + '</bdi>';
    }
    try {
      const html = window.katex.renderToString(src, {
        displayMode: !!display,
        throwOnError: false,
        strict: false,
        trust: false,
        output: 'html'
      });
      return '<bdi dir="ltr" class="math-inline">' + html + '</bdi>';
    } catch (e) {
      return '<bdi dir="ltr">' + escapeHtml(src) + '</bdi>';
    }
  }

  // a small read-only status for the console, the tests and the diagnostics
  window.PortalApp = {
    contentSource: function () { return S.contentSource || 'unknown'; },
    contentVersion: function () { return S.contentVersion || 0; },
    bankCount: function () { return Object.keys(S.banks || {}).length; },
    freshCount: function () { return (S.freshChapters || []).length; },
  };

  // exposed so the math renderer can be checked from the console and by tests
  window.PortalRich = {
    html: function (t) { return richHtml(t); },
    hasMath: function (t) { return hasMath(t); },
  };

  // the renderer every question, option and explanation goes through
  function richHtml(text) {
    const raw = String(text == null ? '' : text);
    if (raw.indexOf('$') < 0) return bidiHtml(raw);
    MATH_RE.lastIndex = 0;
    let out = '';
    let last = 0;
    let m;
    while ((m = MATH_RE.exec(raw)) !== null) {
      out += bidiHtml(raw.slice(last, m.index));
      if (m[1] !== undefined) out += renderMath(m[1], true);
      else out += renderMath(m[2], false);
      last = m.index + m[0].length;
    }
    out += bidiHtml(raw.slice(last));
    return out;
  }

  // pick the candidate that really is in the wanted language (the banks carry
  // both a canonical pair and app-facing aliases, and some are untranslated)
  function pickAr() {
    for (let i = 0; i < arguments.length; i++) {
      const c = arguments[i];
      if (typeof c === 'string' && c.trim() && AR_RE.test(c)) return c;
    }
    return '';
  }
  function pickEn() {
    for (let i = 0; i < arguments.length; i++) {
      const c = arguments[i];
      if (typeof c === 'string' && c.trim() && !AR_RE.test(c)) return c;
    }
    return '';
  }
  // v3 shape: stem/options/explanation are {ar, en} pairs. The fallbacks keep
  // the older files readable while they are being republished.
  function stemAr(q) {
    if (!q || typeof q !== 'object') return '';
    const s = q.stem;
    if (s && typeof s === 'object') return pickAr(s.ar, s.en);
    return pickAr(q.question_ar, q.text) || q.question_en || q.question || '';
  }
  function stemEn(q) {
    if (!q || typeof q !== 'object') return '';
    const s = q.stem;
    if (s && typeof s === 'object') return pickEn(s.en, s.ar);
    return pickEn(q.question_en, q.text_en) || q.question_ar || q.question || '';
  }
  function optsAr(q) {
    if (!q || typeof q !== 'object') return [];
    const o = q.options;
    if (Array.isArray(o) && o.length && o[0] && typeof o[0] === 'object') {
      return o.map((x) => (x && (x.ar || x.en)) || '');
    }
    const a = q.options_ar; const b = o;
    if (Array.isArray(a) && a.length && AR_RE.test(String(a[0]))) return a;
    if (Array.isArray(b) && b.length && AR_RE.test(String(b[0]))) return b;
    return (Array.isArray(a) && a.length) ? a : (Array.isArray(b) ? b : []);
  }
  function optsEn(q) {
    if (!q || typeof q !== 'object') return [];
    const o = q.options;
    if (Array.isArray(o) && o.length && o[0] && typeof o[0] === 'object') {
      return o.map((x) => (x && (x.en || x.ar)) || '');
    }
    const a = q.options_en; const b = o;
    if (Array.isArray(a) && a.length && !AR_RE.test(String(a[0]))) return a;
    if (Array.isArray(b) && b.length && !AR_RE.test(String(b[0]))) return b;
    return (Array.isArray(a) && a.length) ? a : (Array.isArray(b) ? b : []);
  }
  function explAr(q) {
    if (!q || typeof q !== 'object') return '';
    const e = q.explanation;
    if (e && typeof e === 'object') return pickAr(e.ar, e.en);
    return pickAr(q.explanation_ar, q.explanation, q.explanation_en);
  }
  function explEn(q) {
    if (!q || typeof q !== 'object') return '';
    const e = q.explanation;
    if (e && typeof e === 'object') return pickEn(e.en, e.ar);
    return pickEn(q.explanation_en, q.explanation, q.explanation_ar);
  }

  // one translation icon in the bar: yellow while the questions are Arabic,
  // plain like the other icons while English. Tapping it toggles the language.
  function syncLangButtons() {
    const ar = S.lang !== 'en';
    document.querySelectorAll('.lang-toggle').forEach((b) => {
      b.classList.toggle('lang-active', ar);
      b.setAttribute('aria-pressed', ar ? 'true' : 'false');
      const label = ar ? 'لغة الأسئلة: عربي' : 'لغة الأسئلة: English';
      b.setAttribute('aria-label', label);
      b.setAttribute('title', 'لغة الأسئلة');
    });
    try { document.documentElement.setAttribute('data-qlang', ar ? 'ar' : 'en'); } catch (e) {}
    document.querySelectorAll('.lang-opt').forEach((b) => {
      const on = b.dataset.lang === S.lang;
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.classList.toggle('active', on);
    });
  }

  function toggleLang() { setLang(S.lang === 'en' ? 'ar' : 'en'); }

  // Question and option language is independent of the explanation preference.
  function setLang(lang) {
    S.lang = (lang === 'en') ? 'en' : 'ar';
    // The shell stays Arabic/RTL (html lang="ar" in index.html); question,
    // option and explanation nodes carry their own lang/dir attributes.
    saveUI();
    syncLangButtons();
    try {
      if (S.session && !$('quiz-view').classList.contains('hidden')) renderQuestion(true);
      else if (S.session && S.lastResults && !$('results-view').classList.contains('hidden')) {
        const expanded = Array.from($('results-view').querySelectorAll('.expl-body'), el => !el.hidden);
        renderResults(S.lastResults);
        $('results-view').querySelectorAll('.expl-body').forEach((body, i) => {
          const box = body.parentElement;
          if (expanded[i]) setExplOpen(box, box.querySelector('.expl-toggle'), body, true);
        });
      }
      else if (!$('saved-view').classList.contains('hidden')) renderSaved();
      else if (!$('deck-catalog').classList.contains('hidden')) renderCatalog();
      else if (!$('vs-view').classList.contains('hidden')) updateVsLanguage();
      if (S.explanationLang === 'auto') refreshMountedExplanations();
    } catch (e) {}
  }

  function updateVsLanguage() {
    const ui = getVsUI();
    if (ui) ui.updateVsLanguage();
  }

  function stemPair(q) {
    if (S.lang === 'en') return [{ t: stemEn(q), lang: 'en' }];
    return [{ t: stemAr(q), lang: 'ar' }];
  }
  function optsPair(q, i) {
    const ar = optsAr(q)[i] || '';
    const en = optsEn(q)[i] || '';
    if (S.lang === 'en') return [{ t: en || ar, lang: 'en' }];
    return [{ t: ar || en, lang: 'ar' }];
  }
  function explText(q) {
    const lang = S.explanationLang === 'auto' ? S.lang : S.explanationLang;
    return lang === 'en' ? (explEn(q) || explAr(q)) : (explAr(q) || explEn(q));
  }
  // Refresh just the text in mounted panels. Detached cards can be collected.
  const explanationBindings = new WeakMap();
  function renderExplanation(body, q, highlight) {
    const text = explText(q);
    const arabic = AR_RE.test(text);
    body.lang = arabic ? 'ar' : 'en';
    body.dir = arabic ? 'rtl' : 'ltr';
    body.innerHTML = richHtml(text);
    if (highlight) highlight(body);
    body.dataset.explanation = '';
    explanationBindings.set(body, { q, highlight });
  }
  function refreshMountedExplanations() {
    document.querySelectorAll('[data-explanation]').forEach(body => {
      const binding = explanationBindings.get(body);
      if (binding) renderExplanation(body, binding.q, binding.highlight);
    });
  }
  function setExplanationLang(lang) {
    S.explanationLang = ['en', 'auto'].includes(lang) ? lang : 'ar';
    saveUI();
    refreshMountedExplanations();
    try { if (!$('vs-view').classList.contains('hidden')) updateVsLanguage(); } catch (e) {}
  }
  function lettersFor(lang) { return lang === 'en' ? ['A', 'B', 'C', 'D'] : ['أ', 'ب', 'ج', 'د']; }

  function renderQuestion(keepExplanationOpen = false) {
    const ses = S.session;
    const q = ses.questions[ses.idx];
    const letters = qLetters();
    const graded = window.PortalAnalytics.isScorable(q);
    $('question-index-label').textContent = ses.idx + 1;
    $('progress-bar-fill').style.width = (ses.idx / ses.questions.length) * 100 + '%';
    const stems = stemPair(q);
    const qEl = $('question-text');
    qEl.innerHTML = richHtml(stems[0].t);
    qEl.setAttribute('dir', 'auto');
    const qEl2 = $('question-text-2');
    if (stems[1]) {
      qEl2.innerHTML = richHtml(stems[1].t);
      qEl2.setAttribute('dir', 'auto');
      qEl2.classList.remove('hidden');
    } else {
      qEl2.classList.add('hidden');
    }
    const box = $('options-container');
    box.innerHTML = '';
    const locked = ses.picks[ses.idx] !== null;
    box.classList.toggle('locked', locked);
    for (let i = 0; i < 4; i++) {
      const pair = optsPair(q, i);
      const isSelected = ses.picks[ses.idx] === i;
      const isCorrectOpt = q.correct === i;
      let tileClass = 'option-tile';
      if (locked) {
        if (isSelected) tileClass += !graded ? ' ungraded-choice selected' : (i === q.correct) ? ' correct-answer' : ' user-wrong';
        else if (isCorrectOpt) tileClass += ' correct-answer';
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = tileClass;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', isSelected ? 'true' : 'false');
      btn.setAttribute('data-option-index', i);
      btn.setAttribute('dir', 'auto');
      const letter = document.createElement('div');
      letter.className = 'option-letter';
      letter.textContent = letters[i];
      const content = document.createElement('div');
      content.className = 'option-content';
      content.setAttribute('dir', 'auto');
      content.innerHTML = pair.map((p) => '<span class="opt-line opt-' + p.lang + '">' + richHtml(p.t) + '</span>').join('');
      btn.appendChild(letter);
      btn.appendChild(content);
      if (!locked) btn.addEventListener('click', () => pickOption(i));
      box.appendChild(btn);
    }
    // The explanation is always available after answering: auto-opened when the
    // answer was wrong (the moment it matters), collapsed when it was right.
    const answered = locked;
    const wasWrong = answered && (!graded || ses.picks[ses.idx] !== q.correct);
    const expl = explText(q);
    const boxEl = $('live-feedback-box');
    const explBody = $('live-explanation-text');
    const explToggle = $('live-expl-toggle');
    const showBox = answered && !!expl;
    boxEl.classList.toggle('hidden', !showBox);
    if (showBox) {
      renderExplanation(explBody, q);
      setExplOpen(boxEl, explToggle, explBody, keepExplanationOpen ? !explBody.hidden : wasWrong);
      if (wasWrong && !keepExplanationOpen) {
        requestAnimationFrame(() => {
          const bnav = document.querySelector('.bottom-nav');
          const navH = bnav ? bnav.offsetHeight : 0;
          const rect = boxEl.getBoundingClientRect();
          if (rect.bottom > window.innerHeight - navH - 10) {
            window.scrollBy({ top: rect.bottom - (window.innerHeight - navH - 10), behavior: 'smooth' });
          }
        });
      }
    } else {
      explanationBindings.delete(explBody);
      explBody.removeAttribute('data-explanation');
      explBody.replaceChildren();
    }
    if (ses.idx === ses.questions.length - 1) {
      $('next-btn-text').textContent = 'إنهاء الكوز';
      $('next-btn-icon').setAttribute('data-lucide', 'check-circle');
    } else {
      $('next-btn-text').textContent = 'التالي';
      $('next-btn-icon').setAttribute('data-lucide', 'arrow-left');
    }
    updateSaveBtn();
    updateFlagBtn();
    icons();
  }

  function pickOption(i) {
    const ses = S.session;
    if (ses.picks[ses.idx] !== null || ses.pauseStart) return;
    ses.picks[ses.idx] = i;
    ses.dwells[ses.idx] = (Date.now() - ses.qStart) / 1000;
    tourNotify('answer');
    const q = ses.questions[ses.idx];
    if (window.PortalAnalytics.isScorable(q)) {
      if (i === q.correct) playSound('correct'); else playSound('wrong');
    }
    try {
      if (window.PortalAnalytics.isScorable(q) && window.PortalReview && window.PortalReview.recordAnswer && q && q.origin && q.id) {
        const revKey = saveKeyOf(q.origin, q.id);
        const stemText = q.stem ? (q.stem.ar || q.stem.en || (typeof q.stem === 'string' ? q.stem : '')) : '';
        const corrOpt = (q.options && q.options[q.correct] !== undefined) ? q.options[q.correct] : '';
        const corrText = corrOpt ? (corrOpt.ar || corrOpt.en || (typeof corrOpt === 'string' ? corrOpt : '')) : '';
        const cHash = window.PortalReview.contentHash(stemText, corrText);
        const isOk = (i === q.correct);
        const markStudy = (ses.kind === 'review' || ses.kind === 'custom');
        window.PortalReview.recordAnswer(revKey, cHash, isOk, { markStudyDay: markStudy });
        if (window.PortalReviewUI && window.PortalReviewUI.updateBadge) {
          window.PortalReviewUI.updateBadge();
        }
      }
    } catch (e) {} // audit-ignore: review journaling
    renderQuestion();
    renderMatrix();
    saveSessionSnapshot();
  }

  function advanceTo(i) {
    const ses = S.session;
    ses.idx = i;
    ses.maxIdx = Math.max(ses.maxIdx, i);
    ses.qStart = Date.now();
    renderQuestion();
    renderMatrix();
    saveSessionSnapshot();
  }

  function nextQuestion() {
    const ses = S.session;
    if (ses.pauseStart) { toast('الكوز متوقف مؤقتاً — اضغط استئناف للمتابعة'); return; }
    if (ses.picks[ses.idx] === null) { toast('اختر إجابة أولاً', 'error'); return; }
    if (ses.idx < ses.questions.length - 1) {
      advanceTo(ses.idx + 1);
    } else {
      finishQuiz();
    }
  }

  function renderMatrix() {
    const ses = S.session;
    if (!ses || ses.finished) return;
    const grid = $('matrix-grid');
    grid.innerHTML = '';
    ses.questions.forEach((q, i) => {
      const c = document.createElement('button');
      c.type = 'button';
      let cls = 'matrix-cell';
      const picked = ses.picks[i];
      if (picked !== null && picked !== undefined) {
        cls += !window.PortalAnalytics.isScorable(q) ? ' answered-neutral' : (picked === q.correct) ? ' answered-correct' : ' answered-wrong';
      } else if (i < ses.maxIdx) {
        cls += ' seen-skipped';
      }
      if (i === ses.idx) cls += ' current';
      c.className = cls;
      c.textContent = i + 1;
      c.setAttribute('aria-label', 'السؤال ' + (i + 1));
      c.addEventListener('click', () => {
        if (ses.pauseStart) { toast('الكوز متوقف مؤقتاً — اضغط استئناف للمتابعة'); return; }
        if (i > ses.maxIdx) { toast('أجب بالترتيب — لا يمكن القفز للأمام'); return; }
        ses.idx = i; ses.qStart = Date.now(); renderQuestion(); renderMatrix(); closeDrawers();
        saveSessionSnapshot();
      });
      grid.appendChild(c);
    });
  }

  function finishQuiz() {
    const ses = S.session;
    clearInterval(ses.timerId);
    clearSessionSnapshot();
    $('progress-bar-fill').style.width = '100%';
    const res = window.PortalAnalytics.analyze(ses.questions, ses.picks, ses.dwells, elapsedSec());
    playSound(res.total === 0 || res.pct >= 60 ? 'completed' : 'fail');
    if (res.total > 0 && ses.kind !== 'review' && ses.kind !== 'custom' && ses.ch.quiz_id) {
      setBest(ses.ch.quiz_id, res.pct, res.correct + ' / ' + res.total);
    }
    ses.finished = true;
    recordHistory(ses, res);
    let newBadges = [];
    if (res.total > 0 && ses.kind !== 'review' && ses.kind !== 'custom') {
      if (window.PortalAchievements && window.PortalAchievements.checkAfterQuiz) {
        newBadges = window.PortalAchievements.checkAfterQuiz(ses, res) || [];
      }
    }
    renderResults(res, newBadges);
    show('results-view');
    window.scrollTo(0, 0);
    dbg('result:', res);
    if (S.pendingReload) {
      toast('تحديث جديد متوفر — جارٍ التحديث…', 'info');
      setTimeout(() => location.reload(), 1800);
    }
  }

  function recordHistory(ses, res) {
    if (res.total === 0) return;
    if (ses.kind === 'review' || ses.kind === 'custom') {
      try {
        if (window.PortalReview && window.PortalReview.markTodayStudy) {
          window.PortalReview.markTodayStudy();
        }
      } catch (e) {} // audit-ignore: study day mark
      return;
    }
    try {
      S.history.push({
        t: Date.now(),
        subjectId: ses.sub.subject_id, subjectTitle: ses.sub.subject_title,
        chapterNo: ses.ch.chapter_no, chapterLabel: ses.chapterLabel || '',
        quizId: ses.ch.quiz_id, topic: ses.title,
        correct: res.correct, total: res.total, pct: res.pct,
        secs: res.totalTimeSec,
        kind: ses.kind || (ses.ch && ses.ch.quiz_id ? 'bank' : ((ses.replay && ses.replay.type === 'saved') ? 'saved' : 'bank')),
      });
      while (S.history.length > 200) S.history.shift();
      localStorage.setItem(HISTORY_KEY, JSON.stringify(S.history));
      touchData();
    } catch (e) {}
    cloudPush();
    try {
      if (window.PortalLeague && window.PortalLeague.linked && window.PortalLeague.linked()) {
        window.PortalLeague.syncWeek().catch(function (e) { dbg('league sync failed:', (e && e.message) || e); });
      }
    } catch (e) {}
  }

  // ---------------- statistics & history (delegated to js/stats_ui.js) ----------------
  function pctClass(p) { return p >= 75 ? 'good' : (p >= 60 ? 'mid' : 'bad'); }

  let _statsUI = null;
  function getStatsUI() {
    if (!_statsUI && window.PortalStatsUI && window.PortalStatsUI.create) {
      _statsUI = window.PortalStatsUI.create({
        $: $,
        S: S,
        HISTORY_KEY: HISTORY_KEY,
        escapeHtml: escapeHtml,
        arCount: arCount,
        icons: icons,
        toast: toast,
        touchData: touchData,
        persistSaved: persistSaved,
        replaceSaved: replaceSaved,
        writeSavedRemoved: writeSavedRemoved,
        updateSavedBadge: updateSavedBadge,
        updateMenuCounts: updateMenuCounts
      });
    }
    return _statsUI;
  }

  function clearHistory() { const ui = getStatsUI(); if (ui) ui.clearHistory(); }
  function renderStats() { const ui = getStatsUI(); if (ui) ui.renderStats(); }
  function exportData() { const ui = getStatsUI(); if (ui) ui.exportData(); }
  function importData(file) { const ui = getStatsUI(); if (ui) ui.importData(file); }

  // ---------------- results ----------------
  function startTourDemoResults() {
    const sub = currentSubject();
    const ch = sub && sub.chapters && sub.chapters[0];
    const bank = ch && S.banks ? S.banks[ch.quiz_id] : null;
    if (!sub || !ch || !bank || !bank.questions || !bank.questions.length) return false;
    const origin = { subjectId: sub.subject_id, subjectTitle: sub.subject_title, chapterNo: ch.chapter_no, topic: bank.topic, quizId: ch.quiz_id };
    const qs = bank.questions.slice(0, 3).map((q) => Object.assign({}, q, { origin: origin }));
    const picks = [qs[0].correct, (qs[0].correct + 1) % 4, (qs[0].correct + 2) % 4];
    const dwells = [14, 9, 0];
    S.session = {
      sub: { subject_id: sub.subject_id, subject_title: sub.subject_title },
      ch: ch, chapterLabel: ch.topicLabel || chLabel(ch), questions: qs, picks: picks, dwells: dwells,
      started: true, finished: true, demo: true, idx: 0, maxIdx: 0,
      quizId: ch.quiz_id, hash: location.hash,
    };
    const res = window.PortalAnalytics.analyze(qs, picks, dwells, 23);
    show('results-view');
    renderResults(res);
    return true;
  }

  function renderResults(res, newBadges) {
    S.lastResults = res;
    const resultsCard = document.querySelector('.results-card');
    if (resultsCard) {
      const old = resultsCard.querySelector('.demo-banner');
      if (old) old.remove();
      if (S.session && S.session.demo) {
        const b = document.createElement('div');
        b.className = 'demo-banner';
        b.textContent = 'عرض تجريبي من الجولة — ليست نتيجتك';
        resultsCard.prepend(b);
      }
    }

    const celEl = $('results-achievement-celebration');
    if (celEl) {
      if (newBadges && newBadges.length > 0) {
        const top = newBadges[0];
        const tierClass = (top.tierMeta && top.tierMeta.accentClass) ? top.tierMeta.accentClass : 'tier-gold';
        celEl.className = 'results-achievement-celebration ' + tierClass;
        celEl.innerHTML = '<div class="results-cel-icon-wrap">' +
          '<i data-lucide="' + escapeHtml(top.badge.icon) + '"></i>' +
          '</div>' +
          '<div class="results-cel-info">' +
          '<span class="results-cel-kicker">وسام شرفي جديد أُحرز!</span>' +
          '<h4 class="results-cel-title">' + escapeHtml(top.title) + '</h4>' +
          '<p class="results-cel-desc">' + escapeHtml(top.desc) + '</p>' +
          '</div>';
        celEl.classList.remove('hidden');
        celEl.setAttribute('role', 'button');
        celEl.setAttribute('tabindex', '0');
        celEl.setAttribute('aria-label', 'عرض تفاصيل وسام ' + top.title);
        celEl.onclick = function () {
          if (window.PortalAchievements && window.PortalAchievements.showBadgeSheet) {
            window.PortalAchievements.showBadgeSheet(top.badge.id);
          }
        };
        celEl.onkeydown = function (e) {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (window.PortalAchievements && window.PortalAchievements.showBadgeSheet) {
              window.PortalAchievements.showBadgeSheet(top.badge.id);
            }
          }
        };
        if (window.lucide && window.lucide.createIcons) window.lucide.createIcons();
      } else {
        celEl.classList.add('hidden');
        celEl.innerHTML = '';
      }
    }
    $('score-percentage').textContent = res.total ? res.pct + '%' : '—';
    $('score-fraction').textContent = res.total ? res.correct + ' / ' + res.total : 'لا توجد أسئلة مُقيّمة';
    $('score-badge-text').textContent = res.band.ar;
    const badgeIcon = $('score-badge-icon');
    if (badgeIcon) {
      const fresh = document.createElement('i');
      fresh.id = 'score-badge-icon';
      fresh.setAttribute('data-lucide', res.band.icon);
      badgeIcon.replaceWith(fresh);
    }
    const unanswered = (S.session.picks || []).filter((p, i) => window.PortalAnalytics.isScorable(S.session.questions[i]) && (p === null || p === undefined)).length;
    $('stat-correct').textContent = res.correct;
    $('stat-wrong').textContent = Math.max(0, res.total - res.correct - unanswered);
    const accEl = $('stat-accuracy');
    if (accEl) accEl.textContent = res.total ? res.pct + '%' : '—';
    $('stat-total-time').textContent = res.totalTime;

    const cb = $('chapter-breakdown');
    const ses = S.session;
    cb.innerHTML = '<div class="chapter-row"><span class="chapter-name">' +
      escapeHtml(ses.sub.subject_title + ' · ' + (ses.chapterLabel || chLabel(ses.ch))) + '</span></div>';
    const ungradedCount = ses.questions.filter((q) => !window.PortalAnalytics.isScorable(q)).length;
    if (ungradedCount) cb.innerHTML += '<p class="ungraded-count-note">أسئلة للمراجعة خارج النتيجة: ' + ungradedCount + '</p>';

    $('filter-count-all').textContent = ses.questions.length;
    const actualWrong = ses.picks.filter((p, i) => window.PortalAnalytics.isScorable(ses.questions[i]) &&
      p !== null && p !== undefined && p !== ses.questions[i].correct).length;
    $('filter-count-wrong').textContent = actualWrong;
    $('filter-count-correct').textContent = res.correct;
    const btnWrong = $('btn-retry-wrong');
    if (btnWrong) btnWrong.style.display = actualWrong > 0 ? '' : 'none';

    const list = $('review-cards-list');
    list.innerHTML = '';
    const letters = qLetters();
    ses.questions.forEach((q, i) => {
      const picked = ses.picks[i];
      const skipped = picked === null || picked === undefined;
      const ok = !skipped && picked === q.correct;
      const graded = window.PortalAnalytics.isScorable(q);
      const verdict = !graded ? 'ungraded' : ok ? 'correct' : (skipped ? 'skipped' : 'wrong');
      const card = document.createElement('div');
      card.className = 'review-card ' + (!graded ? 'ungraded-review' : ok ? 'correct-border' : (skipped ? 'skipped-border' : 'wrong-border'));
      card.dataset.ok = verdict;
      card.setAttribute('data-q-index', i);

      const header = document.createElement('div');
      header.className = 'review-card-header';
      const dwellSec = Math.round(Number(ses.dwells[i]) || 0);
      const statusIcon = !graded ? 'info' : ok ? 'check' : (skipped ? 'minus' : 'x');
      const statusWord = !graded ? 'للمراجعة فقط' : ok ? 'صحيحة' : (skipped ? 'لم تُجب' : 'خاطئة');
      header.innerHTML =
        '<div class="review-q-meta"><span class="review-q-num">سؤال ' + (i + 1) + '</span>' +
        '<span class="review-status-tag ' + verdict + '">' +
        '<i data-lucide="' + statusIcon + '"></i><span>' + statusWord + '</span></span></div>' +
        '<div class="review-header-actions">' +
        '<span class="review-dwell-tag" dir="ltr"><i data-lucide="clock"></i><span>' + dwellSec + 's</span></span>' +
        '</div>';

      stemPair(q).forEach((sp, si) => {
        const stem = document.createElement('p');
        stem.className = 'review-question-text' + (si > 0 ? ' review-question-text-sub' : '');
        stem.innerHTML = richHtml(sp.t);
        stem.setAttribute('dir', 'auto');
        card.appendChild(stem);
      });

      const optionsList = document.createElement('div');
      optionsList.className = 'review-options-list';
      for (let oi = 0; oi < 4; oi++) {
        if (q.bank_kind !== 'source' && oi !== picked && oi !== q.correct) continue;
        const pair = optsPair(q, oi);
        let optClass = 'review-option-item';
        if (!graded && oi === picked) optClass += ' ungraded-choice';
        else if (oi === picked && graded && !ok && !skipped) optClass += ' user-wrong';
        else if (oi === q.correct) optClass += ' correct-answer';
        const item = document.createElement('div');
        item.className = optClass;
        item.setAttribute('dir', 'auto');
        const li = lettersFor(pair[0].lang);
        item.innerHTML = '<span class="review-option-indicator">' + li[oi] +
          '</span><span class="review-option-text">' + pair.map((p) => '<span class="opt-line opt-' + p.lang + '">' + richHtml(p.t) + '</span>').join('') + '</span>';
        optionsList.appendChild(item);
      }
      card.appendChild(optionsList);

      const expl = explText(q);
      if (expl) {
        const exp = document.createElement('div');
        exp.className = 'review-explanation-box collapsed';
        exp.innerHTML =
          '<button type="button" class="expl-toggle" aria-expanded="false">' +
          '<i data-lucide="lightbulb" class="expl-icon"></i>' +
          '<span>الشرح</span>' +
          '<i data-lucide="chevron-down" class="expl-chevron"></i>' +
          '</button>' +
          '<div class="expl-body" hidden></div>';
        const tg = exp.querySelector('.expl-toggle');
        const body = exp.querySelector('.expl-body');
        renderExplanation(body, q);
        tg.addEventListener('click', () => {
          const open = exp.classList.toggle('collapsed') === false;
          tg.setAttribute('aria-expanded', open ? 'true' : 'false');
          body.hidden = !open;
        });
        card.appendChild(exp);
      }

      // save / unsave straight from the review header
      if (q.origin) {
        const key = saveKeyOf(q.origin, q.id);
        const saveBtn = document.createElement('button');
        const setState = () => {
          const on = !!S.saved[key];
          saveBtn.className = 'review-save-btn' + (on ? ' is-saved' : '');
          saveBtn.innerHTML = '<i data-lucide="bookmark"></i><span>' + (on ? 'محفوظ' : 'حفظ') + '</span>';
          saveBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
          try { if (window.lucide) window.lucide.createIcons(); } catch (e) {}
        };
        saveBtn.type = 'button';
        setState();
        saveBtn.addEventListener('click', async () => {
          const previous = S.saved[key];
          const item = { origin: q.origin, snapshot: JSON.parse(JSON.stringify(q)), savedAt: Date.now() };
          if (await toggleSavedKey(key, item) === false) {
            if (previous) S.saved[key] = previous; else delete S.saved[key];
            toast('تعذّر حفظ التغيير على الجهاز.', 'error');
            return;
          }
          updateSavedBadge();
          setState();
          toast(S.saved[key] ? 'تم حفظ السؤال' : 'أُزيل من المحفوظة', S.saved[key] ? 'success' : 'info');
        });
        const ha = header.querySelector('.review-header-actions');
        if (ha) ha.appendChild(saveBtn);
      }
      card.appendChild(header);
      list.appendChild(card);
    });
    filterReview('all');
    icons();
  }

  function filterReview(f) {
    document.querySelectorAll('.filter-pill').forEach((p) => {
      const on = p.dataset.filter === f;
      p.classList.toggle('active', on);
      p.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('.review-card').forEach((c) => {
      const k = c.dataset.ok;
      c.style.display = (f === 'all' || k === f || (f === 'wrong' && k === 'skipped')) ? '' : 'none';
    });
  }

  function closeOpenModals() {
    let closed = false;
    document.querySelectorAll('.modal-overlay:not(.hidden)').forEach((m) => {
      if (m.id === 'leave-modal' || m.id === 'vs-leave-modal') return;
      m.classList.add('hidden');
      m.setAttribute('aria-hidden', 'true');
      closed = true;
    });
    return closed;
  }

  // ---------------- routing ----------------
  let vsNavBypass = false;
  function forceVsNav(h) {
    const target = h || '#/vs';
    if (location.hash === target) {
      vsNavBypass = false;
      route();
    } else {
      vsNavBypass = true;
      location.hash = target;
    }
  }

  async function route() {
    closeOpenModals();
    closeDrawers();
    if (!S.index) return;
    const h = location.hash;
    if (!h.startsWith('#/vs')) {
      const ui = getVsUI();
      if (ui) ui.cleanupVsTimers();
    }
    const m = h.match(/^#\/quiz\/([^/]+)\/([^/]+)$/);
    if (h === '#/saved' || h === '#/saved/') {
      S.session = null;
      clearSessionSnapshot();
      renderSaved();
      show('saved-view');
      window.scrollTo(0, 0);
    } else if (h === '#/review' || h === '#/review/') {
      S.session = null;
      clearSessionSnapshot();
      renderReview();
      show('review-view');
      window.scrollTo(0, 0);
      ensureAllBanks().then(() => {
        if (location.hash === h) renderReview();
      });
    } else if (h === '#/search' || h === '#/search/') {
      S.session = null;
      clearSessionSnapshot();
      renderSearch();
      show('search-view');
      window.scrollTo(0, 0);
      ensureAllBanks().then(() => {
        if (location.hash === h) renderSearch();
      });
    } else if (h === '#/stats' || h === '#/stats/') {
      S.session = null;
      clearSessionSnapshot();
      renderStats();
      show('stats-view');
      window.scrollTo(0, 0);
    } else if (h === '#/account' || h === '#/account/') {
      S.session = null;
      clearSessionSnapshot();
      renderAccount();
      show('account-view');
      window.scrollTo(0, 0);
    } else if (h === '#/league' || h === '#/league/') {
      S.session = null;
      clearSessionSnapshot();
      renderLeague();
      show('league-view');
      window.scrollTo(0, 0);
    } else if (h === '#/vs' || h === '#/vs/' || h.startsWith('#/vs/')) {
      S.session = null;
      clearSessionSnapshot();
      renderVs(h);
      show('vs-view');
      window.scrollTo(0, 0);
      ensureAllBanks().catch(() => {});
    } else if (h === '#/practice' || h === '#/practice/') {
      if (S.session && !S.session.finished && !S.session.ch.quiz_id) {
        show(S.session.started ? 'quiz-view' : 'quiz-start-view');
        window.scrollTo(0, 0);
      } else if (!restoreSessionSnapshot(h, null)) {
        location.hash = '#/saved';
      }
    } else if (m) {
      const qz = decodeURIComponent(m[2]);
      if (S.session && !S.session.finished && S.session.ch.quiz_id &&
          S.session.ch.quiz_id === qz && h === S.session.hash) {
        show(S.session.started ? 'quiz-view' : 'quiz-start-view');
        window.scrollTo(0, 0);
      } else if (!restoreSessionSnapshot(h, qz)) {
        show('quiz-loading');
        try {
          await ensureBank(qz);
          if (location.hash === h) startSession(decodeURIComponent(m[1]), qz, null);
        } catch (e) {
          if (location.hash === h) showError('تعذر تحميل الكوز. تحقق من الاتصال ثم أعد المحاولة.');
        }
      }
    } else {
      S.session = null;
      clearSessionSnapshot();
      renderSubjectChips();
      renderChapterChips();
      renderCatalog();
      show('deck-catalog');
    }
  }

  // ---------------- guided tour (Driver.js modern SVG spotlight, 22 steps, hands-on) ----------------
  const TOUR_STEPS = [
    { title: 'MCSQuiz — جولة تعريفية شاملة', body: 'دليل شامل لكل تفاصيل البوابة: المواد، الاختبارات، النتيجة، المحفوظات، الإحصائيات، والدوري. يمكنك إنهاء الجولة بأي وقت.', center: true },
    { title: 'أزرار الشريط العلوي', body: 'الجرس للتنبيهات (يظهر إشعار عند نزول أسئلة جديدة)، ثم المحفوظات وتبديل المظهر والقائمة — والشعار يعيدك للرئيسية.', target: '.header-catalog-actions', side: 'bottom', align: 'end' },
    { title: 'القائمة الجانبية', body: 'المحفوظ والإحصائيات والدوري، وتثبيت التطبيق والنسخة بدون إنترنت، والصوت والمظهر.', target: '#menu-drawer .menu-list', side: 'left', align: 'start', open: 'menu' },
    { title: 'الجرس والتنبيهات', body: 'أي أسئلة تنزل جديدة توصلك هنا: المادة والجابتر وعدد الأسئلة. تفتحها أو تحدد الكل كمقروء.', target: '#btn-bell', side: 'bottom', align: 'center' },
    { title: 'اختر المادة', body: 'شريط أفقي — اسحب واختر مادتك.', target: '#subject-filter-bar', side: 'bottom', align: 'center' },
    { title: 'اختر الجابتر', body: 'أرقام الجابترات. الرقم الفاتح هو المختار حالياً.', target: '#chapter-filter-bar', side: 'bottom', align: 'center' },
    { title: 'صف الكوز', body: 'زر التشغيل يبدأ الكوز فوراً، وأيقونة (i) تعرض عدد الأسئلة وأفضل نتيجة.', target: '#deck-catalog .sketch-row:first-child', side: 'bottom', align: 'center' },
    { title: 'تجربة اختبار', body: 'سنفتح الاختبار الأول لمعاينة تجربة الحل عملياً.', center: true, go: true },
    { title: 'البداية والمؤقت', body: 'هنا عدد الأسئلة والوقت المستغرق. المؤقت يبدأ بدقة مع إمكانية الإيقاف المؤقت.', target: '#time-chip', side: 'bottom', align: 'center', action: 'start' },
    { title: 'الحفظ', body: 'زر الحفظ أعلى البطاقة — يضيف السؤال إلى المحفوظات لمراجعته لاحقاً.', target: '#btn-save-question', side: 'bottom', align: 'start' },
    { title: 'زر الترجمة', body: 'أيقونة الترجمة ثابتة في الشريط العلوي: باللون الذهبي للعربية، والقياسي للإنجليزية. تبدّل لغة السؤال والخيارات والشرح.', target: '#lang-toggle-session', side: 'bottom', align: 'center' },
    { title: 'أجب', body: 'اختر إجابة — لا يوجد زر تخطٍ؛ يلزم تحديد خيار للانتقال.', target: '#options-container', side: 'top', align: 'center', action: 'answer' },
    { title: 'الشرح فوراً', body: 'بعد الإجابة يظهر الشرح بالعربي تحت الخيارات مباشرة لتوضيح الحل.', target: '#live-feedback-box', side: 'top', align: 'center' },
    { title: 'التالي', body: 'ينتقل بعد الإجابة فقط، ومع السؤال الأخير يُنهي الاختبار ويحسب النتيجة.', target: '#btn-next', side: 'top', align: 'center' },
    { title: 'جدول الأسئلة', body: 'هذا الزر يفتح خريطة مصفوفة الأسئلة للتنقل السريع.', target: '#btn-open-matrix', side: 'bottom', align: 'center' },
    { title: 'خريطة الأسئلة', body: 'توضح الإجابات الصحيحة والخاطئة مع إمكانية مراجعة الأسئلة السابقة.', target: '#matrix-drawer .matrix-grid', side: 'left', align: 'start', open: 'matrix' },
    { title: 'شاشة النتيجة', body: 'عرض تفصيلي للنتيجة: النسبة، الإجابات، الزمن، ومراجعة لكل سؤال مع الشرح وإمكانية حفظ أي سؤال، والترجمة من الشريط العلوي.', target: '.results-card', side: 'bottom', align: 'center', demo: 'results' },
    { title: 'المحفوظات', body: 'الأسئلة المحفوظة مقسمة حسب المادة والفصل، مع خيار بدء اختبار للفصل أو المادة كاملة.', target: '#saved-view', side: 'top', align: 'center', route: '#/saved' },
    { title: 'الإحصائيات', body: 'أرقامك العامة، متوسط كل مادة، سجل المحاولات، ونسخة احتياطية/استعادة/مسح.', target: '#stats-view', side: 'top', align: 'center', route: '#/stats' },
    { title: 'الدوري الأسبوعي', body: 'ترتيب أسبوعي بالإجابات الصحيحة مع نسبة الدقة. زر «ظاهر» يخفي اسمك أو يرجعه.', target: '#league-view .league-head', side: 'bottom', align: 'center', route: '#/league' },
    { title: 'شارك ترتيبك', body: 'بطاقة مشاركة مصممة تتضمن ترتيبك وأفضل النتائج والدقة لتنزيلها أو مشاركتها.', target: '#btn-league-share', side: 'top', align: 'center' },
    { title: 'انتهت الجولة', body: 'يمكنك إعادتها من القائمة الجانبية ← «إعادة الجولة التعليمية». يعمل التطبيق بدون إنترنت بعد الزيارة الأولى.', center: true },
  ];

  let tourIdx = -1;
  let tourDriver = null;

  function tourGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function tourSet(key) { try { localStorage.setItem(key, '1'); } catch (e) {} }

  function startTourDemoQuiz() {
    const sub = currentSubject();
    const ch = sub && sub.chapters && sub.chapters[0];
    const bank = ch && S.banks ? S.banks[ch.quiz_id] : null;
    if (!sub || !ch || !bank || !bank.questions || !bank.questions.length) return false;
    const origin = { subjectId: sub.subject_id, subjectTitle: sub.subject_title, chapterNo: ch.chapter_no, topic: bank.topic, quizId: ch.quiz_id };
    const qs = bank.questions.slice(0, 3).map((q) => Object.assign({}, q, { origin: origin }));
    S.session = {
      sub: { subject_id: sub.subject_id, subject_title: sub.subject_title },
      ch: ch,
      chapterLabel: ch.topicLabel || chLabel(ch),
      questions: qs,
      picks: [qs[0].correct, null, null],
      dwells: [0, 0, 0],
      started: true,
      finished: false,
      demo: true,
      idx: 0,
      maxIdx: 0,
      quizId: ch.quiz_id,
      hash: '#/quiz'
    };
    show('quiz-view');
    renderQuestion();
    return true;
  }

  function syncTourBridge(idx, step) {
    tourIdx = idx;
    const ov = $('tour-overlay');
    if (ov) {
      ov.classList.remove('hidden');
      ov.setAttribute('aria-hidden', 'false');
    }
    const tipTitle = $('tour-tip-title');
    if (tipTitle && step.popover) tipTitle.textContent = step.popover.title || '';
    const tipBody = $('tour-tip-body');
    if (tipBody && step.popover) tipBody.textContent = step.popover.description || '';
    const tipProg = $('tour-tip-progress');
    if (tipProg) tipProg.textContent = (idx + 1) + ' / ' + TOUR_STEPS.length;
    const nb = $('tour-btn-next');
    if (nb) nb.textContent = (idx === TOUR_STEPS.length - 1) ? 'إنهاء' : 'التالي';
  }

  function initPortalTour() {
    if (tourDriver) return tourDriver;
    if (!window.driver || !window.driver.js || !window.driver.js.driver) return null;
    const driver = window.driver.js.driver;

    const driverSteps = TOUR_STEPS.map((st, i) => {
      const stepDef = {
        popover: {
          title: st.title,
          description: st.body,
          side: st.center ? 'over' : (st.side || 'bottom'),
          align: st.align || 'center'
        }
      };
      if (!st.center && st.target) {
        stepDef.element = st.target;
      }

      stepDef.onHighlightStarted = () => {
        if (st.open === 'menu') openDrawer('menu-drawer');
        else if (st.open === 'matrix') openDrawer('matrix-drawer');
        else closeDrawers();

        if (st.go) {
          startTourDemoQuiz();
        } else if (st.demo === 'results') {
          startTourDemoResults();
        } else if (st.route) {
          location.hash = st.route;
          if (st.route === '#/saved') { show('saved-view'); renderSaved(); }
          else if (st.route === '#/stats') { show('stats-view'); renderStats(); }
          else if (st.route === '#/league') { show('league-view'); renderLeague(); }
        } else if (i === 6 || i === TOUR_STEPS.length - 1) {
          location.hash = '#/';
          show('catalog-view');
        }
      };

      if (st.open) {
        stepDef.onDeselected = () => closeDrawers();
      }

      return stepDef;
    });

    tourDriver = driver({
      animate: true,
      allowClose: true,
      overlayOpacity: 0.72,
      overlayColor: '#04070c',
      stagePadding: 6,
      stageRadius: 10,
      popoverOffset: 12,
      nextBtnText: 'التالي ←',
      prevBtnText: '→ السابق',
      doneBtnText: 'إنهاء الجولة',
      progressText: '{{current}} / {{total}}',
      showProgress: true,
      onDestroyed: () => {
        try {
          tourDone();
          closeDrawers();
          location.hash = '#/';
          show('catalog-view');
        } catch (e) {}
      },
      onHighlighted: (element, step, { config, state }) => {
        syncTourBridge(state.activeStep, step);
      },
      steps: driverSteps
    });

    return tourDriver;
  }

  function tourShow(i) {
    const td = initPortalTour();
    if (td) {
      td.drive(i || 0);
      return;
    }
  }

  function tourHide() {
    tourIdx = -1;
    if (tourDriver) {
      try { tourDriver.destroy(); } catch (e) {}
    }
    const ov = $('tour-overlay');
    if (ov) {
      ov.classList.add('hidden');
      ov.setAttribute('aria-hidden', 'true');
      ov.setAttribute('inert', '');
    }
    try { closeDrawers(); } catch (e) {}
  }

  function tourDone() {
    tourSet(TOUR_KEY);
    tourHide();
    toast('انتهت الجولة — بالتوفيق!');
  }

  function tourNotify(eventName) {
    if (!tourDriver) return;
    const idx = tourDriver.getActiveIndex();
    if (eventName === 'start' && idx === 8) tourDriver.moveNext();
    else if (eventName === 'answer' && idx === 11) tourDriver.moveNext();
  }

  function maybeQuizHint() {
    if (tourGet(QUIZ_HINT_KEY)) return;
    tourSet(QUIZ_HINT_KEY);
    setTimeout(() => toast('اختر إجابة ثم التالي — وزر الحفظ يحفظ السؤال'), 600);
  }

  // ---------------- leave-exam guard ----------------
  let navBypass = false;
  let navPending = null;
  let leaveIntent = 'exit';

  function dirtySession() {
    // warn only once the quiz has really started: sitting on the start card is
    // not an attempt yet, but a running quiz must always warn before leaving
    const s = S.session;
    return !!(s && !s.finished && s.started);
  }

  function goHash(h) {
    const vsui = getVsUI();
    if (vsui && vsui.isMatchActive && vsui.isMatchActive()) {
      vsui.openLeaveConfirm(h);
      return;
    }
    if (dirtySession() && h !== S.session.hash) {
      navPending = h;
      showLeaveModal();
      return;
    }
    if (location.hash === h) route();
    else location.hash = h;
  }

  function showLeaveModal(intent) {
    leaveIntent = intent === 'finish' ? 'finish' : 'exit';
    const t = $('leave-title'), b = $('leave-body'), go = $('leave-go');
    const stay = $('leave-stay'), hint = $('leave-hint'), rem = $('leave-remaining');
    if (t && b && go) {
      if (leaveIntent === 'finish') {
        t.textContent = 'إنهاء الاختبار؟';
        b.textContent = 'الأسئلة التي لم تُجب عنها ستُحسب خاطئة.';
        go.textContent = 'إنهاء الآن';
        if (stay) stay.textContent = 'متابعة الاختبار';
        if (hint) hint.style.display = 'none';
      } else {
        t.textContent = 'الخروج من الاختبار؟';
        b.textContent = 'لن تُحسب نتيجتك إذا خرجت الآن.';
        go.textContent = 'خروج بدون احتساب';
        if (stay) stay.textContent = 'متابعة الاختبار';
        if (hint) {
          const ses = S.session;
          const left = ses ? ses.questions.filter((q, i) => ses.picks[i] === null || ses.picks[i] === undefined).length : 0;
          hint.textContent = left > 0 ? ('بقي ' + qCount(left) + ' على إنهاء الاختبار.') : '';
          hint.style.display = left > 0 ? '' : 'none';
        }
      }
    }
    $('leave-modal').classList.remove('hidden');
    $('leave-modal').setAttribute('aria-hidden', 'false');
    icons();
  }
  function hideLeaveModal() {
    $('leave-modal').classList.add('hidden');
    $('leave-modal').setAttribute('aria-hidden', 'true');
    navPending = null;
  }

  function onHashChange() {
    closeOpenModals();
    closeDrawers();
    if (!S.index) return;
    if (vsNavBypass) { vsNavBypass = false; route(); return; }
    if (navBypass) { navBypass = false; route(); return; }
    if (dirtySession()) {
      const h = location.hash;
      if (h !== S.session.hash) {
        navPending = h;
        navBypass = true;
        location.hash = S.session.hash;
        showLeaveModal();
        return;
      }
    }
    const vsui = getVsUI();
    if (vsui && vsui.isMatchActive && vsui.isMatchActive()) {
      const target = location.hash || '#/vs';
      vsNavBypass = true;
      if (location.hash !== '#/vs') location.hash = '#/vs';
      vsui.openLeaveConfirm(target);
      return;
    }
    route();
  }

  // ---------------- side menu ----------------
  // ---------- side menu ----------------
  function openMenu() {
    syncMenuToggles();
    updateMenuCounts();
    refreshOfflineRow();
    refreshInstallRow();
    openDrawer('menu-drawer');
  }

  // Honest offline readiness: says whether this window can even run a service
  // worker (Telegram's WebView may not), and whether the shell is cached.
  async function refreshOfflineRow() {
    const label = $('menu-offline-label');
    const badge = $('menu-offline-state');
    const sub = $('menu-offline-sub');
    if (!label || !badge) return;
    let supported = false;
    try { supported = ('serviceWorker' in navigator); } catch (e) {}
    if (!supported) {
      label.textContent = 'النسخة بدون إنترنت';
      if (sub) sub.textContent = 'هذه النافذة ما تدعم التخزين — افتح الرابط في Chrome';
      badge.textContent = '!';
      badge.classList.remove('hidden', 'ok', 'warn');
      return;
    }
    let entries = 0;
    try {
      const st = await offlineState();
      entries = Object.keys(st.caches).reduce((n, k) => n + (st.caches[k] || 0), 0);
      const ctrl = !!navigator.serviceWorker.controller;
      if (entries > 5 && ctrl) {
        label.textContent = 'النسخة بدون إنترنت';
        if (sub) sub.textContent = 'الكوزات محفوظة على جهازك — تفتح بلا نت';
        badge.textContent = 'جاهزة';
        badge.classList.remove('hidden', 'warn');
        badge.classList.add('ok');
        return;
      }
    } catch (e) { /* audit-ignore: probe only */ }
    label.textContent = 'النسخة بدون إنترنت';
    if (sub) sub.textContent = 'اضطر لتحضير الكوزات على جهازك';
    badge.textContent = 'جهّز';
    badge.classList.remove('hidden', 'ok');
    badge.classList.add('warn');
  }

  // the install row: "installed" is what matters, and an installed app opened in
  // a normal tab reports neither standalone mode nor an install prompt — so it is
  // detected three ways (mode, the appinstalled flag, the browser's own list)
  async function isAppInstalled() {
    try {
      if (window.matchMedia('(display-mode: standalone)').matches) return true;
      if (window.matchMedia('(display-mode: minimal-ui)').matches) return true;
    } catch (e) {}
    try { if (lsGet('portal_installed_v1') === '1') return true; } catch (e) {}
    try {
      if (navigator.getInstalledRelatedApps) {
        const apps = await navigator.getInstalledRelatedApps();
        if (Array.isArray(apps) && apps.length) {
          lsSet('portal_installed_v1', '1');
          return true;
        }
      }
    } catch (e) { /* audit-ignore: probe only */ }
    return false;
  }

  async function refreshInstallRow() {
    const sub = $('menu-install-sub');
    const badge = $('menu-install-state');
    if (!sub && !badge) return;
    const installed = await isAppInstalled();
    const canInstall = !!(window.PortalPWA && window.PortalPWA.canInstall && window.PortalPWA.canInstall());
    if (installed) {
      if (sub) sub.textContent = 'التطبيق مثبّت على جهازك — افتحه من شاشته';
      if (badge) { badge.textContent = 'مثبّت'; badge.classList.remove('hidden', 'warn'); badge.classList.add('ok'); }
    } else if (canInstall) {
      if (sub) sub.textContent = 'افتح البوابة كتطبيق وتفتح بلا نت';
      if (badge) { badge.textContent = 'متاح'; badge.classList.remove('hidden', 'warn'); badge.classList.add('ok'); }
    } else {
      if (sub) sub.textContent = 'ثبّته من قائمة المتصفح جم → تثبيت التطبيق';
      if (badge) { badge.textContent = 'غير متاح'; badge.classList.remove('hidden', 'ok'); badge.classList.add('warn'); }
    }
  }

  async function prepareOffline() {
    let supported = false;
    try { supported = ('serviceWorker' in navigator); } catch (e) {}
    if (!supported) {
      toast('هذه النافذة ما تدعم التخزين — افتح الرابط في Chrome وثبّته', 'error');
      return;
    }
    toast('نجهّز النسخة بدون إنترنت…', 'info');
    try {
      const reg = await navigator.serviceWorker.register('sw.js');
      if (reg && reg.update) await reg.update().catch(() => {});
      await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000)),
      ]).catch(() => {});
      const st = await offlineState();
      const entries = Object.keys(st.caches).reduce((n, k) => n + (st.caches[k] || 0), 0);
      if (entries > 5) {
        const inTelegram = !!(window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData);
        toast(inTelegram
          ? 'النسخة محفوظة ✓ — داخل تليجرام لازم تفتحها وأنت متصل؛ للفتح بلا نت استعمل التطبيق المثبّت'
          : 'النسخة بدون إنترنت جاهزة ✓', 'success');
      }
      else toast('التجهيز ما كمل — خلي الصفحة مفتوحة شوي وأعد المحاولة', 'error');
      refreshOfflineRow();
    } catch (e) {
      toast('تعذر تجهيز النسخة بدون إنترنت', 'error');
    }
  }
  function setSound(on) {
    S.sound = !!on;
    try { localStorage.setItem('portal_sound', S.sound ? '1' : '0'); } catch (e) {}
    syncMenuToggles();
    icons();
  }
  function syncMenuToggles() {
    document.querySelectorAll('input[name="explanation-lang"]').forEach(input => {
      input.checked = input.value === S.explanationLang;
    });
    const ms = $('menu-sound-icon');
    if (ms) ms.setAttribute('data-lucide', S.sound ? 'volume-2' : 'volume-x');
    const ml = $('menu-sound-label');
    if (ml) ml.textContent = 'الصوت: ' + (S.sound ? 'يعمل' : 'صامت');
    const dark = document.documentElement.getAttribute('data-theme') !== 'light';
    const mt = $('menu-theme-icon');
    if (mt) mt.setAttribute('data-lucide', dark ? 'moon' : 'sun');
    const mtl = $('menu-theme-label');
    if (mtl) mtl.textContent = 'المظهر: ' + (dark ? 'داكن' : 'فاتح');
    const th = $('theme-header-icon');
    if (th) th.setAttribute('data-lucide', dark ? 'sun' : 'moon');
    const ths = $('theme-header-icon-session');
    if (ths) ths.setAttribute('data-lucide', dark ? 'sun' : 'moon');
    icons();
  }
  function updateMenuCounts() {
    const b = $('menu-saved-count');
    if (b) {
      const n = Object.keys(S.saved).length;
      b.textContent = n > 999 ? '999+' : n;
      b.classList.toggle('hidden', n === 0);
    }
    if (window.PortalReviewUI && window.PortalReviewUI.updateBadge) {
      window.PortalReviewUI.updateBadge();
    }
  }
  async function installApp() {
    const inTelegram = !!(window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData);
    if (await isAppInstalled()) {
      closeDrawers();
      toast('التطبيق مثبّت أصلاً — افتحه من شاشته', 'info');
      return;
    }
    if (window.PortalPWA && await window.PortalPWA.install()) {
      closeDrawers();
      toast('تم إرسال طلب التثبيت');
    } else if (inTelegram) {
      // measured on a real tablet: Telegram's WebView does not keep the offline
      // cache, so the installed browser app is the offline path
      toast('للتشغيل بدون إنترنت: افتح الرابط في Chrome ثم ⋮ ← تثبيت التطبيق', 'info');
    } else {
      toast('ثبّت التطبيق من قائمة المتصفح: جم → تثبيت التطبيق', 'info');
    }
  }

  // ---------------- cloud account (Telegram, optional) ----------------
  function cloud() { return window.PortalCloud || null; }
  function fmtSyncTime() {
    try {
      const t = window.PortalCloud ? window.PortalCloud.lastSync() : 0;
      if (!t) return '';
      return new Intl.DateTimeFormat('ar', { hour: '2-digit', minute: '2-digit' }).format(new Date(t));
    } catch (e) { return ''; }
  }
  function updateAccountRow() {
    const name = $('menu-account-name');
    const sub = $('menu-account-sub');
    const av = $('menu-avatar');
    if (!name || !sub) return;
    const C = cloud();
    const acc = (C && C.account) ? C.account() : null;
    const setAvatar = (url, fallbackText) => {
      if (!av) return;
      if (url) {
        av.classList.add('avatar-default');
        av.style.backgroundImage = 'url("' + url.replace(/"/g, '%22') + '"),url("assets/avatar-default.svg")';
        av.style.backgroundSize = 'cover';
        av.style.backgroundPosition = 'center';
        av.textContent = '';
      } else {
        av.classList.remove('avatar-default');
        av.style.backgroundImage = '';
        av.textContent = fallbackText;
      }
    };
    if (acc) {
      name.textContent = acc.name || acc.handle;
      // the picture the account holder picked, not just the first letter
      setAvatar(acc.avatar || '', (String(acc.name || acc.handle).trim()[0] || '؟'));
      if (!navigator.onLine) sub.textContent = 'أوفلاين — تُزامن عند الاتصال';
      else {
        const t = fmtSyncTime();
        sub.textContent = '@' + acc.handle + (t ? ' · مزامن ' + t : '');
      }
      updateAdminFlagsUI();
      icons();
      return;
    }
    if (!C || !C.linked()) {
      name.textContent = 'زائر — بدون حساب';
      sub.textContent = 'ادخل باسمك لتُحفظ بياناتك وتظهر في الدوري';
      setAvatar('', 'ز');
      updateAdminFlagsUI();
      icons();
      return;
    }
    const who = (C.displayName && C.displayName()) || S.cloudName || 'لاعب';
    name.textContent = who;
    let photo = '';
    try { photo = (C.avatarUrl && C.avatarUrl()) || ''; } catch (e) {}
    setAvatar(photo, (String(who).trim()[0] || '؟'));
    if (!navigator.onLine) sub.textContent = 'أوفلاين — تُزامن عند الاتصال';
    else {
      const t = fmtSyncTime();
      sub.textContent = t ? 'مزامن ✓ ' + t : 'مزامن ✓';
    }
    icons();
  }
  window.PortalCloudUI = function (res) {
    try {
      loadSaved();
      updateSavedBadge();
      updateMenuCounts();
      updateAccountRow();
      if (location.hash === '#/stats' || location.hash === '#/stats/') renderStats();
      if (location.hash === '#/saved' || location.hash === '#/saved/') renderSaved();
      if (res && (res.action === 'uploaded-new' || res.action === 'merged-uploaded')) {
        toast('تمت مزامنة النتائج تلقائياً ✓', 'success');
      }
    } catch (e) {}
  };

  async function handleAccountTap() {
    // picking a drawer item must dismiss the drawer itself, otherwise its overlay
    // keeps intercepting taps behind the sheet that opens next
    closeDrawers();
    const C = cloud();
    const acc = (C && C.account) ? C.account() : null;
    if (!acc) { openLoginModal(); return; }
    // signed in: the account opens as its own page
    S.accountReturn = (location.hash && location.hash !== '#/account') ? location.hash : '#/';
    goHash('#/account');
  }

  // the account page
  function renderAccount() {
    const C = cloud();
    const acc = (C && C.account) ? C.account() : null;
    if (!acc) { openLoginModal(); return; }
    $('account-body').textContent = '@' + acc.handle + (navigator.onLine ? '' : ' · غير متصل');
    if (window.PortalAccountUI && window.PortalAccountUI.render) {
      window.PortalAccountUI.render(acc);
    }
    renderProfileEditor(acc);
    $('account-link').classList.remove('hidden');
    $('account-logout').classList.remove('hidden');
    $('account-delete').classList.remove('hidden');
    // a device that only linked (no PIN here) cannot read or write the
    // encrypted personal data yet
    const hasPin = !!(C && C.pinOnDevice && C.pinOnDevice());
    $('account-unlock').classList.toggle('hidden', hasPin);
    $('account-open-bot').classList.add('hidden');
    $('account-sync-now').classList.remove('hidden');
    updateAdminFlagsUI();
    icons();
  }

  const AVATARS = [
    'person-01', 'person-02', 'person-03', 'person-04', 'person-05',
    'person-06', 'person-07', 'person-08', 'person-09', 'person-10',
    'person-11', 'person-12', 'person-13', 'person-14', 'person-15',
    'person-16', 'person-17', 'person-18', 'person-19', 'person-20',
    'person-21', 'person-22', 'person-23', 'person-24', 'person-25',
  ];

  function renderProfileEditor(acc) {
    const box = $('account-profile');
    if (!box) return;
    box.classList.remove('hidden');
    $('profile-name').value = acc.name || '';
    $('profile-handle').textContent = '@' + acc.handle;
    try { $('profile-pin').value = localStorage.getItem('portal_pin_v1') || ''; } catch (e) {}
    // the new-PIN fields are always empty when the page opens
    if ($('pin-new')) $('pin-new').value = '';
    if ($('pin-new2')) $('pin-new2').value = '';
    const grid = $('avatar-grid');
    grid.innerHTML = '';
    // one row at a time: the picker opens compact and «إظهار المزيد» expands it
    grid.classList.add('collapsed');
    const moreBtn = $('avatar-more');
    if (moreBtn) {
      moreBtn.setAttribute('aria-expanded', 'false');
      if ($('avatar-more-label')) $('avatar-more-label').textContent = 'إظهار المزيد';
      const mi = $('avatar-more-icon');
      if (mi) mi.setAttribute('data-lucide', 'chevron-down');
    }
    const current = acc.avatar || '';

    // «بدون صورة» is a tile of its own, not a chip on the edge
    const noneBtn = document.createElement('button');
    noneBtn.type = 'button';
    noneBtn.id = 'avatar-none';
    noneBtn.className = 'avatar-choice avatar-none-choice' + (current ? '' : ' selected');
    noneBtn.setAttribute('aria-label', 'بدون صورة');
    noneBtn.setAttribute('aria-pressed', current ? 'false' : 'true');
    noneBtn.innerHTML = '<i data-lucide="user-x"></i><span class="avatar-check" aria-hidden="true">' +
      '<i data-lucide="check"></i></span>';
    grid.appendChild(noneBtn);

    AVATARS.forEach((name) => {
      const src = 'assets/avatars/' + name + '.png';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'avatar-choice' + (current === src ? ' selected' : '');
      b.setAttribute('aria-label', 'صورة ' + name);
      b.setAttribute('aria-pressed', current === src ? 'true' : 'false');
      b.innerHTML = '<img src="' + src + '" alt=""><span class="avatar-check" aria-hidden="true">' +
        '<i data-lucide="check"></i></span>';
      b.addEventListener('click', () => {
        grid.querySelectorAll('.avatar-choice').forEach((x) => {
          x.classList.remove('selected');
          x.setAttribute('aria-pressed', 'false');
        });
        b.classList.add('selected');
        b.setAttribute('aria-pressed', 'true');
        noneBtn.classList.remove('selected');
        noneBtn.setAttribute('aria-pressed', 'false');
        box.dataset.avatar = src;
        paintAvatarPreview(src);
      });
      grid.appendChild(b);
    });
    noneBtn.onclick = () => {
      grid.querySelectorAll('.avatar-choice').forEach((x) => {
        x.classList.remove('selected');
        x.setAttribute('aria-pressed', 'false');
      });
      noneBtn.classList.add('selected');
      noneBtn.setAttribute('aria-pressed', 'true');
      box.dataset.avatar = '';
      paintAvatarPreview('');
    };
    box.dataset.avatar = current;
    paintAvatarPreview(current);
    icons();
  }

  // the account sheet header shows the picture that is currently picked
  function paintAvatarPreview(src) {
    const box = $('account-avatar-preview');
    if (!box) return;
    if (src) {
      box.classList.add('has-avatar');
      const img = document.createElement('img');
      img.src = escapeHtml(src);
      img.alt = '';
      img.onerror = () => { box.classList.remove('has-avatar'); box.innerHTML = '<i data-lucide="user-round"></i>'; icons(); };
      box.innerHTML = '';
      box.appendChild(img);
    } else {
      box.classList.remove('has-avatar');
      box.innerHTML = '<i data-lucide="user-round"></i>';
    }
    icons();
  }

  async function saveProfile() {
    const C = cloud();
    const box = $('account-profile');
    if (!C || !C.updateProfile) return;
    const name = ($('profile-name').value || '').trim();
    if (!name) { toast('اكتب اسمك', 'error'); return; }
    const avatar = box.dataset.avatar || '';
    const pin = ($('profile-pin').value || '').replace(/\D/g, '');
    if (pin.length !== 4) { toast('أدخل رمزك (4 أرقام) لتأكيد التعديل', 'error'); return; }
    try {
      await C.updateProfile(name, avatar, pin);
      updateAccountRow();
      S.leagueRows = null; S.leagueStamp = 0;
      try { await window.PortalLeague.syncWeek(); } catch (e) { dbg('league sync failed:', (e && e.message) || e); }
      renderLeague();
      toast('تم حفظ الملف', 'success');
    } catch (e) {
      const msg = String((e && e.message) || '');
      if (msg.indexOf('too_many_attempts') >= 0) toast('محاولات كثيرة — حاول بعد قليل', 'error');
      else if (msg.indexOf('bad_pin') >= 0) toast('الرمز غير صحيح', 'error');
      else if (msg.indexOf('pin') >= 0) toast('أعد تسجيل الدخول لتعديل الملف', 'error');
      else toast('تعذر الحفظ', 'error');
    }
  }

  async function changePin() {
    const C = cloud();
    if (!C || !C.changePin) return;
    const cur = ($('profile-pin').value || '').replace(/\D/g, '');
    const next = ($('pin-new').value || '').replace(/\D/g, '');
    const again = ($('pin-new2').value || '').replace(/\D/g, '');
    if (cur.length !== 4) { toast('اكتب رمزك الحالي (4 أرقام)', 'error'); return; }
    if (next.length !== 4) { toast('الرمز الجديد 4 أرقام', 'error'); return; }
    if (next !== again) { toast('تأكيد الرمز ما مطابق', 'error'); return; }
    if (next === cur) { toast('الرمز الجديد نفس القديم', 'error'); return; }
    const btn = $('pin-change');
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'جارٍ التغيير…';
    try {
      await C.changePin(cur, next);
      $('pin-new').value = '';
      $('pin-new2').value = '';
      $('profile-pin').value = next;
      toast('تم تغيير الرمز — استعمله من هسه', 'success');
    } catch (e) {
      const msg = String((e && e.message) || '');
      if (msg.indexOf('too_many_attempts') >= 0) toast('محاولات كثيرة — حاول بعد قليل', 'error');
      else if (msg.indexOf('bad_pin') >= 0) toast('الرمز الحالي غير صحيح', 'error');
      else if (msg.indexOf('same_pin') >= 0) toast('الرمز الجديد نفس القديم', 'error');
      else toast('تعذر تغيير الرمز', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  // ---------------- handle accounts (no email / password) ----------------
  function loginError(msg) {
    const el = $('login-error');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }

  function openLoginModal() {
    loginError('');
    setLoginMode('create');
    $('login-modal').classList.remove('hidden');
    $('login-modal').setAttribute('aria-hidden', 'false');
    setTimeout(() => { try { $('login-name').focus(); } catch (e) {} }, 120);
    icons();
  }

  // two shapes: a new account (name + handle + PIN) and a saved one (handle + PIN)
  let loginMode = 'create';
  function setLoginMode(mode) {
    loginMode = mode === 'login' ? 'login' : 'create';
    const creating = loginMode === 'create';
    $('login-title').textContent = creating ? 'ادخل باسمك' : 'ادخل بحسابك';
    const sub = document.querySelector('#login-modal .auth-sub');
    if (sub) {
      sub.textContent = creating
        ? 'معرّفك هو حسابك — بدون إيميل ولا كلمة مرور. نفس المعرّف على أي جهاز يفتح نفس بياناتك.'
        : 'اكتب اسم المستخدم والرمز فقط — بدون اسم جديد.';
    }
    $('login-name-group').classList.toggle('hidden', !creating);
    $('login-submit').textContent = creating ? 'دخول أو إنشاء' : 'دخول';
    $('login-mode').textContent = creating
      ? 'عندي حساب محفوظ — دخول بالمعرّف والرمز'
      : 'حساب جديد؟ أنشئ واحد';
    loginError('');
    icons();
  }

  function closeLoginModal() {
    $('login-modal').classList.add('hidden');
    $('login-modal').setAttribute('aria-hidden', 'true');
  }

  async function submitLogin() {
    const C = cloud();
    const creating = loginMode === 'create';
    const name = ($('login-name').value || '').trim();
    const handle = C && C.normalizeHandle ? C.normalizeHandle($('login-handle').value) : ($('login-handle').value || '').trim();
    const pin = ($('login-pin').value || '').replace(/\D/g, '');
    if (creating && !name) { loginError('اكتب اسمك أولاً'); return; }
    if (handle.length < 3) { loginError('اسم المستخدم 3 أحرف على الأقل (a-z 0-9 _)'); return; }
    if (pin.length !== 4) { loginError('رمز الدخول 4 أرقام'); return; }
    const btn = $('login-submit');
    btn.disabled = true;
    btn.textContent = 'جارٍ الدخول…';
    try {
      const who = await C.login(handle, pin, name);
      closeLoginModal();
      toast('أهلاً ' + ((who && who.name) || name || handle), 'success');
      // an account switch clears the previous account's data: re-read it, then
      // let the pull bring this account's own copy
      try { loadSaved(); } catch (e) {}
      updateAccountRow();
      // a fresh identity must not read the previous board cache
      S.leagueRows = null; S.leagueMe = null; S.leagueStamp = 0;
      try { await C.pullOrPush(); } catch (e) {
        dbg('sync failed:', (e && e.message) || e);
        toast(C.syncErrorMessage ? C.syncErrorMessage(e) : 'تعذرت مزامنة بيانات الحساب.', 'error');
      }
      try { if (window.PortalLeague) await window.PortalLeague.syncWeek(); } catch (e) { dbg('league sync failed:', (e && e.message) || e); }
      renderLeague();
      try { loadSaved(); } catch (e) {}
      renderCatalog();
      if (location.hash === '#/saved' || location.hash === '#/saved/') renderSaved();
      if (location.hash === '#/stats' || location.hash === '#/stats/') renderStats();
      updateSavedBadge(); updateMenuCounts();
    } catch (e) {
      const msg = String((e && e.message) || '');
      if (msg.indexOf('bad_pin') >= 0) loginError('الرمز غير صحيح لهذا المستخدم');
      else if (msg.indexOf('too_many_attempts') >= 0) {
        const mins = Number(String(msg).split(':')[1] || 5);
        loginError('محاولات كثيرة — الحساب مقفل مؤقتاً. حاول بعد ' + mins + ' دقيقة');
      }
      else if (msg.indexOf('handle-short') >= 0) loginError('اسم المستخدم قصير');
      else if (msg.indexOf('pin-format') >= 0) loginError('رمز الدخول 4 أرقام');
      else loginError('تعذر الدخول — تحقق من الاتصال');
    } finally {
      btn.disabled = false;
      btn.textContent = 'دخول';
    }
  }

  // ---------------- link another device (code + number matching) ----------------
  let linkPoll = null;
  let linkMode = 'generate';

  function stopLinkPoll() {
    if (linkPoll) { clearInterval(linkPoll); linkPoll = null; }
  }

  async function generateLinkCode() {
    const C = cloud();
    if (!C || !C.login) return;
    // asking for a link is an explicit sign-in: the "I signed out" guard that
    // stops background polls from resurrecting a session must not block it
    try { localStorage.removeItem('portal_signed_out_v1'); } catch (e) {}
    const startedAt = Date.now();
    const code = String(Math.floor(100000 + Math.random() * 900000));   // six digits
    $('link-title').textContent = 'ربط هذا الجهاز';
    $('link-close').textContent = 'إلغاء الربط';
    $('link-generate').classList.remove('hidden');
    $('link-approve').classList.add('hidden');
    $('link-code').textContent = code;
    renderLinkQr(code);
    $('link-wait').textContent = 'بانتظار التأكيد من الجهاز الآخر…';
    $('link-modal').classList.remove('hidden');
    $('link-modal').setAttribute('aria-hidden', 'false');
    try {
      const sb = await sbRaw();
      await sb.rpc('link_new', { p_code: code });
    } catch (e) { /* audit-ignore: the link poll retries */ }
    stopLinkPoll();
    linkPoll = setInterval(async () => {
      // never resurrect a session after the sheet was closed or the user signed out
      if (!document.querySelector('#link-modal') || document.querySelector('#link-modal').classList.contains('hidden')) {
        stopLinkPoll();
        return;
      }
      try {
        const sb = await sbRaw();
        const r = await sb.rpc('link_status', { p_code: code });
        const row = (Array.isArray(r.data) ? r.data[0] : r.data) || null;
        if (row && row.approved && row.handle) {
          stopLinkPoll();
          C.adopt({ id: row.user_id, handle: row.handle, name: row.name, avatar: row.avatar || '' });
          $('link-wait').textContent = 'تم الربط ✓';
          closeLinkModal();
          updateAccountRow();
          toast('تم ربط هذا الجهاز', 'success');
          S.leagueRows = null; S.leagueMe = null; S.leagueStamp = 0;
          try { loadSaved(); } catch (e) {}
          let sync = { action: '' };
           try { sync = await C.pullOrPush(); } catch (e) {
             dbg('sync failed:', (e && e.message) || e);
             toast(C.syncErrorMessage ? C.syncErrorMessage(e) : 'تعذرت مزامنة بيانات الحساب.', 'error');
           }
          // the merge just replaced the local copy: re-read it before any screen
          // renders, otherwise the new device shows stale/empty stats until a reload
          try { loadSaved(); } catch (e) {}
          if (location.hash === '#/stats' || location.hash === '#/stats/') renderStats();
          if (location.hash === '#/saved' || location.hash === '#/saved/') renderSaved();
          updateSavedBadge(); updateMenuCounts(); updateAccountRow();
          try { if (window.PortalLeague) await window.PortalLeague.syncWeek(); } catch (e) { dbg('league sync failed:', (e && e.message) || e); }
          renderLeague();
          // the account's saved questions and history are encrypted with the PIN;
          // a freshly linked device has none, so say what to do instead of
          // looking like the data vanished
          if (sync && sync.action === 'needs-pin') {
            toast('تم الربط — اضغط «تفعيل المزامنة هنا» وأدخل رمزك لتنزيل بياناتك', 'success');
            goHash('#/account');
          }
          return;
        }
        // approved, but the approving account has no server row: saying nothing
        // would leave this device spinning on the QR for ever
        if (row && row.approved) {
          stopLinkPoll();
          $('link-wait').textContent = 'الحساب على الجهاز الآخر غير مكتمل — سجّل الدخول عليه مرة، ثم أعد المحاولة.';
          return;
        }
        // the code lives ten minutes; after that there is nothing left to wait for
        if (Date.now() - startedAt > 10 * 60 * 1000) {
          stopLinkPoll();
          $('link-wait').textContent = 'انتهى وقت الرمز — أغلق وأعد المحاولة.';
        }
      } catch (e) { /* audit-ignore: probe only */ }
    }, 3000);
  }

  function renderLinkQr(code) {
    const box = $('link-qr');
    if (!box) return;
    box.innerHTML = '';
    try {
      if (typeof qrcode !== 'function') return;
      const url = location.origin + location.pathname + '#/link?code=' + code;
      const qr = qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 1, scalable: true });
    } catch (e) {}
  }

  function openLinkApprove() {
    const C = cloud();
    const acc = (C && C.account) ? C.account() : null;
    if (!acc) { openLoginModal(); return; }
    $('link-title').textContent = 'ربط جهاز آخر';
    $('link-close').textContent = 'إغلاق';
    $('link-generate').classList.add('hidden');
    $('link-approve').classList.remove('hidden');
    let pre = '';
    try {
      // the code is six digits — a \d{4} match used to hand the field only the
      // first four and every scan ended in a mismatch
      const m = location.hash.match(/code=(\d{6})/);
      if (m) pre = m[1];
    } catch (e) {}
    $('link-code-input').value = pre;
    $('link-modal').classList.remove('hidden');
    $('link-modal').setAttribute('aria-hidden', 'false');
    setTimeout(() => { try { $('link-code-input').focus(); } catch (e) {} }, 120);
  }

  let scanStream = null;
  let scanTimer = null;

  function stopScan() {
    if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
    if (scanStream) {
      try { scanStream.getTracks().forEach((t) => t.stop()); } catch (e) {}
      scanStream = null;
    }
    const v = $('link-video');
    if (v) { v.classList.add('hidden'); try { v.srcObject = null; } catch (e) {} }
  }

  async function startScan() {
    const v = $('link-video');
    if (!v) return;
    if (!('BarcodeDetector' in window)) {
      toast('متصفحك ما يدعم المسح — اكتب الأرقام الظاهرة على الجهاز', 'error');
      return;
    }
    try {
      scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      v.srcObject = scanStream;
      v.classList.remove('hidden');
      await v.play().catch(() => {});
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      scanTimer = setInterval(async () => {
        try {
          const codes = await detector.detect(v);
          if (!codes || !codes.length) return;
          const raw = codes[0].rawValue || '';
          const m = raw.match(/code=(\d{6})/) || raw.match(/(\d{6})/);
          if (!m) return;
          $('link-code-input').value = m[1];
          stopScan();
          toast('انقر «نعم، اربط الجهاز» للتأكيد', 'success');
        } catch (e) { /* audit-ignore: probe only */ }
      }, 700);
    } catch (e) {
      toast('تعذر فتح الكاميرا — اكتب الأرقام', 'error');
      stopScan();
    }
  }

  async function approveLinkCode() {
    const C = cloud();
    const acc = (C && C.account) ? C.account() : null;
    if (!acc) { openLoginModal(); return; }
    const code = ($('link-code-input').value || '').replace(/\D/g, '').slice(0, 6);
    if (code.length !== 6 && code.length !== 4) { toast('اكتب الرمز المكوّن من 6 أرقام', 'error'); return; }
    try {
      const sb = await sbRaw();
      const r = await sb.rpc('link_approve', { p_code: code, p_user: acc.id });
      const okRow = Array.isArray(r.data) ? r.data[0] : r.data;
      if (r.error || okRow === false) { toast('الرمز غير صحيح أو انتهت مهلته', 'error'); return; }
      closeLinkModal();
      toast('تم ربط الجهاز الآخر ✓', 'success');
    } catch (e) { toast('تعذر الربط', 'error'); }
  }

  function closeLinkModal() {
    stopLinkPoll();
    stopScan();
    $('link-modal').classList.add('hidden');
    $('link-modal').setAttribute('aria-hidden', 'true');
  }

  async function sbRaw() {
    const C = cloud();
    // cloud.js keeps its own client; reuse it through a tiny bridge
    return C.sb();
  }

  async function initTelegram() {
    const C = cloud();
    const L = window.PortalLog;
    try { if (L) L.info('tg', 'init src=' + (C && C.identitySource ? C.identitySource() : 'none') + ' store=' + (C && C.storeName ? C.storeName() : '?')); } catch (e) {}
    if (!C) { try { if (L) L.warn('tg', 'no PortalCloud'); } catch (e) {} return; }
    try {
      if (typeof C.integrate === 'function') C.integrate();
    } catch (e) { try { if (L) L.warn('tg', 'integrate failed: ' + e.message); } catch (e2) {} }
    if (!C.linked()) {
      try { if (L) L.info('tg', 'not linked (guest)'); } catch (e) {}
      updateAccountRow();
      return;
    }
    try {
      const me = await C.accountInfo();
      S.cloudName = (me && (me.name || me.username)) || S.cloudName || null;
      try { if (L) L.info('tg', 'linked ' + (me && (me.username || me.id)) + ' store=' + C.storeName()); } catch (e) {}
    } catch (e) { try { if (L) L.warn('tg', 'accountInfo failed: ' + e.message); } catch (e2) {} }
    updateAccountRow();
    try {
      const r = await C.pullOrPush();
      try { if (L) L.info('tg', 'sync=' + (r && r.action)); } catch (e) {}
      renderCatalog();
      if (location.hash === '#/saved' || location.hash === '#/saved/') renderSaved();
      if (location.hash === '#/stats' || location.hash === '#/stats/') renderStats();
      updateSavedBadge(); updateMenuCounts(); updateAccountRow();
      icons();
      if (r && r.action === 'needs-pin') toast('بياناتك محمية — أدخل رمز الدخول على هذا الجهاز لتفعيل المزامنة', 'info');
      else if (r && r.action === 'downloaded') toast('تمت المزامنة من حساب تليجرام ✓');
    } catch (e) {
      try { if (L) L.warn('tg', 'sync failed: ' + ((e && e.message) || e)); } catch (e2) {}
      toast(C.syncErrorMessage ? C.syncErrorMessage(e) : 'تعذرت المزامنة الأولى — سيُحاوَل تلقائياً');
    }
  }
  // ---------------- weekly league (delegated to js/league_ui.js) ----------------
  let _leagueUI = null;
  function getLeagueUI() {
    if (!_leagueUI && window.PortalLeagueUI && window.PortalLeagueUI.create) {
      _leagueUI = window.PortalLeagueUI.create({
        S, $, escapeHtml, accuracyOf, ansCount, icons, openDrawer, toast, dbg
      });
    }
    return _leagueUI;
  }
  function scopeRows(rows, subjectId) { const ui = getLeagueUI(); return ui ? ui.scopeRows(rows, subjectId) : (rows || []); }
  function renderLeague() { const ui = getLeagueUI(); if (ui) return ui.renderLeague(); }
  function shareMyRank() { const ui = getLeagueUI(); if (ui) return ui.shareMyRank(); }
  window.getLeagueUI = getLeagueUI;

  // ---------------- 1v1 VS Mode (delegated to js/vs_ui.js) ----------------
  let _vsUI = null;
  function getVsUI() {
    if (!_vsUI && window.PortalVsUI && window.PortalVsUI.create) {
      _vsUI = window.PortalVsUI.create({
        S, $, escapeHtml, richHtml, stemPair, optsPair, qLetters, icons, toast, showToast: toast, goHash,
        forceVsNav: forceVsNav,
        startReviewPractice,
        ensureBank: ensureBank, toggleSavedKey: toggleSavedKey, saveKeyOf: saveKeyOf, updateSavedBadge: updateSavedBadge
      });
    }
    return _vsUI;
  }
  function renderVs(hash) { const ui = getVsUI(); if (ui) return ui.renderVs(hash); }

  // a phone sheet should also close by pulling it down, not only by the ✕
  function swipeToClose(overlayId, close) {
    const ov = $(overlayId);
    if (!ov) return;
    const card = ov.querySelector('.modal-card');
    if (!card) return;
    let startY = 0;
    let dy = 0;
    let tracking = false;
    const reset = (animate) => {
      card.style.transition = animate ? 'transform .18s ease, opacity .18s ease' : 'none';
      card.style.transform = '';
      card.style.opacity = '';
      ov.style.opacity = '';
    };
    ov.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || card.scrollTop > 0) return;
      startY = e.touches[0].clientY;
      dy = 0;
      tracking = true;
      card.style.transition = 'none';
    }, { passive: true });
    ov.addEventListener('touchmove', (e) => {
      if (!tracking) return;
      dy = e.touches[0].clientY - startY;
      if (dy <= 0) { reset(false); return; }
      if (dy > 8 && e.cancelable) e.preventDefault();
      card.style.transform = 'translateY(' + dy + 'px)';
      ov.style.opacity = String(Math.max(0.35, 1 - dy / 380));
    }, { passive: false });
    ov.addEventListener('touchend', () => {
      if (!tracking) return;
      tracking = false;
      if (dy > 90) {
        reset(true);
        close();
      } else {
        reset(true);
      }
      dy = 0;
    }, { passive: true });
    ov.addEventListener('touchcancel', () => { tracking = false; dy = 0; reset(true); }, { passive: true });
  }

  function closeLoginSheet() {
    closeLoginModal();
    closeDrawers();
  }

  // ---------------- wire up ----------------
  function bind() {
    function bindClick(id, fn) { const el = $(id); if (el) el.addEventListener('click', fn); }
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        try { const vsui = getVsUI(); if (vsui && vsui.handleEscape && vsui.handleEscape()) return; } catch (e2) {}
        if (!$('leave-modal').classList.contains('hidden')) { hideLeaveModal(); return; }
        if (!$('tour-overlay').classList.contains('hidden')) return; // tour has its own skip
        if (closeOpenModals()) return;
        closeDrawers();
        return;
      }
    });
    window.addEventListener('hashchange', onHashChange);
    // a refresh, a swipe-down on the page or the system killing the tab: keep
    // the running quiz on disk so the next boot can put the student back in it
    window.addEventListener('pagehide', () => {
      saveSessionSnapshot();
      try { const vsui = getVsUI(); if (vsui && vsui.onPageHide) vsui.onPageHide(); } catch (e) {}
    });
    document.addEventListener('visibilitychange', () => {
      const hidden = document.visibilityState === 'hidden';
      try { const vsui = getVsUI(); if (vsui && vsui.onVisibilityChange) vsui.onVisibilityChange(hidden); } catch (e) {}
      if (document.visibilityState === 'hidden') {
        saveSessionSnapshot();
      } else if (document.visibilityState === 'visible') {
        try {
          const C = cloud();
          if (navigator.onLine && C && C.linked && C.linked()) {
            if (C.needsSync && C.needsSync()) C.scheduleAutoSync('visibility', { delayMs: 800, retries: 2 });
          }
        } catch (e) {}
      }
    });
    window.addEventListener('focus', () => {
      try {
        const C = cloud();
        if (navigator.onLine && C && C.linked && C.linked()) {
          if (C.needsSync && C.needsSync()) C.scheduleAutoSync('focus', { delayMs: 1000, retries: 2 });
        }
      } catch (e) {}
    });
    // No native beforeunload dialog: the browser renders it in its own language
    // and cannot be styled. Leaving the app is guarded by the Arabic modal above,
    // and Telegram's own close confirmation when the mini app is closed.
    // In-app navigation goes through the leave guard.
    document.addEventListener('click', (e) => {
      const a = e.target && e.target.closest ? e.target.closest('a[href^="#/"]') : null;
      if (!a) return;
      e.preventDefault();
      closeDrawers();
      goHash(a.getAttribute('href'));
    });
    $('leave-stay').addEventListener('click', hideLeaveModal);
    const shareClose = $('share-close');
    if (shareClose) shareClose.addEventListener('click', () => {
      $('share-modal').classList.add('hidden');
      $('share-modal').setAttribute('aria-hidden', 'true');
    });
    $('leave-go').addEventListener('click', () => {
      if (leaveIntent === 'finish') {
        hideLeaveModal();
        closeDrawers();
        finishQuiz();
        return;
      }
      // leaving an unfinished quiz: stop its clock, or it keeps ticking in the
      // background for the rest of the session (a real zombie timer)
      try {
        if (S.session && S.session.timerId) { clearInterval(S.session.timerId); S.session.timerId = null; }
        if (S.session) S.session.pauseStart = null;
      } catch (e) {}
      const target = navPending || '';
      S.session = null;
      clearSessionSnapshot();
      hideLeaveModal();
      if (location.hash === target) route();
      else location.hash = target;
    });
    window.addEventListener('resize', () => {
      if (tourIdx < 0 || tourIdx >= TOUR_STEPS.length) return;
      if (TOUR_STEPS[tourIdx].go) return;
      tourShow(tourIdx);
    });
    $('btn-retry-load').addEventListener('click', () => location.reload());
    $('btn-back-home').addEventListener('click', () => goHash(''));
    $('btn-start-quiz').addEventListener('click', beginAnswering);
    $('btn-next').addEventListener('click', nextQuestion);
    $('btn-exit').addEventListener('click', () => goHash(''));
    document.querySelectorAll('.btn-menu').forEach((b) => b.addEventListener('click', openMenu));
    $('btn-close-menu').addEventListener('click', closeDrawers);
    const saveBtn = $('btn-save-question');
    if (saveBtn) saveBtn.addEventListener('click', toggleSaveCurrent);
    const flagBtn = $('btn-flag-question');
    if (flagBtn) flagBtn.addEventListener('click', openFlagModal);
    bindClick('btn-close-flag', closeFlagModal);
    bindClick('btn-save-flag', saveCurrentFlag);
    bindClick('btn-delete-flag', deleteCurrentFlag);
    const flagModal = $('flag-modal');
    if (flagModal) {
      flagModal.addEventListener('click', (e) => {
        if (e.target === flagModal) closeFlagModal();
      });
    }
    const tagChips = document.querySelectorAll('#flag-tags-grid .flag-tag-chip');
    tagChips.forEach(chip => {
      chip.addEventListener('click', () => {
        tagChips.forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
      });
    });
    $('menu-tour').addEventListener('click', () => { closeDrawers(); tourShow(0); });
    const dbgBtn = $('menu-debug');
    if (dbgBtn) dbgBtn.addEventListener('click', () => {
      closeDrawers();
      try { if (window.PortalLog) window.PortalLog.restore(); } catch (e) {}
      const m = $('debug-modal');
      const log = $('debug-modal-log');
      if (log && window.PortalLog) log.textContent = window.PortalLog.snapshot();
      if (m) { m.classList.remove('hidden'); m.setAttribute('aria-hidden', 'false'); }
      icons();
    });
    $('debug-close').addEventListener('click', () => {
      const m = $('debug-modal');
      if (m) { m.classList.add('hidden'); m.setAttribute('aria-hidden', 'true'); }
    });
    $('debug-clear').addEventListener('click', () => {
      try { if (window.PortalLog) window.PortalLog.clear(); } catch (e) {}
      const log = $('debug-modal-log');
      if (log) log.textContent = '(فُرغ السجل)';
    });
    $('debug-copy').addEventListener('click', async () => {
      try {
        const txt = window.PortalLog ? window.PortalLog.snapshot() : '';
        if (navigator.clipboard) { await navigator.clipboard.writeText(txt); toast('نُسخ السجل'); }
        else { const log = $('debug-modal-log'); if (log) { log.textContent = txt; toast('انسخ يدوياً من النص'); } }
      } catch (e) { toast('تعذر النسخ'); }
    });
    $('menu-install').addEventListener('click', installApp);
    // ---- handle accounts: login, account sheet, device linking ----
    bindClick('login-submit', submitLogin);
    bindClick('login-close', () => { closeLoginModal(); closeDrawers(); });
    bindClick('login-skip', () => { closeLoginModal(); toast('تستخدم الآن بدون حساب'); });
    bindClick('login-link-device', () => { closeLoginModal(); generateLinkCode(); });
    bindClick('login-mode', () => { setLoginMode(loginMode === 'create' ? 'login' : 'create'); });
    swipeToClose('login-modal', closeLoginSheet);
    swipeToClose('link-modal', closeLinkModal);
    bindClick('account-link', () => { openLinkApprove(); });
    bindClick('player-close', () => { closeDrawers(); });
    // the league card offers the way in instead of naming a bot that no longer exists
    const leagueMe = $('league-me');
    if (leagueMe) {
      leagueMe.addEventListener('click', (e) => {
        const join = e.target && e.target.closest ? e.target.closest('[data-action="join"]') : null;
        if (!join) return;
        openLoginModal();
      });
    }
    bindClick('account-logout', async () => {
      // leaving an account is not a one-tap action on a shared device
      const C = cloud();
      const linkable = C && C.account && C.account();
      const flags = window.PortalAdminFlags;
      const pendingFlags = flags && flags.isAdmin() ? flags.pendingCount() : 0;
      const logoutPrompt = 'تسجيل الخروج؟\n\n• المزامنة تتوقف على هذا الجهاز\n• محفوظاتك وسجلك تنمسح من هذا الجهاز — وتبقى بحسابك\n• رمزك ينمسح، فتحتاجه لتسجيل الدخول مرة ثانية' +
        (pendingFlags ? '\n• توجد ملاحظات تدقيق تنتظر المزامنة' : '');
      if (!confirm(logoutPrompt)) return;
      if (linkable && C.pinOnDevice && !C.pinOnDevice() && C.needsSync && C.needsSync()) {
        toast('أدخل رمز الدخول لمزامنة التغييرات قبل تسجيل الخروج.', 'error');
        return;
      }
      if (linkable && C.pinOnDevice && C.pinOnDevice()) {
        if (navigator.onLine) {
          if (pendingFlags && flags.syncPending) {
            try {
              await flags.syncPending();
            } catch (e) {
              toast('تعذرت مزامنة ملاحظات التدقيق؛ بقيت محفوظة على هذا الجهاز.', 'error');
              return;
            }
          }
          // last chance to keep what this device added while it was offline
          try {
            const result = await C.pullOrPush();
            if ((result && (result.action === 'needs-pin' || result.action === 'local-only')) ||
                (C.needsSync && C.needsSync())) {
              toast('لم تكتمل المزامنة؛ بقيت بياناتك على الجهاز.', 'error');
              return;
            }
          } catch (e) {
            dbg('logout sync failed:', (e && e.message) || e);
            toast('تعذرت المزامنة؛ بقيت بياناتك على الجهاز.', 'error');
            return;
          }
        } else if (!confirm('لا يوجد اتصال — ستبقى ملاحظات التدقيق غير المزامنة على هذا الجهاز، وقد تُفقد بياناتك الشخصية غير المتزامنة. هل تتابع؟')) {
          return;
        }
      }
      stopLinkPoll();
      if (C && C.signOut) C.signOut();
      if (C && C.clearPersonal) C.clearPersonal();
      try { loadSaved(); } catch (e) {}
      S.leagueRows = null; S.leagueMe = null; S.leagueStamp = 0;
      updateAccountRow();
      updateSavedBadge(); updateMenuCounts();
      goHash('#/');
      renderCatalog();
      toast('تم تسجيل الخروج — بياناتك محفوظة بحسابك', 'success');
    });
    bindClick('account-delete', async () => {
      const C = cloud();
      if (!C || !C.deleteAccount) return;
      if (!confirm('سيُحذف حسابك نهائياً: بياناتك المحفوظة، سجلك، ومكانك في الدوري. تكمل؟')) return;
      const pin = prompt('أدخل رمز الدخول (4 أرقام) لتأكيد الحذف:');
      if (!pin) return;
      try {
        await C.deleteAccount(pin);
        updateAccountRow();
        goHash('#/');
        toast('تم حذف الحساب — نراك', 'success');
      } catch (e) {
        const msg = String((e && e.message) || '');
        if (msg.indexOf('too_many_attempts') >= 0) toast('محاولات كثيرة — حاول بعد قليل', 'error');
        else if (msg.indexOf('bad_pin') >= 0) toast('الرمز غير صحيح', 'error');
        else toast('تعذر الحذف — تحقق من الاتصال', 'error');
      }
    });
    bindClick('account-unlock', async () => {
      const C = cloud();
      const acc = C && C.account ? C.account() : null;
      if (!acc) return;
      const pin = prompt('أدخل رمز الدخول (4 أرقام) لتفعيل المزامنة على هذا الجهاز:');
      if (!pin) return;
      try {
        await C.login(acc.handle, pin, acc.name);
        const r = await C.pullOrPush();
        try { loadSaved(); } catch (e) {}
        if (location.hash === '#/stats' || location.hash === '#/stats/') renderStats();
        if (location.hash === '#/saved' || location.hash === '#/saved/') renderSaved();
        updateSavedBadge(); updateMenuCounts();
        renderAccount();
        toast(r && r.action === 'needs-pin' ? 'ما زال الرمز غير صحيح' : 'تم تفعيل المزامنة على هذا الجهاز', 'success');
      } catch (e) {
        const msg = String((e && e.message) || '');
        if (msg.indexOf('too_many_attempts') >= 0) toast('محاولات كثيرة — حاول بعد قليل', 'error');
        else if (msg.indexOf('bad_pin') >= 0) toast('الرمز غير صحيح', 'error');
        else toast(C.syncErrorMessage ? C.syncErrorMessage(e) : 'تعذر التفعيل — تحقق من الاتصال', 'error');
      }
    });
    bindClick('account-sync-now', async () => {
      if (!navigator.onLine) {
        toast('لا يوجد اتصال — المزامنة تتم تلقائياً عند رجوع النت', 'info');
        return;
      }
      const C = cloud();
      try {
        const r = await C.pullOrPush();
        try { loadSaved(); } catch (e) {}
        if (location.hash === '#/stats' || location.hash === '#/stats/') renderStats();
        if (location.hash === '#/saved' || location.hash === '#/saved/') renderSaved();
        updateSavedBadge(); updateMenuCounts();
        if (r && r.action === 'needs-pin') toast('بياناتك محمية — أدخل رمز الدخول على هذا الجهاز لتفعيل المزامنة', 'info');
        else toast('تمت المزامنة', 'success');
      } catch (e) { toast(C.syncErrorMessage ? C.syncErrorMessage(e) : 'تعذر المزامنة', 'error'); }
    });
    bindClick('account-export-flags', () => {
      if (window.PortalAdminFlags) {
        window.PortalAdminFlags.downloadJson();
        toast('تم تصدير ملف التبليغات (JSON)', 'success');
      }
    });
    bindClick('account-clear-flags', async () => {
      if (!window.PortalAdminFlags) return;
      if (confirm('هل تريد حذف جميع ملاحظات التدقيق من المركز؟ لا يمكن التراجع.')) {
        window.PortalAdminFlags.clearAll();
        updateAdminFlagsUI();
        updateFlagBtn();
        try {
          await window.PortalAdminFlags.syncPending();
          toast('حُذفت ملاحظات التدقيق من المركز', 'info');
        } catch (e) {
          toast('حُذفت محليًا؛ ستُزامن عند الاتصال وإدخال رمز حساب المالك.', 'info');
        }
      }
    });
    bindClick('link-scan', startScan);
    bindClick('profile-save', saveProfile);
    bindClick('avatar-more', () => {
      const grid = $('avatar-grid');
      const btn = $('avatar-more');
      const collapsed = grid.classList.toggle('collapsed');
      btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      if ($('avatar-more-label')) $('avatar-more-label').textContent = collapsed ? 'إظهار المزيد' : 'إخفاء';
      const mi = $('avatar-more-icon');
      if (mi) mi.setAttribute('data-lucide', collapsed ? 'chevron-down' : 'chevron-up');
      icons();
    });
    bindClick('pin-change', changePin);
    bindClick('account-close', () => {
      // back to wherever the account was opened from (the catalogue by default)
      goHash(S.accountReturn || '#/');
    });
    bindClick('link-yes', approveLinkCode);
    bindClick('link-no', closeLinkModal);
    bindClick('link-close', closeLinkModal);
    const loginHandle = $('login-handle');
    if (loginHandle) loginHandle.addEventListener('input', () => {
      loginHandle.value = String(loginHandle.value || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
    });
    const loginName = $('login-name');
    if (loginName) loginName.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('login-handle').focus(); });
    if (loginHandle) loginHandle.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitLogin(); });
    const liveExplToggle = $('live-expl-toggle');
    if (liveExplToggle) liveExplToggle.addEventListener('click', () => {
      const box = $('live-feedback-box');
      const body = $('live-explanation-text');
      setExplOpen(box, liveExplToggle, body, box.classList.contains('collapsed'));
    });
    const offlineBtn = $('menu-offline');
    if (offlineBtn) offlineBtn.addEventListener('click', prepareOffline);
    const menuAccount = $('menu-account');
    if (menuAccount) menuAccount.addEventListener('click', () => { handleAccountTap(); });
    window.addEventListener('online', () => {
      updateOfflineBanner(false);
      updateAccountRow();
      toast('عادت إشارة الإنترنت', 'success');
      try {
        const C = cloud();
        if (C && C.scheduleAutoSync) C.scheduleAutoSync('online', { delayMs: 1500, retries: 3 });
        else if (C && C.pushSoon) C.pushSoon();
      } catch (e) {}
    });
    window.addEventListener('offline', () => {
      updateOfflineBanner(true);
      updateAccountRow();
    });
    $('menu-sound').addEventListener('click', () => { setSound(!S.sound); });
    $('menu-theme').addEventListener('click', () => toggleTheme());
    document.querySelectorAll('input[name="explanation-lang"]').forEach(input => {
      input.addEventListener('change', () => { if (input.checked) setExplanationLang(input.value); });
    });
    const expBtn = $('btn-export-data');
    if (expBtn) expBtn.addEventListener('click', exportData);
    const hideBtn = $('btn-league-hide');
    if (hideBtn) hideBtn.addEventListener('click', async () => {
      try {
        const L = window.PortalLeague;
        if (!L || !L.configured() || !L.linked || !L.linked()) { toast('سجّل الدخول عبر تليجرام أولاً'); return; }
        const m = await L.myRow();
        await L.setHidden(!(m && m.hidden));
        renderLeague();
      } catch (e) { toast('تعذر تحديث الحالة', 'error'); }
    });
    const shareBtn = $('btn-league-share');
    if (shareBtn) shareBtn.addEventListener('click', shareMyRank);
        const modeBar = $('league-mode-bar');
    if (modeBar) {
      modeBar.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-mode]');
        if (!btn) return;
        const mode = btn.dataset.mode;
        if ((S.leagueMode || 'weekly') === mode) return;
        S.leagueMode = mode;
        renderLeague();
      });
    }
const weekBar = $('league-week-bar');
    if (weekBar) {
      weekBar.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-week]');
        if (!btn) return;
        const wkMode = btn.dataset.week;
        if ((S.leagueWeek || 'current') === wkMode) return;
        if (wkMode === 'prev' || wkMode === 'next') {
          const L = window.PortalLeague;
          const current = S.leagueWeek && S.leagueWeek !== 'current'
            ? S.leagueWeek
            : currentLeagueWeekId();
          if (!current || !L || typeof L.shiftWeek !== 'function' || !S.leagueFirstWeek) return;
          const shifted = L.shiftWeek(current, wkMode === 'prev' ? -1 : 1);
          const today = currentLeagueWeekId();
          if (!shifted || shifted < S.leagueFirstWeek || shifted > today) return;
          S.leagueWeek = shifted === today ? 'current' : shifted;
        } else {
          S.leagueWeek = wkMode;
        }
        renderLeague();
      });
    }
    const weekPicker = $('league-week-picker');
    const weekDialog = $('league-week-dialog');
    const weekOptions = weekDialog && weekDialog.querySelector('.league-week-options');
    if (weekDialog && weekDialog.parentElement !== document.body) document.body.appendChild(weekDialog);
    let weekScrollLock = null;
    const currentLeagueWeekId = () => window.PortalLeague.weekStart(new Date());
    const weekDate = (id) => { const [y, m, d] = id.split('-').map(Number); return new Date(y, m - 1, d); };
    function closeWeekPicker() {
      if (!weekDialog || weekDialog.classList.contains('hidden')) return;
      weekDialog.classList.add('hidden');
      weekDialog.setAttribute('aria-hidden', 'true');
      if (weekPicker) weekPicker.setAttribute('aria-expanded', 'false');
      if (weekScrollLock) {
        document.body.style.overflow = weekScrollLock.body;
        document.documentElement.style.overflow = weekScrollLock.root;
        weekScrollLock = null;
      }
      if (weekPicker && weekPicker.isConnected && weekPicker.getClientRects().length) weekPicker.focus({ preventScroll: true });
    }
    function openWeekPicker() {
      if (!weekDialog || !weekOptions) return;
      weekDialog.classList.remove('hidden');
      weekDialog.setAttribute('aria-hidden', 'false');
      if (weekPicker) weekPicker.setAttribute('aria-expanded', 'true');
      if (!weekScrollLock) weekScrollLock = { body: document.body.style.overflow, root: document.documentElement.style.overflow };
      document.body.style.overflow = 'hidden';
      document.documentElement.style.overflow = 'hidden';
      const first = S.leagueFirstWeek;
      if (first === undefined) {
        const message = weekDialog.querySelector('.league-week-picker-message');
        message.classList.remove('hidden');
        message.textContent = 'جارٍ التحقق من أقدم أسبوع…';
        weekOptions.replaceChildren();
        const checkBoundary = async (retry) => {
          if (retry) retry.disabled = true;
          message.textContent = 'جارٍ التحقق من أقدم أسبوع…';
          try {
            await Promise.resolve(renderLeague());
            if (weekDialog.classList.contains('hidden')) return;
            if (S.leagueFirstWeek !== undefined) {
              weekOptions.replaceChildren();
              if (S.leagueFirstWeek === null) {
                message.classList.remove('hidden');
                message.textContent = 'لا توجد أسابيع متاحة بعد.';
              } else openWeekPicker();
            } else {
              message.textContent = 'تعذر تحميل الأسابيع.';
              if (retry) retry.disabled = false;
            }
          } catch (_) {
            if (weekDialog.classList.contains('hidden')) return;
            message.textContent = 'تعذر تحميل الأسابيع.';
            if (retry) retry.disabled = false;
          }
        };
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'league-week-option';
        retry.textContent = 'إعادة المحاولة';
        retry.addEventListener('click', () => checkBoundary(retry));
        weekOptions.append(retry);
        retry.focus();
        checkBoundary(retry);
        return;
      }
      const pickerMessage = weekDialog.querySelector('.league-week-picker-message');
      if (first === null) {
        pickerMessage.classList.remove('hidden');
        pickerMessage.textContent = 'لا توجد أسابيع متاحة بعد.';
        weekOptions.replaceChildren();
        const closeButton = weekDialog.querySelector('.league-week-sheet-head [data-week-picker-close]');
        if (closeButton) closeButton.focus();
        return;
      }
      pickerMessage.classList.add('hidden');
      const L = window.PortalLeague;
      if (!L || typeof L.shiftWeek !== 'function') {
        const message = weekDialog.querySelector('.league-week-picker-message');
        message.classList.remove('hidden');
        message.textContent = 'تعذر تحميل الأسابيع. أعد المحاولة.';
        return;
      }
      weekOptions.replaceChildren();
      const dayNumber = (date) => new Intl.DateTimeFormat('ar', { day: 'numeric' }).format(date);
      const monthNumber = (date) => new Intl.DateTimeFormat('ar', { month: 'short' }).format(date);
      const fullDate = (date) => new Intl.DateTimeFormat('ar', { day: 'numeric', month: 'short' }).format(date);
      const monthName = (id) => new Intl.DateTimeFormat('ar', { month: 'long', year: 'numeric' }).format(new Date(id + 'T12:00:00'));
      let previousMonth = '';
      const today = currentLeagueWeekId();
      for (let id = today, count = 0; id && id >= first && count < 1000; id = L.shiftWeek(id, -1), count++) {
        const endDate = weekDate(id);
        endDate.setDate(endDate.getDate() + 6);
        const end = endDate.getFullYear() + '-' + String(endDate.getMonth() + 1).padStart(2, '0') + '-' + String(endDate.getDate()).padStart(2, '0');
        const month = monthName(end);
        const startDate = weekDate(id);
        if (month !== previousMonth) {
          const heading = document.createElement('h3');
          heading.className = 'league-week-month';
          heading.textContent = month;
          weekOptions.append(heading);
          previousMonth = month;
        }
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'league-week-option';
        option.setAttribute('aria-pressed', String((S.leagueWeek || 'current') === id || ((S.leagueWeek || 'current') === 'current' && id === today)));
        option.dataset.weekId = id;
        const range = document.createElement('span');
        range.textContent = startDate.getMonth() === endDate.getMonth() && startDate.getFullYear() === endDate.getFullYear()
          ? dayNumber(startDate) + ' – ' + dayNumber(endDate) + ' ' + monthNumber(endDate)
          : fullDate(startDate) + ' – ' + fullDate(endDate);
        option.append(range);
        const selectedMark = document.createElement('span');
        selectedMark.className = 'league-week-selected-mark';
        selectedMark.setAttribute('aria-hidden', 'true');
        selectedMark.textContent = '✓';
        option.append(selectedMark);
        if (id === today) {
          const currentLabel = document.createElement('span');
          currentLabel.className = 'league-week-option-current';
          currentLabel.textContent = 'الآن';
          option.append(currentLabel);
        }
        option.addEventListener('click', () => { S.leagueWeek = id === today ? 'current' : id; closeWeekPicker(); renderLeague(); });
        weekOptions.append(option);
      }
      const selected = weekOptions.querySelector('[aria-pressed="true"]') || weekOptions.querySelector('button');
      if (selected) selected.focus();
    }
    if (weekPicker) weekPicker.addEventListener('click', openWeekPicker);
    if (weekDialog) {
      weekDialog.addEventListener('click', (e) => { if (e.target.closest('[data-week-picker-close]')) closeWeekPicker(); });
      weekDialog.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeWeekPicker(); return; }
        if (e.key !== 'Tab') return;
      const focusables = [...weekDialog.querySelectorAll('button:not([disabled]):not(.league-week-scrim)')];
        const first = focusables[0], last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      });
      let touchX = 0, touchY = 0;
      const bar = $('league-week-bar');
      if (bar) {
        bar.addEventListener('touchstart', (e) => { const t = e.touches[0]; touchX = t.clientX; touchY = t.clientY; }, { passive: true });
        bar.addEventListener('touchend', (e) => {
          const t = e.changedTouches[0], dx = t.clientX - touchX, dy = t.clientY - touchY;
          if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy)) return;
          const btn = bar.querySelector(`[data-week="${dx < 0 ? 'next' : 'prev'}"]`);
          if (btn && !btn.disabled) btn.click();
        }, { passive: true });
      }
      let sheetStartY = 0;
      const sheetHead = weekDialog.querySelector('.league-week-sheet-head');
      if (sheetHead) {
        sheetHead.addEventListener('touchstart', (e) => { sheetStartY = e.touches[0].clientY; }, { passive: true });
        sheetHead.addEventListener('touchend', (e) => { if (e.changedTouches[0].clientY - sheetStartY > 80) closeWeekPicker(); }, { passive: true });
      }
      weekOptions.addEventListener('keydown', (e) => {
        if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
        const buttons = [...weekOptions.querySelectorAll('button')];
        const index = buttons.indexOf(document.activeElement);
        if (index < 0) return;
        e.preventDefault();
        buttons[Math.max(0, Math.min(buttons.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
      });
      window.addEventListener('hashchange', closeWeekPicker);
    }
    // Pre-warm league client in idle time so opening league is instant
    if (window.requestIdleCallback) {
      window.requestIdleCallback(function () {
        if (window.PortalLeague && window.PortalLeague.prewarm) window.PortalLeague.prewarm();
      });
    } else {
      setTimeout(function () {
        if (window.PortalLeague && window.PortalLeague.prewarm) window.PortalLeague.prewarm();
      }, 1200);
    }

    // league: sync my row when opening the board so the rank is always fresh
    const leagueLink = $('menu-league');
    if (leagueLink) leagueLink.addEventListener('click', () => {
      try {
        const L = window.PortalLeague;
        if (L && L.linked && L.linked() && L.syncWeek) L.syncWeek().catch((e) => dbg('league sync failed:', (e && e.message) || e));
      } catch (e) {}
    });
    const impInput = $('import-data-input');
    if (impInput) impInput.addEventListener('change', () => {
      if (impInput.files && impInput.files[0]) importData(impInput.files[0]);
      impInput.value = '';
    });
    const clearBtn = $('btn-clear-history');
    if (clearBtn) clearBtn.addEventListener('click', () => {
      if (S.history.length === 0) { toast('السجل فارغ أصلاً'); return; }
      if (window.confirm('مسح كل سجل المحاولات؟ لا يمكن التراجع.')) {
        clearHistory();
        renderStats();
        toast('تم مسح السجل');
      }
    });
    if ($('tour-btn-next')) {
      $('tour-btn-next').addEventListener('click', () => {
        if (tourDriver && tourDriver.hasNextStep()) tourDriver.moveNext();
        else if (tourDriver) tourDriver.destroy();
      });
    }
    if ($('tour-btn-prev')) {
      $('tour-btn-prev').addEventListener('click', () => {
        if (tourDriver && tourDriver.hasPreviousStep()) tourDriver.movePrevious();
      });
    }
    if ($('tour-btn-skip')) {
      $('tour-btn-skip').addEventListener('click', () => {
        if (tourDriver) tourDriver.destroy();
        else tourDone();
      });
    }
    const openMatrix = $('btn-open-matrix');
    if (openMatrix) openMatrix.addEventListener('click', () => {
      if (!S.session || S.session.finished) { toast('لا يوجد كوز نشط'); return; }
      renderMatrix(); openDrawer('matrix-drawer');
    });
    $('btn-close-matrix').addEventListener('click', closeDrawers);
    $('btn-close-info').addEventListener('click', closeDrawers);
    $('drawer-overlay').addEventListener('click', closeDrawers);
    document.querySelectorAll('.filter-pill').forEach((p) => p.addEventListener('click', () => filterReview(p.dataset.filter)));

    document.querySelectorAll('.lang-opt').forEach((b) => {
      b.addEventListener('click', () => setLang(b.dataset.lang));
    });
    ['lang-toggle-catalog', 'lang-toggle-session'].forEach((id) => {
      const b = $(id);
      if (b) b.addEventListener('click', toggleLang);
    });
    syncLangButtons();
    ['btn-bell', 'btn-bell-session'].forEach((id) => {
      const b = $(id);
      if (!b) return;
      b.addEventListener('click', () => {
        renderNotifList();
        closeDrawers();
        const m = $('notif-modal');
        if (m) { m.classList.remove('hidden'); m.setAttribute('aria-hidden', 'false'); }
        icons();
      });
    });
    const notifList = $('notif-list');
    if (notifList) {
      notifList.addEventListener('click', (e) => {
        const checkBtn = e.target && e.target.closest ? e.target.closest('.notif-check-btn') : null;
        if (checkBtn) {
          e.preventDefault();
          e.stopPropagation();
          const qId = checkBtn.getAttribute('data-quiz');
          const row = checkBtn.closest('.notif-row');
          if (row) {
            row.style.opacity = '0';
            row.style.transform = 'translateX(-16px)';
            setTimeout(() => {
              markNotifRead(qId);
            }, 180);
          } else {
            markNotifRead(qId);
          }
          return;
        }
        const row = e.target && e.target.closest ? e.target.closest('.notif-row') : null;
        if (!row) return;
        const qId = row.getAttribute('data-quiz');
        markNotifRead(qId);
        const m = $('notif-modal');
        if (m) { m.classList.add('hidden'); m.setAttribute('aria-hidden', 'true'); }
      });
    }
    bindClick('notif-read-all', markAllNotifsRead);
    document.querySelectorAll('.modal-overlay').forEach((ov) => {
      ov.addEventListener('click', (e) => {
        if (e.target === ov && ov.id !== 'leave-modal' && ov.id !== 'vs-leave-modal' && ov.id !== 'tour-overlay') {
          ov.classList.add('hidden');
          ov.setAttribute('aria-hidden', 'true');
        }
      });
    });
    bindClick('notif-close', () => {
      const m = $('notif-modal');
      if (m) { m.classList.add('hidden'); m.setAttribute('aria-hidden', 'true'); }
    });
    const notifCard = document.querySelector('#notif-modal .notif-card');
    if (notifCard) {
      let startY = 0;
      notifCard.addEventListener('touchstart', (e) => {
        if (e.touches && e.touches[0]) startY = e.touches[0].clientY;
      }, { passive: true });
      notifCard.addEventListener('touchmove', (e) => {
        if (!e.touches || !e.touches[0]) return;
        const delta = e.touches[0].clientY - startY;
        if (delta > 75) {
          const m = $('notif-modal');
          if (m) { m.classList.add('hidden'); m.setAttribute('aria-hidden', 'true'); }
        }
      }, { passive: true });
    }
    // pwa.js is loaded after app.js, so its handler stores the prompt after
    // this one runs: read the state on the next tick, not right now
    window.addEventListener('beforeinstallprompt', () => { setTimeout(refreshInstallRow, 0); });
    window.addEventListener('appinstalled', () => {
      try { lsSet('portal_installed_v1', '1'); } catch (e) {}
      setTimeout(refreshInstallRow, 0);
    });
    document.querySelectorAll('#stats-view .range-opt[data-range]').forEach((b) => {
      b.addEventListener('click', () => {
        S.statsRange = Number(b.dataset.range);
        S.historyPage = 1;
        saveUI();
        renderStats();
      });
    });

    const toggleTheme = () => {
      const root = document.documentElement;
      const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('portal_theme', next); } catch (e) {}
      syncMenuToggles();
    };
    const themeHeaderBtn = $('btn-theme-header');
    if (themeHeaderBtn) themeHeaderBtn.addEventListener('click', toggleTheme);
    const themeSessionBtn = $('btn-theme-header-session');
    if (themeSessionBtn) themeSessionBtn.addEventListener('click', toggleTheme);

    $('btn-timer-pause').addEventListener('click', () => {
      const ses = S.session;
      if (!ses || $('quiz-view').classList.contains('hidden')) return;
      if (!ses.pauseStart) {
        ses.pauseStart = Date.now();
        $('pause-overlay').classList.remove('hidden');
        $('timer-icon').setAttribute('data-lucide', 'play');
      } else {
        ses.pauseAccum += Date.now() - ses.pauseStart;
        ses.pauseStart = null;
        ses.qStart = Date.now();
        $('pause-overlay').classList.add('hidden');
        $('timer-icon').setAttribute('data-lucide', 'pause');
      }
      icons();
    });
    $('btn-resume-quiz').addEventListener('click', () => $('btn-timer-pause').click());

    $('btn-retry-quiz').addEventListener('click', () => {
      const ses = S.session;
      if (!ses) return;
      if (ses.replay && ses.replay.type === 'saved') {
        const items = (ses.replay.keys || []).map((k) => {
          const it = S.saved[k];
          return it ? { key: k, origin: it.origin || {}, snapshot: it.snapshot || it } : null;
        }).filter(Boolean);
        if (items.length) {
          startSavedPractice(items, ses.title, ses.chapterLabel);
          beginAnswering();
          return;
        }
        toast('لم تعد هناك أسئلة محفوظة لإعادتها', 'info');
        S.session = null;
        clearSessionSnapshot();
        goHash('#/saved');
        return;
      }
      if (ses.replay && (ses.replay.type === 'review' || ses.replay.type === 'custom')) {
        const pool = ses.questions.map((q) => JSON.parse(JSON.stringify(q)));
        startReviewPractice(pool, ses.title, ses.replay.type);
        beginAnswering();
        return;
      }
      startSession(ses.sub.subject_id, ses.ch.quiz_id, null);
      beginAnswering();
    });
    $('btn-retry-wrong').addEventListener('click', () => {
      const ses = S.session;
      if (!ses) return;
      const from = { questions: ses.questions, picks: ses.picks };
      if (ses.replay && ses.replay.type === 'saved') {
        const subset = window.PortalAnalytics.buildWrongOnly(from.questions, from.picks);
        if (!subset || !subset.length) { toast('لا توجد أخطاء لإعادتها — أحسنت!'); return; }
        const meta = { subjectId: ses.sub.subject_id, subjectTitle: ses.sub.subject_title, chapterNo: ses.ch.chapter_no, chapterLabel: ses.chapterLabel, topic: ses.title, quizId: null, retryWrong: true, replay: ses.replay };
        launchSession(subset, meta);
        beginAnswering();
        return;
      }
      if (ses.replay && (ses.replay.type === 'review' || ses.replay.type === 'custom')) {
        const subset = window.PortalAnalytics.buildWrongOnly(from.questions, from.picks);
        if (!subset || !subset.length) { toast('لا توجد أخطاء لإعادتها — أحسنت!'); return; }
        const meta = { subjectId: ses.sub.subject_id, subjectTitle: ses.sub.subject_title, chapterNo: ses.ch.chapter_no, chapterLabel: ses.chapterLabel, topic: ses.title, quizId: null, retryWrong: true, replay: ses.replay, kind: ses.replay.type };
        launchSession(subset, meta);
        beginAnswering();
        return;
      }
      startSession(ses.sub.subject_id, ses.ch.quiz_id, from);
      if (S.session && S.session.started === false) beginAnswering();
    });
    $('btn-back-catalog').addEventListener('click', () => goHash(''));

    document.addEventListener('keydown', (e) => {
      if ($('quiz-view').classList.contains('hidden') || S.session === null) return;
      if (e.target && e.target.matches && e.target.matches('input, textarea')) return;
      if (!$('leave-modal').classList.contains('hidden')) return;
      if ($('pause-overlay') && !$('pause-overlay').classList.contains('hidden')) return;
      if (document.querySelector('.drawer.open, .modal:not(.hidden)')) return;
      const k = e.key.toLowerCase();
      const map = { 1: 0, 2: 1, 3: 2, 4: 3, a: 0, b: 1, c: 2, d: 3 };
      if (k in map) pickOption(map[k]);
      else if (k === 'enter') nextQuestion();
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') nextQuestion();
    });
  }

  // ---------------- boot ----------------
  // ---------------- version guard: never run a stale shell ----------------
  const SHELL_VERSION = '1.16.2';
  async function guardShell() {
    try {
      const marker = localStorage.getItem('portal_shell_version');
      if (marker && marker !== SHELL_VERSION) {
        // A newer shell is deployed: drop cached state that may conflict and reload once.
        localStorage.removeItem('portal_shell_version');
      }
      localStorage.setItem('portal_shell_version', SHELL_VERSION);
    } catch (e) {}
  }
  // ---------------- offline / service-worker diagnostics ----------------
  async function offlineState() {
    const out = { supported: ('serviceWorker' in navigator), controller: false, reg: 'none', caches: {} };
    const race = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('t')), ms || 2000))]);
    try { out.controller = !!navigator.serviceWorker.controller; } catch (e) {}
    try {
      if (out.supported) {
        const reg = await race(navigator.serviceWorker.getRegistration());
        out.reg = reg ? (reg.active ? 'active' : (reg.installing ? 'installing' : (reg.waiting ? 'waiting' : 'registered'))) : 'none';
      }
    } catch (e) { out.reg = 'timeout'; }
    try {
      const names = await race(caches.keys());
      for (let i = 0; i < names.length; i++) {
        const c = await caches.open(names[i]);
        const keys = await race(c.keys());
        out.caches[names[i]] = keys.length;
      }
    } catch (e) { /* audit-ignore: probe only */ }
    return out;
  }

  function logOfflineState() {
    // log the synchronous facts first: inside Telegram's WebView the async
    // service-worker APIs can hang, and then we would learn nothing at all
    let quick = 'sw=NO controller=no';
    try {
      quick = 'sw=' + (('serviceWorker' in navigator) ? 'yes' : 'NO') +
        ' controller=' + ((navigator.serviceWorker && navigator.serviceWorker.controller) ? 'yes' : 'no');
    } catch (e) {}
    try { if (window.PortalLog) window.PortalLog.info('offline', quick); } catch (e) {}
    const log = (st) => {
      try {
        if (window.PortalLog) {
          window.PortalLog.info('offline', 'reg=' + st.reg + ' caches=' + JSON.stringify(st.caches));
        }
      } catch (e) {}
    };
    offlineState().then(log).catch(() => {});
    setTimeout(() => { offlineState().then(log).catch(() => {}); }, 6000);
  }

  function updateOfflineBanner(forceState) {
    const banner = $('offline-banner');
    if (!banner) return;
    const isOff = typeof forceState === 'boolean' ? forceState : (navigator.onLine === false);
    banner.classList.toggle('hidden', !isOff);
  }

  async function boot() {
    updateOfflineBanner();
    await guardShell();
    try { if (window.PortalLog) { window.PortalLog.restore(); window.PortalLog.info('boot', 'start href=' + location.href.slice(0, 80)); } } catch (e) {}
    try {
      const savedTheme = localStorage.getItem('portal_theme');
      if (savedTheme) document.documentElement.setAttribute('data-theme', savedTheme);
    } catch (e) {}
    // the sound setting is a preference, not a per-visit flag: it lives in the
    // burger menu now, so losing it on reload would be invisible and annoying
    try {
      const savedSound = localStorage.getItem('portal_sound');
      if (savedSound !== null) S.sound = savedSound === '1';
    } catch (e) {}
    loadUI();
    if (S.lang === 'en') document.documentElement.setAttribute('lang', 'en');
    bind();
    initTelegram();
    show('quiz-loading');
    try {
      await loadData();
      renderSubjectChips();
      renderChapterChips();
      route();
      // Warm the rest after the first screen is interactive. Four concurrent
      // requests cap pressure on slow links and avoid blocking the initial route.
      setTimeout(() => { ensureAllBanks().catch(() => {}); }, 1500);
      updateSavedBadge(); updateMenuCounts();
      syncMenuToggles();
      updateAccountRow();
      icons();
      if (DEBUG) {
        // audit-ignore: debug only (?debug=1)
        window.__portal = {
          S: S,
          state: S,
          touchData: touchData,
          persistSaved: persistSaved,
          saveUI: saveUI,
          getStatsUI: getStatsUI,
          getSavedUI: getSavedUI,
          getLeagueUI: getLeagueUI,
          getVsUI: getVsUI,
          bidiHtml: bidiHtml,
          pickOption: pickOption,
          startReviewPractice: startReviewPractice,
          renderReview: renderReview,
          renderSearch: renderSearch,
          renderAccount: renderAccount,
          updateAdminFlagsUI: updateAdminFlagsUI,
          show: show,
          findChapter: findChapter,
        };
      }
      {
        const badge = $('test-mode-badge');
        if (badge) {
          if (S.index && S.index.test_mode === true) badge.classList.remove('hidden');
          else badge.classList.add('hidden');
        }
      }
      // a QR / shared link opens the approval sheet with the code in the hash
      try {
        if (/^#\/link/.test(location.hash)) {
          setTimeout(() => {
            const C = cloud();
            if (C && C.account && C.account()) openLinkApprove();
            else openLoginModal();
          }, 900);
        }
      } catch (e) {}
      if (window.PortalLog) window.PortalLog.info('boot', 'ok subjects=' + (S.index ? S.index.subjects.length : 0) + ' test_mode=' + (S.index ? S.index.test_mode : '?'));
      logOfflineState();
      // Show the tour exactly once per device: mark it seen the moment it opens,
      // so a reload mid-tour never brings it back (it is replayable from the menu).
      try {
        const resume = sessionStorage.getItem('portal_tour_resume');
        if (resume !== null) {
          sessionStorage.removeItem('portal_tour_resume');
          tourSet(TOUR_KEY);
          setTimeout(() => tourShow(Number(resume) || 0), 600);
        } else if (!tourGet(TOUR_KEY)) {
          setTimeout(() => { if (tourIdx < 0) { tourSet(TOUR_KEY); tourShow(0); } }, 1200);
        }
      } catch (e) {}
      // silent background auto-sync on boot (pushes pending offline data or pulls remote updates)
      try {
        const C = cloud();
        if (navigator.onLine && C && C.linked && C.linked()) {
          C.scheduleAutoSync('boot', { delayMs: 2000, retries: 2 });
        }
      } catch (e) {}
      dbg('boot ok. subjects:', S.index.subjects.length);
    } catch (e) {
      try { if (window.PortalLog) window.PortalLog.error('boot', String((e && e.message) || e)); } catch (e2) {}
      console.error(e);
      showError('فشل تحميل البيانات: ' + e.message);
    }
  }

  function showError(msg) {
    $('error-message').textContent = msg;
    show('quiz-error');
  }

  // SW tells open tabs that a new shell is live -> refresh once so the new
  // assets (and the new Telegram identity path) are actually in use.
  if ('serviceWorker' in navigator) {
    const hadInitialController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('message', (ev) => {
      if (ev && ev.data && ev.data.type === 'sw-activated') {
        try {
          if (!hadInitialController) {
            // First visit: page was fetched fresh from network; clients.claim()
            // has claimed this window. No reload required.
            sessionStorage.setItem('portal_sw_reloaded', ev.data.cache);
            return;
          }
          if (sessionStorage.getItem('portal_sw_reloaded') !== ev.data.cache) {
            sessionStorage.setItem('portal_sw_reloaded', ev.data.cache);
            // If in the middle of a live exam, don't brutally reload in the user's face!
            if (S.session && S.session.started && !S.session.finished) {
              saveSessionSnapshot();
              S.pendingReload = true;
              toast('تحديث جديد متوفر — سيتفعّل عند انتهاء الاختبار', 'info');
              return;
            }
            try {
              const vsui = getVsUI();
              if (vsui && vsui.isMatchActive && vsui.isMatchActive()) {
                toast('تحديث جديد متوفر — سيتفعّل بعد انتهاء التحدي', 'info');
                return;
              }
            } catch (e2) {}
            if (tourIdx >= 0) sessionStorage.setItem('portal_tour_resume', String(tourIdx));
            location.reload();
          }
        } catch (e) {}
      }
    });
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
