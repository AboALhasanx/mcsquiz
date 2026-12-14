// Standalone: NODE_PATH must point to a temporary node_modules with
// @electric-sql/pglite@0.6.3. No connection string or hosted database is used.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');

async function run(db) {
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema extensions; create extension pgcrypto with schema extensions;
    alter default privileges grant select on tables to anon, authenticated;`);
  for (const file of ['006_vs_mode', '011_vs_v2', '012_vs_room_security']) {
    await db.exec(readFileSync(join(__dirname, '..', 'db', file + '.sql'), 'utf8'));
    console.log('PASS', file);
  }
  for (const role of ['authenticated', 'anon']) {
    await db.exec(`set role ${role}`);
    await assert.rejects(db.query('select * from public.vs_rooms'), { code: '42501' });
    await assert.rejects(db.query("select private.vs_get_unchecked(null,null)"), { code: '42501' });
    await db.exec('reset role');
  }
  await db.exec('set role anon');
  const rpc = async (name, ...args) => {
    const params = args.map((_, i) => '$' + (i + 1)).join(',');
    const result = await db.query(`select public.portal_${name}(${params}) as response`, args);
    return result.rows[0].response;
  };
  const manifest = { question_count: 3, content_version: 'v1', content_hash: 'abc',
    question_keys: ['a', 'b', 'c'], question_answers: [0, 1, 2] };
  async function room() {
    const host = await rpc('create_vs_room', 'subject', '', 'h', 'Host', '', 3, 'v1', '');
    const guest = await rpc('join_vs_room', host.code, 'g', 'Guest', '', null);
    assert.ok(host.host_token && guest.room_token && host.host_token !== guest.room_token);
    assert.equal((await rpc('join_vs_room', host.code, 'third', 'Third', '', null)).ok, false);
    const id = host.room_id;
    const guestToken = guest.room_token;
    const call = (name, player, ...args) =>
      rpc(name, id, player, ...args, player === 'h' ? host.host_token : guestToken);
    const ready = (player, data) => call('vs_mark_ready', player, data && JSON.stringify(data));
    const finish = () => rpc('finish_vs_match', id, 0, 4000, 'g', 'h', host.host_token);
    assert.equal((await rpc('get_vs_room', id, 'h', guest.room_token)).error, 'not_participant');
    assert.equal((await ready('g', null)).error, 'invalid_manifest');
    assert.equal((await ready('h', manifest)).both_ready, false);
    assert.equal((await ready('g', { ...manifest, question_answers: [1, 1, 2] })).error, 'content_mismatch');
    assert.equal((await ready('g', manifest)).both_ready, true);
    assert.equal((await finish()).ok, false);
    assert.equal((await call('vs_start_round', 'g', 0)).ok, false);
    assert.equal((await call('vs_start_round', 'h', 1)).ok, false);
    return { id, code: host.code, guestToken, call, finish };
  }
  const completedRoom = await room();
  const { call, finish } = completedRoom;
  for (let i = 0; i < 3; i++) {
    assert.ok((await call('vs_start_round', 'h', i)).ok);
    assert.ok((await call('vs_submit_answer', 'h', i, i, 500)).correct);
    assert.ok((await call('vs_submit_answer', 'h', i, -1, 30000)).duplicate);
    const view = await call('get_vs_room', 'g');
    assert.equal(view.host_answers[i], undefined);
    if (i) assert.equal(view.host_answers[i - 1].pick, i - 1);
    assert.equal((await finish()).ok, false);
    assert.ok((await call('vs_submit_answer', 'g', i, -1, 30000)).both_answered);
  }
  assert.equal((await finish()).winner_id, 'h');
  assert.ok((await finish()).already);
  const completedRejoin = await rpc('join_vs_room', completedRoom.code, 'g', 'Guest', '', completedRoom.guestToken);
  assert.equal(completedRejoin.rejoin, true);
  assert.equal(completedRejoin.status, 'completed');
  const activeRoom = await room();
  const activeRejoin = await rpc('join_vs_room', activeRoom.code, 'g', 'Guest', '', activeRoom.guestToken);
  assert.equal(activeRejoin.rejoin, true);
  assert.equal(activeRejoin.status, 'active');
  assert.ok((await activeRoom.call('vs_start_round', 'h', 0)).ok);
  await db.exec('reset role');
  const expired = await db.query("update public.vs_rooms set round_started_at = now() - interval '46 seconds' where id=$1 returning round_started_at", [activeRoom.id]);
  await db.exec('set role anon');
  const repeated = await activeRoom.call('vs_start_round', 'h', 0);
  assert.equal(Date.parse(repeated.round_started_at), expired.rows[0].round_started_at.getTime());
  assert.equal((await activeRoom.call('vs_submit_answer', 'h', 0, 0, 100)).error, 'answer_expired');
  console.log('PASS active/completed rejoin and repeated start preserves expired round');
  const replaceRoom = await room();
  assert.equal((await replaceRoom.call('leave_vs_room', 'g')).error, 'match_started');
  // A separate pre-match room exercises the replaceable guest slot.
  const waitingHost = await rpc('create_vs_room', 'subject', '', 'waiting-host', 'Host', '', 3, 'v1', '');
  const firstGuest = await rpc('join_vs_room', waitingHost.code, 'first', 'First', '', null);
  const leave = await rpc('leave_vs_room', waitingHost.room_id, 'first', firstGuest.room_token);
  assert.equal(leave.waiting, true);
  const replacement = await rpc('join_vs_room', waitingHost.code, 'second', 'Second', '', null);
  assert.ok(replacement.room_token);
  assert.notEqual(replacement.room_token, firstGuest.room_token);
  assert.equal((await rpc('get_vs_room', waitingHost.room_id, 'first', firstGuest.room_token)).error, 'not_participant');
  assert.equal((await rpc('get_vs_room', waitingHost.room_id, 'second', firstGuest.room_token)).error, 'not_participant');
  assert.equal((await rpc('get_vs_room', waitingHost.room_id, 'second', replacement.room_token)).ok, true);
  const cancelled = await rpc('create_vs_room', 'subject', '', 'cancel-host', 'Host', '', 3, 'v1', '');
  assert.equal((await rpc('cancel_vs_room', cancelled.room_id, 'cancel-host', cancelled.host_token)).cancelled, true);
  assert.equal((await rpc('join_vs_room', cancelled.code, 'late', 'Late', '', null)).error, 'room_not_found');
  console.log('PASS guest leave/replacement token revocation and cancelled room');
  console.log('PASS permissions, readiness, host transitions, answer privacy and final scores');
  const next = await room();
  assert.equal((await next.call('vs_claim_disconnect', 'h')).error, 'opponent_active');
  await db.exec('reset role');
  await db.query("update public.vs_rooms set guest_last_seen_at = now() - interval '21 seconds' where id=$1", [next.id]);
  await db.exec('set role anon');
  assert.equal((await next.call('vs_claim_disconnect', 'h')).winner_id, 'h');
  assert.equal((await next.call('vs_forfeit_match', 'h', 'forfeit')).winner_id, 'h');
  console.log('PASS heartbeat and immutable disconnect result');
}

const db = new PGlite({ extensions: { pgcrypto } });
run(db).catch(error => {
  console.error(error.message, error.where || '', error.stack?.split('\n').find(line => line.includes('vs_room_postgres')));
  process.exitCode = 1;
}).finally(() => db.close());
