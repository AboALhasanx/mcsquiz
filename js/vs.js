/* 1v1 Real-Time Competitive Mode (VS Mode) for MCSQuiz.
 * Powered by Supabase Realtime (Broadcast + Presence) on Elixir/Phoenix WebSockets.
 * Deterministic PRNG seeding for identical question permutation, two-phase
 * reveal, count-aware scoring and a reconnecting room channel.
 */
(function (global) {
  'use strict';

  var CLIENT_URL = './vendor/npm/supabase-js.js';
  var clientPromise = null;
  var injectedClient = null;
  var currentChannel = null;
  var currentRoomId = null;
  var currentRole = null;
  var currentPlayer = null;
  var currentRoomToken = null;
  var currentHandlers = {};
  var channelSeq = 0;

  function cfg() {
    var c = global.PORTAL_SUPABASE || {};
    return { url: (c.url || '').trim(), key: (c.key || '').trim() };
  }

  function configured() {
    var c = cfg();
    return !!(c.url && c.key);
  }

  function _setClient(c) {
    injectedClient = c;
    clientPromise = null;
  }

  async function client() {
    if (injectedClient) return injectedClient;
    if (!clientPromise) {
      clientPromise = (async function () {
        var c = cfg();
        if (!c.url || !c.key) throw new Error('not-configured');
        var mod = await import(CLIENT_URL);
        var uid = '';
        try {
          var a = global.PortalCloud && global.PortalCloud.account ? global.PortalCloud.account() : null;
          uid = a ? ('u:' + a.id) : '';
        } catch (e) { // audit-ignore: optional user extraction
          uid = '';
        }
        return mod.createClient(c.url, c.key, { global: { headers: { 'x-portal-user': uid } } });
      })().catch(function (e) {
        clientPromise = null;
        throw e;
      });
    }
    return clientPromise;
  }

  // Deterministic Mulberry32 32-bit PRNG
  function mulberry32(seed) {
    return function () {
      var t = seed += 0x6D2B79F5;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var ROUND_MS = 30000;
  var QUESTION_COUNTS = [3, 5, 7, 10];
  var DEFAULT_QUESTION_COUNT = 5;
  var PAUSE_BUDGET_MS = 30000;
  var PAUSE_MAX_REQUESTS = 2;
  var RECONNECT_GRACE_MS = 15000;
  var RECONNECT_TOTAL_MS = 45000;
  var PERF_PER_QUESTION = 0.8; // 4 weekly points for 5 questions
  var MAX_MATCH_SCORE = 1000 * (DEFAULT_QUESTION_COUNT + 1); // 6000
  var COUNT_META = {
    3: { count: 3, label: 'قصير', name: 'قصير', maxScore: 4000, maxPerf: 2.4, minNewCorrect: 2, seconds: 90 },
    5: { count: 5, label: 'متوازن', name: 'متوازن', maxScore: 6000, maxPerf: 4, minNewCorrect: 3, seconds: 150 },
    7: { count: 7, label: 'مطوّل', name: 'مطوّل', maxScore: 8000, maxPerf: 5.6, minNewCorrect: 5, seconds: 210 },
    10: { count: 10, label: 'مكثّف', name: 'مكثّف', maxScore: 11000, maxPerf: 8, minNewCorrect: 6, seconds: 300 }
  };

  function normalizeQuestionCount(count) {
    var n = Number(count);
    return QUESTION_COUNTS.indexOf(n) >= 0 ? n : DEFAULT_QUESTION_COUNT;
  }
  function maxScoreForCount(count) {
    var n = normalizeQuestionCount(count);
    return COUNT_META[n].maxScore;
  }
  function maxPerfForCount(count) {
    return COUNT_META[normalizeQuestionCount(count)].maxPerf;
  }
  function minNewCorrectForCount(count) {
    return COUNT_META[normalizeQuestionCount(count)].minNewCorrect;
  }
  function countMeta(count) {
    return COUNT_META[normalizeQuestionCount(count)];
  }

  function round4(v) {
    return Math.round((Number(v) || 0) * 10000) / 10000;
  }

  function hashString(str) {
    var h = 2166136261;
    var s = String(str == null ? '' : str);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function questionStemText(q) {
    if (!q) return '';
    var s = q.stem || q.question || q.text || '';
    if (typeof s === 'object') return String(s.ar || '') + '|' + String(s.en || '');
    return String(s);
  }

  function questionFingerprint(q) {
    if (!q) return '';
    var t = questionStemText(q).toLowerCase().replace(/\s+/g, ' ').trim();
    if (!t) t = String(q.id || '');
    return t;
  }

  // Deterministically selects and shuffles questions according to room seed.
  // Sort first so two peers that loaded banks in a different order still see
  // the same questions in the same order.
  function pickVsQuestions(allQuestions, seed, count) {
    count = Math.max(1, Number(count) || DEFAULT_QUESTION_COUNT);
    if (!Array.isArray(allQuestions) || allQuestions.length === 0) return [];
    var rng = mulberry32(seed);
    var pool = allQuestions.slice().sort(function (a, b) {
      return String((a && (a._vsKey || a.id)) || '').localeCompare(String((b && (b._vsKey || b.id)) || ''));
    });
    for (var i = pool.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var temp = pool[i];
      pool[i] = pool[j];
      pool[j] = temp;
    }
    var out = [], seen = {};
    for (var k = 0; k < pool.length && out.length < Math.min(count, pool.length); k++) {
      var fp = questionFingerprint(pool[k]);
      if (fp && seen[fp]) continue;
      if (fp) seen[fp] = 1;
      out.push(pool[k]);
    }
    return out;
  }

  // Balanced deterministic picker: one question per chapter (full subject) or
  // per topic bank (single chapter) before filling any remaining slots.
  // Optional opts.avoidKeys puts recently seen questions behind fresh ones
  // without ever starving a small pool. Identical stems are never repeated.
  function pickBalancedQuestions(pool, seed, count, groupKey, opts) {
    count = Math.max(1, Number(count) || DEFAULT_QUESTION_COUNT);
    opts = opts || {};
    if (!Array.isArray(pool) || !pool.length) return [];
    var avoid = {};
    (Array.isArray(opts.avoidKeys) ? opts.avoidKeys : []).forEach(function (k) { avoid[String(k)] = 1; });
    var rng = mulberry32(seed);
    var sorted = pool.slice().sort(function (a, b) {
      return String((a && a._vsKey) || '').localeCompare(String((b && b._vsKey) || ''));
    });
    var groups = {}, order = [], seenFp = {};
    sorted.forEach(function (q) {
      var fp = questionFingerprint(q);
      if (fp) {
        if (seenFp[fp]) return;
        seenFp[fp] = 1;
      }
      var g = String((q && groupKey && q[groupKey]) || (q && q._vsTopic) || (q && q._vsChapter) || 'all');
      if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push(q);
    });
    order.sort();
    for (var i = order.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = order[i]; order[i] = order[j]; order[j] = t;
    }
    order.forEach(function (g) {
      var arr = groups[g];
      for (var k = arr.length - 1; k > 0; k--) {
        var m = Math.floor(rng() * (k + 1));
        var tmp = arr[k]; arr[k] = arr[m]; arr[m] = tmp;
      }
      if (Object.keys(avoid).length) {
        var fresh = [], old = [];
        arr.forEach(function (q) {
          if (avoid[String(q && q._vsKey)]) old.push(q); else fresh.push(q);
        });
        groups[g] = fresh.concat(old);
      }
    });
    var picked = [], seenKey = {};
    var probes = order.map(function () { return 0; });
    var cursor = 0;
    function take() {
      for (var step = 0; step < order.length; step++) {
        var g = (cursor + step) % order.length;
        var arr = groups[order[g]];
        while (probes[g] < arr.length) {
          var q = arr[probes[g]++];
          var key = String((q && q._vsKey) || (q && q.id) || 'q') + '|' + g;
          var fp2 = questionFingerprint(q);
          var fpKey = fp2 ? ('fp|' + fp2) : '';
          if (seenKey[key] || (fpKey && seenKey[fpKey])) continue;
          seenKey[key] = 1;
          if (fpKey) seenKey[fpKey] = 1;
          picked.push(q);
          cursor = (g + 1) % order.length;
          return true;
        }
      }
      return false;
    }
    while (picked.length < count && take()) {}
    return picked;
  }

  // Stable manifest used by both live peers before the match starts.
  function buildContentManifest(questions, version) {
    var list = Array.isArray(questions) ? questions : [];
    var parts = list.map(function (q) {
      return [
        String((q && q._vsKey) || ''),
        String((q && q.id) || ''),
        String((q && typeof q.answer === 'number') ? q.answer : ''),
        questionStemText(q),
        (q && q.options || []).map(function (o) {
          return o && typeof o === 'object' ? [o.ar, o.en] : o;
        }),
        String((q && q._vsTopic) || '')
      ];
    });
    return {
      question_count: list.length,
      content_version: String(version == null ? '' : version),
      content_hash: hashString('v2|' + (version == null ? '' : version) + '|' + JSON.stringify(parts)),
      question_keys: list.map(function (q) { return String((q && q._vsKey) || ''); }),
      question_answers: list.map(function (q) { return (q && typeof q.answer === 'number') ? q.answer : 0; })
    };
  }

  // Scoring: 70% for correctness, 30% for speed (max 1000 per regular question,
  // doubled on the final round). Wrong = 0. The match ceiling depends on length.
  function computeScore(isCorrect, timeTakenMs, totalTimeMs, isFinal) {
    if (!isCorrect) return 0;
    totalTimeMs = totalTimeMs || ROUND_MS;
    var taken = Math.max(0, Math.min(totalTimeMs, Number(timeTakenMs) || 0));
    var ratio = Math.max(0, Math.min(1, (totalTimeMs - taken) / totalTimeMs));
    var base = 700 + Math.floor(300 * ratio);
    return isFinal ? base * 2 : base;
  }

  async function rpc(name, params, errorCode) {
    var request = Object.assign({}, params || {});
    // Capture the capability before any await: callers may leave the room
    // immediately after starting a best-effort RPC.
    if (request.p_room_id && request.p_room_token == null) {
      request.p_room_token = currentRoomToken;
    }
    var sb = await client();
    var r = await sb.rpc(name, request);
    if (r && r.error) throw new Error(r.error.message || errorCode || 'rpc-failed');
    var data = r ? r.data : null;
    if (data && data.ok === false) throw new Error(data.error || errorCode || 'rpc-failed');
    return data;
  }

  // RPC: Create a new room with 4-digit code and challenge settings.
  async function createRoom(subjectId, chapterId, hostId, hostName, hostAvatar, opts) {
    opts = (typeof opts === 'number') ? { questionCount: opts } : (opts || {});
    var count = normalizeQuestionCount(opts.questionCount);
    var data = await rpc('portal_create_vs_room', {
      p_subject: subjectId,
      p_chapter: chapterId,
      p_host_id: hostId,
      p_host_name: hostName || 'مضيف',
      p_host_avatar: hostAvatar || '',
      p_question_count: count,
      p_content_version: String(opts.contentVersion == null ? '' : opts.contentVersion),
      p_content_hash: String(opts.contentHash == null ? '' : opts.contentHash)
    }, 'create-failed');
    if (!data || data.ok !== true || !data.room_id || !data.code) {
      throw new Error((data && data.error) || 'create-failed');
    }
    if (!data.host_token) throw new Error('room_token_missing');
    data.room_token = data.host_token;
    currentRoomToken = data.room_token;
    if (data.question_count === undefined) data.question_count = count;
    return data;
  }

  // RPC: Join room by 4-digit code (also returns own room for rejoin).
  async function joinRoom(code, guestId, guestName, guestAvatar, roomToken) {
    // Reuse the current capability for same-session rejoin. A fresh guest
    // join can safely send an unrelated token; the server ignores it when
    // assigning a new guest capability.
    var capability = roomToken || currentRoomToken || null;
    var data = await rpc('portal_join_vs_room', {
      p_code: String(code).trim(),
      p_guest_id: guestId,
      p_guest_name: guestName || 'ضيف',
      p_guest_avatar: guestAvatar || '',
      p_room_token: capability
    }, 'room_not_found');
    if (!data || data.ok !== true || !data.room_id || !data.seed) {
      throw new Error((data && data.error) || 'room_not_found');
    }
    data.room_token = data.room_token || capability;
    if (!data.room_token) throw new Error('room_token_missing');
    currentRoomToken = data.room_token;
    if (data.question_count === undefined) data.question_count = DEFAULT_QUESTION_COUNT;
    return data;
  }

  async function getRoom(roomId, playerId) {
    return rpc('portal_get_vs_room', { p_room_id: roomId, p_player_id: playerId }, 'room_not_found');
  }

  async function cancelRoom(roomId, playerId) {
    return rpc('portal_cancel_vs_room', { p_room_id: roomId, p_player_id: playerId }, 'cancel-failed');
  }

  async function leaveRoomRpc(roomId, playerId) {
    return rpc('portal_leave_vs_room', { p_room_id: roomId, p_player_id: playerId }, 'leave-failed');
  }

  async function markReady(roomId, playerId, manifest) {
    return rpc('portal_vs_mark_ready', {
      p_room_id: roomId,
      p_player_id: playerId,
      p_manifest: manifest || null
    }, 'ready-failed');
  }

  async function startRound(roomId, playerId, roundIndex) {
    return rpc('portal_vs_start_round', {
      p_room_id: roomId,
      p_player_id: playerId,
      p_round_index: roundIndex
    }, 'start-round-failed');
  }

  async function submitAnswer(roomId, playerId, roundIndex, pick, timeMs) {
    return rpc('portal_vs_submit_answer', {
      p_room_id: roomId,
      p_player_id: playerId,
      p_round_index: roundIndex,
      p_pick: pick,
      p_time_ms: timeMs
    }, 'answer-failed');
  }

  async function forfeitMatch(roomId, playerId, reason) {
    return rpc('portal_vs_forfeit_match', {
      p_room_id: roomId,
      p_player_id: playerId,
      p_reason: reason || 'forfeit'
    }, 'forfeit-failed');
  }

  async function touchRoom(roomId, playerId) {
    return rpc('portal_vs_touch_room', {
      p_room_id: roomId,
      p_player_id: playerId
    }, 'room-heartbeat-failed');
  }

  async function claimDisconnect(roomId, playerId) {
    return rpc('portal_vs_claim_disconnect', {
      p_room_id: roomId,
      p_player_id: playerId
    }, 'disconnect-claim-failed');
  }

  // RPC: Conclude match. New client passes p_player_id; the server derives
  // the verified totals from stored answers. Legacy 4-arg calls stay accepted.
  async function finishMatch(roomId, hostScore, guestScore, winnerId, playerId) {
    var params = {
      p_room_id: roomId,
      p_host_score: hostScore,
      p_guest_score: guestScore,
      p_winner_id: winnerId,
      p_player_id: playerId || null
    };
    var data = await rpc('portal_finish_vs_match', params, 'finish-failed');
    if (!data || data.ok !== true) throw new Error((data && data.error) || 'finish-failed');
    return data;
  }

  var BROADCAST_EVENTS = {
    vs_ready: 'onOpponentReady',
    vs_countdown: 'onOpponentCountdown',
    vs_start_round: 'onStartRound',
    vs_locked_in: 'onOpponentLockedIn',
    vs_reveal: 'onOpponentReveal',
    vs_reaction: 'onOpponentReaction',
    vs_pause_request: 'onOpponentPauseRequest',
    vs_pause_begin: 'onOpponentPauseBegin',
    vs_pause_end: 'onOpponentPauseEnd',
    vs_rematch_request: 'onOpponentRematchRequest',
    vs_rematch_response: 'onOpponentRematchResponse',
    vs_rematch_room: 'onOpponentRematchRoom',
    vs_forfeit: 'onOpponentForfeit',
    vs_match_end: 'onOpponentMatchEnd',
    vs_sync_request: 'onOpponentSyncRequest',
    vs_sync_state: 'onOpponentSyncState'
  };

  // Realtime Channel connection. handlers.onStatus receives connection states
  // (SUBSCRIBED / CHANNEL_ERROR / TIMED_OUT / CLOSED) so the UI can show a
  // real reconnecting state instead of waiting silently.
  async function connectRoom(roomId, role, playerInfo, handlers) {
    handlers = handlers || {};
    var sb = await client();
    var seq = ++channelSeq;
    if (currentChannel) {
      var old = currentChannel;
      currentChannel = null;
      try { old.unsubscribe(); } catch (e) { /* audit-ignore: channel cleanup */ }
    }

    var ch = sb.channel('vs_room_' + roomId, {
      config: {
        broadcast: { self: false },
        presence: { key: role }
      }
    });

    ch.on('presence', { event: 'sync' }, function () {
      if (seq !== channelSeq) return;
      var state = {};
      try { state = ch.presenceState() || {}; } catch (e) { state = {}; }
      if (handlers.onPresenceSync) handlers.onPresenceSync(state);
    });

    ch.on('presence', { event: 'leave' }, function (payload) {
      if (seq !== channelSeq) return;
      if (handlers.onPresenceLeave) handlers.onPresenceLeave(payload);
    });

    Object.keys(BROADCAST_EVENTS).forEach(function (eventName) {
      var handlerName = BROADCAST_EVENTS[eventName];
      ch.on('broadcast', { event: eventName }, function (msg) {
        if (seq !== channelSeq) return;
        var fn = handlers[handlerName];
        if (fn) fn(msg && msg.payload);
      });
    });

    ch.subscribe(function (status) {
      if (seq !== channelSeq) return;
      if (status === 'SUBSCRIBED') {
        try {
          ch.track({
            user_id: playerInfo.id,
            name: playerInfo.name,
            avatar: playerInfo.avatar || '',
            role: role,
            presenceKey: role,
            online_at: new Date().toISOString()
          });
        } catch (e) { /* audit-ignore: presence track */ }
        if (handlers.onSubscribed) handlers.onSubscribed(ch);
      }
      if (handlers.onStatus) handlers.onStatus(status);
    });

    currentChannel = ch;
    currentRoomId = roomId;
    currentRole = role;
    currentPlayer = playerInfo;
    currentHandlers = handlers;
    return ch;
  }

  function sendEvent(event, payload) {
    if (!currentChannel || typeof currentChannel.send !== 'function') return false;
    try {
      currentChannel.send({
        type: 'broadcast',
        event: event,
        payload: payload || {}
      });
      return true;
    } catch (e) { // audit-ignore: send failure is surfaced by connection state
      return false;
    }
  }

  function sendReady(ready, extra) {
    return sendEvent('vs_ready', Object.assign({ ready: !!ready }, extra || {}));
  }

  function sendCountdown(matchId, startsInMs) {
    return sendEvent('vs_countdown', { matchId: matchId || '', startsInMs: startsInMs || 3000 });
  }

  function sendStartRound(qIndex, timestamp, extra) {
    return sendEvent('vs_start_round', Object.assign({
      qIndex: qIndex,
      timestamp: timestamp || Date.now()
    }, extra || {}));
  }

  function sendLockedIn(timeMs, qIndex, extra) {
    return sendEvent('vs_locked_in', Object.assign({ timeMs: timeMs, qIndex: qIndex }, extra || {}));
  }

  function sendReveal(qIndex, pickIndex, score, timeMs, extra) {
    return sendEvent('vs_reveal', Object.assign({
      qIndex: qIndex,
      pickIndex: pickIndex,
      score: score,
      timeMs: timeMs
    }, extra || {}));
  }

  function sendReaction(type) {
    return sendEvent('vs_reaction', { type: type });
  }

  function sendPauseRequest(payload) { return sendEvent('vs_pause_request', payload); }
  function sendPauseBegin(payload) { return sendEvent('vs_pause_begin', payload); }
  function sendPauseEnd(payload) { return sendEvent('vs_pause_end', payload); }
  function sendRematchRequest(payload) { return sendEvent('vs_rematch_request', payload); }
  function sendRematchResponse(payload) { return sendEvent('vs_rematch_response', payload); }
  function sendRematchRoom(payload) { return sendEvent('vs_rematch_room', payload); }
  function sendForfeit(payload) { return sendEvent('vs_forfeit', payload); }
  function sendMatchEnd(payload) { return sendEvent('vs_match_end', payload); }
  function sendSyncRequest(payload) { return sendEvent('vs_sync_request', payload); }
  function sendSyncState(payload) { return sendEvent('vs_sync_state', payload); }

  function updatePresence(extra) {
    if (!currentChannel || typeof currentChannel.track !== 'function') return;
    if (!currentPlayer) return;
    try {
      currentChannel.track(Object.assign({
        user_id: currentPlayer.id,
        name: currentPlayer.name,
        avatar: currentPlayer.avatar || '',
        role: currentRole,
        presenceKey: currentRole,
        online_at: new Date().toISOString()
      }, extra || {}));
    } catch (e) { /* audit-ignore: optional presence update */ }
  }

  function leaveRoom() {
    channelSeq++;
    var ch = currentChannel;
    currentChannel = null;
    currentRoomId = null;
    currentRole = null;
    currentPlayer = null;
    currentRoomToken = null;
    currentHandlers = {};
    if (ch) {
      try { ch.unsubscribe(); } catch (e) { // audit-ignore: channel cleanup
        ch = null;
      }
    }
  }

  function setRoomToken(token) {
    currentRoomToken = token ? String(token) : null;
  }
  function getRoomToken() { return currentRoomToken; }

  function connectionInfo() {
    return { roomId: currentRoomId, role: currentRole, connected: !!currentChannel };
  }

  global.PortalVS = {
    configured: configured,
    createRoom: createRoom,
    joinRoom: joinRoom,
    getRoom: getRoom,
    cancelRoom: cancelRoom,
    leaveRoomRpc: leaveRoomRpc,
    markReady: markReady,
    startRound: startRound,
    submitAnswer: submitAnswer,
    forfeitMatch: forfeitMatch,
    finishMatch: finishMatch,
    touchRoom: touchRoom,
    claimDisconnect: claimDisconnect,
    connectRoom: connectRoom,
    sendReady: sendReady,
    sendCountdown: sendCountdown,
    sendStartRound: sendStartRound,
    sendLockedIn: sendLockedIn,
    sendReveal: sendReveal,
    sendReaction: sendReaction,
    sendPauseRequest: sendPauseRequest,
    sendPauseBegin: sendPauseBegin,
    sendPauseEnd: sendPauseEnd,
    sendRematchRequest: sendRematchRequest,
    sendRematchResponse: sendRematchResponse,
    sendRematchRoom: sendRematchRoom,
    sendForfeit: sendForfeit,
    sendMatchEnd: sendMatchEnd,
    sendSyncRequest: sendSyncRequest,
    sendSyncState: sendSyncState,
    updatePresence: updatePresence,
    sendEvent: sendEvent,
    leaveRoom: leaveRoom,
    setRoomToken: setRoomToken,
    getRoomToken: getRoomToken,
    connectionInfo: connectionInfo,
    ROUND_MS: ROUND_MS,
    QUESTION_COUNTS: QUESTION_COUNTS,
    DEFAULT_QUESTION_COUNT: DEFAULT_QUESTION_COUNT,
    COUNT_META: COUNT_META,
    PAUSE_BUDGET_MS: PAUSE_BUDGET_MS,
    PAUSE_MAX_REQUESTS: PAUSE_MAX_REQUESTS,
    RECONNECT_GRACE_MS: RECONNECT_GRACE_MS,
    RECONNECT_TOTAL_MS: RECONNECT_TOTAL_MS,
    PERF_PER_QUESTION: PERF_PER_QUESTION,
    MAX_MATCH_SCORE: MAX_MATCH_SCORE,
    normalizeQuestionCount: normalizeQuestionCount,
    maxScoreForCount: maxScoreForCount,
    maxPerfForCount: maxPerfForCount,
    minNewCorrectForCount: minNewCorrectForCount,
    countMeta: countMeta,
    hashString: hashString,
    questionFingerprint: questionFingerprint,
    buildContentManifest: buildContentManifest,
    pickVsQuestions: pickVsQuestions,
    pickBalancedQuestions: pickBalancedQuestions,
    computeScore: computeScore,
    mulberry32: mulberry32,
    round4: round4,
    _setClient: _setClient
  };
})(window);
