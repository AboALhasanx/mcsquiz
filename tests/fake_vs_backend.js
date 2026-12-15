/* In-browser fake Supabase backend for local VS 2.0 UI tests.
 * Uses shared localStorage + storage events so two pages in one browser
 * context can play a real live room flow without touching the network. */
(function (global) {
  'use strict';

  var ROOMS_KEY = 'fvs_rooms_v1';
  var SEQ_KEY = 'fvs_seq_v1';
  var PRES_PREFIX = 'fvs_pres_';
  var EVT_PREFIX = 'fvs_evt_';

  function presenceKey(roomId, role) { return PRES_PREFIX + roomId + '_' + role; }
  function readPresence(roomId) {
    var state = {};
    ['host', 'guest'].forEach(function (role) {
      try {
        var value = JSON.parse(localStorage.getItem(presenceKey(roomId, role)) || '[]');
        if (Array.isArray(value) && value.length) state[role] = value;
      } catch (e) {}
    });
    return state;
  }
  function cleanStaleEvents() {
    var active = {};
    var keys = [];
    try {
      for (var i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
    } catch (e) { return; }
    keys.forEach(function (key) {
      if (key && key.indexOf(PRES_PREFIX) === 0) {
        var match = key.match(/^fvs_pres_(.+)_(host|guest)$/);
        if (match) active[match[1]] = true;
      }
    });
    keys.forEach(function (key) {
      if (!key || key.indexOf(EVT_PREFIX) !== 0) return;
      var match = key.match(/^fvs_evt_(.+)_\d+_[a-z0-9]+$/);
      if (match && !active[match[1]]) {
        try { localStorage.removeItem(key); } catch (e) {}
      }
    });
  }

  function readRooms() {
    try { return JSON.parse(localStorage.getItem(ROOMS_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function writeRooms(rooms) {
    try { localStorage.setItem(ROOMS_KEY, JSON.stringify(rooms)); } catch (e) {}
  }
  function nowIso() { return new Date().toISOString(); }
  function makeId(prefix) { return prefix + '_' + Date.now() + '_' + Math.floor(Math.random() * 100000); }
  function seedInt() { return Math.floor(100000 + Math.random() * 900000); }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }

  function roomPayload(r, role, roomToken) {
    var out = {
      ok: true, room_id: r.id, code: r.code, seed: r.seed,
      subject_id: r.subject_id, chapter_id: r.chapter_id, question_count: r.question_count,
      content_version: r.content_version || '', content_hash: r.content_hash || '',
      host_id: r.host_id, host_name: r.host_name, host_avatar: r.host_avatar || '',
      guest_id: r.guest_id || null, guest_name: r.guest_name || null, guest_avatar: r.guest_avatar || '',
      role: role, status: r.status, current_round: r.current_round || 0,
      round_started_at: r.round_started_at || null, match_started_at: r.match_started_at || null,
      host_score: r.host_score || 0, guest_score: r.guest_score || 0,
      host_ready: !!r.host_ready, guest_ready: !!r.guest_ready,
      winner_id: r.winner_id || null, finish_reason: r.finish_reason || null,
      finished_at: r.finished_at || null, server_now: nowIso()
    };
    if (r.rejoin) out.rejoin = true;
    if (roomToken) {
      out.room_token = roomToken;
      if (role === 'host') out.host_token = roomToken;
    }
    return out;
  }

  function rpcHandler(name, p) {
    var rooms = readRooms();
    var r, role, manifest;
    p = p || {};
    function authorized(room, player) {
      return !!(room && p.p_room_token && (
        (room.host_id === player && room.host_token === p.p_room_token) ||
        (room.guest_id === player && room.guest_token === p.p_room_token)
      ));
    }
    function touch(room, player) {
      if (room.host_id === player) room.host_last_seen_at = Date.now();
      if (room.guest_id === player) room.guest_last_seen_at = Date.now();
    }
    if (name === 'portal_create_vs_room') {
      var count = Number(p.p_question_count) || 5;
      if ([3, 5, 7, 10].indexOf(count) < 0) return { ok: false, error: 'invalid_question_count' };
      if (!p.p_subject || p.p_chapter === undefined || p.p_chapter === null) return { ok: false, error: 'invalid_room' };
      var code, tries = 0;
      do {
        code = String(Math.floor(1000 + Math.random() * 9000));
        tries++;
      } while (Object.keys(rooms).some(function (k) { return rooms[k].code === code && ['waiting', 'active'].indexOf(rooms[k].status) >= 0; }) && tries < 100);
      r = {
        id: makeId('room'), code: code, seed: seedInt(),
        subject_id: p.p_subject, chapter_id: p.p_chapter,
        question_count: count, content_version: p.p_content_version || '', content_hash: p.p_content_hash || '',
        host_id: p.p_host_id, host_name: p.p_host_name || 'مضيف', host_avatar: p.p_host_avatar || '',
        guest_id: null, guest_name: null, guest_avatar: '', status: 'waiting',
        host_ready: false, guest_ready: false, match_started_at: null,
        current_round: 0, round_started_at: null,
        host_answers: {}, guest_answers: {}, host_score: 0, guest_score: 0,
        winner_id: null, finish_reason: null, finished_at: null,
        created_at: nowIso(),
        host_token: makeId('host_token'), guest_token: null,
        host_last_seen_at: Date.now(), guest_last_seen_at: null
      };
      rooms[r.id] = r;
      writeRooms(rooms);
      return roomPayload(r, 'host', r.host_token);
    }

    function findRoom(id) {
      return Object.keys(rooms).map(function (k) { return rooms[k]; }).filter(function (x) { return x.id === id; })[0] || null;
    }
    function saveRoom(x) {
      var all = readRooms();
      all[x.id] = x;
      writeRooms(all);
    }

    if (name === 'portal_join_vs_room') {
      var code2 = String(p.p_code || '').trim();
      var waiting = Object.keys(rooms).map(function (k) { return rooms[k]; }).filter(function (x) {
        return x.code === code2 && x.status === 'waiting';
      }).sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); })[0];
      if (waiting) {
        if (waiting.host_id === p.p_guest_id) {
          if (!authorized(waiting, p.p_guest_id)) return { ok: false, error: 'not_participant' };
          touch(waiting, p.p_guest_id);
          return roomPayload(waiting, 'host', p.p_room_token);
        }
        if (waiting.guest_id) {
          if (!authorized(waiting, p.p_guest_id) || waiting.guest_id !== p.p_guest_id) return { ok: false, error: 'room_full' };
          touch(waiting, p.p_guest_id);
          return roomPayload(waiting, 'guest', p.p_room_token);
        }
        waiting.guest_id = p.p_guest_id;
        waiting.guest_name = p.p_guest_name || 'ضيف';
        waiting.guest_avatar = p.p_guest_avatar || '';
        waiting.guest_token = makeId('guest_token');
        waiting.guest_last_seen_at = Date.now();
        waiting.status = 'active';
        waiting.updated_at = nowIso();
        saveRoom(waiting);
        return roomPayload(waiting, 'guest', waiting.guest_token);
      }
      var old = Object.keys(rooms).map(function (k) { return rooms[k]; }).filter(function (x) {
        return x.code === code2 && ['active', 'completed'].indexOf(x.status) >= 0 && (x.host_id === p.p_guest_id || x.guest_id === p.p_guest_id);
      })[0];
      if (old && authorized(old, p.p_guest_id)) {
        touch(old, p.p_guest_id);
        old.rejoin = true;
        return roomPayload(old, old.host_id === p.p_guest_id ? 'host' : 'guest');
      }
      return { ok: false, error: 'room_not_found' };
    }

    if (name === 'portal_get_vs_room') {
      r = findRoom(p.p_room_id);
      if (!r) return { ok: false, error: 'room_not_found' };
      if (!authorized(r, p.p_player_id)) return { ok: false, error: 'not_participant' };
      touch(r, p.p_player_id);
      role = r.host_id === p.p_player_id ? 'host' : 'guest';
      var out = roomPayload(r, role);
      out.my_answers = role === 'host' ? (r.host_answers || {}) : (r.guest_answers || {});
      var opponentAnswers = role === 'host' ? (r.guest_answers || {}) : (r.host_answers || {});
      if (r.status === 'completed') {
        out.host_answers = r.host_answers || {};
        out.guest_answers = r.guest_answers || {};
      } else {
        var completed = {};
        Object.keys(opponentAnswers).forEach(function (k) {
          if (Number(k) < Number(r.current_round || 0)) completed[k] = opponentAnswers[k];
        });
        if (role === 'host') out.guest_answers = completed;
        else out.host_answers = completed;
      }
      return out;
    }

    if (name === 'portal_cancel_vs_room') {
      r = findRoom(p.p_room_id);
      if (!r) return { ok: false, error: 'room_not_found' };
      if (!authorized(r, p.p_player_id) || r.host_id !== p.p_player_id) return { ok: false, error: 'not_allowed' };
      if (r.status === 'waiting') {
        r.status = 'abandoned'; r.finish_reason = 'cancelled'; r.finished_at = nowIso();
        saveRoom(r);
      }
      return { ok: true, cancelled: true };
    }

    if (name === 'portal_leave_vs_room') {
      r = findRoom(p.p_room_id);
      if (!r) return { ok: false, error: 'room_not_found' };
      if (!authorized(r, p.p_player_id)) return { ok: false, error: 'not_participant' };
      if (r.match_started_at) return { ok: false, error: 'match_started' };
      if (r.host_id !== p.p_player_id && r.guest_id === p.p_player_id) {
        r.guest_id = null; r.guest_name = null; r.guest_avatar = ''; r.guest_ready = false;
        r.host_ready = false; r.status = 'waiting'; r.question_keys = null; r.question_answers = null;
        saveRoom(r);
        return { ok: true, left: true, waiting: true };
      }
      r.status = 'abandoned'; r.finish_reason = 'cancelled'; r.finished_at = nowIso();
      saveRoom(r);
      return { ok: true, left: true, waiting: false };
    }

    if (name === 'portal_vs_mark_ready') {
      r = findRoom(p.p_room_id);
      if (!r) return { ok: false, error: 'room_not_found' };
      if (!authorized(r, p.p_player_id)) return { ok: false, error: 'not_participant' };
      if (r.match_started_at) {
        return { ok: true, both_ready: true, started: true, room_id: r.id, current_round: r.current_round, round_started_at: r.round_started_at, match_started_at: r.match_started_at, host_ready: r.host_ready, guest_ready: r.guest_ready, server_now: nowIso() };
      }
      if (['waiting', 'active'].indexOf(r.status) < 0) return { ok: false, error: 'not_ready_state' };
      manifest = p.p_manifest;
      if (manifest) {
        if ([3, 5, 7, 10].indexOf(Number(manifest.question_count)) < 0 ||
            !Array.isArray(manifest.question_keys) || !Array.isArray(manifest.question_answers) ||
            manifest.question_keys.length < Number(manifest.question_count) ||
            manifest.question_answers.length < Number(manifest.question_count)) return { ok: false, error: 'invalid_manifest' };
        if (r.question_count !== Number(manifest.question_count) ||
            (r.content_version && r.content_version !== String(manifest.content_version || '')) ||
            (r.content_hash && r.content_hash !== String(manifest.content_hash || ''))) {
          return { ok: false, error: 'content_mismatch' };
        }
        r.question_count = Number(manifest.question_count);
        r.content_version = String(manifest.content_version || '');
        r.content_hash = String(manifest.content_hash || '');
        r.question_keys = manifest.question_keys;
        r.question_answers = manifest.question_answers;
      }
      if (r.host_id === p.p_player_id) r.host_ready = true; else r.guest_ready = true;
      var both = !!(r.host_id && r.guest_id && r.host_ready && r.guest_ready);
      if (both) {
        r.match_started_at = r.match_started_at || nowIso();
        r.current_round = 0;
        r.round_started_at = null;
        r.status = 'active';
      }
      saveRoom(r);
      return { ok: true, both_ready: both, started: !!r.match_started_at, room_id: r.id, current_round: r.current_round, round_started_at: r.round_started_at, match_started_at: r.match_started_at, host_ready: r.host_ready, guest_ready: r.guest_ready, server_now: nowIso() };
    }

    if (name === 'portal_vs_start_round') {
      r = findRoom(p.p_room_id);
      if (!r) return { ok: false, error: 'room_not_found' };
      if (!authorized(r, p.p_player_id) || r.host_id !== p.p_player_id) return { ok: false, error: 'not_allowed' };
      if (r.status !== 'active' || !r.match_started_at) return { ok: false, error: 'not_active' };
      var rn = Number(p.p_round_index);
      if (rn < 0 || rn >= r.question_count) return { ok: false, error: 'invalid_round' };
      if (rn < r.current_round) return { ok: false, error: 'stale_round' };
      if (rn > r.current_round + 1) return { ok: false, error: 'round_jump' };
      if (rn === r.current_round && r.round_started_at) {
        var elapsed = Date.now() - new Date(r.round_started_at).getTime();
        if (elapsed <= 30000) {
          return { ok: true, round_index: rn, round_started_at: r.round_started_at, server_now: nowIso(), round_ms: 30000 };
        }
      }
      r.current_round = rn;
      r.round_started_at = nowIso();
      saveRoom(r);
      return { ok: true, round_index: r.current_round, round_started_at: r.round_started_at, server_now: nowIso(), round_ms: 30000 };
    }

    if (name === 'portal_vs_submit_answer') {
      r = findRoom(p.p_room_id);
      if (!r) return { ok: false, error: 'room_not_found' };
      if (!authorized(r, p.p_player_id)) return { ok: false, error: 'not_participant' };
      if (r.status !== 'active' || !r.match_started_at || Number(p.p_round_index) !== Number(r.current_round) || !r.round_started_at) {
        return { ok: false, error: 'round_not_active' };
      }
      var rIdx = Number(p.p_round_index), pick = Number(p.p_pick);
      if (pick !== -1 && (pick < 0 || pick > 3)) return { ok: false, error: 'invalid_answer' };
      if (Date.now() > new Date(r.round_started_at).getTime() + 45000 && pick !== -1) return { ok: false, error: 'answer_expired' };
      var ansKey = String(rIdx);
      var bucket = r.host_id === p.p_player_id ? (r.host_answers || {}) : (r.guest_answers || {});
      if (bucket[ansKey]) {
        return { ok: true, duplicate: true, score: bucket[ansKey].score, correct: bucket[ansKey].correct, host_score: r.host_score || 0, guest_score: r.guest_score || 0 };
      }
      var elapsed2 = Math.max(0, Math.min(30000, Date.now() - new Date(r.round_started_at).getTime()));
      var timeMs = Math.max(0, Math.min(30000, Math.min(Number(p.p_time_ms) || 30000, elapsed2 + 750)));
      if (pick === -1) timeMs = 30000;
      var answerIdx = Number((r.question_answers || [])[rIdx]);
      var correct = pick >= 0 && pick === answerIdx;
      var score = 0;
      if (correct) {
        score = 700 + Math.floor(300 * Math.max(0, Math.min(1, (30000 - timeMs) / 30000)));
        if (rIdx === r.question_count - 1) score *= 2;
      }
      bucket[ansKey] = { pick: pick, timeMs: timeMs, score: score, correct: correct };
      if (r.host_id === p.p_player_id) r.host_answers = bucket; else r.guest_answers = bucket;
      function sum(obj) { return Object.keys(obj || {}).reduce(function (s, k) { return s + (Number(obj[k] && obj[k].score) || 0); }, 0); }
      r.host_score = sum(r.host_answers);
      r.guest_score = sum(r.guest_answers);
      saveRoom(r);
      return { ok: true, round_index: rIdx, score: score, correct: correct, time_ms: timeMs, host_score: r.host_score, guest_score: r.guest_score, both_answered: !!(r.host_answers && r.host_answers[ansKey] && r.guest_answers && r.guest_answers[ansKey]), server_now: nowIso() };
    }

    if (name === 'portal_vs_forfeit_match') {
      r = findRoom(p.p_room_id);
      if (!r) return { ok: false, error: 'room_not_found' };
      if (!authorized(r, p.p_player_id)) return { ok: false, error: 'not_participant' };
      if (r.status === 'completed') {
        return { ok: true, already: true, status: r.status, winner_id: r.winner_id, host_score: r.host_score || 0, guest_score: r.guest_score || 0, finish_reason: r.finish_reason, finished_at: r.finished_at };
      }
      if (r.status === 'abandoned') return { ok: false, error: 'room_abandoned' };
      if (r.status === 'waiting' && !r.guest_id) {
        r.status = 'abandoned'; r.finish_reason = p.p_reason || 'forfeit'; r.finished_at = nowIso();
        saveRoom(r);
        return { ok: true, status: r.status, winner_id: null, host_score: r.host_score || 0, guest_score: r.guest_score || 0, finish_reason: r.finish_reason, finished_at: r.finished_at, forfeiter_id: p.p_player_id };
      }
      r.status = 'completed';
      r.winner_id = r.host_id === p.p_player_id ? r.guest_id : r.host_id;
      r.finish_reason = (p.p_reason === 'disconnect') ? 'disconnect' : 'forfeit';
      r.finished_at = nowIso();
      saveRoom(r);
      return { ok: true, status: r.status, winner_id: r.winner_id, host_score: r.host_score || 0, guest_score: r.guest_score || 0, finish_reason: r.finish_reason, finished_at: r.finished_at, forfeiter_id: p.p_player_id };
    }

    if (name === 'portal_finish_vs_match') {
      r = findRoom(p.p_room_id);
      if (!r) return { ok: false, error: 'room_not_found' };
      if (!authorized(r, p.p_player_id)) return { ok: false, error: 'not_participant' };
      if (r.status === 'completed') {
        return { ok: true, already: true, updated: false, room_id: r.id, status: r.status, host_score: r.host_score || 0, guest_score: r.guest_score || 0, winner_id: r.winner_id, finish_reason: r.finish_reason };
      }
      if (['active', 'waiting'].indexOf(r.status) < 0) return { ok: false, error: 'room_abandoned' };
      var maxS = 1000 * ((Number(r.question_count) || 5) + 1);
      var hasAns = (r.host_answers && Object.keys(r.host_answers).length) || (r.guest_answers && Object.keys(r.guest_answers).length);
      var hs, gs;
      if (p.p_player_id && hasAns) {
        hs = Math.max(0, Math.min(maxS, Number(r.host_score) || 0));
        gs = Math.max(0, Math.min(maxS, Number(r.guest_score) || 0));
      } else {
        hs = Math.max(0, Math.min(maxS, Number(p.p_host_score) || 0));
        gs = Math.max(0, Math.min(maxS, Number(p.p_guest_score) || 0));
      }
      var winner = null;
      if (hs === gs) winner = null;
      else if (!p.p_player_id && (p.p_winner_id === r.host_id || p.p_winner_id === r.guest_id)) winner = p.p_winner_id;
      else winner = hs > gs ? r.host_id : r.guest_id;
      r.host_score = hs; r.guest_score = gs; r.winner_id = winner;
      r.status = 'completed'; r.finish_reason = r.finish_reason || 'completed'; r.finished_at = r.finished_at || nowIso();
      saveRoom(r);
      return { ok: true, updated: true, room_id: r.id, status: r.status, host_score: r.host_score, guest_score: r.guest_score, winner_id: r.winner_id, finish_reason: r.finish_reason };
    }
    if (name === 'portal_vs_touch_room') {
      r = findRoom(p.p_room_id);
      if (!r) return { ok: false, error: 'room_not_found' };
      if (!authorized(r, p.p_player_id)) return { ok: false, error: 'not_participant' };
      touch(r, p.p_player_id);
      saveRoom(r);
      return { ok: true, server_now: nowIso() };
    }
    if (name === 'portal_vs_claim_disconnect') {
      r = findRoom(p.p_room_id);
      if (!r) return { ok: false, error: 'room_not_found' };
      if (!authorized(r, p.p_player_id)) return { ok: false, error: 'not_participant' };
      if (r.status === 'completed') return { ok: true, already: true, status: r.status, winner_id: r.winner_id, host_score: r.host_score, guest_score: r.guest_score, finish_reason: r.finish_reason };
      var lastSeen = r.host_id === p.p_player_id ? r.guest_last_seen_at : r.host_last_seen_at;
      if (!lastSeen || Date.now() - lastSeen < 20000) return { ok: false, error: 'opponent_active' };
      r.status = 'completed'; r.winner_id = p.p_player_id; r.finish_reason = 'disconnect'; r.finished_at = nowIso();
      saveRoom(r);
      return { ok: true, status: r.status, winner_id: r.winner_id, host_score: r.host_score, guest_score: r.guest_score, finish_reason: r.finish_reason, finished_at: r.finished_at };
    }
    return { ok: false, error: 'unexpected-rpc' };
  }

  function makeClient() {
    function runLocked(fn) {
      if (navigator.locks && navigator.locks.request) {
        return navigator.locks.request('fvs_rpc_lock', fn);
      }
      return Promise.resolve().then(fn);
    }
    var rpc = async function (name, params) {
      await new Promise(function (r) { setTimeout(r, 5); });
      return runLocked(function () {
        try {
          return { data: rpcHandler(name, params || {}), error: null };
        } catch (e) {
          return { data: null, error: { message: String((e && e.message) || e) } };
        }
      });
    };
    function channel(name, cfg) {
      var roomId = String(name).replace(/^vs_room_/, '');
      var presKeys = { host: presenceKey(roomId, 'host'), guest: presenceKey(roomId, 'guest') };
      var role = (cfg && cfg.config && cfg.config.presence && cfg.config.presence.key) || 'guest';
      var handlers = [];
      var subscribed = null;
      var closed = false;
      var lastPresence = {};
      var seenEvents = {};
      function safeState() {
        return readPresence(roomId);
      }
      function emitPresenceChange() {
        if (closed) return;
        var state = safeState();
        var left = [];
        Object.keys(lastPresence).forEach(function (k) {
          var old = lastPresence[k] || [];
          var now = state[k] || [];
          old.forEach(function (item) {
            var still = now.some(function (n) { return n && item && n.user_id === item.user_id && n.presenceKey === item.presenceKey; });
            if (!still) left.push(item);
          });
        });
        lastPresence = clone(state);
        handlers.filter(function (h) { return h.kind === 'presence' && h.event === 'sync'; }).forEach(function (h) {
          try { h.cb(); } catch (e) {}
        });
        if (left.length) {
          handlers.filter(function (h) { return h.kind === 'presence' && h.event === 'leave'; }).forEach(function (h) {
            try { h.cb({ leftPresences: left }); } catch (e) {}
          });
        }
      }
      function onStorage(ev) {
        if (closed || !ev) return;
        if (ev.key === presKeys.host || ev.key === presKeys.guest) { emitPresenceChange(); return; }
        if (ev.key && ev.key.indexOf(EVT_PREFIX + roomId + '_') === 0 && ev.newValue) {
          if (seenEvents[ev.key]) return;
          seenEvents[ev.key] = true;
          try {
            var msg = JSON.parse(ev.newValue);
            handlers.filter(function (h) { return h.kind === 'broadcast' && h.event === msg.event; }).forEach(function (h) {
              try { h.cb({ payload: msg.payload }); } catch (e) {}
            });
          } catch (e) {}
        }
      }
      window.addEventListener('storage', onStorage);
      var ch = {
        on: function (kind, filter, cb) {
          handlers.push({ kind: kind, event: filter && filter.event, cb: cb });
          return ch;
        },
        subscribe: function (cb) {
          subscribed = cb;
          cleanStaleEvents();
          setTimeout(function () {
            if (closed) return;
            lastPresence = clone(safeState());
            if (subscribed) subscribed('SUBSCRIBED');
          }, 5);
          return ch;
        },
        track: function (payload) {
          if (closed) return Promise.resolve('ok');
          var state = [Object.assign({}, payload, { presenceKey: role })];
          try { localStorage.setItem(presKeys[role], JSON.stringify(state)); } catch (e) {}
          lastPresence = clone(safeState());
          handlers.filter(function (h) { return h.kind === 'presence' && h.event === 'sync'; }).forEach(function (h) { try { h.cb(); } catch (e) {} });
          return Promise.resolve('ok');
        },
        send: function (msg) {
          if (closed) return;
          cleanStaleEvents();
          var seq = Number(localStorage.getItem(SEQ_KEY) || 0) + 1;
          try { localStorage.setItem(SEQ_KEY, String(seq)); } catch (e) {}
          var key = EVT_PREFIX + roomId + '_' + seq + '_' + Math.random().toString(36).slice(2, 7);
          try { localStorage.setItem(key, JSON.stringify({ event: msg.event, payload: msg.payload })); } catch (e) {}
        },
        presenceState: function () { return safeState(); },
        unsubscribe: function () {
          if (closed) return 'ok';
          closed = true;
          window.removeEventListener('storage', onStorage);
          try {
            localStorage.removeItem(presKeys[role]);
          } catch (e) {}
          cleanStaleEvents();
          return 'ok';
        }
      };
      return ch;
    }
    return { rpc: rpc, channel: channel };
  }

  global.__installFakeVsBackend = function (user) {
    window.PortalCloud = window.PortalCloud || {};
    try {
      Object.defineProperty(window.PortalCloud, 'account', {
        configurable: true,
        value: function () { return { id: user.id, username: user.name, avatar: '' }; }
      });
    } catch (e) {}
    window.PORTAL_SUPABASE = { url: 'http://fake-vs.local', key: 'fake-key' };
    var savedCfg = window.PortalVS.configured;
    window.PortalVS.configured = function () { return true; };
    window.PortalVS._setClient(makeClient());
    return true;
  };
})(window);
