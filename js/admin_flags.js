/* MCQ Portal — Admin Question Flags & QA Tool
 * Strictly restricted to account handle 'aboalhasan'.
 * Stores a local copy and synchronizes reports through the owner-only RPC.
 * Exports structured JSON for AI agent remediation in the vault.
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'portal_flags_v1';
  var PENDING_KEY = 'portal_flags_pending_v1';
  var MIGRATION_KEY = 'portal_flags_centralized_v1';
  var ADMIN_HANDLE = 'aboalhasan';
  var syncPromise = null;
  var nextMutation = 0;

  function isAdmin() {
    try {
      var acc = null;
      if (global.PortalCloud && typeof global.PortalCloud.account === 'function') {
        acc = global.PortalCloud.account();
      }
      if (!acc) {
        var raw = localStorage.getItem('portal_account_v1');
        if (raw) acc = JSON.parse(raw);
      }
      return !!(acc && acc.handle && String(acc.handle).trim().toLowerCase() === ADMIN_HANDLE);
    } catch (e) {
      return false;
    }
  }

  function getAll() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function saveAll(flags) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(flags || {}));
    } catch (e) {}
  }

  function getPending() {
    try {
      var rows = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]');
      return Array.isArray(rows) ? rows : [];
    } catch (e) {
      return [];
    }
  }

  function savePending(rows) {
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(rows || [])); } catch (e) {}
  }

  function getMigrationState() {
    try {
      var state = JSON.parse(localStorage.getItem(MIGRATION_KEY) || '{}');
      return state && typeof state === 'object' && !Array.isArray(state) ? state : {};
    } catch (e) {
      return {};
    }
  }

  function saveMigrationState(state) {
    try { localStorage.setItem(MIGRATION_KEY, JSON.stringify(state || {})); } catch (e) {}
  }

  function fingerprint(report) {
    return JSON.stringify([
      report.key, report.subjectId, report.subjectTitle, report.chapterNo,
      report.quizId, report.qid, report.stem, report.tag, report.note,
      Number(report.updatedAt) || 0,
    ]);
  }

  function nextReportTime() {
    var state = getMigrationState();
    var lastClear = Number(state.__clearAt) || 0;
    getPending().forEach(function (item) {
      if (item.action === 'clear') lastClear = Math.max(lastClear, Number(item.enqueuedAt) || 0);
    });
    return Math.max(Date.now(), lastClear + 1);
  }

  function normalizeReport(key, value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    var updatedAt = Number(value.updatedAt);
    var report = {
      key: String(value.key || key || ''),
      subjectId: String(value.subjectId || ''),
      subjectTitle: String(value.subjectTitle || ''),
      chapterNo: Number(value.chapterNo) || 1,
      quizId: String(value.quizId || ''),
      qid: String(value.qid || ''),
      stem: String(value.stem || ''),
      tag: String(value.tag || ''),
      note: String(value.note || ''),
      updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : 0,
    };
    if (!/^[A-Za-z0-9_|:-]{3,256}$/.test(report.key) ||
        !/^[0-9]{2}_[A-Za-z0-9_]{1,80}$/.test(report.subjectId) ||
        report.subjectTitle.length > 160 ||
        !/^[A-Za-z0-9_-]{1,200}$/.test(report.quizId) ||
        !/^[A-Za-z0-9_-]{1,80}$/.test(report.qid) ||
        report.key !== report.subjectId + '|' + report.quizId + '|' + report.qid ||
        !Number.isInteger(report.chapterNo) || report.chapterNo < 1 || report.chapterNo > 999 ||
        report.stem.length > 5000 || report.note.length > 4000 ||
        ['wrong_answer', 'wording', 'explanation', 'options'].indexOf(report.tag) < 0) {
      return null;
    }
    return report;
  }

  function enqueue(action, report) {
    var rows = getPending();
    rows.push({
      id: String(Date.now()) + '-' + String(++nextMutation),
      action: action,
      report: report ? JSON.parse(JSON.stringify(report)) : {},
      enqueuedAt: Date.now(),
    });
    savePending(rows);
    scheduleSync();
  }

  function recordSynced(item) {
    var state = getMigrationState();
    var at = Number(item.enqueuedAt) || Date.now();
    if (item.action === 'clear') {
      state.__clearAt = Math.max(Number(state.__clearAt) || 0, at);
    } else if (item.report && item.report.key) {
      state[item.report.key] = item.action === 'delete'
        ? { deleted: true, updatedAt: at }
        : { deleted: false, updatedAt: Number(item.report.updatedAt) || at, fingerprint: fingerprint(item.report) };
    }
    saveMigrationState(state);
  }

  function migrateLegacyFlags(remoteFlags) {
    if (!isAdmin()) return 0;
    var candidates = {};
    [getAll(), remoteFlags].forEach(function (source) {
      if (!source || typeof source !== 'object' || Array.isArray(source)) return;
      Object.keys(source).forEach(function (key) {
        var report = normalizeReport(key, source[key]);
        if (!report) return;
        var current = candidates[report.key];
        if (!current || report.updatedAt > current.updatedAt ||
            (report.updatedAt === current.updatedAt && JSON.stringify(report) > JSON.stringify(current))) {
          candidates[report.key] = report;
        }
      });
    });

    var state = getMigrationState();
    var pending = getPending();
    var pendingKeys = {};
    var pendingClearAt = 0;
    pending.forEach(function (item) {
      if (item.action === 'clear') pendingClearAt = Math.max(pendingClearAt, Number(item.enqueuedAt) || 0);
      if (item.report && item.report.key) pendingKeys[item.report.key] = true;
    });
    var imported = 0;
    Object.keys(candidates).forEach(function (key) {
      var report = candidates[key];
      var previous = state[key];
      var clearAt = Math.max(Number(state.__clearAt) || 0, pendingClearAt);
      var previousAt = previous ? Number(previous.updatedAt) || 0 : 0;
      var nextFingerprint = fingerprint(report);
      if (pendingKeys[key] || report.updatedAt <= clearAt || report.updatedAt < previousAt) return;
      if (previous && report.updatedAt === previousAt) {
        if (previous.deleted || previous.fingerprint === nextFingerprint ||
            nextFingerprint <= String(previous.fingerprint || '')) return;
      }
      enqueue('import', report);
      imported++;
    });
    return imported;
  }

  function scheduleSync() {
    if (!global.navigator || !global.navigator.onLine) return;
    global.setTimeout(function () {
      syncPending().catch(function () {});
    }, 250);
  }

  function syncPending() {
    if (syncPromise) return syncPromise;
    var pending = getPending();
    if (!pending.length) return Promise.resolve({ synced: 0, pending: 0 });
    if (!isAdmin()) return Promise.reject(new Error('not-admin'));
    if (!global.navigator || !global.navigator.onLine) return Promise.reject(new Error('network'));
    var cloud = global.PortalCloud;
    if (!cloud || typeof cloud.adminFlagRpc !== 'function') {
      return Promise.reject(new Error('admin-flag-rpc-unavailable'));
    }
    syncPromise = (async function () {
      var synced = 0;
      while (true) {
        var rows = getPending();
        if (!rows.length) break;
        var item = rows[0];
        await cloud.adminFlagRpc(item.action, item.report || {});
        recordSynced(item);
        savePending(getPending().filter(function (row) { return row.id !== item.id; }));
        if (getPending().some(function (row) { return row.id === item.id; })) {
          throw new Error('admin-flag-queue-save-failed');
        }
        synced++;
      }
      return { synced: synced, pending: getPending().length };
    })().finally(function () { syncPromise = null; });
    return syncPromise;
  }

  function getFlag(key) {
    if (!key) return null;
    var all = getAll();
    return all[key] || null;
  }

  function setFlag(key, data) {
    if (!key || !data) return null;
    var all = getAll();
    all[key] = Object.assign({}, data, {
      key: key,
      updatedAt: nextReportTime()
    });
    saveAll(all);
    enqueue('upsert', all[key]);
    return all[key];
  }

  function removeFlag(key) {
    if (!key) return false;
    var all = getAll();
    if (all[key]) {
      delete all[key];
      saveAll(all);
      enqueue('delete', { key: key });
      return true;
    }
    return false;
  }

  function count() {
    return Object.keys(getAll()).length;
  }

  function clearAll() {
    saveAll({});
    enqueue('clear', {});
  }

  function exportPayload() {
    var all = getAll();
    var list = Object.keys(all).map(function (k) { return all[k]; });
    // sort newest first
    list.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    return {
      app: 'mcq-portal',
      version: '1.0',
      exportedAt: new Date().toISOString(),
      admin: ADMIN_HANDLE,
      totalCount: list.length,
      flags: list
    };
  }

  function downloadJson() {
    var payload = exportPayload();
    var jsonText = JSON.stringify(payload, null, 2);
    var blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    var ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    a.href = url;
    a.download = 'mcq_flags_' + ts + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    return payload;
  }

  global.PortalAdminFlags = {
    isAdmin: isAdmin,
    getAll: getAll,
    getFlag: getFlag,
    setFlag: setFlag,
    removeFlag: removeFlag,
    count: count,
    pendingCount: function () { return getPending().length; },
    syncPending: syncPending,
    migrateLegacyFlags: migrateLegacyFlags,
    clearAll: clearAll,
    exportPayload: exportPayload,
    downloadJson: downloadJson
  };
  if (global.addEventListener) global.addEventListener('online', scheduleSync);
  scheduleSync();
})(window);
