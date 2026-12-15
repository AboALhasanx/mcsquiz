/* Portal cloud identity + personal sync.
 *
 * Identity (in priority order):
 *   1. Telegram WebApp bridge (window.Telegram.WebApp.initDataUnsafe.user)
 *      — native mobile/desktop clients with full Mini App support.
 *   2. tgWebAppData URL hash (#tgWebAppData=query_id..&user=..&auth_date=..&hash=..)
 *      — clients like Telegram Web K that pass init data in the fragment
 *      instead of injecting the JS bridge.
 * The hash is consumed once at load (stashed in sessionStorage, stripped
 * from the URL so the app router keeps working), and only accepted if
 * auth_date is fresher than 24h.
 *
 * Personal storage (first available wins):
 *   1. Telegram CloudStorage via the bridge (chunked mcq_idx + mcq_pN).
 *   2. Supabase table portal_data(user_id text pk, data jsonb, updated_at)
 *      (needs js/supabase-config.js filled; see PORTAL_LEAGUE_SETUP.md).
 *   3. Device localStorage only (guest / offline fallback).
 *
 * Security note (documented trade-off, friendly-group v1): hash-based
 * identity is NOT cryptographically verified client-side (that needs the
 * bot token on a server). Worst case in this app: someone opening a copied
 * link sees another name and could overwrite that row. Acceptable for a
 * 20-student study group; verify server-side before any high-stakes use.
 */
(function (global) {
  'use strict';

  var SYNC_KEY = 'portal_cloud_synced_at';
  var OWNER_KEY = 'portal_data_owner_v1';
  var PENDING_KEY = 'portal_sync_pending';

  // whose data is on this device? a different account must never inherit it
  function dataOwner() { try { return localStorage.getItem(OWNER_KEY) || ''; } catch (e) { return ''; } }
  function clearPersonalData() {
    try { localStorage.removeItem(LS_HISTORY); } catch (e) {}
    try { localStorage.removeItem(LS_SAVED); } catch (e) {}
    try { if (global.PortalSavedStore) global.PortalSavedStore.wipe(); } catch (e) {}
    try {
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var k = localStorage.key(i);
        if (k && k.indexOf(LS_BEST_PREFIX) === 0) localStorage.removeItem(k);
      }
    } catch (e) {}
    try { localStorage.removeItem('portal_data_touched_v1'); } catch (e) {}
    try { localStorage.removeItem(PENDING_KEY); } catch (e) {}
    try { localStorage.removeItem('portal_achievements_v1'); } catch (e) {}
    try { localStorage.removeItem('portal_review_v1'); } catch (e) {}
    try { localStorage.removeItem('portal_days_v1'); } catch (e) {}
  }
  function ownData(id) {
    if (!id) return;
    var prev = dataOwner();
    if (prev && prev !== id) clearPersonalData();
    try { localStorage.setItem(OWNER_KEY, id); } catch (e) {}
  }
  var ACCOUNT_KEY = 'portal_account_v1';
  var LS_BEST_PREFIX = 'portal_best_';
  var LS_SAVED = 'portal_saved_v1';
  var LS_HISTORY = 'portal_history_v1';
  var LS_INIT_STASH = 'portal_tg_init';
  var IDX_KEY = 'mcq_idx';
  var CHUNK_PREFIX = 'mcq_p';
  var CHUNK_SIZE = 3800;
  // Keep room under the database's jsonb text-size constraint for its
  // canonical formatting (which can be slightly larger than JSON.stringify).
  var MAX_SYNC_ROW_BYTES = 900000;
  var SB_CLIENT_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

  var pushTimer = null;
  var syncing = false;
  var sbClientPromise = null;
  var cachedUser = null;   // {id, name, username, photo, source}
  var cachedLinked = null;

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function ssGet(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function ssSet(k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} }

  function wa() {
    try { return (global.Telegram && global.Telegram.WebApp) || null; }
    catch (e) { return null; }
  }
  function bridgeUser() {
    try {
      var w = wa();
      var u = w && w.initDataUnsafe && w.initDataUnsafe.user;
      return (u && u.id) ? u : null;
    } catch (e) { return null; }
  }

  // ---- tgWebAppData hash identity (Telegram Web K and friends) ----
  function parseLaunchHash() {
    try {
      var h = String(global.location && global.location.hash || '');
      if (h.indexOf('#tgWebAppData=') !== 0) return null;
      var inner = decodeURIComponent(h.slice('#tgWebAppData='.length));
      var parts = {};
      inner.split('&').forEach(function (kv) {
        var i = kv.indexOf('=');
        if (i > 0) parts[kv.slice(0, i)] = kv.slice(i + 1);
      });
      if (!parts.user) return null;
      var u = JSON.parse(decodeURIComponent(parts.user));
      if (!u || !u.id) return null;
      var ageOk = true;
      if (parts.auth_date) {
        var age = Date.now() / 1000 - Number(parts.auth_date);
        if (!(age >= 0 && age < 24 * 3600)) ageOk = false;
      }
      if (!ageOk) return null;
      return { id: u.id, first_name: u.first_name, last_name: u.last_name, username: u.username, photo_url: u.photo_url, query_id: parts.query_id || null };
    } catch (e) { return null; }
  }

  function stashedUser() {
    try {
      var raw = ssGet(LS_INIT_STASH);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || !o.u || !o.u.id) return null;
      return o.u;
    } catch (e) { return null; }
  }

  function tgUser() {
    if (cachedUser !== undefined && cachedUser !== null) return cachedUser;
    var u = bridgeUser();
    if (!u) u = stashedUser();
    if (!u) { try { u = parseLaunchHash(); } catch (e) { u = null; } }
    if (u) {
      cachedUser = u;
      try { global.PortalTGUser = u; } catch (e) {}
      return cachedUser;
    }
    try { global.PortalTGUser = null; } catch (e) {}
    return null;
  }
  function identitySource() {
    if (bridgeUser()) return 'bridge';
    if (stashedUser() || parseLaunchHash()) return 'hash';
    return null;
  }

  function inTelegram() { return !!wa() || !!parseLaunchHash() || !!stashedUser(); }
  function linked() { return !!account() || !!tgUser(); }
  function botName() {
    try { return (global.PORTAL_TG_BOT || '').trim().replace(/^@/, ''); }
    catch (e) { return ''; }
  }
  function configured() {
    if (inTelegram()) return true;
    var c = sbCfg();
    return !!(c.url && c.key);
  }

  function userId() {
    var a = account();
    if (a) return 'u:' + a.id;
    var u = tgUser();
    return u ? ('tg:' + String(u.id)) : null;
  }
  // ---- handle accounts (no email, no password) -------------------------------
  function account() {
    try {
      var a = JSON.parse(lsGet(ACCOUNT_KEY) || 'null');
      // avatars from older builds were removed; never point at a missing file
      if (a && a.avatar && !/^assets\/avatars\/person-\d{2}\.png$/.test(String(a.avatar))) a.avatar = '';
      return (a && a.id) ? a : null;
    } catch (e) { return null; }
  }
  function setAccount(a) {
    try { lsSet(ACCOUNT_KEY, JSON.stringify(a)); } catch (e) {}
    cachedUser = null;
    invalidateClients();
    try { if (global.PortalCloudUI) global.PortalCloudUI(); } catch (e) {}
  }
  function signOut() {
    // an explicit sign-out must survive any background poll/sync
    invalidateClients();
    try {
      localStorage.removeItem(ACCOUNT_KEY);
      localStorage.removeItem(SYNC_KEY);
      localStorage.removeItem(PENDING_KEY);
      // the PIN is a credential: it must not outlive the session on a shared device
      localStorage.removeItem('portal_pin_v1');
      localStorage.removeItem('portal_achievements_v1');
      localStorage.setItem('portal_signed_out_v1', '1');
    } catch (e) {}
    cachedUser = null;
    try { if (global.PortalCloudUI) global.PortalCloudUI(); } catch (e) {}
  }
  // the cached clients carry the account header, so they die with the identity
  function invalidateClients() {
    try { sbClientPromise = null; } catch (e) {}
    try { if (global.PortalLeague && global.PortalLeague.invalidateClient) global.PortalLeague.invalidateClient(); } catch (e) {}
    try { if (global.__sbClient) global.__sbClient = null; } catch (e) {}
  }

  function normalizeHandle(h) {
    return String(h || '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20);
  }
  // the server answers with a status instead of raising, so the attempt counter
  // can commit; the client turns the status back into the old error shape
  function statusError(row, fallback) {
    var st = (row && row.status) || '';
    if (st === 'bad_pin') return new Error('bad_pin');
    if (st === 'too_many_attempts') {
      var secs = Number(row && row.retry_after) || 0;
      var mins = Math.max(1, Math.ceil(secs / 60));
      return new Error('too_many_attempts:' + mins);
    }
    if (st && st !== 'ok') return new Error(st);
    return new Error(fallback);
  }

  async function login(handle, pin, name) {
    var h = normalizeHandle(handle);
    if (h.length < 3) throw new Error('handle-short');
    if (!/^[0-9]{4}$/.test(String(pin || ''))) throw new Error('pin-format');
    var sb = await sbClient();
    var r = await sb.rpc('portal_login', { p_handle: h, p_pin: String(pin), p_name: String(name || '').trim() });
    if (r.error) throw new Error(r.error.message || 'login-failed');
    var row = Array.isArray(r.data) ? r.data[0] : r.data;
    if (!row) throw new Error('login-empty');
    if (row.status && row.status !== 'ok') throw statusError(row, 'login-failed');
    if (!row.id) throw new Error('login-empty');
    setAccount({ id: row.id, handle: row.handle, name: row.name || h, avatar: row.avatar || '', at: Date.now() });
    ownData(row.id);
    try { localStorage.removeItem('portal_signed_out_v1'); } catch (e) {}
    try { lsSet('portal_pin_v1', String(pin)); } catch (e) {}
    try {
      if (global.PortalAdminFlags && global.PortalAdminFlags.syncPending) {
        global.PortalAdminFlags.syncPending().catch(function () {});
      }
    } catch (e) {}
    return account();
  }

  async function updateProfile(name, avatar, pinOverride) {
    var a = account();
    if (!a) throw new Error('not-linked');
    var pin = String(pinOverride || lsGet('portal_pin_v1') || '');
    if (!pin) throw new Error('pin-required');
    var sb = await sbClient();
    var r = await sb.rpc('portal_profile', {
      p_handle: a.handle, p_pin: pin, p_name: String(name || '').trim(), p_avatar: String(avatar || ''),
    });
    if (r.error) throw new Error(r.error.message || 'profile-failed');
    var row = Array.isArray(r.data) ? r.data[0] : r.data;
    if (row && row.status && row.status !== 'ok') throw statusError(row, 'profile-failed');
    setAccount({ id: a.id, handle: a.handle, name: (row && row.name) || a.name, avatar: (row && row.avatar) || '', at: Date.now() });
    try { lsSet('portal_pin_v1', pin); } catch (e) {}
    return account();
  }

  // the PIN is the only credential: rotating it is its own operation, not part
  // of the profile save, and the device keeps the new one on success.
  async function changePin(oldPin, newPin) {
    var a = account();
    if (!a) throw new Error('not-linked');
    var sb = await sbClient();
    var r = await sb.rpc('portal_change_pin', {
      p_handle: a.handle, p_old_pin: String(oldPin || ''), p_new_pin: String(newPin || ''),
    });
    if (r.error) throw new Error(r.error.message || 'pin-change-failed');
    var row = Array.isArray(r.data) ? r.data[0] : r.data;
    var st = (row && row.status) || 'ok';
    if (st !== 'ok') throw statusError(row, 'pin-change-failed');
    try { lsSet('portal_pin_v1', String(newPin)); } catch (e) {}
    return true;
  }

  // erase the account and everything attached to it (the student asked for it)
  // Everything the account owns on this device: history, bookmarks, best scores,
  // and the merge bookkeeping. The server copy is untouched — signing back in
  // (or linking) brings it down again.
  function clearPersonal() {
    try {
      localStorage.removeItem(LS_HISTORY);
      localStorage.removeItem(LS_SAVED);
      if (global.PortalSavedStore) global.PortalSavedStore.wipe();
      localStorage.removeItem('portal_data_owner_v1');
      localStorage.removeItem('portal_session_v1');
      localStorage.removeItem(PENDING_KEY);
      localStorage.removeItem('portal_achievements_v1');
      localStorage.removeItem('portal_review_v1');
      localStorage.removeItem('portal_days_v1');
      localStorage.removeItem('portal_flags_v1');
      localStorage.removeItem('portal_vs_matches_v1');
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var k = localStorage.key(i);
        if (k && (k.indexOf(LS_BEST_PREFIX) === 0 || k === 'portal_data_touched_v1' ||
            k === 'portal_saved_removed_v1' || k === 'portal_history_cleared_v1')) localStorage.removeItem(k);
      }
      try { sessionStorage.removeItem('portal_session_v1'); } catch (e) {}
    } catch (e) {}
  }

  async function deleteAccount(pinOverride) {
    var a = account();
    if (!a) throw new Error('not-linked');
    var pin = String(pinOverride || lsGet('portal_pin_v1') || '');
    if (!pin) throw new Error('pin-required');
    var sb = await sbClient();
    var r = await sb.rpc('portal_delete_account', { p_handle: a.handle, p_pin: pin });
    if (r.error) throw new Error(r.error.message || 'delete-failed');
    var st = (Array.isArray(r.data) ? r.data[0] : r.data) || 'ok';
    if (st !== 'ok') throw statusError({ status: st }, 'delete-failed');
    signOut();
    clearPersonal();
    return true;
  }

  async function adminFlagRpc(action, report) {
    var a = account();
    if (!a || String(a.handle || '').trim().toLowerCase() !== 'aboalhasan') {
      throw new Error('not-admin');
    }
    var pin = String(lsGet('portal_pin_v1') || '');
    if (!/^[0-9]{4}$/.test(pin)) throw new Error('pin-required');
    var sb = await sbClient();
    var r = await sb.rpc('portal_admin_flag', {
      p_pin: pin,
      p_action: String(action || ''),
      p_report: report && typeof report === 'object' ? report : {},
    });
    if (r.error) throw new Error(r.error.message || 'admin-flag-failed');
    var row = Array.isArray(r.data) ? r.data[0] : r.data;
    if (!row) throw new Error('admin-flag-empty');
    if (row.status && row.status !== 'ok') throw statusError(row, 'admin-flag-failed');
    return true;
  }

  // a device approved through the link code gets the account without the pin;
  // profile edits then ask for the pin once.
  function adopt(row) {
    if (!row || !row.id) throw new Error('adopt-empty');
    try { if (localStorage.getItem('portal_signed_out_v1') === '1') return null; } catch (e) {}
    setAccount({ id: row.id, handle: row.handle, name: row.name || row.handle, avatar: row.avatar || '', at: Date.now() });
    ownData(row.id);
    try { localStorage.removeItem('portal_pin_v1'); } catch (e) {}
    return account();
  }

  function displayName(u) {
    var a = account();
    if (a && a.name) return a.name;
    u = u || tgUser() || {};
    var n = [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
    if (n) return n;
    if (u.username) return '@' + u.username;
    return 'لاعب';
  }
  // Telegram profile photo (small) when available, else '' -> callers use initials.
  function avatarUrl(u) {
    var a = account();
    if (a) return a.avatar || '';
    u = u || tgUser() || {};
    try {
      if (u.photo_url) return u.photo_url;
      if (u.photo && u.photo.small_url) return u.photo.small_url;
    } catch (e) {}
    return '';
  }

  function lastSync() {
    var v = lsGet(SYNC_KEY);
    return v ? Number(v) || 0 : 0;
  }
  function markSync() { lsSet(SYNC_KEY, String(Date.now())); }

  function savedSnapshot() {
    var store = global.PortalSavedStore;
    if (store) {
      try {
        var snap = store.snapshot();
        return { saved: snap.saved || {}, removed: snap.removed || {} };
      } catch (e) {}
    }
    var saved = {}, removed = {};
    try { saved = JSON.parse(localStorage.getItem(LS_SAVED) || '{}') || {}; } catch (e) {}
    try { removed = JSON.parse(localStorage.getItem('portal_saved_removed_v1') || '{}') || {}; } catch (e) {}
    return { saved: saved, removed: removed };
  }

  function collectBundle() {
    var snapshot = savedSnapshot();
    var saved = snapshot.saved, history = [], bests = {};
    var removed = snapshot.removed;
    try { history = JSON.parse(localStorage.getItem(LS_HISTORY) || '[]') || []; } catch (e) {}
    try {
      var len = localStorage.length;
      for (var i = 0; i < len; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(LS_BEST_PREFIX) === 0) {
          var raw = localStorage.getItem(k);
          if (raw) {
            var bv = JSON.parse(raw);
            if (bv && typeof bv === 'object') bests[k] = bv;
          }
        }
      }
    } catch (e) {}
    // the timestamp of the last real change, not of this sync attempt: a device
    // that has been offline cannot overwrite newer data from another device
    var touched = 0;
    try { touched = Number(localStorage.getItem('portal_data_touched_v1')) || 0; } catch (e) {}
    var clearedAt = 0;
    try { clearedAt = Number(localStorage.getItem('portal_history_cleared_v1')) || 0; } catch (e) {}
    var review = {}, days = {}, vsMatches = [];
    try { review = JSON.parse(localStorage.getItem('portal_review_v1') || '{}') || {}; } catch (e) {}
    try { days = JSON.parse(localStorage.getItem('portal_days_v1') || '{}') || {}; } catch (e) {}
    try { vsMatches = JSON.parse(localStorage.getItem('portal_vs_matches_v1') || '[]') || []; } catch (e) {}
    if (!Array.isArray(vsMatches)) vsMatches = [];
    return { app: 'mcq-portal', version: 2, exportedAt: new Date().toISOString(), updatedAt: touched || Date.now(),
             saved: saved, history: history, bests: bests, removed: removed, clearedAt: clearedAt,
             review: review, days: days, vsMatches: vsMatches };
  }

  async function applyBundle(d) {
    if (!d || typeof d !== 'object') throw new Error('bad-bundle');
    var store = global.PortalSavedStore;
    if (store) {
      try {
        if (typeof store.merge === 'function') {
          await store.merge(d.saved || {}, d.removed || {}, { notify: true, source: 'sync' });
        }
        else await store.setAll(d.saved || {}, d.removed || {});
      } catch (e) {
        // the download must not be reported as applied when the device could
        // not keep it; the caller keeps the local copy and stays pending
        throw new Error('local-save-failed');
      }
    } else if (d.saved && typeof d.saved === 'object') {
      try { localStorage.setItem(LS_SAVED, JSON.stringify(d.saved)); } catch (e) {}
    }
    if (Array.isArray(d.history)) {
      try { localStorage.setItem(LS_HISTORY, JSON.stringify(d.history.slice(-200))); } catch (e) {}
    }
    if (d.bests && typeof d.bests === 'object') {
      Object.keys(d.bests).forEach(function (k) {
        if (k.indexOf(LS_BEST_PREFIX) === 0) {
          try {
            var incoming = d.bests[k];
            var raw = localStorage.getItem(k);
            if (raw) {
              var cur = JSON.parse(raw);
              if (cur && incoming && cur.pct === incoming.pct && cur.t === incoming.t) {
                return; // skip redundant write if pct and timestamp match
              }
            }
            localStorage.setItem(k, JSON.stringify(incoming));
          } catch (e) {}
        }
      });
    }
    if (!store && d.removed && typeof d.removed === 'object') {
      try { localStorage.setItem('portal_saved_removed_v1', JSON.stringify(d.removed)); } catch (e) {}
    }
    if (d.clearedAt) {
      try { localStorage.setItem('portal_history_cleared_v1', String(Number(d.clearedAt))); } catch (e) {}
    }
    if (d.review && typeof d.review === 'object') {
      try { localStorage.setItem('portal_review_v1', JSON.stringify(d.review)); } catch (e) {}
    }
    if (d.days && typeof d.days === 'object') {
      try { localStorage.setItem('portal_days_v1', JSON.stringify(d.days)); } catch (e) {}
    }
    if (Array.isArray(d.vsMatches) && global.PortalVSMatches && global.PortalVSMatches.saveMatches) {
      try { global.PortalVSMatches.saveMatches(d.vsMatches); } catch (e) {}
    }
    // the downloaded copy is the current state: remember its write time so the
    // next comparison is a tie and the server keeps winning it
    try { localStorage.setItem('portal_data_touched_v1', String(Number(d.updatedAt) || Date.now())); } catch (e) {}
  }

  function localCount() {
    var n = Object.keys(savedSnapshot().saved || {}).length;
    try { n += (JSON.parse(localStorage.getItem(LS_HISTORY) || '[]') || []).length; } catch (e) {}
    try {
      var vm = JSON.parse(localStorage.getItem('portal_vs_matches_v1') || '[]');
      if (Array.isArray(vm)) n += vm.length;
    } catch (e) {}
    return n;
  }

  // ---------- backend: Telegram CloudStorage (chunked) ----------
  function csCall(method, arg) {
    return new Promise(function (resolve, reject) {
      var w;
      try { w = wa(); } catch (e) { w = null; }
      if (!w || !w.CloudStorage || typeof w.CloudStorage[method] !== 'function') {
        reject(new Error('no-cloud'));
        return;
      }
      try {
        if (method === 'getItems' || method === 'removeItems') {
          w.CloudStorage[method](arg, function (err, res) { err ? reject(new Error(String(err))) : resolve(res); });
        } else if (method === 'getItem' || method === 'removeItem') {
          w.CloudStorage[method](arg[0], function (err, res) { err ? reject(new Error(String(err))) : resolve(res); });
        } else {
          w.CloudStorage[method](arg[0], arg[1], function (err, res) { err ? reject(new Error(String(err))) : resolve(res); });
        }
      } catch (e) { reject(e); }
    });
  }
  var csGet = function (k) { return csCall('getItem', [k]).then(function (v) { return (typeof v === 'string' && v !== '' ? v : null); }); };
  var csSet = function (k, v) { return csCall('setItem', [k, v]); };
  var csDel = function (k) { return csCall('removeItem', [k]).catch(function () {}); };

  function chunkUp(str) {
    var out = [];
    for (var i = 0; i < str.length; i += CHUNK_SIZE) out.push(str.slice(i, i + CHUNK_SIZE));
    return out;
  }
  function bridgeAvailable() {
    try {
      var w = wa();
      return !!(w && w.CloudStorage && typeof w.CloudStorage.getItem === 'function' && typeof w.CloudStorage.setItem === 'function');
    } catch (e) { return false; }
  }

  var bridgeStore = {
    name: 'tg-cloud',
    load: async function () {
      var idxRaw = await csGet(IDX_KEY);
      if (!idxRaw) return null;
      var idx;
      try { idx = JSON.parse(idxRaw); } catch (e) { return null; }
      if (!idx || typeof idx.chunks !== 'number' || idx.chunks < 1) return null;
      var text = '';
      for (var i = 0; i < idx.chunks; i++) {
        var part = await csGet(CHUNK_PREFIX + i);
        if (part === null || part === undefined) throw new Error('incomplete-cloud');
        text += part;
      }
      try { return JSON.parse(text); } catch (e) { throw new Error('corrupt-cloud'); }
    },
    save: async function (bundle) {
      var payload = bundle || collectBundle();
      var text = JSON.stringify(payload);
      var parts = chunkUp(text);
      if (parts.length > 900) throw new Error('too-big');
      for (var i = 0; i < parts.length; i++) await csSet(CHUNK_PREFIX + i, parts[i]);
      await csSet(IDX_KEY, JSON.stringify({ chunks: parts.length, updatedAt: payload.updatedAt || Date.now() }));
      for (var j = parts.length; j < parts.length + 8; j++) await csDel(CHUNK_PREFIX + j);
    },
  };

  // ---------- personal payload encryption ----------
  // The history and the saved questions are encrypted on the device with a key
  // derived from the PIN (PBKDF2) and a per-account salt (the handle). The
  // server stores bytes it cannot read; the PIN never leaves the device.
  var keyCache = null;

  function b64(buf) {
    var bytes = new Uint8Array(buf);
    if (typeof bytes.toBase64 === 'function') {
      try { return bytes.toBase64(); } catch (e) {}
    }
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    return btoa(out);
  }
  function unb64(str) {
    if (typeof Uint8Array.fromBase64 === 'function') {
      try { return Uint8Array.fromBase64(str).buffer; } catch (e) {}
    }
    var bin = atob(str), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }
  function saltFor(handle) { return 'mcqquiz|' + String(handle || ''); }

  async function personalKey() {
    var a = account();
    if (!a) return null;
    var pin = String(lsGet('portal_pin_v1') || '');
    if (!/^[0-9]{4}$/.test(pin)) return null;      // a linked device without the PIN
    if (global.crypto && global.crypto.subtle) {
      var saltKey = 'k:' + a.handle + ':' + pin;
      if (keyCache && keyCache.id === saltKey) return keyCache.key;
      try {
        var enc = new TextEncoder();
        var base = await global.crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
        var key = await global.crypto.subtle.deriveKey(
          { name: 'PBKDF2', salt: enc.encode(saltFor(a.handle)), iterations: 210000, hash: 'SHA-256' },
          base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
        );
        keyCache = { id: saltKey, key: key };
        return key;
      } catch (e) { return null; }
    }
    return null;                                    // no WebCrypto (rare): stay in the clear
  }

  function isEnvelope(obj) {
    return !!(obj && typeof obj === 'object' && obj.enc === 1 && typeof obj.iv === 'string' && typeof obj.ct === 'string');
  }

  async function gunzipBytes(bytes) {
    if (!global.DecompressionStream || !global.Blob || !global.Response) {
      throw new Error('decompression-unavailable');
    }
    var stream = new global.Blob([bytes]).stream()
      .pipeThrough(new global.DecompressionStream('gzip'));
    return await new global.Response(stream).arrayBuffer();
  }

  async function encryptBundle(bundle) {
    var key = await personalKey();
    if (!key) return null;
    try {
      var iv = global.crypto.getRandomValues(new Uint8Array(12));
      var data = new TextEncoder().encode(JSON.stringify(bundle));
      // Old installed clients can only read encrypted JSON, not compressed bytes.
      // Keep writes compatible while continuing to read existing gzip envelopes.
      var ct = await global.crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, data);
      return { enc: 1, iv: b64(iv), ct: b64(ct) };
    } catch (e) { return null; }
  }

  async function decryptBundle(envelope) {
    var key = await personalKey();
    if (!key) return null;
    try {
      var plain = await global.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: new Uint8Array(unb64(envelope.iv)) }, key, unb64(envelope.ct));
      if (envelope.zip === 'gzip') plain = await gunzipBytes(plain);
      else if (envelope.zip != null) return null;
      return JSON.parse(new TextDecoder().decode(plain));
    } catch (e) { return null; }                    // wrong key or tampered bytes
  }

  function syncErrorCode(err) {
    var msg = String(err && (err.message || err.details || err) || '').toLowerCase();
    if (msg.indexOf('sync-payload-too-large') >= 0 ||
        msg.indexOf('portal_data_data_check') >= 0 ||
        msg.indexOf('octet_length') >= 0) return 'payload-too-large';
    if (msg.indexOf('sync-conflict') >= 0) return 'conflict';
    if (msg.indexOf('no-key') >= 0) return 'needs-pin';
    if (msg.indexOf('failed to fetch') >= 0 || msg.indexOf('network') >= 0 ||
        msg.indexOf('timeout') >= 0 || msg.indexOf('econn') >= 0) return 'network';
    return 'unknown';
  }

  function syncErrorMessage(err) {
    var code = syncErrorCode(err);
    if (code === 'payload-too-large') return 'بيانات المزامنة تجاوزت الحد — بقيت نسختك المحلية محفوظة.';
    if (code === 'conflict') return 'تزامنت تعديلات من جهاز آخر — بقيت بياناتك محفوظة، أعد المحاولة.';
    if (code === 'needs-pin') return 'أدخل رمز الدخول على هذا الجهاز لتفعيل المزامنة.';
    if (code === 'network') return 'تعذر الاتصال بالخادم — بقيت البيانات محفوظة وسيعاد التزامن تلقائياً.';
    return 'تعذرت المزامنة — بقيت البيانات محفوظة على هذا الجهاز.';
  }

  // ---------- backend: Supabase portal_data (shared table, RLS-gated) ----------
  function sbCfg() {
    var c = {};
    try { c = global.PORTAL_SUPABASE || {}; } catch (e) {}
    return { url: (c.url || '').trim(), key: (c.key || '').trim() };
  }
  async function sbClient() {
    if (sbClientPromise) return sbClientPromise;
    var c = sbCfg();
    if (!c.url || !c.key) throw new Error('not-configured');
    sbClientPromise = (async function () {
      if (global.__sbClient) return global.__sbClient;
      var mod = await import('./vendor/npm/supabase-js.js');
      // the RLS policies scope the personal tables to the account we act as
      var uid = '';
      try { var a = account(); uid = a ? ('u:' + a.id) : ''; } catch (e) {}
      return mod.createClient(c.url, c.key, { global: { headers: { 'x-portal-user': uid } } });
    })().catch(function (e) { sbClientPromise = null; throw e; });
    return sbClientPromise;
  }
  var supaStore = {
    name: 'supabase',
    loadSnapshot: async function () {
      var sb = await sbClient();
      var uid = userId();
      if (!uid) throw new Error('not-linked');
      var r = await sb.from('portal_data').select('data, updated_at').eq('user_id', uid).maybeSingle();
      if (r.error) throw new Error(r.error.message || 'read-failed');
      var raw = (r.data && r.data.data) || null;
      var version = (r.data && r.data.updated_at) || null;
      if (!raw) return { bundle: null, version: null };
      if (isEnvelope(raw)) {
        var plain = await decryptBundle(raw);
        // no PIN on this device, or the bytes were tampered with: keep the
        // local copy and say so instead of overwriting it with garbage
        return { bundle: plain || { enc: 1, locked: true }, version: version };
      }
      return { bundle: raw, version: version };    // legacy plain row
    },
    load: async function () {
      return (await this.loadSnapshot()).bundle;
    },
    save: async function (bundle, expectedVersion) {
      var sb = await sbClient();
      var uid = userId();
      if (!uid) throw new Error('not-linked');
      if (typeof expectedVersion === 'undefined') {
        expectedVersion = (await this.loadSnapshot()).version;
      }
      var payload = bundle || collectBundle();
      var envelope = await encryptBundle(payload);
      // without a key (no PIN on this device) we do not put readable bytes on
      // the server: the data stays on the device until the PIN is entered
      if (!envelope) throw new Error('no-key');
      if (new TextEncoder().encode(JSON.stringify(envelope)).byteLength > MAX_SYNC_ROW_BYTES) {
        throw new Error('sync-payload-too-large');
      }
      var updatedAtMs = Date.now();
      var expectedAtMs = Date.parse(expectedVersion || '');
      if (Number.isFinite(expectedAtMs)) updatedAtMs = Math.max(updatedAtMs, expectedAtMs + 1);
      var row = { user_id: uid, data: envelope, updated_at: new Date(updatedAtMs).toISOString() };
      var res;
      if (expectedVersion === null) {
        res = await sb.from('portal_data').insert(row).select('updated_at').maybeSingle();
      } else {
        res = await sb.from('portal_data').update({
          data: row.data, updated_at: row.updated_at,
        }).eq('user_id', uid).eq('updated_at', expectedVersion).select('updated_at').maybeSingle();
      }
      if (res.error) {
        var message = String(res.error.message || 'write-failed');
        if (/portal_data_data_check|octet_length/i.test(message)) {
          throw new Error('sync-payload-too-large');
        }
        if (res.error.code === '23505' || /duplicate key|unique constraint/i.test(message)) {
          throw new Error('sync-conflict');
        }
        throw new Error(message);
      }
      // No returned row means another device won the compare-and-swap.
      if (!res.data) throw new Error('sync-conflict');
    },
  };

  function activeStore() {
    if (bridgeAvailable()) return bridgeStore;
    var c = sbCfg();
    if (c.url && c.key) return supaStore;
    return null;
  }

  async function downloadSnapshot() {
    var s = activeStore();
    if (!s) throw new Error('no-store');
    if (typeof s.loadSnapshot === 'function') return s.loadSnapshot();
    return { bundle: await s.load(), version: null };
  }
  async function download() {
    return (await downloadSnapshot()).bundle;
  }
  async function upload(bundle, expectedVersion) {
    var s = activeStore();
    if (!s) throw new Error('no-store');
    var b = bundle || collectBundle();
    var touchedBefore = lsGet('portal_data_touched_v1');
    await s.save(b, expectedVersion);
    // what just went up is now the server's copy: keep the same write time
    // Never replace a timestamp written by an edit while the upload was in flight.
    try {
      if (lsGet('portal_data_touched_v1') === touchedBefore) {
        localStorage.setItem('portal_data_touched_v1', String(Number(b.updatedAt) || Date.now()));
      }
    } catch (e) {}
    markSync();
  }

  // ---------- merging two copies (two devices, one account) ----------
  // Union of what both sides know, not "the newest copy replaces the other":
  // a bookmark saved on the tablet and a bookmark saved on the computer both
  // survive, the best score per quiz is the higher one, and a deliberate
  // removal (unsave / clear history) is carried as a timestamp so it is not
  // resurrected by the other device.
  function stableValue(value) {
    if (Array.isArray(value)) return value.map(stableValue);
    if (value && typeof value === 'object') {
      var out = {};
      Object.keys(value).sort().forEach(function (key) { out[key] = stableValue(value[key]); });
      return out;
    }
    return value;
  }
  function tieWinner(a, b) {
    return JSON.stringify(stableValue(a)) >= JSON.stringify(stableValue(b)) ? a : b;
  }
  function mergeById(a, b) {
    var map = {};
    [a, b].forEach(function (arr) {
      (Array.isArray(arr) ? arr : []).forEach(function (item) {
        if (!item || typeof item !== 'object') return;
        var id = String(item.id || item.qKey || JSON.stringify(item));
        if (!map[id]) map[id] = item;
      });
    });
    return Object.keys(map).map(function (k) { return map[k]; });
  }

  function mergeBundles(a, b) {
    a = a || {}; b = b || {};
    var out = {
      app: 'mcq-portal', version: 1, exportedAt: new Date().toISOString(),
      updatedAt: Math.max(Number(a.updatedAt) || 0, Number(b.updatedAt) || 0),
    };

    var removed = {};
    [a.removed, b.removed].forEach(function (m) {
      Object.keys(m || {}).forEach(function (k) {
        removed[k] = Math.max(Number(removed[k]) || 0, Number(m[k]) || 0);
      });
    });

    var saved = {};
    [a.saved, b.saved].forEach(function (m) {
      Object.keys(m || {}).forEach(function (k) {
        var it = m[k], cur = saved[k];
        var at = Number(it && it.savedAt) || 0;
        var curAt = Number(cur && cur.savedAt) || 0;
        if (!cur || at > curAt) saved[k] = it;
        else if (at === curAt) saved[k] = tieWinner(cur, it);
      });
    });
    var now = Date.now();
    var maxFuture = now + 86400000; // max 24h ahead sanity cap against clock-skew poisoning
    Object.keys(saved).forEach(function (k) {
      var rm = Number(removed[k]) || 0;
      var at = Number(saved[k] && saved[k].savedAt) || 0;
      if (rm > maxFuture) rm = now;
      if (at > maxFuture) at = now;
      // a removal wins only when it is newer than the item itself: re-saving a
      // question after another device removed it must bring it back
      if (rm && rm >= at) { delete saved[k]; return; }
      if (rm) delete removed[k];
    });
    Object.keys(removed).forEach(function (k) {
      if (saved[k]) { delete removed[k]; return; }
      if (Number(removed[k]) > maxFuture) delete removed[k];
    });

    var clearedAt = Math.max(Number(a.clearedAt) || 0, Number(b.clearedAt) || 0);
    if (clearedAt > maxFuture) clearedAt = now;
    var seen = {}, hist = [];
    [a.history, b.history].forEach(function (arr) {
      (arr || []).forEach(function (h) {
        if (!h || typeof h !== 'object') return;
        if (Number(h.t) && Number(h.t) <= clearedAt) return;
        var sig = [h.t, h.quizId, h.pct, h.correct, h.total].join('|');
        if (seen[sig]) return;
        seen[sig] = 1;
        hist.push(h);
      });
    });
    hist.sort(function (x, y) { return (Number(x.t) || 0) - (Number(y.t) || 0); });
    if (hist.length > 200) hist = hist.slice(-200);

    var bests = {};
    [a.bests, b.bests].forEach(function (m) {
      Object.keys(m || {}).forEach(function (k) {
        var v = m[k], cur = bests[k];
        if (!cur || Number(v && v.pct) > Number(cur && cur.pct)) bests[k] = v;
        else if (Number(v && v.pct) === Number(cur && cur.pct)) bests[k] = tieWinner(cur, v);
      });
    });

    out.saved = saved; out.history = hist; out.bests = bests; out.removed = removed; out.clearedAt = clearedAt;

    if (a.review || b.review) {
      if (global.PortalReview && global.PortalReview.mergeStores) {
        out.review = global.PortalReview.mergeStores(a.review || {}, b.review || {});
      } else {
        out.review = Object.assign({}, a.review || {}, b.review || {});
      }
    }
    if (a.days || b.days) {
      if (Array.isArray(a.days) || Array.isArray(b.days)) {
        if (Array.isArray(a.days) && Array.isArray(b.days)) {
          out.days = Array.from(new Set(a.days.concat(b.days)));
        } else {
          out.days = Array.isArray(b.days) ? b.days.slice() : a.days.slice();
        }
      } else if (global.PortalReview && global.PortalReview.mergeDays) {
        out.days = global.PortalReview.mergeDays(a.days || {}, b.days || {});
      } else {
        out.days = Object.assign({}, a.days || {}, b.days || {});
      }
    }

    if (a.vsMatches || b.vsMatches) {
      out.vsMatches = global.PortalVSMatches && global.PortalVSMatches.mergeMatches
        ? global.PortalVSMatches.mergeMatches(a.vsMatches || [], b.vsMatches || [])
        : mergeById(a.vsMatches, b.vsMatches);
    }

    // preserve forward-compatible sections (e.g. review store, study days)
    // Flags used to travel in the personal bundle. Treat that legacy key as
    // known-but-retired so old reports are not copied into this account store.
    var known = { app: 1, version: 1, exportedAt: 1, updatedAt: 1, saved: 1, history: 1, bests: 1, removed: 1, clearedAt: 1, review: 1, days: 1, flags: 1, vsMatches: 1 };
    var allKeys = {};
    Object.keys(a).concat(Object.keys(b)).forEach(function (k) {
      if (!known[k]) allKeys[k] = 1;
    });
    var bNewer = (Number(b.updatedAt) || 0) >= (Number(a.updatedAt) || 0);
    Object.keys(allKeys).forEach(function (k) {
      if (k in a && k in b) {
        out[k] = (Number(a.updatedAt) || 0) === (Number(b.updatedAt) || 0)
          ? tieWinner(a[k], b[k]) : (bNewer ? b[k] : a[k]);
      } else if (k in a) {
        out[k] = a[k];
      } else {
        out[k] = b[k];
      }
    });

    return out;
  }

  function sameBundle(a, b) {
    try { return JSON.stringify(a || null) === JSON.stringify(b || null); } catch (e) { return false; }
  }

  var activeSyncPromise = null;
  var autoSyncTimer = null;
  var autoSyncRetries = 0;
  var MAX_AUTO_RETRIES = 3;
  var MAX_SYNC_RECONCILES = 5;

  function needsSync() {
    if (lsGet(PENDING_KEY) === '1') return true;
    var touched = Number(lsGet('portal_data_touched_v1') || 0);
    var synced = Number(lsGet(SYNC_KEY) || 0);
    return touched > synced;
  }
  function markNeedsSync() {
    try { localStorage.setItem(PENDING_KEY, '1'); } catch (e) {}
  }
  function clearNeedsSync() {
    try { localStorage.removeItem(PENDING_KEY); } catch (e) {}
  }

  function personalDataFingerprint() {
    var bundle = collectBundle();
    delete bundle.exportedAt;
    delete bundle.updatedAt;
    return JSON.stringify(bundle);
  }
  function finishUploadedSync(before) {
    if (before !== personalDataFingerprint()) {
      markNeedsSync();
      scheduleAutoSync('changed-during-upload', { delayMs: 1200, retries: 2 });
      return;
    }
    clearNeedsSync();
  }

  async function pullOrPush() {
    if (activeSyncPromise) return activeSyncPromise;
    if (!linked()) throw new Error('not-linked');
    if (!activeStore()) { markSync(); clearNeedsSync(); return { action: 'local-only' }; }
    syncing = true;
    activeSyncPromise = (async function () {
      try {
        for (var attempt = 0; attempt < MAX_SYNC_RECONCILES; attempt++) {
          // A failed read is not an empty server. Propagating it prevents a
          // transient read/RLS failure from turning into an overwrite attempt.
          var snapshot = await downloadSnapshot();
          var remote = snapshot.bundle;
          if (remote && remote.locked) {
            // The server copy is encrypted and this device has no PIN yet:
            // keep the local copy and do not overwrite anything.
            return { action: 'needs-pin' };
          }
          var flags = global.PortalAdminFlags;
          if (flags && flags.isAdmin && flags.isAdmin() && flags.migrateLegacyFlags) {
            var legacyFlagCount = flags.migrateLegacyFlags(remote && remote.flags);
            if (legacyFlagCount && flags.syncPending) await flags.syncPending();
          }
          var local = collectBundle();
          if (!remote) {
            if (localCount() > 0) {
              try {
                var beforeNewUpload = personalDataFingerprint();
                await upload(local, snapshot.version);
                finishUploadedSync(beforeNewUpload);
                return { action: 'uploaded-new', count: localCount() };
              } catch (e) {
                if (String(e && e.message) === 'no-key') return { action: 'needs-pin' };
                if (String(e && e.message) === 'sync-conflict') continue;
                throw e;
              }
            }
            markSync();
            clearNeedsSync();
            return { action: 'empty' };
          }

          // CAS ensures that a concurrent device cannot silently overwrite the
          // row we just read. On conflict, reload the winner and merge again.
          var merged = mergeBundles(local, remote);
          await applyBundle(merged);
          // Applying a remote snapshot may yield while another same-origin tab
          // commits locally. Recollect after the awaited IndexedDB transaction
          // so the upload includes that edit rather than clearing its pending
          // sync marker while sending an older bundle.
          merged = mergeBundles(collectBundle(), remote);
          if (!sameBundle(remote, merged)) {
            try {
              var beforeMergedUpload = personalDataFingerprint();
              await upload(merged, snapshot.version);
              finishUploadedSync(beforeMergedUpload);
              return { action: 'merged-uploaded', count: (merged.history || []).length };
            } catch (e) {
              if (String(e && e.message) === 'no-key') return { action: 'needs-pin' };
              if (String(e && e.message) === 'sync-conflict') continue;
              throw e;
            }
          }
          markSync();
          clearNeedsSync();
          return { action: 'merged' };
        }
        throw new Error('sync-conflict');
      } catch (e) {
        markNeedsSync();
        throw e;
      } finally {
        syncing = false;
        activeSyncPromise = null;
      }
    })();
    return activeSyncPromise;
  }

  function scheduleAutoSync(reason, opts) {
    opts = opts || {};
    var delayMs = typeof opts.delayMs === 'number' ? opts.delayMs : 1500;
    if (typeof opts.retries === 'number') autoSyncRetries = opts.retries;
    if (!linked() || !activeStore()) return;
    if (!/^[0-9]{4}$/.test(String(lsGet('portal_pin_v1') || ''))) return;

    if (autoSyncTimer) clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(async function () {
      autoSyncTimer = null;
      if (!navigator.onLine || !linked() || !activeStore()) {
        markNeedsSync();
        return;
      }
      try {
        var res = await pullOrPush();
        autoSyncRetries = 0;
        if (typeof global.PortalCloudUI === 'function') {
          try { global.PortalCloudUI(res); } catch (e) {}
        }
      } catch (err) {
        markNeedsSync();
        if (autoSyncRetries > 0 && syncErrorCode(err) !== 'payload-too-large' &&
            syncErrorCode(err) !== 'needs-pin') {
          autoSyncRetries--;
          var backoff = autoSyncRetries === 2 ? 3500 : (autoSyncRetries === 1 ? 8000 : 14000);
          scheduleAutoSync('retry-' + (MAX_AUTO_RETRIES - autoSyncRetries), { delayMs: backoff });
        }
      }
    }, delayMs);
  }

  function pushSoon() {
    if (!linked() || !activeStore()) return;
    if (!/^[0-9]{4}$/.test(String(lsGet('portal_pin_v1') || ''))) return;
    if (!navigator.onLine) {
      markNeedsSync();
      return;
    }
    scheduleAutoSync('pushSoon', { delayMs: 1200, retries: 2 });
  }

  async function accountInfo() {
    var u = tgUser();
    if (!u) return null;
    var name = [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
    return { name: name || null, username: u.username || null, id: u.id, photo: avatarUrl(u) };
  }

  function integrate() {
    // a device that was signed in before the owner key existed takes ownership
    // now, so a later account switch still clears the old data
    try { var a0 = account(); if (a0 && a0.id && !dataOwner()) localStorage.setItem(OWNER_KEY, a0.id); } catch (e) {}
    var w = null;
    try { w = wa(); } catch (e) { return; }
    if (!w) return;
    try { if (typeof w.ready === 'function') w.ready(); } catch (e) {}
    try { if (typeof w.expand === 'function') w.expand(); } catch (e) {}
    try { if (typeof w.disableVerticalSwipes === 'function') w.disableVerticalSwipes(); } catch (e) {}
    try {
      if (w.colorScheme && !localStorage.getItem('portal_theme')) {
        document.documentElement.setAttribute('data-theme', w.colorScheme === 'light' ? 'light' : 'dark');
      }
    } catch (e) {}
  }

  function captureLaunch() {
    try {
      var h = String((global.location && global.location.hash) || '');
      if (h.indexOf('#tgWebAppData=') === 0) {
        try {
          var u = parseLaunchHash();
          if (u) ssSet(LS_INIT_STASH, JSON.stringify({ u: u, t: Date.now() }));
        } catch (e2) {}
        try {
          if (global.history && global.history.replaceState) {
            global.history.replaceState(null, '', global.location.pathname + global.location.search);
          }
        } catch (e3) {}
        cachedUser = undefined;
      }
    } catch (e) {}
  }
  // run at script load (script order: cloud.js before app.js boot)
  try { captureLaunch(); } catch (e) {}

  // ---- Supabase identity is the same Telegram user; leaderboard reuses it ----
  global.PortalCloud = {
    configured: function () {
      if (inTelegram()) return true;
      var c = sbCfg();
      return !!(c.url && c.key);
    },
    linked: linked,
    inTelegram: inTelegram,
    identitySource: identitySource,
    bot: botName,
    botLink: function () { var b = botName(); return b ? 'https://t.me/' + b : ''; },
    user: async function () { return tgUser(); },
    accountInfo: accountInfo,
    account: account,
    userId: userId,
    login: login,
    updateProfile: updateProfile,
    changePin: changePin,
    pinOnDevice: function () { return /^[0-9]{4}$/.test(String(lsGet('portal_pin_v1') || '')); },
    adminFlagRpc: adminFlagRpc,
    deleteAccount: deleteAccount,
    adopt: adopt,
    signOut: signOut,
    clearPersonal: clearPersonal,
    normalizeHandle: normalizeHandle,
    sb: sbClient,
    avatarUrl: avatarUrl,
    integrate: integrate,
    captureLaunch: captureLaunch,
    pushSoon: pushSoon,
    scheduleAutoSync: scheduleAutoSync,
    needsSync: needsSync,
    syncErrorCode: syncErrorCode,
    syncErrorMessage: syncErrorMessage,
    markNeedsSync: markNeedsSync,
    pullOrPush: pullOrPush,
    mergeBundles: mergeBundles,
    buildLocalBundle: collectBundle,
    upload: upload,
    download: download,
    lastSync: lastSync,
    storeName: function () { var s = activeStore(); return s ? s.name : 'local'; },
    logout: async function () {},
  };
})(window);
