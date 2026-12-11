/* MCQ Portal — saved_store.js
 * The saved questions and their removal markers live in one atomically written
 * record. localStorage could hold the bookmark in one key and the removal
 * marker in another; when the second write hit the quota the merge brought the
 * question back. IndexedDB commits both or neither.
 *
 * Every IndexedDB mutation reads and updates the record in one readwrite
 * transaction. localStorage remains a post-commit mirror for old clients; its
 * cross-tab storage events are merged back into IndexedDB.
 */
(function (global) {
  'use strict';

  var DB_NAME = 'mcq-portal-storage';
  var DB_VERSION = 1;
  var STORE = 'personal';
  var RECORD = 'saved';
  var LEGACY_SAVED = 'portal_saved_v1';
  var LEGACY_REMOVED = 'portal_saved_removed_v1';

  var cache = null;            // { saved, removed, updatedAt }
  var ready = null;            // promise of the migrated state
  var dbPromise = null;
  var writeChain = Promise.resolve();

  function parse(raw, fallback) {
    try {
      var value = JSON.parse(raw || '');
      return value && typeof value === 'object' ? value : fallback;
    } catch (e) { return fallback; }
  }

  function legacyState() {
    var saved = {}, removed = {};
    try { saved = parse(localStorage.getItem(LEGACY_SAVED), {}); } catch (e) {}
    try { removed = parse(localStorage.getItem(LEGACY_REMOVED), {}); } catch (e) {}
    var touched = 0;
    try { touched = Number(localStorage.getItem('portal_data_touched_v1')) || 0; } catch (e) {}
    return { saved: saved, removed: removed, updatedAt: touched };
  }

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!global.indexedDB) { reject(new Error('indexeddb-unavailable')); return; }
      var req;
      try { req = global.indexedDB.open(DB_NAME, DB_VERSION); }
      catch (e) { reject(e); return; }
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = function () {
        var db = req.result;
        // another tab asks for a newer schema: let it through instead of blocking
        db.onversionchange = function () { try { db.close(); } catch (e) {} dbPromise = null; };
        resolve(db);
      };
      req.onerror = function () { reject(req.error || new Error('indexeddb-open-failed')); };
      req.onblocked = function () { reject(new Error('indexeddb-blocked')); };
    });
    dbPromise = dbPromise.catch(function (e) { dbPromise = null; throw e; });
    return dbPromise;
  }

  function readRecord(db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(STORE, 'readonly');
      var get = tx.objectStore(STORE).get(RECORD);
      var out = null;
      get.onsuccess = function () { out = get.result || null; };
      tx.oncomplete = function () { resolve(out); };
      tx.onerror = function () { reject(tx.error || new Error('indexeddb-read-failed')); };
      tx.onabort = function () { reject(tx.error || new Error('indexeddb-read-aborted')); };
    });
  }

  function asMap(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }

  function stableValue(value) {
    if (Array.isArray(value)) return value.map(stableValue);
    if (value && typeof value === 'object') {
      var out = {};
      Object.keys(value).sort().forEach(function (key) { out[key] = stableValue(value[key]); });
      return out;
    }
    return value;
  }

  function stableJson(value) {
    try { return JSON.stringify(stableValue(value)); } catch (e) { return ''; }
  }

  function normalized(state) {
    state = state || {};
    return {
      saved: asMap(state.saved),
      removed: asMap(state.removed),
      updatedAt: Number(state.updatedAt) || 0,
    };
  }

  function sameState(a, b) {
    if (!a || !b) return a === b;
    a = normalized(a);
    b = normalized(b);
    return stableJson(a) === stableJson(b);
  }

  // Union legacy and current maps deterministically. A timestamped removal
  // beats an older/equal save, while a later save clears an older tombstone.
  function mergeState(a, b) {
    a = normalized(a);
    b = normalized(b);
    var now = Date.now();
    var maxFuture = now + 86400000;
    var saved = {};
    [a.saved, b.saved].forEach(function (map) {
      Object.keys(map).forEach(function (key) {
        var item = map[key], current = saved[key];
        var at = Number(item && item.savedAt) || 0;
        var currentAt = Number(current && current.savedAt) || 0;
        if (at > maxFuture) at = now;
        if (currentAt > maxFuture) currentAt = now;
        if (!current || at > currentAt ||
            (at === currentAt && stableJson(item) > stableJson(current))) {
          saved[key] = item;
        }
      });
    });
    var removed = {};
    [a.removed, b.removed].forEach(function (map) {
      Object.keys(map).forEach(function (key) {
        var at = Number(map[key]) || 0;
        if (at > maxFuture) at = now;
        removed[key] = Math.max(Number(removed[key]) || 0, at);
      });
    });
    Object.keys(saved).forEach(function (key) {
      var removedAt = Number(removed[key]) || 0;
      var savedAt = Number(saved[key] && saved[key].savedAt) || 0;
      if (removedAt > maxFuture) removedAt = now;
      if (savedAt > maxFuture) savedAt = now;
      if (removedAt && removedAt >= savedAt) delete saved[key];
      else if (removedAt) delete removed[key];
    });
    return {
      saved: saved,
      removed: removed,
      updatedAt: Math.max(a.updatedAt, b.updatedAt),
    };
  }

  function adopt(record, legacy) {
    // Do not discard a legacy write just because IndexedDB already exists:
    // another open, older tab may have changed the mirror since this tab read.
    return mergeState(record, legacy);
  }

  function mirrorLegacy(state) {
    var saved = JSON.stringify(state.saved || {});
    var removed = JSON.stringify(state.removed || {});
    try {
      if (localStorage.getItem(LEGACY_SAVED) !== saved) {
        localStorage.setItem(LEGACY_SAVED, saved);
      }
    } catch (e) {}
    try {
      if (localStorage.getItem(LEGACY_REMOVED) !== removed) {
        localStorage.setItem(LEGACY_REMOVED, removed);
      }
    } catch (e) {}
  }

  // Read-modify-write inside one IndexedDB transaction. IndexedDB serializes
  // readwrite transactions across tabs, so each mutator sees the prior commit.
  function transact(mutator, options) {
    options = options || {};
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx, next = null, previousCache = cache, failure = null;
        try { tx = db.transaction(STORE, 'readwrite'); }
        catch (e) { reject(e); return; }
        var store = tx.objectStore(STORE);
        var get = store.get(RECORD);
        get.onsuccess = function () {
          try {
            var record = get.result || null;
            var legacy = options.legacy || legacyState();
            var base = adopt(record, legacy);
            var draft = {
              saved: Object.assign({}, base.saved),
              removed: Object.assign({}, base.removed),
              updatedAt: base.updatedAt,
            };
            var changed = mutator ? mutator(draft, base) !== false : false;
            next = changed ? {
              saved: asMap(draft.saved),
              removed: asMap(draft.removed),
              updatedAt: Math.max(Number(draft.updatedAt) || 0, Date.now()),
            } : base;
            if (!sameState(record, next)) {
              var put = store.put(next, RECORD);
              put.onerror = function () { try { tx.abort(); } catch (e) {} };
            }
          } catch (e) {
            failure = e;
            try { tx.abort(); } catch (abortError) { reject(e); }
          }
        };
        get.onerror = function () { try { tx.abort(); } catch (e) {} };
        tx.oncomplete = function () {
          if (!next) { reject(new Error('indexeddb-write-empty')); return; }
          cache = next;
          ready = Promise.resolve(next);
          if (options.mirror !== false) mirrorLegacy(next);
          if (options.notify && !sameState(previousCache, next)) {
            try {
              global.dispatchEvent(new CustomEvent('portal-saved-store-change', {
                detail: { saved: next.saved, removed: next.removed, source: options.source || 'storage' },
              }));
            } catch (e) {}
          }
          resolve(next);
        };
        tx.onerror = function () {
          reject(failure || tx.error || new Error('indexeddb-write-failed'));
        };
        tx.onabort = function () {
          reject(failure || tx.error || new Error('indexeddb-write-aborted'));
        };
      });
    });
  }

  function load() {
    if (cache) return Promise.resolve(cache);
    if (ready) return ready;
    var legacy = legacyState();
    ready = transact(null, { legacy: legacy, mirror: true })
      .catch(function () {
        // If migration/reconciliation could not write, keep any existing IDB
        // record readable and retain the old keys for a later retry.
        return openDb().then(readRecord).then(function (record) {
          cache = adopt(record, legacyState());
          return cache;
        }).catch(function () {
          cache = {
            saved: legacy.saved, removed: legacy.removed,
            updatedAt: legacy.updatedAt, memoryOnly: true,
          };
          return cache;
        });
      });
    return ready;
  }

  function snapshot() {
    if (cache) return { saved: cache.saved, removed: cache.removed };
    var legacy = legacyState();
    return { saved: legacy.saved, removed: legacy.removed };
  }

  // The single write path: mutate both maps and persist them together.
  function commit(mutator, options) {
    options = options || {};
    // A failed commit must not poison the queue for later writes.
    var run = writeChain.then(function () {
      return load().then(function (state) {
        if (state.memoryOnly) {
          var draft = {
            saved: Object.assign({}, state.saved),
            removed: Object.assign({}, state.removed),
            updatedAt: state.updatedAt,
          };
          if (mutator(draft, state) === false) return state;
          var next = {
            saved: asMap(draft.saved),
            removed: asMap(draft.removed),
            updatedAt: Math.max(Number(draft.updatedAt) || 0, Date.now()),
          };
          try {
            localStorage.setItem(LEGACY_SAVED, JSON.stringify(next.saved));
            localStorage.setItem(LEGACY_REMOVED, JSON.stringify(next.removed));
          } catch (e) { throw new Error('storage-unavailable'); }
          cache = next;
          ready = Promise.resolve(next);
          return next;
        }
        return transact(mutator, options);
      });
    });
    writeChain = run.catch(function () {});
    return run;
  }

  function setSaved(saved) {
    return commit(function (draft) { draft.saved = saved || {}; });
  }

  function setAll(saved, removed) {
    return commit(function (draft) {
      draft.saved = saved || {};
      draft.removed = removed || {};
    });
  }

  function merge(saved, removed, options) {
    return commit(function (draft) {
      var merged = mergeState(draft, {
        saved: asMap(saved),
        removed: asMap(removed),
      });
      var changed = !sameState(draft, merged);
      draft.saved = merged.saved;
      draft.removed = merged.removed;
      draft.updatedAt = merged.updatedAt;
      return changed;
    }, options);
  }

  function toggle(key, item) {
    return commit(function (draft) {
      if (draft.saved[key]) {
        delete draft.saved[key];
        draft.removed[key] = Date.now();
      } else {
        draft.saved[key] = item;
        delete draft.removed[key];
      }
    });
  }

  function remove(key) {
    return commit(function (draft) {
      if (!draft.saved[key]) return false;
      delete draft.saved[key];
      draft.removed[key] = Date.now();
    });
  }

  function clear() {
    return commit(function (draft) {
      draft.saved = {};
      draft.removed = {};
    });
  }

  function onStorage(event) {
    if (!event) return;
    try {
      if (event.storageArea && event.storageArea !== global.localStorage) return;
    } catch (e) { return; }
    if (event.key !== LEGACY_SAVED && event.key !== LEGACY_REMOVED) return;
    // removeItem is used by account cleanup, not an old-client bookmark edit.
    // Treating it as an empty map would erase current data without tombstones.
    if (event.newValue == null) return;
    var incoming = legacyState();
    if (event.key === LEGACY_SAVED) incoming.saved = parse(event.newValue, {});
    else incoming.removed = parse(event.newValue, {});
    commit(function (draft) {
      var merged = mergeState(draft, incoming);
      var changed = !sameState(draft, merged);
      draft.saved = merged.saved;
      draft.removed = merged.removed;
      draft.updatedAt = merged.updatedAt;
      return changed;
    }, { notify: true, source: 'storage' }).catch(function () {});
  }

  try { global.addEventListener('storage', onStorage); } catch (e) {}

  // Account switch / sign-out: the record belongs to the previous owner and
  // must not survive into the next session.
  function wipe() {
    try { localStorage.removeItem(LEGACY_SAVED); } catch (e) {}
    try { localStorage.removeItem(LEGACY_REMOVED); } catch (e) {}
    cache = { saved: {}, removed: {}, updatedAt: 0 };
    ready = Promise.resolve(cache);
    // the IndexedDB copy is removed after any in-flight write has settled
    writeChain = writeChain.then(function () {
      return openDb().then(function (db) {
        return new Promise(function (resolve) {
          var tx = db.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).delete(RECORD);
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
          tx.onabort = function () { resolve(); };
        });
      }).catch(function () {});
    });
    return writeChain;
  }

  global.PortalSavedStore = {
    load: load,
    snapshot: snapshot,
    setSaved: setSaved,
    setAll: setAll,
    merge: merge,
    toggle: toggle,
    remove: remove,
    clear: clear,
    wipe: wipe,
  };
})(window);
