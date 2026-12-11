import sys
import common

common.suite('logout sync guard')
pw = common.launch()
browser, page, errors = common.new_page(pw, tour_done=True, telegram=None)
try:
    result = page.evaluate("""async () => {
      const C = window.PortalCloud;
      localStorage.setItem('portal_account_v1', JSON.stringify({
        id: 'logout-test', handle: 'logout_test', name: 'Test'
      }));
      localStorage.setItem('portal_pin_v1', '1234');
      localStorage.setItem('portal_saved_v1', JSON.stringify({q: {savedAt: 1}}));
      const originalConfirm = window.confirm;
      const originalSync = C.pullOrPush;
      const originalNeedsSync = C.needsSync;
      window.confirm = () => true;
      const click = async () => {
        document.getElementById('account-logout').click();
        await new Promise(resolve => setTimeout(resolve, 50));
      };
      const intact = () => !!C.account() && !!localStorage.getItem('portal_pin_v1') &&
        !!JSON.parse(localStorage.getItem('portal_saved_v1') || '{}').q;
      try {
        C.pullOrPush = async () => { throw new Error('network'); };
        await click();
        const afterFailure = intact();
        C.pullOrPush = async () => ({action: 'needs-pin'});
        C.needsSync = () => false;
        await click();
        const afterLocked = intact();
        C.pullOrPush = async () => ({action: 'merged-uploaded'});
        C.needsSync = () => true;
        await click();
        const afterPending = intact();
        localStorage.removeItem('portal_pin_v1');
        await click();
        const afterMissingPin = !!C.account() &&
          !!JSON.parse(localStorage.getItem('portal_saved_v1') || '{}').q;
        localStorage.setItem('portal_pin_v1', '1234');
        C.needsSync = () => false;
        await click();
        const successCleared = !C.account() && !localStorage.getItem('portal_pin_v1') &&
          !localStorage.getItem('portal_saved_v1');
        return {afterFailure, afterLocked, afterPending, afterMissingPin, successCleared};
      } finally {
        window.confirm = originalConfirm;
        C.pullOrPush = originalSync;
        C.needsSync = originalNeedsSync;
      }
    }""")
    for name, ok in result.items():
        common.check(name, ok, result)
    common.check('no uncaught browser errors', not errors, errors)
finally:
    browser.close()
    pw.stop()
sys.exit(common.report())
