import sys

import common

common.suite('sync concurrency')
pw = common.launch()
browser, page, errors = common.new_page(pw, tour_done=True, telegram=None)
try:
    result = page.evaluate("""async () => {
      const C = window.PortalCloud;
      localStorage.setItem('portal_account_v1', JSON.stringify({
        id: 'sync-race-test', handle: 'sync_race', name: 'Race test'
      }));
      localStorage.setItem('portal_pin_v1', '1234');
      const now = Date.now();
      const initial = {
        app: 'mcq-portal', version: 1, updatedAt: now - 5000,
        saved: { base: { savedAt: now - 5000, snapshot: { id: 'base' } } },
        history: [], bests: {}, removed: {}, clearedAt: 0,
      };
      window.__raceDb = {
        row: null, version: null, concurrentRow: null, concurrentVersion: null,
        injectConflict: false, editDuringWrite: false, conflicts: 0, writes: 0, reads: 0,
      };
      window.__sbClient = {
        from(table) {
          if (table !== 'portal_data') throw new Error('unexpected table: ' + table);
          let operation = 'read';
          let payload = null;
          let expectedVersion = null;
          const q = {
            select() { return q; },
            eq(key, value) {
              if (key === 'updated_at') expectedVersion = value;
              return q;
            },
            insert(row) { operation = 'insert'; payload = row; return q; },
            update(row) { operation = 'update'; payload = row; return q; },
            async maybeSingle() {
              const db = window.__raceDb;
              if (operation === 'read') {
                db.reads++;
                return {
                  data: db.row ? { data: db.row, updated_at: db.version } : null,
                  error: null,
                };
              }
              db.writes++;
              if (db.editDuringWrite) {
                db.editDuringWrite = false;
                await window.PortalSavedStore.toggle('during_upload', {
                  savedAt: Date.now(), snapshot: { id: 'during_upload' }
                });
                localStorage.setItem('portal_data_touched_v1', String(Date.now()));
              }
              if (operation === 'insert') {
                if (db.row) return { data: null, error: { code: '23505', message: 'duplicate key' } };
                db.row = payload.data;
                db.version = payload.updated_at;
                return { data: { updated_at: db.version }, error: null };
              }
              if (db.injectConflict) {
                db.injectConflict = false;
                db.conflicts++;
                db.row = db.concurrentRow;
                db.version = db.concurrentVersion;
                return { data: null, error: null };
              }
              if (expectedVersion !== db.version) return { data: null, error: null };
              db.row = payload.data;
              db.version = payload.updated_at;
              return { data: { updated_at: db.version }, error: null };
            },
          };
          return q;
        },
      };

      await C.upload(initial);
      const initialRow = window.__raceDb.row;
      const initialVersion = window.__raceDb.version;

      // Simulate device A committing after device B read the initial version.
      const deviceABundle = Object.assign({}, initial, {
        updatedAt: Date.now(),
        saved: Object.assign({}, initial.saved, {
          device_a: { savedAt: Date.now(), snapshot: { id: 'device_a' } },
        }),
      });
      await C.upload(deviceABundle);
      window.__raceDb.concurrentRow = window.__raceDb.row;
      window.__raceDb.concurrentVersion = window.__raceDb.version;

      // Restore the old server snapshot. Device B reads this, then A's commit
      // is injected exactly when B attempts its stale compare-and-swap.
      window.__raceDb.row = initialRow;
      window.__raceDb.version = initialVersion;
      await window.PortalSavedStore.setAll({
        device_b: { savedAt: Date.now(), snapshot: { id: 'device_b' } },
      }, {});
      localStorage.setItem('portal_data_touched_v1', String(Date.now()));
      window.__raceDb.injectConflict = true;

      const sync = await C.pullOrPush();
      const finalBundle = await C.download();
      const current = window.PortalSavedStore.snapshot();
      await window.PortalSavedStore.setAll(Object.assign({}, current.saved, {
        before_upload: { savedAt: Date.now(), snapshot: { id: 'before_upload' } },
      }), current.removed || {});
      window.__raceDb.editDuringWrite = true;
      await C.pullOrPush();
      const pendingDuringEdit = C.needsSync();
      const deadline = Date.now() + 8000;
      while (C.needsSync() && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      const afterEdit = await C.download();
      const needsSyncAfterEdit = C.needsSync();
      const localBeforeApply = C.buildLocalBundle();
      const serverAt = Date.now();
      const serverBundle = Object.assign({}, localBeforeApply, {
        updatedAt: serverAt,
        saved: Object.assign({}, localBeforeApply.saved, {
          server_during_apply: { savedAt: serverAt, snapshot: { id: 'server' } },
        }),
      });
      await C.upload(serverBundle);
      const savedStore = window.PortalSavedStore;
      const originalMerge = savedStore.merge;
      let injectedDuringApply = false;
      savedStore.merge = async function (saved, removed, options) {
        if (!injectedDuringApply) {
          injectedDuringApply = true;
          await savedStore.toggle('during_apply', {
            savedAt: Date.now() + 2000, snapshot: { id: 'during_apply' },
          });
        }
        return originalMerge.call(savedStore, saved, removed, options);
      };
      const applySync = await C.pullOrPush();
      savedStore.merge = originalMerge;
      const afterApply = await C.download();
      return {
        action: sync && sync.action,
        conflicts: window.__raceDb.conflicts,
        reads: window.__raceDb.reads,
        writes: window.__raceDb.writes,
        finalKeys: Object.keys(finalBundle.saved || {}).sort(),
        needsSync: needsSyncAfterEdit, needsSyncAfterApply: C.needsSync(), pendingDuringEdit,
        editPreserved: !!afterEdit.saved.during_upload && !!afterEdit.saved.before_upload,
        applySyncAction: applySync && applySync.action,
        injectedDuringApply,
        applyEditUploaded: !!afterApply.saved.during_apply,
        remoteChangeKept: !!afterApply.saved.server_during_apply,
      };
    }""")

    expected = ['base', 'device_a', 'device_b']
    common.check('a stale device write is rejected by compare-and-swap',
                 result['conflicts'] == 1, result)
    common.check('sync rereads the winner and retries the merge',
                 result['reads'] >= 4 and result['action'] == 'merged-uploaded', result)
    common.check('both devices keep their unique saved data after the race',
                 result['finalKeys'] == expected, result)
    common.check('successful conflict reconciliation clears pending sync',
                 result['needsSync'] is False, result)
    common.check('an edit during upload remains pending',
                 result['pendingDuringEdit'] is True, result)
    common.check('the pending edit is uploaded by the automatic retry',
                 result['editPreserved'] is True, result)
    common.check('a local edit during bundle application is uploaded',
                 result['applySyncAction'] == 'merged-uploaded' and
                 result['injectedDuringApply'] and result['applyEditUploaded'], result)
    common.check('bundle reconciliation also retains the remote change',
                 result['remoteChangeKept'], result)
    common.check('bundle reconciliation finishes without pending sync',
                 result['needsSyncAfterApply'] is False, result)
    common.check('concurrency regression test has no uncaught browser errors',
                 not errors, errors)
finally:
    browser.close()

sys.exit(common.report())
