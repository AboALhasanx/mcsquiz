/* MCQ Portal — vs_ui.js
 * 1v1 Competitive Mode (VS 2.0): legend duels + live friend rooms.
 * Match lengths 3/5/7/10, 30s rounds, authoritative host round flow, shared
 * pause budget, explicit forfeits, reconnection grace, reload snapshots,
 * two-column legend picker, count-aware weekly contribution and Arabic UI.
 */
(function (global) {
  'use strict';

  function createVsUI(ctx) {
    ctx = ctx || {};
    var $ = ctx.$ || function (id) { return document.getElementById(id); };
    var S = ctx.S || {};
    var escapeHtml = ctx.escapeHtml || function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
    var icons = ctx.icons || function () { if (window.lucide && window.lucide.createIcons) window.lucide.createIcons(); };
    var toast = ctx.toast || function (msg, type) { if (window.toast) window.toast(msg, type); };
    var stemPair = ctx.stemPair || function (q) {
      if (!q) return [{ t: '', lang: 'ar' }];
      var t = (q.stem && (q.stem.ar || q.stem.en)) || q.question_ar || q.question || q.text || '';
      return [{ t: t, lang: 'ar' }];
    };
    var optsPair = ctx.optsPair || function (q, i) {
      if (!q || !q.options || !q.options[i]) return [{ t: '', lang: 'ar' }];
      var opt = q.options[i];
      var t = typeof opt === 'object' ? (opt.ar || opt.en || '') : String(opt);
      return [{ t: t, lang: 'ar' }];
    };
    var qLetters = ctx.qLetters || function () { return ['أ', 'ب', 'ج', 'د']; };
    var richHtml = ctx.richHtml || function (t) { return escapeHtml(t); };
    var goHash = ctx.goHash || function (h) { location.hash = h; };
    var forceVsNav = ctx.forceVsNav || function (h) { if (location.hash === h) location.hash = '#/vs'; else location.hash = h; };
    var ensureBank = ctx.ensureBank || function () { return Promise.resolve(null); };
    var toggleSavedKey = ctx.toggleSavedKey || null;
    var saveKeyOf = ctx.saveKeyOf || null;
    var updateSavedBadge = ctx.updateSavedBadge || function () {};

    var LS_SCOPE = 'portal_vs_scope_v1';
    var LS_COUNT = 'portal_vs_count_v1';
    var LS_RECENT = 'portal_vs_recent_keys_v1';
    var LS_ACTIVE = 'portal_vs_active_v1';
    var AR_RE = /[\u0600-\u06FF]/;
    var LEGEND_IDS = ['ronaldinho', 'maldini', 'messi', 'cristiano', 'maradona'];
    var RANDOM_ID = 'random';
    var COUNTS = [3, 5, 7, 10];
    var COUNT_NAMES = { 3: 'قصير', 5: 'متوازن', 7: 'مطوّل', 10: 'مكثّف' };
    var COUNT_COLORS = [
      { rgb: [234, 179, 8], hot: [254, 240, 138] },
      { rgb: [245, 158, 11], hot: [253, 230, 138] },
      { rgb: [249, 115, 22], hot: [253, 215, 170] },
      { rgb: [239, 68, 68], hot: [253, 224, 71] }
    ];
    function mixRgb(a, b, t) {
      return [
        Math.round(a[0] + (b[0] - a[0]) * t),
        Math.round(a[1] + (b[1] - a[1]) * t),
        Math.round(a[2] + (b[2] - a[2]) * t)
      ];
    }
    function rgbHex(rgb) {
      return '#' + rgb.map(function (v) { return Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0'); }).join('');
    }
    function difficultyColorAt(pos) {
      var p = Math.max(0, Math.min(COUNTS.length - 1, Number(pos) || 0));
      var lo = Math.min(COUNT_COLORS.length - 2, Math.floor(p));
      var t = Math.max(0, Math.min(1, p - lo));
      var main = mixRgb(COUNT_COLORS[lo].rgb, COUNT_COLORS[lo + 1].rgb, t);
      var hot = mixRgb(COUNT_COLORS[lo].hot, COUNT_COLORS[lo + 1].hot, t);
      return { hex: rgbHex(main), rgb: main.join(', '), hot: rgbHex(hot) };
    }
    var ROUND_MS_DEFAULT = 30000;
    var GRACE_MS = 15000;
    var RECONNECT_TOTAL_MS = 45000;
    var PAUSE_BUDGET = 30000;
    var PAUSE_MAX_REQ = 2;
    function harnessDelay(name, fallback) {
      if (!global.location || !/[?&]debug=1(?:&|$)/.test(global.location.search || '')) return fallback;
      var timings = global.__PORTAL_TEST_VS_TIMINGS__;
      var value = Number(timings && timings[name]);
      return Number.isFinite(value) && value >= 20 && value <= fallback ? Math.floor(value) : fallback;
    }
    function matchCountdownMs() { return harnessDelay('countdownMs', 3000); }
    function pauseResumeMs() { return harnessDelay('pauseResumeMs', 3000); }
    function roundTransitionMs() { return harnessDelay('roundTransitionMs', 2200); }

    var vsState = {
      room: null,
      channel: null,
      role: null,
      opponent: null,
      questions: [],
      manifest: null,
      roundIndex: 0,
      questionCount: 5,
      myScore: 0,
      oppScore: 0,
      myPick: null,
      oppPick: null,
      myTimeMs: 0,
      oppTimeMs: 0,
      roundTimer: null,
      timeLeftSec: 30,
      roundMs: 30000,
      roundStartMs: 0,
      roundDeadlineMs: 0,
      myLockedIn: false,
      oppLockedIn: false,
      oppLockedRound: -1,
      oppRevealRound: -1,
      resolved: false,
      isBot: false,
      botLegend: null,
      botDecision: null,
      botTimer: null,
      botStageTimers: [],
      botStreak: 0,
      selectedLegend: 'ronaldinho',
      myAnswers: [],
      oppAnswers: {},
      phaseInMatch: 'lobby',
      resultPending: false,
      matchId: null,
      matchRecorded: false,
      rewardInfo: null,
      starting: false,
      finishReason: null,
      forfeited: false,
      forfeitWin: false,
      matchActive: false,
      countdownTimer: null,
      nextRoundTimer: null,
      timeoutGraceTimer: null,
      saveTimer: null,
      startedCountdown: false,
      connectAttempts: 0,
      reconnectTimer: null,
      connection: 'idle',
      connectionBannerText: '',
      opponentPresent: false,
      opponentLeaveTimer: null,
      opponentClaimTimer: null,
      opponentLeaveDeadlineMs: 0,
      opponentLeaveFrozenMs: 0,
      opponentLeaveTotalMs: 0,
      roomHeartbeatTimer: null,
      pausePending: null,
      pause: {
        status: 'none',
        pauseId: null,
        requesterId: null,
        nextRound: null,
        endsAt: 0,
        durationMs: 0,
        startedAt: 0,
        budgetMs: PAUSE_BUDGET,
        requestsUsed: 0,
        tickTimer: null,
        endingTimer: null,
        savedRoundMs: 0
      },
      botPaused: false,
      botPauseRemainingMs: 0,
      botPauseStartedAt: 0,
      botPauseBotRemainingMs: 0,
      leaveTarget: null,
      leaveConfirmOpen: false,
      leaveInProgress: false,
      finishSyncing: false,
      finishConfirmed: false,
      finishError: false,
      pendingAnswers: [],
      failedAnswers: [],
      resultShown: false,
      rematch: { outbound: false, incoming: false, timer: null, acceptTimer: null, settings: null },
      reviewFilter: 'all',
      reviewOpen: false,
      resumePrompt: null,
      createToken: 0,
      joinToken: 0,
      qrStop: null,
      startedAtCountdownToken: 0,
      disposed: false,
      lastSettings: null
    };
    // Session-only aggregate; never stored or sent. A different owner starts fresh.
    var adaptiveOwner = null;
    var adaptiveProfiles = {};
    var scopeCache = null;
    global.vsState = vsState;

    function vsApi() { return global.PortalVS || null; }
    function botApi() { return global.PortalVSBot || null; }
    function roundMsDefault() { return (vsApi() && Number(vsApi().ROUND_MS)) || ROUND_MS_DEFAULT; }
    function normalizeCount(n) {
      n = Number(n);
      return COUNTS.indexOf(n) >= 0 ? n : 5;
    }
    function maxScoreFor(count) {
      var api = vsApi();
      if (api && api.maxScoreForCount) return api.maxScoreForCount(count);
      return { 3: 4000, 5: 6000, 7: 8000, 10: 11000 }[normalizeCount(count)];
    }
    function maxPerfFor(count) {
      var api = vsApi();
      if (api && api.maxPerfForCount) return api.maxPerfForCount(count);
      return { 3: 2.4, 5: 4, 7: 5.6, 10: 8 }[normalizeCount(count)];
    }
    function minCorrectFor(count) {
      var api = vsApi();
      if (api && api.minNewCorrectForCount) return api.minNewCorrectForCount(count);
      return { 3: 2, 5: 3, 7: 5, 10: 6 }[normalizeCount(count)];
    }
    function vsMaxScore() { return maxScoreFor(vsState.questionCount); }
    function randomId(prefix) {
      return prefix + '_' + Date.now() + '_' + Math.floor(Math.random() * 1000000);
    }
    function formatSeconds(ms) {
      var s = Math.max(0, Number(ms) || 0) / 1000;
      return (Math.round(s * 10) / 10) + ' ث';
    }
    function formatClock(ms) {
      var total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
      var m = Math.floor(total / 60), s = total % 60;
      return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
    }
    function rewardText(n) {
      var r = Math.round((Number(n) || 0) * 100) / 100;
      return (r > 0 ? '+' : '') + r.toFixed(2);
    }
    function format2(v) { return (Math.round((Number(v) || 0) * 100) / 100).toFixed(2); }
    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, Number(v) || 0)); }

    function loadScope() {
      try {
        var raw = JSON.parse(localStorage.getItem(LS_SCOPE) || 'null');
        if (raw && typeof raw === 'object') return { subject: String(raw.subject || ''), chapter: String(raw.chapter || 'all') };
      } catch (e) { /* audit-ignore: optional stored scope */ }
      return { subject: '', chapter: 'all' };
    }
    function saveScope() {
      try {
        var sub = $('vs-select-subject');
        var ch = $('vs-select-chapter');
        localStorage.setItem(LS_SCOPE, JSON.stringify({
          subject: sub ? sub.value : '', chapter: ch ? ch.value : 'all'
        }));
      } catch (e) { /* audit-ignore: optional scope preference */ }
    }
    function loadCount() {
      try { return normalizeCount(localStorage.getItem(LS_COUNT)); } catch (e) { return 5; }
    }
    function saveCount() {
      try { localStorage.setItem(LS_COUNT, String(vsState.questionCount)); } catch (e) {}
    }
    function loadRecent() {
      try {
        var raw = JSON.parse(localStorage.getItem(LS_RECENT) || '[]');
        return Array.isArray(raw) ? raw.map(String) : [];
      } catch (e) { return []; }
    }
    function rememberRecent(keys) {
      try {
        var list = loadRecent().concat((keys || []).map(String));
        var seen = {}, out = [];
        for (var i = list.length - 1; i >= 0; i--) {
          if (seen[list[i]]) continue;
          seen[list[i]] = 1;
          out.unshift(list[i]);
        }
        if (out.length > 80) out = out.slice(-80);
        localStorage.setItem(LS_RECENT, JSON.stringify(out));
      } catch (e) {}
    }

    function vsPlayerInfo() {
      var uid = '';
      var uname = 'طالب';
      var uav = '';
      try {
        var C = window.PortalCloud;
        var a = (C && C.account) ? C.account() : null;
        if (a) {
          uid = 'u:' + a.id;
          uname = a.username || 'طالب';
          uav = a.avatar || '';
        }
      } catch (e) {} // audit-ignore: optional account lookup
      if (!uid) {
        var g = '';
        try { g = localStorage.getItem('portal_guest_id'); } catch (e) {} // audit-ignore: storage read
        if (!g) {
          g = 'g_' + Math.floor(Math.random() * 1000000);
          try { localStorage.setItem('portal_guest_id', g); } catch (e) {} // audit-ignore: storage write
        }
        uid = 'g:' + g;
        try { uname = localStorage.getItem('portal_guest_name') || 'ضيف'; } catch (e) {} // audit-ignore: guest name
      }
      return { id: uid, name: uname, avatar: uav };
    }

    // ---------- Subject / chapter scope ----------
    function chapterValue(no) { return 'ch:' + String(no); }
    function isSourceBankEntry(ch) {
      return /^Quiz_Ch\d+_S\d+_Source_/.test(String((ch && ch.quiz_id) || ''));
    }
    function buildScopeCache() {
      var map = {}, subjects = (S.index && S.index.subjects) || [];
      subjects.forEach(function (sub) {
        var chaptersByNo = {};
        (sub.chapters || []).forEach(function (ch) {
          var no = Number(ch.chapter_no) || 0;
          var entry = chaptersByNo[no];
          if (!entry) {
            entry = { no: no, label: 'الفصل ' + no, quizIds: [], eligible: 0, sourceOnly: true };
            chaptersByNo[no] = entry;
          }
          entry.quizIds.push(ch.quiz_id);
          if (!isSourceBankEntry(ch) && Number(ch.count) > 0) {
            entry.eligible += Number(ch.count) || 0;
          }
        });
        var list = Object.keys(chaptersByNo).map(function (k) { return chaptersByNo[k]; })
          .sort(function (a, b) { return a.no - b.no; });
        list.forEach(function (entry) { entry.sourceOnly = entry.eligible === 0; });
        map[sub.subject_id] = { subject: sub, chapters: list };
      });
      return map;
    }
    function scopeData() {
      if (!scopeCache) scopeCache = buildScopeCache();
      return scopeCache;
    }
    function selectedScope() {
      var sub = $('vs-select-subject');
      var ch = $('vs-select-chapter');
      return {
        subjectId: (sub && sub.value) || '',
        chapterId: (ch && ch.value) || 'all'
      };
    }
    function scopeAvailableCount(subjectId, chapterId) {
      var data = scopeData();
      var info = data[subjectId];
      if (!info) return 0;
      var total = 0;
      info.chapters.forEach(function (c) {
        if (chapterId && chapterId !== 'all') {
          var m = String(chapterId).match(/^ch:(\d+)$/);
          if (!m || c.no !== Number(m[1])) return;
        }
        if (!c.sourceOnly) total += Number(c.eligible) || 0;
      });
      return total;
    }
    function scopeLabel(subjectId, chapterId) {
      var data = scopeData();
      var subInfo = data[subjectId];
      var title = subInfo && (subInfo.subject.subject_title || subInfo.subject.subject_id) || subjectId || 'التحدي';
      if (!chapterId || chapterId === 'all') return title + ' · جميع الفصول';
      var m = String(chapterId).match(/^ch:(\d+)$/);
      if (m && subInfo) {
        var hit = subInfo.chapters.find(function (c) { return c.no === Number(m[1]); });
        if (hit) return title + ' · ' + hit.label;
      }
      return title;
    }
    function eligibleBanks(subjectId, chapterId) {
      var data = scopeData();
      var out = [];
      if (subjectId && data[subjectId]) {
        data[subjectId].chapters.forEach(function (entry) {
          if (chapterId && chapterId !== 'all') {
            var m = String(chapterId).match(/^ch:(\d+)$/);
            if (!m || entry.no !== Number(m[1])) return;
          }
          if (entry.sourceOnly) return;
          entry.quizIds.forEach(function (quizId) { out.push(quizId); });
        });
        return out;
      }
      // Legacy rooms may still carry subject 'all' / a quiz_id chapter.
      ((S.index && S.index.subjects) || []).forEach(function (sub) {
        (sub.chapters || []).forEach(function (ch) {
          if (chapterId && chapterId !== 'all' && chapterId !== ch.quiz_id) {
            var m = String(chapterId).match(/^ch:(\d+)$/);
            if (!m || Number(ch.chapter_no) !== Number(m[1])) return;
          }
          if (!isSourceBankEntry(ch) && Number(ch.count) > 0) out.push(ch.quiz_id);
        });
      });
      return out;
    }
    function ensureScopeBanks(subjectId, chapterId) {
      var ids = eligibleBanks(subjectId, chapterId);
      if (!ids.length) return Promise.resolve(false);
      var loads = ids.map(function (id) {
        if (S.banks && S.banks[id]) return Promise.resolve({ ok: true });
        try {
          return Promise.resolve(ensureBank(id)).then(function () {
            return { ok: !!(S.banks && S.banks[id]) };
          }, function (e) {
            return { ok: false, error: e };
          });
        } catch (e) { return Promise.resolve({ ok: false, error: e }); }
      });
      var finish = function (results) {
        return results.every(function (r) { return r && r.status !== 'rejected' && r.value && r.value.ok; });
      };
      return Promise.allSettled ? Promise.allSettled(loads).then(finish) : Promise.all(loads).then(finish);
    }

    function gatherVsQuestions(subjectId, chapterId, seed, count, opts) {
      count = Math.max(1, Number(count) || 5);
      opts = opts || {};
      var banks = S.banks || {};
      var data = scopeData();
      var indexByQuiz = {};
      Object.keys(data).forEach(function (sid) {
        data[sid].chapters.forEach(function (entry) {
          entry.quizIds.forEach(function (qid) { indexByQuiz[qid] = { subjectId: sid, chapterNo: entry.no }; });
        });
      });
      var pool = [];
      Object.keys(banks).forEach(function (k) {
        var b = banks[k];
        if (!b || b.bank_kind === 'source' || !Array.isArray(b.questions) || !b.questions.length) return;
        if (subjectId && subjectId !== 'all' && b.subject_id !== subjectId) return;
        if (chapterId && chapterId !== 'all') {
          var m = String(chapterId).match(/^ch:(\d+)$/);
          if (m) {
            var idx = indexByQuiz[b.quiz_id];
            if (!idx || idx.chapterNo !== Number(m[1])) return;
          } else if (b.quiz_id !== chapterId) {
            return;
          }
        }
        b.questions.forEach(function (q, qi) {
          if (!q || typeof q !== 'object') return;
          if (window.PortalAnalytics && window.PortalAnalytics.isScorable && !window.PortalAnalytics.isScorable(q)) return;
          var copy = Object.assign({}, q);
          copy._vsKey = String(b.subject_id || subjectId || '') + '|' + String(b.quiz_id || k) + '|' + String(q.id || qi);
          copy._vsTopic = String(b.quiz_id || k);
          var ix = indexByQuiz[b.quiz_id];
          copy._vsChapter = ix ? ix.chapterNo : 0;
          var subInfo2 = data[b.subject_id || subjectId];
          var subTitle = subInfo2 ? (subInfo2.subject.subject_title || b.subject_id) : (b.subject_title || b.subject_id || '');
          if (!copy.origin) {
            copy.origin = {
              subjectId: b.subject_id || subjectId || '', subjectTitle: subTitle,
              chapterNo: copy._vsChapter, quizId: b.quiz_id || k, topic: b.topic || ''
            };
          }
          pool.push(copy);
        });
      });
      if (pool.length < count) return [];
      var api = vsApi();
      if (api && api.pickBalancedQuestions) {
        var groupKey = (chapterId && chapterId !== 'all') ? '_vsTopic' : '_vsChapter';
        return api.pickBalancedQuestions(pool, seed || 12345, count, groupKey, { avoidKeys: opts.avoidKeys || null });
      }
      if (api && api.pickVsQuestions) return api.pickVsQuestions(pool, seed || 12345, count);
      return pool.slice(0, count);
    }

    function findQuestionsByKeys(keys) {
      var wanted = {}, out = [];
      (keys || []).forEach(function (k) { wanted[String(k)] = 1; });
      Object.keys(S.banks || {}).forEach(function (bankKey) {
        var b = S.banks[bankKey];
        if (!b || !Array.isArray(b.questions)) return;
        b.questions.forEach(function (q, qi) {
          if (!q || typeof q !== 'object') return;
          var k = String(b.subject_id || '') + '|' + String(b.quiz_id || bankKey) + '|' + String(q.id || qi);
          if (!wanted[k]) return;
          var copy = Object.assign({}, q);
          copy._vsKey = k;
          copy._vsTopic = String(b.quiz_id || bankKey);
          var ix = null;
          var data = scopeData();
          for (var sid in data) {
            data[sid].chapters.forEach(function (entry) {
              if (entry.quizIds.indexOf(b.quiz_id) >= 0) ix = { chapterNo: entry.no };
            });
          }
          copy._vsChapter = ix ? ix.chapterNo : 0;
          if (!copy.origin) {
            copy.origin = { subjectId: b.subject_id || '', subjectTitle: b.subject_title || b.subject_id || '', chapterNo: copy._vsChapter, quizId: b.quiz_id || bankKey, topic: b.topic || '' };
          }
          out.push(copy);
        });
      });
      var order = {};
      (keys || []).forEach(function (k, i) { order[String(k)] = i; });
      out.sort(function (a, b) { return (order[a._vsKey] || 0) - (order[b._vsKey] || 0); });
      return out;
    }

    // ---------- Language, direction, review rendering ----------
    function explanationFor(q) {
      var rtlFirst = (S.explanationLang === 'auto' ? S.lang : S.explanationLang) !== 'en';
      var ar = '', en = '';
      if (q && q.explanation && typeof q.explanation === 'object') {
        ar = q.explanation.ar || '';
        en = q.explanation.en || '';
      } else if (q && q.explanation) {
        var t = String(q.explanation);
        if (AR_RE.test(t)) ar = t; else en = t;
      }
      ar = ar || (q && q.explanation_ar) || '';
      en = en || (q && q.explanation_en) || '';
      if (rtlFirst) return ar || en || '';
      return en || ar || '';
    }
    function setDirectionalText(el, html, lang) {
      if (!el) return;
      el.innerHTML = html;
      el.dir = lang === 'en' ? 'ltr' : 'rtl';
      el.lang = lang === 'en' ? 'en' : 'ar';
    }
    function paintQuestionLanguage() {
      if (!vsState.questions || !vsState.questions.length) return;
      var q = vsState.questions[vsState.roundIndex];
      if (!q) return;
      var stems = stemPair(q);
      setDirectionalText($('vs-question-stem'), richHtml(stems[0] ? stems[0].t : ''), stems[0] ? stems[0].lang : 'ar');
      var box = $('vs-options-list');
      if (!box) return;
      var letters = qLetters();
      var btns = box.querySelectorAll('.vs-opt-btn');
      btns.forEach(function (btn, idx) {
        var pair = optsPair(q, idx);
        var text = pair[0] ? pair[0].t : '';
        var lang = pair[0] ? pair[0].lang : 'ar';
        var letterSpan = btn.querySelector('.vs-opt-letter');
        var textSpan = btn.querySelector('.vs-opt-text');
        btn.dir = lang === 'en' ? 'ltr' : 'rtl';
        if (letterSpan) letterSpan.textContent = letters[idx] || '';
        if (textSpan) {
          textSpan.innerHTML = richHtml(text);
          textSpan.dir = lang === 'en' ? 'ltr' : 'rtl';
          textSpan.lang = lang === 'en' ? 'en' : 'ar';
        }
      });
    }
    // Language toggle changes only the question and option content on screen and
    // in an open review. Explanations follow their own preference; chrome stays Arabic.
    function updateVsLanguage() {
      paintQuestionLanguage();
      var result = $('vs-result');
      if (result && !result.classList.contains('hidden')) {
        var review = $('vs-review');
        if (review && !review.classList.contains('hidden')) renderVsReview();
      }
    }

    // ---------- Lobby ----------
    function updateLegendInfo() {
      var info = $('vs-legend-info');
      if (!info) return;
      var id = vsState.selectedLegend;
      var meta = COUNT_NAMES[vsState.questionCount] || '';
      var legend = (id !== RANDOM_ID && botApi() && botApi().getLegend) ? botApi().getLegend(id) : null;
      if (id === RANDOM_ID) {
        info.textContent = 'منافس عشوائي من الأساطير الخمسة · ' + vsState.questionCount + ' أسئلة (' + meta + ') · أقصى مكافأة ' + format2(maxPerfFor(vsState.questionCount) + 1) + ' نقطة.';
        return;
      }
      if (legend) {
        var extra = (legend.archetype ? ' · ' + legend.archetype : '') + (legend.description ? ' — ' + legend.description : '');
        info.textContent = (legend.description ? legend.description : '') + (legend.archetype ? ' · ' + legend.archetype : '') + '';
      }
    }
    function selectLegend(legendId) {
      if (legendId !== RANDOM_ID && LEGEND_IDS.indexOf(legendId) < 0) legendId = LEGEND_IDS[0];
      vsState.selectedLegend = legendId;
      document.querySelectorAll('.vs-legend-card').forEach(function (card) {
        var on = card.getAttribute('data-legend') === legendId;
        card.classList.toggle('is-selected', on);
        card.setAttribute('aria-checked', on ? 'true' : 'false');
        card.setAttribute('tabindex', on ? '0' : '-1');
      });
      var legend = (legendId !== RANDOM_ID && botApi() && botApi().getLegend) ? botApi().getLegend(legendId) : null;
      var text = $('vs-start-legend-text');
      if (text) text.textContent = legendId === RANDOM_ID ? 'تحدَّ منافسًا عشوائيًا' : ('تحدَّ ' + (legend && legend.name ? legend.name : 'الأسطورة'));
      updateLegendInfo();
    }

    function setActiveTab(name) {
      var tabs = document.querySelectorAll('.vs-mode-tab[data-vs-tab]');
      tabs.forEach(function (t) {
        var on = t.getAttribute('data-vs-tab') === name;
        t.classList.toggle('is-active', on);
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.setAttribute('tabindex', on ? '0' : '-1');
      });
      var legends = $('vs-panel-legends');
      var live = $('vs-panel-live');
      if (legends) legends.classList.toggle('hidden', name !== 'legends');
      if (live) live.classList.toggle('hidden', name !== 'live');
    }
    function setupTabs() {
      var tabs = Array.prototype.slice.call(document.querySelectorAll('.vs-mode-tab[data-vs-tab]'));
      tabs.forEach(function (tab, idx) {
        tab.onclick = function () { setActiveTab(tab.getAttribute('data-vs-tab')); };
        tab.onkeydown = function (e) {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault();
          var next = idx;
          if (e.key === 'ArrowLeft') next = (idx + 1) % tabs.length;
          else if (e.key === 'ArrowRight') next = (idx - 1 + tabs.length) % tabs.length;
          else if (e.key === 'Home') next = 0;
          else if (e.key === 'End') next = tabs.length - 1;
          var target = tabs[next];
          if (target) { target.focus(); target.click(); }
        };
      });
      setActiveTab('legends');
    }

    function paintCountSlider(pos, count) {
      var maxPos = Math.max(0, COUNTS.length - 1);
      var p = Math.max(0, Math.min(maxPos, Number(pos) || 0));
      var slider = $('vs-count-slider');
      if (!slider) return;
      var color = difficultyColorAt(p);
      slider.dataset.level = String(Math.round(p));
      slider.style.setProperty('--vs-diff-color', color.hex);
      slider.style.setProperty('--vs-diff-rgb', color.rgb);
      slider.style.setProperty('--vs-diff-hot', color.hot);
      var handle = slider.querySelector('[role="slider"], .noUi-handle');
      if (handle) handle.setAttribute('aria-valuetext', COUNT_NAMES[count] || '');
    }
    function setQuestionCount(n, opts) {
      n = normalizeCount(n);
      opts = opts || {};
      vsState.questionCount = n;
      var idx = Math.max(0, COUNTS.indexOf(n));
      var maxPos = Math.max(0, COUNTS.length - 1);
      var pos = opts.sliderPos != null ? Math.max(0, Math.min(maxPos, Number(opts.sliderPos) || 0)) : idx;
      paintCountSlider(pos, n);
      var slider = $('vs-count-slider');
      if (slider && slider.noUiSlider && !opts.fromSlider) {
        var cur = Number(slider.noUiSlider.get());
        if (!isFinite(cur) || Math.abs(cur - pos) > 0.005) slider.noUiSlider.set(pos);
      }
      if (opts.persist !== false) saveCount();
      updateScopeNote();
      updateLegendInfo();
      updateRules();
    }
    function setupSlider() {
      var slider = $('vs-count-slider');
      if (!slider || !global.noUiSlider || slider.noUiSlider) return;
      var maxPos = Math.max(0, COUNTS.length - 1);
      global.noUiSlider.create(slider, {
        start: Math.max(0, COUNTS.indexOf(vsState.questionCount)),
        range: { min: 0, max: maxPos },
        step: 0.01,
        connect: [true, false],
        orientation: 'horizontal',
        direction: 'ltr',
        behaviour: 'tap-drag',
        animate: true,
        animationDuration: 220,
        keyboardSupport: true,
        ariaFormat: {
          to: function (v) {
            var idx = Math.max(0, Math.min(maxPos, Math.round(Number(v) || 0)));
            return COUNT_NAMES[COUNTS[idx]] || '';
          }
        },
        handleAttributes: [{ 'aria-label': 'طول التحدي' }]
      });
      var ns = slider.noUiSlider;
      var readPos = function (values) {
        var raw = Array.isArray(values) ? values[0] : values;
        return Math.max(0, Math.min(maxPos, Number(raw) || 0));
      };
      ns.on('slide', function (values) {
        var pos = readPos(values);
        var idx = Math.round(pos);
        var n = COUNTS[idx];
        var changed = n !== vsState.questionCount;
        setQuestionCount(n, { persist: changed, fromSlider: true, sliderPos: pos });
      });
      ns.on('change', function (values) {
        var pos = readPos(values);
        var idx = Math.round(pos);
        var n = COUNTS[idx];
        if (vsState.questionCount !== n) setQuestionCount(n, { persist: true, fromSlider: true, sliderPos: pos });
        if (Math.abs(pos - idx) > 0.005) ns.set(idx);
      });
      ns.on('set', function (values) {
        var pos = readPos(values);
        var idx = Math.round(pos);
        var n = COUNTS[idx];
        if (vsState.questionCount !== n) setQuestionCount(n, { persist: true, fromSlider: true, sliderPos: pos });
        else paintCountSlider(pos, n);
      });
      ns.on('start', function () { slider.classList.add('is-dragging'); });
      ns.on('end', function () { slider.classList.remove('is-dragging'); });
      slider.addEventListener('keydown', function (e) {
        if (!e.target || !e.target.closest || !e.target.closest('.noUi-handle')) return;
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        var idx = Math.max(0, COUNTS.indexOf(vsState.questionCount));
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'PageUp') idx = Math.min(COUNTS.length - 1, idx + 1);
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'PageDown') idx = Math.max(0, idx - 1);
        else if (e.key === 'Home') idx = 0;
        else if (e.key === 'End') idx = COUNTS.length - 1;
        setQuestionCount(COUNTS[idx], { persist: true });
      }, true);
    }

    function updateScopeNote() {
      var note = $('vs-scope-note');
      var ch = $('vs-select-chapter');
      var sub = $('vs-select-subject');
      if (!note) return;
      var label = ch && ch.options[ch.selectedIndex] ? ch.options[ch.selectedIndex].textContent : '';
      var isAll = !ch || ch.value === 'all';
      var subName = (sub && sub.options[sub.selectedIndex] && sub.options[sub.selectedIndex].textContent) || 'المادة';
      note.textContent = isAll ? 'جميع فصول ' + subName : (label || 'الفصل');
    }

    function updateRules() {
      var body = $('vs-rules-body');
      if (!body) return;
      var count = vsState.questionCount;
      var name = COUNT_NAMES[count];
      var maxScore = maxScoreFor(count);
      var perf = maxPerfFor(count);
      var need = minCorrectFor(count);
      body.innerHTML =
        '<ul>' +
        '<li><b>الطول:</b> ' + escapeHtml(name) + ' — ' + count + ' أسئلة، ' + Math.round(count * 30 / 60 * 10) / 10 + ' دقيقة كحد أقصى للإجابة.</li>' +
        '<li><b>النقاط:</b> 700 + حتى 300 حسب سرعة الإجابة؛ الإجابة الخاطئة أو انتهاء الوقت = 0، والجولة الأخيرة مضاعفة. أقصى نتيجة ' + maxScore + '.</li>' +
        '<li><b>المكافأة الأسبوعية:</b> الأداء حتى ' + format2(perf) + ' نقطة (الأسئلة الصحيحة الجديدة فقط، تُحتسب مرة واحدة أسبوعيًا) + ' + (count === 0 ? '' : '1') + ' للفوز أو 0.5 للتعادل عند ' + need + ' إجابات صحيحة جديدة على الأقل.</li>' +
        '<li><b>الحدود:</b> أول 5 مباريات مكتملة يوميًا فقط مؤهلة، وسقف المساهمة الأسبوعية 75 نقطة.</li>' +
        '<li><b>الانسحاب:</b> يُحسب خسارة بلا نقاط؛ من يفوز بانسحاب المنافس يحصل على نقاط الأداء فقط دون مكافأة الفوز.</li>' +
        '<li><b>الإيقاف المؤقت ضد صديق:</b> 30 ثانية لكل لاعب موزعة على طلبين كحد أقصى، ويبدأ بين الجولات.</li>' +
        '</ul>';
    }

    function setupLegendKeyboard() {
      var cards = Array.prototype.slice.call(document.querySelectorAll('.vs-legend-card'));
      cards.forEach(function (card, idx) {
        card.onclick = function () { selectLegend(card.getAttribute('data-legend')); };
        card.onkeydown = function (e) {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' ', 'Enter'].includes(e.key)) return;
          if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); card.click(); return; }
          e.preventDefault();
          var cols = 2;
          var next = idx;
          if (e.key === 'ArrowRight') next = idx - 1;
          else if (e.key === 'ArrowLeft') next = idx + 1;
          else if (e.key === 'ArrowDown') next = idx + cols;
          else if (e.key === 'ArrowUp') next = idx - cols;
          else if (e.key === 'Home') next = 0;
          else if (e.key === 'End') next = cards.length - 1;
          next = Math.max(0, Math.min(cards.length - 1, next));
          var target = cards[next];
          if (target) { target.focus(); selectLegend(target.getAttribute('data-legend')); }
        };
      });
    }
    function setupOptionKeyboard() {
      var box = $('vs-options-list');
      if (!box) return;
      box.onkeydown = function (e) {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
        var btns = Array.prototype.slice.call(box.querySelectorAll('.vs-opt-btn:not([disabled])'));
        if (!btns.length) return;
        var idx = btns.indexOf(document.activeElement);
        if (idx < 0) idx = 0;
        e.preventDefault();
        var next = idx;
        if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') next = (idx + 1) % btns.length;
        else if (e.key === 'ArrowUp' || e.key === 'ArrowRight') next = (idx - 1 + btns.length) % btns.length;
        btns[next].focus();
      };
    }

    function setupVsLobby() {
      var subSelect = $('vs-select-subject');
      var chSelect = $('vs-select-chapter');
      if (subSelect && S.index && Array.isArray(S.index.subjects) && S.index.subjects.length) {
        var data = scopeData();
        var stored = loadScope();
        var preferred = (stored.subject && data[stored.subject]) ? stored.subject
          : ((S.subjectFilter && data[S.subjectFilter]) ? S.subjectFilter : S.index.subjects[0].subject_id);
        subSelect.innerHTML = S.index.subjects.map(function (s) {
          return '<option value="' + escapeHtml(s.subject_id) + '">' + escapeHtml(s.subject_title || s.subject_id) + '</option>';
        }).join('');
        subSelect.value = preferred;
        var updateChapters = function (keepChapter) {
          if (!chSelect) return;
          var sid = subSelect.value;
          var info = data[sid];
          var chapters = (info && info.chapters) || [];
          var wanted = keepChapter || (subSelect._last ? 'all' : stored.chapter);
          chSelect.innerHTML = '<option value="all">جميع الفصول (المادة كاملة)</option>' + chapters.map(function (c) {
            var disabled = c.sourceOnly ? ' disabled' : '';
            var suffix = c.sourceOnly ? ' — غير متاح للتحدي' : '';
            return '<option value="' + escapeHtml(chapterValue(c.no)) + '"' + disabled + '>' + escapeHtml(c.label + ' — ' + c.eligible + ' سؤال' + suffix) + '</option>';
          }).join('');
          var exists = Array.prototype.some.call(chSelect.options, function (o) { return o.value === wanted && !o.disabled; });
          chSelect.value = exists ? wanted : 'all';
          chSelect.disabled = false;
          updateScopeNote();
        };
        subSelect.onchange = function () { subSelect._last = true; updateChapters('all'); saveScope(); };
        chSelect.onchange = function () { updateScopeNote(); saveScope(); };
        updateChapters(stored.chapter);
      }

      setupTabs();
      setupLegendKeyboard();
      setupSlider();
      setQuestionCount(loadCount(), { persist: false });
      selectLegend(vsState.selectedLegend);

      var btnStart = $('vs-btn-start-legend');
      if (btnStart) {
        btnStart.onclick = function () {
          var id = vsState.selectedLegend;
          if (id === RANDOM_ID) id = LEGEND_IDS[Math.floor(Math.random() * LEGEND_IDS.length)];
          startVsLegendDuel(id);
        };
      }

      LEGEND_IDS.forEach(function (key) {
        var el = $('vs-rival-' + key);
        if (el && botApi() && botApi().getRivalStats) {
          var st = botApi().getRivalStats(key);
          if (!st || st.played === 0) {
            el.textContent = 'لم تواجهه بعد';
          } else {
            el.textContent = st.wins + ' فوز · ' + st.losses + ' خسارة' + (st.ties ? (' · ' + st.ties + ' تعادل') : '');
          }
        }
      });

      var pins = [$('vs-pin-1'), $('vs-pin-2'), $('vs-pin-3'), $('vs-pin-4')].filter(Boolean);
      pins.forEach(function (p, idx) {
        p.oninput = function () {
          p.value = p.value.replace(/\D/g, '').slice(-1);
          if (p.value && idx < pins.length - 1) pins[idx + 1].focus();
        };
        p.onkeydown = function (e) {
          if (e.key === 'Backspace' && !p.value && idx > 0) pins[idx - 1].focus();
        };
        p.onpaste = function (e) {
          e.preventDefault();
          var text = (e.clipboardData || window.clipboardData).getData('text').replace(/\D/g, '').slice(0, 4);
          for (var i = 0; i < text.length && i < pins.length; i++) pins[i].value = text[i];
          if (text.length >= 4 && pins[3]) pins[3].focus();
        };
      });

      var btnCreate = $('vs-btn-create-room');
      if (btnCreate) {
        btnCreate.onclick = async function () {
          if (btnCreate.disabled || !liveAvailable()) return;
          var scope = selectedScope();
          if (!scope.subjectId) { toast('اختر مادة للتحدي', 'error'); return; }
          var count = vsState.questionCount;
          var token = ++vsState.createToken;
          btnCreate.disabled = true;
          try {
            var loaded = await ensureScopeBanks(scope.subjectId, scope.chapterId);
            if (token !== vsState.createToken || returnedHome()) return;
            var probe = gatherVsQuestions(scope.subjectId, scope.chapterId, 1, count);
            if (probe.length < count) {
              toast(!loaded ? 'تعذر إنشاء الغرفة: تحقق من الاتصال' : 'لا توجد أسئلة كافية في هذا النطاق لبدء الغرفة', 'error');
              return;
            }
            saveScope();
            var p = vsPlayerInfo();
            var version = S.contentVersion || (S.index && S.index.version) || '';
            var room = await global.PortalVS.createRoom(scope.subjectId, scope.chapterId, p.id, p.name, p.avatar, {
              questionCount: count, contentVersion: String(version), contentHash: ''
            });
            if (token !== vsState.createToken || returnedHome()) {
              try { global.PortalVS.cancelRoom(room.room_id, p.id).catch(function () {}); } catch (e) {}
              return;
            }
            room.question_count = normalizeCount(room.question_count || count);
            var seed = Number(room.seed) || 1;
            var questions = gatherVsQuestions(scope.subjectId, scope.chapterId, seed, room.question_count);
            if (questions.length < room.question_count) {
              try { global.PortalVS.cancelRoom(room.room_id, p.id).catch(function () {}); } catch (e) {}
              toast('لا توجد أسئلة كافية في هذا النطاق لبدء الغرفة', 'error');
              return;
            }
            room.manifest = buildManifest(questions);
            room.content_hash = room.manifest.content_hash;
            room.content_version = room.manifest.content_version;
            enterVsWaiting(room);
          } catch (e) {
            if (token === vsState.createToken) toast('تعذر إنشاء الغرفة: ' + ((e && e.message) || ''), 'error');
          } finally {
            if (token === vsState.createToken) btnCreate.disabled = !liveAvailable();
          }
        };
      }

      var btnJoin = $('vs-btn-join-room');
      var joinStatus = $('vs-join-status');
      if (btnJoin) {
        btnJoin.onclick = async function () {
          if (btnJoin.disabled || !liveAvailable()) return;
          var code = pins.map(function (p) { return p.value; }).join('');
          if (code.length < 4) {
            if (joinStatus) {
              joinStatus.textContent = 'يرجى إدخال الرمز المكون من 4 أرقام';
              joinStatus.classList.remove('hidden');
            }
            return;
          }
          if (joinStatus) joinStatus.classList.add('hidden');
          var token = ++vsState.joinToken;
          btnJoin.disabled = true;
          try {
            var p = vsPlayerInfo();
            var room = await global.PortalVS.joinRoom(code, p.id, p.name, p.avatar);
            if (token !== vsState.joinToken || returnedHome()) {
              try { global.PortalVS.leaveRoomRpc(room.room_id, p.id).catch(function () {}); } catch (e) {}
              return;
            }
            await enterVsArenaAsGuest(room, token);
          } catch (e) {
            if (token !== vsState.joinToken) return;
            if (joinStatus) {
              var em = (e && e.message) || '';
              joinStatus.textContent = em.indexOf('content_mismatch') >= 0 || em.indexOf('المحتوى') >= 0
                ? 'إصدار المحتوى مختلف بين الجهازين. حدّث الصفحة ثم أعد المحاولة.'
                : (em.indexOf('أسئلة') >= 0
                  ? em
                  : (em.indexOf('room_not_found') >= 0
                    ? 'تعذر الانضمام: لا توجد غرفة بهذا الرمز أو انتهت صلاحيتها'
                    : 'تعذر الانضمام: تعذر الاتصال بالخادم أو الغرفة غير متاحة الآن'));
              joinStatus.classList.remove('hidden');
            }
          } finally {
            if (token === vsState.joinToken) btnJoin.disabled = !liveAvailable();
          }
        };
      }

      var qrStream = null;
      var qrScanTimer = null;
      var stopQrScanner = function () {
        if (qrScanTimer) { cancelAnimationFrame(qrScanTimer); qrScanTimer = null; }
        if (qrStream) {
          try { qrStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} // audit-ignore: optional stream stop
          qrStream = null;
        }
        var modal = $('vs-qr-modal');
        if (modal) modal.classList.add('hidden');
        var video = $('vs-qr-video');
        if (video) video.srcObject = null;
      };
      vsState.qrStop = stopQrScanner;
      var startQrScanner = async function () {
        var modal = $('vs-qr-modal');
        var video = $('vs-qr-video');
        if (!modal || !video) return;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          toast('الكاميرا غير متاحة في هذا الجهاز', 'error');
          return;
        }
        try {
          modal.classList.remove('hidden');
          icons();
          qrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
          if (modal.classList.contains('hidden') || location.hash !== '#/vs') {
            try { qrStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
            qrStream = null;
            return;
          }
          video.srcObject = qrStream;
          await video.play();
          var canvas = document.createElement('canvas');
          var ctx2d = canvas.getContext('2d', { willReadFrequently: true });
          var detector = null;
          if ('BarcodeDetector' in window) {
            try { detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch (e) {} // audit-ignore: BarcodeDetector fallback
          }
          var checkCode = function (raw) {
            if (!raw) return false;
            var m = String(raw).match(/(?:#\/vs\/|^)([0-9]{4})$/);
            if (m && m[1]) {
              var code = m[1];
              stopQrScanner();
              for (var i = 0; i < code.length && i < pins.length; i++) pins[i].value = code[i];
              if (btnJoin) btnJoin.click();
              return true;
            }
            return false;
          };
          var scanFrame = async function () {
            if (!qrStream || video.readyState < 2) {
              qrScanTimer = requestAnimationFrame(scanFrame);
              return;
            }
            if (detector) {
              try {
                var barcodes = await detector.detect(video);
                if (barcodes && barcodes.length) {
                  for (var k = 0; k < barcodes.length; k++) {
                    if (checkCode(barcodes[k].rawValue)) return;
                  }
                }
              } catch (e) {} // audit-ignore: detector frame scan
            }
            if (window.jsQR && ctx2d) {
              if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
                canvas.width = video.videoWidth || 320;
                canvas.height = video.videoHeight || 320;
              }
              ctx2d.drawImage(video, 0, 0, canvas.width, canvas.height);
              try {
                var imgData = ctx2d.getImageData(0, 0, canvas.width, canvas.height);
                var res = window.jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'dontInvert' });
                if (res && res.data && checkCode(res.data)) return;
              } catch (e) {} // audit-ignore: canvas scan frame error
            }
            qrScanTimer = requestAnimationFrame(scanFrame);
          };
          qrScanTimer = requestAnimationFrame(scanFrame);
        } catch (err) {
          stopQrScanner();
          toast('تعذر الوصول إلى الكاميرا', 'error');
        }
      };
      var btnScan = $('vs-btn-scan-qr');
      if (btnScan) btnScan.onclick = startQrScanner;
      var btnCloseScan = $('vs-btn-close-scanner');
      if (btnCloseScan) btnCloseScan.onclick = stopQrScanner;
      var qrModal = $('vs-qr-modal');
      if (qrModal && !qrModal._wired) {
        qrModal._wired = true;
        qrModal.onclick = function (e) { if (e.target === qrModal) stopQrScanner(); };
      }

      Array.prototype.forEach.call(document.querySelectorAll('.vs-review-filter'), function (btn) {
        btn.onclick = function () {
          vsState.reviewFilter = btn.getAttribute('data-filter') || 'all';
          document.querySelectorAll('.vs-review-filter').forEach(function (b) {
            var on = b === btn;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
          });
          renderVsReview();
        };
      });
      setupOptionKeyboard();
      checkResumePrompt();
      icons();
    }

    function liveAvailable() {
      return !!(navigator.onLine && global.PortalVS && global.PortalVS.configured());
    }
    function buildManifest(questions) {
      var api = vsApi();
      if (api && api.buildContentManifest) {
        return api.buildContentManifest(questions, S.contentVersion || (S.index && S.index.version) || '');
      }
      return { question_count: (questions || []).length, content_version: '', content_hash: '', question_keys: [], question_answers: [] };
    }
    function setOfflineCard() {
      var offCard = $('vs-offline-card');
      var avail = liveAvailable();
      if (offCard) offCard.classList.toggle('hidden', avail);
      ['vs-btn-create-room', 'vs-btn-join-room', 'vs-btn-scan-qr'].forEach(function (id) {
        var button = $(id);
        if (button) button.disabled = !avail;
      });
    }

    function renderVs(hash) {
      var lobby = $('vs-lobby');
      var waiting = $('vs-waiting');
      var arena = $('vs-arena');
      var result = $('vs-result');
      setOfflineCard();
      if (!vsState.room) {
        if (lobby) lobby.classList.remove('hidden');
        if (waiting) waiting.classList.add('hidden');
        if (arena) arena.classList.add('hidden');
        if (result) result.classList.add('hidden');
        setupVsLobby();
        setupVsResultActions();
        var m = (hash || '').match(/^#\/vs\/([0-9]{4})$/);
        if (m && m[1]) {
          var code = m[1];
          var pins = [$('vs-pin-1'), $('vs-pin-2'), $('vs-pin-3'), $('vs-pin-4')].filter(Boolean);
          for (var i = 0; i < code.length && i < pins.length; i++) pins[i].value = code[i];
          if (pins[3]) pins[3].focus();
        }
        checkResumePrompt();
      }
      icons();
    }

    // ---------- Snapshots / resume ----------
    function currentRemainingMs() {
      if (!vsState.room || !vsState.roundDeadlineMs) return 0;
      if (vsState.resolved) return 0;
      return Math.max(0, Math.min(vsState.roundMs || roundMsDefault(), vsState.roundDeadlineMs - Date.now()));
    }
    function snapshotKey() { return LS_ACTIVE; }
    function removeSnapshot() {
      try { localStorage.removeItem(snapshotKey()); } catch (e) {}
    }
    function saveSnapshot() {
      if (!vsState.room || vsState.resultShown || vsState.leaveInProgress || vsState.finishedConfirmed) return;
      try {
        var p = vsPlayerInfo();
        if (vsState.isBot) {
          if (!vsState.phaseInMatch || !['countdown', 'arena'].includes(vsState.phaseInMatch)) return;
          var data = {
            v: 1, savedAt: Date.now(), owner: p.id, kind: 'bot',
            legendId: vsState.botLegend ? vsState.botLegend.id : '',
            subjectId: vsState.room.subject_id, chapterId: vsState.room.chapter_id,
            questionCount: vsState.questionCount, seed: vsState.room.seed,
            matchId: vsState.matchId,
            questionKeys: (vsState.questions || []).map(function (q) { return q._vsKey; }),
            roundIndex: vsState.roundIndex,
            myScore: vsState.myScore, oppScore: vsState.oppScore,
            botStreak: vsState.botStreak,
            roundRemainingMs: vsState.botPaused ? vsState.botPauseRemainingMs : currentRemainingMs(),
            roundResolved: !!vsState.resolved,
            myAnswers: (vsState.myAnswers || []).map(function (a) {
              if (!a) return null;
              return { qKey: a.qKey, pick: a.pick, correct: a.correct, timeMs: a.timeMs, score: a.score };
            }),
            botPaused: !!vsState.botPaused,
            myLockedIn: !!(vsState.myLockedIn && !vsState.resolved),
            myPick: typeof vsState.myPick === 'number' ? vsState.myPick : null,
            myTimeMs: Number(vsState.myTimeMs) || 0,
            paused: !!vsState.botPaused || vsState.opponentLeaveFrozenMs > 0
          };
          localStorage.setItem(snapshotKey(), JSON.stringify(data));
        } else {
          if (!vsState.matchActive && vsState.phaseInMatch !== 'waiting') return;
          var r = vsState.room || {};
          var data2 = {
            v: 1, savedAt: Date.now(), owner: p.id, kind: 'live',
            room_id: r.room_id, role: vsState.role, matchId: vsState.matchId,
            room_token: (r.room_token || (vsApi() && vsApi().getRoomToken && vsApi().getRoomToken())) || '',
            room: {
              room_id: r.room_id, code: r.code, seed: r.seed,
              subject_id: r.subject_id, chapter_id: r.chapter_id,
              question_count: vsState.questionCount,
              content_version: r.content_version || '', content_hash: r.content_hash || '',
              host_id: r.host_id, host_name: r.host_name, host_avatar: r.host_avatar,
              guest_id: r.guest_id, guest_name: r.guest_name, guest_avatar: r.guest_avatar
            },
            roundIndex: vsState.roundIndex,
            lockedAnswer: vsState.myLockedIn ? { pick: vsState.myPick, timeMs: vsState.myTimeMs } : null
          };
          localStorage.setItem(snapshotKey(), JSON.stringify(data2));
        }
      } catch (e) {}
    }
    function loadSnapshot() {
      try {
        var raw = JSON.parse(localStorage.getItem(snapshotKey()) || 'null');
        if (!raw || raw.v !== 1) return null;
        var owner = vsPlayerInfo().id;
        if (raw.owner && raw.owner !== owner) return null;
        if (Date.now() - (Number(raw.savedAt) || 0) > 6 * 3600000) { removeSnapshot(); return null; }
        return raw;
      } catch (e) { return null; }
    }
    function checkResumePrompt() {
      var banner = $('vs-resume-banner');
      if (!banner) return;
      if (vsState.room) { banner.classList.add('hidden'); return; }
      var snap = loadSnapshot();
      if (!snap) { banner.classList.add('hidden'); return; }
      vsState.resumePrompt = snap;
      var text = $('vs-resume-text');
      var btnResume = $('vs-btn-resume-match');
      var btnDiscard = $('vs-btn-discard-match');
      if (text) {
        if (snap.kind === 'bot') {
          var leg = botApi() && botApi().getLegend ? botApi().getLegend(snap.legendId) : null;
          text.textContent = 'لديك تحدٍّ غير مكتمل مع ' + ((leg && leg.name) || 'منافس') + ' — الجولة ' + (Number(snap.roundIndex) + 1) + ' من ' + snap.questionCount + '.';
          if (btnResume) btnResume.textContent = 'استئناف التحدي';
          if (btnDiscard) btnDiscard.textContent = 'انسحاب وتجاهل';
        } else {
          text.textContent = 'لديك مباراة مباشرة سابقة. يمكنك محاولة استعادتها أو الانسحاب منها.';
          if (btnResume) btnResume.textContent = 'استعادة المباراة';
          if (btnDiscard) btnDiscard.textContent = 'انسحاب وتجاهل';
        }
      }
      banner.classList.remove('hidden');
      if (btnResume && !btnResume._wiredResume) {
        btnResume._wiredResume = true;
        btnResume.onclick = function () { resumeFromPrompt(); };
      }
      if (btnDiscard && !btnDiscard._wiredResume) {
        btnDiscard._wiredResume = true;
        btnDiscard.onclick = function () { discardResumePrompt(); };
      }
    }
    function hideResumePrompt() {
      var banner = $('vs-resume-banner');
      if (banner) banner.classList.add('hidden');
      vsState.resumePrompt = null;
    }
    async function resumeFromPrompt() {
      var snap = vsState.resumePrompt || loadSnapshot();
      if (!snap) { hideResumePrompt(); return; }
      var btn = $('vs-btn-resume-match');
      if (btn) btn.disabled = true;
      try {
        if (snap.kind === 'bot') {
          var loaded = await ensureScopeBanks(snap.subjectId, snap.chapterId);
          var questions = findQuestionsByKeys(snap.questionKeys || []);
          if (questions.length !== snap.questionCount) {
            if (!loaded) { toast('تعذر الاستئناف: تحقق من الاتصال', 'error'); return; }
            toast('تعذر استئناف التحدي: لم تعد الأسئلة متاحة', 'error');
            removeSnapshot(); hideResumePrompt();
            return;
          }
          var legend = botApi() && botApi().getLegend ? botApi().getLegend(snap.legendId) : null;
          if (!legend) { removeSnapshot(); hideResumePrompt(); return; }
          hideResumePrompt();
          clearAllMatchTimers();
          vsState.isBot = true;
          vsState.botLegend = legend;
          vsState.botStreak = Number(snap.botStreak) || 0;
          vsState.botDecision = null;
          vsState.room = { room_id: 'legend_' + legend.id, subject_id: snap.subjectId, chapter_id: snap.chapterId, seed: snap.seed, question_count: snap.questionCount };
          vsState.role = 'host';
          vsState.questionCount = normalizeCount(snap.questionCount);
          vsState.questions = questions;
          vsState.matchId = snap.matchId || randomId('bot_' + legend.id);
          vsState.recordId = null;
          vsState.myScore = Number(snap.myScore) || 0;
          vsState.oppScore = Number(snap.oppScore) || 0;
          vsState.myAnswers = (snap.myAnswers || []).map(function (a, idx) {
            if (!a) return null;
            return { q: questions[idx] || null, qKey: a.qKey, pick: a.pick, correct: !!a.correct, timeMs: a.timeMs, score: a.score };
          });
          vsState.opponent = { user_id: 'legend:' + legend.id, name: legend.name, avatar: legend.avatar };
          vsState.matchRecorded = false;
          vsState.rewardInfo = null;
          vsState.resultShown = false;
          vsState.resolved = false;
          vsState.matchActive = true;
          var p = vsPlayerInfo();
          if (adaptiveOwner !== p.id) { adaptiveOwner = p.id; adaptiveProfiles = {}; }
          vsState.adaptiveSubject = snap.subjectId;
          vsState.adaptiveOwner = p.id;
          var adaptive = global.PortalVSAdaptive;
          var profile = adaptive && (adaptiveProfiles[snap.subjectId] || adaptive.createProfile());
          vsState.adaptiveOffset = profile ? adaptive.difficulty(profile).offset : 0;
          showArenaView(p, legend);
          if (snap.roundResolved) {
            if (Number(snap.roundIndex) >= questions.length - 1) {
              showVsResult({ finishReason: 'completed' });
            } else {
              startVsRound(Number(snap.roundIndex) + 1);
            }
          } else {
            var defaultRound = (vsApi() && Number(vsApi().ROUND_MS)) || 30000;
            startVsRound(Number(snap.roundIndex), { remainingMs: Math.max(1500, Number(snap.roundRemainingMs) || defaultRound) });
            if (snap.myLockedIn && !vsState.resolved && vsState.roundIndex === Number(snap.roundIndex)) {
              // Restore an answer that was already locked before the reload.
              vsState.myLockedIn = true;
              vsState.myPick = typeof snap.myPick === 'number' ? snap.myPick : -1;
              vsState.myTimeMs = Math.max(0, Math.min(vsState.roundMs, Number(snap.myTimeMs) || 0));
              var optBox = $('vs-options-list');
              if (optBox) {
                optBox.querySelectorAll('.vs-opt-btn').forEach(function (b, i) {
                  b.disabled = true;
                  if (i === vsState.myPick && vsState.myPick >= 0) { b.classList.add('picked'); b.setAttribute('aria-checked', 'true'); }
                });
              }
              // startVsRound saves before this restored lock is applied; persist
              // again so a second reload cannot turn the submitted answer into an
              // unanswered round.
              saveSnapshot();
              if (vsState.oppLockedIn) resolveVsRound();
              else if (vsApi() && vsState.isBot) scheduleTimeoutGrace();
            }
          }
        } else {
          await resumeLiveMatch(snap);
        }
      } catch (e) {
        toast('تعذر الاستئناف: ' + ((e && e.message) || ''), 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    }
    async function resumeLiveMatch(snap) {
      var api = vsApi();
      if (!api || !api.getRoom) { toast('تحتاج إنترنت لاستعادة المباراة', 'error'); return; }
      if (api.setRoomToken) api.setRoomToken(snap.room_token || (snap.room && snap.room.room_token) || '');
      var p = vsPlayerInfo();
      var info = await api.getRoom(snap.room_id, p.id);
      if (!info || info.ok === false) { removeSnapshot(); hideResumePrompt(); toast('لم تعد المباراة متاحة', 'info'); return; }
      if (info.status === 'completed') {
        hideResumePrompt(); removeSnapshot();
        // Rebuild result (including review answers) from the server state without replaying the match.
        var cSub = info.subject_id || (snap.room && snap.room.subject_id);
        var cCh = info.chapter_id || (snap.room && snap.room.chapter_id);
        var cCount = normalizeCount(info.question_count || (snap.room && snap.room.question_count));
        vsState.room = Object.assign({}, snap.room, { room_id: snap.room_id, question_count: cCount });
        vsState.role = info.role || snap.role;
        vsState.questionCount = cCount;
        vsState.isBot = false;
        vsState.matchId = 'live_' + snap.room_id;
        vsState.recordId = 'live_' + snap.room_id + '_' + p.id;
        vsState.opponent = vsState.role === 'host'
          ? { user_id: info.guest_id, name: info.guest_name || 'المنافس', avatar: info.guest_avatar || '' }
          : { user_id: info.host_id, name: info.host_name || 'المنافس', avatar: info.host_avatar || '' };
        vsState.myScore = vsState.role === 'host' ? (Number(info.host_score) || 0) : (Number(info.guest_score) || 0);
        vsState.oppScore = vsState.role === 'host' ? (Number(info.guest_score) || 0) : (Number(info.host_score) || 0);
        try {
          await ensureScopeBanks(cSub, cCh);
          var cQs = gatherVsQuestions(cSub, cCh, info.seed || snap.room.seed || 1, cCount);
          vsState.questions = cQs;
          vsState.myAnswers = [];
          var myObj = info.my_answers || {};
          var oppObj = (vsState.role === 'host' ? info.guest_answers : info.host_answers) || {};
          vsState.oppAnswers = {};
          Object.keys(myObj).forEach(function (rk) {
            var a = myObj[rk] || {};
            var ri = Number(rk);
            vsState.myAnswers[ri] = {
              q: cQs[ri] || null, qKey: (cQs[ri] && cQs[ri]._vsKey) || ('r' + ri),
              pick: Number(a.pick), correct: !!a.correct, timeMs: Number(a.timeMs) || 0, score: Number(a.score) || 0
            };
            if (oppObj[rk]) vsState.oppAnswers[ri] = Number(oppObj[rk].pick);
          });
        } catch (e) {
          vsState.questions = [];
          vsState.myAnswers = [];
        }
        vsState.matchRecorded = false;
        vsState.rewardInfo = null;
        vsState.finishReason = info.finish_reason || 'completed';
        applyServerOutcome(info, { record: true, fromResume: true });
        return;
      }
      if (info.status === 'abandoned') {
        removeSnapshot();
        hideResumePrompt();
        toast('أُلغيت الغرفة', 'info');
        return;
      }
      if (info.status === 'waiting' || (info.status === 'active' && !info.match_started_at)) {
        removeSnapshot(); hideResumePrompt();
        var scopeSub = info.subject_id || snap.room.subject_id;
        var scopeCh = info.chapter_id || snap.room.chapter_id;
        var rCount = normalizeCount(info.question_count || snap.room.question_count);
        var loadedW = await ensureScopeBanks(scopeSub, scopeCh);
        if (!loadedW) { toast('تعذر الاستئناف: تحقق من الاتصال', 'error'); return; }
        var roomData = Object.assign({}, snap.room, info, {
          ok: true, room_id: snap.room_id, code: info.code || snap.room.code,
          seed: info.seed || snap.room.seed, question_count: rCount, rejoin: true
        });
        if ((info.role || snap.role) === 'host') {
          var qs = gatherVsQuestions(scopeSub, scopeCh, roomData.seed, rCount);
          roomData.manifest = buildManifest(qs);
          enterVsWaiting(roomData);
        } else {
          await enterVsArenaAsGuest(roomData);
        }
        return;
      }
      // active
      var sub = info.subject_id || snap.room.subject_id;
      var ch = info.chapter_id || snap.room.chapter_id;
      var loaded2 = await ensureScopeBanks(sub, ch);
      if (!loaded2) { toast('تعذر الاستئناف: تحقق من الاتصال', 'error'); return; }
      var count = normalizeCount(info.question_count || snap.room.question_count);
      var questions = gatherVsQuestions(sub, ch, info.seed || snap.room.seed, count);
      if (questions.length < count) { toast('لا توجد أسئلة كافية لاستعادة المباراة', 'error'); return; }
      var restoredManifest = buildManifest(questions);
      if (info.content_hash && restoredManifest.content_hash !== info.content_hash) {
        toast('تغيّر محتوى الأسئلة. تعذّر استعادة المباراة.', 'error');
        return;
      }
      hideResumePrompt();
      clearAllMatchTimers();
      vsState.room = Object.assign({}, snap.room, info, { room_id: snap.room_id, question_count: count });
      vsState.role = info.role || snap.role;
      vsState.isBot = false;
      vsState.questionCount = count;
      vsState.questions = questions;
      vsState.manifest = restoredManifest;
      vsState.matchId = 'live_' + snap.room_id;
      vsState.recordId = 'live_' + snap.room_id + '_' + p.id;
      vsState.opponent = vsState.role === 'host'
        ? { user_id: info.guest_id, name: info.guest_name || 'المنافس', avatar: info.guest_avatar || '' }
        : { user_id: info.host_id, name: info.host_name || 'المنافس', avatar: info.host_avatar || '' };
      vsState.myScore = vsState.role === 'host' ? (Number(info.host_score) || 0) : (Number(info.guest_score) || 0);
      vsState.oppScore = vsState.role === 'host' ? (Number(info.guest_score) || 0) : (Number(info.host_score) || 0);
      var myAnsObj = info.my_answers || {};
      var oppAnsObj = (vsState.role === 'host' ? info.guest_answers : info.host_answers) || {};
      vsState.myAnswers = [];
      vsState.oppAnswers = {};
      Object.keys(myAnsObj).forEach(function (rk) {
        var a = myAnsObj[rk] || {};
        var ri = Number(rk);
        vsState.myAnswers[ri] = {
          q: questions[ri] || null, qKey: (questions[ri] && questions[ri]._vsKey) || ('r' + ri),
          pick: Number(a.pick), correct: !!a.correct, timeMs: Number(a.timeMs) || 0, score: Number(a.score) || 0
        };
      });
      Object.keys(oppAnsObj).forEach(function (rk) {
        vsState.oppAnswers[Number(rk)] = Number(oppAnsObj[rk] && oppAnsObj[rk].pick);
      });
      vsState.matchRecorded = false;
      vsState.rewardInfo = null;
      vsState.finishReason = null;
      vsState.resultShown = false;
      vsState.resolved = false;
      vsState.matchActive = true;
      hideResumePrompt();
      showArenaView(p, vsState.opponent);
      renderDots(count);
      var serverRound = Math.max(0, Math.min(count - 1, Number(info.current_round) || 0));
      var resumeRemain = 30000;
      if (info.round_started_at && info.server_now) {
        var sNow = new Date(info.server_now).getTime(), sStart = new Date(info.round_started_at).getTime();
        if (isFinite(sNow) && isFinite(sStart)) resumeRemain = Math.max(1500, Math.min(30000, 30000 - (sNow - sStart)));
      }
      connectLiveRoom(vsState.room, vsState.role, p);
      if (info.round_started_at) {
        // A committed answer is final. A local lock may still be waiting for
        // the opponent; neither case grants a fresh choice on reload.
        var committed = myAnsObj[serverRound];
        var locked = committed || (snap.roundIndex === serverRound && snap.lockedAnswer);
        startVsRound(serverRound, { remainingMs: resumeRemain, lockedAnswer: locked });
        if (committed) {
          clearRoundTimer();
          vsState.resolved = true;
          if (serverRound === count - 1) {
            if (vsState.role === 'host') finishLiveMatchAsHost();
            else guestPollForResult(true, 0);
          } else if (vsState.role === 'host') {
            hostStartNextRound(serverRound + 1);
          }
        }
      } else if (vsState.role === 'host') {
        hostStartRound(serverRound);
      } else {
        vsState.phaseInMatch = 'countdown';
        resyncFromServer();
      }
      toast('تمت استعادة المباراة', 'success');
    }
    async function discardResumePrompt() {
      var snap = vsState.resumePrompt || loadSnapshot();
      hideResumePrompt();
      removeSnapshot();
      if (!snap) return;
      var p = vsPlayerInfo();
      if (snap.kind === 'bot') {
        recordForfeitForExit({
          opponentId: 'legend:' + snap.legendId,
          opponentName: (botApi() && botApi().getLegend ? botApi().getLegend(snap.legendId).name : 'المنافس'),
          subjectId: snap.subjectId, arena: 'bot', questionCount: snap.questionCount,
          matchId: snap.matchId, answers: []
        });
      } else if (snap.kind === 'live') {
        if (global.PortalVS && global.PortalVS.setRoomToken) {
          global.PortalVS.setRoomToken(snap.room_token || (snap.room && snap.room.room_token) || '');
        }
        try {
          var infoD = await global.PortalVS.getRoom(snap.room_id, p.id);
          if (infoD && infoD.status === 'active') {
            try { await global.PortalVS.forfeitMatch(snap.room_id, p.id, 'forfeit'); } catch (eF) {
              if (window.PortalLog) window.PortalLog.info('vs discard forfeit', String((eF && eF.message) || eF));
            }
            recordForfeitForExit({
              arena: 'live', subjectId: (snap.room && snap.room.subject_id) || '',
              chapterId: (snap.room && snap.room.chapter_id) || 'all',
              questionCount: normalizeCount(snap.room && snap.room.question_count),
              opponentId: String(infoD.host_id === p.id ? infoD.guest_id : infoD.host_id),
              opponentName: String(infoD.host_id === p.id ? infoD.guest_name : infoD.host_name),
              matchId: 'live_' + snap.room_id + '_' + p.id
            });
          }
        } catch (e) { // audit-ignore: optional stale room cleanup
          if (window.PortalLog) window.PortalLog.info('vs discard', String((e && e.message) || e));
        }
      }
      toast('تم تجاهل المحاولة السابقة', 'info');
    }

    function showArenaView(me, opponent) {
      $('vs-lobby').classList.add('hidden');
      $('vs-waiting').classList.add('hidden');
      $('vs-result').classList.add('hidden');
      $('vs-arena').classList.remove('hidden');
      renderArenaPlayers(me, opponent);
      renderDots(vsState.questions.length || vsState.questionCount);
      updateArenaBar();
      icons();
    }

    // ---------- Arena rendering ----------
    function renderDots(count) {
      var bar = $('vs-round-dots-bar');
      if (!bar) return;
      count = Math.max(1, Number(count) || 5);
      bar.innerHTML = '';
      bar.style.gridTemplateColumns = 'repeat(' + count + ', minmax(0, 1fr))';
      bar.setAttribute('aria-label', 'تقدم الجولات: ' + count + ' جولات');
      for (var i = 0; i < count; i++) {
        var dot = document.createElement('span');
        dot.className = 'vs-dot' + (i === 0 ? ' is-current' : '');
        dot.id = 'vs-dot-' + i;
        dot.title = 'الجولة ' + (i + 1) + (i === count - 1 ? ' — نقاط مضاعفة' : '');
        bar.appendChild(dot);
      }
    }
    function updateDotsForRound(roundIndex) {
      var count = (vsState.questions && vsState.questions.length) || vsState.questionCount;
      for (var i = 0; i < count; i++) {
        var dot = $('vs-dot-' + i);
        if (!dot) continue;
        if (i === roundIndex) {
          if (!dot.classList.contains('is-correct-dot') && !dot.classList.contains('is-wrong-dot')) dot.className = 'vs-dot is-current';
        } else if (i > roundIndex) {
          dot.className = 'vs-dot';
        }
      }
    }
    function renderArenaPlayers(me, opponent) {
      var meName = $('vs-me-name');
      var meScore = $('vs-me-score');
      var meAv = $('vs-me-avatar');
      var meBadge = $('vs-me-badge');
      var oppName = $('vs-opp-name');
      var oppScore = $('vs-opp-score');
      var oppAv = $('vs-opp-avatar');
      var oppBadge = $('vs-opp-badge');
      var oppBubble = $('vs-opp-locked-bubble');
      if (meName) meName.textContent = me.name || 'أنت';
      if (meScore) meScore.textContent = String(vsState.myScore || 0);
      if (meBadge) meBadge.textContent = 'أنت';
      if (meAv) {
        if (me.avatar) {
          meAv.textContent = '';
          meAv.className = 'vs-pod-avatar avatar-default';
          meAv.style.backgroundImage = 'url("' + String(me.avatar).replace(/"/g, '%22') + '"),url("assets/avatar-default.svg")';
        } else {
          meAv.style.backgroundImage = '';
          meAv.className = 'vs-pod-avatar';
          meAv.textContent = ((me.name || 'أ').trim()[0] || 'أ').toUpperCase();
        }
      }
      if (oppName) oppName.textContent = (opponent && opponent.name) || 'المنافس';
      if (oppScore) oppScore.textContent = String(vsState.oppScore || 0);
      if (oppAv) {
        var legend = vsState.isBot ? vsState.botLegend : null;
        if (legend && legend.avatar && legend.avatar.indexOf('/') !== -1) {
          oppAv.className = 'vs-pod-avatar avatar-default';
          oppAv.style.backgroundImage = 'url("' + legend.avatar + '"),url("assets/avatar-default.svg")';
          oppAv.textContent = '';
        } else if (opponent && opponent.avatar) {
          oppAv.className = 'vs-pod-avatar avatar-default';
          oppAv.style.backgroundImage = 'url("' + String(opponent.avatar).replace(/"/g, '%22') + '"),url("assets/avatar-default.svg")';
          oppAv.textContent = '';
        } else {
          oppAv.style.backgroundImage = '';
          oppAv.className = 'vs-pod-avatar';
          oppAv.textContent = (((opponent && opponent.name) || 'م').trim()[0] || 'م').toUpperCase();
        }
      }
      if (oppBadge) {
        oppBadge.className = 'vs-pod-tag';
        oppBadge.textContent = vsState.isBot ? 'يقرأ' : 'المنافس';
      }
      if (oppBubble) oppBubble.classList.add('hidden');
    }
    function updateArenaBar() {
      var status = $('vs-arena-status');
      if (status) {
        var txt = '';
        if (vsState.isBot) txt = 'تحدي الأسطورة · ' + vsState.questionCount + ' أسئلة';
        else if (vsState.connection === 'reconnecting') txt = 'جاري إعادة الاتصال...';
        else if (vsState.opponentLeaveTimer) txt = 'بانتظار عودة المنافس';
        else if (vsState.pause.status === 'active') txt = 'إيقاف مؤقت';
        else if (vsState.pause.status === 'pending') txt = 'إيقاف بعد الجولة';
        else txt = 'متصل · ' + vsState.questionCount + ' أسئلة';
        status.textContent = txt;
      }
      updatePauseButton();
    }
    function updatePauseButton() {
      var btn = $('vs-btn-pause');
      if (!btn) return;
      if (vsState.isBot) {
        btn.disabled = !!vsState.botPaused || vsState.resolved || vsState.resultShown;
        btn.setAttribute('aria-label', 'إيقاف مؤقت');
        btn.title = 'إيقاف مؤقت';
        return;
      }
      var left = Math.max(0, Math.round((vsState.pause.budgetMs || 0) / 1000));
      var used = vsState.pause.requestsUsed || 0;
      var exhausted = left <= 0 || used >= PAUSE_MAX_REQ;
      btn.disabled = exhausted || vsState.pause.status !== 'none' || vsState.resolved || vsState.resultShown;
      btn.setAttribute('aria-label', 'إيقاف مؤقت — المتبقي ' + left + ' ثانية و' + (PAUSE_MAX_REQ - used) + ' طلب');
      btn.title = 'إيقاف مؤقت · ' + left + ' ث · طلبات ' + used + '/' + PAUSE_MAX_REQ;
    }
    function updateConnectionBanner(text) {
      var banner = $('vs-connection-banner');
      if (!banner) return;
      var span = banner.querySelector('.vs-banner-text');
      if (text) {
        if (span) span.textContent = text; else banner.textContent = text;
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }
    }
    function updatePauseBanner(text) {
      var b = $('vs-pause-banner');
      if (!b) return;
      if (text) { b.textContent = text; b.classList.remove('hidden'); }
      else b.classList.add('hidden');
    }

    // ---------- Player flow: bot and live start ----------
    async function startVsLegendDuel(legendId, fixedSettings) {
      if (vsState.starting) return;
      if (!botApi()) return;
      var legend = botApi().getLegend(legendId || vsState.selectedLegend);
      if (!legend) return;
      var scope = fixedSettings ? { subjectId: fixedSettings.subjectId, chapterId: fixedSettings.chapterId }
        : selectedScope();
      var subId = scope.subjectId || ((S.index && S.index.subjects && S.index.subjects[0] && S.index.subjects[0].subject_id) || 'all');
      var chId = scope.chapterId || 'all';
      var count = normalizeCount(fixedSettings ? fixedSettings.questionCount : vsState.questionCount);
      var btn = $('vs-btn-start-legend');
      vsState.starting = true;
      if (btn) btn.disabled = true;
      try {
        var scopeLoaded = await ensureScopeBanks(subId, chId);
        var seed = Math.floor(Math.random() * 1000000) + 1;
        var avoid = loadRecent();
        var questions = gatherVsQuestions(subId, chId, seed, count, { avoidKeys: avoid });
        if (!scopeLoaded && questions.length < count) {
          toast('تعذر تحميل أسئلة هذا النطاق. تحقق من الاتصال وحاول مجدداً', 'error');
          return;
        }
        if (questions.length < count) {
          toast('لا توجد أسئلة كافية في هذا النطاق لبدء التحدي', 'error');
          return;
        }
        saveScope();
        if (!fixedSettings) saveCount();
        rememberRecent(questions.map(function (q) { return q._vsKey; }));
        clearAllMatchTimers();
        var p = vsPlayerInfo();
        if (adaptiveOwner !== p.id) { adaptiveOwner = p.id; adaptiveProfiles = {}; }
        var adaptive = global.PortalVSAdaptive;
        var profile = adaptive && (adaptiveProfiles[subId] || adaptive.createProfile());
        vsState.adaptiveSubject = subId;
        vsState.adaptiveOwner = p.id;
        vsState.adaptiveOffset = profile ? adaptive.difficulty(profile).offset : 0;
        vsState.isBot = true;
        vsState.botLegend = legend;
        vsState.botStreak = 0;
        vsState.botDecision = null;
        vsState.botPaused = false;
        vsState.room = {
          room_id: randomId('legend_' + legend.id),
          subject_id: subId,
          chapter_id: chId,
          seed: seed,
          question_count: count
        };
        vsState.role = 'host';
        vsState.questionCount = count;
        vsState.questions = questions;
        vsState.matchId = randomId('bot_' + legend.id);
        vsState.lastSettings = { subjectId: subId, chapterId: chId, questionCount: count, legendId: legend.id };
        resetMatchFieldsForNewMatch(p, legend, count);
        vsState.opponent = { user_id: 'legend:' + legend.id, name: legend.name, avatar: legend.avatar };
        vsState.manifest = null;
        vsState.phaseInMatch = 'countdown';
        vsState.matchActive = true;
        $('vs-lobby').classList.add('hidden');
        $('vs-waiting').classList.remove('hidden');
        $('vs-arena').classList.add('hidden');
        $('vs-result').classList.add('hidden');
        var waitTitle = $('vs-waiting-title');
        if (waitTitle) waitTitle.textContent = 'جاري تجهيز التحدي مع ' + legend.name + '...';
        var codeEl = $('vs-waiting-code');
        if (codeEl) codeEl.textContent = '----';
        var qrWrap = $('vs-qr-container');
        if (qrWrap) qrWrap.innerHTML = '';
        var waitingMeta = $('vs-waiting-meta');
        if (waitingMeta) waitingMeta.textContent = scopeLabel(subId, chId) + ' · ' + count + ' أسئلة';
        var waitingCd = $('vs-waiting-countdown');
        if (waitingCd) waitingCd.classList.add('hidden');
        var btnCancel = $('vs-btn-cancel-waiting');
        if (btnCancel) {
          btnCancel.onclick = function () {
            clearAllMatchTimers();
            vsState.room = null;
            vsState.isBot = false;
            vsState.botLegend = null;
            vsState.matchActive = false;
            vsState.phaseInMatch = 'lobby';
            vsState.resolved = true;
            $('vs-waiting').classList.add('hidden');
            $('vs-arena').classList.add('hidden');
            $('vs-lobby').classList.remove('hidden');
            setOfflineCard();
          };
        }
        var countdownToken = ++vsState.startedAtCountdownToken;
        showArenaView(p, legend);
        vsState.phaseInMatch = 'countdown';
        runCountdown(matchCountdownMs(), countdownToken, function () {
          if (!vsState.room || !vsState.isBot || countdownToken !== vsState.startedAtCountdownToken) return;
          vsState.phaseInMatch = 'arena';
          vsState.matchActive = true;
          startVsRound(0);
        });
      } finally {
        vsState.starting = false;
        if (btn) btn.disabled = false;
      }
    }
    function resetMatchFieldsForNewMatch(p, opponent, count) {
      vsState.myScore = 0;
      vsState.oppScore = 0;
      vsState.myAnswers = [];
      vsState.oppAnswers = {};
      vsState.myPick = null;
      vsState.oppPick = null;
      vsState.roundIndex = 0;
      vsState.roundStartMs = 0;
      vsState.roundDeadlineMs = 0;
      vsState.questionCount = count;
      vsState.matchRecorded = false;
      vsState.rewardInfo = null;
      vsState.recordId = null;
      vsState.resultShown = false;
      vsState.resolved = false;
      vsState.matchActive = false;
      vsState.finishReason = null;
      vsState.forfeited = false;
      vsState.forfeitWin = false;
      vsState.finishSyncing = false;
      vsState.finishConfirmed = false;
      vsState.finishError = false;
      vsState.pendingAnswers = [];
      vsState.failedAnswers = [];
      vsState.startedCountdown = false;
      vsState.pausePending = null;
      vsState.opponentLeaveFrozenMs = 0;
      vsState.opponentLeaveTotalMs = 0;
      vsState.pause = {
        status: 'none', pauseId: null, requesterId: null, nextRound: null,
        endsAt: 0, durationMs: 0, startedAt: 0,
        budgetMs: PAUSE_BUDGET, requestsUsed: 0,
        tickTimer: null, endingTimer: null, savedRoundMs: 0
      };
      vsState.rematch = { outbound: false, incoming: false, timer: null, acceptTimer: null, settings: null };
      hidePauseOverlay();
      updatePauseBanner('');
      updateConnectionBanner('');
    }
    function runCountdown(durationMs, token, done) {
      var overlay = $('vs-countdown-overlay');
      var num = $('vs-countdown-num');
      var arena = $('vs-arena');
      if (vsState.countdownTimer) { clearInterval(vsState.countdownTimer); vsState.countdownTimer = null; }
      if (overlay) overlay.classList.remove('hidden');
      if (arena) arena.classList.add('is-counting');
      if (num) num.textContent = '3';
      var left = Math.max(1, Math.round(durationMs / 1000));
      var started = Date.now();
      var tick = function () {
        var elapsed = Date.now() - started;
        var remain = Math.max(0, durationMs - elapsed);
        var sec = Math.max(1, Math.ceil(remain / 1000));
        if (num) num.textContent = String(sec);
        if (remain <= 0) {
          clearInterval(vsState.countdownTimer);
          vsState.countdownTimer = null;
          if (overlay) overlay.classList.add('hidden');
          if (arena) arena.classList.remove('is-counting');
          if (token === vsState.startedAtCountdownToken) done();
        }
      };
      if (num) num.textContent = String(left);
      vsState.countdownTimer = setInterval(tick, 120);
    }

    function enterVsWaiting(roomData) {
      var p = vsPlayerInfo();
      restoreRoomToken(roomData);
      var count = normalizeCount(roomData.question_count);
      resetMatchFieldsForNewMatch(p, null, count);
      vsState.room = roomData;
      vsState.role = 'host';
      vsState.opponent = null;
      vsState.isBot = false;
      vsState.questionCount = count;
      vsState.questions = gatherVsQuestions(roomData.subject_id, roomData.chapter_id, roomData.seed, count);
      vsState.manifest = roomData.manifest || buildManifest(vsState.questions);
      vsState.matchId = 'live_' + roomData.room_id;
      vsState.recordId = 'live_' + roomData.room_id + '_' + p.id;
      vsState.phaseInMatch = 'waiting';
      vsState.connection = 'connecting';
      $('vs-lobby').classList.add('hidden');
      $('vs-waiting').classList.remove('hidden');
      $('vs-arena').classList.add('hidden');
      $('vs-result').classList.add('hidden');
      var codeEl = $('vs-waiting-code');
      if (codeEl) codeEl.textContent = roomData.code || '----';
      var waitTitle = $('vs-waiting-title');
      if (waitTitle) waitTitle.textContent = 'بانتظار انضمام المنافس...';
      var waitingMeta = $('vs-waiting-meta');
      if (waitingMeta) waitingMeta.textContent = scopeLabel(roomData.subject_id, roomData.chapter_id) + ' · ' + count + ' أسئلة (' + (COUNT_NAMES[count] || '') + ')';
      var waitingCd = $('vs-waiting-countdown');
      if (waitingCd) { waitingCd.classList.add('hidden'); waitingCd.textContent = ''; }
      var qrWrap = $('vs-qr-container');
      if (qrWrap && window.qrcode) {
        try {
          var qr = window.qrcode(0, 'M');
          qr.addData(location.origin + location.pathname + '#/vs/' + roomData.code);
          qr.make();
          qrWrap.innerHTML = qr.createSvgTag({ scalable: true, margin: 1 });
        } catch (e) { // audit-ignore: optional qr render
          qrWrap.innerHTML = '';
        }
      } else if (qrWrap) {
        qrWrap.innerHTML = '';
      }
      var btnCopy = $('vs-btn-copy-link');
      var copyText = $('vs-copy-btn-text');
      if (btnCopy) {
        btnCopy.onclick = async function () {
          var joinUrl = location.origin + location.pathname + '#/vs/' + roomData.code;
          try {
            await navigator.clipboard.writeText(joinUrl);
            if (copyText) copyText.textContent = 'تم نسخ الرابط!';
            var copyTimer = setTimeout(function () { clearTimeout(copyTimer); if (copyText) copyText.textContent = 'نسخ رابط الانضمام'; }, 2000);
          } catch (e) { // audit-ignore: clipboard fallback
            toast('تعذر نسخ الرابط', 'info');
          }
        };
      }
      var btnCancel = $('vs-btn-cancel-waiting');
      if (btnCancel) {
        btnCancel.onclick = function () {
          vsState.createToken++;
          var rid = vsState.room && vsState.room.room_id;
          clearAllMatchTimers();
          if (rid && global.PortalVS) {
            try { global.PortalVS.cancelRoom(rid, p.id).catch(function () {}); } catch (e) {}
          }
          if (global.PortalVS) global.PortalVS.leaveRoom();
          vsState.room = null;
          vsState.phaseInMatch = 'lobby';
          vsState.matchActive = false;
          removeSnapshot();
          $('vs-waiting').classList.add('hidden');
          $('vs-lobby').classList.remove('hidden');
          setupVsLobby();
        };
      }
      connectLiveRoom(roomData, 'host', p);
      saveSnapshot();
      icons();
    }
    function connectHandlers() {
      return {
        onStatus: function (status) { handleConnectionStatus(status); },
        onPresenceSync: function (state) { handlePresenceSync(state); },
        onPresenceLeave: function (payload) { handlePresenceLeave(payload); },
        onOpponentReady: function (payload) { handleOpponentReady(payload); },
        onOpponentCountdown: function (payload) { handleOpponentCountdown(payload); },
        onStartRound: function (payload) { handleStartRound(payload); },
        onOpponentLockedIn: function (payload) { handleVsOpponentLockedIn(payload); },
        onOpponentReveal: function (payload) { handleVsOpponentReveal(payload); },
        onOpponentReaction: function () {},
        onOpponentPauseRequest: function (payload) { handleOpponentPauseRequest(payload); },
        onOpponentPauseBegin: function (payload) { handleOpponentPauseBegin(payload); },
        onOpponentPauseEnd: function (payload) { handleOpponentPauseEnd(payload); },
        onOpponentRematchRequest: function (payload) { handleOpponentRematchRequest(payload); },
        onOpponentRematchResponse: function (payload) { handleOpponentRematchResponse(payload); },
        onOpponentRematchRoom: function (payload) { handleOpponentRematchRoom(payload); },
        onOpponentForfeit: function (payload) { handleOpponentForfeit(payload); },
        onOpponentMatchEnd: function (payload) { handleOpponentMatchEnd(payload); },
        onOpponentSyncRequest: function (payload) { handleOpponentSyncRequest(payload); },
        onOpponentSyncState: function (payload) { handleOpponentSyncState(payload); }
      };
    }
    function connectLiveRoom(roomData, role, playerInfo) {
      var api = vsApi();
      if (!api || !roomData || !roomData.room_id) return;
      vsState.connection = 'connecting';
      startRoomHeartbeat();
      try {
        Promise.resolve(api.connectRoom(roomData.room_id, role, playerInfo, connectHandlers())).catch(function (e) {
          handleConnectionStatus('CHANNEL_ERROR');
        });
      } catch (e) {
        handleConnectionStatus('CHANNEL_ERROR');
      }
    }
    function startRoomHeartbeat() {
      if (vsState.roomHeartbeatTimer || !vsState.room || vsState.isBot || !vsApi() || !vsApi().touchRoom) return;
      vsState.roomHeartbeatTimer = setInterval(function () {
        if (!vsState.room || vsState.isBot || vsState.resultShown) {
          clearInterval(vsState.roomHeartbeatTimer);
          vsState.roomHeartbeatTimer = null;
          return;
        }
        try {
          vsApi().touchRoom(vsState.room.room_id, vsPlayerInfo().id).catch(function () {});
        } catch (e) {}
      }, 5000);
    }
    function reconnectChannel() {
      if (!vsState.room || vsState.leaveInProgress || vsState.resultShown || vsState.phaseInMatch === 'lobby') return;
      if (returnedHome()) return;
      var p = vsPlayerInfo();
      connectLiveRoom(vsState.room, vsState.role, p);
    }
    function returnedHome() { return location.hash !== '#/vs' && !location.hash.startsWith('#/vs/'); }

    async function enterVsArenaAsGuest(roomData, token) {
      if (!roomData || roomData.ok === false || !roomData.room_id || !roomData.seed || !roomData.code) {
        throw new Error('room_not_found');
      }
      restoreRoomToken(roomData);
      var p = vsPlayerInfo();
      if (roomData.rejoin &&
          (roomData.status === 'completed' ||
           (roomData.status === 'active' && roomData.match_started_at))) {
        var rejoinApi = vsApi();
        await resumeLiveMatch({
          kind: 'live',
          room_id: roomData.room_id,
          role: roomData.role || 'guest',
          room_token: roomData.room_token ||
            (rejoinApi && rejoinApi.getRoomToken && rejoinApi.getRoomToken()) || '',
          room: roomData
        });
        return;
      }
      var scopeSub = roomData.subject_id || 'all';
      var scopeCh = roomData.chapter_id || 'all';
      var count = normalizeCount(roomData.question_count);
      var loaded = await ensureScopeBanks(scopeSub, scopeCh);
      if (token !== undefined && token !== vsState.joinToken) return;
      if (!loaded) throw new Error('تعذر تحميل أسئلة نطاق هذه الغرفة');
      var questions = gatherVsQuestions(scopeSub, scopeCh, roomData.seed || 1, count);
      if (questions.length < count) {
        if (global.PortalVS) { try { global.PortalVS.leaveRoomRpc(roomData.room_id, p.id).catch(function () {}); } catch (e) {} }
        throw new Error('لا توجد أسئلة كافية في نطاق هذه الغرفة');
      }
      var manifest = buildManifest(questions);
      var roomVersion = String(roomData.content_version || '');
      var roomHash = String(roomData.content_hash || '');
      if ((roomVersion && manifest.content_version && roomVersion !== manifest.content_version) ||
          (roomHash && manifest.content_hash && roomHash !== manifest.content_hash)) {
        if (global.PortalVS) {
          var apiM = global.PortalVS;
          var matchKey = 'live_' + roomData.room_id;
          var mismatchHandlers = connectHandlers();
          var seenSubscribed = false;
          mismatchHandlers.onStatus = function (status) {
            if (status === 'SUBSCRIBED' && !seenSubscribed) {
              seenSubscribed = true;
              try { apiM.sendEvent('vs_match_end', { matchId: matchKey, status: 'abandoned', finishReason: 'content_mismatch' }); } catch (e) {}
              setTimeout(function () {
                try { apiM.leaveRoom(); } catch (e) {}
                try { apiM.leaveRoomRpc(roomData.room_id, p.id).catch(function () {}); } catch (e) {}
              }, 350);
            }
          };
          try { apiM.connectRoom(roomData.room_id, 'guest', p, mismatchHandlers); } catch (e) {}
          try { apiM.leaveRoomRpc(roomData.room_id, p.id).catch(function () {}); } catch (e) {}
        }
        throw new Error('content_mismatch');
      }
      if (global.PortalVS && !roomData.content_hash) {
        // Older room rows did not store a hash; readiness still compares manifests.
        roomData.content_hash = manifest.content_hash;
      }
      roomData.question_count = count;
      resetMatchFieldsForNewMatch(p, null, count);
      vsState.room = roomData;
      vsState.role = 'guest';
      vsState.isBot = false;
      vsState.questionCount = count;
      vsState.questions = questions;
      vsState.manifest = manifest;
      vsState.opponent = { user_id: roomData.host_id || '', name: roomData.host_name || 'المضيف', avatar: roomData.host_avatar || '' };
      vsState.matchId = 'live_' + roomData.room_id;
      vsState.recordId = 'live_' + roomData.room_id + '_' + p.id;
      vsState.phaseInMatch = 'waiting';
      vsState.connection = 'connecting';
      $('vs-lobby').classList.add('hidden');
      $('vs-waiting').classList.remove('hidden');
      $('vs-arena').classList.add('hidden');
      $('vs-result').classList.add('hidden');
      var codeEl = $('vs-waiting-code');
      if (codeEl) codeEl.textContent = roomData.code || '----';
      var waitTitle = $('vs-waiting-title');
      if (waitTitle) waitTitle.textContent = 'جاري تجهيز التحدي...';
      var waitingMeta = $('vs-waiting-meta');
      if (waitingMeta) waitingMeta.textContent = scopeLabel(scopeSub, scopeCh) + ' · ' + count + ' أسئلة (' + (COUNT_NAMES[count] || '') + ')';
      var waitingCd = $('vs-waiting-countdown');
      if (waitingCd) { waitingCd.classList.remove('hidden'); waitingCd.textContent = 'بانتظار جاهزية الطرفين'; }
      var qrWrap = $('vs-qr-container');
      if (qrWrap) qrWrap.innerHTML = '';
      var btnCancel = $('vs-btn-cancel-waiting');
      if (btnCancel) {
        btnCancel.onclick = function () {
          vsState.joinToken++;
          var rid = vsState.room && vsState.room.room_id;
          clearAllMatchTimers();
          if (rid && global.PortalVS) {
            try { global.PortalVS.leaveRoomRpc(rid, p.id).catch(function () {}); } catch (e) {}
          }
          if (global.PortalVS) global.PortalVS.leaveRoom();
          vsState.room = null;
          vsState.phaseInMatch = 'lobby';
          vsState.matchActive = false;
          removeSnapshot();
          $('vs-waiting').classList.add('hidden');
          $('vs-lobby').classList.remove('hidden');
          setupVsLobby();
        };
      }
      connectLiveRoom(roomData, 'guest', p);
      await markReadyForSelf();
      saveSnapshot();
      icons();
    }

    async function markReadyForSelf() {
      var api = vsApi();
      if (!api || !vsState.room || vsState.isBot) return null;
      var p = vsPlayerInfo();
      try {
        var manifest = Object.assign({}, vsState.manifest || buildManifest(vsState.questions));
        manifest.question_count = manifest.question_keys ? manifest.question_keys.length : vsState.questionCount;
        var res = await api.markReady(vsState.room.room_id, p.id, manifest);
        vsState.readyResult = res;
        if (res && res.both_ready) {
          var guestReady = vsState.role === 'guest';
          api.sendReady(true, { contentHash: manifest.content_hash, questionCount: manifest.question_count, role: vsState.role });
          if (guestReady) {
            // guest waits for host countdown; send ready broadcast too
          }
        } else {
          api.sendReady(true, { contentHash: manifest.content_hash, questionCount: manifest.question_count, role: vsState.role });
        }
        return res;
      } catch (e) {
        var msg = String((e && e.message) || '');
        if (msg.indexOf('content_mismatch') >= 0) {
          toast('إصدار المحتوى مختلف بين الجهازين. حدّث الصفحة ثم أعد المحاولة.', 'error');
          try {
            api.sendEvent('vs_match_end', { matchId: vsState.matchId, status: 'abandoned', finishReason: 'cancelled' });
            await api.leaveRoomRpc(vsState.room.room_id, p.id);
          } catch (e2) { // audit-ignore: room may already be abandoned
            if (window.PortalLog) window.PortalLog.info('vs leave mismatch', String((e2 && e2.message) || e2));
          }
          leaveToLobbyQuietly();
          return null;
        }
        toast('تعذر تأكيد الجاهزية: ' + msg, 'error');
        return null;
      }
    }
    async function handleOpponentReady(payload) {
      if (!vsState.room || vsState.isBot) return;
      var manifest = vsState.manifest || buildManifest(vsState.questions);
      if (payload && payload.contentHash && manifest.content_hash && payload.contentHash !== manifest.content_hash) {
        toast('محتوى الأسئلة مختلف بين الجهازين. تعذر بدء المباراة.', 'error');
        return;
      }
      if (payload && payload.questionCount && Number(payload.questionCount) !== vsState.questionCount) {
        toast('عدد الأسئلة مختلف بين الجهازين. تعذر بدء المباراة.', 'error');
        return;
      }
      if (vsState.role === 'host') {
        if (vsState.startedCountdown || vsState.matchActive) return;
        var res = await markReadyForSelf();
        if (res && res.both_ready) hostStartCountdown();
      } else if (vsState.role === 'guest') {
        // Broadcast ready so the host knows the guest finished loading.
        try { global.PortalVS.sendReady(true, { contentHash: manifest.content_hash, questionCount: manifest.question_count, role: 'guest' }); } catch (e) {}
      }
    }
    function hostStartCountdown() {
      if (vsState.startedCountdown || !vsState.room || vsState.role !== 'host' || vsState.isBot) return;
      if (!vsState.opponent) return;
      vsState.startedCountdown = true;
      vsState.phaseInMatch = 'countdown';
      vsState.matchActive = true;
      var token = ++vsState.startedAtCountdownToken;
      var p = vsPlayerInfo();
      showArenaView(p, vsState.opponent);
      renderDots(vsState.questions.length || vsState.questionCount);
      var duration = matchCountdownMs();
      try { global.PortalVS.sendCountdown(vsState.matchId, duration); } catch (e) {}
      runCountdown(duration, token, function () {
        if (!vsState.room || token !== vsState.startedAtCountdownToken) return;
        vsState.phaseInMatch = 'arena';
        vsState.matchActive = true;
        hostStartRound(0);
      });
    }
    function handleOpponentCountdown(payload) {
      if (!vsState.room || vsState.isBot || vsState.role !== 'guest') return;
      if (payload && payload.matchId && payload.matchId !== vsState.matchId) return;
      if (vsState.startedCountdown || vsState.matchActive) return;
      vsState.startedCountdown = true;
      vsState.phaseInMatch = 'countdown';
      vsState.matchActive = true;
      var token = ++vsState.startedAtCountdownToken;
      var p = vsPlayerInfo();
      showArenaView(p, vsState.opponent);
      runCountdown(matchCountdownMs(), token, function () {
        // Guest waits for the host's authoritative start event. A fallback sync
        // request and database read recover a lost start broadcast.
        setTimeout(function () {
          if (vsState.room && !vsState.resultShown && vsState.phaseInMatch === 'countdown' && !vsState.roundStartMs) {
            resyncFromServer();
            try { global.PortalVS.sendSyncRequest({ matchId: vsState.matchId }); } catch (e) {}
          }
        }, 1200);
      });
    }
    async function hostStartRound(roundIndex, extra) {
      if (!vsState.room || vsState.isBot || vsState.role !== 'host') return;
      var room = vsState.room;
      var p = vsPlayerInfo();
      var api = vsApi();
      var attempt = 0;
      while (vsState.room === room && !vsState.resultShown && !vsState.leaveInProgress) {
        try {
          await ensurePendingAnswers();
          if (vsState.room !== room || vsState.resultShown || vsState.leaveInProgress) return;
          var started = await api.startRound(room.room_id, p.id, roundIndex);
          if (!started || !started.ok) throw new Error('start_failed');
          break;
        } catch (e) {
          if (vsState.room !== room || vsState.resultShown || vsState.leaveInProgress) return;
          if (e.message === 'not_active' || e.message === 'stale_round') {
            await resyncFromServer();
            return;
          }
          updateConnectionBanner('بانتظار تأكيد الجولة من الخادم…');
          await new Promise(function (resolve) { setTimeout(resolve, Math.min(3000, ++attempt * 500)); });
        }
      }
      if (vsState.room !== room || vsState.resultShown || vsState.leaveInProgress) return;
      if (attempt) updateConnectionBanner('');
      var now = Date.now();
      var meta = Object.assign({ matchId: vsState.matchId, deadlineMs: now + (vsState.roundMs || roundMsDefault()), startedAt: now }, extra || {});
      try { api.sendStartRound(roundIndex, now, meta); } catch (e) {}
      startVsRound(roundIndex, meta);
    }
    function handleStartRound(payload) {
      if (!vsState.room || vsState.isBot) return;
      if (!payload || typeof payload.qIndex !== 'number') return;
      if (payload.matchId && payload.matchId !== vsState.matchId) return;
      if (vsState.role === 'host') return; // host is authoritative for its own round starts
      var idx = payload.qIndex;
      var count = vsState.questions.length;
      if (idx < 0 || idx >= count) return;
      if (idx < vsState.roundIndex) return;
      if (idx === vsState.roundIndex && vsState.roundStartMs) return; // duplicate round start
      if (vsState.phaseInMatch === 'paused') return;
      if (vsState.resultShown || vsState.resultPending) return;
      if (vsState.countdownTimer) { clearInterval(vsState.countdownTimer); vsState.countdownTimer = null; }
      var arena = $('vs-arena');
      if (arena) arena.classList.remove('is-counting');
      var overlay = $('vs-countdown-overlay');
      if (overlay) overlay.classList.add('hidden');
      vsState.matchActive = true;
      vsState.phaseInMatch = 'arena';
      $('vs-waiting').classList.add('hidden');
      $('vs-arena').classList.remove('hidden');
      // Guest uses the full round from receipt so latency never shortens its clock.
      startVsRound(idx, { matchId: payload.matchId, roundMs: vsState.roundMs || roundMsDefault() });
    }

    // ---------- Round timer and question ----------
    function clearRoundTimer() {
      if (vsState.roundTimer) { clearInterval(vsState.roundTimer); vsState.roundTimer = null; }
      if (vsState.timeoutGraceTimer) { clearTimeout(vsState.timeoutGraceTimer); vsState.timeoutGraceTimer = null; }
    }
    function clearAllMatchTimers() {
      clearRoundTimer();
      if (vsState.botTimer) { clearTimeout(vsState.botTimer); vsState.botTimer = null; }
      if (vsState.botStageTimers && vsState.botStageTimers.length) {
        vsState.botStageTimers.forEach(function (t) { clearTimeout(t); });
        vsState.botStageTimers = [];
      }
      if (vsState.nextRoundTimer) { clearTimeout(vsState.nextRoundTimer); vsState.nextRoundTimer = null; }
      if (vsState.countdownTimer) { clearInterval(vsState.countdownTimer); vsState.countdownTimer = null; }
      if (vsState.reconnectTimer) { clearTimeout(vsState.reconnectTimer); vsState.reconnectTimer = null; }
      if (vsState.opponentLeaveTimer) { clearInterval(vsState.opponentLeaveTimer); vsState.opponentLeaveTimer = null; }
      if (vsState.opponentClaimTimer) { clearTimeout(vsState.opponentClaimTimer); vsState.opponentClaimTimer = null; }
      if (vsState.roomHeartbeatTimer) { clearInterval(vsState.roomHeartbeatTimer); vsState.roomHeartbeatTimer = null; }
      if (vsState.pause.tickTimer) { clearInterval(vsState.pause.tickTimer); vsState.pause.tickTimer = null; }
      if (vsState.pause.endingTimer) { clearInterval(vsState.pause.endingTimer); vsState.pause.endingTimer = null; }
      if (vsState.rematch.timer) { clearTimeout(vsState.rematch.timer); vsState.rematch.timer = null; }
      if (vsState.rematch.acceptTimer) { clearTimeout(vsState.rematch.acceptTimer); vsState.rematch.acceptTimer = null; }
    }
    function restoreRoomToken(roomData) {
      var api = vsApi();
      if (!api || !api.setRoomToken) return;
      var token = roomData && (roomData.room_token || roomData.host_token || roomData.guest_token);
      if (!token && api.getRoomToken) token = api.getRoomToken();
      if (token) api.setRoomToken(token);
    }
    function updateTimerVisual(remainingMs) {
      var ROUND_MS = vsState.roundMs || roundMsDefault();
      var remaining = Math.max(0, Math.min(ROUND_MS, remainingMs));
      var secs = Math.ceil(remaining / 1000);
      vsState.timeLeftSec = secs;
      var timerText = $('vs-timer-text');
      var timerCircle = $('vs-timer-svg-circle');
      var dial = $('vs-timer-dial');
      if (timerText) timerText.textContent = String(secs);
      if (timerCircle) {
        timerCircle.style.strokeDashoffset = String(144.5 * (1 - (remaining / ROUND_MS)));
        var color = remaining <= 5000 ? 'var(--error, #EF4444)' : (remaining <= 10000 ? '#F59E0B' : 'var(--accent)');
        timerCircle.style.stroke = color;
      }
      if (dial) {
        dial.classList.toggle('is-danger', remaining <= 5000);
        dial.classList.toggle('is-warning', remaining > 5000 && remaining <= 10000);
        dial.setAttribute('aria-label', 'الوقت المتبقي ' + secs + ' ثانية');
      }
    }
    function roundScopeText() {
      if (!vsState.room) return '';
      return scopeLabel(vsState.room.subject_id, vsState.room.chapter_id);
    }
    function startRoundTimerInterval() {
      clearRoundTimer();
      if (!vsState.room || vsState.resolved || vsState.botPaused || vsState.pause.status !== 'none' || vsState.opponentLeaveTimer) return;
      vsState.roundTimer = setInterval(function () {
        if (!vsState.room || vsState.resolved) { clearRoundTimer(); return; }
        if (vsState.botPaused || vsState.pause.status !== 'none' || vsState.opponentLeaveTimer) return;
        var remaining = Math.max(0, vsState.roundDeadlineMs - Date.now());
        updateTimerVisual(remaining);
        if (remaining <= 0) {
          clearRoundTimer();
          if (!vsState.myLockedIn) {
            vsState.myLockedIn = true;
            vsState.myPick = -1;
            vsState.myTimeMs = vsState.roundMs || roundMsDefault();
            if (!vsState.isBot && vsApi()) vsApi().sendLockedIn(vsState.myTimeMs, vsState.roundIndex, { matchId: vsState.matchId, timeout: true });
          }
          if (vsState.oppLockedIn) resolveVsRound();
          else scheduleTimeoutGrace();
        }
      }, 100);
    }
    function scheduleTimeoutGrace() {
      if (vsState.timeoutGraceTimer) return;
      var roundAtSchedule = vsState.roundIndex;
      vsState.timeoutGraceTimer = setTimeout(function () {
        vsState.timeoutGraceTimer = null;
        if (!vsState.room || vsState.resolved || vsState.botPaused || vsState.pause.status !== 'none') return;
        if (vsState.roundIndex !== roundAtSchedule || !vsState.myLockedIn) return;
        if (!vsState.oppLockedIn) {
          vsState.oppLockedIn = true;
          vsState.oppLockedRound = vsState.roundIndex;
          vsState.oppTimeMs = vsState.roundMs || roundMsDefault();
        }
        resolveVsRound();
      }, 850);
    }
    function startVsRound(roundIndex, meta) {
      meta = meta || {};
      if (!vsState.questions || !vsState.questions[roundIndex]) return;
      if (returnedHome()) return;
      clearRoundTimer();
      if (vsState.nextRoundTimer) { clearTimeout(vsState.nextRoundTimer); vsState.nextRoundTimer = null; }
      if (vsState.botTimer) { clearTimeout(vsState.botTimer); vsState.botTimer = null; }
      if (vsState.botStageTimers && vsState.botStageTimers.length) {
        vsState.botStageTimers.forEach(function (t) { clearTimeout(t); });
        vsState.botStageTimers = [];
      }
      var ROUND_MS = roundMsDefault();
      vsState.roundMs = ROUND_MS;
      vsState.roundIndex = roundIndex;
      vsState.myPick = null;
      vsState.oppPick = null;
      vsState.myLockedIn = false;
      vsState.oppLockedIn = false;
      vsState.oppLockedRound = -1;
      vsState.oppRevealRound = -1;
      vsState.resolved = false;
      vsState.botPaused = false;
      var remaining = meta.remainingMs != null ? clamp(meta.remainingMs, 1000, ROUND_MS) : ROUND_MS;
      var now = Date.now();
      vsState.roundStartMs = now - (ROUND_MS - remaining);
      vsState.roundDeadlineMs = now + remaining;
      vsState.timeLeftSec = Math.ceil(remaining / 1000);
      vsState.phaseInMatch = 'arena';
      vsState.matchActive = true;
      if (meta.matchId) vsState.matchId = vsState.matchId || meta.matchId;

      var oppBubble = $('vs-opp-locked-bubble');
      var flash = $('vs-round-flash');
      if (oppBubble) oppBubble.classList.add('hidden');
      if (flash) flash.classList.add('hidden');
      if (flash) flash.textContent = '';
      updateDotsForRound(roundIndex);

      var qCount = (vsState.questions && vsState.questions.length) || vsState.questionCount;
      var isFinal = (roundIndex === qCount - 1);
      var pill = $('vs-round-pill');
      if (pill) {
        pill.textContent = 'الجولة ' + (roundIndex + 1) + '/' + qCount + (isFinal ? ' · ×2' : '');
        pill.classList.toggle('is-double', isFinal);
        pill.setAttribute('aria-label', isFinal
          ? ('الجولة ' + (roundIndex + 1) + ' من ' + qCount + ' (نقاط مضاعفة)')
          : ('الجولة ' + (roundIndex + 1) + ' من ' + qCount));
        pill.title = pill.getAttribute('aria-label');
      }
      var catPill = $('vs-category-pill');
      if (catPill) catPill.textContent = roundScopeText();

      var q = vsState.questions[roundIndex] || null;
      if (!q) return;
      paintQuestionLanguage();
      var box = $('vs-options-list');
      if (box) {
        box.innerHTML = '';
        var letters = qLetters();
        (q.options || []).forEach(function (o, idx) {
          var btn = document.createElement('button');
          btn.className = 'vs-opt-btn';
          btn.type = 'button';
          btn.setAttribute('role', 'radio');
          btn.setAttribute('aria-checked', 'false');
          var pair = optsPair(q, idx);
          var text = pair[0] ? pair[0].t : '';
          var lang = pair[0] ? pair[0].lang : 'ar';
          btn.dir = lang === 'en' ? 'ltr' : 'rtl';
          btn.innerHTML = '<span class="vs-opt-letter">' + escapeHtml(letters[idx] || '') + '</span>' +
            '<span class="vs-opt-text" dir="' + (lang === 'en' ? 'ltr' : 'rtl') + '" lang="' + (lang === 'en' ? 'en' : 'ar') + '">' +
            richHtml(text) + '</span>';
          btn.onclick = function () { onVsPickOption(idx); };
          btn.onkeydown = function (e) {
            if (e.key >= '1' && e.key <= '9') {
              var n = Number(e.key) - 1;
              var opts = box.querySelectorAll('.vs-opt-btn');
              if (opts[n]) { e.preventDefault(); opts[n].click(); }
            }
          };
          box.appendChild(btn);
        });
      }

      var oppBadge = $('vs-opp-badge');
      var oppPod = $('vs-pod-opp');
      if (oppPod) oppPod.classList.remove('is-reading', 'is-deliberating', 'is-hesitating', 'is-locked', 'is-correct', 'is-wrong');
      if (oppBadge) {
        oppBadge.className = 'vs-pod-tag';
        oppBadge.textContent = (vsState.isBot && vsState.botLegend) ? 'يقرأ' : 'المنافس';
      }

      if (vsState.isBot && botApi() && vsState.botLegend) {
        var botDec = botApi().decide(
          Object.assign({}, vsState.botLegend, {
            baseAccuracy: Math.max(0.35, Math.min(0.96, vsState.botLegend.baseAccuracy + (vsState.adaptiveOffset || 0)))
          }),
          q, roundIndex, vsState.myScore, vsState.oppScore, vsState.botStreak, qCount
        );
        botDec.timeMs = Math.max(0, Math.min(ROUND_MS - 200, Number(botDec.timeMs) || ROUND_MS - 2000));
        vsState.botDecision = botDec;
        scheduleBotStageTimers(botDec, ROUND_MS);
        scheduleBotLock(botDec.timeMs);
      }

      if (!vsState.isBot && meta.lockedAnswer && Number.isInteger(meta.lockedAnswer.pick)) {
        vsState.myLockedIn = true;
        vsState.myPick = meta.lockedAnswer.pick;
        vsState.myTimeMs = clamp(meta.lockedAnswer.timeMs, 0, ROUND_MS);
        if (box) box.querySelectorAll('.vs-opt-btn').forEach(function (button, i) {
          button.disabled = true;
          if (i === vsState.myPick) {
            button.classList.add('picked');
            button.setAttribute('aria-checked', 'true');
          }
        });
      }
      updateTimerVisual(remaining);
      startRoundTimerInterval();
      updateArenaBar();
      saveSnapshot();
      icons();
      var stemEl = $('vs-question-stem');
      if (stemEl && meta.focus !== false) {
        try { stemEl.focus({ preventScroll: true }); } catch (e) {}
      }
    }
    function scheduleBotStageTimers(botDec, ROUND_MS) {
      var oppBadge = $('vs-opp-badge');
      var oppPod = $('vs-pod-opp');
      if (!Array.isArray(botDec.stages)) return;
      botDec.stages.forEach(function (st) {
        var delay = Math.max(0, Math.min(ROUND_MS, Number(st.delayMs) || 0));
        var botStageTimer = setTimeout(function () {
          if (vsState.resolved || vsState.oppLockedIn || vsState.botPaused) return;
          if (oppBadge && st.text) oppBadge.textContent = st.text;
          if (oppBadge && st.phase) oppBadge.className = 'vs-pod-tag is-' + st.phase;
          if (oppPod) {
            oppPod.classList.remove('is-reading', 'is-deliberating', 'is-hesitating');
            if (st.phase && st.phase !== 'locked') oppPod.classList.add('is-' + st.phase);
          }
        }, delay);
        vsState.botStageTimers.push(botStageTimer);
      });
    }
    function scheduleBotLock(timeMs) {
      if (vsState.botTimer) { clearTimeout(vsState.botTimer); vsState.botTimer = null; }
      vsState.botTimer = setTimeout(function () {
        vsState.botTimer = null;
        if (!vsState.resolved && !vsState.botPaused) handleVsOpponentLockedIn({ timeMs: timeMs, qIndex: vsState.roundIndex, matchId: vsState.matchId });
      }, Math.max(50, timeMs));
    }

    function onVsPickOption(idx) {
      if (vsState.myLockedIn || vsState.resolved || vsState.botPaused || vsState.pause.status !== 'none' || vsState.opponentLeaveTimer) return;
      var ROUND_MS = vsState.roundMs || roundMsDefault();
      if (Date.now() >= vsState.roundDeadlineMs) {
        clearRoundTimer();
        vsState.myLockedIn = true;
        vsState.myPick = -1;
        vsState.myTimeMs = ROUND_MS;
        if (!vsState.isBot && vsApi()) vsApi().sendLockedIn(ROUND_MS, vsState.roundIndex, { matchId: vsState.matchId, timeout: true });
        saveSnapshot();
        if (vsState.oppLockedIn) resolveVsRound(); else scheduleTimeoutGrace();
        return;
      }
      vsState.myLockedIn = true;
      vsState.myPick = idx;
      vsState.myTimeMs = Math.max(0, Math.min(ROUND_MS, Date.now() - vsState.roundStartMs));
      var box = $('vs-options-list');
      if (box) {
        box.querySelectorAll('.vs-opt-btn').forEach(function (b, i) {
          if (i === idx) { b.classList.add('picked'); b.setAttribute('aria-checked', 'true'); }
          b.disabled = true;
        });
      }
      if (!vsState.isBot && vsApi()) vsApi().sendLockedIn(vsState.myTimeMs, vsState.roundIndex, { matchId: vsState.matchId });
      saveSnapshot();
      if (vsState.oppLockedIn) resolveVsRound();
    }

    function handleVsOpponentLockedIn(payload) {
      if (!payload || vsState.resolved) return;
      if (vsState.isBot) {
        // internal bot callback has no matchId requirement
      } else if (payload.matchId && payload.matchId !== vsState.matchId) return;
      if (typeof payload.qIndex !== 'number' || payload.qIndex !== vsState.roundIndex) return;
      if (payload.matchId && payload.matchId !== vsState.matchId) return;
      if (vsState.oppLockedIn && vsState.oppLockedRound === vsState.roundIndex) return;
      vsState.oppLockedIn = true;
      vsState.oppLockedRound = vsState.roundIndex;
      vsState.oppTimeMs = clamp(payload.timeMs, 0, vsState.roundMs || roundMsDefault());
      var oppBubble = $('vs-opp-locked-bubble');
      if (oppBubble) oppBubble.classList.remove('hidden');
      var oppBadge = $('vs-opp-badge');
      if (oppBadge) {
        oppBadge.textContent = vsState.isBot ? 'أجاب' : 'جاهز';
        oppBadge.className = 'vs-pod-tag is-locked';
      }
      var oppPod = $('vs-pod-opp');
      if (oppPod) {
        oppPod.classList.remove('is-reading', 'is-deliberating', 'is-hesitating');
        oppPod.classList.add('is-locked');
      }
      if (vsState.myLockedIn) resolveVsRound();
    }

    function paintOpponentPick(q) {
      if (!q || typeof vsState.oppPick !== 'number') return;
      var box = $('vs-options-list');
      if (!box) return;
      var btns = box.querySelectorAll('.vs-opt-btn');
      var oppB = btns[vsState.oppPick];
      if (!oppB) return;
      oppB.classList.add('is-opp-picked');
      if (oppB.querySelector('.vs-opt-opp-indicator')) return;
      var oppTag = document.createElement('span');
      oppTag.className = 'vs-opt-opp-indicator';
      oppTag.textContent = (vsState.isBot && vsState.botLegend) ? vsState.botLegend.name : 'المنافس';
      oppB.appendChild(oppTag);
    }

    function submitMyAnswer(roundIndex, pick, timeMs) {
      if (vsState.isBot || !vsState.room || !vsApi() || !vsApi().submitAnswer) return;
      var p = vsPlayerInfo();
      var rid = vsState.room.room_id;
      var promise = vsApi().submitAnswer(rid, p.id, roundIndex, pick, timeMs).catch(function () {
        if (!vsState.room || vsState.room.room_id !== rid) return;
        return vsApi().submitAnswer(rid, p.id, roundIndex, pick, timeMs);
      }).catch(function () {
        if (!vsState.room || vsState.room.room_id !== rid) return;
        vsState.failedAnswers.push({ roundIndex: roundIndex, pick: pick, timeMs: timeMs });
      });
      vsState.pendingAnswers.push(promise);
      promise.finally(function () {
        var i = vsState.pendingAnswers.indexOf(promise);
        if (i >= 0) vsState.pendingAnswers.splice(i, 1);
      });
    }
    function ensurePendingAnswers() {
      var room = vsState.room;
      return Promise.allSettled(vsState.pendingAnswers).then(function () {
        if (!vsApi() || !room || vsState.room !== room) return;
        var p = vsPlayerInfo();
        var retries = [];
        vsState.failedAnswers.splice(0).forEach(function (a) {
          retries.push(vsApi().submitAnswer(room.room_id, p.id, a.roundIndex, a.pick, a.timeMs).catch(function () {
            if (vsState.room === room && vsState.roundIndex === a.roundIndex) vsState.failedAnswers.push(a);
          }));
        });
        if (retries.length) return Promise.allSettled(retries);
      });
    }

    function resolveVsRound() {
      if (vsState.resolved) return;
      vsState.resolved = true;
      clearRoundTimer();
      if (vsState.botTimer) { clearTimeout(vsState.botTimer); vsState.botTimer = null; }
      if (vsState.botStageTimers && vsState.botStageTimers.length) {
        vsState.botStageTimers.forEach(function (t) { clearTimeout(t); });
        vsState.botStageTimers = [];
      }
      var oppBubble = $('vs-opp-locked-bubble');
      if (oppBubble) oppBubble.classList.add('hidden');

      var q = (vsState.questions && vsState.questions[vsState.roundIndex]) || { answer: 0 };
      var isCorrect = vsState.myPick === q.answer && vsState.myPick >= 0;
      var qCount = (vsState.questions && vsState.questions.length) || vsState.questionCount;
      var isFinal = (vsState.roundIndex === qCount - 1);
      var ROUND_MS = vsState.roundMs || roundMsDefault();
      var earned = vsApi() ? vsApi().computeScore(isCorrect, vsState.myTimeMs, ROUND_MS, isFinal) : 0;
      var roundAtResolve = vsState.roundIndex;
      vsState.myScore += earned;
      vsState.myAnswers[roundAtResolve] = {
        q: q,
        qKey: q._vsKey || q.id || ('r' + roundAtResolve),
        pick: vsState.myPick,
        correct: isCorrect,
        timeMs: vsState.myTimeMs,
        score: earned
      };
      var curDot = $('vs-dot-' + roundAtResolve);
      if (curDot) {
        curDot.classList.remove('is-current');
        curDot.classList.add(isCorrect ? 'is-correct-dot' : 'is-wrong-dot');
      }

      if (vsState.isBot && vsState.botDecision) {
        var botIsCorrect = vsState.botDecision.isCorrect;
        var botEarned = vsApi() ? vsApi().computeScore(botIsCorrect, vsState.botDecision.timeMs, ROUND_MS, isFinal) : 0;
        handleVsOpponentReveal({ qIndex: roundAtResolve, pickIndex: vsState.botDecision.pickIndex, score: botEarned, timeMs: vsState.botDecision.timeMs, matchId: vsState.matchId });
        if (botIsCorrect) vsState.botStreak = Math.max(1, vsState.botStreak + 1);
        else vsState.botStreak = Math.min(-1, vsState.botStreak - 1);
      } else if (vsApi()) {
        vsApi().sendReveal(roundAtResolve, vsState.myPick, earned, vsState.myTimeMs, { matchId: vsState.matchId, correct: isCorrect });
        submitMyAnswer(roundAtResolve, vsState.myPick, vsState.myTimeMs);
      }

      var box = $('vs-options-list');
      if (box) {
        var btns = box.querySelectorAll('.vs-opt-btn');
        btns.forEach(function (b, i) {
          b.disabled = true;
          if (i === q.answer) b.classList.add('is-correct');
          else if (i === vsState.myPick && !isCorrect) b.classList.add('is-wrong');
        });
        paintOpponentPick(q);
      }
      var meScore = $('vs-me-score');
      if (meScore) meScore.textContent = String(vsState.myScore);
      var oppScore = $('vs-opp-score');
      if (oppScore) oppScore.textContent = String(vsState.oppScore);

      var flash = $('vs-round-flash');
      if (flash) {
        flash.className = 'vs-round-flash ' + (isCorrect ? 'flash-correct' : 'flash-wrong');
        flash.textContent = isCorrect ? ('إجابة صحيحة +' + earned + ' نقطة') : (vsState.myPick === -1 ? 'انتهى الوقت +0 نقطة' : 'إجابة غير صحيحة +0 نقطة');
        flash.classList.remove('hidden');
      }
      saveSnapshot();

      if (vsState.nextRoundTimer) clearTimeout(vsState.nextRoundTimer);
      vsState.nextRoundTimer = setTimeout(function () {
        vsState.nextRoundTimer = null;
        if (!vsState.room || vsState.roundIndex !== roundAtResolve) return;
        if (vsState.isBot) {
          if (qCount === 0) return;
          if (isFinal) showVsResult({ finishReason: 'completed' });
          else startVsRound(roundAtResolve + 1);
          return;
        }
        if (vsState.role === 'host') {
          if (isFinal) {
            finishLiveMatchAsHost();
            return;
          }
          if (vsState.pausePending) {
            beginHostPauseAfterRound(roundAtResolve + 1, vsState.pausePending);
          } else {
            hostStartNextRound(roundAtResolve + 1);
          }
        } else if (vsState.role === 'guest') {
          if (isFinal) {
            var finalRoom = vsState.room;
            setTimeout(function () {
              if (vsState.room !== finalRoom || vsState.resultShown || vsState.resultPending) return;
              guestPollForResult(true, 0);
            }, 3200);
            setTimeout(function () {
              if (!vsState.resultShown && !vsState.resultPending && vsState.room === finalRoom) {
                try { vsApi().sendSyncRequest({ matchId: vsState.matchId }); } catch (e) {}
              }
            }, 1400);
          }
        }
      }, roundTransitionMs());
    }

    function handleVsOpponentReveal(payload) {
      if (!payload || typeof payload !== 'object') return;
      if (vsState.resultShown) return;
      if (!vsState.isBot) {
        if (payload.matchId && payload.matchId !== vsState.matchId) return;
        if (typeof payload.qIndex !== 'number' || payload.qIndex !== vsState.roundIndex) return;
      }
      var roundIdx = typeof payload.qIndex === 'number' ? payload.qIndex : vsState.roundIndex;
      if (vsState.oppRevealRound === roundIdx) return;
      vsState.oppRevealRound = roundIdx;
      vsState.oppPick = clamp(payload.pickIndex, -1, 3);
      if (!vsState.oppAnswers) vsState.oppAnswers = {};
      vsState.oppAnswers[roundIdx] = vsState.oppPick;
      var maxPer = 2000;
      vsState.oppScore += clamp(payload.score, 0, maxPer);
      var oppScore = $('vs-opp-score');
      if (oppScore) oppScore.textContent = String(vsState.oppScore);
      var oppBadge = $('vs-opp-badge');
      var oppPod = $('vs-pod-opp');
      if (vsState.isBot && vsState.botDecision) {
        if (vsState.botDecision.isCorrect) {
          if (oppBadge) { oppBadge.textContent = 'صائب'; oppBadge.className = 'vs-pod-tag is-correct'; }
          if (oppPod) {
            oppPod.classList.remove('is-reading', 'is-deliberating', 'is-hesitating', 'is-locked', 'is-wrong');
            oppPod.classList.add('is-correct');
          }
        } else {
          if (oppBadge) { oppBadge.textContent = 'أخطأ'; oppBadge.className = 'vs-pod-tag is-wrong'; }
          if (oppPod) {
            oppPod.classList.remove('is-reading', 'is-deliberating', 'is-hesitating', 'is-locked', 'is-correct');
            oppPod.classList.add('is-wrong');
          }
        }
      } else if (oppBadge && vsState.resolved) {
        var isRight = (Number(payload.score) || 0) > 0;
        oppBadge.textContent = isRight ? 'صائب' : 'أخطأ';
        oppBadge.className = 'vs-pod-tag ' + (isRight ? 'is-correct' : 'is-wrong');
      }
      if (vsState.resolved) {
        var q = vsState.questions && vsState.questions[roundIdx];
        paintOpponentPick(q);
      }
      saveSnapshot();
    }

    // ---------- Pause ----------
    function hidePauseOverlay() {
      var ov = $('vs-pause-overlay');
      if (ov) ov.classList.add('hidden');
      var arena = $('vs-arena');
      if (arena) arena.classList.remove('is-paused');
    }
    function showPauseOverlay(opts) {
      var ov = $('vs-pause-overlay');
      if (ov) ov.classList.remove('hidden');
      var arena = $('vs-arena');
      if (arena) arena.classList.add('is-paused');
      var title = $('vs-pause-title');
      var body = $('vs-pause-body');
      var timer = $('vs-pause-timer');
      var budget = $('vs-pause-budget');
      var resume = $('vs-btn-resume');
      if (title) title.textContent = opts.title || 'إيقاف مؤقت';
      if (body) body.textContent = opts.body || '';
      if (timer) timer.textContent = opts.timer != null ? opts.timer : '';
      if (budget) budget.textContent = opts.budget || '';
      if (resume) {
        resume.classList.toggle('hidden', !opts.canResume);
        resume.disabled = !opts.canResume;
      }
      icons();
    }
    function requestPause() {
      if (!vsState.room || vsState.resultShown || !vsState.matchActive) return;
      if (vsState.isBot) { openBotPause(); return; }
      if (vsState.pause.status !== 'none' || vsState.pausePending) { toast('الإيقاف المؤقت قيد التنفيذ', 'info'); return; }
      var count = (vsState.questions && vsState.questions.length) || vsState.questionCount;
      if (vsState.roundIndex >= count - 1) { toast('لا يمكن الإيقاف المؤقت في الجولة الأخيرة', 'info'); return; }
      if (vsState.pause.requestsUsed >= PAUSE_MAX_REQ || vsState.pause.budgetMs <= 1000) {
        toast('انتهى رصيد الإيقاف المؤقت لهذه المباراة', 'info'); return;
      }
      var p = vsPlayerInfo();
      var pauseId = randomId('pause');
      var availableMs = vsState.pause.budgetMs;
      var requestsUsed = vsState.pause.requestsUsed + 1;
      vsState.pausePending = { pauseId: pauseId, requesterId: p.id, availableMs: availableMs, requestsUsed: requestsUsed, roundIndex: vsState.roundIndex };
      updatePauseBanner('طلب الإيقاف: سيبدأ بعد انتهاء الجولة الحالية.');
      updatePauseButton();
      if (vsApi()) vsApi().sendPauseRequest({
        matchId: vsState.matchId, pauseId: pauseId, requesterId: p.id,
        availableMs: availableMs, requestsUsed: requestsUsed, roundIndex: vsState.roundIndex
      });
      toast('سيبدأ الإيقاف المؤقت بعد انتهاء الجولة الحالية', 'info');
      saveSnapshot();
    }
    function handleOpponentPauseRequest(payload) {
      if (!vsState.room || vsState.isBot || vsState.resultShown) return;
      if (!payload || !payload.pauseId) return;
      if (payload.matchId && payload.matchId !== vsState.matchId) return;
      if (vsState.pause.status !== 'none') return;
      var count = (vsState.questions && vsState.questions.length) || vsState.questionCount;
      if (vsState.roundIndex >= count - 1) return;
      if (vsState.pausePending && vsState.pausePending.pauseId === payload.pauseId) return;
      // If a local request is already pending, let the earliest one win.
      if (!vsState.pausePending) {
        vsState.pausePending = {
          pauseId: String(payload.pauseId), requesterId: String(payload.requesterId || ''),
          availableMs: clamp(payload.availableMs, 1000, PAUSE_BUDGET),
          requestsUsed: Number(payload.requestsUsed) || 1,
          roundIndex: vsState.roundIndex
        };
      }
      var oppName = (vsState.opponent && vsState.opponent.name) || 'المنافس';
      updatePauseBanner('طلب ' + oppName + ' إيقافًا مؤقتًا — سيبدأ بعد انتهاء الجولة الحالية.');
      saveSnapshot();
    }
    function beginHostPauseAfterRound(nextRound, pending) {
      if (!vsState.room || vsState.isBot) return;
      if (nextRound >= ((vsState.questions && vsState.questions.length) || vsState.questionCount)) {
        vsState.pausePending = null;
        return;
      }
      var duration = Math.max(1000, Math.min(PAUSE_BUDGET, Number(pending.availableMs) || PAUSE_BUDGET));
      var info = {
        matchId: vsState.matchId, pauseId: pending.pauseId, requesterId: pending.requesterId,
        durationMs: duration, requestsUsed: pending.requestsUsed || 1, nextRound: nextRound
      };
      vsState.pausePending = null;
      if (vsApi()) vsApi().sendPauseBegin(info);
      startLivePause(info, true);
    }
    function handleOpponentPauseBegin(payload) {
      if (!vsState.room || vsState.isBot || vsState.role !== 'guest' || vsState.resultShown) return;
      if (!payload || !payload.pauseId) return;
      if (payload.matchId && payload.matchId !== vsState.matchId) return;
      if (vsState.pause.status !== 'none') return;
      vsState.pausePending = null;
      startLivePause(payload, false);
    }
    function startLivePause(info, isHost) {
      if (!vsState.room || vsState.isBot) return;
      if (info.matchId && info.matchId !== vsState.matchId) return;
      var duration = clamp(info.durationMs, 1000, PAUSE_BUDGET);
      var nextRound = Number(info.nextRound);
      if (!(nextRound >= 0 && nextRound < ((vsState.questions && vsState.questions.length) || vsState.questionCount))) return;
      if (vsState.nextRoundTimer) { clearTimeout(vsState.nextRoundTimer); vsState.nextRoundTimer = null; }
      clearRoundTimer();
      var p = vsPlayerInfo();
      var requesterId = String(info.requesterId || '');
      var isRequester = requesterId === p.id;
      // Count own request when the pause actually starts (not while pending).
      var pendingUsed = vsState.pausePending ? vsState.pausePending.requestsUsed : 0;
      if (isRequester) {
        vsState.pause.requestsUsed = Math.max(vsState.pause.requestsUsed || 0, pendingUsed || Number(info.requestsUsed) || (vsState.pause.requestsUsed + 1));
      }
      vsState.pausePending = null;
      vsState.pause.status = 'active';
      vsState.pause.pauseId = String(info.pauseId);
      vsState.pause.requesterId = requesterId;
      vsState.pause.nextRound = nextRound;
      vsState.pause.durationMs = duration;
      vsState.pause.startedAt = Date.now();
      vsState.pause.endsAt = Date.now() + duration;
      vsState.pause.remainingMs = duration;
      vsState.phaseInMatch = 'paused';
      var oppName = (vsState.opponent && vsState.opponent.name) || 'المنافس';
      var title = 'إيقاف مؤقت';
      var body = isRequester ? 'أوقفت المباراة مؤقتًا. سيُخصم الوقت المستهلك من رصيدك.' : ('طلب ' + oppName + ' إيقاف المباراة مؤقتًا.');
      updatePauseOverlayTick(true);
      showPauseOverlay({
        title: title,
        body: body,
        timer: formatClock(vsState.pause.remainingMs),
        budget: pauseBudgetText(),
        canResume: isRequester
      });
      updatePauseBanner('');
      updateArenaBar();
      vsState.pause.tickTimer = setInterval(function () {
        if (vsState.pause.status !== 'active') return;
        var remain = Math.max(0, vsState.pause.endsAt - Date.now());
        vsState.pause.remainingMs = remain;
        var timer = $('vs-pause-timer');
        if (timer) timer.textContent = formatClock(remain);
        updatePauseOverlayTick(false);
        if (remain <= 0) {
          if (isHost || isRequester) endLivePause(isHost ? 'host' : 'requester');
          else endLivePause('guest');
        }
      }, 200);
      saveSnapshot();
      icons();
    }
    function pauseBudgetText() {
      var p = vsPlayerInfo();
      var owner = vsState.pause.requesterId === p.id ? 'رصيدك' : 'رصيد المنافس';
      var left = Math.max(0, Math.round((vsState.pause.budgetMs || 0) / 1000));
      return 'رصيدك المتبقي: ' + left + ' ثانية · الطلبات: ' + (vsState.pause.requestsUsed || 0) + '/' + PAUSE_MAX_REQ;
    }
    function updatePauseOverlayTick(first) {
      var p = vsPlayerInfo();
      var budget = $('vs-pause-budget');
      if (budget) budget.textContent = pauseBudgetText();
    }
    function endLivePause(initiator) {
      if (!vsState.room || vsState.isBot) return;
      if (vsState.pause.status !== 'active') return;
      var pause = vsState.pause;
      if (pause.tickTimer) { clearInterval(pause.tickTimer); pause.tickTimer = null; }
      var elapsed = Math.max(0, Math.min(pause.durationMs, Date.now() - pause.startedAt));
      var p = vsPlayerInfo();
      var iAmRequester = pause.requesterId === p.id;
      if (iAmRequester) {
        pause.budgetMs = Math.max(0, pause.budgetMs - elapsed);
      }
      pause.status = 'ending';
      var endInfo = {
        matchId: vsState.matchId, pauseId: pause.pauseId, nextRound: pause.nextRound,
        elapsedMs: elapsed, requesterId: pause.requesterId, by: initiator
      };
      var isHost = vsState.role === 'host';
      if (initiator === 'host' && vsApi()) vsApi().sendPauseEnd(endInfo);
      else if (initiator === 'requester' && isHost && vsApi()) vsApi().sendPauseEnd(endInfo);
      else if (initiator === 'requester' && !isHost && vsApi()) vsApi().sendPauseEnd(endInfo);
      var token = Date.now();
      vsState._pauseEndingToken = token;
      var durationMs = pauseResumeMs();
      var leftSec = Math.max(1, Math.ceil(durationMs / 1000));
      showPauseOverlay({
        title: 'استئناف المباراة',
        body: 'الاستئناف خلال ' + leftSec + '...',
        timer: '00:0' + leftSec,
        budget: pauseBudgetText(),
        canResume: false
      });
      var started = Date.now();
      if (pause.endingTimer) clearInterval(pause.endingTimer);
      pause.endingTimer = setInterval(function () {
        if (vsState._pauseEndingToken !== token) return;
        var remain = durationMs - (Date.now() - started);
        var body = $('vs-pause-body');
        var timer = $('vs-pause-timer');
        var sec = Math.max(1, Math.ceil(remain / 1000));
        if (body) body.textContent = 'الاستئناف خلال ' + sec + '...';
        if (timer) timer.textContent = '00:0' + sec;
        if (remain <= 0) {
          clearInterval(pause.endingTimer);
          pause.endingTimer = null;
          finishLivePause(token, endInfo);
        }
      }, 100);
      void token;
    }
    function finishLivePause(token, endInfo) {
      if (vsState._pauseEndingToken !== token) return;
      vsState._pauseEndingToken = null;
      hidePauseOverlay();
      vsState.pause.status = 'none';
      vsState.pause.pauseId = null;
      vsState.pause.requesterId = null;
      vsState.pause.nextRound = null;
      vsState.phaseInMatch = 'arena';
      updatePauseBanner('');
      updateArenaBar();
      if (vsState.role === 'host') {
        hostStartNextRound(Number(endInfo.nextRound));
        // Presence sync/leave handlers own disconnect detection. The cached
        // flag can be stale while both peers complete the pause handshake.
      } else {
        // Guest waits for the host's authoritative start event; fallback sync.
        setTimeout(function () {
          if (vsState.room && !vsState.matchActive && vsState.pause.status === 'none') {
            try { vsApi().sendSyncRequest({ matchId: vsState.matchId }); } catch (e) {}
          }
        }, 1000);
      }
      saveSnapshot();
    }
    function handleOpponentPauseEnd(payload) {
      if (!vsState.room || vsState.isBot || vsState.resultShown) return;
      if (!payload || (payload.matchId && payload.matchId !== vsState.matchId)) return;
      if (vsState.pause.status === 'active') {
        // Peer ended the pause early (requester on guest or host expiry).
        if (payload.pauseId && payload.pauseId !== vsState.pause.pauseId) return;
        clearInterval(vsState.pause.tickTimer);
        vsState.pause.tickTimer = null;
        endLivePause('requester');
      }
    }
    function hostStartNextRound(roundIndex) {
      if (!vsState.room || vsState.isBot || vsState.role !== 'host' || vsState.resultShown) return;
      if (roundIndex >= ((vsState.questions && vsState.questions.length) || vsState.questionCount)) return;
      hidePauseOverlay();
      vsState.pause.status = 'none';
      vsState.pause.pauseId = null;
      vsState.pause.requesterId = null;
      vsState.pause.nextRound = null;
      vsState.phaseInMatch = 'arena';
      hostStartRound(roundIndex);
    }
    // Bot pause: freezes the player, the bot and the current round clock.
    function openBotPause() {
      if (!vsState.room || !vsState.isBot || vsState.botPaused || vsState.resolved) return;
      clearRoundTimer();
      if (vsState.botTimer) { clearTimeout(vsState.botTimer); vsState.botTimer = null; }
      if (vsState.botStageTimers && vsState.botStageTimers.length) {
        vsState.botStageTimers.forEach(function (t) { clearTimeout(t); });
        vsState.botStageTimers = [];
      }
      vsState.botPaused = true;
      vsState.botPauseStartedAt = Date.now();
      vsState.botPauseRemainingMs = Math.max(0, vsState.roundDeadlineMs - Date.now());
      var elapsed = Date.now() - vsState.roundStartMs;
      vsState.botPauseBotRemainingMs = vsState.botDecision && !vsState.oppLockedIn
        ? Math.max(200, (vsState.botDecision.timeMs || 5000) - elapsed)
        : 0;
      showPauseOverlay({
        title: 'إيقاف مؤقت',
        body: 'السؤال والمنافس متوقفان. ستستأنف من نفس اللحظة المتبقية.',
        timer: formatClock(vsState.botPauseRemainingMs),
        budget: 'إيقاف غير محدود ضد الأسطورة',
        canResume: true
      });
      updateArenaBar();
      saveSnapshot();
    }
    function resumeBotPause() {
      if (!vsState.room || !vsState.isBot || !vsState.botPaused) return;
      var pausedFor = Math.max(0, Date.now() - vsState.botPauseStartedAt);
      vsState.botPaused = false;
      hidePauseOverlay();
      vsState.roundStartMs += pausedFor;
      vsState.roundDeadlineMs = vsState.roundStartMs + (vsState.roundMs || roundMsDefault());
      // roundDeadlineMs was shifted by pausedFor, which preserves the remaining time.
      updateTimerVisual(Math.max(0, vsState.roundDeadlineMs - Date.now()));
      var oppBadge = $('vs-opp-badge');
      if (oppBadge && vsState.botLegend) {
        oppBadge.textContent = 'يفاضل';
        oppBadge.className = 'vs-pod-tag is-deliberating';
      }
      if (vsState.botPauseBotRemainingMs > 0 && vsState.botDecision && !vsState.oppLockedIn) {
        scheduleBotLock(vsState.botPauseBotRemainingMs);
        var stageDelay = 0;
        if (Array.isArray(vsState.botDecision.stages)) {
          vsState.botDecision.stages.forEach(function (st) {
            if (Number(st.delayMs) > (Date.now() - vsState.roundStartMs) + 3000) return;
            stageDelay = Math.max(stageDelay, Math.max(0, Number(st.delayMs) || 0));
          });
        }
      }
      startRoundTimerInterval();
      updateArenaBar();
      saveSnapshot();
    }
    function requesterResumePause() {
      if (vsState.isBot) { resumeBotPause(); return; }
      if (vsState.pause.status !== 'active') return;
      var p = vsPlayerInfo();
      if (vsState.pause.requesterId !== p.id) return;
      var isHost = vsState.role === 'host';
      if(!isHost) {
        // Guest requester ends early; host receives vs_pause_end and starts the countdown.
        endLivePauseForGuestEarly();
      } else {
        endLivePause('requester');
      }
    }
    function endLivePauseForGuestEarly() {
      if (vsState.pause.status !== 'active') return;
      var pause = vsState.pause;
      if (pause.tickTimer) { clearInterval(pause.tickTimer); pause.tickTimer = null; }
      var elapsed = Math.max(0, Math.min(pause.durationMs, Date.now() - pause.startedAt));
      pause.budgetMs = Math.max(0, pause.budgetMs - elapsed);
      pause.status = 'ending';
      // Host will send vs_pause_end; guest shows ending state until it / start arrives.
      var endInfo = { matchId: vsState.matchId, pauseId: pause.pauseId, nextRound: pause.nextRound, elapsedMs: elapsed, requesterId: pause.requesterId, by: 'requester' };
      if (vsApi()) vsApi().sendPauseEnd(endInfo);
      var token = Date.now();
      vsState._pauseEndingToken = token;
      var durationMs = pauseResumeMs();
      var seconds = Math.max(1, Math.ceil(durationMs / 1000));
      showPauseOverlay({ title: 'استئناف المباراة', body: 'الاستئناف خلال ' + seconds + '...', timer: '00:0' + seconds, budget: pauseBudgetText(), canResume: false });
      // Mirror the host ending countdown locally so the UI is ready for start.
      var started = Date.now();
      if (pause.endingTimer) clearInterval(pause.endingTimer);
      pause.endingTimer = setInterval(function () {
        if (vsState._pauseEndingToken !== token) return;
        var remain = durationMs - (Date.now() - started);
        var body = $('vs-pause-body');
        var timer = $('vs-pause-timer');
        var sec = Math.max(1, Math.ceil(remain / 1000));
        if (body) body.textContent = 'الاستئناف خلال ' + sec + '...';
        if (timer) timer.textContent = '00:0' + sec;
        if (remain <= 0) {
          clearInterval(pause.endingTimer);
          pause.endingTimer = null;
          finishLivePause(token, endInfo);
        }
      }, 100);
    }

    // ---------- Connection / presence / reconnect ----------
    function handleConnectionStatus(status) {
      if (!vsState.room || vsState.isBot || vsState.leaveInProgress) return;
      if (status === 'SUBSCRIBED') {
        var wasReconnecting = vsState.connection === 'reconnecting';
        vsState.connection = 'connected';
        vsState.connectAttempts = 0;
        if (vsState.reconnectTimer) { clearTimeout(vsState.reconnectTimer); vsState.reconnectTimer = null; }
        updateConnectionBanner('');
        updateArenaBar();
        if (vsState.phaseInMatch === 'waiting') {
          // Re-announce readiness after a reconnect.
          markReadyForSelf();
        } else if (vsState.matchActive && vsState.myLockedIn && !vsState.resolved) {
          vsApi().sendLockedIn(vsState.myTimeMs, vsState.roundIndex, { matchId: vsState.matchId });
          resyncFromServer();
        } else if (wasReconnecting && vsState.matchActive) {
          resyncFromServer();
        } else if (vsState.matchActive && vsState.role === 'guest') {
          try { vsApi().sendSyncRequest({ matchId: vsState.matchId }); } catch (e) {}
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED' || status === 'DISCONNECTED') {
        if (vsState.connection === 'reconnecting' && vsState.reconnectTimer) return;
        vsState.connection = 'reconnecting';
        updateConnectionBanner('انقطع الاتصال — جاري إعادة المحاولة...');
        updateArenaBar();
        scheduleReconnect();
      }
    }
    function scheduleReconnect() {
      if (!vsState.room || vsState.isBot || vsState.leaveInProgress || vsState.resultShown) return;
      if (returnedHome()) return;
      if (vsState.reconnectTimer) return;
      vsState.connectAttempts++;
      var delay = Math.min(5000, vsState.connectAttempts * 900);
      if (vsState.connectAttempts > 6) {
        updateConnectionBanner('تعذر استعادة الاتصال. تحقق من الشبكة ثم أعد المحاولة.');
        return;
      }
      vsState.reconnectTimer = setTimeout(function () {
        vsState.reconnectTimer = null;
        if (!vsState.room || vsState.leaveInProgress || vsState.resultShown) return;
        if (navigator.onLine === false) { scheduleReconnect(); return; }
        reconnectChannel();
      }, delay);
    }
    function retryConnection() {
      if (!vsState.room || vsState.isBot) return;
      vsState.connectAttempts = 0;
      if (vsState.reconnectTimer) { clearTimeout(vsState.reconnectTimer); vsState.reconnectTimer = null; }
      updateConnectionBanner('جاري إعادة الاتصال...');
      reconnectChannel();
    }
    async function resyncFromServer() {
      if (!vsState.room || vsState.isBot || !vsApi() || !vsApi().getRoom) return;
      var rid = vsState.room.room_id;
      var p = vsPlayerInfo();
      try {
        var info = await vsApi().getRoom(rid, p.id);
        if (!vsState.room || vsState.room.room_id !== rid || vsState.resultShown) return;
        if (!info || info.ok === false) return;
        if (info.status === 'completed') {
          applyServerOutcome(info, { record: true, fromResync: true });
          return;
        }
        if (info.status === 'abandoned') {
          toast('انتهت صلاحية المباراة', 'info');
          leaveToLobbyQuietly();
          return;
        }
        // Reconcile scores with server answers when available.
        var srvMy = vsState.role === 'host' ? (Number(info.host_score) || 0) : (Number(info.guest_score) || 0);
        var srvOpp = vsState.role === 'host' ? (Number(info.guest_score) || 0) : (Number(info.host_score) || 0);
        if (Number.isFinite(srvMy) && srvMy > 0) vsState.myScore = Math.max(vsState.myScore, srvMy);
        if (Number.isFinite(srvOpp) && srvOpp > 0) vsState.oppScore = Math.max(vsState.oppScore, srvOpp);
        var meScore = $('vs-me-score'); if (meScore) meScore.textContent = String(vsState.myScore);
        var oppScore = $('vs-opp-score'); if (oppScore) oppScore.textContent = String(vsState.oppScore);
        var serverRound = Number(info.current_round) || 0;
        if (vsState.role === 'guest' && vsState.phaseInMatch === 'countdown' &&
            vsState.matchActive && info.round_started_at) {
          // The broadcast can be lost during a rapid rematch. Rejoin the
          // authoritative round using the server clock, not a fresh 30 seconds.
          var recoveredRemain = 30000;
          if (info.server_now) {
            var recoveredStart = new Date(info.round_started_at).getTime();
            var recoveredNow = new Date(info.server_now).getTime();
            if (isFinite(recoveredStart) && isFinite(recoveredNow)) {
              recoveredRemain = Math.max(1000, Math.min(30000, 30000 - (recoveredNow - recoveredStart)));
            }
          }
          if (vsState.countdownTimer) { clearInterval(vsState.countdownTimer); vsState.countdownTimer = null; }
          vsState.phaseInMatch = 'arena';
          $('vs-waiting').classList.add('hidden');
          $('vs-arena').classList.remove('hidden');
          var countdownOverlay = $('vs-countdown-overlay');
          if (countdownOverlay) countdownOverlay.classList.add('hidden');
          startVsRound(serverRound, { remainingMs: recoveredRemain });
        }
        if (vsState.role === 'guest' && vsState.phaseInMatch === 'arena' && !vsState.resultShown) {
          if (serverRound !== vsState.roundIndex) {
            // Lost round transitions while offline: jump to the server's current round.
            startVsRound(Math.max(0, Math.min(vsState.questionCount - 1, serverRound)));
          } else if (!vsState.resolved && serverRound === vsState.roundIndex) {
            // Continue local timer (already frozen only during opponent grace).
          }
        }
        if (vsState.role === 'guest' && vsState.matchActive && info.host_id) {
          try { vsApi().sendSyncRequest({ matchId: vsState.matchId }); } catch (e) {}
        }
      } catch (e) { /* resync will be retried on next reconnect/visibility */ }
    }
    function handlePresenceSync(state) {
      if (!vsState.room || vsState.isBot || !state) return;
      var p = vsPlayerInfo();
      var selfRole = vsState.role;
      var oppRole = selfRole === 'host' ? 'guest' : 'host';
      var list = [];
      ['host', 'guest'].forEach(function (k) {
        if (Array.isArray(state[k])) state[k].forEach(function (x) { if (x) list.push(x); });
      });
      var opp = null;
      list.forEach(function (item) {
        var r = item.role || item.presenceKey;
        if (r === oppRole && !opp) opp = item;
      });
      if (vsState.phaseInMatch === 'waiting') {
        if (vsState.role === 'host') {
          if (opp) {
            if (!vsState.opponent || vsState.opponent.user_id !== opp.user_id) {
              vsState.opponent = { user_id: opp.user_id || '', name: opp.name || 'المنافس', avatar: opp.avatar || '', role: 'guest' };
              var waitTitle = $('vs-waiting-title');
              if (waitTitle) waitTitle.textContent = 'انضم ' + vsState.opponent.name + ' — جاري تجهيز الأسئلة...';
              updatePresenceMetadata();
            }
            if (!oppReadyWaiting && opp.user_id) {
              // Guest may have been ready before the host subscribed.
              markReadyForSelf().then(function (res) {
                if (res && res.both_ready && !vsState.startedCountdown) hostStartCountdown();
              });
            }
          }
          return;
        }
      }
      if (!opp) {
        vsState.opponentPresent = false;
        if (vsState.matchActive && !vsState.opponentLeaveTimer && !vsState.resultShown) {
          startOpponentLeaveGrace();
        } else if (vsState.phaseInMatch === 'waiting' && vsState.opponent) {
          vsState.opponent = null;
          var wt = $('vs-waiting-title');
          if (wt) wt.textContent = 'بانتظار انضمام المنافس...';
          toast('غادر المنافس الغرفة', 'info');
        }
        return;
      }
      vsState.opponentPresent = true;
      if (vsState.opponentLeaveTimer) {
        // Opponent came back within the grace period.
        cancelOpponentLeaveGrace(true);
      }
    }
    var oppReadyWaiting = false;
    function updatePresenceMetadata() {
      if (vsApi() && vsApi().updatePresence) vsApi().updatePresence({ inMatch: vsState.matchActive, ready: vsState.startedCountdown });
    }
    function handlePresenceLeave(payload) {
      if (!vsState.room || vsState.isBot || vsState.resultShown) return;
      var left = payload && (payload.leftPresences || payload.left_presence);
      var arr = Array.isArray(left) ? left : (left ? [left] : []);
      var p = vsPlayerInfo();
      var oppRole = vsState.role === 'host' ? 'guest' : 'host';
      var oppId = vsState.opponent && vsState.opponent.user_id;
      var opponentLeft = arr.length === 0;
      arr.forEach(function (item) {
        if (!item || typeof item !== 'object') return;
        var role = item.role || item.presenceKey;
        var uid = item.user_id;
        if (uid === p.id) return;
        if (role === oppRole || (oppId && uid === oppId)) opponentLeft = true;
      });
      if (!opponentLeft) return;
      vsState.opponentPresent = false;
      if (!vsState.matchActive) {
        if (vsState.phaseInMatch === 'waiting' && vsState.role === 'host') {
          vsState.opponent = null;
          var wt = $('vs-waiting-title');
          if (wt) wt.textContent = 'بانتظار انضمام المنافس...';
          toast('غادر المنافس الغرفة', 'info');
        } else if (vsState.phaseInMatch === 'waiting' && vsState.role === 'guest') {
          leaveToLobbyQuietly();
          toast('أُلغيت الغرفة', 'info');
        }
        return;
      }
      startOpponentLeaveGrace();
    }
    function startOpponentLeaveGrace() {
      if (vsState.opponentLeaveTimer || vsState.resultShown || vsState.leaveInProgress) return;
      if (vsState.connection !== 'connected') return; // service outage, not an opponent leave
      if (vsState.pause.status !== 'none') return; // grace starts when the pause ends
      var total = vsState.opponentLeaveTotalMs || 0;
      if (total >= RECONNECT_TOTAL_MS) {
        finalizeOpponentDisconnect();
        return;
      }
      // Freeze the local round clock while the opponent is absent.
      clearRoundTimer();
      vsState.opponentLeaveFrozenMs = Math.max(0, vsState.roundDeadlineMs - Date.now());
      vsState.opponentLeaveDeadlineMs = Date.now() + GRACE_MS;
      updateConnectionBanner('انقطع اتصال المنافس — بانتظار العودة (' + Math.ceil(GRACE_MS / 1000) + ')');
      updateArenaBar();
      vsState.opponentLeaveTimer = setInterval(function () {
        if (!vsState.room || vsState.isBot || vsState.resultShown) { clearInterval(vsState.opponentLeaveTimer); vsState.opponentLeaveTimer = null; return; }
        var remain = vsState.opponentLeaveDeadlineMs - Date.now();
        if (remain <= 0) {
          clearInterval(vsState.opponentLeaveTimer);
          vsState.opponentLeaveTimer = null;
          updateConnectionBanner('');
          finalizeOpponentDisconnect();
          return;
        }
        updateConnectionBanner('انقطع اتصال المنافس — بانتظار العودة (' + Math.ceil(remain / 1000) + ')');
      }, 250);
      saveSnapshot();
    }
    function cancelOpponentLeaveGrace(opponentReturned) {
      if (vsState.opponentLeaveTimer) { clearInterval(vsState.opponentLeaveTimer); vsState.opponentLeaveTimer = null; }
      if (vsState.opponentClaimTimer) { clearTimeout(vsState.opponentClaimTimer); vsState.opponentClaimTimer = null; }
      var frozen = vsState.opponentLeaveFrozenMs || 0;
      var total = vsState.opponentLeaveTotalMs || 0;
      var freezeStartedAt = vsState.opponentLeaveDeadlineMs ? (vsState.opponentLeaveDeadlineMs - GRACE_MS) : 0;
      if (freezeStartedAt > 0) total += Math.max(0, Date.now() - freezeStartedAt);
      vsState.opponentLeaveTotalMs = Math.min(RECONNECT_TOTAL_MS, total);
      vsState.opponentLeaveFrozenMs = 0;
      vsState.opponentLeaveDeadlineMs = 0;
      updateConnectionBanner('');
      updateArenaBar();
      if (opponentReturned && frozen > 0 && vsState.room && !vsState.resolved) {
        var now = Date.now();
        // Preserve the remaining time without granting fresh seconds.
        vsState.roundStartMs = now - Math.max(0, (vsState.roundMs || roundMsDefault()) - frozen);
        vsState.roundDeadlineMs = now + frozen;
        startRoundTimerInterval();
        updateTimerVisual(frozen);
        toast('عاد المنافس إلى المباراة', 'success');
      } else if (opponentReturned) {
        toast('عاد المنافس إلى المباراة', 'success');
      }
      saveSnapshot();
    }
    async function finalizeOpponentDisconnect() {
      if (!vsState.room || vsState.isBot || vsState.resultShown) return;
      var p = vsPlayerInfo();
      var api = vsApi();
      var roomId = vsState.room.room_id;
      try {
        var res = await api.claimDisconnect(roomId, p.id);
        if (!vsState.room || vsState.room.room_id !== roomId || vsState.resultShown) return;
        if (!res || res.ok === false) throw new Error('forfeit_failed');
        clearAllMatchTimers();
        vsState.opponentLeaveFrozenMs = 0;
        applyServerOutcome(res, { record: true });
      } catch (e) {
        if (!vsState.room || vsState.room.room_id !== roomId || vsState.resultShown) return;
        if (String((e && e.message) || '').indexOf('opponent_active') >= 0) {
          updateConnectionBanner('انقطع اتصال المنافس — جارٍ تأكيد الحالة');
          if (!vsState.opponentClaimTimer) {
            vsState.opponentClaimTimer = setTimeout(function () {
              vsState.opponentClaimTimer = null;
              finalizeOpponentDisconnect();
            }, 2000);
          }
          return;
        }
        updateConnectionBanner('تعذر حسم المباراة — تحقق من الشبكة');
        scheduleReconnect();
      }
    }

    // ---------- Live finish / result ----------
    function mapRoleScores(hostScore, guestScore) {
      var hs = Number(hostScore) || 0, gs = Number(guestScore) || 0;
      if (vsState.role === 'host') { vsState.myScore = hs; vsState.oppScore = gs; }
      else { vsState.myScore = gs; vsState.oppScore = hs; }
    }
    function outcomeOf() {
      if (vsState.finishReason === 'forfeit' || vsState.finishReason === 'disconnect') {
        if (vsState.forfeitWin) return 'win';
        if (vsState.forfeited) return 'loss';
      }
      if (vsState.myScore > vsState.oppScore) return 'win';
      if (vsState.myScore < vsState.oppScore) return 'loss';
      return 'tie';
    }
    function recordCompletedMatch() {
      if (vsState.matchRecorded) return vsState.rewardInfo;
      vsState.matchRecorded = true;
      var X = global.PortalVSMatches;
      if (!X || !X.recordMatch) return null;
      var outcome = outcomeOf();
      var subjectId = (vsState.room && vsState.room.subject_id) || '';
      var subInfo = scopeData()[subjectId];
      var subjectTitle = (subInfo && (subInfo.subject.subject_title || subInfo.subject.subject_id)) || subjectId;
      var answers = (vsState.myAnswers || []).filter(Boolean).map(function (a) {
        return { key: a.qKey, correct: !!a.correct, score: Number(a.score) || 0, timeMs: Number(a.timeMs) || 0 };
      });
      var p = vsPlayerInfo();
      var matchId = vsState.recordId || vsState.matchId || (p.id + '_' + Date.now());
      try {
        var res = X.recordMatch({
          id: matchId,
          t: Date.now(),
          subjectId: subjectId,
          subjectTitle: subjectTitle,
          arena: vsState.isBot ? 'bot' : 'live',
          opponentId: (vsState.opponent && vsState.opponent.user_id) || (vsState.botLegend ? ('legend:' + vsState.botLegend.id) : ''),
          opponentName: (vsState.opponent && vsState.opponent.name) || (vsState.botLegend && vsState.botLegend.name) || 'المنافس',
          questionCount: vsState.questionCount,
          myScore: vsState.myScore,
          oppScore: vsState.oppScore,
          outcome: outcome,
          completed: true,
          forfeit: !!vsState.forfeited,
          forfeitWin: !!vsState.forfeitWin,
          answers: answers
        });
        vsState.rewardInfo = res;
        try { localStorage.setItem('portal_data_touched_v1', String(Date.now())); } catch (e) {} // audit-ignore: sync touch
        S.leagueRows = null;
        S.leagueStamp = 0;
        S.leagueRowsAllTime = null;
        S.leagueStampAllTime = 0;
        try {
          if (window.PortalCloud && window.PortalCloud.configured && window.PortalCloud.configured() && window.PortalCloud.linked && window.PortalCloud.linked()) {
            window.PortalCloud.pushSoon();
          }
        } catch (e) {} // audit-ignore: optional cloud push
        try {
          if (window.PortalLeague && window.PortalLeague.linked && window.PortalLeague.linked()) {
            window.PortalLeague.syncWeek().catch(function (e) {
              if (window.PortalLog) window.PortalLog.info('vs league sync', String((e && e.message) || e));
            });
          }
        } catch (e) {} // audit-ignore: optional league sync
        return res;
      } catch (e) {
        vsState.matchRecorded = false; // allow retry
        if (window.PortalLog) window.PortalLog.info('vs record failed', String((e && e.message) || e));
        return null;
      }
    }
    function recordForfeitForExit(info) {
      var X = global.PortalVSMatches;
      if (!X || !X.recordMatch) return null;
      var p = vsPlayerInfo();
      info = info || {};
      try {
        return X.recordMatch({
          id: info.matchId || vsState.recordId || vsState.matchId || randomId('forfeit'),
          t: Date.now(),
          subjectId: info.subjectId || (vsState.room && vsState.room.subject_id) || '',
          subjectTitle: info.subjectTitle || scopeLabel(info.subjectId || (vsState.room && vsState.room.subject_id) || '', info.chapterId || (vsState.room && vsState.room.chapter_id) || 'all'),
          arena: info.arena || (vsState.isBot ? 'bot' : 'live'),
          opponentId: info.opponentId || (vsState.opponent && vsState.opponent.user_id) || '',
          opponentName: info.opponentName || (vsState.opponent && vsState.opponent.name) || 'المنافس',
          questionCount: normalizeCount(info.questionCount || vsState.questionCount),
          myScore: Number(vsState.myScore) || 0,
          oppScore: Number(vsState.oppScore) || 0,
          outcome: 'loss',
          completed: true,
          forfeit: true,
          forfeitWin: false,
          answers: (info.answers || vsState.myAnswers || []).filter(Boolean).map(function (a) {
            return { key: a.qKey, correct: !!a.correct, score: Number(a.score) || 0, timeMs: Number(a.timeMs) || 0 };
          })
        });
      } catch (e) { return null; }
    }
    function applyServerOutcome(info, opts) {
      opts = opts || {};
      if (!info) return;
      vsState.finishConfirmed = true;
      vsState.finishError = false;
      vsState.finishSyncing = false;
      vsState.resultPending = false;
      vsState.finishReason = info.finish_reason || 'completed';
      mapRoleScores(info.host_score, info.guest_score);
      var winner = info.winner_id || null;
      var myId = vsPlayerInfo().id;
      if (vsState.finishReason === 'forfeit' || vsState.finishReason === 'disconnect') {
        vsState.forfeitWin = winner === myId;
        vsState.forfeited = !vsState.forfeitWin && winner && winner !== myId;
      } else if (vsState.finishReason === 'completed') {
        if (vsState.myScore > vsState.oppScore) vsState.forfeitWin = false;
        else if (vsState.myScore < vsState.oppScore) vsState.forfeitWin = false;
      }
      if (opts.record) recordCompletedMatch();
      showVsResult({ finishReason: vsState.finishReason, fromServer: true });
    }
    async function finishLiveMatchAsHost() {
      if (!vsState.room || vsState.isBot || vsState.resultShown) return;
      if (vsState.finishSyncing) return;
      vsState.finishSyncing = true;
      var p = vsPlayerInfo();
      var api = vsApi();
      var roomId = vsState.room.room_id;
      vsState.resultPending = true;
      try {
        await ensurePendingAnswers();
        var winnerId = vsState.myScore > vsState.oppScore ? p.id : (vsState.oppScore > vsState.myScore ? (vsState.opponent && vsState.opponent.user_id) : null);
        var res;
        try {
          res = await api.finishMatch(roomId, vsState.myScore, vsState.oppScore, winnerId, p.id);
        } catch (e) {
          res = await api.finishMatch(roomId, vsState.myScore, vsState.oppScore, winnerId, p.id);
        }
        if (!res || res.ok !== true) throw new Error('finish_failed');
        vsState.finishSyncing = false;
        vsState.resultPending = false;
        vsState.finishConfirmed = true;
        vsState.finishError = false;
        if (res.host_score !== undefined && res.guest_score !== undefined) mapRoleScores(res.host_score, res.guest_score);
        vsState.finishReason = res.finish_reason || 'completed';
        try {
          api.sendMatchEnd({
            matchId: vsState.matchId, hostScore: res.host_score !== undefined ? res.host_score : (vsState.role === 'host' ? vsState.myScore : vsState.oppScore),
            guestScore: res.guest_score !== undefined ? res.guest_score : (vsState.role === 'host' ? vsState.oppScore : vsState.myScore),
            winnerId: res.winner_id || null, finishReason: vsState.finishReason, status: 'completed'
          });
        } catch (e) {}
        showVsResult({ finishReason: vsState.finishReason });
      } catch (e) {
        vsState.finishSyncing = false;
        vsState.resultPending = false;
        vsState.finishError = true;
        showVsResult({ finishReason: 'completed', syncError: true });
      }
    }
    async function guestPollForResult(allowError, attempt) {
      if (!vsState.room || vsState.isBot || vsState.resultShown || vsState.resultPending) return;
      attempt = Number(attempt) || 0;
      vsState.resultPending = true;
      try {
        var room = vsState.room;
        var info = await vsApi().getRoom(room.room_id, vsPlayerInfo().id);
        if (vsState.room !== room || vsState.resultShown) return;
        vsState.resultPending = false;
        if (info && info.status === 'completed') {
          vsState.finishError = false;
          applyServerOutcome(info, { record: true });
          return;
        }
        if (allowError && info && info.status === 'active' && attempt < 8 && !vsState.resultShown) {
          // Host may still be confirming on the server; retry a few times.
          setTimeout(function () {
            if (vsState.room === room && !vsState.resultShown) {
              try { vsApi().sendSyncRequest({ matchId: vsState.matchId }); } catch (e) {}
              guestPollForResult(allowError, attempt + 1);
            }
          }, 1200);
          return;
        }
        vsState.finishError = true;
        if (allowError && !vsState.resultShown) showVsResult({ finishReason: 'completed', syncError: true });
      } catch (e) {
        if (vsState.room !== room || vsState.resultShown) return;
        vsState.resultPending = false;
        vsState.finishError = true;
        if (allowError && attempt < 5 && vsState.room && !vsState.resultShown) {
          setTimeout(function () { if (vsState.room === room && !vsState.resultShown) guestPollForResult(true, attempt + 1); }, 1200);
        } else if (allowError && !vsState.resultShown) {
          showVsResult({ finishReason: 'completed', syncError: true });
        }
      }
    }
    function handleOpponentMatchEnd(payload) {
      if (!payload || !vsState.room || vsState.isBot || vsState.resultShown) return;
      if (payload.matchId && payload.matchId !== vsState.matchId) return;
      if (payload.status === 'abandoned') {
        if (vsState.matchActive) return;
        clearAllMatchTimers();
        var abandonRoomId = vsState.room && vsState.room.room_id;
        var abandonP = vsPlayerInfo();
        if (abandonRoomId && vsApi() && vsApi().leaveRoomRpc) {
          try { vsApi().leaveRoomRpc(abandonRoomId, abandonP.id).catch(function () {}); } catch (e) {}
        }
        leaveToLobbyQuietly();
        removeSnapshot();
        toast(payload.finishReason === 'content_mismatch' ? 'أُلغيت الغرفة: إصدار المحتوى مختلف بين الجهازين' : 'أُلغيت الغرفة', 'info');
        return;
      }
      if (vsState.role === 'host') return;
      if (payload.status && payload.status !== 'completed') return;
      // A broadcast is a wake-up signal, never proof of a result.
      resyncFromServer();
    }
    function handleOpponentForfeit(payload) {
      if (!payload || !vsState.room || vsState.isBot || vsState.resultShown) return;
      if (payload.matchId && payload.matchId !== vsState.matchId) return;
      var myId = vsPlayerInfo().id;
      if (payload.playerId && payload.playerId === myId) return;
      resyncFromServer();
    }
    function handleOpponentSyncRequest(payload) {
      if (!vsState.room || vsState.isBot || vsState.resultShown) return;
      if (payload && payload.matchId && payload.matchId !== vsState.matchId) return;
      if (vsState.role !== 'host') return;
      if (vsState.finishConfirmed) {
        try {
          vsApi().sendMatchEnd({
            matchId: vsState.matchId,
            hostScore: vsState.role === 'host' ? vsState.myScore : vsState.oppScore,
            guestScore: vsState.role === 'host' ? vsState.oppScore : vsState.myScore,
            finishReason: vsState.finishReason || 'completed', status: 'completed'
          });
        } catch (e) {}
        return;
      }
      if (vsState.resolved && vsState.roundIndex >= vsState.questionCount - 1) {
        // Guest reached the final flash and is asking for the outcome: retry
        // the authoritative finish on the host.
        finishLiveMatchAsHost();
        return;
      }
      try {
        vsApi().sendSyncState({
          matchId: vsState.matchId, roundIndex: vsState.roundIndex,
          hostScore: vsState.role === 'host' ? vsState.myScore : vsState.oppScore,
          guestScore: vsState.role === 'host' ? vsState.oppScore : vsState.myScore,
          resolved: !!vsState.resolved, paused: vsState.pause.status !== 'none', serverNow: Date.now()
        });
      } catch (e) {}
    }
    function handleOpponentSyncState(payload) {
      if (!payload || !vsState.room || vsState.isBot || vsState.resultShown) return;
      if (payload.matchId && payload.matchId !== vsState.matchId) return;
      if (vsState.role !== 'guest') return;
      if (payload.paused || vsState.pause.status !== 'none') return;
      if (vsState.phaseInMatch === 'countdown' && typeof payload.roundIndex === 'number' && vsState.phaseInMatch !== 'arena' && payload.resolved === false) {
        // Host is already in the arena; recover a lost start event.
        if (payload.roundIndex >= 0 && payload.roundIndex < vsState.questionCount) {
          vsState.matchActive = true;
          vsState.phaseInMatch = 'arena';
          $('vs-waiting').classList.add('hidden');
          $('vs-arena').classList.remove('hidden');
          startVsRound(Number(payload.roundIndex));
          return;
        }
      }
      if (vsState.phaseInMatch === 'arena' && !vsState.resolved && typeof payload.roundIndex === 'number' && payload.roundIndex > vsState.roundIndex) {
        // Guest missed a round start; align with the host's current round.
        startVsRound(Number(payload.roundIndex));
      }
    }

    // ---------- Result screen ----------
    function buildReviewFilterButtons() {
      Array.prototype.forEach.call(document.querySelectorAll('.vs-review-filter'), function (b) {
        var on = (b.getAttribute('data-filter') || 'all') === (vsState.reviewFilter || 'all');
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    function renderVsReview() {
      var list = $('vs-review-list');
      if (!list) return;
      list.innerHTML = '';
      buildReviewFilterButtons();
      var letters = qLetters();
      var totalQ = (vsState.questions && vsState.questions.length) || vsState.questionCount || (vsState.myAnswers || []).length;
      var filter = vsState.reviewFilter || 'all';
      var practice = $('vs-practice-wrong');
      if (practice) {
        var wrong = (vsState.myAnswers || []).filter(function (a) { return a && a.q && !a.correct; });
        practice.classList.toggle('hidden', filter !== 'wrong' || !wrong.length || !ctx.startReviewPractice);
        practice.onclick = function () {
          if (!vsState.resultShown || !wrong.length || !ctx.startReviewPractice) return;
          ctx.startReviewPractice(wrong.map(function (a) { return a.q; }), 'أخطاء التحدي', 'custom');
        };
      }
      (vsState.myAnswers || []).forEach(function (ans, idx) {
        if (!ans || !ans.q) return;
        var unw = (typeof ans.pick !== 'number' || ans.pick < 0);
        if (filter === 'wrong' && ans.correct) return;
        if (filter === 'unanswered' && !unw) return;
        var q = ans.q;
        var card = document.createElement('div');
        card.className = 'vs-review-card';
        var stems = stemPair(q);
        var stemLang = stems[0] ? stems[0].lang : 'ar';
        var correctIdx = typeof q.answer === 'number' ? q.answer : 0;
        var top = document.createElement('div');
        top.className = 'vs-review-top';
        top.innerHTML = '<span class="vs-review-num">السؤال ' + (idx + 1) + ' من ' + totalQ + '</span>' +
          '<span class="vs-review-badge ' + (ans.correct ? 'is-correct' : 'is-wrong') + '">' +
          escapeHtml(ans.correct ? 'صحيحة' : (unw ? 'انتهى الوقت' : 'غير صحيحة')) + '</span>';
        card.appendChild(top);
        var stem = document.createElement('div');
        stem.className = 'vs-review-stem';
        setDirectionalText(stem, richHtml(stems[0] ? stems[0].t : ''), stemLang);
        card.appendChild(stem);
        var optsWrap = document.createElement('div');
        optsWrap.className = 'vs-review-options';
        (q.options || []).forEach(function (o, oi) {
          var pair = optsPair(q, oi);
          var row = document.createElement('div');
          var cls = 'vs-review-option';
          if (oi === correctIdx) cls += ' is-correct';
          if (oi === ans.pick) cls += ' is-mine';
          if (oi === ans.pick && !ans.correct) cls += ' is-wrong';
          var oppPickRound = (vsState.oppAnswers && typeof vsState.oppAnswers[idx] === 'number') ? vsState.oppAnswers[idx] : null;
          if (oppPickRound !== null && oi === oppPickRound) cls += ' is-opp';
          row.className = cls;
          var tags = [];
          if (oi === ans.pick) tags.push('إجابتك');
          if (oi === correctIdx) tags.push('الصحيحة');
          if (oppPickRound !== null && oi === oppPickRound && oi !== ans.pick) tags.push('المنافس');
          var tagHtml = tags.length ? '<span class="vs-review-option-tag">' + escapeHtml(tags.join(' · ')) + '</span>' : '';
          row.innerHTML = '<span class="vs-review-option-letter">' + escapeHtml(letters[oi] || '') + '</span>' +
            '<span class="vs-review-option-text" dir="' + ((pair[0] && pair[0].lang === 'en') ? 'ltr' : 'rtl') + '" lang="' + ((pair[0] && pair[0].lang === 'en') ? 'en' : 'ar') + '">' +
            richHtml(pair[0] ? pair[0].t : '') + '</span>' + tagHtml;
          optsWrap.appendChild(row);
        });
        card.appendChild(optsWrap);
        var meta = document.createElement('div');
        meta.className = 'vs-review-meta';
        meta.textContent = 'زمنك: ' + formatSeconds(ans.timeMs) + ' · النقاط: +' + (Number(ans.score) || 0) + (unw ? ' · لم تُجب ضمن الوقت' : '');
        card.appendChild(meta);
        var expl = explanationFor(q);
        var explLang = AR_RE.test(expl) ? 'ar' : 'en';
        var explEl = document.createElement('div');
        explEl.className = 'vs-review-expl';
        setDirectionalText(explEl, expl ? richHtml(expl) : escapeHtml('لا يوجد شرح متاح لهذا السؤال.'), explLang);
        card.appendChild(explEl);
        if (q.origin && toggleSavedKey && saveKeyOf) {
          var key = saveKeyOf(q.origin, q.id);
          var saveBtn = document.createElement('button');
          saveBtn.type = 'button';
          saveBtn.className = 'vs-review-save';
          var paintSave = function () {
            var on = !!(S.saved && S.saved[key]);
            saveBtn.textContent = on ? 'محفوظ' : 'حفظ للمراجعة';
            saveBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
            saveBtn.classList.toggle('is-saved', on);
          };
          saveBtn.onclick = async function () {
            if (saveBtn.disabled) return;
            saveBtn.disabled = true;
            var previous = S.saved ? S.saved[key] : null;
            var item = { origin: q.origin, snapshot: JSON.parse(JSON.stringify(q)), savedAt: Date.now() };
            try {
              var ok = await toggleSavedKey(key, item);
              if (ok === false) {
                if (previous) S.saved[key] = previous; else delete S.saved[key];
                toast('تعذّر حفظ التغيير على الجهاز.', 'error');
              } else {
                updateSavedBadge();
                paintSave();
                toast(S.saved && S.saved[key] ? 'تم حفظ السؤال' : 'أُزيل من المحفوظة', S.saved && S.saved[key] ? 'success' : 'info');
              }
            } catch (e) {
              toast('تعذّر حفظ التغيير على الجهاز.', 'error');
            } finally {
              saveBtn.disabled = false;
            }
          };
          paintSave();
          card.appendChild(saveBtn);
        }
        list.appendChild(card);
      });
    }

    function showVsResult(opts) {
      opts = opts || {};
      if (vsState.resultShown && !opts.syncError) return;
      clearRoundTimer();
      if (vsState.botTimer) { clearTimeout(vsState.botTimer); vsState.botTimer = null; }
      if (vsState.botStageTimers && vsState.botStageTimers.length) {
        vsState.botStageTimers.forEach(function (t) { clearTimeout(t); });
        vsState.botStageTimers = [];
      }
      if (vsState.nextRoundTimer) { clearTimeout(vsState.nextRoundTimer); vsState.nextRoundTimer = null; }
      if (vsState.countdownTimer) { clearInterval(vsState.countdownTimer); vsState.countdownTimer = null; }
      if (vsState.opponentLeaveTimer) { clearInterval(vsState.opponentLeaveTimer); vsState.opponentLeaveTimer = null; }
      if (vsState.pause.tickTimer) { clearInterval(vsState.pause.tickTimer); vsState.pause.tickTimer = null; }
      if (vsState.pause.endingTimer) { clearInterval(vsState.pause.endingTimer); vsState.pause.endingTimer = null; }
      hidePauseOverlay();
      updatePauseBanner('');
      updateConnectionBanner('');
      var syncError = !!opts.syncError;
      if (!syncError) {
        vsState.resultShown = true;
        vsState.matchActive = false;
        vsState.phaseInMatch = 'result';
      }
      if (opts.finishReason) vsState.finishReason = opts.finishReason;
      var outcome = outcomeOf();
      var oppLabel = (vsState.isBot && vsState.botLegend) ? vsState.botLegend.name : ((vsState.opponent && vsState.opponent.name) || 'المنافس');
      var iconEl = $('vs-result-icon');
      var titleEl = $('vs-result-title');
      var subEl = $('vs-result-sub');
      var questionCount = (vsState.questions && vsState.questions.length) || vsState.questionCount || 5;
      var correctCount = (vsState.myAnswers || []).filter(function (a) { return a && a.correct; }).length;
      var answered = (vsState.myAnswers || []).filter(Boolean);
      var avgMs = answered.length ? answered.reduce(function (s, a) { return s + (Number(a.timeMs) || 0); }, 0) / answered.length : 0;
      var isForfeitReason = vsState.finishReason === 'forfeit' || vsState.finishReason === 'disconnect';
      if (titleEl) {
        if (syncError) titleEl.textContent = 'تعذر تأكيد النتيجة';
        else if (isForfeitReason && vsState.forfeitWin) titleEl.textContent = vsState.finishReason === 'disconnect' ? 'انقطع اتصال المنافس' : 'فزت بالتحدي';
        else if (isForfeitReason && vsState.forfeited) titleEl.textContent = 'انسحبت من التحدي';
        else titleEl.textContent = outcome === 'win'
          ? (vsState.isBot ? ('فوز على ' + oppLabel) : 'فوز')
          : (outcome === 'tie' ? ('تعادل مع ' + oppLabel) : ('خسارة أمام ' + oppLabel));
      }
      if (subEl) {
        if (syncError) {
          subEl.textContent = 'لم يؤكد الخادم إنهاء المباراة بعد. أعد المحاولة قبل مغادرة الصفحة حتى تُحفظ النتيجة والغرفة بشكل صحيح.';
        } else if (isForfeitReason && vsState.forfeitWin) {
          subEl.textContent = (vsState.finishReason === 'disconnect' ? 'لم يعد المنافس إلى المباراة خلال المهلة.' : 'انسحاب المنافس يمنحك الفوز بالمباراة.');
        } else if (isForfeitReason && vsState.forfeited) {
          subEl.textContent = 'انسحبت من التحدي؛ سُجّلت خسارة بلا نقاط أسبوعية.';
        } else {
          subEl.textContent = 'أجبت ' + correctCount + ' من ' + questionCount + ' بشكل صحيح بمتوسط ' + formatSeconds(avgMs) + ' لكل سؤال.';
        }
      }
      if (iconEl) {
        if (syncError) iconEl.innerHTML = '<i data-lucide="alert-triangle"></i>';
        else if (isForfeitReason && vsState.forfeitWin) iconEl.innerHTML = '<i data-lucide="flag"></i>';
        else iconEl.innerHTML = outcome === 'win' ? '<i data-lucide="trophy"></i>' : (outcome === 'tie' ? '<i data-lucide="swords"></i>' : '<i data-lucide="target"></i>');
      }

      var rewardInfo = null;
      var reward = 0;
      if (!syncError) {
        rewardInfo = recordCompletedMatch();
        reward = rewardInfo && typeof rewardInfo.reward === 'number' ? rewardInfo.reward : 0;
      }
      var ratio = Math.min(100, Math.round((vsState.myScore / Math.max(1, vsMaxScore())) * 1000) / 10);

      if (vsState.isBot && vsState.botLegend && botApi() && botApi().recordMatchResult && !syncError) {
        var adaptive = global.PortalVSAdaptive;
        if (adaptive && vsState.adaptiveOwner === vsPlayerInfo().id && adaptiveOwner === vsState.adaptiveOwner && !vsState.forfeited) {
          var key = vsState.adaptiveSubject;
          var aggregate = { wins: outcome === 'win' ? 1 : 0, losses: outcome === 'loss' ? 1 : 0, ties: outcome === 'tie' ? 1 : 0 };
          adaptiveProfiles[key] = adaptive.recordAggregate(adaptiveProfiles[key] || adaptive.createProfile(), aggregate).profile;
        }
        botApi().recordMatchResult(vsState.botLegend.id, outcome);
      }

      var ratioEl = $('vs-result-ratio');
      if (ratioEl) ratioEl.textContent = ratio + '%';
      var rewardEl = $('vs-result-reward');
      if (rewardEl) rewardEl.textContent = rewardText(reward);
      var correctEl = $('vs-result-correct');
      if (correctEl) correctEl.textContent = correctCount + ' / ' + questionCount;
      var avgEl = $('vs-result-avgtime');
      if (avgEl) avgEl.textContent = formatSeconds(avgMs);
      var reasonEl = $('vs-result-reason');
      if (reasonEl) {
        if (isForfeitReason) {
          reasonEl.textContent = vsState.finishReason === 'disconnect' ? 'سبب الإنهاء: انقطاع اتصال المنافس' : (vsState.forfeited ? 'سبب الإنهاء: انسحابك من المباراة' : 'سبب الإنهاء: انسحاب المنافس');
          reasonEl.classList.remove('hidden');
        } else {
          reasonEl.classList.add('hidden');
          reasonEl.textContent = '';
        }
      }
      var noteEl = $('vs-result-reward-note');
      if (noteEl) {
        if (syncError) {
          noteEl.textContent = 'لن تُسجَّل النقاط الأسبوعية حتى يؤكد الخادم النتيجة.';
        } else {
          var rec = rewardInfo && rewardInfo.record;
          if (vsState.forfeited) {
            noteEl.textContent = 'الانسحاب لا يمنح نقاطًا أسبوعية.';
          } else if (!rec) {
            noteEl.textContent = 'لم تُسجَّل مكافأة أسبوعية لهذه المباراة.';
          } else if (!rec.qualified) {
            noteEl.textContent = 'تجاوزت 5 مباريات مؤهلة اليوم؛ تبقى المباراة للتدريب ولا تضيف نقاطًا أسبوعية.';
          } else if (rec.capped) {
            noteEl.textContent = 'وصلت مساهمة التحديات إلى سقف 75 نقطة هذا الأسبوع.';
          } else if (vsState.forfeitWin) {
            noteEl.textContent = 'أداء ' + format2(rec.performance) + ' = ' + format2(rec.reward) + ' نقطة أسبوعية. لا مكافأة فوز لأن الخصم انسحب.';
          } else if (rec.reward <= 0) {
            noteEl.textContent = 'لم تُضف نقاطًا جديدة: الإجابات الصحيحة كانت لأسئلة احتُسبت مسبقًا هذا الأسبوع.';
          } else {
            noteEl.textContent = 'أداء ' + format2(rec.performance) + ' + مكافأة نتيجة ' + format2(rec.bonus) + ' = ' + format2(rec.reward) + ' نقطة أسبوعية.';
          }
        }
      }

      var s1 = $('vs-final-p1-score');
      var s2 = $('vs-final-p2-score');
      if (s1) s1.textContent = String(vsState.myScore);
      if (s2) s2.textContent = String(vsState.oppScore);
      var p1Label = $('vs-final-p1-label');
      if (p1Label) p1Label.textContent = 'أنت';
      var p2Label = $('vs-final-p2-label');
      if (p2Label) p2Label.textContent = oppLabel;

      var retry = $('vs-btn-retry-finish');
      if (retry) {
        retry.classList.toggle('hidden', !syncError);
        retry.disabled = !syncError || vsState.finishSyncing;
        if (!retry._wiredRetry) {
          retry._wiredRetry = true;
          retry.onclick = function () { retryLiveFinish(); };
        }
      }
      var exitBtn = $('vs-btn-exit');
      if (exitBtn) exitBtn.disabled = syncError;
      var review = $('vs-review');
      if (review && !syncError) review.classList.add('hidden');
      var btnReview = $('vs-btn-review');
      if (btnReview) {
        btnReview.disabled = syncError;
        btnReview.setAttribute('aria-expanded', 'false');
      }
      var btnRematch = $('vs-btn-rematch');
      if (btnRematch) btnRematch.disabled = syncError || !!(vsState.rematch && vsState.rematch.outbound);
      setupVsResultActions();
      hideRematchPrompt();
      if (!syncError) removeSnapshot();
      $('vs-arena').classList.add('hidden');
      $('vs-result').classList.remove('hidden');
      vsState.resultShown = !syncError;
      if (!syncError) vsState.phaseInMatch = 'result';
      updateArenaBar();
      icons();
      var titleFocus = $('vs-result-title');
      if (titleFocus && !syncError) { try { titleFocus.setAttribute('tabindex', '-1'); titleFocus.focus({ preventScroll: true }); } catch (e) {} }
    }
    async function retryLiveFinish() {
      if (!vsState.room || vsState.isBot || vsState.finishSyncing) return;
      vsState.finishSyncing = true;
      var retry = $('vs-btn-retry-finish');
      if (retry) retry.disabled = true;
      try {
        if (vsState.role === 'host') {
          vsState.finishError = false;
          var p = vsPlayerInfo();
          var api = vsApi();
          await ensurePendingAnswers();
          var winnerId = vsState.myScore > vsState.oppScore ? p.id : (vsState.oppScore > vsState.myScore ? (vsState.opponent && vsState.opponent.user_id) : null);
          var res = await api.finishMatch(vsState.room.room_id, vsState.myScore, vsState.oppScore, winnerId, p.id);
          if (!res || res.ok !== true) throw new Error('finish_failed');
          vsState.finishSyncing = false;
          vsState.finishError = false;
          vsState.finishConfirmed = true;
          if (res.host_score !== undefined && res.guest_score !== undefined) mapRoleScores(res.host_score, res.guest_score);
          try { api.sendMatchEnd({ matchId: vsState.matchId, hostScore: res.host_score !== undefined ? res.host_score : (vsState.role === 'host' ? vsState.myScore : vsState.oppScore), guestScore: res.guest_score !== undefined ? res.guest_score : (vsState.role === 'host' ? vsState.oppScore : vsState.myScore), winnerId: res.winner_id || null, finishReason: res.finish_reason || 'completed', status: 'completed' }); } catch (e) {}
          showVsResult({ finishReason: res.finish_reason || 'completed' });
        } else {
          await guestPollForResult(false, 0);
          vsState.finishSyncing = false;
          if (vsState.finishError) {
            toast('لم يؤكد الخادم النتيجة بعد. أعد المحاولة.', 'error');
            if (retry) retry.disabled = false;
          }
        }
      } catch (e) {
        vsState.finishSyncing = false;
        if (retry) retry.disabled = false;
        toast('تعذر تأكيد النتيجة: تحقق من الاتصال وأعد المحاولة', 'error');
      }
    }

    function hideRematchPrompt() {
      var p = $('vs-rematch-prompt');
      if (p) p.classList.add('hidden');
      var st = $('vs-rematch-status');
      if (st && (vsState.rematch && !vsState.rematch.outbound && !vsState.rematch.incoming)) st.classList.add('hidden');
    }
    function showRematchPrompt(text) {
      var p = $('vs-rematch-prompt');
      if (!p) return;
      var t = $('vs-rematch-text');
      if (t) t.textContent = text;
      p.classList.remove('hidden');
    }
    function handleOpponentRematchRequest(payload) {
      if (!vsState.room || vsState.isBot || !vsState.resultShown) return;
      if (!payload) return;
      if (payload.matchId && payload.matchId !== vsState.matchId) return;
      if (vsState.rematch.incoming || vsState.rematch.outbound) return;
      vsState.rematch.incoming = true;
      vsState.rematch.settings = payload.settings || null;
      var name = (vsState.opponent && vsState.opponent.name) || 'المنافس';
      showRematchPrompt('طلب ' + name + ' إعادة المواجهة بنفس الإعدادات.');
      if (vsState.rematch.timer) clearTimeout(vsState.rematch.timer);
      vsState.rematch.timer = setTimeout(function () {
        if (vsState.rematch.incoming) {
          try { vsApi().sendRematchResponse({ matchId: vsState.matchId, accept: false, playerId: vsPlayerInfo().id, reason: 'timeout' }); } catch (e) {}
          vsState.rematch.incoming = false;
          hideRematchPrompt();
          toast('انتهت مهلة طلب إعادة المواجهة', 'info');
        }
      }, 20000);
    }
    function acceptRematch() {
      if (!vsState.rematch.incoming) return;
      vsState.rematch.incoming = false;
      if (vsState.rematch.timer) { clearTimeout(vsState.rematch.timer); vsState.rematch.timer = null; }
      hideRematchPrompt();
      var st = $('vs-rematch-status');
      if (st) { st.textContent = 'جاري تجهيز إعادة المواجهة...'; st.classList.remove('hidden'); }
      if (vsState.role === 'host') {
        createRematchRoom(vsState.rematch.settings || vsState.lastSettings);
      } else {
        try { vsApi().sendRematchResponse({ matchId: vsState.matchId, accept: true, playerId: vsPlayerInfo().id }); } catch (e) {}
        vsState.rematch.acceptTimer = setTimeout(function () {
          if (st) st.textContent = 'تعذر تجهيز إعادة المواجهة. حاول مجددًا.';
          var btn = $('vs-btn-rematch'); if (btn) btn.disabled = false;
          vsState.rematch.outbound = false;
        }, 8000);
      }
    }
    function declineRematch() {
      if (!vsState.rematch.incoming) return;
      vsState.rematch.incoming = false;
      if (vsState.rematch.timer) { clearTimeout(vsState.rematch.timer); vsState.rematch.timer = null; }
      hideRematchPrompt();
      try { vsApi().sendRematchResponse({ matchId: vsState.matchId, accept: false, playerId: vsPlayerInfo().id }); } catch (e) {}
    }
    async function createRematchRoom(settings) {
      var api = vsApi();
      if (!api || !vsState.room || vsState.isBot) return;
      settings = settings || {};
      var sub = settings.subjectId || vsState.room.subject_id;
      var ch = settings.chapterId || vsState.room.chapter_id;
      var count = normalizeCount(settings.questionCount || vsState.questionCount);
      var p = vsPlayerInfo();
      try {
        var version = S.contentVersion || (S.index && S.index.version) || '';
        var room = await api.createRoom(sub, ch, p.id, p.name, p.avatar, { questionCount: count, contentVersion: String(version), contentHash: '' });
        room.question_count = normalizeCount(room.question_count || count);
        var loaded = await ensureScopeBanks(sub, ch);
        if (!loaded) throw new Error('offline');
        var qs = gatherVsQuestions(sub, ch, Number(room.seed) || 1, room.question_count);
        if (qs.length < room.question_count) throw new Error('not_enough_questions');
        room.manifest = buildManifest(qs);
        room.content_hash = room.manifest.content_hash;
        room.content_version = room.manifest.content_version;
        var oldChannel = api;
        api.sendRematchRoom({
          matchId: vsState.matchId,
          room: {
            ok: true, room_id: room.room_id, code: room.code, seed: room.seed,
            subject_id: room.subject_id, chapter_id: room.chapter_id,
            question_count: room.question_count, content_version: room.version || room.content_version,
            content_hash: room.content_hash
          }
        });
        var st = $('vs-rematch-status');
        if (st) { st.textContent = 'تم إنشاء غرفة جديدة — جاري الدخول...'; }
        setTimeout(function () {
          if (!vsState.room || vsState.isBot) return;
          enterVsWaiting(room);
        }, 350);
      } catch (e) {
        var st2 = $('vs-rematch-status');
        if (st2) { st2.textContent = 'تعذر إنشاء غرفة إعادة المواجهة: ' + ((e && e.message) || ''); st2.classList.remove('hidden'); }
        try { api.sendRematchResponse({ matchId: vsState.matchId, accept: false, playerId: p.id, reason: 'host_error' }); } catch (e2) {}
        var btn = $('vs-btn-rematch'); if (btn) btn.disabled = false;
        vsState.rematch.outbound = false;
      }
    }
    function handleOpponentRematchResponse(payload) {
      if (!vsState.room || vsState.isBot || !payload) return;
      if (payload.matchId && payload.matchId !== vsState.matchId) return;
      if (vsState.rematch.outbound) {
        if (vsState.rematch.timer) { clearTimeout(vsState.rematch.timer); vsState.rematch.timer = null; }
        var st = $('vs-rematch-status');
        if (payload.accept) {
          if (vsState.role === 'host') {
            vsState.rematch.outbound = false;
            createRematchRoom(vsState.rematch.settings);
          } else {
            if (st) { st.textContent = 'قبل المنافس — جاري تجهيز الغرفة...'; st.classList.remove('hidden'); }
          }
        } else {
          vsState.rematch.outbound = false;
          if (st) { st.textContent = payload.reason === 'timeout' ? 'انتهت مهلة طلب إعادة المواجهة.' : 'رفض المنافس إعادة المواجهة.'; st.classList.remove('hidden'); }
          var btn = $('vs-btn-rematch'); if (btn) btn.disabled = false;
        }
      } else if (!payload.accept) {
        var st3 = $('vs-rematch-status');
        if (st3) { st3.textContent = 'تعذر تجهيز إعادة المواجهة. حاول مجددًا.'; st3.classList.remove('hidden'); }
        var btn2 = $('vs-btn-rematch'); if (btn2) btn2.disabled = false;
      }
    }
    async function handleOpponentRematchRoom(payload) {
      if (!vsState.room || vsState.isBot || vsState.role !== 'guest' || !payload || !payload.room) return;
      var rm = payload.room;
      if (!rm.room_id || !rm.code) return;
      var api = vsApi();
      var p = vsPlayerInfo();
      try {
        if (vsState.rematch.acceptTimer) { clearTimeout(vsState.rematch.acceptTimer); vsState.rematch.acceptTimer = null; }
        var joined = await api.joinRoom(rm.code, p.id, p.name, p.avatar);
        if (!joined || joined.ok !== true) throw new Error('join_failed');
        joined.question_count = normalizeCount(joined.question_count || rm.question_count);
        joined.role = 'guest';
        await enterVsArenaAsGuest(joined);
      } catch (e) {
        var st = $('vs-rematch-status');
        if (st) { st.textContent = 'تعذر الانضمام إلى غرفة إعادة المواجهة.'; st.classList.remove('hidden'); }
      }
    }

    // ---------- Leave / forfeit ----------
    function openLeaveConfirm(target) {
      if (!isMatchActive()) return false;
      if (vsState.leaveConfirmOpen) { vsState.leaveTarget = target || vsState.leaveTarget || '#/vs'; return true; }
      vsState.leaveTarget = target || '#/vs';
      vsState.leaveConfirmOpen = true;
      var modal = $('vs-leave-modal');
      var count = (vsState.questions && vsState.questions.length) || vsState.questionCount || 5;
      var title = $('vs-leave-title');
      var body = $('vs-leave-body');
      var hint = $('vs-leave-hint');
      var stay = $('vs-leave-stay');
      var go = $('vs-leave-go');
      if (title) title.textContent = 'الانسحاب من التحدي؟';
      if (body) body.textContent = 'سيُحسب الانسحاب خسارة، ولن تحصل على نقاط أسبوعية لهذه المباراة.';
      if (hint) hint.textContent = 'الجولة ' + (vsState.roundIndex + 1) + ' من ' + count + (vsState.isBot ? ' · توقف مؤقت بانتظار قرارك' : ' · مؤقت الجولة يستمر');
      if (stay) stay.textContent = 'متابعة التحدي';
      if (go) go.textContent = 'تأكيد الانسحاب';
      if (modal) { modal.classList.remove('hidden'); modal.setAttribute('aria-hidden', 'false'); }
      if (stay) { try { stay.focus(); } catch (e) {} }
      return true;
    }
    function closeLeaveConfirm() {
      if (!vsState.leaveConfirmOpen) return false;
      vsState.leaveConfirmOpen = false;
      var modal = $('vs-leave-modal');
      if (modal) { modal.classList.add('hidden'); modal.setAttribute('aria-hidden', 'true'); }
      var returnFocus = vsState.leaveReturnFocus;
      if (returnFocus && returnFocus.focus) { try { returnFocus.focus({ preventScroll: true }); } catch (e) {} }
      return true;
    }
    async function confirmLeaveForfeit() {
      if (!isMatchActive()) { closeLeaveConfirm(); return; }
      var target = vsState.leaveTarget || '#/vs';
      vsState.leaveConfirmOpen = false;
      var modal = $('vs-leave-modal');
      if (modal) { modal.classList.add('hidden'); modal.setAttribute('aria-hidden', 'true'); }
      vsState.leaveInProgress = true;
      var p = vsPlayerInfo();
      var wasBot = vsState.isBot;
      var room = vsState.room;
      var count = normalizeCount(vsState.questionCount);
      if (wasBot) {
        // Keep the bot rival's history, but do not feed a forfeit into the
        // scientific adaptive profile.
        recordForfeitForExit({
          arena: 'bot', subjectId: room && room.subject_id, chapterId: room && room.chapter_id,
          opponentId: vsState.botLegend ? ('legend:' + vsState.botLegend.id) : '',
          opponentName: vsState.botLegend ? vsState.botLegend.name : 'المنافس',
          questionCount: count, matchId: vsState.matchId
        });
        if (vsState.botLegend && botApi() && botApi().recordMatchResult) {
          try { botApi().recordMatchResult(vsState.botLegend.id, 'loss'); } catch (e) {}
        }
        clearAllMatchTimers();
        removeSnapshot();
        leaveToLobbyQuietly(true);
        vsState.leaveInProgress = false;
        forceVsNav(target);
        toast('تم الانسحاب — سُجّلت خسارة بلا نقاط أسبوعية', 'info');
        return;
      }
      // Live: record + broadcast forfeit. The opponent wins with performance only.
      recordForfeitForExit({ arena: 'live', questionCount: count });
      clearAllMatchTimers();
      hidePauseOverlay();
      updatePauseBanner('');
      updateConnectionBanner('');
      try {
        if (room && room.room_id && vsApi() && vsApi().forfeitMatch) {
          await vsApi().forfeitMatch(room.room_id, p.id, 'forfeit');
          vsApi().sendForfeit({
            matchId: vsState.matchId, playerId: p.id, reason: 'forfeit',
            hostScore: vsState.role === 'host' ? vsState.myScore : vsState.oppScore,
            guestScore: vsState.role === 'host' ? vsState.oppScore : vsState.myScore
          });
        }
      } catch (e) { // audit-ignore: forfeit is recorded locally even offline
        if (window.PortalLog) window.PortalLog.info('vs forfeit send', String((e && e.message) || e));
      }
      clearAllMatchTimers();
      if (vsApi()) { try { vsApi().leaveRoom(); } catch (e) {} }
      removeSnapshot();
      leaveToLobbyQuietly(true);
      vsState.leaveInProgress = false;
      forceVsNav(target);
      toast('تم الانسحاب — سُجّلت خسارة بلا نقاط أسبوعية', 'info');
    }
    function leaveToLobbyQuietly(keepLobbyVisible) {
      clearAllMatchTimers();
      if (vsState.pause.tickTimer) clearInterval(vsState.pause.tickTimer);
      if (vsState.pause.endingTimer) clearInterval(vsState.pause.endingTimer);
      vsState.pause.tickTimer = null;
      vsState.pause.endingTimer = null;
      vsState.room = null;
      vsState.isBot = false;
      vsState.botLegend = null;
      vsState.matchActive = false;
      vsState.phaseInMatch = 'lobby';
      vsState.resolved = true;
      vsState.opponent = null;
      vsState.questions = [];
      vsState.myAnswers = [];
      vsState.pausePending = null;
      vsState.opponentLeaveTimer = null;
      if (vsState.qrStop) { try { vsState.qrStop(); } catch (e) {} }
      hidePauseOverlay();
      updatePauseBanner('');
      updateConnectionBanner('');
      ['vs-waiting', 'vs-arena', 'vs-result'].forEach(function (id) { var el = $(id); if (el) el.classList.add('hidden'); });
      var lobby = $('vs-lobby');
      if (lobby) lobby.classList.remove('hidden');
      if (location.hash.startsWith('#/vs')) setupVsLobby();
      icons();
    }

    // ---------- Result actions / cleanup ----------
    function setupVsResultActions() {
      var btnReview = $('vs-btn-review');
      if (btnReview) {
        btnReview.onclick = function () {
          var review = $('vs-review');
          if (!review) return;
          var open = review.classList.contains('hidden');
          if (open) renderVsReview();
          review.classList.toggle('hidden', !open);
          vsState.reviewOpen = open;
          btnReview.setAttribute('aria-expanded', open ? 'true' : 'false');
          if (open) {
            review.scrollIntoView({ block: 'start', behavior: 'smooth' });
          }
          icons();
        };
      }
      var btnCloseReview = $('vs-btn-close-review');
      if (btnCloseReview) {
        btnCloseReview.onclick = function () {
          var review = $('vs-review');
          if (review) review.classList.add('hidden');
          vsState.reviewOpen = false;
          if (btnReview) btnReview.setAttribute('aria-expanded', 'false');
        };
      }
      Array.prototype.forEach.call(document.querySelectorAll('.vs-review-filter'), function (b) {
        b.onclick = function () {
          vsState.reviewFilter = b.getAttribute('data-filter') || 'all';
          document.querySelectorAll('.vs-review-filter').forEach(function (x) {
            var on = x === b;
            x.classList.toggle('is-active', on);
            x.setAttribute('aria-pressed', on ? 'true' : 'false');
          });
          renderVsReview();
        };
      });
      var btnRematch = $('vs-btn-rematch');
      if (btnRematch) {
        btnRematch.onclick = function () {
          if (btnRematch.disabled || vsState.finishSyncing) return;
          btnRematch.disabled = true;
          if (!vsState.resultShown) {
            // No completed match on screen: nothing to rematch.
            return;
          }
          var prevLegend = vsState.isBot ? vsState.botLegend : null;
          if (prevLegend) {
            var settings = {
              subjectId: (vsState.room && vsState.room.subject_id) || '',
              chapterId: (vsState.room && vsState.room.chapter_id) || 'all',
              questionCount: vsState.questionCount, legendId: prevLegend.id
            };
            setTimeout(function () { btnRematch.disabled = false; }, 800);
            clearAllMatchTimers();
            leaveToLobbyQuietly(true);
            startVsLegendDuel(settings.legendId, settings);
            return;
          }
          // Live rematch: ask the opponent over the still-open channel.
          if (vsState.rematch.outbound || vsState.rematch.incoming) { btnRematch.disabled = true; return; }
          vsState.rematch.outbound = true;
          vsState.rematch.settings = {
            subjectId: vsState.room && vsState.room.subject_id,
            chapterId: vsState.room && vsState.room.chapter_id,
            questionCount: vsState.questionCount
          };
          var st = $('vs-rematch-status');
          if (st) { st.textContent = 'أُرسل طلب إعادة المواجهة — بانتظار رد المنافس...'; st.classList.remove('hidden'); }
          try {
            vsApi().sendRematchRequest({ matchId: vsState.matchId, playerId: vsPlayerInfo().id, settings: vsState.rematch.settings });
          } catch (e) {}
          setTimeout(function () { btnRematch.disabled = false; }, 800);
          vsState.rematch.timer = setTimeout(function () {
            if (!vsState.rematch.outbound) return;
            vsState.rematch.outbound = false;
            if (st) st.textContent = 'انتهت مهلة طلب إعادة المواجهة.';
            btnRematch.disabled = false;
          }, 20000);
        };
      }
      var btnAccept = $('vs-btn-rematch-accept');
      if (btnAccept) btnAccept.onclick = acceptRematch;
      var btnDecline = $('vs-btn-rematch-decline');
      if (btnDecline) btnDecline.onclick = declineRematch;
      var btnExit = $('vs-btn-exit');
      if (btnExit) {
        btnExit.onclick = function () { returnToLobby(); };
        var resultVisible = $('vs-result') && !$('vs-result').classList.contains('hidden');
        if (resultVisible && vsState.finishError) btnExit.disabled = true;
      }
      var btnLeave = $('vs-btn-leave');
      if (btnLeave) {
        btnLeave.onclick = function () { openLeaveConfirm('#/vs'); };
      }
      var btnPause = $('vs-btn-pause');
      if (btnPause) btnPause.onclick = requestPause;
      var btnResume = $('vs-btn-resume');
      if (btnResume) btnResume.onclick = requesterResumePause;
      var stay = $('vs-leave-stay');
      if (stay) stay.onclick = closeLeaveConfirm;
      var go = $('vs-leave-go');
      if (go) go.onclick = confirmLeaveForfeit;
      var connRetry = $('vs-connection-retry');
      if (connRetry) connRetry.onclick = retryConnection;
      var connLeave = $('vs-connection-leave');
      if (connLeave) connLeave.onclick = function () { openLeaveConfirm('#/vs'); };
    }

    function returnToLobby() {
      clearAllMatchTimers();
      if (!vsState.isBot && vsApi() && vsApi().leaveRoom) {
        try { vsApi().leaveRoom(); } catch (e) {} // audit-ignore: optional leaveRoom cleanup
      }
      removeSnapshot();
      leaveToLobbyQuietly(true);
      if (location.hash !== '#/vs') goHash('#/vs');
    }

    function isMatchActive() {
      return !!(vsState.room && vsState.matchActive && !vsState.resultShown && !vsState.leaveInProgress);
    }
    function handleEscape() {
      if (vsState.leaveConfirmOpen) { closeLeaveConfirm(); return true; }
      var qr = $('vs-qr-modal');
      if (qr && !qr.classList.contains('hidden')) { if (vsState.qrStop) vsState.qrStop(); return true; }
      return false;
    }
    function onPageHide() {
      if (vsState.room && !vsState.resultShown) saveSnapshot();
    }
    function onVisibilityChange(hidden) {
      if (hidden) {
        if (vsState.qrStop) { try { vsState.qrStop(); } catch (e) {} }
        onPageHide();
      } else if (vsState.room && !vsState.isBot) {
        if (vsState.connection !== 'connected' && !vsState.leaveInProgress && !vsState.resultShown) {
          retryConnection();
        } else if (vsApi() && vsApi().updatePresence) {
          vsApi().updatePresence({ visible: true });
          if (vsState.matchActive && !vsState.resultShown) resyncFromServer();
        }
      }
    }
    function cleanupVsTimers() {
      // Called when leaving #/vs after the navigation guard has either been
      // confirmed (state already cleared) or the user left a waiting room.
      var room = vsState.room;
      var p = vsPlayerInfo();
      if (room && !vsState.isBot && !vsState.leaveInProgress && !vsState.resultShown) {
        if (vsState.matchActive) {
          // Safety net: never leave a live opponent hanging even if a route
          // bypasses the UI guard.
          try { vsApi() && vsApi().sendForfeit({ matchId: vsState.matchId, playerId: p.id, reason: 'forfeit' }); } catch (e) {}
          try { vsApi() && vsApi().forfeitMatch(room.room_id, p.id, 'forfeit').catch(function () {}); } catch (e) {}
          recordForfeitForExit({ arena: 'live', questionCount: normalizeCount(vsState.questionCount) });
        } else if (vsState.phaseInMatch === 'waiting') {
          try {
            if (vsState.role === 'host') vsApi() && vsApi().cancelRoom(room.room_id, p.id).catch(function () {});
            else vsApi() && vsApi().leaveRoomRpc(room.room_id, p.id).catch(function () {});
          } catch (e) {}
        }
      }
      if (vsState.createToken) vsState.createToken++;
      if (vsState.joinToken) vsState.joinToken++;
      clearAllMatchTimers();
      if (vsState.qrStop) { try { vsState.qrStop(); } catch (e) {} }
      if (vsApi() && vsApi().leaveRoom) { try { vsApi().leaveRoom(); } catch (e) {} }
      removeSnapshot();
      vsState.room = null;
      vsState.isBot = false;
      vsState.botLegend = null;
      vsState.resolved = true;
      vsState.matchActive = false;
      vsState.phaseInMatch = 'lobby';
      vsState.opponent = null;
      vsState.leaveConfirmOpen = false;
      var modal = $('vs-leave-modal');
      if (modal) { modal.classList.add('hidden'); modal.setAttribute('aria-hidden', 'true'); }
      hidePauseOverlay();
      updatePauseBanner('');
      updateConnectionBanner('');
    }

    // Wire elements once the module is created.
    (function wireStatic() {
      setupOptionKeyboard();
      Array.prototype.forEach.call(document.querySelectorAll('.vs-mode-tab[data-vs-tab]'), function (tab) {
        tab.onkeydown = function (e) {
          var tabs = Array.prototype.slice.call(document.querySelectorAll('.vs-mode-tab[data-vs-tab]'));
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault();
          var idx = tabs.indexOf(tab), next = idx;
          if (e.key === 'ArrowLeft') next = (idx + 1) % tabs.length;
          else if (e.key === 'ArrowRight') next = (idx - 1 + tabs.length) % tabs.length;
          else if (e.key === 'Home') next = 0;
          else if (e.key === 'End') next = tabs.length - 1;
          if (tabs[next]) { tabs[next].focus(); tabs[next].click(); }
        };
      });
    })();

    return {
      vsState: vsState,
      renderVs: renderVs,
      updateVsLanguage: updateVsLanguage,
      cleanupVsTimers: cleanupVsTimers,
      gatherVsQuestions: gatherVsQuestions,
      selectLegend: selectLegend,
      isMatchActive: isMatchActive,
      openLeaveConfirm: openLeaveConfirm,
      closeLeaveConfirm: closeLeaveConfirm,
      handleEscape: handleEscape,
      onPageHide: onPageHide,
      onVisibilityChange: onVisibilityChange,
      retryConnection: retryConnection,
      requestPause: requestPause,
      requestLeave: function () { return openLeaveConfirm('#/vs'); },
      confirmLeaveForfeit: confirmLeaveForfeit,
      resumeFromPrompt: resumeFromPrompt,
      discardResumePrompt: discardResumePrompt
    };
  }

  global.PortalVsUI = { create: createVsUI };
})(window);
