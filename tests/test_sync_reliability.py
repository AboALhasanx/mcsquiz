import sys

import common

common.suite('sync reliability')
pw = common.launch()
browser, page, errors = common.new_page(pw, tour_done=True, telegram=None)
try:
    result = page.evaluate("""async () => {
      const C = window.PortalCloud;
      localStorage.setItem('portal_account_v1', JSON.stringify({
        id: 'sync-test-user', handle: 'sync_test', name: 'Sync test'
      }));
      localStorage.setItem('portal_pin_v1', '1234');
      window.__syncMock = {
        row: null, updatedAt: null, readError: null, writeError: null, writes: 0,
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
              const db = window.__syncMock;
              if (operation === 'read') {
                if (db.readError) return { data: null, error: db.readError };
                return {
                  data: db.row ? { data: db.row, updated_at: db.updatedAt } : null,
                  error: null,
                };
              }
              db.writes++;
              if (db.writeError) return { data: null, error: db.writeError };
              if (operation === 'insert' && db.row) {
                return { data: null, error: { code: '23505', message: 'duplicate key' } };
              }
              if (operation === 'update' && expectedVersion !== db.updatedAt) {
                return { data: null, error: null };
              }
              db.row = payload.data;
              db.updatedAt = payload.updated_at;
              return { data: { updated_at: db.updatedAt }, error: null };
            },
          };
          return q;
        },
      };

      const bundle = {
        app: 'mcq-portal',
        version: 2,
        saved: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [
          'q' + i,
          { question: 'A repeated question and explanation. '.repeat(40), savedAt: i + 1 },
        ])),
        history: [],
        updatedAt: Date.now(),
      };
      await C.upload(bundle);
      const envelope = window.__syncMock.row;
      const roundTrip = await C.download();
      const compatibleWrite = envelope && !envelope.zip;
      const roundTripMatches = JSON.stringify(roundTrip) === JSON.stringify(bundle);

      // Build a gzip envelope as an already-existing newer-format row, without
      // asking the app to produce one. Reading it must remain supported.
      const enc = new TextEncoder();
      const keyMaterial = await crypto.subtle.importKey('raw', enc.encode('1234'), 'PBKDF2', false, ['deriveKey']);
      const key = await crypto.subtle.deriveKey({
        name: 'PBKDF2', salt: enc.encode('mcqquiz|sync_test'),
        iterations: 210000, hash: 'SHA-256',
      }, keyMaterial, {name: 'AES-GCM', length: 256}, false, ['encrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const zipped = await new Response(new Blob([JSON.stringify(bundle)]).stream()
        .pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
      const ciphertext = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, key, zipped);
      const base64 = bytes => btoa(Array.from(new Uint8Array(bytes), x => String.fromCharCode(x)).join(''));
      window.__syncMock.row = {enc: 1, zip: 'gzip', iv: base64(iv), ct: base64(ciphertext)};
      const compressedRoundTrip = await C.download();
      const compressedStillReadable = JSON.stringify(compressedRoundTrip) === JSON.stringify(bundle);

      const legacyBundle = {
        app: 'mcq-portal', version: 2, saved: {}, history: [],
        updatedAt: Date.now(),
      };
      await C.upload(legacyBundle);
      const legacyEnvelope = window.__syncMock.row;
      const legacyRoundTrip = await C.download();
      const legacyFormatStillWorks = !legacyEnvelope.zip &&
        JSON.stringify(legacyRoundTrip) === JSON.stringify(legacyBundle);

      const beforeFailedReadWrites = window.__syncMock.writes;
      window.__syncMock.readError = { message: 'network failure while reading portal_data' };
      let readFailure = '';
      try { await C.pullOrPush(); } catch (e) { readFailure = e.message; }
      const readFailureDidNotUpload = window.__syncMock.writes === beforeFailedReadWrites;
      const pendingAfterFailure = C.needsSync();
      window.__syncMock.readError = null;

      const beforeOversizeWrites = window.__syncMock.writes;
      const randomBytes = new Uint8Array(1050000);
      for (let i = 0; i < randomBytes.length; i += 65536) {
        window.crypto.getRandomValues(randomBytes.subarray(i, Math.min(i + 65536, randomBytes.length)));
      }
      const randomText = Array.from(randomBytes, b => String.fromCharCode(33 + (b % 90))).join('');
      let preflightFailure = '';
      try {
        await C.upload({ app: 'mcq-portal', saved: { blob: randomText }, history: [] });
      } catch (e) { preflightFailure = e.message; }
      const oversizeWasBlockedBeforeWrite = window.__syncMock.writes === beforeOversizeWrites;

      window.__syncMock.writeError = {
        message: 'new row violates check constraint "portal_data_data_check"',
      };
      let sizeFailure = '';
      try { await C.upload({ app: 'mcq-portal', saved: {}, history: [] }); }
      catch (e) { sizeFailure = e.message; }

      return {
        compatibleWrite, compressedStillReadable,
        roundTripMatches,
        legacyFormatStillWorks,
        readFailure,
        readFailureDidNotUpload,
        pendingAfterFailure,
        preflightFailure,
        oversizeWasBlockedBeforeWrite,
        sizeFailure,
        sizeErrorCode: C.syncErrorCode(new Error(sizeFailure)),
        sizeMessageArabic: /بيانات المزامنة تجاوزت الحد/.test(C.syncErrorMessage(new Error(sizeFailure))),
      };
    }""")

    common.check('new writes use the uncompressed legacy-compatible envelope', result['compatibleWrite'], result)
    common.check('new encrypted bundle decrypts to the original data', result['roundTripMatches'], result)
    common.check('existing compressed encrypted bundles remain readable', result['compressedStillReadable'], result)
    common.check('uncompressed legacy envelope format remains readable', result['legacyFormatStillWorks'], result)
    common.check('failed remote read is reported rather than treated as an empty account',
                 result['readFailure'] == 'network failure while reading portal_data', result)
    common.check('failed remote read never triggers an overwrite upload',
                 result['readFailureDidNotUpload'], result)
    common.check('failed sync remains marked pending', result['pendingAfterFailure'], result)
    common.check('oversize encrypted payload is blocked before the database write',
                 result['preflightFailure'] == 'sync-payload-too-large' and
                 result['oversizeWasBlockedBeforeWrite'], result)
    common.check('database size-constraint error maps to a stable sync error',
                 result['sizeFailure'] == 'sync-payload-too-large' and
                 result['sizeErrorCode'] == 'payload-too-large', result)
    common.check('oversize sync error has a clear Arabic message',
                 result['sizeMessageArabic'], result)
    common.check('sync hardening browser checks have no uncaught page errors',
                 not errors, errors)
finally:
    browser.close()

sys.exit(common.report())
