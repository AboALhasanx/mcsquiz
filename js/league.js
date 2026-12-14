/* Shared weekly league (Duolingo-style) on Supabase — one public table.
 * Identity comes from Telegram WebApp (no passwords): user_id = 'tg:<id>'.
 * XP = 1 per correct answer, computed from the local history journal.
 * Week starts Monday (week_id = Monday date 'YYYY-MM-DD').
 * Everything degrades gracefully offline / unconfigured / guest.
 */
(function (global) {
  'use strict';

  var CLIENT_URL = './vendor/npm/supabase-js.js';
  var LS_BEST_PREFIX = 'portal_best_';
  var LS_SAVED = 'portal_saved_v1';
  var LS_HISTORY = 'portal_history_v1';

  var clientPromise = null;
  var injectedClient = null;
  var myId = null;

  function cfg() {
    var c = global.PORTAL_SUPABASE || {};
    return { url: (c.url || '').trim(), key: (c.key || '').trim() };
  }
  function configured() {
    var c = cfg();
    return !!(c.url && c.key);
  }

  function prewarm() {
    if (injectedClient) return Promise.resolve(injectedClient);
    try { return client().catch(function () {}); } catch (e) { return Promise.resolve(); }
  }

  function _setClient(c) { injectedClient = c; clientPromise = null; }
  function isMock() { return !!injectedClient; }

  // Never let a network call hold the UI: offline / a stalled CDN import must
  // surface as a normal rejection so the board can say "needs internet".
  function withTimeout(promise, ms) {
    var id = null;
    var timer = new Promise(function (_, reject) {
      id = setTimeout(function () { reject(new Error('timeout')); }, ms || 6000);
    });
    // whoever wins, the loser's timer must not stay armed for seconds
    return Promise.race([promise, timer]).then(
      function (v) { clearTimeout(id); return v; },
      function (e) { clearTimeout(id); throw e; }
    );
  }

  async function client() {
    if (injectedClient) return injectedClient;
    if (!clientPromise) {
      clientPromise = (async function () {
        var c = cfg();
        if (!c.url || !c.key) throw new Error('not-configured');
        var mod = await import(CLIENT_URL);
        // the league policies only accept the row the client claims
        var uid = '';
        try {
          var a = global.PortalCloud && global.PortalCloud.account ? global.PortalCloud.account() : null;
          uid = a ? ('u:' + a.id) : '';
        } catch (e) {}
        return mod.createClient(c.url, c.key, { global: { headers: { 'x-portal-user': uid } } });
      })().catch(function (e) { clientPromise = null; throw e; });
    }
    return clientPromise;
  }

  function tgUser() {
    try {
      var w = global.Telegram && global.Telegram.WebApp;
      var u = w && w.initDataUnsafe && w.initDataUnsafe.user;
      if (u && u.id) return u;
    } catch (e) {}
    try {
      var g = global.PortalTGUser;
      if (g && g.id) return g;
    } catch (e2) {}
    return null;
  }
  function linked() {
    try {
      if (global.PortalCloud && global.PortalCloud.account && global.PortalCloud.account()) return true;
    } catch (e) {}
    return !!tgUser();
  }

  function myUserId() {
    if (myId) return myId;
    try {
      if (global.PortalCloud && global.PortalCloud.account && global.PortalCloud.account()) {
        myId = global.PortalCloud.userId ? global.PortalCloud.userId() : null;
        if (myId) return myId;
      }
    } catch (e) {}
    var u = tgUser();
    if (!u) return null;
    myId = 'tg:' + String(u.id);
    return myId;
  }

  function displayName(u) {
    try {
      if (global.PortalCloud && global.PortalCloud.account && global.PortalCloud.account()) {
        var a = global.PortalCloud.account();
        if (a && a.name) return a.name;
      }
    } catch (e) {}
    var n = [u && u.first_name, u && u.last_name].filter(Boolean).join(' ').trim();
    if (n) return n;
    if (u && u.username) return '@' + u.username;
    return 'لاعب';
  }
  function avatarOf(u) {
    try {
      if (global.PortalCloud && global.PortalCloud.account) {
        var a = global.PortalCloud.account();
        if (a) return a.avatar || '';
      }
    } catch (e) {}
    u = u || tgUser() || {};
    try {
      if (u.photo_url) return u.photo_url;
      if (u.photo && u.photo.small_url) return u.photo.small_url;
    } catch (e) {}
    return '';
  }

  function weekStart(d) {
    var t = d ? new Date(d) : new Date();
    var day = (t.getDay() + 6) % 7; // Monday=0
    t.setHours(0, 0, 0, 0);
    t.setDate(t.getDate() - day);
    var m = '' + (t.getMonth() + 1), dd = '' + t.getDate();
    return t.getFullYear() + '-' + (m.length < 2 ? '0' + m : m) + '-' + (dd.length < 2 ? '0' + dd : dd);
  }

  function prevWeekStart(d) {
    var t = d ? new Date(d) : new Date();
    var curMonday = new Date(weekStart(t) + 'T00:00:00');
    return weekStart(new Date(curMonday.getTime() - 7 * 86400000));
  }

  // Week IDs are calendar dates (not timestamps); parse them in local time so
  // week arithmetic stays aligned to Monday across daylight-saving changes.
  function parseWeekId(id) {
    if (typeof id !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(id)) {
      throw new TypeError('invalid-week-id');
    }
    var parts = id.split('-').map(Number);
    var date = new Date(parts[0], parts[1] - 1, parts[2]);
    if (date.getFullYear() !== parts[0] || date.getMonth() !== parts[1] - 1 ||
        date.getDate() !== parts[2] || date.getDay() !== 1) {
      throw new TypeError('invalid-week-id');
    }
    date.setHours(0, 0, 0, 0);
    return date;
  }

  function shiftWeek(id, delta) {
    var date = parseWeekId(id);
    if (!Number.isInteger(delta)) throw new TypeError('invalid-week-delta');
    date.setDate(date.getDate() + delta * 7);
    return weekStart(date);
  }

  async function firstWeek() {
    var sb = await withTimeout(client(), 6000);
    var result = await withTimeout(
      sb.from('league_xp').select('week_id').eq('hidden', false)
        .order('week_id', { ascending: true }).limit(1),
      8000
    );
    if (result.error) throw new Error(result.error.message || 'read-failed');
    var rows = Array.isArray(result.data) ? result.data : [];
    if (!rows.length) return null;
    var id = rows[0] && rows[0].week_id;
    // Reject malformed or impossible server values rather than silently
    // exposing an invalid archive boundary.
    parseWeekId(id);
    return id;
  }

  function weekRemaining(now) {
    var t = now ? new Date(now) : new Date();
    var curMonStr = weekStart(t);
    var monday = new Date(curMonStr + 'T00:00:00');
    var sundayEnd = new Date(monday.getTime() + 7 * 86400000);
    var diffMs = sundayEnd.getTime() - t.getTime();
    if (diffMs <= 0) return { days: 0, hours: 0, label: 'ينتهي اليوم' };
    var days = Math.floor(diffMs / 86400000);
    var hours = Math.floor((diffMs % 86400000) / 3600000);
    if (days === 0) {
      return { days: 0, hours: hours, label: 'ينتهي خلال ' + (hours || 1) + ' س' };
    }
    if (days === 1) {
      return { days: 1, hours: hours, label: 'ينتهي غداً' };
    }
    return { days: days, hours: hours, label: 'باقي ' + days + ' أيام' };
  }

  function xpFromHistory(history, weekId) {
    var total = 0, bySub = {};
    (history || []).forEach(function (h) {
      var c = Number(h.correct) || 0;
      total += c;
      var sid = h.subjectId || '؟';
      if (!bySub[sid]) bySub[sid] = { title: h.subjectTitle || sid, xp: 0, n: 0 };
      bySub[sid].xp += c;
      bySub[sid].n += 1;
    });
    return { total: total, bySub: bySub };
  }

  function weeklyXp(history, weekId, vsMatches) {
    var monday = new Date(weekId + 'T00:00:00');
    var end = new Date(monday.getTime() + 7 * 86400000);
    var total = 0, answered = 0, bySub = {};
    (history || []).forEach(function (h) {
      var t = Number(h.t) || 0;
      if (t < monday.getTime() || t >= end.getTime()) return;
      var c = Number(h.correct) || 0;
      total += c;
      answered += Number(h.total) || 0;
      var sid = h.subjectId || '؟';
      if (!bySub[sid]) bySub[sid] = { title: h.subjectTitle || sid, xp: 0, n: 0 };
      bySub[sid].xp += c;
      bySub[sid].n += 1;
    });
    var quizXp = total;
    var vs = (vsMatches !== undefined ? vsMatches : loadVsMatches());
    var vsSummary = window.PortalVSMatches && window.PortalVSMatches.computeWeek
      ? window.PortalVSMatches.computeWeek(vs || [], weekId)
      : { reward: 0, correct: 0, total: 0, played: 0, perSubject: {} };
    var vsReward = Number(vsSummary.reward) || 0;
    // Contributions stay fractional while the week accumulates; the league
    // board receives one rounded integer total per week.
    var combined = Math.max(0, Math.min(5075, Math.round(quizXp + vsReward)));
    ['wins', 'losses', 'ties', 'eligible', 'played', 'correct', 'total'].forEach(function (k) {
      if (vsSummary[k] === undefined) return;
      bySub['_vs'] = bySub['_vs'] || { title: 'التحديات', reward: 0, matches: 0 };
      if (k === 'played') bySub['_vs'].matches = Number(vsSummary[k]) || 0;
      else if (k === 'correct' || k === 'total') bySub['_vs'][k] = Number(vsSummary[k]) || 0;
      else bySub['_vs'][k] = Number(vsSummary[k]) || 0;
    });
    bySub['_vs'] = bySub['_vs'] || { title: 'التحديات', reward: 0, matches: 0 };
    bySub['_vs'].reward = vsReward;
    bySub['_meta'] = {
      quizXp: quizXp,
      vsReward: vsReward,
      correct: (Number(vsSummary.correct) || 0) + (historyAnsweredCorrect(history, monday, end)),
      answers: answered + (Number(vsSummary.total) || 0),
      total: combined
    };
    Object.keys(vsSummary.perSubject || {}).forEach(function (sid) {
      var src = vsSummary.perSubject[sid] || {};
      if (!bySub[sid]) bySub[sid] = { title: src.title || sid, xp: 0, n: 0 };
      bySub[sid].xp = Math.round((Number(bySub[sid].xp) || 0) + (Number(src.reward) || 0));
      bySub[sid].vsReward = Number(src.reward) || 0;
    });
    return {
      total: combined,
      answered: Math.max(0, Math.min(20000, answered + (Number(vsSummary.total) || 0))),
      bySub: bySub,
      quizXp: quizXp,
      vsReward: vsReward,
      quizCorrect: quizXp,
      vsSummary: vsSummary
    };
  }

  function historyAnsweredCorrect(history, monday, end) {
    var correct = 0;
    (history || []).forEach(function (h) {
      var t = Number(h.t) || 0;
      if (t >= monday.getTime() && t < end.getTime()) correct += Number(h.correct) || 0;
    });
    return correct;
  }

  function loadVsMatches() {
    if (window.PortalVSMatches && window.PortalVSMatches.loadMatches) {
      return window.PortalVSMatches.loadMatches();
    }
    try {
      var arr = JSON.parse(localStorage.getItem('portal_vs_matches_v1') || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }

  function loadLocal() {
    var saved = {}, history = [], bests = {};
    try {
      saved = window.PortalSavedStore
        ? (window.PortalSavedStore.snapshot().saved || {})
        : (JSON.parse(localStorage.getItem(LS_SAVED) || '{}') || {});
    } catch (e) {}
    try { history = JSON.parse(localStorage.getItem(LS_HISTORY) || '[]') || []; } catch (e) {}
    return { saved: saved, history: history, bests: bests, vsMatches: loadVsMatches() };
  }

  async function syncWeek() {
    if (!configured() || !linked() || !navigator.onLine) return { ok: false, reason: 'offline-or-unlinked' };
    var sb = await client();
    var u = tgUser() || {};
    var wid = weekStart(Date.now());
    var local = loadLocal();
    var w = weeklyXp(local.history, wid, local.vsMatches);
    var row = {
      user_id: myUserId(),
      week_id: wid,
      name: displayName(u).slice(0, 40),
      username: (u.username || '').slice(0, 40),
      avatar: avatarOf(u).slice(0, 300),
      hidden: await isHidden(sb, myUserId(), wid),
      xp: Math.max(0, Math.min(5075, w.total)),
      answered: Math.max(0, Math.min(20000, w.answered)),
      per_subject: w.bySub,
      updated_at: new Date().toISOString(),
    };
    var res = await sb.from('league_xp').upsert(row, { onConflict: 'user_id,week_id' });
    if (res.error) throw new Error(res.error.message || 'upsert-failed');
    return { ok: true, xp: row.xp };
  }

  async function isHidden(sb, uid, wid) {
    var r = await sb.from('league_xp').select('hidden').eq('user_id', uid).eq('week_id', wid).maybeSingle();
    // Never turn an unreadable visibility setting into an explicit public write.
    if (r.error) throw new Error(r.error.message || 'visibility-read-failed');
    return !!(r.data && r.data.hidden);
  }

  async function setHidden(hidden) {
    var sb = await client();
    var uid = myUserId();
    if (!uid) throw new Error('not-linked');
    var wid = weekStart(Date.now());
    var local = loadLocal();
    var w = weeklyXp(local.history, wid, local.vsMatches);
    var u = tgUser() || {};
    var res = await sb.from('league_xp').upsert({
      user_id: uid, week_id: wid,
      name: displayName(u).slice(0, 40), username: (u.username || '').slice(0, 40), avatar: avatarOf(u).slice(0, 300),
      hidden: !!hidden, xp: Math.max(0, Math.min(5075, w.total)), answered: Math.max(0, Math.min(20000, w.answered)), per_subject: w.bySub,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,week_id' });
    if (res.error) throw new Error(res.error.message || 'upsert-failed');
    return true;
  }

  async function myRow(wid) {
    try {
      var sb = await client();
      var uid = myUserId();
      if (!uid) return null;
      var r = await sb.from('league_xp').select('*').eq('user_id', uid).eq('week_id', wid || weekStart(Date.now())).maybeSingle();
      return r.data || null;
    } catch (e) { return null; }
  }

  // Upload a generated card to the public "cards" bucket and return its URL.
  async function uploadCard(blob) {
    var sb = await client();
    var uid = (myUserId() || 'guest').replace(/[^a-zA-Z0-9]/g, '');
    var name = 'card_' + uid + '_' + Date.now() + '.png';
    var up = await sb.storage.from('cards').upload(name, blob, { contentType: 'image/png', upsert: true });
    if (up.error) throw new Error(up.error.message || 'upload-failed');
    var pub = sb.storage.from('cards').getPublicUrl(name);
    return (pub && pub.data && pub.data.publicUrl) || '';
  }

  async function board(weekId, subjectId) {
    var sb = await withTimeout(client(), 6000);
    var r = await withTimeout(
      sb.from('league_xp').select('*').eq('week_id', weekId || weekStart(Date.now())).eq('hidden', false).order('xp', { ascending: false }).limit(100),
      8000);
    if (r.error) throw new Error(r.error.message || 'read-failed');
    var rows = (r.data || []).map(function (x, i) {
      var xp = subjectId && x.per_subject && x.per_subject[subjectId] ? (Number(x.per_subject[subjectId].xp) || 0) : Number(x.xp) || 0;
      return {
        rank: 0, user_id: x.user_id, name: x.name || 'لاعب', username: x.username || '',
        avatar: x.avatar || '',
        xp: xp, answered: Number(x.answered) || 0, per_subject: x.per_subject || {}, updated_at: x.updated_at,
      };
    });
    rows.sort(function (a, b) {
      if (b.xp !== a.xp) return b.xp - a.xp;
      var accA = a.answered > 0 ? (a.xp / a.answered) : 0;
      var accB = b.answered > 0 ? (b.xp / b.answered) : 0;
      if (accB !== accA) return accB - accA;
      return String(a.updated_at || '').localeCompare(String(b.updated_at || ''));
    });
    rows.forEach(function (x, i) { x.rank = i + 1; });
    return rows;
  }

  async function allTimeBoard(subjectId) {
    var sb = await withTimeout(client(), 6000);
    var r = await withTimeout(
      sb.from('league_xp').select('*').eq('hidden', false).limit(500),
      8000);
    if (r.error) throw new Error(r.error.message || 'read-failed');
    var byUser = {};
    (r.data || []).forEach(function (x) {
      var uid = x.user_id;
      if (!uid) return;
      if (!byUser[uid]) {
        byUser[uid] = {
          rank: 0, user_id: uid, name: x.name || 'لاعب', username: x.username || '',
          avatar: x.avatar || '', xp: 0, answered: 0, per_subject: {}, updated_at: x.updated_at
        };
      }
      var u = byUser[uid];
      if (x.name && (!u.name || u.name === 'لاعب')) u.name = x.name;
      if (x.avatar && !u.avatar) u.avatar = x.avatar;
      u.xp += Number(x.xp) || 0;
      u.answered += Number(x.answered) || 0;
      var ps = x.per_subject || {};
      Object.keys(ps).forEach(function (sid) {
        if (!u.per_subject[sid]) {
          u.per_subject[sid] = { title: ps[sid].title || sid, xp: 0, n: 0 };
        }
        u.per_subject[sid].xp += Number(ps[sid].xp) || 0;
        u.per_subject[sid].n += Number(ps[sid].n) || 0;
      });
      if (x.updated_at && String(x.updated_at) > String(u.updated_at || '')) {
        u.updated_at = x.updated_at;
      }
    });
    var rows = Object.values(byUser).map(function (x) {
      var xp = subjectId && x.per_subject && x.per_subject[subjectId] ? (Number(x.per_subject[subjectId].xp) || 0) : Number(x.xp) || 0;
      return {
        rank: 0, user_id: x.user_id, name: x.name || 'لاعب', username: x.username || '',
        avatar: x.avatar || '', xp: xp, answered: Number(x.answered) || 0,
        per_subject: x.per_subject || {}, updated_at: x.updated_at
      };
    });
    rows.sort(function (a, b) {
      if (b.xp !== a.xp) return b.xp - a.xp;
      var accA = a.answered > 0 ? (a.xp / a.answered) : 0;
      var accB = b.answered > 0 ? (b.xp / b.answered) : 0;
      if (accB !== accA) return accB - accA;
      return String(a.updated_at || '').localeCompare(String(b.updated_at || ''));
    });
    rows.forEach(function (x, i) { x.rank = i + 1; });
    return rows;
  }

  function shareText(me, boardRows, scopeLabel) {
    var lines = boardRows.slice(0, 3).map(function (r) {
      return r.rank + '. ' + r.name + ' — ' + r.xp + ' نقطة';
    });
    return 'دوري MCSQuiz · ' + scopeLabel + '\n' + lines.join('\n') +
      (me ? '\nترتيبي: ' + me.rank + ' بـ ' + me.xp + ' نقطة' : '');
  }

  global.PortalLeague = {
    invalidateClient: function () { clientPromise = null; myId = null; },
    configured: configured,
    linked: linked,
    userId: myUserId,
    weekStart: weekStart,
    prevWeekStart: prevWeekStart,
    firstWeek: firstWeek,
    shiftWeek: shiftWeek,
    weekRemaining: weekRemaining,
    allTimeBoard: allTimeBoard,
    weeklyXp: weeklyXp,
    xpFromHistory: xpFromHistory,
    syncWeek: syncWeek,
    setHidden: setHidden,
    myRow: myRow,
    board: board,
    uploadCard: uploadCard,
    shareText: shareText,
    displayName: displayName,
    _setClient: _setClient,
    isMock: isMock,
    loadLocal: loadLocal,
    prewarm: prewarm,
  };
})(window);
