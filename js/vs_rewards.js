/* MCQ Portal — vs_rewards.js
 * Weekly VS contribution ledger. A qualified match's newly-correct answers
 * are normalised to that match's ceiling and turn into up to 4 * (count / 5)
 * weekly points. Bonus: 1 for a win / 0.5 for a tie when enough newly-correct
 * questions were answered (60% of the chosen length). Only the first 5
 * completed, non-forfeit matches of a local day are eligible; weekly total is
 * capped at 75 points. Matches live in localStorage and sync with cloud backup.
 */
(function (global) {
  'use strict';

  var LS_MATCHES = 'portal_vs_matches_v1';
  var PERF_MAX = 4;
  var WIN_BONUS = 1;
  var TIE_BONUS = 0.5;
  var DAILY_LIMIT = 5;
  var WEEKLY_CAP = 75;
  var MAX_SCORE = 6000;
  var MAX_STORED = 500;
  var QUESTION_COUNTS = [3, 5, 7, 10];
  var COUNT_META = {
    3: { maxScore: 4000, maxPerf: 2.4, minNewCorrect: 2 },
    5: { maxScore: 6000, maxPerf: 4, minNewCorrect: 3 },
    7: { maxScore: 8000, maxPerf: 5.6, minNewCorrect: 5 },
    10: { maxScore: 11000, maxPerf: 8, minNewCorrect: 6 }
  };

  function normalizeQuestionCount(count) {
    var n = Number(count);
    return QUESTION_COUNTS.indexOf(n) >= 0 ? n : 5;
  }
  function maxScoreForCount(count) {
    return COUNT_META[normalizeQuestionCount(count)].maxScore;
  }
  function maxPerfForCount(count) {
    return COUNT_META[normalizeQuestionCount(count)].maxPerf;
  }
  function minNewCorrectForCount(count) {
    return COUNT_META[normalizeQuestionCount(count)].minNewCorrect;
  }

  function round4(v) {
    return Math.round((Number(v) || 0) * 10000) / 10000;
  }
  function round2(v) {
    return Math.round((Number(v) || 0) * 100) / 100;
  }
  function weekId(ts) {
    var t = ts ? new Date(ts) : new Date();
    var day = (t.getDay() + 6) % 7;
    t.setHours(0, 0, 0, 0);
    t.setDate(t.getDate() - day);
    var m = String(t.getMonth() + 1), d = String(t.getDate());
    return t.getFullYear() + '-' + (m.length < 2 ? '0' + m : m) + '-' + (d.length < 2 ? '0' + d : d);
  }
  function dayKey(ts) {
    var t = new Date(ts);
    if (isNaN(t.getTime())) return 'invalid';
    var m = String(t.getMonth() + 1), d = String(t.getDate());
    return t.getFullYear() + '-' + (m.length < 2 ? '0' + m : m) + '-' + (d.length < 2 ? '0' + d : d);
  }

  function normalizeMatch(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var id = String(raw.id || '');
    if (!id) return null;
    var t = Number(raw.t) || 0;
    if (!t) return null;
    var answers = Array.isArray(raw.answers) ? raw.answers.filter(function (a) {
      return a && typeof a === 'object';
    }).map(function (a) {
      return {
        key: String(a.key || a.qKey || ''),
        correct: !!a.correct,
        score: Math.max(0, Math.min(2000, Number(a.score) || 0)),
        timeMs: Math.max(0, Math.min(30000, Number(a.timeMs) || 0))
      };
    }) : [];
    var count = (raw.questionCount !== undefined && raw.questionCount !== null)
      ? normalizeQuestionCount(raw.questionCount)
      : (QUESTION_COUNTS.indexOf(answers.length) >= 0 ? answers.length : 5);
    var maxScore = maxScoreForCount(count);
    var myScore = Math.max(0, Math.min(maxScore, Number(raw.myScore) || 0));
    var oppScore = Math.max(0, Math.min(maxScore, Number(raw.oppScore) || 0));
    var outcome = raw.outcome === 'win' || raw.outcome === 'loss' || raw.outcome === 'tie'
      ? raw.outcome : (myScore > oppScore ? 'win' : (myScore < oppScore ? 'loss' : 'tie'));
    return {
      id: id,
      t: t,
      weekId: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.weekId || '')) ? raw.weekId : weekId(t),
      subjectId: String(raw.subjectId || ''),
      subjectTitle: String(raw.subjectTitle || ''),
      arena: raw.arena === 'live' ? 'live' : 'bot',
      opponentId: String(raw.opponentId || ''),
      opponentName: String(raw.opponentName || 'المنافس'),
      questionCount: count,
      myScore: myScore,
      oppScore: oppScore,
      outcome: outcome,
      completed: raw.completed !== false,
      forfeit: raw.forfeit === true,
      forfeitWin: raw.forfeitWin === true,
      answers: answers
    };
  }

  function loadMatches() {
    try {
      var raw = JSON.parse(global.localStorage.getItem(LS_MATCHES) || '[]');
      if (!Array.isArray(raw)) return [];
      return raw.map(normalizeMatch).filter(Boolean).sort(function (a, b) {
        return (a.t - b.t) || a.id.localeCompare(b.id);
      });
    } catch (e) {
      return [];
    }
  }

  function saveMatches(list) {
    var clean = (Array.isArray(list) ? list : []).map(normalizeMatch).filter(Boolean)
      .sort(function (a, b) { return (a.t - b.t) || a.id.localeCompare(b.id); });
    if (clean.length > MAX_STORED) clean = clean.slice(-MAX_STORED);
    try {
      global.localStorage.setItem(LS_MATCHES, JSON.stringify(clean));
    } catch (e) { /* storage may be full; caller still gets the computed reward */ }
    return clean;
  }

  // Compute rewards for one week. Matches are walked in chronological order;
  // a question only contributes once per week, and day counts are local-time.
  // A forfeit is never qualified and never earns anything; a win caused by
  // the opponent's forfeit keeps the performance points only, never bonus.
  function computeWeek(matches, wid) {
    wid = wid || weekId(Date.now());
    var weekMatches = (Array.isArray(matches) ? matches : []).map(normalizeMatch).filter(Boolean)
      .filter(function (m) { return (m.weekId || weekId(m.t)) === wid; })
      .sort(function (a, b) { return (a.t - b.t) || a.id.localeCompare(b.id); });

    var seenAnswers = {};
    var dayCounts = {};
    var weeklyAwarded = 0;
    var bonus = 0, performance = 0, capped = false;
    var correct = 0, total = 0, timeSum = 0, timeCount = 0;
    var wins = 0, losses = 0, ties = 0, eligible = 0;
    var perSubject = {}, records = [];

    weekMatches.forEach(function (m) {
      if (m.completed) {
        total += m.answers.length;
        m.answers.forEach(function (a) {
          if (a.correct) correct++;
          if (a.timeMs > 0) { timeSum += a.timeMs; timeCount++; }
        });
        if (m.outcome === 'win') wins++;
        else if (m.outcome === 'loss') losses++;
        else ties++;
      }
      var day = dayKey(m.t);
      var usedToday = dayCounts[day] || 0;
      var qualified = m.completed && !m.forfeit && usedToday < DAILY_LIMIT;
      if (qualified) { dayCounts[day] = usedToday + 1; eligible++; }

      var newCorrect = 0, newScore = 0;
      if (qualified) {
        m.answers.forEach(function (a) {
          if (!a.correct || !a.key || seenAnswers[a.key]) return;
          // Mark as soon as a qualified match uses the question, even if the
          // weekly cap later withholds its points: replaying cannot farm it.
          seenAnswers[a.key] = 1;
          newCorrect++;
          newScore += a.score;
        });
      }
      var count = m.questionCount;
      var maxScore = maxScoreForCount(count);
      var perfCap = maxPerfForCount(count); // 4 * count / 5
      var perfRaw = qualified ? (newScore / maxScore) * perfCap : 0;
      var needed = minNewCorrectForCount(count);
      var bonusRaw = (qualified && !m.forfeitWin && newCorrect >= needed)
        ? (m.outcome === 'win' ? WIN_BONUS : (m.outcome === 'tie' ? TIE_BONUS : 0)) : 0;
      var remaining = Math.max(0, WEEKLY_CAP - weeklyAwarded);
      var rawTotal = perfRaw + bonusRaw;
      var awarded = Math.min(rawTotal, remaining);
      if (rawTotal > remaining + 1e-9) capped = true;
      // Split the capped amount proportionally so the ledger's performance and
      // bonus columns always add up to the awarded contribution.
      var scale = rawTotal > 0 ? (awarded / rawTotal) : 0;
      var perfAwarded = round4(perfRaw * scale);
      var bonusAwarded = round4(bonusRaw * scale);
      performance = round4(performance + perfAwarded);
      bonus = round4(bonus + bonusAwarded);
      weeklyAwarded = round4(weeklyAwarded + perfAwarded + bonusAwarded);

      if (m.subjectId) {
        if (!perSubject[m.subjectId]) {
          perSubject[m.subjectId] = { title: m.subjectTitle || m.subjectId, reward: 0, matches: 0, wins: 0, losses: 0, ties: 0 };
        }
        var ps = perSubject[m.subjectId];
        ps.reward = round4(ps.reward + perfAwarded + bonusAwarded);
        ps.matches++;
        if (m.outcome === 'win') ps.wins++;
        else if (m.outcome === 'loss') ps.losses++;
        else ps.ties++;
      }
      records.push({
        id: m.id,
        t: m.t,
        outcome: m.outcome,
        questionCount: count,
        qualified: qualified,
        newCorrect: newCorrect,
        performance: perfAwarded,
        bonus: bonusAwarded,
        reward: round4(perfAwarded + bonusAwarded),
        capped: rawTotal > remaining + 1e-9
      });
    });

    return {
      weekId: wid,
      played: weekMatches.length,
      eligible: eligible,
      wins: wins,
      losses: losses,
      ties: ties,
      correct: correct,
      total: total,
      accuracy: total ? Math.round((correct / total) * 100) : null,
      avgTimeMs: timeCount ? Math.round(timeSum / timeCount) : 0,
      performance: round4(performance),
      bonus: round4(bonus),
      reward: round4(performance + bonus),
      cap: WEEKLY_CAP,
      capped: capped,
      perSubject: perSubject,
      records: records,
      matches: weekMatches
    };
  }

  function weeklySummary(ts) {
    var matches = loadMatches();
    return computeWeek(matches, weekId(ts || Date.now()));
  }

  function recordMatch(input) {
    input = input || {};
    var matches = loadMatches();
    var existing = input.id ? matches.find(function (m) { return m.id === input.id; }) : null;
    var isNew = !existing;
    if (!existing) {
      var m = normalizeMatch(input);
      if (!m) throw new Error('invalid-vs-match');
      matches.push(m);
      saveMatches(matches);
      matches = loadMatches();
      existing = matches.find(function (x) { return x.id === m.id; }) || m;
    }
    var summary = computeWeek(matches, existing.weekId || weekId(existing.t));
    var rec = summary.records.find(function (r) { return r.id === existing.id; }) || null;
    return {
      match: existing,
      weekly: summary,
      record: rec,
      reward: rec ? rec.reward : 0,
      isNew: isNew
    };
  }

  function mergeMatches(a, b) {
    var byId = {};
    [a, b].forEach(function (arr) {
      (Array.isArray(arr) ? arr : []).forEach(function (raw) {
        var m = normalizeMatch(raw);
        if (!m) return;
        if (!byId[m.id] || m.t < byId[m.id].t) byId[m.id] = m;
      });
    });
    return Object.keys(byId).map(function (k) { return byId[k]; }).sort(function (x, y) {
      return (x.t - y.t) || x.id.localeCompare(y.id);
    }).slice(-MAX_STORED);
  }

  function clearMatches() {
    try { global.localStorage.removeItem(LS_MATCHES); } catch (e) { /* optional */ }
  }

  global.PortalVSMatches = {
    LS_KEY: LS_MATCHES,
    PERF_MAX: PERF_MAX,
    WIN_BONUS: WIN_BONUS,
    TIE_BONUS: TIE_BONUS,
    DAILY_LIMIT: DAILY_LIMIT,
    WEEKLY_CAP: WEEKLY_CAP,
    MAX_SCORE: MAX_SCORE,
    QUESTION_COUNTS: QUESTION_COUNTS,
    normalizeQuestionCount: normalizeQuestionCount,
    maxScoreForCount: maxScoreForCount,
    maxPerfForCount: maxPerfForCount,
    minNewCorrectForCount: minNewCorrectForCount,
    weekId: weekId,
    dayKey: dayKey,
    loadMatches: loadMatches,
    saveMatches: saveMatches,
    normalizeMatch: normalizeMatch,
    computeWeek: computeWeek,
    weeklySummary: weeklySummary,
    recordMatch: recordMatch,
    mergeMatches: mergeMatches,
    clearMatches: clearMatches,
    round2: round2,
    round4: round4
  };
})(window);
