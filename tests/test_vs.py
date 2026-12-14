"""1v1 Real-Time Competitive Mode (VS Mode): deterministic seeding, speed scoring, room RPCs."""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
import common
from common import suite, check

suite('vs_mode')


def run():
    pw = common.launch()
    browser, page, errors = common.new_page(pw, tour_done=True)
    try:
        page.wait_for_function('() => !!window.PortalVS', timeout=20000)
        check('PortalVS is exposed on window', page.evaluate('() => !!window.PortalVS'))

        # 1. Deterministic Mulberry32 PRNG & Question Picking
        res_same_seed = page.evaluate("""() => {
          const vs = window.PortalVS;
          const questions = [
            { id: 1, text: 'Q1' }, { id: 2, text: 'Q2' }, { id: 3, text: 'Q3' },
            { id: 4, text: 'Q4' }, { id: 5, text: 'Q5' }, { id: 6, text: 'Q6' },
            { id: 7, text: 'Q7' }, { id: 8, text: 'Q8' }, { id: 9, text: 'Q9' },
            { id: 10, text: 'Q10' }
          ];
          const pick1 = vs.pickVsQuestions(questions, 777123, 5).map(q => q.id);
          const pick2 = vs.pickVsQuestions(questions, 777123, 5).map(q => q.id);
          const pickDiff = vs.pickVsQuestions(questions, 999456, 5).map(q => q.id);
          return {
            equal: JSON.stringify(pick1) === JSON.stringify(pick2),
            pick1: pick1,
            different: JSON.stringify(pick1) !== JSON.stringify(pickDiff)
          };
        }""")
        check('same seed produces identical question selection', res_same_seed['equal'], res_same_seed['pick1'])
        check('different seed produces different selection', res_same_seed['different'])

        # 2. Speed-based Scoring Formula
        scores = page.evaluate("""() => {
          const vs = window.PortalVS;
          return {
            wrong: vs.computeScore(false, 1000, 30000, false),
            fast: vs.computeScore(true, 3000, 30000, false),
            slow: vs.computeScore(true, 25000, 30000, false),
            finalFast: vs.computeScore(true, 3000, 30000, true),
            finalSlow: vs.computeScore(true, 25000, 30000, true),
            mid: vs.computeScore(true, 15000, 30000, false)
          };
        }""")
        check('wrong answer yields 0 points', scores['wrong'] == 0, scores['wrong'])
        check('fast answer scores higher than slow answer', scores['fast'] > scores['slow'], '%s vs %s' % (scores['fast'], scores['slow']))
        check('30s scoring is 700 + speed bonus (3s = 970)', scores['fast'] == 970, scores['fast'])
        check('midpoint correct answer still earns 850 (speed is 30%)', scores['mid'] == 850, scores['mid'])
        check('final round doubles the score', scores['finalFast'] == scores['fast'] * 2, '%s vs %s' % (scores['finalFast'], scores['fast']))

        # 3. RPC contract with a local fake. Never create/delete production rooms
        # during the local browser suite.
        page.evaluate("""() => {
          const room = {
            ok: true,
            room_id: 'local-room-test',
            code: '4321',
            seed: 456789,
            subject_id: '01_Cyber_Security',
            chapter_id: 'Quiz_Ch01',
            host_token: 'local-host-capability'
          };
          window.__vsMockCalls = [];
          window.PortalVS._setClient({
            rpc: async (name, params) => {
              window.__vsMockCalls.push({ name, params });
              if (name === 'portal_create_vs_room') {
                window.__vsMockRoom = { ...room, host_id: params.p_host_id };
                return { data: { ...window.__vsMockRoom }, error: null };
              }
              if (name === 'portal_join_vs_room') {
                const savedRoom = window.__vsMockRoom;
                if (params.p_guest_id === savedRoom.host_id) {
                  return {
                    data: {
                      ...savedRoom,
                      role: 'host',
                      rejoin: true,
                      room_token: params.p_room_token
                    },
                    error: null
                  };
                }
                return {
                  data: {
                    ...savedRoom,
                    guest_id: params.p_guest_id,
                    guest_name: params.p_guest_name,
                    role: 'guest',
                    room_token: 'local-guest-capability'
                  },
                  error: null
                };
              }
              if (name === 'portal_finish_vs_match') {
                return { data: { ok: true }, error: null };
              }
              return { data: null, error: { message: 'unexpected-rpc' } };
            }
          });
        }""")
        room_info = page.evaluate("""async () => {
          const vs = window.PortalVS;
          const hostId = 'u:test_h_' + Date.now();
          const created = await vs.createRoom('01_Cyber_Security', 'Quiz_Ch01', hostId, 'مضيف تجريبي');
          const hostRejoin = await vs.joinRoom(created.code, hostId, 'مضيف تجريبي');
          const guestId = 'u:test_g_' + Date.now();
          const joined = await vs.joinRoom(created.code, guestId, 'ضيف تجريبي');
          vs.setRoomToken(created.room_token);
          const finish = await vs.finishMatch(created.room_id, 4200, 3100, hostId, hostId);
          return { created, hostRejoin, joined, finish };
        }""")
        created = room_info['created']
        host_rejoin = room_info['hostRejoin']
        joined = room_info['joined']

        check('createRoom returns 4-digit code', bool(created and len(str(created.get('code', ''))) == 4), created)
        check('createRoom returns seed', bool(created and created.get('seed') > 0), created.get('seed'))
        check('joinRoom accepts the 4-digit code', bool(joined and joined.get('ok')), joined)
        check('joinRoom assigns guest role', joined.get('role') == 'guest', joined.get('role'))
        check('both participants receive the identical seed', joined.get('seed') == created.get('seed'), '%s vs %s' % (joined.get('seed'), created.get('seed')))
        check('same-session host rejoin forwards and keeps its room capability',
              host_rejoin.get('rejoin') is True and
              host_rejoin.get('room_token') == 'local-host-capability',
              host_rejoin)
        check('room capabilities are returned for the host and guest',
              created.get('room_token') == 'local-host-capability' and joined.get('room_token') == 'local-guest-capability',
              (created.get('room_token'), joined.get('room_token')))
        # 4. Finish Match RPC
        finish_res = room_info['finish']
        check('finishMatch marks match completed', bool(finish_res and finish_res.get('ok')), finish_res)
        rpc_calls = page.evaluate('() => window.__vsMockCalls')
        check('room lifecycle uses the expected local RPC contract',
              [call['name'] for call in rpc_calls] == [
                  'portal_create_vs_room', 'portal_join_vs_room', 'portal_join_vs_room',
                  'portal_finish_vs_match'
              ], [call['name'] for call in rpc_calls])
        check('rejoin and authenticated room RPC include the room capability',
              rpc_calls[1]['params'].get('p_room_token') == 'local-host-capability' and
              rpc_calls[3]['params'].get('p_room_token') == 'local-host-capability',
              (rpc_calls[1]['params'], rpc_calls[3]['params']))

        # 5. UI Route & Lobby Rendering
        page.evaluate("() => { location.hash = '#/vs'; }")
        page.wait_for_function("() => !document.getElementById('vs-view').classList.contains('hidden')", timeout=5000)
        check('navigating to #/vs reveals #vs-view', not page.evaluate("() => document.getElementById('vs-view').classList.contains('hidden')"))
        check('lobby screen is active', not page.evaluate("() => document.getElementById('vs-lobby').classList.contains('hidden')"))

        # Verify legends challenge shelf
        check('PortalVSBot is exposed on window', page.evaluate("() => !!window.PortalVSBot"))
        legend_count = page.evaluate("() => window.PortalVSBot.getLegends().length")
        check('5 football legends available in bot engine', legend_count == 5, legend_count)
        rendered_cards = page.locator(".vs-legend-card").count()
        check('6 legend challenge cards rendered in lobby (5 legends + random)', rendered_cards == 6 and page.locator('.vs-legend-card[data-legend="random"]').count() == 1, rendered_cards)

        # Verify subject options in lobby
        opt_count = page.evaluate("() => document.getElementById('vs-select-subject').options.length")
        check('subject select is populated with options', opt_count > 1, opt_count)

        # 6. PIN Input Auto-Advance (inside the live-friend tab)
        page.click('#vs-tab-live')
        page.wait_for_selector('#vs-panel-live:not(.hidden)')
        page.click('#vs-pin-1')
        page.keyboard.type('4')
        active_id = page.evaluate("() => document.activeElement ? document.activeElement.id : ''")
        check('typing in pin-1 focuses pin-2', active_id == 'vs-pin-2', active_id)

        # 7. Menu Item Link
        menu_vs_href = page.evaluate("() => { const a = document.getElementById('menu-vs'); return a ? a.getAttribute('href') : ''; }")
        check('drawer menu item points to #/vs', menu_vs_href == '#/vs', menu_vs_href)

        # 8. Modular UI Controllers & Dynamic Legends League Engine
        mods_ok = page.evaluate("""() => !!(
          window.PortalSavedUI &&
          window.PortalStatsUI &&
          window.PortalLeagueUI &&
          window.PortalVsUI
        )""")
        check('4 modular UI controllers exposed on window', mods_ok)

        dyn_test = page.evaluate("""() => {
          const weeks = ['2026-09-28', '2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02'];
          const winners = new Set();
          weeks.forEach((wk) => {
            const rows = window.PortalVSBot.getLeagueRows({ isPrev: true, weekId: wk });
            rows.sort((a, b) => b.xp - a.xp);
            if (rows[0]) winners.add(rows[0].legend_id);
          });
          const baseRows = window.PortalVSBot.getLeagueRows({ isPrev: false, weekId: '2026-10-26', humanTopXp: 0, myXp: 0 });
          baseRows.sort((a, b) => b.xp - a.xp);
          const chaseRows = window.PortalVSBot.getLeagueRows({ isPrev: false, weekId: '2026-10-26', humanTopXp: 520, myXp: 520 });
          chaseRows.sort((a, b) => b.xp - a.xp);
          return {
            uniqueWinners: winners.size,
            baseTopXp: baseRows[0] ? baseRows[0].xp : 0,
            chaseTopXp: chaseRows[0] ? chaseRows[0].xp : 0,
            hasFormTag: !!(baseRows[0] && baseRows[0].formTag)
          };
        }""")
        check('legends rotate weekly #1 champion dynamically', dyn_test['uniqueWinners'] >= 2, dyn_test['uniqueWinners'])
        check('legends rubber-band upward when human XP surges', dyn_test['chaseTopXp'] > dyn_test['baseTopXp'], dyn_test)
        check('legends include weekly form tags', dyn_test['hasFormTag'])

        check('no runtime errors', not errors, errors[:2])
    finally:
        browser.close()
        pw.stop()
    return common.report()


if __name__ == '__main__':
    sys.exit(run())
