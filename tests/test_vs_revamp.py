"""VS revamp: 30s scoring, chapter scope balance, weekly contribution, responsive arena, review."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common
from common import suite, check

suite('vs revamp')


def run():
    pw = common.launch()
    browser, page, errors = common.new_page(pw, tour_done=True)
    try:
        page.wait_for_function('() => !!window.PortalVS && !!window.PortalVSMatches', timeout=20000)

        # 1. 30s round & 70/30 scoring -------------------------------------------------
        consts = page.evaluate("""() => ({
          round: PortalVS.ROUND_MS, max: PortalVS.MAX_MATCH_SCORE,
          wrong: PortalVS.computeScore(false, 0, 30000, false),
          t3: PortalVS.computeScore(true, 3000, 30000, false),
          t15: PortalVS.computeScore(true, 15000, 30000, false),
          t29: PortalVS.computeScore(true, 29000, 30000, false),
          final: PortalVS.computeScore(true, 3000, 30000, true)
        })""")
        check('round length is 30 seconds', consts['round'] == 30000, consts['round'])
        check('match ceiling is 6000 points', consts['max'] == 6000, consts['max'])
        check('wrong answer is still zero', consts['wrong'] == 0, consts['wrong'])
        check('correct at 3s = 970', consts['t3'] == 970, consts['t3'])
        check('correct at 15s = 850', consts['t15'] == 850, consts['t15'])
        check('correct at 29s = 710', consts['t29'] == 710, consts['t29'])
        check('final round doubles to 1940', consts['final'] == 1940, consts['final'])

        # 2. Weekly reward math (pure, deterministic) ---------------------------------
        reward_math = page.evaluate("""() => {
          const X = window.PortalVSMatches;
          const wid = '2026-12-14';
          const at = (day, hour) => new Date(2026, 11, 14 + day, hour || 12).getTime();
          const mk = (id, t, opts) => Object.assign({
            id, t, weekId: wid, subjectId: '03_Data_Mining', subjectTitle: 'تنقيب البيانات',
            outcome: 'loss', myScore: 2477, oppScore: 4240,
            answers: [
              {key: id + 'a', correct: true, score: 500, timeMs: 5000},
              {key: id + 'b', correct: true, score: 500, timeMs: 6000},
              {key: id + 'c', correct: true, score: 500, timeMs: 7000},
              {key: id + 'd', correct: true, score: 500, timeMs: 8000},
              {key: id + 'e', correct: true, score: 477, timeMs: 9000}
            ]
          }, opts || {});
          const one = X.computeWeek([mk('m1', at(0))], wid);
          const win = X.computeWeek([mk('w1', at(0), {outcome:'win', myScore:3600, oppScore:1000, answers:[
            {key:'w1a',correct:true,score:720},{key:'w1b',correct:true,score:720},
            {key:'w1c',correct:true,score:720},{key:'w1d',correct:true,score:720},
            {key:'w1e',correct:true,score:720}]})], wid);
          const tie = X.computeWeek([mk('t1', at(0), {outcome:'tie', myScore:3000, oppScore:3000, answers:[
            {key:'t1a',correct:true,score:600},{key:'t1b',correct:true,score:600},
            {key:'t1c',correct:true,score:600},{key:'t1d',correct:true,score:600},
            {key:'t1e',correct:true,score:600}]})], wid);
          const dup = X.computeWeek([
            mk('d1', at(0,10), {myScore:1200, answers:[{key:'same',correct:true,score:1200}]}),
            mk('d2', at(0,11), {myScore:1200, answers:[{key:'same',correct:true,score:1200}]})
          ], wid);
          const day = [];
          for (let i=0;i<6;i++) day.push(mk('day'+i, at(0, 10+i), {outcome:'win', myScore:6000, oppScore:0,
            answers:[0,1,2,3,4].map(j=>({key:'day'+i+'_'+j,correct:true,score:1200}))}));
          const daily = X.computeWeek(day, wid);
          const capMatches = [];
          for (let d=0; d<4; d++) for (let i=0;i<5;i++) capMatches.push(mk('cap'+d+'_'+i, at(d, 10+i), {outcome:'win', myScore:6000, oppScore:0,
            answers:[0,1,2,3,4].map(j=>({key:'cap'+d+'_'+i+'_'+j,correct:true,score:1200}))}));
          const capped = X.computeWeek(capMatches, wid);
          return {
            loss2477: X.round2(one.reward), lossPerf: X.round2(one.performance), lossBonus: one.bonus,
            win3600: X.round2(win.reward), tie3000: X.round2(tie.reward),
            dup1: X.round2(dup.records[0].reward), dup2: X.round2(dup.records[1].reward), dupNew: dup.records[1].newCorrect,
            daily6: daily.records[5].qualified, daily6Reward: daily.records[5].reward, dailyTotal: daily.reward,
            cappedReward: capped.reward, cappedFlag: capped.capped, capQualified: capped.eligible
          };
        }""")
        check('2477-point loss becomes 1.65 weekly points', reward_math['loss2477'] == 1.65, reward_math)
        check('loss has no win bonus', reward_math['lossBonus'] == 0, reward_math)
        check('3600-point win becomes 3.40', reward_math['win3600'] == 3.4, reward_math)
        check('3000-point tie with 3+ correct becomes 2.50', reward_math['tie3000'] == 2.5, reward_math)
        check('duplicate question earns performance once', reward_math['dup1'] == 0.8 and reward_math['dup2'] == 0, reward_math)
        check('duplicate question does not count as new for bonus', reward_math['dupNew'] == 0, reward_math)
        check('6th match of the day is not qualified', reward_math['daily6'] is False, reward_math)
        check('daily cap keeps only first 5 rewards (25 points)', reward_math['dailyTotal'] == 25, reward_math)
        check('weekly contribution is capped at 75', reward_math['cappedReward'] == 75 and reward_math['cappedFlag'], reward_math)

        # 3. Idempotent record, merge and league integration --------------------------
        integration = page.evaluate("""() => {
          localStorage.removeItem('portal_vs_matches_v1');
          const X = window.PortalVSMatches;
          const input = {
            id: 'idem-1', t: Date.now(), subjectId: '03_Data_Mining', subjectTitle: 'تنقيب البيانات',
            outcome: 'win', myScore: 3600, oppScore: 1000,
            answers: [0,1,2,3,4].map((j)=>({key:'q'+j, correct:true, score:720, timeMs:8000}))
          };
          const a = X.recordMatch(input);
          const b = X.recordMatch(input);
          const matches = X.loadMatches();
          const merged = X.mergeMatches(matches, matches.slice());
          const wid = X.weekId(Date.now());
          const history = [{t: Date.now(), subjectId: '03_Data_Mining', subjectTitle: 'تنقيب البيانات', correct: 10, total: 12, pct: 83}];
          const week = window.PortalLeague.weeklyXp(history, wid, matches);
          return {
            count: matches.length, firstNew: a.isNew, secondNew: b.isNew,
            rewardA: X.round2(a.reward), rewardB: X.round2(b.reward), merged: merged.length,
            quizXp: week.quizXp, vsReward: week.vsReward, total: week.total,
            meta: week.bySub._meta, subXp: week.bySub['03_Data_Mining'].xp, vsMeta: week.bySub._vs
          };
        }""")
        check('recording the same match twice stores one row', integration['count'] == 1, integration)
        check('repeat record is idempotent', integration['firstNew'] and not integration['secondNew'] and integration['rewardA'] == integration['rewardB'], integration)
        check('cloud merge deduplicates matches by id', integration['merged'] == 1, integration)
        check('league weekly total = quiz + VS contribution', integration['quizXp'] == 10 and integration['vsReward'] == 3.4 and integration['total'] == 13, integration)
        check('league stores true correct/answers separately from points',
              integration['meta']['correct'] == 15 and integration['meta']['answers'] == 17, integration['meta'])
        check('subject points include the VS contribution', integration['subXp'] == 13, integration['subXp'])
        check('VS metadata is kept separately from subject totals', integration['vsMeta']['reward'] == 3.4, integration['vsMeta'])
        cloud_merge = page.evaluate("""() => {
          const a = {id:'a', t: 1000, answers:[]};
          const b = {id:'b', t: 2000, answers:[]};
          const m1 = PortalCloud.mergeBundles({vsMatches:[a]}, {vsMatches:[a, b]});
          return { len: (m1.vsMatches || []).length, ids: (m1.vsMatches || []).map(x => x.id).sort() };
        }""")
        check('cloud bundle merge keeps unique VS matches', cloud_merge['len'] == 2 and cloud_merge['ids'] == ['a', 'b'], cloud_merge)

        # 4. Scope selection: full subject vs single chapter (all topics) ------------
        page.wait_for_function("""() => {
          try {
            const S = window.__portal.S;
            const ids = S.index.subjects.find(s => s.subject_id === '03_Data_Mining').chapters.map(c => c.quiz_id);
            return ids.every(id => !!S.banks[id]);
          } catch (e) { return false; }
        }""", timeout=30000)
        scope = page.evaluate("""() => {
          const ui = window.__portal.getVsUI();
          const full = ui.gatherVsQuestions('03_Data_Mining', 'all', 12345);
          const ch5 = ui.gatherVsQuestions('03_Data_Mining', 'ch:5', 12345);
          const sourceOnly = ui.gatherVsQuestions('04_Advanced_Software_Eng', 'ch:8', 12345);
          return {
            fullLen: full.length,
            fullChapters: [...new Set(full.map(q => q._vsChapter))].length,
            fullKeys: full.map(q => q._vsKey),
            fullSubject: full.every(q => q._vsKey.indexOf('03_Data_Mining|') === 0),
            fullSource: full.some(q => /Source/.test(q._vsTopic || '')),
            ch5Len: ch5.length,
            ch5Topics: [...new Set(ch5.map(q => q._vsTopic))].length,
            ch5Only: ch5.every(q => q._vsChapter === 5),
            sourceLen: sourceOnly.length
          };
        }""")
        check('full subject picks 5 questions', scope['fullLen'] == 5, scope)
        check('full subject spreads across 5 different chapters', scope['fullChapters'] == 5, scope)
        check('full subject never leaves the chosen subject', scope['fullSubject'], scope)
        check('source banks are excluded', not scope['fullSource'], scope)
        check('single chapter picks 5 questions', scope['ch5Len'] == 5, scope)
        check('single chapter spreads across 5 different topic banks', scope['ch5Topics'] == 5, scope)
        check('single chapter never mixes another chapter', scope['ch5Only'], scope)
        check('source-only chapter cannot start a challenge', scope['sourceLen'] == 0, scope)

        # 5. Lobby UI: tabs, chapter scope, legend picker -----------------------------
        page.evaluate("() => { localStorage.removeItem('portal_vs_matches_v1'); location.hash = '#/vs'; }")
        page.wait_for_function("() => !document.getElementById('vs-view').classList.contains('hidden')")
        check('legends tab is the default', page.locator('#vs-panel-legends').is_visible() and not page.locator('#vs-panel-live').is_visible())
        check('six compact legend cards are rendered (5 legends + random)', page.locator('.vs-legend-card').count() == 6 and page.locator('.vs-legend-card[data-legend="random"]').count() == 1)
        check('one start button is shown for legends', page.locator('#vs-btn-start-legend').count() == 1)

        # Invalid room code: the RPC answers {ok:false} without a PostgREST error.
        # It must never open an arena.
        invalid_room = page.evaluate("""async () => {
          window.PortalVS._setClient({ rpc: async (name) => name === 'portal_join_vs_room'
            ? { data: { ok: false, error: 'room_not_found' }, error: null }
            : { data: { ok: false, error: 'create-failed' }, error: null } });
          let msg = '';
          try { await window.PortalVS.joinRoom('1234', 'u:guest', 'ضيف'); } catch (e) { msg = e.message; }
          let createMsg = '';
          try { await window.PortalVS.createRoom('03_Data_Mining', 'all', 'u:host', 'مضيف'); } catch (e) { createMsg = e.message; }
          return { msg, createMsg };
        }""")
        check('joinRoom rejects the {ok:false} RPC payload', invalid_room['msg'] == 'room_not_found', invalid_room)
        check('createRoom rejects an {ok:false} RPC payload', invalid_room['createMsg'] == 'create-failed', invalid_room)
        page.click('#vs-tab-live')
        page.wait_for_selector('#vs-panel-live:not(.hidden)')
        for pin_id, digit in [('vs-pin-1', '1'), ('vs-pin-2', '2'), ('vs-pin-3', '3'), ('vs-pin-4', '4')]:
            page.fill('#' + pin_id, digit)
        page.click('#vs-btn-join-room')
        page.wait_for_selector('#vs-join-status:not(.hidden)', timeout=5000)
        check('typing any invalid code shows an error and stays in the lobby',
              'لا توجد غرفة' in page.locator('#vs-join-status').inner_text() and
              page.locator('#vs-arena').is_hidden() and
              page.evaluate("() => !vsState.room && !window.vsState.room"),
              page.locator('#vs-join-status').inner_text())
        page.click('#vs-tab-legends')
        page.wait_for_selector('#vs-panel-legends:not(.hidden)')
        page.select_option('#vs-select-subject', '03_Data_Mining')
        page.wait_for_function("() => document.getElementById('vs-select-chapter').options.length > 1")
        opts = page.evaluate("""() => [...document.getElementById('vs-select-chapter').options].map(o => ({v:o.value, t:o.textContent, d:o.disabled}))""")
        check('chapter selector starts with entire subject', opts[0]['v'] == 'all', opts[0])
        check('chapter selector groups chapters, not individual topics', len([o for o in opts if o['v'].startswith('ch:')]) == 10, len(opts))
        page.select_option('#vs-select-subject', '04_Advanced_Software_Eng')
        page.wait_for_timeout(150)
        ase_opts = page.evaluate("""() => [...document.getElementById('vs-select-chapter').options].map(o => ({v:o.value, t:o.textContent, d:o.disabled}))""")
        ch8 = next((o for o in ase_opts if o['v'] == 'ch:8'), None)
        check('source-only chapter is shown as unavailable', bool(ch8 and ch8['d'] and 'غير متاح' in ch8['t']), ch8)
        page.select_option('#vs-select-subject', '03_Data_Mining')
        page.wait_for_timeout(150)
        page.select_option('#vs-select-chapter', 'ch:5')
        page.locator('.vs-legend-card[data-legend="messi"]').click()
        check('legend selection is single and updates the CTA',
              page.locator('.vs-legend-card.is-selected').count() == 1 and 'ميسي' in page.locator('#vs-start-legend-text').inner_text())

        # 6. Arena: 30s timer, language direction, no overflow across widths ---------
        page.evaluate("""() => {
          const realDecide = PortalVSBot.decide;
          PortalVSBot.decide = function () { const d = realDecide.apply(this, arguments); d.timeMs = 300; return d; };
        }""")
        page.locator('#vs-btn-start-legend').click()
        page.wait_for_selector('#vs-arena:not(.hidden)', timeout=20000)
        page.wait_for_function("() => vsState.phaseInMatch === 'arena' && vsState.roundStartMs > 0", timeout=10000)
        check('arena starts at 30 seconds', page.locator('#vs-timer-text').inner_text().strip() == '30', page.locator('#vs-timer-text').inner_text())
        check('selected scoped match is chapter 5', page.evaluate("() => vsState.room.chapter_id === 'ch:5' && vsState.questions.every(q => q._vsChapter === 5)"))
        page.wait_for_timeout(1200)
        check('timer counts down from 30', int(page.locator('#vs-timer-text').inner_text()) <= 29, page.locator('#vs-timer-text').inner_text())
        check('timer ring advances', float(page.evaluate("() => parseFloat(document.getElementById('vs-timer-svg-circle').style.strokeDashoffset || '0')")) > 0)
        # The single translation control lives in the app bar; the in-card duplicate is gone.
        check('question card has no duplicate inline language button', page.locator('#vs-inline-lang-btn').count() == 0 and page.locator('#lang-toggle-catalog').is_visible())
        page.click('#lang-toggle-catalog')
        page.wait_for_function("() => document.getElementById('vs-question-stem').getAttribute('dir') === 'ltr'")
        check('English question is LTR and options are LTR with A-D letters',
              page.locator('.vs-opt-btn').first.get_attribute('dir') == 'ltr' and page.locator('.vs-opt-letter').first.inner_text().strip() == 'A')
        check('document language stays Arabic while the question switches', page.evaluate("() => document.documentElement.getAttribute('lang') === 'ar'"))
        page.click('#lang-toggle-catalog')
        page.wait_for_function("() => document.getElementById('vs-question-stem').getAttribute('dir') === 'rtl'")
        check('Arabic question returns to RTL', page.locator('.vs-opt-btn').first.get_attribute('dir') == 'rtl')

        overflow = []
        for width in [320, 360, 390, 402, 430, 480, 533, 768]:
            page.set_viewport_size({'width': width, 'height': 824})
            res = page.evaluate("""() => {
              document.getElementById('vs-me-name').textContent = 'طالب باسم طويل جداً';
              document.getElementById('vs-opp-name').textContent = 'رونالدينيو دي أسيس موريرا';
              document.getElementById('vs-me-score').textContent = '5999';
              document.getElementById('vs-opp-score').textContent = '5999';
              const pill = document.getElementById('vs-round-pill');
              pill.textContent = 'الجولة 5/5 · ×2';
              pill.classList.add('is-double');
              const sb = document.querySelector('.vs-scoreboard-pro');
              const card = document.querySelector('.vs-question-card');
              const arena = document.getElementById('vs-arena');
              return {
                doc: document.documentElement.scrollWidth, vw: window.innerWidth,
                sbOver: sb.scrollWidth - sb.clientWidth,
                cardOver: card.scrollWidth - card.clientWidth,
                arenaOver: arena.scrollWidth - arena.clientWidth
              };
            }""")
            overflow.append((width, res))
        bad = [x for x in overflow if x[1]['doc'] > x[1]['vw'] or x[1]['sbOver'] > 1 or x[1]['cardOver'] > 1 or x[1]['arenaOver'] > 1]
        check('no horizontal overflow at 320-768 (long names, 5999, double round)', not bad, bad[:2])
        page.set_viewport_size({'width': 402, 'height': 824})

        # 7. Finish match: scoring, result breakdown, review, weekly stats -----------
        for index in range(5):
            page.wait_for_function("i => document.querySelector('#vs-dot-' + i).classList.contains('is-current')", arg=index, timeout=15000)
            ans = page.evaluate("() => vsState.questions[vsState.roundIndex].answer")
            page.locator('.vs-opt-btn').nth(ans).click()
        page.wait_for_selector('#vs-result:not(.hidden)', timeout=20000)
        result = page.evaluate("""() => ({
          reward: document.getElementById('vs-result-reward').textContent,
          ratio: document.getElementById('vs-result-ratio').textContent,
          correct: document.getElementById('vs-result-correct').textContent,
          avg: document.getElementById('vs-result-avgtime').textContent,
          score: Number(document.getElementById('vs-final-p1-score').textContent),
          matches: PortalVSMatches.loadMatches().length
        })""")
        check('result shows performance ratio and weekly contribution', result['ratio'].endswith('%') and result['reward'].startswith('+'), result)
        check('result shows correct count and average time', result['correct'].replace(' ', '') == '5/5' and 'ث' in result['avg'], result)
        check('perfect match records once with a positive weekly reward', result['matches'] == 1 and float(result['reward']) > 0, result)
        check('match score respects the 6000 ceiling', result['score'] <= 6000, result['score'])
        page.click('#vs-btn-review')
        page.wait_for_selector('#vs-review:not(.hidden)')
        review = page.evaluate("""() => ({
          cards: document.querySelectorAll('.vs-review-card').length,
          expl: [...document.querySelectorAll('.vs-review-expl')].every(e => e.textContent.trim().length > 5),
          badges: document.querySelectorAll('.vs-review-badge').length
        })""")
        check('review opens with one card per question and explanations', review['cards'] == 5 and review['expl'] and review['badges'] == 5, review)
        page.locator('.vs-review-save').first.click()
        page.wait_for_function("() => document.querySelector('.vs-review-save').getAttribute('aria-pressed') === 'true'")
        check('a reviewed question can be saved for later review',
              page.locator('.vs-review-save').first.get_attribute('aria-pressed') == 'true' and
              page.evaluate("() => Object.keys(window.__portal.S.saved || {}).length >= 1"))
        page.click('#vs-btn-close-review')
        page.click('#vs-btn-exit')
        page.wait_for_function("() => !document.getElementById('vs-lobby').classList.contains('hidden')")
        check('exit returns to the challenges lobby', not page.locator('#vs-lobby').is_hidden())

        page.evaluate("() => { location.hash = '#/stats'; }")
        page.wait_for_function("() => !document.getElementById('stats-view').classList.contains('hidden')")
        page.wait_for_function("() => !document.getElementById('stats-vs-section').classList.contains('hidden')", timeout=10000)
        stats = page.evaluate("""() => ({
          section: !document.getElementById('stats-vs-section').classList.contains('hidden'),
          played: document.getElementById('vs-weekly-played').textContent,
          vs: document.getElementById('vs-weekly-vs').textContent,
          cap: document.getElementById('vs-weekly-cap-text').textContent,
          total: document.getElementById('vs-weekly-total').textContent
        })""")
        check('stats shows weekly VS activity even without quiz history', stats['section'] and stats['played'] == '1' and stats['cap'].endswith('/ 75'), stats)
        check('stats shows VS contribution and combined weekly total', stats['vs'].startswith('+') and float(stats['total']) > 0, stats)

        # 8. Deadline is authoritative: a late click becomes a timeout ----------------
        page.evaluate("() => { location.hash = '#/vs'; }")
        page.wait_for_function("() => !document.getElementById('vs-lobby').classList.contains('hidden')")
        page.locator('#vs-btn-start-legend').click()
        page.wait_for_selector('#vs-arena:not(.hidden)', timeout=20000)
        page.wait_for_function("() => vsState.phaseInMatch === 'arena' && vsState.roundDeadlineMs > 0 && vsState.roundStartMs > 0")
        # Move the deadline into the past and click synchronously, so the
        # 100ms interval cannot resolve the round between the two steps.
        page.evaluate("""() => {
          vsState.roundDeadlineMs = Date.now() - 1;
          document.querySelector('.vs-opt-btn').click();
        }""")
        page.wait_for_function("() => !document.getElementById('vs-round-flash').classList.contains('hidden')", timeout=5000)
        flash = page.locator('#vs-round-flash').inner_text()
        check('late click after deadline is a timeout, never a correct answer', 'انتهى الوقت' in flash and page.evaluate("() => vsState.myPick === -1 && vsState.myScore === 0"), flash)
        page.evaluate("() => window.__portal.getVsUI().cleanupVsTimers()")
        check('no runtime errors', not errors, errors[:3])
    finally:
        browser.close()
        pw.stop()
    return common.report()


if __name__ == '__main__':
    sys.exit(run())
