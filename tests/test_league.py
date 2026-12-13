"""League: board, podium, visibility, dated archive navigation and boundaries."""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common
from common import suite, check

suite('league')

def install_archive_mock(page, rows_by_week):
    """Keep each fixture's week_id intact and expose a deterministic first week."""
    page.evaluate("""(weeks) => {
      const current = PortalLeague.weekStart(Date.now());
        const rows = Object.values(weeks).flat();
        const client = {from(table) {
          const filters = [];
          let selected = '';
          const resolveRows = () => rows.filter(r => filters.every(([k,v]) => String(r[k]) === v));
        const q = {select(columns){selected=columns;return q}, eq(k,v){filters.push([k,String(v)]);return q},
          neq(){return q}, order(){return q}, limit(){return q},
          maybeSingle(){return Promise.resolve({data:resolveRows()[0] || null,error:null})},
          then(resolve,reject) {
            let result = [];
            if (table === 'league_xp') {
              const isFirstLookup = selected === 'week_id' && filters.some(([k]) => k === 'hidden');
              result = isFirstLookup
                ? [{week_id:rows.filter(r => r.hidden === false).map(r => r.week_id).sort()[0]}]
                : resolveRows();
            }
            return Promise.resolve({data:result,error:null}).then(resolve,reject);
          },
          upsert(row) {
            const i = rows.findIndex(r => r.user_id === row.user_id && r.week_id === row.week_id);
            if (i >= 0) rows[i] = {...rows[i], ...row}; else rows.push(row);
            return Promise.resolve({error:null});
          }};
        return q;
      }};
      PortalLeague._setClient(client);
      window.__archiveRows = rows;
      window.__archiveWeeks = {current, first:PortalLeague.shiftWeek(current,-12),
        empty:PortalLeague.shiftWeek(current,-2)};
    }""", rows_by_week)


def run():
    pw = common.launch()
    browser, page, errors = common.new_page(
        pw, tour_done=True,
        telegram={'id': 7777, 'first_name': 'ليلى', 'username': 'layla'})
    try:
        # the fake client goes in before the first navigation: a slow real
        # request must never win a race against it
        # Twelve real calendar weeks, spanning month boundaries, with a
        # deliberately empty second-prior week. Never use install_mock here:
        # it rewrites every row's week_id to this week.
        fixture = page.evaluate("""() => {
          const L = window.PortalLeague, current = L.weekStart(Date.now());
          const make = (week, count, xp) => Array.from({length:count}, (_,i) => ({
            week_id:week, user_id:i===3?'tg:7777':'tg:'+String(4100+i),
            name:i===3?'ليلى':['ريم','سارة','نورة','مها','جود','هيا'][i] || 'لاعب '+i,
            username:'', avatar:'', hidden:false, xp:Math.max(1,xp-i*13),
            answered:Math.max(4,90-i*8), per_subject:{}
          }));
          const out = {};
          for (let n=0;n<=12;n++) {
            const id=L.shiftWeek(current,-n);
            out[id]=n===2?[]:make(id,n===0?6:(n===1?2:4),n===0?80:(n===1?12:64-n));
          }
          return out;
        }""")
        install_archive_mock(page, fixture)
        page.evaluate('() => { location.hash = "#/league"; }')
        page.wait_for_timeout(1500)

        # ---- a full board: podium for the top three, table for the rest
        page.wait_for_function("""() => {
          const box = document.querySelector('#league-board');
          const empty = document.querySelector('#league-empty-state');
          return (box && box.childElementCount > 0)
            || (empty && !empty.classList.contains('hidden'));
        }""", timeout=15000)
        page.wait_for_timeout(400)
        check('podium shows three slots', page.locator('.podium-slot').count() == 3,
              page.locator('.podium-slot').count())
        check('the leader wears the crown', page.locator('.podium-slot.p1 .podium-crown').count() == 1)
        check('ranks four and below are a table', page.locator('.league-row').count() == 3,
              page.locator('.league-row').count())
        check('the table starts at rank 4',
              (page.locator('.league-row').first.locator('.league-rank').text_content() or '').strip() == '4')
        check('accuracy is shown for the general board',
              page.locator('.league-row-acc').count() > 0)

        # ---- my card: rank, answers, accuracy, gap to the rank above
        mine = common.text_of(page, '.league-me-sub')
        check('my card shows my rank', 'المركز' in mine, mine)
        check('my card shows the gap to the next rank',
              'باقي' in common.text_of(page, '.league-me-gap'))

        # ---- visibility: one switch hides me from the board
        page.locator('#league-vis-toggle').uncheck()
        page.wait_for_timeout(900)
        check('hiding removes me from the board', page.locator('.podium-slot.is-me').count() == 0)
        check('my card confirms I am hidden', 'مخفي' in common.text_of(page, '.league-me-sub'))
        # re-show via a true pointer click (check()/uncheck() hang on Playwright's
        # same-document navigation tracking after hash routing; the handler is identical)
        toggle_box = page.locator('#league-vis-toggle').bounding_box()
        check('the visibility switch is on screen', toggle_box is not None)
        if toggle_box:
            page.mouse.click(toggle_box['x'] + toggle_box['width'] / 2,
                             toggle_box['y'] + toggle_box['height'] / 2)
        page.wait_for_timeout(900)
        back = page.locator('.podium-slot.is-me').count() + page.locator('.league-row.is-me').count()
        check('showing again restores me', back == 1, back)

        # ---- per-subject scope re-ranks locally, without a single request
        subs = common.subjects(page)
        page.evaluate("""(subjectId) => {
          window.__archiveRows.filter(r => r.week_id === window.__archiveWeeks.current)
            .forEach((r,i) => { r.per_subject = {[subjectId]: {xp:Math.max(0,90-i*20),n:2,title:'t'}}; });
          const S=window.__portal.S; S.leagueRows=null; S.leagueStamp=0;
          window.getLeagueUI().renderLeague();
        }""", subs[0]['id'])
        page.wait_for_timeout(1000)
        calls = []
        page.on('request', lambda r: calls.append(r.url) if 'supabase' in r.url else None)
        chips = page.locator('#league-subject-bar .filter-chip')
        if chips.count() > 1:
            chips.nth(1).click()
            page.wait_for_timeout(200)
            chips.nth(0).click()
            page.wait_for_timeout(200)
        check('scope switching sends no requests', len(calls) == 0, len(calls))

        # ---- small boards do not pretend to be a podium
        # A genuine two-human archive week must remain a table, not a fake podium.
        previous_id = page.evaluate("() => window.PortalLeague.shiftWeek(window.__archiveWeeks.current,-1)")
        page.locator('#league-week-bar button[data-week="prev"]').click()
        page.wait_for_function("(id) => window.__portal.S.leagueWeek === id", arg=previous_id)
        check('two-player past week has no podium', page.locator('.podium-slot').count() == 0)
        check('two-player past week remains a two-row table', page.locator('.league-row').count() == 2,
              page.locator('.league-row').count())
        page.locator('#league-week-bar button[data-week="current"]').click()
        page.wait_for_function("() => (window.__portal.S.leagueWeek || 'current') === 'current'")

        # ---- avatars: photo when there is one, silhouette otherwise
        check('default avatar silhouette is used',
              page.locator('.menu-avatar.avatar-default').count() > 0)

        # ---- archive controls and date-accurate navigation
        check('older/newer arrows and separate current return exist',
              page.locator('#league-week-bar button[data-week="prev"]').count() == 1
              and page.locator('#league-week-bar button[data-week="next"]').count() == 1
              and page.locator('#league-week-bar button[data-week="current"]').count() == 1)
        current_id = page.evaluate("() => window.__archiveWeeks.current")
        previous_id = page.evaluate("() => window.PortalLeague.shiftWeek(window.__archiveWeeks.current,-1)")
        page.locator('#league-week-bar button[data-week="prev"]').click()
        page.wait_for_function("(id) => window.__portal.S.leagueWeek === id", arg=previous_id)
        check('older arrow selects prior calendar Monday',
              page.evaluate("() => window.__portal.S.leagueWeek") == previous_id)
        check('archive title shows the selected date range and year',
              page.locator('#league-week-title').inner_text().strip() != ''
              and previous_id[:4] in page.locator('#league-week-title').inner_text())
        expected_range = page.evaluate("""(id) => {
          const start=new Date(id+'T00:00:00'), end=new Date(start); end.setDate(end.getDate()+6);
          const day=new Intl.DateTimeFormat('ar',{day:'numeric'});
          const month=new Intl.DateTimeFormat('ar',{month:'long'});
          const year=new Intl.DateTimeFormat('ar',{year:'numeric'});
          const range=start.getMonth()===end.getMonth()
            ? day.format(start)+' – '+day.format(end)+' '+month.format(start)
            : day.format(start)+' '+month.format(start)+' – '+day.format(end)+' '+month.format(end);
          return range+' '+year.format(end);
        }""", previous_id)
        check('date label matches the selected Monday-to-Sunday range',
              page.locator('#league-week-title').inner_text().strip() == expected_range,
              page.locator('#league-week-title').inner_text().strip())
        check('archive status is concluded',
              'انتهى الأسبوع' in page.locator('#league-week-status').inner_text(),
              page.locator('#league-week-status').inner_text())

        page.locator('#league-week-picker').click()
        page.wait_for_function("() => !document.querySelector('#league-week-dialog').classList.contains('hidden')")
        options = page.locator('#league-week-dialog .league-week-option')
        check('picker includes every week down to the earliest', options.count() == 13, options.count())
        check('picker groups dates by ending month',
              page.locator('#league-week-dialog .league-week-month').count() >= 3)
        empty_id = page.evaluate("() => window.__archiveWeeks.empty")
        page.locator('#league-week-dialog .league-week-option[data-week-id="%s"]' % empty_id).click()
        page.wait_for_function("(id) => window.__portal.S.leagueWeek === id", arg=empty_id)
        check('an empty archived week has its empty-state message',
              not page.locator('#league-empty-state').evaluate("(e) => e.classList.contains('hidden')")
              and 'لا توجد بيانات لهذا الأسبوع' in page.locator('#league-empty-state').inner_text())
        check('empty week does not inherit standings',
              page.locator('.podium-slot, .league-row').count() == 0)

        first_id = page.evaluate("() => window.__archiveWeeks.first")
        page.locator('#league-week-picker').click()
        page.locator('#league-week-dialog .league-week-option[data-week-id="%s"]' % first_id).click()
        page.wait_for_function("(id) => window.__portal.S.leagueWeek === id", arg=first_id)
        prev = page.locator('#league-week-bar button[data-week="prev"]')
        check('older arrow disables at earliest week', prev.is_disabled())
        prev.evaluate("(e) => e.click()")
        page.wait_for_timeout(100)
        check('earliest week cannot be crossed',
              page.evaluate("() => window.__portal.S.leagueWeek") == first_id)
        page.locator('#league-week-bar button[data-week="next"]').click()
        expected_newer = page.evaluate("(id) => window.PortalLeague.shiftWeek(id,1)", first_id)
        page.wait_for_function("(id) => window.__portal.S.leagueWeek === id", arg=expected_newer)
        check('newer arrow advances exactly one calendar week',
              page.evaluate("() => window.__portal.S.leagueWeek") == expected_newer)
        page.locator('#league-week-bar button[data-week="current"]').click()
        page.wait_for_function("() => (window.__portal.S.leagueWeek || 'current') === 'current'")
        check('return control restores current and hides itself',
              page.locator('#league-week-bar button[data-week="current"]').is_hidden()
              and page.evaluate("() => window.__portal.S.leagueWeek") == 'current')
        check('newer arrow disables on the current week',
              page.locator('#league-week-bar button[data-week="next"]').is_disabled())
        page.locator('#league-week-picker').click()
        selected = page.locator('#league-week-dialog .league-week-option[aria-pressed="true"]')
        check('picker marks current week selected',
              selected.count() == 1 and selected.get_attribute('data-week-id') == current_id)
        selected.click()
        page.wait_for_function("() => document.querySelector('#league-week-dialog').classList.contains('hidden')")
        page.evaluate("() => { window.__archiveFirstWeek = window.__portal.S.leagueFirstWeek; window.__portal.S.leagueFirstWeek = null; }")
        page.locator('#league-week-picker').click()
        page.wait_for_function("() => !document.querySelector('.league-week-picker-message').classList.contains('hidden')")
        check('picker explains when there are no public archive weeks',
              'لا توجد أسابيع متاحة بعد' in page.locator('.league-week-picker-message').inner_text()
              and page.locator('#league-week-dialog .league-week-option').count() == 0)
        page.keyboard.press('Escape')
        page.evaluate("() => { window.__portal.S.leagueFirstWeek = window.__archiveFirstWeek; }")

        # ---- mode switcher: weekly vs all-time
        check('mode switcher exists', page.locator('#league-mode-bar button').count() == 2)
        page.locator('#league-mode-bar button[data-mode="alltime"]').click()
        page.wait_for_timeout(400)
        check('all-time button becomes active',
              'active' in (page.locator('#league-mode-bar button[data-mode="alltime"]').get_attribute('class') or ''))
        check('week stepper is hidden in all-time mode',
              not page.locator('#league-week-bar').is_visible())
        page.locator('#league-mode-bar button[data-mode="weekly"]').click()
        page.wait_for_timeout(400)
        check('weekly mode restores week stepper',
              page.locator('#league-week-bar').is_visible())

        check('no runtime errors', not errors, errors[:2])
    finally:
        browser.close()
    return common.report()


if __name__ == '__main__':
    sys.exit(run())
