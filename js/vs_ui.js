/* MCQ Portal — vs_ui.js
 * 1v1 Real-Time Competitive Mode & Football Legends Duel Arena UI module.
 * Lobby tabs (legends / live), subject-or-chapter scope, 30s timer, league
 * contribution and post-match review.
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
    var ensureBank = ctx.ensureBank || function () { return Promise.resolve(null); };
    var toggleSavedKey = ctx.toggleSavedKey || null;
    var saveKeyOf = ctx.saveKeyOf || null;
    var updateSavedBadge = ctx.updateSavedBadge || function () {};

    var LS_SCOPE = 'portal_vs_scope_v1';
    var AR_RE = /[\u0600-\u06FF]/;
    var LEGEND_IDS = ['ronaldinho', 'maldini', 'messi', 'cristiano', 'maradona'];

    var vsState = {
      room: null,
      channel: null,
      role: null,
      opponent: null,
      questions: [],
      roundIndex: 0,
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
      matchId: null,
      matchRecorded: false,
      rewardInfo: null,
      starting: false
    };
    // Session-only aggregate; never stored or sent. A different owner starts fresh.
    var adaptiveOwner = null;
    var adaptiveProfiles = {};
    var scopeCache = null;
    global.vsState = vsState;

    function vsRoundMs() {
      return (global.PortalVS && Number(global.PortalVS.ROUND_MS)) || 30000;
    }
    function vsMaxScore() {
      return (global.PortalVS && Number(global.PortalVS.MAX_MATCH_SCORE)) || 6000;
    }
    function randomId(prefix) {
      return prefix + '_' + Date.now() + '_' + Math.floor(Math.random() * 1000000);
    }
    function formatSeconds(ms) {
      var s = Math.max(0, Number(ms) || 0) / 1000;
      return (Math.round(s * 10) / 10) + ' ث';
    }
    function rewardText(n) {
      var r = Math.round((Number(n) || 0) * 100) / 100;
      return (r > 0 ? '+' : '') + r.toFixed(2);
    }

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

    function gatherVsQuestions(subjectId, chapterId, seed) {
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
      if (pool.length < 5) return [];
      if (window.PortalVS && window.PortalVS.pickBalancedQuestions) {
        var groupKey = (chapterId && chapterId !== 'all') ? '_vsTopic' : '_vsChapter';
        return window.PortalVS.pickBalancedQuestions(pool, seed || 12345, 5, groupKey);
      }
      if (window.PortalVS && window.PortalVS.pickVsQuestions) {
        return window.PortalVS.pickVsQuestions(pool, seed || 12345, 5);
      }
      return pool.slice(0, 5);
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

    function updateVsLanguage() {
      var inlineText = $('vs-inline-lang-text');
      if (inlineText) inlineText.textContent = S.lang === 'en' ? 'عربي' : 'English';
      if (vsState.questions && vsState.questions.length) {
        var q = vsState.questions[vsState.roundIndex];
        if (q) {
          var stems = stemPair(q);
          setDirectionalText($('vs-question-stem'), richHtml(stems[0] ? stems[0].t : ''), stems[0] ? stems[0].lang : 'ar');
          var box = $('vs-options-list');
          if (box) {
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
        }
      }
      var result = $('vs-result');
      if (result && !result.classList.contains('hidden')) {
        var review = $('vs-review');
        if (review && !review.classList.contains('hidden')) renderVsReview();
      }
    }
    function updateInlineLangLabel() {
      var inlineText = $('vs-inline-lang-text');
      if (inlineText) inlineText.textContent = S.lang === 'en' ? 'عربي' : 'English';
    }

    // ---------- Lobby ----------
    function selectLegend(legendId, persistOnly) {
      if (LEGEND_IDS.indexOf(legendId) < 0) legendId = LEGEND_IDS[0];
      vsState.selectedLegend = legendId;
      document.querySelectorAll('.vs-legend-card').forEach(function (card) {
        var on = card.getAttribute('data-legend') === legendId;
        card.classList.toggle('is-selected', on);
        card.setAttribute('aria-checked', on ? 'true' : 'false');
      });
      var legend = window.PortalVSBot && window.PortalVSBot.getLegend ? window.PortalVSBot.getLegend(legendId) : null;
      var text = $('vs-start-legend-text');
      if (text) text.textContent = 'تحدَّ ' + (legend && legend.name ? legend.name : 'الأسطورة');
      if (!persistOnly) {
        var selected = document.querySelector('.vs-legend-card.is-selected');
        if (selected && selected.scrollIntoView) { /* keep page stable; no scroll needed */ }
      }
    }

    function setupTabs() {
      var tabs = document.querySelectorAll('.vs-mode-tab[data-vs-tab]');
      tabs.forEach(function (tab) {
        tab.onclick = function () {
          var name = tab.getAttribute('data-vs-tab');
          tabs.forEach(function (t) {
            var on = t === tab;
            t.classList.toggle('is-active', on);
            t.setAttribute('aria-selected', on ? 'true' : 'false');
          });
          var legends = $('vs-panel-legends');
          var live = $('vs-panel-live');
          if (legends) legends.classList.toggle('hidden', name !== 'legends');
          if (live) live.classList.toggle('hidden', name !== 'live');
        };
      });
    }

    function updateScopeNote() {
      var note = $('vs-scope-note');
      var ch = $('vs-select-chapter');
      var sub = $('vs-select-subject');
      if (!note) return;
      var label = ch && ch.options[ch.selectedIndex] ? ch.options[ch.selectedIndex].textContent : '';
      var isAll = !ch || ch.value === 'all';
      var text = isAll
        ? 'جميع فصول ' + ((sub && sub.options[sub.selectedIndex] && sub.options[sub.selectedIndex].textContent) || 'المادة') + ' · 5 أسئلة مختارة من فصول مختلفة'
        : (label || 'الفصل') + ' · جميع مواضيع الفصل · 5 أسئلة';
      note.textContent = '5 أسئلة · 30 ثانية لكل سؤال · ' + text;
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
      document.querySelectorAll('.vs-legend-card').forEach(function (card) {
        card.onclick = function () { selectLegend(card.getAttribute('data-legend')); };
      });
      selectLegend(vsState.selectedLegend);

      var btnStart = $('vs-btn-start-legend');
      if (btnStart) {
        btnStart.onclick = function () { startVsLegendDuel(vsState.selectedLegend); };
      }

      var legendKeys = LEGEND_IDS;
      legendKeys.forEach(function (key) {
        var el = $('vs-rival-' + key);
        if (el && window.PortalVSBot && window.PortalVSBot.getRivalStats) {
          var st = window.PortalVSBot.getRivalStats(key);
          if (!st || st.played === 0) {
            el.textContent = 'لم تواجهه بعد';
          } else {
            el.textContent = st.wins + ' فوز · ' + st.losses + ' خسارة' + (st.ties ? (' · ' + st.ties + ' تعادل') : '');
          }
        }
      });

      var pin1 = $('vs-pin-1');
      var pin2 = $('vs-pin-2');
      var pin3 = $('vs-pin-3');
      var pin4 = $('vs-pin-4');
      var pins = [pin1, pin2, pin3, pin4].filter(Boolean);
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
          if (btnCreate.disabled) return;
          var scope = selectedScope();
          if (!scope.subjectId) { toast('اختر مادة للتحدي', 'error'); return; }
          btnCreate.disabled = true;
          try {
            var loaded = await ensureScopeBanks(scope.subjectId, scope.chapterId);
            var probe = gatherVsQuestions(scope.subjectId, scope.chapterId, 1);
            if (probe.length < 5) {
              toast(!loaded ? 'تعذر إنشاء الغرفة: تحقق من الاتصال' : 'لا توجد أسئلة كافية في هذا النطاق لبدء الغرفة', 'error');
              return;
            }
            saveScope();
            var p = vsPlayerInfo();
            var room = await window.PortalVS.createRoom(scope.subjectId, scope.chapterId, p.id, p.name, p.avatar);
            enterVsWaiting(room);
          } catch (e) {
            toast('تعذر إنشاء الغرفة: ' + ((e && e.message) || ''), 'error');
          } finally {
            btnCreate.disabled = false;
          }
        };
      }

      var btnJoin = $('vs-btn-join-room');
      var joinStatus = $('vs-join-status');
      if (btnJoin) {
        btnJoin.onclick = async function () {
          var code = pins.map(function (p) { return p.value; }).join('');
          if (code.length < 4) {
            if (joinStatus) {
              joinStatus.textContent = 'يرجى إدخال الرمز المكون من 4 أرقام';
              joinStatus.classList.remove('hidden');
            }
            return;
          }
          if (joinStatus) joinStatus.classList.add('hidden');
          btnJoin.disabled = true;
          try {
            var p = vsPlayerInfo();
            var room = await window.PortalVS.joinRoom(code, p.id, p.name, p.avatar);
            await enterVsArenaAsGuest(room);
          } catch (e) {
            if (joinStatus) {
              var em = (e && e.message) || '';
              joinStatus.textContent = em.indexOf('أسئلة') >= 0
                ? em
                : (em.indexOf('room_not_found') >= 0
                  ? 'تعذر الانضمام: لا توجد غرفة بهذا الرمز أو انتهت صلاحيتها'
                  : 'تعذر الانضمام: الرمز غير صحيح أو الغرفة ممتلئة');
              joinStatus.classList.remove('hidden');
            }
          } finally {
            btnJoin.disabled = false;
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
    }

    function renderVs(hash) {
      var offCard = $('vs-offline-card');
      var lobby = $('vs-lobby');
      var waiting = $('vs-waiting');
      var arena = $('vs-arena');
      var result = $('vs-result');
      var liveAvailable = !!(navigator.onLine && window.PortalVS && window.PortalVS.configured());
      if (offCard) offCard.classList.toggle('hidden', liveAvailable);
      if (!vsState.room) {
        if (lobby) lobby.classList.remove('hidden');
        if (waiting) waiting.classList.add('hidden');
        if (arena) arena.classList.add('hidden');
        if (result) result.classList.add('hidden');
        setupVsLobby();
        setupVsResultActions();
        ['vs-btn-create-room', 'vs-btn-join-room', 'vs-btn-scan-qr'].forEach(function (id) {
          var button = $(id);
          if (button) button.disabled = !liveAvailable;
        });
        var m = (hash || '').match(/^#\/vs\/([0-9]{4})$/);
        if (m && m[1]) {
          var code = m[1];
          var pins = [$('vs-pin-1'), $('vs-pin-2'), $('vs-pin-3'), $('vs-pin-4')].filter(Boolean);
          for (var i = 0; i < code.length && i < pins.length; i++) pins[i].value = code[i];
          if (pins[3]) pins[3].focus();
        }
      }
      icons();
    }

    // ---------- Legend duel start ----------
    async function startVsLegendDuel(legendId) {
      if (vsState.starting) return;
      if (!window.PortalVSBot) return;
      var legend = window.PortalVSBot.getLegend(legendId || vsState.selectedLegend);
      if (!legend) return;
      var scope = selectedScope();
      var subId = scope.subjectId || ((S.index && S.index.subjects && S.index.subjects[0] && S.index.subjects[0].subject_id) || 'all');
      var chId = scope.chapterId || 'all';
      var btn = $('vs-btn-start-legend');
      vsState.starting = true;
      if (btn) btn.disabled = true;
      try {
        var scopeLoaded = await ensureScopeBanks(subId, chId);
        var seed = Math.floor(Math.random() * 1000000) + 1;
        var questions = gatherVsQuestions(subId, chId, seed);
        if (!scopeLoaded && questions.length < 5) {
          toast('تعذر تحميل أسئلة هذا النطاق. تحقق من الاتصال وحاول مجدداً', 'error');
          return;
        }
        if (questions.length < 5) {
          toast('لا توجد أسئلة كافية في هذا النطاق لبدء التحدي', 'error');
          return;
        }
        saveScope();
        clearAllMatchTimers();
        var p = vsPlayerInfo();
        if (adaptiveOwner !== p.id) { adaptiveOwner = p.id; adaptiveProfiles = {}; }
        var adaptive = window.PortalVSAdaptive;
        var profile = adaptive && (adaptiveProfiles[subId] || adaptive.createProfile());
        vsState.adaptiveSubject = subId;
        vsState.adaptiveOwner = p.id;
        vsState.adaptiveOffset = profile ? adaptive.difficulty(profile).offset : 0;
        vsState.isBot = true;
        vsState.botLegend = legend;
        vsState.botStreak = 0;
        vsState.botDecision = null;
        vsState.room = {
          room_id: randomId('legend_' + legend.id),
          subject_id: subId,
          chapter_id: chId,
          seed: seed
        };
        vsState.role = 'host';
        vsState.myScore = 0;
        vsState.oppScore = 0;
        vsState.myAnswers = [];
        vsState.matchRecorded = false;
        vsState.matchId = randomId('bot_' + legend.id);
        vsState.rewardInfo = null;
        vsState.opponent = { user_id: 'legend:' + legend.id, name: legend.name, avatar: legend.avatar };
        vsState.questions = questions;

        $('vs-lobby').classList.add('hidden');
        $('vs-waiting').classList.remove('hidden');
        $('vs-arena').classList.add('hidden');
        $('vs-result').classList.add('hidden');
        var waitTitle = $('vs-waiting-title');
        if (waitTitle) waitTitle.textContent = 'جاري بدء التحدي مع ' + legend.name + '...';
        var codeEl = $('vs-waiting-code');
        if (codeEl) codeEl.textContent = '----';
        var qrWrap = $('vs-qr-container');
        if (qrWrap) qrWrap.innerHTML = '';
        var btnCancel = $('vs-btn-cancel-waiting');
        if (btnCancel) {
          btnCancel.onclick = function () {
            clearAllMatchTimers();
            vsState.room = null;
            vsState.isBot = false;
            vsState.botLegend = null;
            vsState.resolved = true;
            $('vs-waiting').classList.add('hidden');
            $('vs-arena').classList.add('hidden');
            $('vs-lobby').classList.remove('hidden');
          };
        }
        var step = setTimeout(function () {
          if (!vsState.room || !vsState.isBot) return;
          $('vs-waiting').classList.add('hidden');
          $('vs-arena').classList.remove('hidden');
          renderArenaPlayers(p, legend);
          startVsRound(0);
          icons();
        }, 180);
        vsState.botStageTimers.push(step);
      } finally {
        vsState.starting = false;
        if (btn) btn.disabled = false;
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
      if (meScore) meScore.textContent = '0';
      if (meBadge) meBadge.textContent = 'أنت';
      if (meAv) {
        meAv.style.backgroundImage = me.avatar ? ('url("' + String(me.avatar).replace(/"/g, '%22') + '"),url("assets/avatar-default.svg")') : '';
        if (!me.avatar) {
          meAv.textContent = ((me.name || 'أ').trim()[0] || 'أ').toUpperCase();
          meAv.className = 'vs-pod-avatar';
        } else {
          meAv.textContent = '';
          meAv.className = 'vs-pod-avatar avatar-default';
        }
      }
      if (oppName) oppName.textContent = (opponent && opponent.name) || 'المنافس';
      if (oppScore) oppScore.textContent = '0';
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

    function enterVsWaiting(roomData) {
      vsState.room = roomData;
      vsState.role = 'host';
      vsState.myScore = 0;
      vsState.oppScore = 0;
      vsState.opponent = null;
      vsState.myAnswers = [];
      vsState.matchRecorded = false;
      vsState.matchId = randomId('live_' + (roomData.room_id || 'room'));
      vsState.rewardInfo = null;
      $('vs-lobby').classList.add('hidden');
      $('vs-waiting').classList.remove('hidden');
      $('vs-arena').classList.add('hidden');
      $('vs-result').classList.add('hidden');
      var codeEl = $('vs-waiting-code');
      if (codeEl) codeEl.textContent = roomData.code;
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
          clearAllMatchTimers();
          if (window.PortalVS) window.PortalVS.leaveRoom();
          vsState.room = null;
          $('vs-waiting').classList.add('hidden');
          $('vs-lobby').classList.remove('hidden');
          setupVsLobby();
        };
      }
      var p = vsPlayerInfo();
      window.PortalVS.connectRoom(roomData.room_id, 'host', p, {
        onPresenceSync: function (presenceState) {
          var guests = presenceState['guest'];
          if (guests && guests.length > 0 && !vsState.opponent) {
            vsState.opponent = guests[0];
            startVsMatchAsHost();
          }
        },
        onPresenceLeave: function () { toast('غادر المنافس الغرفة', 'info'); },
        onOpponentReady: function () {},
        onOpponentLockedIn: function (payload) { handleVsOpponentLockedIn(payload); },
        onOpponentReveal: function (payload) { handleVsOpponentReveal(payload); }
      });
      icons();
    }

    function startVsMatchAsHost() {
      vsState.questions = gatherVsQuestions(vsState.room.subject_id, vsState.room.chapter_id, vsState.room.seed);
      if (vsState.questions.length < 5) {
        toast('لا توجد أسئلة كافية في هذا النطاق', 'error');
        return;
      }
      var p = vsPlayerInfo();
      renderArenaPlayers(p, vsState.opponent);
      for (var i = 0; i < 5; i++) {
        var dot = $('vs-dot-' + i);
        if (dot) dot.className = 'vs-dot' + (i === 0 ? ' is-current' : '');
      }
      $('vs-waiting').classList.add('hidden');
      $('vs-arena').classList.remove('hidden');
      var hostStartTimer = setTimeout(function () {
        if (!vsState.room) return;
        window.PortalVS.sendStartRound(0, Date.now());
        startVsRound(0);
      }, 600);
      vsState.botStageTimers.push(hostStartTimer);
      icons();
    }

    async function enterVsArenaAsGuest(roomData) {
      if (!roomData || roomData.ok === false || !roomData.room_id || !roomData.seed || !roomData.code) {
        throw new Error('room_not_found');
      }
      var scopeSub = roomData.subject_id || 'all';
      var scopeCh = roomData.chapter_id || 'all';
      var loaded = await ensureScopeBanks(scopeSub, scopeCh);
      if (!loaded) throw new Error('تعذر تحميل أسئلة نطاق هذه الغرفة');
      vsState.room = roomData;
      vsState.role = 'guest';
      vsState.myScore = 0;
      vsState.oppScore = 0;
      vsState.opponent = { user_id: roomData.host_id || '', name: roomData.host_name || 'المضيف', avatar: roomData.host_avatar || '' };
      vsState.questions = gatherVsQuestions(scopeSub, scopeCh, roomData.seed);
      vsState.myAnswers = [];
      vsState.matchRecorded = false;
      vsState.matchId = randomId('live_' + (roomData.room_id || 'room'));
      vsState.rewardInfo = null;
      if (vsState.questions.length < 5) {
        if (window.PortalVS) window.PortalVS.leaveRoom();
        vsState.room = null;
        throw new Error('لا توجد أسئلة كافية في نطاق هذه الغرفة');
      }
      var p = vsPlayerInfo();
      renderArenaPlayers(p, vsState.opponent);
      for (var i = 0; i < 5; i++) {
        var dot = $('vs-dot-' + i);
        if (dot) dot.className = 'vs-dot' + (i === 0 ? ' is-current' : '');
      }
      window.PortalVS.connectRoom(roomData.room_id, 'guest', p, {
        onStartRound: function (payload) { startVsRound(payload.qIndex); },
        onOpponentLockedIn: function (payload) { handleVsOpponentLockedIn(payload); },
        onOpponentReveal: function (payload) { handleVsOpponentReveal(payload); },
        onPresenceLeave: function () { toast('انقطع اتصال المنافس', 'info'); }
      });
      $('vs-lobby').classList.add('hidden');
      $('vs-waiting').classList.add('hidden');
      $('vs-arena').classList.remove('hidden');
      $('vs-result').classList.add('hidden');
      window.PortalVS.sendReady(true);
      icons();
    }

    // ---------- Round timer and question ----------
    function clearRoundTimer() {
      if (vsState.roundTimer) {
        clearInterval(vsState.roundTimer);
        vsState.roundTimer = null;
      }
    }
    function clearAllMatchTimers() {
      clearRoundTimer();
      if (vsState.botTimer) { clearTimeout(vsState.botTimer); vsState.botTimer = null; }
      if (vsState.botStageTimers && vsState.botStageTimers.length) {
        vsState.botStageTimers.forEach(function (t) { clearTimeout(t); });
        vsState.botStageTimers = [];
      }
    }
    function updateTimerVisual(remainingMs) {
      var ROUND_MS = vsState.roundMs || vsRoundMs();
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
      var subId = vsState.room.subject_id;
      var chId = vsState.room.chapter_id;
      return scopeLabel(subId, chId);
    }

    function startVsRound(roundIndex) {
      clearRoundTimer();
      if (vsState.botTimer) { clearTimeout(vsState.botTimer); vsState.botTimer = null; }
      if (vsState.botStageTimers && vsState.botStageTimers.length) {
        vsState.botStageTimers.forEach(function (t) { clearTimeout(t); });
      }
      vsState.botStageTimers = [];
      var ROUND_MS = vsRoundMs();
      vsState.roundMs = ROUND_MS;
      vsState.roundIndex = roundIndex;
      vsState.myPick = null;
      vsState.oppPick = null;
      vsState.myLockedIn = false;
      vsState.oppLockedIn = false;
      vsState.oppLockedRound = -1;
      vsState.oppRevealRound = -1;
      vsState.resolved = false;
      vsState.timeLeftSec = Math.ceil(ROUND_MS / 1000);
      vsState.roundStartMs = Date.now();
      vsState.roundDeadlineMs = vsState.roundStartMs + ROUND_MS;

      var oppBubble = $('vs-opp-locked-bubble');
      var flash = $('vs-round-flash');
      if (oppBubble) oppBubble.classList.add('hidden');
      if (flash) flash.classList.add('hidden');

      for (var i = 0; i < 5; i++) {
        var dot = $('vs-dot-' + i);
        if (dot) {
          if (i === roundIndex) {
            dot.className = 'vs-dot is-current';
          } else if (i > roundIndex) {
            dot.className = 'vs-dot';
          }
        }
      }

      var qCount = (vsState.questions && vsState.questions.length) || 5;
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
      updateInlineLangLabel();

      var q = (vsState.questions && vsState.questions[roundIndex]) || null;
      if (!q) return;
      var stems = stemPair(q);
      setDirectionalText($('vs-question-stem'), richHtml(stems[0] ? stems[0].t : ''), stems[0] ? stems[0].lang : 'ar');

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

      if (vsState.isBot && window.PortalVSBot && vsState.botLegend) {
        var botDec = window.PortalVSBot.decide(
          Object.assign({}, vsState.botLegend, {
            baseAccuracy: Math.max(0.35, Math.min(0.96, vsState.botLegend.baseAccuracy + (vsState.adaptiveOffset || 0)))
          }),
          q, roundIndex, vsState.myScore, vsState.oppScore, vsState.botStreak
        );
        botDec.timeMs = Math.max(0, Math.min(ROUND_MS, Number(botDec.timeMs) || ROUND_MS - 2000));
        vsState.botDecision = botDec;
        if (Array.isArray(botDec.stages)) {
          botDec.stages.forEach(function (st) {
            var delay = Math.max(0, Math.min(ROUND_MS, Number(st.delayMs) || 0));
            var botStageTimer = setTimeout(function () {
              if (vsState.resolved || vsState.oppLockedIn) return;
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
        vsState.botTimer = setTimeout(function () {
          if (!vsState.resolved) handleVsOpponentLockedIn({ timeMs: botDec.timeMs });
        }, botDec.timeMs);
      }

      updateTimerVisual(ROUND_MS);
      vsState.roundTimer = setInterval(function () {
        if (!vsState.room || vsState.resolved) { clearRoundTimer(); return; }
        var remaining = Math.max(0, vsState.roundDeadlineMs - Date.now());
        updateTimerVisual(remaining);
        if (remaining <= 0) {
          clearRoundTimer();
          if (!vsState.myLockedIn) {
            vsState.myLockedIn = true;
            vsState.myPick = -1;
            vsState.myTimeMs = ROUND_MS;
            if (!vsState.isBot && window.PortalVS) window.PortalVS.sendLockedIn(ROUND_MS, vsState.roundIndex);
          }
          resolveVsRound();
        }
      }, 100);
      icons();
    }

    function onVsPickOption(idx) {
      if (vsState.myLockedIn || vsState.resolved) return;
      var ROUND_MS = vsState.roundMs || vsRoundMs();
      if (Date.now() >= vsState.roundDeadlineMs) {
        // The interval may be throttled in a background tab; the deadline is
        // authoritative, so a late tap is a timeout, never a correct answer.
        clearRoundTimer();
        vsState.myLockedIn = true;
        vsState.myPick = -1;
        vsState.myTimeMs = ROUND_MS;
        if (!vsState.isBot && window.PortalVS) window.PortalVS.sendLockedIn(ROUND_MS, vsState.roundIndex);
        resolveVsRound();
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
      if (!vsState.isBot && window.PortalVS) window.PortalVS.sendLockedIn(vsState.myTimeMs, vsState.roundIndex);
      if (vsState.oppLockedIn) resolveVsRound();
    }

    function handleVsOpponentLockedIn(payload) {
      if (vsState.resolved) return;
      if (payload && typeof payload.qIndex === 'number' && payload.qIndex !== vsState.roundIndex) return;
      if (vsState.oppLockedIn && vsState.oppLockedRound === vsState.roundIndex) return;
      vsState.oppLockedIn = true;
      vsState.oppLockedRound = vsState.roundIndex;
      vsState.oppTimeMs = Math.max(0, Math.min(vsState.roundMs || vsRoundMs(), Number(payload && payload.timeMs) || 0));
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
      var qCount = (vsState.questions && vsState.questions.length) || 5;
      var isFinal = (vsState.roundIndex === qCount - 1);
      var ROUND_MS = vsState.roundMs || vsRoundMs();
      var earned = window.PortalVS ? window.PortalVS.computeScore(isCorrect, vsState.myTimeMs, ROUND_MS, isFinal) : 0;
      vsState.myScore += earned;
      vsState.myAnswers[vsState.roundIndex] = {
        q: q,
        qKey: q._vsKey || q.id || ('r' + vsState.roundIndex),
        pick: vsState.myPick,
        correct: isCorrect,
        timeMs: vsState.myTimeMs,
        score: earned
      };

      var curDot = $('vs-dot-' + vsState.roundIndex);
      if (curDot) {
        curDot.classList.remove('is-current');
        curDot.classList.add(isCorrect ? 'is-correct-dot' : 'is-wrong-dot');
      }

      if (vsState.isBot && vsState.botDecision) {
        var botIsCorrect = vsState.botDecision.isCorrect;
        var botEarned = window.PortalVS ? window.PortalVS.computeScore(botIsCorrect, vsState.botDecision.timeMs, ROUND_MS, isFinal) : 0;
        handleVsOpponentReveal({ pickIndex: vsState.botDecision.pickIndex, score: botEarned });
        if (botIsCorrect) vsState.botStreak = Math.max(1, vsState.botStreak + 1);
        else vsState.botStreak = Math.min(-1, vsState.botStreak - 1);
      } else if (window.PortalVS) {
        window.PortalVS.sendReveal(vsState.roundIndex, vsState.myPick, earned, vsState.myTimeMs);
      }

      var box = $('vs-options-list');
      if (box) {
        var btns = box.querySelectorAll('.vs-opt-btn');
        btns.forEach(function (b, i) {
          b.disabled = true;
          if (i === q.answer) b.classList.add('is-correct');
          else if (i === vsState.myPick && !isCorrect) b.classList.add('is-wrong');
        });
        if (typeof vsState.oppPick === 'number' && vsState.oppPick >= 0 && vsState.oppPick < btns.length) {
          var oppB = btns[vsState.oppPick];
          if (oppB) {
            oppB.classList.add('is-opp-picked');
            var oppTag = document.createElement('span');
            oppTag.className = 'vs-opt-opp-indicator';
            oppTag.textContent = (vsState.isBot && vsState.botLegend) ? vsState.botLegend.name : 'المنافس';
            oppB.appendChild(oppTag);
          }
        }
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

      var nextRoundTimer = setTimeout(function () {
        if (!vsState.room) return;
        if (vsState.roundIndex < qCount - 1) {
          var nextIdx = vsState.roundIndex + 1;
          if (!vsState.isBot && vsState.role === 'host' && window.PortalVS) {
            window.PortalVS.sendStartRound(nextIdx, Date.now());
          }
          startVsRound(nextIdx);
        } else {
          showVsResult();
        }
      }, 2200);
      vsState.botStageTimers.push(nextRoundTimer);
    }

    function handleVsOpponentReveal(payload) {
      if (!payload) return;
      if (typeof payload.qIndex === 'number' && payload.qIndex !== vsState.roundIndex) return;
      if (vsState.oppRevealRound === vsState.roundIndex) return;
      vsState.oppRevealRound = vsState.roundIndex;
      vsState.oppPick = payload.pickIndex;
      vsState.oppScore += (Number(payload.score) || 0);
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
      }
    }

    // ---------- Result, contribution and review ----------
    function outcomeOf() {
      if (vsState.myScore > vsState.oppScore) return 'win';
      if (vsState.myScore < vsState.oppScore) return 'loss';
      return 'tie';
    }
    function recordCompletedMatch() {
      if (vsState.matchRecorded) return vsState.rewardInfo;
      vsState.matchRecorded = true;
      var X = window.PortalVSMatches;
      if (!X || !X.recordMatch) return null;
      var outcome = outcomeOf();
      var subjectId = (vsState.room && vsState.room.subject_id) || '';
      var subInfo = scopeData()[subjectId];
      var subjectTitle = (subInfo && (subInfo.subject.subject_title || subInfo.subject.subject_id)) || subjectId;
      var answers = (vsState.myAnswers || []).filter(Boolean).map(function (a) {
        return { key: a.qKey, correct: !!a.correct, score: Number(a.score) || 0, timeMs: Number(a.timeMs) || 0 };
      });
      var p = vsPlayerInfo();
      var matchId = vsState.matchId || (p.id + '_' + Date.now());
      try {
        var res = X.recordMatch({
          id: matchId,
          t: Date.now(),
          subjectId: subjectId,
          subjectTitle: subjectTitle,
          arena: vsState.isBot ? 'bot' : 'live',
          opponentId: (vsState.opponent && vsState.opponent.user_id) || (vsState.botLegend ? ('legend:' + vsState.botLegend.id) : ''),
          opponentName: (vsState.opponent && vsState.opponent.name) || (vsState.botLegend && vsState.botLegend.name) || 'المنافس',
          myScore: vsState.myScore,
          oppScore: vsState.oppScore,
          outcome: outcome,
          completed: true,
          forfeit: false,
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
        return null;
      }
    }

    function renderVsReview() {
      var list = $('vs-review-list');
      if (!list) return;
      list.innerHTML = '';
      var letters = S.lang === 'en' ? ['A', 'B', 'C', 'D'] : ['أ', 'ب', 'ج', 'د'];
      var en = S.lang === 'en';
      var totalQ = (vsState.questions && vsState.questions.length) || (vsState.myAnswers || []).length;
      var labels = en ? {
        question: 'Question ', of: ' of ', correct: 'Correct', incorrect: 'Incorrect', timeout: 'Time up',
        your: 'Your answer: ', right: 'Correct answer: ', none: 'Not answered within the time',
        metaTime: 'Your time: ', metaPoints: ' · Points: +', noExpl: 'No explanation is available for this question.'
      } : {
        question: 'السؤال ', of: ' من ', correct: 'صحيحة', incorrect: 'غير صحيحة', timeout: 'انتهى الوقت',
        your: 'إجابتك: ', right: 'الإجابة الصحيحة: ', none: 'لم تُجب ضمن الوقت',
        metaTime: 'زمنك: ', metaPoints: ' · النقاط: +', noExpl: 'لا يوجد شرح متاح لهذا السؤال.'
      };
      (vsState.myAnswers || []).forEach(function (ans, idx) {
        if (!ans || !ans.q) return;
        var q = ans.q;
        var card = document.createElement('div');
        card.className = 'vs-review-card';
        card.dir = en ? 'ltr' : 'rtl';
        var stems = stemPair(q);
        var stemText = stems[0] ? stems[0].t : '';
        var stemLang = stems[0] ? stems[0].lang : 'ar';
        var myPair = (typeof ans.pick === 'number' && ans.pick >= 0) ? optsPair(q, ans.pick) : null;
        var correctPair = optsPair(q, q.answer);
        var correctIdx = typeof q.answer === 'number' ? q.answer : 0;
        var myLetter = (typeof ans.pick === 'number' && ans.pick >= 0) ? (letters[ans.pick] || '') : '';
        var correctLetter = letters[correctIdx] || '';
        var expl = explanationFor(q);
        var explLang = AR_RE.test(expl) ? 'ar' : 'en';
        var top = document.createElement('div');
        top.className = 'vs-review-top';
        top.innerHTML = '<span class="vs-review-num">' + escapeHtml(labels.question + (idx + 1) + labels.of + totalQ) + '</span>' +
          '<span class="vs-review-badge ' + (ans.correct ? 'is-correct' : 'is-wrong') + '">' +
          escapeHtml(ans.correct ? labels.correct : (ans.pick === -1 ? labels.timeout : labels.incorrect)) + '</span>';
        card.appendChild(top);
        var stem = document.createElement('div');
        stem.className = 'vs-review-stem';
        setDirectionalText(stem, richHtml(stemText), stemLang);
        card.appendChild(stem);
        var mine = document.createElement('div');
        mine.className = 'vs-review-answer ' + (ans.correct ? 'is-right' : 'is-wrong');
        if (myPair) {
          setDirectionalText(mine, '<b>' + escapeHtml(labels.your) + '</b>' + escapeHtml(myLetter + '. ') + richHtml(myPair[0] ? myPair[0].t : ''), myPair[0] ? myPair[0].lang : 'ar');
        } else {
          mine.dir = en ? 'ltr' : 'rtl';
          mine.innerHTML = '<b>' + escapeHtml(labels.your) + '</b>' + escapeHtml(labels.none);
        }
        card.appendChild(mine);
        if (!ans.correct) {
          var right = document.createElement('div');
          right.className = 'vs-review-answer is-right';
          setDirectionalText(right, '<b>' + escapeHtml(labels.right) + '</b>' + escapeHtml(correctLetter + '. ') + richHtml(correctPair[0] ? correctPair[0].t : ''), correctPair[0] ? correctPair[0].lang : 'ar');
          card.appendChild(right);
        }
        var meta = document.createElement('div');
        meta.className = 'vs-review-meta';
        meta.dir = en ? 'ltr' : 'rtl';
        meta.textContent = labels.metaTime + formatSeconds(ans.timeMs) + labels.metaPoints + (Number(ans.score) || 0);
        card.appendChild(meta);
        var explEl = document.createElement('div');
        explEl.className = 'vs-review-expl';
        setDirectionalText(explEl, expl ? richHtml(expl) : escapeHtml(labels.noExpl), explLang);
        card.appendChild(explEl);
        if (q.origin && toggleSavedKey && saveKeyOf) {
          var key = saveKeyOf(q.origin, q.id);
          var saveBtn = document.createElement('button');
          saveBtn.type = 'button';
          saveBtn.className = 'vs-review-save';
          var paintSave = function () {
            var on = !!(S.saved && S.saved[key]);
            saveBtn.textContent = on ? (en ? 'Saved' : 'محفوظ') : (en ? 'Save for review' : 'حفظ للمراجعة');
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
                toast(en ? 'Could not save on this device.' : 'تعذّر حفظ التغيير على الجهاز.', 'error');
              } else {
                updateSavedBadge();
                paintSave();
                toast(S.saved && S.saved[key] ? (en ? 'Question saved' : 'تم حفظ السؤال') : (en ? 'Removed from saved' : 'أُزيل من المحفوظة'), S.saved && S.saved[key] ? 'success' : 'info');
              }
            } catch (e) {
              toast(en ? 'Could not save on this device.' : 'تعذّر حفظ التغيير على الجهاز.', 'error');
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

    function showVsResult() {
      clearRoundTimer();
      if (vsState.botTimer) { clearTimeout(vsState.botTimer); vsState.botTimer = null; }
      if (vsState.botStageTimers && vsState.botStageTimers.length) {
        vsState.botStageTimers.forEach(function (t) { clearTimeout(t); });
        vsState.botStageTimers = [];
      }
      if (!vsState.isBot && vsState.role === 'host' && vsState.room && vsState.room.room_id && window.PortalVS) {
        var winnerId = null;
        var p0 = vsPlayerInfo();
        if (vsState.myScore > vsState.oppScore) winnerId = p0.id;
        else if (vsState.oppScore > vsState.myScore) winnerId = vsState.opponent ? vsState.opponent.user_id : null;
        if (window.PortalVS.finishMatch) {
          window.PortalVS.finishMatch(vsState.room.room_id, vsState.myScore, vsState.oppScore, winnerId).catch(function () {}); // audit-ignore: finish match best-effort
        }
      }

      var outcome = outcomeOf();
      var oppLabel = (vsState.isBot && vsState.botLegend) ? vsState.botLegend.name : ((vsState.opponent && vsState.opponent.name) || 'المنافس');
      var iconEl = $('vs-result-icon');
      var titleEl = $('vs-result-title');
      var subEl = $('vs-result-sub');
      var correctCount = (vsState.myAnswers || []).filter(function (a) { return a && a.correct; }).length;
      var totalQ = (vsState.questions && vsState.questions.length) || 5;
      var answered = (vsState.myAnswers || []).filter(Boolean);
      var avgMs = answered.length ? answered.reduce(function (s, a) { return s + (Number(a.timeMs) || 0); }, 0) / answered.length : 0;
      if (titleEl) {
        titleEl.textContent = outcome === 'win'
          ? (vsState.isBot ? ('فوز على ' + oppLabel) : 'فوز')
          : (outcome === 'tie' ? ('تعادل مع ' + oppLabel) : ('خسارة أمام ' + oppLabel));
      }
      if (subEl) {
        subEl.textContent = 'أجبت ' + correctCount + ' من ' + totalQ + ' بشكل صحيح بمتوسط ' + formatSeconds(avgMs) + ' لكل سؤال.';
      }
      if (iconEl) iconEl.innerHTML = outcome === 'win' ? '<i data-lucide="trophy"></i>' : (outcome === 'tie' ? '<i data-lucide="swords"></i>' : '<i data-lucide="target"></i>');

      var rewardInfo = recordCompletedMatch();
      var reward = rewardInfo && typeof rewardInfo.reward === 'number' ? rewardInfo.reward : 0;
      var ratio = Math.min(100, Math.round((vsState.myScore / vsMaxScore()) * 1000) / 10);

      if (vsState.isBot && vsState.botLegend && window.PortalVSBot && window.PortalVSBot.recordMatchResult) {
        var adaptive = window.PortalVSAdaptive;
        if (adaptive && vsState.adaptiveOwner === vsPlayerInfo().id && adaptiveOwner === vsState.adaptiveOwner) {
          var key = vsState.adaptiveSubject;
          var aggregate = { wins: outcome === 'win' ? 1 : 0, losses: outcome === 'loss' ? 1 : 0, ties: outcome === 'tie' ? 1 : 0 };
          adaptiveProfiles[key] = adaptive.recordAggregate(adaptiveProfiles[key] || adaptive.createProfile(), aggregate).profile;
        }
        window.PortalVSBot.recordMatchResult(vsState.botLegend.id, outcome);
      }

      var ratioEl = $('vs-result-ratio');
      if (ratioEl) ratioEl.textContent = ratio + '%';
      var rewardEl = $('vs-result-reward');
      if (rewardEl) rewardEl.textContent = rewardText(reward);
      var correctEl = $('vs-result-correct');
      if (correctEl) correctEl.textContent = correctCount + ' / ' + totalQ + (totalQ ? '' : '');
      var avgEl = $('vs-result-avgtime');
      if (avgEl) avgEl.textContent = formatSeconds(avgMs);
      var noteEl = $('vs-result-reward-note');
      if (noteEl) {
        var rec = rewardInfo && rewardInfo.record;
        if (!rec) {
          noteEl.textContent = 'لم تُسجَّل مكافأة أسبوعية لهذه المباراة.';
        } else if (!rec.qualified) {
          noteEl.textContent = 'تجاوزت 5 مباريات مؤهلة اليوم؛ تبقى المباراة للتدريب ولا تضيف نقاطاً أسبوعية.';
        } else if (rec.capped) {
          noteEl.textContent = 'وصلت مساهمة التحديات إلى سقف 75 نقطة هذا الأسبوع.';
        } else if (rec.reward <= 0) {
          noteEl.textContent = 'لم تُضف نقاطاً جديدة: الإجابات الصحيحة كانت لأسئلة احتُسبت مسبقاً هذا الأسبوع.';
        } else {
          noteEl.textContent = 'أداء ' + format2(rewardInfo.record.performance) + ' + مكافأة نتيجة ' + format2(rewardInfo.record.bonus) + ' = ' + format2(rec.reward) + ' نقطة أسبوعية.';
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

      var review = $('vs-review');
      if (review) review.classList.add('hidden');
      var btnReview = $('vs-btn-review');
      if (btnReview) {
        btnReview.disabled = false;
        btnReview.setAttribute('aria-expanded', 'false');
      }
      setupVsResultActions();
      $('vs-arena').classList.add('hidden');
      $('vs-result').classList.remove('hidden');
      icons();
    }
    function format2(v) { return (Math.round((Number(v) || 0) * 100) / 100).toFixed(2); }

    function returnToLobby() {
      clearAllMatchTimers();
      if (!vsState.isBot && window.PortalVS && window.PortalVS.leaveRoom) {
        try { window.PortalVS.leaveRoom(); } catch (e) {} // audit-ignore: optional leaveRoom cleanup
      }
      vsState.room = null;
      vsState.isBot = false;
      vsState.botLegend = null;
      vsState.resolved = true;
      var res = $('vs-result');
      if (res) res.classList.add('hidden');
      var arena = $('vs-arena');
      if (arena) arena.classList.add('hidden');
      var waiting = $('vs-waiting');
      if (waiting) waiting.classList.add('hidden');
      var lobby = $('vs-lobby');
      if (lobby) lobby.classList.remove('hidden');
      setupVsLobby();
      if (location.hash !== '#/vs') goHash('#/vs');
    }

    function setupVsResultActions() {
      var btnReview = $('vs-btn-review');
      if (btnReview) {
        btnReview.onclick = function () {
          var review = $('vs-review');
          if (!review) return;
          var open = review.classList.contains('hidden');
          if (open) renderVsReview();
          review.classList.toggle('hidden', !open);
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
          if (btnReview) btnReview.setAttribute('aria-expanded', 'false');
        };
      }
      var btnRematch = $('vs-btn-rematch');
      if (btnRematch) {
        btnRematch.onclick = function () {
          if (btnRematch.disabled) return;
          btnRematch.disabled = true;
          setTimeout(function () { btnRematch.disabled = false; }, 800);
          var prevLegend = vsState.isBot ? vsState.botLegend : null;
          if (!vsState.isBot && window.PortalVS) window.PortalVS.leaveRoom();
          clearAllMatchTimers();
          vsState.room = null;
          vsState.isBot = false;
          vsState.botLegend = null;
          vsState.resolved = true;
          $('vs-result').classList.add('hidden');
          if (prevLegend) {
            startVsLegendDuel(prevLegend.id);
          } else {
            $('vs-lobby').classList.remove('hidden');
            setupVsLobby();
          }
        };
      }
      var btnExit = $('vs-btn-exit');
      if (btnExit) {
        btnExit.onclick = function () { returnToLobby(); };
      }
    }

    function cleanupVsTimers() {
      clearAllMatchTimers();
      if (!vsState.isBot && vsState.room && window.PortalVS && window.PortalVS.leaveRoom) {
        try { window.PortalVS.leaveRoom(); } catch (e) {} // audit-ignore: optional leaveRoom cleanup
      }
      vsState.room = null;
      vsState.isBot = false;
      vsState.botLegend = null;
      vsState.resolved = true;
    }

    return {
      vsState: vsState,
      renderVs: renderVs,
      updateVsLanguage: updateVsLanguage,
      cleanupVsTimers: cleanupVsTimers,
      gatherVsQuestions: gatherVsQuestions,
      selectLegend: selectLegend
    };
  }

  global.PortalVsUI = { create: createVsUI };
})(window);
