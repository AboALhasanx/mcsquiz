"""VS 2.0: match lengths, count-aware rewards, pause/leave, translation rules, live room flow."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common
from common import suite, check
from playwright.sync_api import TimeoutError, sync_playwright

suite('vs2')

FAST_UI_TIMERS = """
(function () {
  if (window.__vs2FastUiTimers) return;
  window.__vs2FastUiTimers = true;
  window.__PORTAL_TEST_VS_TIMINGS__ = {
    countdownMs: 40,
    pauseResumeMs: 40,
    roundTransitionMs: 40
  };
})();
"""


def wait_round(page, idx=0):
    try:
        page.wait_for_function(
            "i => window.vsState && vsState.phaseInMatch === 'arena' && vsState.roundIndex === i "
            "&& vsState.roundStartMs > 0 && !vsState.resolved",
            arg=idx, timeout=20000)
    except TimeoutError:
        try:
            pages = []
            for i, context_page in enumerate(page.context.pages):
                try:
                    state = context_page.evaluate("""() => {
                      const s = window.vsState;
                      if (!s) return {available: false};
                      const roomId = s.room && s.room.room_id || null;
                      const rematch = s.rematch || {};
                      const status = document.getElementById('vs-rematch-status');
                      return {
                        role: s.role || null,
                        roomId,
                        phase: s.phaseInMatch || null,
                        connection: s.connection || null,
                        startedCountdown: !!s.startedCountdown,
                        roundIndex: Number.isInteger(s.roundIndex) ? s.roundIndex : null,
                        roundStartMs: Number(s.roundStartMs) || 0,
                        resolved: !!s.resolved,
                        resultShown: !!s.resultShown,
                        matchActive: !!s.matchActive,
                        startAttempts: Number.isFinite(window.startAttempts) ? window.startAttempts : null,
                        rematch: {
                          outbound: !!rematch.outbound,
                          incoming: !!rematch.incoming,
                          status: status ? status.textContent.trim().slice(0, 100) : ''
                        },
                        opponentPresent: !!s.opponentPresent
                      };
                    }""")
                except Exception as exc:
                    state = {'diagnosticError': type(exc).__name__}
                pages.append((i, state))
            room_ids = [state.get('roomId') for _, state in pages if state.get('roomId')]
            rooms_equal = len(set(room_ids)) <= 1
            print('wait_round timeout diagnostics:', json.dumps({
                'expectedRound': idx,
                'roomsEqual': rooms_equal,
                'pages': [{'page': i, **state} for i, state in pages]
            }, ensure_ascii=False, separators=(',', ':')))
        except Exception as diagnostic_exc:
            print('wait_round timeout diagnostics failed:', type(diagnostic_exc).__name__)
        raise


def set_count(page, count):
    idx = [3, 5, 7, 10].index(count)
    page.wait_for_function("() => { const w = document.getElementById('vs-count-slider'); return !!(w && w.noUiSlider); }")
    page.locator('#vs-count-slider').evaluate("(el, idx) => el.noUiSlider.set(idx)", idx)
    page.wait_for_function("n => vsState.questionCount === n", arg=count)


def answer_both(pages, correct=True, pick_for=None):
    keys = []
    for p in pages:
        p.wait_for_function(
            "() => vsState.phaseInMatch === 'arena' && !vsState.resolved && !vsState.myLockedIn",
            timeout=15000)
        ans = p.evaluate("() => vsState.questions[vsState.roundIndex].answer")
        idx = pick_for(p, ans) if pick_for else (ans if correct else (ans + 1) % 4)
        keys.append(p.evaluate("() => vsState.questions[vsState.roundIndex]._vsKey"))
        p.locator('.vs-opt-btn').nth(idx).click()
    return keys


def run_pure_and_bot():
    pw = common.launch()
    browser, page, errors = common.new_page(pw, tour_done=True)
    page.add_init_script(FAST_UI_TIMERS)
    page.evaluate(FAST_UI_TIMERS)
    try:
        page.wait_for_function('() => !!window.PortalVS && !!window.PortalVSMatches', timeout=20000)

        # 1. Count configuration and scoring helpers ---------------------------------
        meta = page.evaluate("""() => {
          const V = PortalVS, X = PortalVSMatches;
          return {
            counts: V.QUESTION_COUNTS,
            defaultCount: V.DEFAULT_QUESTION_COUNT,
            max: V.QUESTION_COUNTS.map(c => V.maxScoreForCount(c)),
            perf: V.QUESTION_COUNTS.map(c => V.maxPerfForCount(c)),
            need: V.QUESTION_COUNTS.map(c => V.minNewCorrectForCount(c)),
            xmax: V.QUESTION_COUNTS.map(c => X.maxScoreForCount(c)),
            xperf: V.QUESTION_COUNTS.map(c => X.maxPerfForCount(c)),
            xneed: V.QUESTION_COUNTS.map(c => X.minNewCorrectForCount(c)),
            round: V.ROUND_MS,
            pause: [V.PAUSE_BUDGET_MS, V.PAUSE_MAX_REQUESTS, V.RECONNECT_GRACE_MS],
            wrong: V.computeScore(false, 0, 30000, false),
            perfect3: [0,1,2].map(i => i === 2 ? V.computeScore(true, 0, 30000, true) : V.computeScore(true, 0, 30000, false)).reduce((a,b)=>a+b,0),
            perfect10: [0,1,2,3,4,5,6,7,8,9].map(i => i === 9 ? V.computeScore(true, 0, 30000, true) : V.computeScore(true, 0, 30000, false)).reduce((a,b)=>a+b,0)
          };
        }""")
        check('four challenge lengths are defined', meta['counts'] == [3, 5, 7, 10] and meta['defaultCount'] == 5, meta['counts'])
        check('match ceilings follow the length', meta['max'] == [4000, 6000, 8000, 11000], meta['max'])
        check('performance caps follow the length', meta['perf'] == [2.4, 4, 5.6, 8] and meta['xperf'] == meta['perf'], meta['perf'])
        check('win-bonus threshold is 60% of length', meta['need'] == [2, 3, 5, 6] and meta['xneed'] == meta['need'], meta['need'])
        check('rewards engine mirrors VS ceilings', meta['xmax'] == meta['max'], meta['xmax'])
        check('round stays 30s and pause/grace budgets are defined', meta['round'] == 30000 and meta['pause'] == [30000, 2, 15000], meta['pause'])
        check('perfect scores match the count ceiling', meta['perfect3'] == 4000 and meta['perfect10'] == 11000 and meta['wrong'] == 0, meta)

        # 2. Count-aware weekly rewards ---------------------------------------------
        rewards = page.evaluate("""() => {
          const X = PortalVSMatches;
          const wid = '2026-12-14';
          const at = (d, h) => new Date(2026, 11, 14 + (d || 0), h || 12).getTime();
          const mk = (id, count, correctCount, opts) => {
            const max = X.maxScoreForCount(count);
            const per = Math.floor(max / count);
            const answers = Array.from({length: count}, (_, i) => ({
              key: id + 'q' + i, correct: i < correctCount, score: i < correctCount ? per : 0, timeMs: 6000
            }));
            return Object.assign({
              id, t: at(0), weekId: wid, subjectId: '03_Data_Mining', subjectTitle: 'تنقيب البيانات',
              questionCount: count, outcome: 'win', myScore: max, oppScore: 0, answers
            }, opts || {});
          };
          const r = {};
          for (const n of [3, 5, 7, 10]) {
            const s = X.computeWeek([mk('m' + n, n, n)], wid);
            r['perf' + n] = X.round2(s.performance);
            r['bonus' + n] = s.bonus;
            r['total' + n] = X.round2(s.reward);
            r['below' + n] = X.computeWeek([mk('b' + n, n, X.minNewCorrectForCount(n) - 1)], wid).bonus;
          }
          const f = mk('forfeit', 5, 5, {outcome: 'loss', forfeit: true});
          const fw = mk('forfeitWin', 5, 4, {outcome: 'win', forfeitWin: true});
          const forfeitWeek = X.computeWeek([f, fw], wid);
          r.forfeit = X.round2(forfeitWeek.records[0].reward);
          r.forfeitQualified = forfeitWeek.records[0].qualified;
          r.forfeitWinPerf = X.round2(forfeitWeek.records[1].performance);
          r.forfeitWinBonus = forfeitWeek.records[1].bonus;
          r.forfeitWinReward = X.round2(forfeitWeek.records[1].reward);
          const legacy = { id: 'legacy5', t: at(0), weekId: wid, outcome: 'win', myScore: 3600, oppScore: 0,
            answers: [0,1,2,3,4].map(j => ({key:'L'+j, correct:true, score:720, timeMs:5000})) };
          const lw = X.computeWeek([legacy], wid);
          r.legacyReward = X.round2(lw.reward);
          r.legacyCount = X.normalizeMatch(legacy).questionCount;
          return r;
        }""")
        for n, perf, total in [(3, 2.4, 3.4), (5, 4.0, 5.0), (7, 5.6, 6.6), (10, 8.0, 9.0)]:
            check(f'perfect {n}-question win grants {perf} performance + 1 bonus',
                  rewards[f'perf{n}'] == perf and rewards[f'bonus{n}'] == 1 and rewards[f'total{n}'] == total,
                  (rewards[f'perf{n}'], rewards[f'bonus{n}'], rewards[f'total{n}']))
            check(f'{n}-question match below the 60% threshold earns no bonus',
                  rewards[f'below{n}'] == 0, rewards[f'below{n}'])
        check('a forfeited match earns nothing and is not qualified',
              rewards['forfeit'] == 0 and rewards['forfeitQualified'] is False, rewards)
        check('winning by opponent forfeit keeps performance only (no win bonus)',
              rewards['forfeitWinPerf'] == 3.2 and rewards['forfeitWinBonus'] == 0 and rewards['forfeitWinReward'] == 3.2, rewards)
        check('legacy 5-question matches keep their reward and length',
              rewards['legacyCount'] == 5 and rewards['legacyReward'] == 3.4, rewards)

        # 3. Picker: balanced, deterministic, deduplicated, fresh-first --------------
        pick = page.evaluate("""() => {
          const V = PortalVS;
          const pool = [];
          for (const ch of [1, 2, 3]) {
            for (let t = 0; t < 2; t++) {
              for (let q = 0; q < 6; q++) {
                pool.push({ _vsKey: `S|C${ch}T${t}|Q${q}`, _vsTopic: `C${ch}T${t}`, _vsChapter: ch, id: `Q${q}`, stem: {ar: `سؤال ${ch}-${t}-${q}`, en: `Question ${ch}-${t}-${q}`} });
              }
            }
          }
          const first = V.pickBalancedQuestions(pool, 4242, 10, '_vsChapter');
          const again = V.pickBalancedQuestions(pool, 4242, 10, '_vsChapter');
          const avoid = first.slice(0, 8).map(q => q._vsKey);
          const fresh = V.pickBalancedQuestions(pool, 4242, 7, '_vsChapter', { avoidKeys: avoid });
          const dupPool = pool.concat([{ _vsKey: 'S|DUP|D1', _vsTopic: 'DUP', _vsChapter: 9, id: 'D1', stem: {ar: pool[0].stem.ar, en: pool[0].stem.en} }]);
          const dedup = V.pickBalancedQuestions(dupPool, 99, 10, '_vsChapter');
          const counts = {}; first.forEach(q => counts[q._vsChapter] = (counts[q._vsChapter] || 0) + 1);
          return {
            len: first.length, same: JSON.stringify(first.map(q=>q._vsKey)) === JSON.stringify(again.map(q=>q._vsKey)),
            unique: new Set(first.map(q=>q._vsKey)).size, chapters: Object.keys(counts).length,
            balanced: Object.values(counts).sort().join(',') === '3,3,4',
            freshLen: fresh.length, freshOverlap: fresh.filter(q => avoid.includes(q._vsKey)).length,
            dedupLen: dedup.length, dedupStems: new Set(dedup.map(q=>q.stem.ar)).size
          };
        }""")
        check('picker returns the requested count deterministically without duplicates',
              pick['len'] == 10 and pick['same'] and pick['unique'] == 10, pick)
        check('full-subject pick spreads across chapters before filling', pick['chapters'] == 3 and pick['balanced'], pick)
        check('recent questions are deprioritised when fresh ones exist', pick['freshLen'] == 7 and pick['freshOverlap'] == 0, pick)
        check('identical stems are never repeated inside one match', pick['dedupLen'] == 10 and pick['dedupStems'] == 10, pick)

        # 4. Lobby: slider, rules, 2-column cards, six choices, language -------------
        page.evaluate("() => { localStorage.removeItem('portal_vs_matches_v1'); localStorage.removeItem('portal_vs_count_v1'); location.hash = '#/vs'; }")
        page.wait_for_function("() => !document.getElementById('vs-view').classList.contains('hidden')")
        slider_meta = page.evaluate("""() => {
          const block = document.querySelector('.vs-slider-block');
          const wrap = document.getElementById('vs-count-slider');
          const ns = wrap && wrap.noUiSlider;
          const handle = wrap && wrap.querySelector('.noUi-handle');
          return {
            count: vsState.questionCount, library: !!ns, start: ns && ns.options.start, step: ns && ns.options.step,
            value: ns ? Number(ns.get()) : null, aria: handle && handle.getAttribute('aria-valuetext'),
            text: block ? block.innerText.trim() : '', oldSteps: document.querySelectorAll('.vs-count-step').length,
            oldRange: document.querySelectorAll('.vs-count-range').length,
            color: wrap ? getComputedStyle(wrap).getPropertyValue('--vs-diff-color').trim() : '',
            note: document.getElementById('vs-scope-note').textContent
          };
        }""")
        check('default length is balanced 5 on a noUiSlider host without numeric labels',
              slider_meta['count'] == 5 and slider_meta['library'] and slider_meta['start'] == 1 and
              slider_meta['step'] == 0.01 and slider_meta['value'] == 1 and slider_meta['aria'] == 'متوازن' and
              slider_meta['oldSteps'] == 0 and slider_meta['oldRange'] == 0 and
              not any(ch.isdigit() for ch in slider_meta['text']) and
              page.locator('#vs-count-label').count() == 0 and
              not any(word in slider_meta['note'] for word in ('أسئلة', 'مكافأة', 'ثانية')),
              slider_meta)
        color_before = slider_meta['color']
        page.locator('.noUi-handle').focus()
        page.keyboard.press('ArrowRight')
        count_mid = page.evaluate("() => vsState.questionCount")
        page.keyboard.press('ArrowRight')
        count_after = page.evaluate("() => vsState.questionCount")
        color_after = page.evaluate("() => getComputedStyle(document.getElementById('vs-count-slider')).getPropertyValue('--vs-diff-color').trim()")
        check('slider supports keyboard arrows and shifts the difficulty color',
              count_mid == 7 and count_after == 10 and page.locator('.noUi-handle').get_attribute('aria-valuetext') == 'مكثّف' and
              color_before != color_after and color_after == '#ef4444', (count_mid, count_after, color_before, color_after))
        flame = page.evaluate("""() => {
          const w = document.getElementById('vs-count-slider');
          const thumb = w.querySelector('.noUi-handle');
          return {
            level: w.dataset.level,
            rail: getComputedStyle(w, '::after').backgroundImage,
            animation: getComputedStyle(thumb, '::before').animationName,
            hot: getComputedStyle(w).getPropertyValue('--vs-diff-hot').trim()
          };
        }""")
        check('slider rail is a full heat gradient without green and max stays a subtle ember',
              flame['level'] == '3' and 'linear-gradient' in flame['rail'] and
              flame['rail'].count('rgb(') >= 6 and 'rgb(239, 68, 68)' in flame['rail'] and
              not any(bad in flame['rail'] for bad in (
                  'rgb(34, 197, 94)', 'rgb(22, 163, 74)', 'rgb(163, 230, 53)',
                  'rgb(139, 92, 246)', 'rgb(99, 102, 241)', 'rgb(59, 130, 246)')) and
              flame['animation'] == 'none' and flame['hot'] == '#fde047', flame)
        page.wait_for_timeout(260)
        visual = page.evaluate("""() => {
          const w = document.getElementById('vs-count-slider');
          const h = w.querySelector('.noUi-handle');
          const rail = getComputedStyle(w, '::after').backgroundImage;
          const thumb = getComputedStyle(h, '::before');
          const rgb = (s) => [...s.matchAll(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/g)].map(m => m.slice(1, 4).map(Number));
          return {
            colors: rgb(rail), thumbBg: thumb.backgroundImage, thumbColors: rgb(thumb.backgroundImage),
            thumbW: thumb.width, thumbH: thumb.height, thumbRadius: thumb.borderRadius,
            thumbAnim: thumb.animationName, beforeContent: getComputedStyle(w, '::before').content,
            handleW: h.getBoundingClientRect().width, handleH: h.getBoundingClientRect().height,
            rail: rail
          };
        }""")
        alignment = []
        for c in (3, 7, 10, 5):
            set_count(page, c)
            page.wait_for_timeout(420)
            alignment.append(page.evaluate("""() => {
              const w = document.getElementById('vs-count-slider');
              const r = w.getBoundingClientRect(), b = w.querySelector('.noUi-base').getBoundingClientRect();
              const h = w.querySelector('.noUi-handle').getBoundingClientRect();
              const ratio = Number(w.noUiSlider.get()) / 3;
              return {
                count: vsState.questionCount,
                error: Math.abs((h.left + h.width / 2) - (b.left + b.width * ratio)),
                inside: h.left >= r.left - 1 && h.right <= r.right + 1,
                label: document.querySelector('.noUi-handle').getAttribute('aria-valuetext')
              };
            }"""))
        check('slider visual: yellow-to-red rail, centered circular handle, no green/purple and no flame halo',
              len(visual['colors']) >= 6 and all(r >= g >= b for r, g, b in visual['colors']) and
              any(r == 234 and g == 179 for r, g, b in visual['colors']) and
              any(r == 239 and g == 68 for r, g, b in visual['colors']) and
              len(visual['thumbColors']) >= 3 and all(r >= g >= b for r, g, b in visual['thumbColors']) and
              visual['thumbW'] == '26px' and visual['thumbH'] == '26px' and visual['thumbRadius'] == '50%' and
              visual['handleW'] >= 40 and visual['handleH'] >= 40 and visual['thumbAnim'] == 'none' and
              visual['beforeContent'] == 'none' and
              all(a['inside'] and a['error'] < 0.7 for a in alignment) and
              [a['label'] for a in alignment] == ['قصير', 'مطوّل', 'مكثّف', 'متوازن'],
              (visual, alignment))
        page.wait_for_timeout(260)
        box = page.locator('#vs-count-slider').bounding_box()
        hb = page.locator('.noUi-handle').bounding_box()
        sx, sy = hb['x'] + hb['width'] / 2, hb['y'] + hb['height'] / 2
        base_left, base_width = box['x'] + 20, box['width'] - 40
        page.mouse.move(sx, sy)
        page.mouse.down()
        page.mouse.move(base_left + base_width * (1.42 / 3), sy, steps=10)
        page.wait_for_timeout(80)
        midway = page.evaluate("""() => {
          const w = document.getElementById('vs-count-slider');
          return {
            value: Number(w.noUiSlider.get()), count: vsState.questionCount,
            color: getComputedStyle(w).getPropertyValue('--vs-diff-color').trim()
          };
        }""")
        page.mouse.up()
        page.wait_for_timeout(420)
        snapped = page.evaluate("() => Number(document.getElementById('vs-count-slider').noUiSlider.get())")
        check('slider moves continuously and eases back to the nearest length',
              1.25 < midway['value'] < 1.6 and midway['count'] == 5 and midway['color'] not in ('#eab308', '#f97316') and
              snapped == 1, (midway, snapped))
        rules_text = page.locator('#vs-rules-body').text_content()
        check('rules disclosure explains points, bonus threshold, daily/weekly caps and forfeits',
              all(s in rules_text for s in ['700', '75', '5 مباريات', 'الانسحاب', 'مكافأة الفوز']), rules_text[:120])

        page.set_viewport_size({'width': 402, 'height': 824})
        layout = page.evaluate("""() => {
          const cards = [...document.querySelectorAll('.vs-legend-card')].map(c => {
            const r = c.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top) };
          });
          const grid = document.querySelector('.vs-legends-grid');
          const rows = new Set(cards.map(c => c.top)).size;
          return { count: cards.length, cols: getComputedStyle(grid).gridTemplateColumns.split(' ').length, rows,
                   firstW: cards[0].w, firstH: cards[0].h, viewW: innerWidth };
        }""")
        check('six legend cards use a two-column compact grid on the phone (3 rows)',
              layout['count'] == 6 and layout['cols'] == 2 and layout['rows'] == 3 and layout['firstW'] < 200,
              layout)
        no_overflow = page.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 1")
        check('lobby has no horizontal overflow at 402px', no_overflow, layout)

        page.locator('.vs-legend-card[data-legend="random"]').click()
        check('random opponent card updates CTA and description',
              'عشوائي' in page.locator('#vs-start-legend-text').inner_text() and 'عشوائي' in page.locator('#vs-legend-info').inner_text())
        page.locator('.vs-legend-card[data-legend="messi"]').click()
        check('legend description appears for the selected opponent',
              'ميسي' in page.locator('#vs-start-legend-text').inner_text() and len(page.locator('#vs-legend-info').inner_text()) > 40)
        set_count(page, 3)
        page.evaluate("() => localStorage.setItem('portal_vs_count_v1', '3')")
        page.evaluate("() => window.__portal.getVsUI().renderVs()")
        check('last chosen length is restored on the next lobby render',
              page.evaluate("() => vsState.questionCount") == 3 and
              page.locator('.noUi-handle').get_attribute('aria-valuetext') == 'قصير' and
              page.locator('#vs-count-slider').evaluate("el => Number(el.noUiSlider.get())") == 0)

        # Speed up bot lock-in for UI tests (the real delay window stays 3.4–24s).
        page.evaluate("""() => {
          const realDecide = PortalVSBot.decide;
          PortalVSBot.decide = function () {
            const d = realDecide.apply(this, arguments);
            d.timeMs = 300;
            return d;
          };
        }""")
        # Start a 3-question legend duel.
        page.locator('#vs-btn-start-legend').click()
        page.wait_for_selector('#vs-arena:not(.hidden)', timeout=15000)
        wait_round(page, 0)
        check('3-question match renders exactly three progression dots',
              page.locator('.vs-round-dots-bar .vs-dot').count() == 3 and page.locator('#vs-dot-2').get_attribute('title').find('مضاعفة') >= 0)
        check('arena has explicit exit and pause controls',
              page.locator('#vs-btn-leave').is_visible() and page.locator('#vs-btn-pause').is_visible())
        check('card has no inline language button and app-bar toggle is visible',
              page.locator('#vs-inline-lang-btn').count() == 0 and page.locator('#lang-toggle-catalog').is_visible())

        # 5. Translation rules: only question/options change; explanations follow own setting ---
        page.click('#lang-toggle-catalog')
        page.wait_for_function("() => document.getElementById('vs-question-stem').getAttribute('dir') === 'ltr'")
        check('question/options switch to English while shell and document stay Arabic',
              page.evaluate("() => document.documentElement.getAttribute('lang')") == 'ar' and
              page.locator('.vs-opt-btn').first.get_attribute('dir') == 'ltr' and
              page.locator('.vs-opt-letter').first.inner_text().strip() == 'A' and
              page.locator('#vs-btn-pause').inner_text().strip() == 'إيقاف' and
              'الجولة' in page.locator('#vs-round-pill').inner_text())
        page.click('#lang-toggle-catalog')
        page.wait_for_function("() => document.getElementById('vs-question-stem').getAttribute('dir') === 'rtl'")

        # 6. Bot pause freezes the question, timer and bot ----------------------------
        timer_before = int(page.locator('#vs-timer-text').inner_text())
        page.click('#vs-btn-pause')
        page.wait_for_selector('#vs-pause-overlay:not(.hidden)', timeout=3000)
        paused_state = page.evaluate("""() => ({
          hidden: getComputedStyle(document.getElementById('vs-question-card')).visibility === 'hidden',
          paused: vsState.botPaused,
          timerStopped: vsState.roundTimer === null,
          remaining: vsState.botPauseRemainingMs
        })""")
        page.wait_for_timeout(150)
        timer_during = page.locator('#vs-timer-text').inner_text()
        page.click('#vs-btn-resume')
        page.wait_for_function("() => document.getElementById('vs-pause-overlay').classList.contains('hidden')", timeout=3000)
        timer_after = int(page.locator('#vs-timer-text').inner_text())
        resumed_state = page.evaluate("""() => ({
          resumed: !vsState.botPaused && !!vsState.roundTimer,
          remaining: vsState.roundDeadlineMs - Date.now(),
          frozen: vsState.botPauseRemainingMs
        })""")
        check('bot pause hides the question and freezes the clock',
              paused_state['hidden'] and paused_state['paused'] and paused_state['timerStopped'] and
              paused_state['remaining'] > 0 and abs(int(timer_during) - timer_before) <= 1,
              (timer_before, timer_during, paused_state))
        check('resume restores the same remaining time',
              timer_after <= int(timer_during) and timer_after >= int(timer_during) - 2 and
              resumed_state['resumed'] and
              0 <= paused_state['remaining'] - resumed_state['remaining'] < 1000 and
              resumed_state['remaining'] <= paused_state['remaining'] + 100,
              (timer_during, timer_after, paused_state, resumed_state))

        # 7. Leave guard: round timer keeps running, stay works, confirm records a forfeit ---
        page.evaluate("() => { location.hash = '#/catalog'; }")
        page.wait_for_selector('#vs-leave-modal:not(.hidden)', timeout=4000)
        hash_guard = page.evaluate("() => location.hash")
        t1 = page.locator('#vs-timer-text').inner_text()
        page.wait_for_function(
            "before => Number(document.getElementById('vs-timer-text').textContent) < before",
            arg=int(t1), timeout=1500)
        t2 = page.locator('#vs-timer-text').inner_text()
        check('browser back/navigation during a live duel is intercepted and timer keeps running',
              hash_guard == '#/vs' and int(t2) <= int(t1), (hash_guard, t1, t2))
        page.click('#vs-leave-stay')
        check('stay closes the leave dialog and keeps the match',
              page.locator('#vs-leave-modal').is_hidden() and page.locator('#vs-arena').is_visible())
        page.click('#vs-btn-leave')
        page.wait_for_selector('#vs-leave-modal:not(.hidden)')
        page.click('#vs-leave-go')
        page.wait_for_function("() => !document.getElementById('vs-lobby').classList.contains('hidden')", timeout=8000)
        forfeit_rec = page.evaluate("""() => {
          const m = PortalVSMatches.loadMatches().find(x => x.forfeit);
          return m ? { outcome: m.outcome, forfeit: m.forfeit, count: m.questionCount, reward: PortalVSMatches.computeWeek([m], m.weekId).reward } : null;
        }""")
        check('confirmed exit from a bot match records a forfeit loss with zero weekly points',
              bool(forfeit_rec) and forfeit_rec['outcome'] == 'loss' and forfeit_rec['forfeit'] and
              forfeit_rec['count'] == 3 and forfeit_rec['reward'] == 0, forfeit_rec)

        # 8. Reload snapshot: resume the same 7-question duel -------------------------
        set_count(page, 7)
        page.locator('#vs-btn-start-legend').click()
        page.wait_for_selector('#vs-arena:not(.hidden)', timeout=15000)
        wait_round(page, 0)
        ans = page.evaluate("() => vsState.questions[0].answer")
        page.locator('.vs-opt-btn').nth(ans).click()
        page.wait_for_function("() => vsState.resolved", timeout=5000)
        page.wait_for_function("() => vsState.roundIndex === 1 && vsState.phaseInMatch === 'arena'", timeout=10000)
        locked_time = page.evaluate("""() => {
          document.querySelectorAll('.vs-opt-btn')[2].click();
          return vsState.myTimeMs;
        }""")
        page.reload(wait_until='domcontentloaded')
        page.wait_for_function("() => window.__portal && document.getElementById('vs-view')", timeout=30000)
        page.evaluate("() => { location.hash = '#/vs'; }")
        page.wait_for_selector('#vs-resume-banner:not(.hidden)', timeout=6000)
        check('reload offers to resume the unfinished duel',
              'استئناف' in page.locator('#vs-btn-resume-match').inner_text() and '7' in page.locator('#vs-resume-text').inner_text(),
              page.locator('#vs-resume-text').inner_text())
        page.click('#vs-btn-resume-match')
        page.wait_for_selector('#vs-arena:not(.hidden)', timeout=10000)
        wait_round(page, 1)
        restored = page.evaluate("() => ({ count: vsState.questionCount, round: vsState.roundIndex, dots: document.querySelectorAll('.vs-round-dots-bar .vs-dot').length, answers: vsState.myAnswers.filter(Boolean).length })")
        check('resumed duel keeps length, round progress and previous answers',
              restored['count'] == 7 and restored['round'] == 1 and restored['dots'] == 7 and restored['answers'] == 1, restored)
        locked_snapshot = page.evaluate("""() => {
          const snap = JSON.parse(localStorage.getItem('portal_vs_active_v1'));
          return { locked: snap.myLockedIn, pick: snap.myPick, time: snap.myTimeMs };
        }""")
        check('resuming a bot round preserves its already-locked answer in the next snapshot',
               locked_snapshot == {'locked': True, 'pick': 2, 'time': locked_time}, locked_snapshot)

        # 9. Full 10-question completion and review filters ----------------------------
        page.click('#vs-btn-leave')
        page.wait_for_selector('#vs-leave-modal:not(.hidden)')
        page.click('#vs-leave-go')
        page.wait_for_function("() => !document.getElementById('vs-lobby').classList.contains('hidden')", timeout=8000)
        page.evaluate("""() => {
          const realDecide = PortalVSBot.decide;
          PortalVSBot.decide = function () { const d = realDecide.apply(this, arguments); d.timeMs = 300; return d; };
        }""")
        set_count(page, 10)
        page.locator('#vs-btn-start-legend').click()
        page.wait_for_selector('#vs-arena:not(.hidden)', timeout=15000)
        for i in range(10):
            wait_round(page, i)
            ans = page.evaluate("() => vsState.questions[vsState.roundIndex].answer")
            pick = ans if i % 2 == 0 else (ans + 1) % 4
            page.locator('.vs-opt-btn').nth(pick).click()
            page.wait_for_function("() => vsState.resolved", timeout=5000)
        page.wait_for_selector('#vs-result:not(.hidden)', timeout=15000)
        ten = page.evaluate("""() => {
          const m = PortalVSMatches.loadMatches().filter(x => x.questionCount === 10 && !x.forfeit).pop();
          return { correct: document.getElementById('vs-result-correct').textContent,
                   score: Number(document.getElementById('vs-final-p1-score').textContent),
                   count: m ? m.questionCount : 0, max: PortalVS.MAX_MATCH_SCORE,
                   reward: document.getElementById('vs-result-reward').textContent };
        }""")
        check('10-question match completes with 5/10 correct and score within the 11000 ceiling',
              ten['count'] == 10 and ten['correct'].replace(' ', '') == '5/10' and 0 < ten['score'] <= 11000 and ten['reward'].startswith('+'), ten)
        page.click('#vs-btn-review')
        page.wait_for_selector('#vs-review:not(.hidden)')
        all_cards = page.locator('.vs-review-card').count()
        option_rows = page.locator('.vs-review-option').count()
        page.click('.vs-review-filter[data-filter="wrong"]')
        wrong_cards = page.locator('.vs-review-card').count()
        page.click('.vs-review-filter[data-filter="unanswered"]')
        unanswered_cards = page.locator('.vs-review-card').count()
        page.click('.vs-review-filter[data-filter="all"]')
        check('review shows all options with correctness markers and filters wrong/unanswered',
              all_cards == 10 and option_rows == 40 and wrong_cards == 5 and unanswered_cards == 0,
              (all_cards, option_rows, wrong_cards, unanswered_cards))

        # Explanation preference refresh inside an open review + Arabic notifications in English mode.
        page.click('#lang-toggle-catalog')
        page.wait_for_function("() => document.getElementById('vs-question-stem').getAttribute('dir') === 'ltr'")
        page.wait_for_selector('#vs-review:not(.hidden)')
        before = page.evaluate("() => [...document.querySelectorAll('.vs-review-badge')].map(e => e.textContent).join('|')")
        labels_en = page.locator('.vs-review-num').first.inner_text()
        page.locator('.vs-review-save').first.click()
        page.wait_for_function("() => document.querySelector('.vs-review-save').getAttribute('aria-pressed') === 'true'")
        toast_text = page.locator('#toast-region').inner_text()
        save_label = page.locator('.vs-review-save').first.inner_text()
        check('review labels and save notifications stay Arabic in English question mode',
              'السؤال' in labels_en and 'تم حفظ السؤال' in toast_text and 'محفوظ' in save_label and
              'Question' not in labels_en and 'Saved' not in toast_text and 'Save for' not in save_label,
              (labels_en, toast_text, save_label))
        # Switch explanation preference while the review stays open.
        page.evaluate("""() => {
          const langs = [...document.querySelectorAll('input[name="explanation-lang"]')];
          const en = langs.find(i => i.value === 'en');
          if (en) { en.checked = true; en.dispatchEvent(new Event('change', {bubbles:true})); }
        }""")
        page.wait_for_timeout(150)
        expl_lang = page.evaluate("() => [...document.querySelectorAll('.vs-review-expl')].slice(0,3).map(e => e.getAttribute('lang'))")
        check('changing explanation language refreshes the open VS review immediately',
              len(expl_lang) == 3 and all(x == 'en' for x in expl_lang), expl_lang)
        # Restore Arabic question + auto explanation preference for cleanliness.
        page.click('#lang-toggle-catalog')
        page.evaluate("""() => {
          const langs = [...document.querySelectorAll('input[name="explanation-lang"]')];
          const auto = langs.find(i => i.value === 'auto');
          if (auto) { auto.checked = true; auto.dispatchEvent(new Event('change', {bubbles:true})); }
        }""")
        page.click('.vs-review-filter[data-filter="wrong"]')
        wrong_keys = page.evaluate("() => vsState.myAnswers.filter(a => !a.correct).map(a => a.q._vsKey).sort()")
        matches_before = page.evaluate("() => PortalVSMatches.loadMatches().length")
        page.click('#vs-practice-wrong')
        page.wait_for_selector('#quiz-start-view:not(.hidden)')
        practice = page.evaluate("""() => {
          const s = window.__portal.S.session;
          return {kind: s.kind, keys: s.questions.map(q => q._vsKey).sort(), matches: PortalVSMatches.loadMatches().length};
        }""")
        check('wrong-only practice starts a noncompetitive session with just the missed questions',
              practice == {'kind': 'custom', 'keys': wrong_keys, 'matches': matches_before}, practice)
        check('no runtime errors during bot/UI checks', not errors, errors[:3])
    finally:
        browser.close()
        pw.stop()


ISOLATE_JS = """
(function () {
  var prefix = '__vsiso_' + (window.__vsUserKey || 'x') + '_';
  var g = Storage.prototype.getItem, s = Storage.prototype.setItem, r = Storage.prototype.removeItem;
  function map(self, k) {
    k = String(k);
    if (self === window.localStorage && k.indexOf('fvs_') !== 0) return prefix + k;
    return k;
  }
  Storage.prototype.getItem = function (k) { return g.call(this, map(this, k)); };
  Storage.prototype.setItem = function (k, v) { return s.call(this, map(this, k), v); };
  Storage.prototype.removeItem = function (k) { return r.call(this, map(this, k)); };
  try { localStorage.setItem('portal_tour_done', '1'); } catch (e) {}
})();
"""


def run_live_flow():
    pw = sync_playwright().start()
    exe = common.EXE if os.path.exists(common.EXE) else None
    browser = pw.chromium.launch(headless=True, executable_path=exe) if exe else pw.chromium.launch(headless=True)
    ctx = browser.new_context(viewport={'width': 402, 'height': 824}, is_mobile=True, has_touch=True, service_workers='block')
    ctx.route(common.SUPABASE_HOST_RE, lambda route: route.abort())
    ctx.add_init_script(FAST_UI_TIMERS)
    pages = []
    users = [{'id': 'u_vs2_host', 'name': 'أحمد'}, {'id': 'u_vs2_guest', 'name': 'سارة'}]
    errors = []
    try:
        for u in users:
            p = ctx.new_page()
            p.add_init_script("window.__vsUserKey = %s;" % json.dumps(u['id']))
            p.add_init_script(ISOLATE_JS)
            errs = []
            p.on('pageerror', lambda e, errs=errs: errs.append(str(e).split('\n')[0]))
            errors.append(errs)
            pages.append(p)
        for p in pages:
            p.goto(common.APP, wait_until='domcontentloaded', timeout=45000)
        for p in pages:
            p.wait_for_function('() => window.__portal && window.__portal.S && window.__portal.S.index && Object.keys(window.__portal.S.banks||{}).length>0', timeout=35000)
        host, guest = pages
        host.evaluate("() => { Object.keys(localStorage).filter(k => k.startsWith('fvs_')).forEach(k => localStorage.removeItem(k)); }")
        for p, u in zip(pages, users):
            p.add_script_tag(path=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fake_vs_backend.js'))
            p.evaluate("(u) => window.__installFakeVsBackend(u)", u)
            p.evaluate("() => { location.hash = '#/vs'; }")
            p.wait_for_function("() => !document.getElementById('vs-view').classList.contains('hidden')", timeout=10000)

        # 1. Content mismatch is rejected before any question starts -------------------
        host.click('#vs-tab-live'); host.wait_for_selector('#vs-panel-live:not(.hidden)')
        host.click('#vs-btn-create-room')
        host.wait_for_selector('#vs-waiting:not(.hidden)', timeout=15000)
        code = host.locator('#vs-waiting-code').inner_text().strip()
        guest.click('#vs-tab-live'); guest.wait_for_selector('#vs-panel-live:not(.hidden)')
        guest.evaluate("""() => {
          const real = PortalVS.buildContentManifest;
          window.__restoreManifest = () => { PortalVS.buildContentManifest = real; };
          PortalVS.buildContentManifest = function (q, v) { const m = real(q, v); m.content_hash = 'tampered-hash'; return m; };
        }""")
        for i, d in enumerate(code):
            guest.fill('#vs-pin-%d' % (i + 1), d)
        guest.click('#vs-btn-join-room')
        for p in pages:
            try:
                p.wait_for_function(
                    "() => vsState.phaseInMatch === 'lobby' && !vsState.room && !vsState.matchActive",
                    timeout=6000)
            except TimeoutError:
                states = []
                for i, context_page in enumerate(p.context.pages):
                    try:
                        state = context_page.evaluate("""() => {
                          const s = window.vsState;
                          return s ? {
                            role: s.role || null,
                            roomId: s.room && s.room.room_id || null,
                            phase: s.phaseInMatch || null,
                            connection: s.connection || null,
                            matchActive: !!s.matchActive,
                            resultShown: !!s.resultShown,
                            opponentPresent: !!s.opponentPresent,
                            joinInProgress: !!s.joinInProgress
                          } : {available: false};
                        }""")
                    except Exception as exc:
                        state = {'diagnosticError': type(exc).__name__}
                    states.append({'page': i, **state})
                print('content-mismatch rejection timeout diagnostics:', json.dumps({
                    'waitingPage': pages.index(p),
                    'pages': states,
                    'pageErrors': [list(errs) for errs in errors],
                }, ensure_ascii=False, separators=(',', ':')))
                raise
        mismatch = {
            'hostLobby': host.locator('#vs-lobby').is_visible(),
            'guestLobby': guest.locator('#vs-lobby').is_visible(),
            'hostArena': host.locator('#vs-arena').is_hidden(),
            'guestArena': guest.locator('#vs-arena').is_hidden(),
        }
        guest.evaluate("() => window.__restoreManifest && window.__restoreManifest()")
        check('different content fingerprints between peers stop the match before it starts',
              mismatch['hostLobby'] and mismatch['guestLobby'] and mismatch['hostArena'] and mismatch['guestArena'], mismatch)

        # 2. Reach the lobby again and create a fresh 3-question room -------------------
        for p in pages:
            if not p.evaluate("() => !document.getElementById('vs-lobby').classList.contains('hidden')"):
                p.evaluate("() => { const b = document.getElementById('vs-btn-cancel-waiting'); if (b) b.click(); }")
                p.wait_for_timeout(200)
        set_count(host, 3)
        host.click('#vs-tab-live'); host.wait_for_selector('#vs-panel-live:not(.hidden)')
        guest.click('#vs-tab-live'); guest.wait_for_selector('#vs-panel-live:not(.hidden)')
        host.click('#vs-btn-create-room')
        host.wait_for_selector('#vs-waiting:not(.hidden)', timeout=15000)
        code2 = host.locator('#vs-waiting-code').inner_text().strip()
        room_id2 = host.evaluate("() => vsState.room.room_id")
        spoofed_room_read = guest.evaluate("""async (roomId) => {
          try { await PortalVS.getRoom(roomId, 'u_vs2_host'); return 'allowed'; }
          catch (e) { return String((e && e.message) || e); }
        }""", room_id2)
        mismatched_capability = host.evaluate("""async (roomId) => {
          try { await PortalVS.getRoom(roomId, 'u_vs2_guest'); return 'allowed'; }
          catch (e) { return String((e && e.message) || e); }
        }""", room_id2)
        check('room reads require the matching player capability',
              spoofed_room_read == 'not_participant' and mismatched_capability == 'not_participant',
              (spoofed_room_read, mismatched_capability))
        host.reload(wait_until='domcontentloaded')
        host.wait_for_function(
            '() => window.__portal && window.__portal.S && window.__portal.S.index '
            '&& Object.keys(window.__portal.S.banks || {}).length > 0',
            timeout=35000)
        host.add_script_tag(path=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fake_vs_backend.js'))
        host.evaluate("(u) => window.__installFakeVsBackend(u)", users[0])
        host.evaluate("() => window.__portal.getVsUI().resumeFromPrompt()")
        host.wait_for_selector('#vs-waiting:not(.hidden)', timeout=15000)
        restored_room = host.evaluate("""async (roomId) => {
          const info = await PortalVS.getRoom(roomId, vsState.room.host_id);
          return {
            sameRoom: vsState.room.room_id === roomId,
            token: !!PortalVS.getRoomToken(),
            authorizedRead: info && info.status
          };
        }""", room_id2)
        check('reloaded host restores its waiting room and retains its capability',
              restored_room['sameRoom'] and restored_room['token'] and
              restored_room['authorizedRead'] == 'waiting', restored_room)
        for i, d in enumerate(code2):
            guest.fill('#vs-pin-%d' % (i + 1), d)
        guest.click('#vs-btn-join-room')
        wait_round(host, 0)
        wait_round(guest, 0)
        same_q = host.evaluate("() => vsState.questions.map(q => q._vsKey).join('|')") == guest.evaluate("() => vsState.questions.map(q => q._vsKey).join('|')")
        check('both peers start with the same 3 questions and length',
              same_q and host.evaluate("() => vsState.questionCount") == 3 and guest.evaluate("() => vsState.questionCount") == 3 and
              host.locator('.vs-round-dots-bar .vs-dot').count() == 3 and guest.locator('.vs-round-dots-bar .vs-dot').count() == 3,
              (same_q, host.evaluate("() => vsState.questions.length"), guest.evaluate("() => vsState.questions.length")))

        check('manifest detects same-length edits and changed options', host.evaluate("""() => {
          const hash = (stem, option) => PortalVS.buildContentManifest(
            [{stem: {ar: stem}, options: [{ar: option}], answer: 0}], 'v').content_hash;
          return hash('أ', 'ب') !== hash('ج', 'ب') && hash('أ', 'ب') !== hash('أ', 'د');
        }"""))
        guest.evaluate("""() => {
          const get = PortalVS.getRoom;
          window.outcomeReads = 0;
          PortalVS.getRoom = async (...args) => {
            const result = await get(...args);
            window.outcomeReads++;
            return result;
          };
        }""")
        host.evaluate("""() => {
          PortalVS.sendMatchEnd({matchId: vsState.matchId, status: 'completed', hostScore: 4000});
          PortalVS.sendForfeit({matchId: vsState.matchId, reason: 'forfeit'});
        }""")
        guest.wait_for_function("() => window.outcomeReads >= 2", timeout=5000)
        check('unconfirmed result and forfeit broadcasts cannot end a live match',
              guest.evaluate("() => !vsState.resultShown && !vsState.matchRecorded && vsState.matchActive"))
        # 3. Live pause: request queues until round end, hides both questions, requester resumes early ---
        guest.click('#vs-btn-pause')
        host.wait_for_function("() => !!vsState.pausePending || vsState.pause.status !== 'none'", timeout=4000)
        answer_both(pages)
        for p in pages:
            p.wait_for_selector('#vs-pause-overlay:not(.hidden)', timeout=8000)
        paused = {
            'hostHidden': host.evaluate("() => getComputedStyle(document.getElementById('vs-question-card')).visibility === 'hidden'"),
            'guestHidden': guest.evaluate("() => getComputedStyle(document.getElementById('vs-question-card')).visibility === 'hidden'"),
            'hostCanResume': host.locator('#vs-btn-resume').is_visible(),
            'guestCanResume': guest.locator('#vs-btn-resume').is_visible(),
            'guestUsed': guest.evaluate("() => vsState.pause.requestsUsed"),
            'pauseNext': host.evaluate("() => vsState.pause.nextRound"),
        }
        check('live pause starts between rounds, hides questions and lets only the requester resume',
              paused['hostHidden'] and paused['guestHidden'] and (not paused['hostCanResume']) and paused['guestCanResume'] and
              paused['guestUsed'] == 1 and paused['pauseNext'] == 1, paused)
        guest.wait_for_function(
            "() => vsState.pause.remainingMs < vsState.pause.durationMs", timeout=1500)
        guest.click('#vs-btn-resume')
        wait_round(host, 1)
        wait_round(guest, 1)
        budget = guest.evaluate("() => ({ left: vsState.pause.budgetMs, used: vsState.pause.requestsUsed })")
        check('early resume deducts only the elapsed pause time and moves both peers to round 2',
              budget['used'] == 1 and 0 < budget['left'] < 30000 and
              host.evaluate("() => vsState.roundIndex") == 1 and guest.evaluate("() => vsState.roundIndex") == 1, budget)
        presence_after_resume = [
            p.evaluate("() => ({ phase: vsState.phaseInMatch, connection: vsState.connection, matchActive: vsState.matchActive, inDisconnectGrace: !!vsState.opponentLeaveTimer })")
            for p in pages
        ]
        check('pause resume does not start a false opponent-disconnect grace',
              all(p['phase'] == 'arena' and p['connection'] == 'connected' and p['matchActive'] and not p['inDisconnectGrace'] for p in presence_after_resume),
              presence_after_resume)

        # 4. Complete the final round and verify both results --------------------------
        host.evaluate("""() => {
          const start = PortalVS.startRound;
          window.startAttempts = 0;
          PortalVS.startRound = async (...args) => {
            if (++window.startAttempts === 1) throw new Error('round_pending');
            return start(...args);
          };
        }""")
        answer_both(pages)
        wait_round(host, 2)
        wait_round(guest, 2)
        check('host retries a pending round before advancing both peers',
              host.evaluate("() => window.startAttempts === 2"))
        host.evaluate("""() => {
          const finish = PortalVS.finishMatch;
          PortalVS.finishMatch = async () => { throw new Error('offline'); };
          document.getElementById('vs-btn-retry-finish').addEventListener('click', () => {
            PortalVS.finishMatch = finish;
          }, {capture: true, once: true});
        }""")
        answer_both(pages, pick_for=lambda p, ans: ans if p is host else (ans + 1) % 4)
        host.wait_for_selector('#vs-btn-retry-finish:visible', timeout=15000)
        check('failed finish offers retry without recording a result',
              host.evaluate("() => vsState.finishError && !vsState.matchRecorded"))
        host.click('#vs-btn-retry-finish')
        host.wait_for_selector('#vs-result:not(.hidden)', timeout=15000)
        guest.wait_for_selector('#vs-result:not(.hidden)', timeout=15000)
        guest.wait_for_function("() => vsState.matchRecorded", timeout=3000)
        res = {
            'hostTitle': host.locator('#vs-result-title').inner_text(),
            'guestTitle': guest.locator('#vs-result-title').inner_text(),
            'hostScore': host.locator('#vs-final-p1-score').inner_text(),
            'guestViewHostScore': guest.locator('#vs-final-p2-score').inner_text(),
            'guestOwnScore': guest.locator('#vs-final-p1-score').inner_text(),
            'hostMatches': host.evaluate("() => PortalVSMatches.loadMatches().filter(m => m.questionCount === 3 && m.arena === 'live')"),
            'guestMatches': guest.evaluate("() => PortalVSMatches.loadMatches().filter(m => m.questionCount === 3 && m.arena === 'live')"),
            'guestState': guest.evaluate("() => ({my:vsState.myScore, opp:vsState.oppScore, role:vsState.role, p1:document.getElementById('vs-final-p1-score').textContent, p2:document.getElementById('vs-final-p2-score').textContent})"),
            'hostState': host.evaluate("() => ({my:vsState.myScore, opp:vsState.oppScore, role:vsState.role, p1:document.getElementById('vs-final-p1-score').textContent, p2:document.getElementById('vs-final-p2-score').textContent})"),
        }
        check('both peers show mirrored scores and a completed live result',
              res['hostTitle'] == 'فوز' and 'خسارة' in res['guestTitle'] and
              res['hostScore'] == res['guestViewHostScore'] and
              res['guestViewHostScore'] != res['guestOwnScore'] and int(res['hostScore']) > 0, res)
        check('live match is recorded once per player with the chosen length',
              len(res['hostMatches']) == 1 and len(res['guestMatches']) == 1 and
              res['hostMatches'][0]['outcome'] == 'win' and res['guestMatches'][0]['outcome'] == 'loss', res)
        host.click('#vs-btn-review')
        host.wait_for_selector('#vs-review:not(.hidden)')
        check('live review renders one card per question with all four options and opponent markers',
              host.locator('.vs-review-card').count() == 3 and host.locator('.vs-review-option').count() == 12 and
              host.locator('.vs-review-option.is-opp').count() >= 1 and host.locator('.vs-review-option.is-correct').count() == 3,
              (host.locator('.vs-review-card').count(), host.locator('.vs-review-option').count(), host.locator('.vs-review-option.is-opp').count()))
        host.click('#vs-btn-review')

        # 5. Live rematch request/accept creates one shared new room --------------------
        guest.click('#vs-btn-rematch')
        host.wait_for_selector('#vs-rematch-prompt:not(.hidden)', timeout=8000)
        prompt_text = host.locator('#vs-rematch-text').inner_text()
        host.click('#vs-btn-rematch-accept')
        wait_round(host, 0)
        wait_round(guest, 0)
        rematch = {
            'prompt': prompt_text,
            'hostCode': host.evaluate("() => vsState.room && vsState.room.code"),
            'guestCode': guest.evaluate("() => vsState.room && vsState.room.code"),
            'same': host.evaluate("() => vsState.questions.map(q=>q._vsKey).join('|')") == guest.evaluate("() => vsState.questions.map(q=>q._vsKey).join('|')"),
            'count': host.evaluate("() => vsState.questionCount"),
        }
        check('accepting a live rematch starts a fresh shared room with the same settings',
              'طلب' in rematch['prompt'] and rematch['hostCode'] != code2 and rematch['hostCode'] == rematch['guestCode'] and rematch['same'] and rematch['count'] == 3, rematch)

        # 6. Intentional forfeit: leaver lobby, opponent wins with performance only -----
        host.click('#vs-btn-leave')
        host.wait_for_selector('#vs-leave-modal:not(.hidden)')
        host.click('#vs-leave-go')
        host.wait_for_function("() => !document.getElementById('vs-lobby').classList.contains('hidden')", timeout=10000)
        guest.wait_for_selector('#vs-result:not(.hidden)', timeout=10000)
        forfeit = {
            'title': guest.locator('#vs-result-title').inner_text(),
            'reason': guest.locator('#vs-result-reason').inner_text(),
            'note': guest.locator('#vs-result-reward-note').inner_text(),
            'guestMatches': guest.evaluate("() => PortalVSMatches.loadMatches().filter(m => m.arena === 'live')"),
            'hostMatches': host.evaluate("() => PortalVSMatches.loadMatches().filter(m => m.arena === 'live')"),
        }
        gwin = [m for m in forfeit['guestMatches'] if m.get('forfeitWin')]
        hloss = [m for m in forfeit['hostMatches'] if m.get('forfeit')]
        check('forfeit gives the opponent a win by forfeit without a win bonus',
              forfeit['title'] == 'فزت بالتحدي' and 'انسحاب' in forfeit['reason'] and 'لا مكافأة فوز' in forfeit['note'] and
              len(gwin) == 1 and len(hloss) == 1 and hloss[0]['outcome'] == 'loss', forfeit)
        check('forfeiting player gets a loss with zero weekly contribution',
              guest.evaluate("""() => {
                const m = PortalVSMatches.loadMatches().filter(x => x.forfeitWin).pop();
                if (!m) return null;
                const w = PortalVSMatches.computeWeek([m], m.weekId);
                return w.records[0].bonus;
              }""") == 0, forfeit)

        # 7. Unexpected disconnect: grace banner + automatic return without losing time ---
        host.click('#vs-tab-live')
        host.wait_for_selector('#vs-panel-live:not(.hidden)')
        host.click('#vs-btn-create-room')
        host.wait_for_selector('#vs-waiting:not(.hidden)', timeout=15000)
        code3 = host.locator('#vs-waiting-code').inner_text().strip()
        guest.click('#vs-btn-exit') if guest.locator('#vs-btn-exit').is_visible() else None
        guest.wait_for_function("() => !document.getElementById('vs-lobby').classList.contains('hidden')", timeout=5000)
        guest.click('#vs-tab-live')
        for i, d in enumerate(code3):
            guest.fill('#vs-pin-%d' % (i + 1), d)
        guest.click('#vs-btn-join-room')
        wait_round(host, 0)
        wait_round(guest, 0)
        guest.evaluate("() => window.PortalVS.leaveRoom()")
        host.wait_for_function("() => document.getElementById('vs-connection-banner') && !document.getElementById('vs-connection-banner').classList.contains('hidden')", timeout=6000)
        banner = host.locator('#vs-connection-banner').inner_text()
        frozen_timer = host.locator('#vs-timer-text').inner_text()
        frozen_state = host.evaluate("() => ({ stopped: vsState.roundTimer === null, remaining: vsState.opponentLeaveFrozenMs })")
        host.wait_for_timeout(150)
        frozen_timer_after_tick = host.locator('#vs-timer-text').inner_text()
        guest.evaluate("() => window.__portal.getVsUI().retryConnection()")
        host.wait_for_function("() => document.getElementById('vs-connection-banner').classList.contains('hidden')", timeout=8000)
        resumed_state = host.evaluate("() => ({ running: !!vsState.roundTimer, remaining: vsState.roundDeadlineMs - Date.now() })")
        check('opponent disconnect shows a grace countdown, freezes the round, and reconnecting resumes it',
              'انقطع اتصال المنافس' in banner and frozen_state['stopped'] and frozen_state['remaining'] > 0 and
              frozen_timer == frozen_timer_after_tick and
              resumed_state['running'] and
              frozen_state['remaining'] - resumed_state['remaining'] < 1000 and
              resumed_state['remaining'] <= frozen_state['remaining'] + 100 and
              host.evaluate("() => vsState.matchActive && !!vsState.room && !vsState.resultShown"),
              (banner, frozen_timer, frozen_timer_after_tick, frozen_state, resumed_state))

        host.locator('.vs-opt-btn').nth(1).click()
        host.reload(wait_until='domcontentloaded')
        host.wait_for_function('() => window.__portal?.S.index && Object.keys(__portal.S.banks || {}).length > 0')
        host.add_script_tag(path=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fake_vs_backend.js'))
        host.evaluate("(u) => window.__installFakeVsBackend(u)", users[0])
        host.evaluate("() => window.__portal.getVsUI().resumeFromPrompt()")
        host.wait_for_selector('#vs-arena:not(.hidden)', timeout=10000)
        check('active host reload keeps the chosen answer locked until the opponent responds',
              host.evaluate("() => vsState.myLockedIn && vsState.myPick === 1 && !vsState.resolved") and
              host.locator('.vs-opt-btn:disabled').count() == 4)
        # Cleanup: forfeit host so no timers stay alive.
        host.click('#vs-btn-leave')
        host.wait_for_selector('#vs-leave-modal:not(.hidden)')
        host.click('#vs-leave-go')
        host.wait_for_timeout(400)
        check('no runtime errors during live room checks', not errors[0] and not errors[1], (errors[0][:2], errors[1][:2]))
    finally:
        browser.close()
        pw.stop()


def run():
    run_pure_and_bot()
    run_live_flow()
    return common.report()


if __name__ == '__main__':
    sys.exit(run())
