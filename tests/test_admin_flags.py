# tests/test_admin_flags.py
# Verification of Admin Question QA Flags Tool (Strictly restricted to @aboalhasan)
import os
import sys
import json
import time

sys.path.insert(0, os.path.dirname(__file__))
import common

pw = common.launch()
try:
    b, p, errs = common.new_page(pw)

    # -------------------------------------------------------------
    # 1. Admin Authorization Gate Tests
    # -------------------------------------------------------------
    # Guest user: isAdmin must be false
    p.evaluate("""() => {
        localStorage.clear();
    }""")
    is_admin = p.evaluate("() => window.PortalAdminFlags.isAdmin()")
    common.check('guest is not admin', is_admin is False)

    # Regular user: isAdmin must be false
    p.evaluate("""() => {
        localStorage.setItem('portal_account_v1', JSON.stringify({
            handle: 'student123',
            name: 'طالب مجتهد'
        }));
    }""")
    is_admin = p.evaluate("() => window.PortalAdminFlags.isAdmin()")
    common.check('regular student is not admin', is_admin is False)

    # Admin user: aboalhasan must be true (case-insensitive)
    p.evaluate("""() => {
        localStorage.setItem('portal_account_v1', JSON.stringify({
            handle: 'aboalhasan',
            name: 'ابو الحسن'
        }));
    }""")
    is_admin = p.evaluate("() => window.PortalAdminFlags.isAdmin()")
    common.check('aboalhasan is admin', is_admin is True)

    p.evaluate("""() => {
        localStorage.setItem('portal_account_v1', JSON.stringify({
            handle: 'AboAlHasan',
            name: 'ابو الحسن'
        }));
    }""")
    is_admin = p.evaluate("() => window.PortalAdminFlags.isAdmin()")
    common.check('handle check is case-insensitive', is_admin is True)

    # -------------------------------------------------------------
    # 2. PortalAdminFlags Engine CRUD & Export
    # -------------------------------------------------------------
    crud_res = p.evaluate("""() => {
        window.PortalAdminFlags.clearAll();
        const initialCount = window.PortalAdminFlags.count();

        // set flag
        window.PortalAdminFlags.setFlag('sub1::ch1::q1', {
            subjectId: 'sub1',
            quizId: 'ch1',
            qid: 'q1',
            stem: 'سؤال تجريبي',
            tag: 'wrong_answer',
            tagLabel: 'إجابة غير صحيحة',
            note: 'الجواب الصحيح هو د'
        });

        const countAfterSet = window.PortalAdminFlags.count();
        const stored = window.PortalAdminFlags.getFlag('sub1::ch1::q1');
        const exportData = window.PortalAdminFlags.exportPayload();

        // remove flag
        window.PortalAdminFlags.removeFlag('sub1::ch1::q1');
        const countAfterRemove = window.PortalAdminFlags.count();

        return {
            initialCount: initialCount,
            countAfterSet: countAfterSet,
            storedTag: stored ? stored.tag : null,
            storedNote: stored ? stored.note : null,
            exportCount: exportData.totalCount,
            exportFlagsLen: exportData.flags.length,
            countAfterRemove: countAfterRemove
        };
    }""")

    common.check('initial count is 0', crud_res['initialCount'] == 0)
    common.check('count after set is 1', crud_res['countAfterSet'] == 1)
    common.check('stored tag matches', crud_res['storedTag'] == 'wrong_answer')
    common.check('stored note matches', crud_res['storedNote'] == 'الجواب الصحيح هو د')
    common.check('export payload has 1 item', crud_res['exportCount'] == 1 and crud_res['exportFlagsLen'] == 1)
    common.check('count after remove is 0', crud_res['countAfterRemove'] == 0)
    p.evaluate("() => localStorage.removeItem('portal_flags_pending_v1')")

    central = p.evaluate("""async () => {
        const C = window.PortalCloud;
        const originalRpc = C.adminFlagRpc;
        const calls = [];
        localStorage.setItem('portal_account_v1', JSON.stringify({
            id: 'owner-test-id', handle: 'aboalhasan', name: 'Owner'
        }));
        localStorage.setItem('portal_pin_v1', '1234');
        C.adminFlagRpc = async (action, report) => {
            calls.push({action, key: report && report.key});
            return true;
        };
        try {
            await window.PortalAdminFlags.syncPending();
            window.PortalAdminFlags.setFlag('central::q1', { tag: 'options', note: 'ملاحظة مركزية' });
            const personalBundleHasFlags = Object.prototype.hasOwnProperty.call(C.buildLocalBundle(), 'flags');
            await window.PortalAdminFlags.syncPending();
            window.PortalAdminFlags.removeFlag('central::q1');
            await window.PortalAdminFlags.syncPending();
            window.PortalAdminFlags.setFlag('central::q2', { tag: 'wording', note: 'ملاحظة ثانية' });
            await window.PortalAdminFlags.syncPending();
            window.PortalAdminFlags.clearAll();
            await window.PortalAdminFlags.syncPending();
            const localCountAfterClear = window.PortalAdminFlags.count();
            window.PortalAdminFlags.clearAll();
            await window.PortalAdminFlags.syncPending();

            C.adminFlagRpc = async () => { throw new Error('temporary-network-failure'); };
            window.PortalAdminFlags.setFlag('central::q3', { tag: 'wording', note: 'تبقى محليًا عند فشل الشبكة' });
            try { await window.PortalAdminFlags.syncPending(); } catch (e) {}
            const pendingAfterFailure = window.PortalAdminFlags.pendingCount();
            C.adminFlagRpc = async (action, report) => {
                calls.push({action, key: report && report.key});
                return true;
            };
            await window.PortalAdminFlags.syncPending();
            const oldLegacy = {
                key: '04_Advanced_Software_Eng|Quiz_Ch01_S01_Source_MCQs|q3',
                subjectId: '04_Advanced_Software_Eng', subjectTitle: 'Software Engineering',
                chapterNo: 1, quizId: 'Quiz_Ch01_S01_Source_MCQs', qid: 'q3',
                stem: 'Old report', tag: 'options', note: 'already cleared',
                updatedAt: Date.now() - 60000
            };
            const remoteLegacy = {
                key: '04_Advanced_Software_Eng|Quiz_Ch01_S01_Source_MCQs|q4',
                subjectId: '04_Advanced_Software_Eng', subjectTitle: 'Software Engineering',
                chapterNo: 1, quizId: 'Quiz_Ch01_S01_Source_MCQs', qid: 'q4',
                stem: 'Remote report', tag: 'wording', note: 'migrate from old bundle',
                updatedAt: Date.now() + 5000
            };
            const localLegacy = {
                key: '04_Advanced_Software_Eng|Quiz_Ch01_S01_Source_MCQs|q5',
                subjectId: '04_Advanced_Software_Eng', subjectTitle: 'Software Engineering',
                chapterNo: 1, quizId: 'Quiz_Ch01_S01_Source_MCQs', qid: 'q5',
                stem: 'Local report', tag: 'explanation', note: 'migrate from local cache',
                updatedAt: Date.now() + 5000
            };
            const malformedLegacy = {
                ...localLegacy,
                key: '04_Advanced_Software_Eng|Quiz_Ch01_S01_Source_MCQs|other'
            };
            localStorage.setItem('portal_flags_v1', JSON.stringify({[localLegacy.key]: localLegacy}));
            const migrated = window.PortalAdminFlags.migrateLegacyFlags({
                [oldLegacy.key]: oldLegacy,
                [remoteLegacy.key]: remoteLegacy,
                malformed: malformedLegacy
            });
            await window.PortalAdminFlags.syncPending();
            const staleRemote = {
                ...remoteLegacy,
                note: 'stale older copy',
                updatedAt: remoteLegacy.updatedAt - 10
            };
            const staleMigration = window.PortalAdminFlags.migrateLegacyFlags({
                [staleRemote.key]: staleRemote
            });
            const migratedAgain = window.PortalAdminFlags.migrateLegacyFlags({
                [oldLegacy.key]: oldLegacy,
                [remoteLegacy.key]: remoteLegacy
            });
            return {
                calls,
                pending: window.PortalAdminFlags.pendingCount(),
                localCount: window.PortalAdminFlags.count(),
                localCountAfterClear,
                pendingAfterFailure,
                migrated,
                staleMigration,
                migratedAgain,
                personalBundleHasFlags,
            };
        } finally {
            C.adminFlagRpc = originalRpc;
            localStorage.removeItem('portal_pin_v1');
        }
    }""")
    common.check('central flag queue sends upsert, delete, and clear RPC actions',
                 [row['action'] for row in central['calls']] ==
                 ['upsert', 'delete', 'upsert', 'clear', 'clear', 'upsert', 'import', 'import'],
                 central)
    common.check('central flag queue drains after successful RPCs',
                 central['pending'] == 0 and central['localCountAfterClear'] == 0 and
                 central['localCount'] == 1, central)
    common.check('a failed central write remains queued until the next successful sync',
                 central['pendingAfterFailure'] == 1 and central['pending'] == 0, central)
    common.check('legacy local and bundle reports migrate once without resurrecting cleared reports',
                 central['migrated'] == 2 and central['migratedAgain'] == 0 and
                 central['staleMigration'] == 0, central)
    common.check('reports are excluded from the personal account bundle',
                 central['personalBundleHasFlags'] is False, central)

    # -------------------------------------------------------------
    # 3. In-Quiz UI: Hidden for non-admin vs Visible for aboalhasan
    # -------------------------------------------------------------
    subs = common.subjects(p)
    sid, qid = subs[0]['id'], subs[0]['chapters'][0]

    # First test as guest/non-admin
    p.evaluate("""() => {
        if (window.__portal && window.__portal.S) window.__portal.S.session = null;
        localStorage.clear();
        sessionStorage.clear();
        localStorage.setItem('portal_account_v1', JSON.stringify({
            id: 'test-student-id',
            handle: 'student_tester',
            name: 'طالب'
        }));
        location.hash = '#/';
    }""")
    p.wait_for_timeout(300)
    p.evaluate("(h) => { location.hash = h; }", '#/quiz/%s/%s' % (sid, qid))
    p.wait_for_timeout(400)
    if p.locator('#btn-start-quiz').is_visible():
        p.click('#btn-start-quiz')
    p.wait_for_selector('#question-card', timeout=7000)

    is_flag_btn_hidden = p.evaluate("""() => {
        const btn = document.getElementById('btn-flag-question');
        return !btn || btn.classList.contains('hidden');
    }""")
    common.check('flag button is hidden for non-admin', is_flag_btn_hidden is True)

    # Exit quiz back to home
    p.click('#btn-exit')
    p.wait_for_selector('#leave-go', timeout=3000)
    p.click('#leave-go')
    p.wait_for_timeout(300)

    # Now test as aboalhasan
    p.evaluate("""() => {
        if (window.__portal && window.__portal.S) {
            window.__portal.S.session = null;
        }
        localStorage.clear();
        sessionStorage.clear();
        localStorage.setItem('portal_account_v1', JSON.stringify({
            id: 'uid-aboalhasan',
            handle: 'aboalhasan',
            name: 'ابو الحسن'
        }));
        location.hash = '#/';
    }""")
    p.wait_for_timeout(300)
    p.evaluate("(h) => { location.hash = h; }", '#/quiz/%s/%s' % (sid, qid))
    p.wait_for_timeout(400)
    if p.locator('#btn-start-quiz').is_visible():
        p.click('#btn-start-quiz')
    p.wait_for_selector('#question-card', timeout=7000)

    is_flag_btn_visible = p.evaluate("""() => {
        const btn = document.getElementById('btn-flag-question');
        return btn && !btn.classList.contains('hidden');
    }""")
    common.check('flag button is visible for aboalhasan', is_flag_btn_visible is True)

    # -------------------------------------------------------------
    # 4. Timer Pause on Flag Modal Open & Resume on Save
    # -------------------------------------------------------------
    time_state_1 = p.evaluate("""() => {
        const ses = window.__portal ? window.__portal.S.session : null;
        return { isPaused: !!(ses && ses.pauseStart) };
    }""")
    common.check('quiz session timer is running before modal open', time_state_1['isPaused'] is False)

    # Click flag button
    p.click('#btn-flag-question')
    p.wait_for_selector('#flag-modal:not(.hidden)', timeout=5000)

    time_state_2 = p.evaluate("""() => {
        const ses = window.__portal ? window.__portal.S.session : null;
        return { isPaused: !!(ses && ses.pauseStart) };
    }""")
    common.check('quiz session timer is paused when modal opens', time_state_2['isPaused'] is True)

    # Select tag and fill note
    p.click('#flag-tags-grid button[data-tag="options"]')
    p.fill('#flag-note-input', 'الخيار ج يحتاج تعديل صياغة')
    p.click('#btn-save-flag')

    p.wait_for_selector('#flag-modal', state='hidden', timeout=5000)

    time_state_3 = p.evaluate("""() => {
        const ses = window.__portal ? window.__portal.S.session : null;
        const btn = document.getElementById('btn-flag-question');
        return {
            isPaused: !!(ses && ses.pauseStart),
            isFlaggedClass: btn && btn.classList.contains('is-flagged'),
            flagsCount: window.PortalAdminFlags.count()
        };
    }""")
    common.check('quiz session timer resumes after saving flag', time_state_3['isPaused'] is False)
    common.check('flag button has is-flagged class', time_state_3['isFlaggedClass'] is True)
    common.check('flags count is 1', time_state_3['flagsCount'] == 1)

    # Cleanly exit the quiz before navigating to account
    p.click('#btn-exit')
    p.wait_for_selector('#leave-go', timeout=3000)
    p.click('#leave-go')
    p.wait_for_timeout(300)

    # -------------------------------------------------------------
    # 5. Account Profile View: Admin Export & Count Badge
    # -------------------------------------------------------------
    # Navigate to account profile
    p.evaluate("(h) => { location.hash = h; }", '#/account')
    p.wait_for_selector('#account-view', timeout=7000)

    export_btn_state = p.evaluate("""() => {
        const btn = document.getElementById('account-export-flags');
        const badge = document.getElementById('admin-flags-count');
        return {
            visible: btn && !btn.classList.contains('hidden'),
            countText: badge ? badge.textContent.trim() : ''
        };
    }""")
    common.check('export flags button is visible for aboalhasan', export_btn_state['visible'] is True)
    common.check('export flags count badge shows 1', export_btn_state['countText'] == '1')

    # Now verify it is hidden when not admin
    p.evaluate("""() => {
        localStorage.setItem('portal_account_v1', JSON.stringify({
            id: 'uid-regular',
            handle: 'regular_user',
            name: 'طالب'
        }));
        location.hash = '#/';
    }""")
    p.wait_for_timeout(300)
    p.evaluate("(h) => { location.hash = h; }", '#/account')
    p.wait_for_selector('#account-view', timeout=7000)

    non_admin_export_state = p.evaluate("""() => {
        const btn = document.getElementById('account-export-flags');
        return !btn || btn.classList.contains('hidden');
    }""")
    common.check('export flags button is hidden for regular user', non_admin_export_state is True)

    # -------------------------------------------------------------
    # 6. Cloud Bundle Merging
    # -------------------------------------------------------------
    merge_res = p.evaluate("""() => {
        const bundleA = {
            app: 'mcq-portal',
            version: 2,
            updatedAt: 1000,
            flags: {
                'k1': { tag: 'wrong_answer', note: 'ملاحظة أ', updatedAt: 1000 }
            }
        };
        const bundleB = {
            app: 'mcq-portal',
            version: 2,
            updatedAt: 2000,
            flags: {
                'k1': { tag: 'options', note: 'ملاحظة محدثة', updatedAt: 2000 },
                'k2': { tag: 'wording', note: 'سؤال ثاني', updatedAt: 1500 }
            }
        };
        const merged = window.PortalCloud.mergeBundles(bundleA, bundleB);
        return { hasFlags: Object.prototype.hasOwnProperty.call(merged, 'flags') };
    }""")
    common.check('legacy flags are not reintroduced by personal bundle merging',
                 merge_res['hasFlags'] is False, merge_res)

    print("ALL ADMIN FLAGS TESTS PASSED")

finally:
    pw.stop()
