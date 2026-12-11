"""Same-origin saved-store races across current and legacy tabs."""
import os
import sys

import common

common.suite('sync multitab')
pw = common.launch()
launch_kw = {'executable_path': common.EXE} if os.path.exists(common.EXE) else {}
browser = pw.chromium.launch(headless=True, **launch_kw)


def new_context(seed=''):
    ctx = browser.new_context(viewport=common.VP, is_mobile=True, has_touch=True,
                              service_workers='block')
    ctx.add_init_script(
        "localStorage.setItem('portal_tour_done','1');"
        "localStorage.setItem('portal_quiz_hint','1');" + seed
    )
    if common.BASE.startswith(('http://127.0.0.1:', 'http://localhost:')):
        ctx.route('**/rest/v1/rpc/content_manifest', lambda route: route.abort())
    return ctx


def open_app(ctx):
    page = ctx.new_page()
    page.goto(common.APP, wait_until='domcontentloaded')
    page.wait_for_function('() => !!window.PortalSavedStore', timeout=35000)
    page.wait_for_function(
        '() => window.__portal && window.__portal.S && window.__portal.S.index '
        '&& Object.keys(window.__portal.S.banks || {}).length > 0',
        timeout=35000)
    return page


errors = []
try:
    # Both tabs hydrate before either writes. The second toggle must use the
    # record committed by the first tab, not its own stale in-memory snapshot.
    ctx = new_context()
    try:
        first = open_app(ctx)
        second = open_app(ctx)
        first.on('pageerror', lambda e: errors.append('new-1: ' + str(e).split('\n')[0]))
        second.on('pageerror', lambda e: errors.append('new-2: ' + str(e).split('\n')[0]))
        snapshots = [
            first.evaluate('async () => Object.keys((await PortalSavedStore.load()).saved)'),
            second.evaluate('async () => Object.keys((await PortalSavedStore.load()).saved)'),
        ]
        first.evaluate(
            "() => PortalSavedStore.toggle('from_tab_a', "
            "{savedAt: 10, snapshot: {id: 'a'}})")
        second.evaluate(
            "() => PortalSavedStore.toggle('from_tab_b', "
            "{savedAt: 11, snapshot: {id: 'b'}})")
        first_updated = True
        try:
            first.wait_for_function(
                "() => !!PortalSavedStore.snapshot().saved.from_tab_b", timeout=5000)
        except Exception:
            first_updated = False
        second.reload(wait_until='domcontentloaded')
        second.wait_for_function('() => !!window.PortalSavedStore', timeout=35000)
        persisted = second.evaluate(
            "async () => Object.keys((await PortalSavedStore.load()).saved).sort()")
        common.check('both new tabs loaded before either write',
                     snapshots == [[], []], snapshots)
        common.check('other new tabs observe a committed write',
                     first_updated, first.evaluate('() => PortalSavedStore.snapshot()'))
        common.check('concurrent current-tab writes both persist',
                     persisted == ['from_tab_a', 'from_tab_b'], persisted)
    finally:
        ctx.close()

    # A legacy tab keeps its in-memory localStorage snapshot. Its later write
    # may omit data saved by the new tab; the new tab must ingest the storage
    # events, preserve newer data, and apply an explicit old-client tombstone.
    seed = """
      localStorage.setItem('portal_saved_v1', JSON.stringify({
        shared: {savedAt: 100, snapshot: {id: 'shared'}}
      }));
      localStorage.setItem('portal_saved_removed_v1', JSON.stringify({}));
    """
    ctx = new_context(seed)
    try:
        legacy = ctx.new_page()
        legacy.route(
            '**/legacy-harness.html',
            lambda route: route.fulfill(
                status=200,
                content_type='text/html',
                body="""<!doctype html><script>
                  window.legacySaved = JSON.parse(localStorage.getItem('portal_saved_v1') || '{}');
                  window.legacyRemoved = JSON.parse(localStorage.getItem('portal_saved_removed_v1') || '{}');
                  window.legacySave = (key, item) => {
                    legacySaved[key] = item;
                    localStorage.setItem('portal_saved_v1', JSON.stringify(legacySaved));
                    localStorage.setItem('portal_data_touched_v1', String(Date.now()));
                  };
                  window.legacyRemove = (key) => {
                    delete legacySaved[key];
                    legacyRemoved[key] = Date.now();
                    localStorage.setItem('portal_saved_v1', JSON.stringify(legacySaved));
                    localStorage.setItem('portal_saved_removed_v1', JSON.stringify(legacyRemoved));
                    localStorage.setItem('portal_data_touched_v1', String(Date.now()));
                  };
                </script>"""
            ))
        legacy.goto(common.BASE + '/legacy-harness.html', wait_until='domcontentloaded')
        modern = open_app(ctx)
        modern.on('pageerror', lambda e: errors.append('modern: ' + str(e).split('\n')[0]))
        legacy_start = legacy.evaluate(
            "() => ({shared: !!legacySaved.shared, newKey: !!legacySaved.from_new_tab})")
        modern.evaluate(
            "() => PortalSavedStore.toggle('from_new_tab', "
            "{savedAt: 200, snapshot: {id: 'new'}})")
        legacy.evaluate(
            "() => { legacySave('from_legacy_tab', "
            "{savedAt: 300, snapshot: {id: 'legacy'}}); legacyRemove('shared'); }")

        ingested = True
        try:
            modern.wait_for_function("""() => {
              const saved = PortalSavedStore.snapshot().saved || {};
              const removed = PortalSavedStore.snapshot().removed || {};
              return !!saved.from_legacy_tab && !saved.shared && !!removed.shared;
            }""", timeout=5000)
        except Exception:
            ingested = False

        modern.evaluate(
            "() => PortalSavedStore.toggle('later_new_write', "
            "{savedAt: 400, snapshot: {id: 'later'}})")
        modern.reload(wait_until='domcontentloaded')
        modern.wait_for_function('() => !!window.PortalSavedStore', timeout=35000)
        final = modern.evaluate("""async () => {
          const state = await PortalSavedStore.load();
          return {
            saved: Object.keys(state.saved || {}).sort(),
            removedShared: !!(state.removed || {}).shared,
          };
        }""")
        common.check('legacy tab started with a stale local snapshot',
                     legacy_start == {'shared': True, 'newKey': False}, legacy_start)
        common.check('new tab ingests a legacy save and tombstone',
                     ingested, final)
        common.check('legacy changes survive a later new-tab write and reload',
                     final == {
                         'saved': ['from_legacy_tab', 'from_new_tab', 'later_new_write'],
                         'removedShared': True,
                     }, final)
    finally:
        ctx.close()

    common.check('same-origin multi-tab checks have no uncaught page errors',
                 not errors, errors)
finally:
    browser.close()
    pw.stop()

sys.exit(common.report())
