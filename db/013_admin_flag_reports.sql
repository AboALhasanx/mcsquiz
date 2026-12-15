-- 013_admin_flag_reports.sql
--
-- Central QA reports are separate from encrypted per-account study bundles.
-- The browser cannot read or write the table directly. Its only write path is
-- a narrow SECURITY DEFINER RPC that validates the owner's existing account
-- PIN server-side and uses the existing account/IP attempt ledger.
--
-- Apply locally first; remote application is a separate release decision.

create table if not exists public.portal_admin_flags (
  report_key text primary key,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  updated_at timestamptz not null default now()
);

alter table public.portal_admin_flags enable row level security;
revoke all on table public.portal_admin_flags from public, anon, authenticated, service_role;

create or replace function public.portal_admin_flag(
  p_pin text,
  p_action text,
  p_report jsonb
)
returns table (status text, retry_after integer)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_handle constant text := 'aboalhasan';
  v_ip text := public.portal_client_ip();
  v_until timestamptz;
  v_report_key text;
  v_subject_id text;
  v_subject_title text;
  v_quiz_id text;
  v_qid text;
  v_stem text;
  v_tag text;
  v_note text;
  v_chapter_no integer := 1;
  v_tag_label text;
  v_payload jsonb;
  v_current_payload jsonb;
  v_input_updated_at bigint := 0;
  v_server_updated_at bigint;
  v_now_ms bigint;
  v_timestamp_text text;
  u public.portal_users%rowtype;
begin
  v_until := greatest(
    public.portal_block_until('handle:' || v_handle),
    public.portal_block_until('ip:' || v_ip)
  );
  if v_until is not null and v_until > now() then
    return query select 'too_many_attempts',
      greatest(1, ceil(extract(epoch from (v_until - now()))))::integer;
    return;
  end if;

  select * into u
    from public.portal_users pu
   where pu.handle = v_handle
   for update;

  if p_pin is null or length(p_pin) <> 4 or p_pin !~ '^[0-9]+$'
     or not found
     or u.pin_hash is null
     or u.pin_hash <> public._pin_hash(p_pin, u.pin_salt) then
    perform public.portal_bump_attempt('handle:' || v_handle, 5, 300);
    perform public.portal_bump_attempt('ip:' || v_ip, 100, 600);
    return query select 'bad_pin', 0;
    return;
  end if;

  delete from public.login_attempts where key = 'handle:' || v_handle;

  if p_action is null or p_action not in ('upsert', 'import', 'delete', 'clear') then
    raise exception 'invalid_admin_flag_action' using errcode = '22023';
  end if;

  -- Serialize mutations so a clear cannot race with an upsert or legacy import.
  perform pg_advisory_xact_lock(1303291977, 1);

  v_now_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  if p_action = 'clear' then
    select payload into v_current_payload
      from public.portal_admin_flags
     where report_key = '__portal_admin_flags_meta__';
    v_server_updated_at := greatest(
      v_now_ms,
      coalesce((v_current_payload->>'clearAt')::bigint, 0) + 1
    );
    delete from public.portal_admin_flags
     where report_key <> '__portal_admin_flags_meta__';
    insert into public.portal_admin_flags (report_key, payload, updated_at)
    values (
      '__portal_admin_flags_meta__',
      jsonb_build_object('clearAt', v_server_updated_at),
      clock_timestamp()
    )
    on conflict (report_key) do update
      set payload = excluded.payload,
          updated_at = excluded.updated_at;
    return query select 'ok', 0;
    return;
  end if;

  if p_report is null or jsonb_typeof(p_report) <> 'object'
     or octet_length(p_report::text) > 24000 then
    raise exception 'invalid_admin_flag_report' using errcode = '22023';
  end if;

  v_report_key := btrim(coalesce(p_report->>'key', ''));
  if v_report_key is null or v_report_key = '__portal_admin_flags_meta__'
     or length(v_report_key) < 3 or length(v_report_key) > 256
     or v_report_key !~ '^[A-Za-z0-9_|:-]+$' then
    raise exception 'invalid_admin_flag_key' using errcode = '22023';
  end if;

  if p_action = 'delete' then
    select payload into v_current_payload
      from public.portal_admin_flags
     where report_key = v_report_key;
    v_server_updated_at := greatest(
      v_now_ms,
      coalesce((v_current_payload->>'updatedAt')::bigint, 0) + 1
    );
    insert into public.portal_admin_flags (report_key, payload, updated_at)
    values (
      v_report_key,
      jsonb_build_object('deleted', true, 'updatedAt', v_server_updated_at),
      clock_timestamp()
    )
    on conflict (report_key) do update
      set payload = excluded.payload,
          updated_at = excluded.updated_at;
    return query select 'ok', 0;
    return;
  end if;

  v_subject_id := btrim(coalesce(p_report->>'subjectId', ''));
  v_subject_title := btrim(coalesce(p_report->>'subjectTitle', ''));
  v_quiz_id := btrim(coalesce(p_report->>'quizId', ''));
  v_qid := btrim(coalesce(p_report->>'qid', ''));
  v_stem := btrim(coalesce(p_report->>'stem', ''));
  v_tag := btrim(coalesce(p_report->>'tag', ''));
  v_note := coalesce(p_report->>'note', '');

  if length(v_subject_id) < 4 or length(v_subject_id) > 83
     or v_subject_id !~ '^[0-9][0-9]_[A-Za-z0-9_]+$'
     or length(v_subject_title) > 160
     or length(v_quiz_id) > 200
     or v_quiz_id !~ '^[A-Za-z0-9_-]+$'
      or length(v_qid) > 80
      or v_qid !~ '^[A-Za-z0-9_-]+$'
      or length(v_stem) > 5000
      or length(v_note) > 4000
      or v_tag is null
      or v_tag not in ('wrong_answer', 'wording', 'explanation', 'options') then
    raise exception 'invalid_admin_flag_fields' using errcode = '22023';
  end if;

  if v_report_key <> v_subject_id || '|' || v_quiz_id || '|' || v_qid then
    raise exception 'invalid_admin_flag_key' using errcode = '22023';
  end if;

  if coalesce(p_report->>'chapterNo', '') <> '' then
    if length(p_report->>'chapterNo') > 3
       or (p_report->>'chapterNo') !~ '^[0-9]+$' then
      raise exception 'invalid_admin_flag_chapter' using errcode = '22023';
    end if;
    v_chapter_no := (p_report->>'chapterNo')::integer;
  end if;

  select payload into v_current_payload
    from public.portal_admin_flags
   where report_key = v_report_key;

  if p_action = 'import' then
    -- A completed central clear is authoritative: old copies on an offline
    -- device must not repopulate reports that were deliberately cleared.
    if exists (
      select 1 from public.portal_admin_flags
       where report_key = '__portal_admin_flags_meta__'
    ) then
      return query select 'ok', 0;
      return;
    end if;
    v_timestamp_text := p_report->>'updatedAt';
    if v_timestamp_text ~ '^[0-9]{1,16}$' then
      v_input_updated_at := least(
        v_timestamp_text::numeric,
        v_now_ms::numeric + 300000
      )::bigint;
    end if;
    if v_current_payload is not null and (
      coalesce((v_current_payload->>'deleted')::boolean, false)
      or coalesce((v_current_payload->>'updatedAt')::bigint, 0) >= v_input_updated_at
    ) then
      return query select 'ok', 0;
      return;
    end if;
    v_server_updated_at := v_input_updated_at;
  else
    v_server_updated_at := greatest(
      v_now_ms,
      coalesce((v_current_payload->>'updatedAt')::bigint, 0) + 1
    );
  end if;

  v_tag_label := case v_tag
    when 'wrong_answer' then 'إجابة غير صحيحة'
    when 'wording' then 'صياغة أو ترجمة'
    when 'explanation' then 'الشرح غير دقيق'
    when 'options' then 'خلل في الخيارات'
  end;

  v_payload := jsonb_build_object(
    'key', v_report_key,
    'subjectId', v_subject_id,
    'subjectTitle', v_subject_title,
    'chapterNo', v_chapter_no,
    'quizId', v_quiz_id,
    'qid', v_qid,
    'stem', v_stem,
    'tag', v_tag,
    'tagLabel', v_tag_label,
    'note', v_note,
    'updatedAt', v_server_updated_at
  );

  insert into public.portal_admin_flags (report_key, payload, updated_at)
  values (v_report_key, v_payload, now())
  on conflict (report_key) do update
    set payload = excluded.payload,
        updated_at = excluded.updated_at;

  return query select 'ok', 0;
end;
$$;

revoke execute on function public.portal_admin_flag(text, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.portal_admin_flag(text, text, jsonb)
  to anon, authenticated;
