import sys
import common

common.suite('sync edge cases')
pw = common.launch()
browser, page, errors = common.new_page(pw, tour_done=True, telegram=None)
try:
    result = page.evaluate("""() => {
      const C = window.PortalCloud;
      const now = Date.now();
      const a = {updatedAt: 1, saved: {k: {savedAt: 1, snapshot: {v: 'a'}}},
        bests: {q: {pct: 50, t: 1}}, flags: {k: {updatedAt: 1, note: 'a'}}, extra: 'a'};
      const b = {updatedAt: 1, saved: {k: {savedAt: 1, snapshot: {v: 'b'}}},
        bests: {q: {pct: 50, t: 2}}, flags: {k: {updatedAt: 1, note: 'b'}}, extra: 'b'};
      const ab = C.mergeBundles(a, b), ba = C.mergeBundles(b, a);
      const old = now - 45 * 86400000;
      const tomb = C.mergeBundles({removed: {old: old}}, {});
      const noResurrection = C.mergeBundles(tomb, {saved: {old: {savedAt: old - 1}}});

      return {
        tiedSaved: JSON.stringify(ab.saved.k) === JSON.stringify(ba.saved.k),
        tiedBests: JSON.stringify(ab.bests.q) === JSON.stringify(ba.bests.q),
        legacyFlagsDropped: !Object.prototype.hasOwnProperty.call(ab, 'flags') &&
          !Object.prototype.hasOwnProperty.call(ba, 'flags'),
        tiedExtra: ab.extra === ba.extra,
        oldTombstone: !!tomb.removed.old,
        noResurrection: !noResurrection.saved.old,
      };
    }""")
    for name, ok in result.items():
        common.check(name, ok, result)

    # The bookmark and its removal marker share one IndexedDB transaction:
    # a failed write must leave both unchanged.
    quota = page.evaluate("""async () => {
      const store = window.PortalSavedStore;
      await store.load();
      const item = { origin: { subjectId: 's', quizId: 'q' }, snapshot: { id: 'quota' }, savedAt: 1 };
      await store.setAll({ 's|q|quota': item }, {});
      const original = IDBObjectStore.prototype.put;
      try {
        IDBObjectStore.prototype.put = function () { throw new DOMException('quota', 'QuotaExceededError'); };
        try { await store.remove('s|q|quota'); } catch (e) {}
      } finally { IDBObjectStore.prototype.put = original; }
      const after = store.snapshot();
      return {
        bookmarkKept: !!after.saved['s|q|quota'],
        markerNotWritten: !after.removed['s|q|quota'],
      };
    }""")
    common.check('a failed atomic write keeps the bookmark', quota['bookmarkKept'], quota)
    common.check('a failed atomic write does not leave a removal marker', quota['markerNotWritten'], quota)

    ui_quota = page.evaluate("""async () => {
      const state = window.__portal.state;
      await window.PortalSavedStore.setAll({}, {});
      state.saved = {};
      state.session = {idx: 0, questions: [{id: 'quota', origin: {subjectId: 's', quizId: 'q'}}]};
      const original = IDBObjectStore.prototype.put;
      try {
        IDBObjectStore.prototype.put = function () { throw new DOMException('quota', 'QuotaExceededError'); };
        await window.__portal.getSavedUI().toggleSaveCurrent();
      } finally { IDBObjectStore.prototype.put = original; }
      return {
        uiDidNotClaimSave: !state.saved['s|q|quota'],
        uiShowedFailure: document.body.textContent.includes('تعذّر حفظ التغيير على الجهاز'),
      };
    }""")
    common.check('the save button does not claim a failed write', ui_quota['uiDidNotClaimSave'], ui_quota)
    common.check('the save button reports the failed write', ui_quota['uiShowedFailure'], ui_quota)

    restore = page.evaluate("""async () => {
      const store = window.PortalSavedStore;
      await store.setAll({old_backup_item: {savedAt: 1}}, {old_tombstone: 2});
      const restored = {backup_item: {savedAt: Date.now(), snapshot: {id: 'backup'}}};
      window.__portal.getStatsUI().importData(new Blob([
        JSON.stringify({saved: restored})
      ], {type: 'application/json'}));
      const deadline = Date.now() + 5000;
      let state;
      do {
        await new Promise(resolve => setTimeout(resolve, 20));
        state = await store.load();
      } while (Date.now() < deadline &&
        (!state.saved.backup_item || state.saved.old_backup_item));
      return {
        savedKeys: Object.keys(state.saved).sort(),
        removedKeys: Object.keys(state.removed).sort(),
        uiKeys: Object.keys(window.__portal.state.saved).sort(),
      };
    }""")
    common.check('backup restore intentionally replaces saved items and tombstones',
                 restore == {
                     'savedKeys': ['backup_item'],
                     'removedKeys': [],
                     'uiKeys': ['backup_item'],
                 }, restore)

    # Legacy localStorage data migrates into the single record; the keys remain
    # a compatibility mirror after the IndexedDB transaction commits.
    seed = """
      localStorage.setItem('portal_saved_v1', JSON.stringify({legacy: {savedAt: 5}}));
      localStorage.setItem('portal_saved_removed_v1', JSON.stringify({gone: 7}));
    """
    b2, p2, e2 = common.new_page(pw, tour_done=True, telegram=None, add_init=seed)
    try:
        migration = p2.evaluate("""async () => {
          const store = window.PortalSavedStore;
          const loaded = await store.load();
          const adopted = !!loaded.saved.legacy && loaded.removed.gone === 7;
          await store.setAll(loaded.saved, loaded.removed);
          return {
            legacyAdopted: adopted,
            legacyMirroredAfterCommit:
              !!JSON.parse(localStorage.getItem('portal_saved_v1') || '{}').legacy &&
              JSON.parse(localStorage.getItem('portal_saved_removed_v1') || '{}').gone === 7,
          };
        }""")
        for name, ok in migration.items():
            common.check(name, ok, migration)

        await_before = p2.evaluate("""async () => {
          await window.PortalSavedStore.setAll({keep: {savedAt: Date.now()}}, {marker: 9});
          return true;
        }""")
        p2.reload(wait_until='domcontentloaded')
        p2.wait_for_function('() => !!window.PortalSavedStore')
        persisted = p2.evaluate("""async () => {
          const state = await window.PortalSavedStore.load();
          return { saved: !!state.saved.keep, marker: state.removed.marker === 9 };
        }""")
        common.check('the atomic record survives a reload', await_before and persisted['saved'], persisted)
        common.check('the removal marker survives the same reload', persisted['marker'], persisted)
    finally:
        b2.close()

    # Abort the first legacy migration transaction. The localStorage copy must
    # remain available, and a clean reload must retry the migration.
    abort_seed = """
      if (!localStorage.getItem('test_migration_abort_done')) {
        localStorage.setItem('portal_saved_v1', JSON.stringify({recover: {savedAt: 50}}));
        localStorage.setItem('portal_saved_removed_v1', JSON.stringify({stale: 20}));
        window.__nativeSavedPut = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function () {
          const req = window.__nativeSavedPut.apply(this, arguments);
          if (!window.__abortedSavedMigration &&
              this.transaction.db.name === 'mcq-portal-storage' &&
              arguments[1] === 'saved') {
            window.__abortedSavedMigration = true;
            this.transaction.abort();
          }
          return req;
        };
      }
    """
    b3, p3, e3 = common.new_page(pw, tour_done=True, telegram=None, add_init=abort_seed)
    try:
        aborted = p3.evaluate("""async () => {
          const state = await window.PortalSavedStore.load();
          IDBObjectStore.prototype.put = window.__nativeSavedPut;
          localStorage.setItem('test_migration_abort_done', '1');
          const db = await new Promise((resolve, reject) => {
            const req = indexedDB.open('mcq-portal-storage', 1);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          const record = await new Promise((resolve, reject) => {
            const tx = db.transaction('personal', 'readonly');
            const req = tx.objectStore('personal').get('saved');
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error);
          });
          db.close();
          return {
            aborted: !!window.__abortedSavedMigration,
            fallbackStillReadable: !!state.saved.recover && state.removed.stale === 20,
            legacyKeysRetained: !!JSON.parse(localStorage.getItem('portal_saved_v1') || '{}').recover &&
              JSON.parse(localStorage.getItem('portal_saved_removed_v1') || '{}').stale === 20,
            noPartialRecord: !record,
          };
        }""")
        for name, ok in aborted.items():
            common.check('aborted migration ' + name, ok, aborted)
        p3.reload(wait_until='domcontentloaded')
        p3.wait_for_function('() => !!window.PortalSavedStore', timeout=35000)
        recovered = p3.evaluate("""async () => {
          const state = await window.PortalSavedStore.load();
          return !!state.saved.recover && state.removed.stale === 20;
        }""")
        common.check('migration retries successfully after reload', recovered, recovered)
    finally:
        b3.close()
    common.check('no uncaught browser errors', not errors, errors)
finally:
    browser.close()
    pw.stop()
sys.exit(common.report())
