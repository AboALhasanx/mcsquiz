-- 011_vs_v2.sql
-- Backward-compatible VS 2.0 room state and server-authoritative match RPCs.
begin;

alter table public.vs_rooms
  add column if not exists question_count int not null default 5,
  add column if not exists content_version text not null default '',
  add column if not exists content_hash text not null default '',
  add column if not exists question_keys jsonb,
  add column if not exists question_answers jsonb,
  add column if not exists host_ready boolean not null default false,
  add column if not exists guest_ready boolean not null default false,
  add column if not exists match_started_at timestamptz,
  add column if not exists current_round int not null default 0,
  add column if not exists round_started_at timestamptz,
  add column if not exists host_answers jsonb not null default '{}'::jsonb,
  add column if not exists guest_answers jsonb not null default '{}'::jsonb,
  add column if not exists host_pause_ms int not null default 30000,
  add column if not exists guest_pause_ms int not null default 30000,
  add column if not exists host_pause_requests int not null default 0,
  add column if not exists guest_pause_requests int not null default 0,
  add column if not exists finish_reason text,
  add column if not exists finished_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.vs_rooms'::regclass
      and conname = 'vs_rooms_question_count_check'
  ) then
    alter table public.vs_rooms
      add constraint vs_rooms_question_count_check
      check (question_count in (3, 5, 7, 10));
  end if;
end;
$$;

create index if not exists idx_vs_rooms_recent_code
  on public.vs_rooms(code, created_at desc);

-- Adding optional trailing parameters changes the function signature. Recreate it
-- so legacy five-argument calls continue resolving through the new defaults.
drop function if exists public.portal_create_vs_room(text, text, text, text, text);
create function public.portal_create_vs_room(
  p_subject text,
  p_chapter text,
  p_host_id text,
  p_host_name text,
  p_host_avatar text default '',
  p_question_count int default 5,
  p_content_version text default '',
  p_content_hash text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_code text;
  v_seed int;
  v_id uuid;
  v_tries int := 0;
begin
  if nullif(trim(p_subject), '') is null or p_chapter is null
     or nullif(trim(p_host_id), '') is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_room');
  end if;
  if p_question_count not in (3, 5, 7, 10) then
    return jsonb_build_object('ok', false, 'error', 'invalid_question_count');
  end if;

  delete from public.vs_rooms where created_at < now() - interval '4 hours';

  loop
    v_tries := v_tries + 1;
    v_code := lpad(floor(1000 + random() * 9000)::text, 4, '0');
    exit when not exists (
      select 1 from public.vs_rooms
      where code = v_code and status in ('waiting', 'active')
    ) or v_tries > 50;
  end loop;

  v_seed := floor(100000 + random() * 900000)::int;
  insert into public.vs_rooms (
    code, subject_id, chapter_id, seed, host_id, host_name, host_avatar, status,
    question_count, content_version, content_hash
  ) values (
    v_code, trim(p_subject), p_chapter, v_seed, p_host_id,
    coalesce(nullif(trim(p_host_name), ''), 'مضيف'),
    coalesce(p_host_avatar, ''), 'waiting', p_question_count,
    coalesce(p_content_version, ''), coalesce(p_content_hash, '')
  )
  returning id into v_id;

  return jsonb_build_object(
    'ok', true, 'room_id', v_id, 'code', v_code, 'seed', v_seed,
    'subject_id', trim(p_subject), 'chapter_id', p_chapter,
    'question_count', p_question_count,
    'content_version', coalesce(p_content_version, ''),
    'content_hash', coalesce(p_content_hash, '')
  );
end;
$$;

create or replace function public.portal_join_vs_room(
  p_code text,
  p_guest_id text,
  p_guest_name text,
  p_guest_avatar text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  r public.vs_rooms%rowtype;
  v_role text;
begin
  select * into r
  from public.vs_rooms
  where code = trim(coalesce(p_code, ''))
    and status = 'waiting'
    and created_at > now() - interval '1 hour'
  order by created_at desc
  limit 1
  for update;

  if found then
    if r.host_id = p_guest_id then
      return jsonb_build_object(
        'ok', true, 'room_id', r.id, 'code', r.code, 'seed', r.seed,
        'subject_id', r.subject_id, 'chapter_id', r.chapter_id,
        'question_count', r.question_count, 'content_version', r.content_version,
        'content_hash', r.content_hash, 'host_id', r.host_id,
        'host_name', r.host_name, 'host_avatar', r.host_avatar,
        'guest_id', r.guest_id, 'guest_name', r.guest_name,
        'guest_avatar', r.guest_avatar, 'role', 'host', 'status', r.status,
        'current_round', r.current_round, 'host_score', r.host_score,
        'guest_score', r.guest_score, 'host_ready', r.host_ready,
        'guest_ready', r.guest_ready
      );
    end if;

    if nullif(trim(coalesce(p_guest_id, '')), '') is null then
      return jsonb_build_object('ok', false, 'error', 'invalid_player');
    end if;

    update public.vs_rooms
    set guest_id = p_guest_id,
        guest_name = coalesce(nullif(trim(p_guest_name), ''), 'ضيف'),
        guest_avatar = coalesce(p_guest_avatar, ''),
        status = 'active',
        updated_at = now()
    where id = r.id
    returning * into r;

    return jsonb_build_object(
      'ok', true, 'room_id', r.id, 'code', r.code, 'seed', r.seed,
      'subject_id', r.subject_id, 'chapter_id', r.chapter_id,
      'question_count', r.question_count, 'content_version', r.content_version,
      'content_hash', r.content_hash, 'host_id', r.host_id,
      'host_name', r.host_name, 'host_avatar', r.host_avatar,
      'guest_id', r.guest_id, 'guest_name', r.guest_name,
      'guest_avatar', r.guest_avatar, 'role', 'guest', 'status', r.status,
      'current_round', r.current_round, 'host_score', r.host_score,
      'guest_score', r.guest_score, 'host_ready', r.host_ready,
      'guest_ready', r.guest_ready
    );
  end if;

  select * into r
  from public.vs_rooms
  where code = trim(coalesce(p_code, ''))
    and status in ('active', 'completed')
    and created_at > now() - interval '1 hour'
    and (host_id = p_guest_id or guest_id = p_guest_id)
  order by created_at desc
  limit 1;

  if found then
    v_role := case when r.host_id = p_guest_id then 'host' else 'guest' end;
    return jsonb_build_object(
      'ok', true, 'rejoin', true, 'room_id', r.id, 'code', r.code,
      'seed', r.seed, 'subject_id', r.subject_id, 'chapter_id', r.chapter_id,
      'question_count', r.question_count, 'content_version', r.content_version,
      'content_hash', r.content_hash, 'host_id', r.host_id,
      'host_name', r.host_name, 'host_avatar', r.host_avatar,
      'guest_id', r.guest_id, 'guest_name', r.guest_name,
      'guest_avatar', r.guest_avatar, 'role', v_role, 'status', r.status,
      'current_round', r.current_round, 'host_score', r.host_score,
      'guest_score', r.guest_score, 'host_ready', r.host_ready,
      'guest_ready', r.guest_ready
    );
  end if;

  if exists (
    select 1 from public.vs_rooms
    where code = trim(coalesce(p_code, ''))
      and status = 'waiting' and created_at > now() - interval '1 hour'
  ) then
    return jsonb_build_object('ok', false, 'error', 'room_full');
  end if;
  return jsonb_build_object('ok', false, 'error', 'room_not_found');
end;
$$;

create or replace function public.portal_get_vs_room(p_room_id uuid, p_player_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  r public.vs_rooms%rowtype;
  v_role text;
begin
  select * into r from public.vs_rooms where id = p_room_id;
  if not found or (r.host_id is distinct from p_player_id and r.guest_id is distinct from p_player_id) then
    return jsonb_build_object('ok', false, 'error', 'not_participant');
  end if;
  v_role := case when r.host_id = p_player_id then 'host' else 'guest' end;
  return jsonb_build_object(
    'ok', true, 'room_id', r.id, 'code', r.code, 'seed', r.seed,
    'subject_id', r.subject_id, 'chapter_id', r.chapter_id,
    'question_count', r.question_count, 'content_version', r.content_version,
    'content_hash', r.content_hash, 'host_id', r.host_id,
    'host_name', r.host_name, 'host_avatar', r.host_avatar,
    'guest_id', r.guest_id, 'guest_name', r.guest_name,
    'guest_avatar', r.guest_avatar, 'role', v_role, 'status', r.status,
    'current_round', r.current_round, 'round_started_at', r.round_started_at,
    'match_started_at', r.match_started_at, 'host_score', r.host_score,
    'guest_score', r.guest_score, 'host_ready', r.host_ready,
    'guest_ready', r.guest_ready, 'winner_id', r.winner_id,
    'finish_reason', r.finish_reason, 'finished_at', r.finished_at,
    'server_now', now(),
    'my_answers', case when v_role = 'host' then r.host_answers else r.guest_answers end,
    'host_answers', r.host_answers, 'guest_answers', r.guest_answers
  );
end;
$$;

create or replace function public.portal_cancel_vs_room(p_room_id uuid, p_player_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  r public.vs_rooms%rowtype;
begin
  select * into r from public.vs_rooms where id = p_room_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'room_not_found'); end if;
  if r.host_id is distinct from p_player_id then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if r.status = 'abandoned' and r.finish_reason = 'cancelled' then
    return jsonb_build_object('ok', true, 'cancelled', true);
  end if;
  if r.status <> 'waiting' then return jsonb_build_object('ok', false, 'error', 'not_waiting'); end if;
  update public.vs_rooms
  set status = 'abandoned', finish_reason = 'cancelled', finished_at = now(), updated_at = now()
  where id = p_room_id;
  return jsonb_build_object('ok', true, 'cancelled', true);
end;
$$;

create or replace function public.portal_leave_vs_room(p_room_id uuid, p_player_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  r public.vs_rooms%rowtype;
begin
  select * into r from public.vs_rooms where id = p_room_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'room_not_found'); end if;
  if r.host_id is distinct from p_player_id and r.guest_id is distinct from p_player_id then
    return jsonb_build_object('ok', false, 'error', 'not_participant');
  end if;
  if r.match_started_at is not null then
    return jsonb_build_object('ok', false, 'error', 'match_started');
  end if;
  if r.status in ('completed', 'abandoned') then
    return jsonb_build_object('ok', true, 'left', true);
  end if;
  if r.host_id is distinct from p_player_id and r.guest_id = p_player_id then
    -- A guest leaving before the match starts returns the room to the waiting
    -- pool so the host can wait for another friend instead of stranding it.
    update public.vs_rooms
    set guest_id = null, guest_name = null, guest_avatar = '', guest_ready = false,
        host_ready = false, question_keys = null, question_answers = null,
        status = 'waiting', updated_at = now()
    where id = p_room_id;
    return jsonb_build_object('ok', true, 'left', true, 'waiting', true);
  end if;
  update public.vs_rooms
  set status = 'abandoned', finish_reason = 'cancelled',
      host_ready = false, guest_ready = false, finished_at = now(), updated_at = now()
  where id = p_room_id;
  return jsonb_build_object('ok', true, 'left', true, 'waiting', false);
end;
$$;

create or replace function public.portal_vs_mark_ready(
  p_room_id uuid, p_player_id text, p_manifest jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  r public.vs_rooms%rowtype;
  v_count int;
  v_version text;
  v_hash text;
  v_keys jsonb;
  v_answers jsonb;
  v_both boolean;
begin
  select * into r from public.vs_rooms where id = p_room_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'room_not_found'); end if;
  if r.host_id is distinct from p_player_id and r.guest_id is distinct from p_player_id then
    return jsonb_build_object('ok', false, 'error', 'not_participant');
  end if;
  if r.match_started_at is not null then
    -- Idempotent readiness check after the countdown has already started.
    return jsonb_build_object(
      'ok', true, 'both_ready', true, 'started', true,
      'room_id', r.id, 'current_round', r.current_round,
      'round_started_at', r.round_started_at, 'match_started_at', r.match_started_at,
      'host_ready', r.host_ready, 'guest_ready', r.guest_ready, 'server_now', now()
    );
  end if;
  if r.status not in ('waiting', 'active') then
    return jsonb_build_object('ok', false, 'error', 'not_ready_state');
  end if;

  if p_manifest is not null then
    if jsonb_typeof(p_manifest) <> 'object'
       or jsonb_typeof(p_manifest->'question_count') <> 'number'
       or (p_manifest->>'question_count') !~ '^(3|5|7|10)$'
       or jsonb_typeof(p_manifest->'content_version') <> 'string'
       or jsonb_typeof(p_manifest->'content_hash') <> 'string'
       or jsonb_typeof(p_manifest->'question_keys') <> 'array'
       or jsonb_typeof(p_manifest->'question_answers') <> 'array' then
      return jsonb_build_object('ok', false, 'error', 'invalid_manifest');
    end if;
    v_count := (p_manifest->>'question_count')::int;
    v_version := p_manifest->>'content_version';
    v_hash := p_manifest->>'content_hash';
    v_keys := p_manifest->'question_keys';
    v_answers := p_manifest->'question_answers';
    if jsonb_array_length(v_keys) < v_count or jsonb_array_length(v_answers) < v_count
       or exists (
         select 1 from jsonb_array_elements(v_answers) as a(value)
         where jsonb_typeof(a.value) <> 'number'
            or (a.value #>> '{}') !~ '^[0-3]$'
       ) then
      return jsonb_build_object('ok', false, 'error', 'invalid_manifest');
    end if;
    if r.question_count <> v_count
       or (r.content_version <> '' and r.content_version <> v_version)
       or (r.content_hash <> '' and r.content_hash <> v_hash) then
      return jsonb_build_object('ok', false, 'error', 'content_mismatch');
    end if;
    update public.vs_rooms
    set question_count = v_count, content_version = v_version, content_hash = v_hash,
        question_keys = v_keys, question_answers = v_answers
    where id = p_room_id
    returning * into r;
  elsif r.question_keys is null and r.question_count not in (3, 5, 7, 10) then
    return jsonb_build_object('ok', false, 'error', 'invalid_manifest');
  end if;

  if r.host_id = p_player_id then
    update public.vs_rooms set host_ready = true, updated_at = now()
    where id = p_room_id returning * into r;
  else
    update public.vs_rooms set guest_ready = true, updated_at = now()
    where id = p_room_id returning * into r;
  end if;

  v_both := r.host_id is not null and r.guest_id is not null and r.host_ready and r.guest_ready;
  if v_both then
    update public.vs_rooms
    set match_started_at = coalesce(match_started_at, now()),
        current_round = 0, round_started_at = null,
        status = 'active', updated_at = now()
    where id = p_room_id returning * into r;
  end if;
  return jsonb_build_object(
    'ok', true, 'both_ready', v_both, 'started', r.match_started_at is not null,
    'room_id', r.id, 'current_round', r.current_round,
    'round_started_at', r.round_started_at, 'match_started_at', r.match_started_at,
    'host_ready', r.host_ready, 'guest_ready', r.guest_ready, 'server_now', now()
  );
end;
$$;

create or replace function public.portal_vs_start_round(
  p_room_id uuid, p_player_id text, p_round_index int
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  r public.vs_rooms%rowtype;
begin
  select * into r from public.vs_rooms where id = p_room_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'room_not_found'); end if;
  if r.host_id is distinct from p_player_id then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if r.status <> 'active' or r.match_started_at is null then
    return jsonb_build_object('ok', false, 'error', 'not_active');
  end if;
  if p_round_index < 0 or p_round_index >= r.question_count then
    return jsonb_build_object('ok', false, 'error', 'invalid_round');
  end if;
  if p_round_index < r.current_round then
    return jsonb_build_object('ok', false, 'error', 'stale_round');
  end if;
  if p_round_index > r.current_round + 1 then
    return jsonb_build_object('ok', false, 'error', 'round_jump');
  end if;
  if p_round_index = r.current_round and r.round_started_at is not null
     and now() - r.round_started_at <= interval '30 seconds' then
    return jsonb_build_object(
      'ok', true, 'round_index', p_round_index, 'round_started_at', r.round_started_at,
      'server_now', now(), 'round_ms', 30000
    );
  end if;
  update public.vs_rooms
  set current_round = p_round_index, round_started_at = now(), updated_at = now()
  where id = p_room_id returning * into r;
  return jsonb_build_object(
    'ok', true, 'round_index', r.current_round, 'round_started_at', r.round_started_at,
    'server_now', now(), 'round_ms', 30000
  );
end;
$$;

create or replace function public.portal_vs_submit_answer(
  p_room_id uuid, p_player_id text, p_round_index int, p_pick int, p_time_ms int
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  r public.vs_rooms%rowtype;
  v_answers jsonb;
  v_key text := p_round_index::text;
  v_elapsed int;
  v_time int;
  v_correct boolean;
  v_score int;
  v_answer int;
  v_host_score int;
  v_guest_score int;
  v_both boolean;
begin
  select * into r from public.vs_rooms where id = p_room_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'room_not_found'); end if;
  if r.host_id is distinct from p_player_id and r.guest_id is distinct from p_player_id then
    return jsonb_build_object('ok', false, 'error', 'not_participant');
  end if;
  if r.status <> 'active' or r.match_started_at is null
     or p_round_index <> r.current_round or r.round_started_at is null then
    return jsonb_build_object('ok', false, 'error', 'round_not_active');
  end if;
  if now() > r.round_started_at + interval '45 seconds' and p_pick <> -1 then
    return jsonb_build_object('ok', false, 'error', 'answer_expired');
  end if;
  if p_pick is null or p_pick not in (-1, 0, 1, 2, 3) or p_round_index < 0
     or r.question_answers is null or jsonb_typeof(r.question_answers) <> 'array'
     or jsonb_array_length(r.question_answers) <= p_round_index then
    return jsonb_build_object('ok', false, 'error', 'invalid_answer');
  end if;
  if r.host_id = p_player_id then v_answers := r.host_answers;
  else v_answers := r.guest_answers;
  end if;
  if v_answers ? v_key then
    return jsonb_build_object(
      'ok', true, 'duplicate', true,
      'score', (v_answers->v_key->>'score')::int,
      'correct', (v_answers->v_key->>'correct')::boolean,
      'host_score', r.host_score, 'guest_score', r.guest_score
    );
  end if;

  v_elapsed := greatest(0, least(30000,
    floor(extract(epoch from (now() - r.round_started_at)) * 1000)::int));
  v_time := greatest(0, least(30000,
    least(coalesce(p_time_ms, 30000), v_elapsed + 750)));
  if p_pick = -1 then v_time := 30000; end if;
  v_answer := (r.question_answers->p_round_index)::text::int;
  v_correct := p_pick >= 0 and p_pick = v_answer;
  if v_correct then
    v_score := 700 + floor(300 * (30000 - v_time)::numeric / 30000)::int;
    if p_round_index = r.question_count - 1 then v_score := v_score * 2; end if;
  else
    v_score := 0;
  end if;
  v_answers := v_answers || jsonb_build_object(v_key, jsonb_build_object(
    'pick', p_pick, 'timeMs', v_time, 'score', v_score, 'correct', v_correct
  ));

  if r.host_id = p_player_id then
    update public.vs_rooms set host_answers = v_answers, updated_at = now()
    where id = p_room_id;
  else
    update public.vs_rooms set guest_answers = v_answers, updated_at = now()
    where id = p_room_id;
  end if;
  select coalesce(sum((value->>'score')::int), 0)::int into v_host_score
    from jsonb_each(case when r.host_id = p_player_id then v_answers else r.host_answers end);
  select coalesce(sum((value->>'score')::int), 0)::int into v_guest_score
    from jsonb_each(case when r.guest_id = p_player_id then v_answers else r.guest_answers end);
  select exists (
    select 1 from jsonb_each(case when r.host_id = p_player_id then v_answers else r.host_answers end)
    where key = v_key
  ) and exists (
    select 1 from jsonb_each(case when r.guest_id = p_player_id then v_answers else r.guest_answers end)
    where key = v_key
  ) into v_both;
  update public.vs_rooms
  set host_score = v_host_score, guest_score = v_guest_score, updated_at = now()
  where id = p_room_id;
  return jsonb_build_object(
    'ok', true, 'round_index', p_round_index, 'score', v_score,
    'correct', v_correct, 'time_ms', v_time, 'host_score', v_host_score,
    'guest_score', v_guest_score, 'both_answered', v_both, 'server_now', now()
  );
end;
$$;

create or replace function public.portal_vs_forfeit_match(
  p_room_id uuid, p_player_id text, p_reason text default 'forfeit'
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  r public.vs_rooms%rowtype;
  v_other text;
  v_reason text;
begin
  select * into r from public.vs_rooms where id = p_room_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'room_not_found'); end if;
  if r.host_id is distinct from p_player_id and r.guest_id is distinct from p_player_id then
    return jsonb_build_object('ok', false, 'error', 'not_participant');
  end if;
  if r.status = 'completed' then
    return jsonb_build_object(
      'ok', true, 'already', true, 'status', r.status, 'winner_id', r.winner_id,
      'host_score', r.host_score, 'guest_score', r.guest_score,
      'finish_reason', r.finish_reason, 'finished_at', r.finished_at
    );
  end if;
  if r.status = 'abandoned' then return jsonb_build_object('ok', false, 'error', 'room_abandoned'); end if;
  v_other := case when r.host_id = p_player_id then r.guest_id else r.host_id end;
  v_reason := case when p_reason in ('forfeit', 'disconnect') then p_reason else 'forfeit' end;
  if r.status = 'waiting' and r.guest_id is null then
    update public.vs_rooms set status = 'abandoned', finish_reason = v_reason,
      finished_at = now(), updated_at = now() where id = p_room_id returning * into r;
    return jsonb_build_object(
      'ok', true, 'status', r.status, 'winner_id', null,
      'host_score', r.host_score, 'guest_score', r.guest_score,
      'finish_reason', r.finish_reason, 'finished_at', r.finished_at,
      'forfeiter_id', p_player_id
    );
  end if;
  update public.vs_rooms
  set status = 'completed', winner_id = v_other, finish_reason = v_reason,
      finished_at = now(), updated_at = now()
  where id = p_room_id returning * into r;
  return jsonb_build_object(
    'ok', true, 'status', r.status, 'winner_id', r.winner_id,
    'host_score', r.host_score, 'guest_score', r.guest_score,
    'finish_reason', r.finish_reason, 'finished_at', r.finished_at,
    'forfeiter_id', p_player_id
  );
end;
$$;

drop function if exists public.portal_finish_vs_match(uuid, int, int, text);
create function public.portal_finish_vs_match(
  p_room_id uuid,
  p_host_score int,
  p_guest_score int,
  p_winner_id text,
  p_player_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  r public.vs_rooms%rowtype;
  v_host_score int;
  v_guest_score int;
  v_winner text;
  v_max_score int;
  v_has_answers boolean;
begin
  select * into r from public.vs_rooms where id = p_room_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'room_not_found'); end if;
  if p_player_id is not null
     and r.host_id is distinct from p_player_id and r.guest_id is distinct from p_player_id then
    return jsonb_build_object('ok', false, 'error', 'not_participant');
  end if;
  if r.status = 'completed' then
    return jsonb_build_object(
      'ok', true, 'already', true, 'updated', false, 'room_id', r.id,
      'status', r.status, 'host_score', r.host_score, 'guest_score', r.guest_score,
      'winner_id', r.winner_id, 'finish_reason', r.finish_reason
    );
  end if;
  if r.status not in ('active', 'waiting') then
    return jsonb_build_object('ok', false, 'error', 'room_abandoned');
  end if;

  v_max_score := 1000 * (r.question_count + 1);
  v_has_answers := r.host_answers <> '{}'::jsonb or r.guest_answers <> '{}'::jsonb;
  if p_player_id is not null and v_has_answers then
    v_host_score := greatest(0, least(v_max_score, coalesce(r.host_score, 0)));
    v_guest_score := greatest(0, least(v_max_score, coalesce(r.guest_score, 0)));
  else
    v_host_score := greatest(0, least(v_max_score, coalesce(p_host_score, 0)));
    v_guest_score := greatest(0, least(v_max_score, coalesce(p_guest_score, 0)));
  end if;
  if v_host_score = v_guest_score then
    v_winner := null;
  elsif p_player_id is null and p_winner_id in (r.host_id, r.guest_id) then
    v_winner := p_winner_id;
  elsif v_host_score > v_guest_score then
    v_winner := r.host_id;
  else
    v_winner := r.guest_id;
  end if;

  update public.vs_rooms
  set host_score = v_host_score, guest_score = v_guest_score, winner_id = v_winner,
      status = 'completed', finish_reason = coalesce(finish_reason, 'completed'),
      finished_at = coalesce(finished_at, now()), updated_at = now()
  where id = p_room_id returning * into r;
  return jsonb_build_object(
    'ok', true, 'updated', true, 'room_id', r.id, 'status', r.status,
    'host_score', r.host_score, 'guest_score', r.guest_score,
    'winner_id', r.winner_id, 'finish_reason', r.finish_reason
  );
end;
$$;

grant execute on function public.portal_create_vs_room(text, text, text, text, text, int, text, text) to anon, authenticated;
grant execute on function public.portal_join_vs_room(text, text, text, text) to anon, authenticated;
grant execute on function public.portal_get_vs_room(uuid, text) to anon, authenticated;
grant execute on function public.portal_cancel_vs_room(uuid, text) to anon, authenticated;
grant execute on function public.portal_leave_vs_room(uuid, text) to anon, authenticated;
grant execute on function public.portal_vs_mark_ready(uuid, text, jsonb) to anon, authenticated;
grant execute on function public.portal_vs_start_round(uuid, text, int) to anon, authenticated;
grant execute on function public.portal_vs_submit_answer(uuid, text, int, int, int) to anon, authenticated;
grant execute on function public.portal_vs_forfeit_match(uuid, text, text) to anon, authenticated;
grant execute on function public.portal_finish_vs_match(uuid, int, int, text, text) to anon, authenticated;

commit;
