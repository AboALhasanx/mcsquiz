// Standalone SQL behavior test: no hosted Supabase project is touched.
// NODE_PATH should point at the temporary @electric-sql/pglite installation.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

async function main() {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema extensions;
      create table public.portal_users (
        id uuid primary key,
        handle text not null unique,
        pin_hash text,
        pin_salt text
      );
      create table public.login_attempts (
        key text primary key,
        count integer not null default 0,
        first_at timestamptz not null default now(),
        blocked_until timestamptz,
        updated_at timestamptz not null default now()
      );
      create function public._pin_hash(p_pin text, p_salt text)
      returns text language sql immutable as $$
        select coalesce(p_pin, '') || coalesce(p_salt, '')
      $$;
      create function public.portal_client_ip()
      returns text language sql stable as $$
        select coalesce(
          split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', 1),
          ''
        )
      $$;
      create function public.portal_block_until(p_key text)
      returns timestamptz language sql stable as $$
        select max(blocked_until) from public.login_attempts where key = p_key
      $$;
      create function public.portal_bump_attempt(p_key text, p_max integer, p_block_seconds integer)
      returns void language plpgsql as $$
      declare v_count integer;
      begin
        insert into public.login_attempts as a (key, count, first_at, updated_at)
        values (p_key, 1, now(), now())
        on conflict (key) do update set count = a.count + 1, updated_at = now()
        returning count into v_count;
        if v_count >= p_max then
          update public.login_attempts
             set blocked_until = now() + make_interval(secs => p_block_seconds),
                 updated_at = now()
           where key = p_key;
        end if;
      end
      $$;
      insert into public.portal_users (id, handle, pin_hash, pin_salt)
      values ('00000000-0000-0000-0000-000000000001', 'aboalhasan', '1234salt', 'salt');
    `);

    await db.exec(readFileSync(join(__dirname, '..', 'db', '013_admin_flag_reports.sql'), 'utf8'));
    console.log('PASS 013_admin_flag_reports.sql applies');

    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec(`set role ${role}`);
      await assert.rejects(db.query('select * from public.portal_admin_flags'), { code: '42501' });
      await assert.rejects(db.query(
        "insert into public.portal_admin_flags(report_key,payload) values ('k', '{}'::jsonb)"
      ), { code: '42501' });
      if (role === 'service_role') {
        await assert.rejects(db.query(
          "select * from public.portal_admin_flag('1234', 'clear', '{}'::jsonb)"
        ), { code: '42501' });
      }
      await db.exec('reset role');
    }
    console.log('PASS direct table reads and writes are denied');

    const rpc = async (action, pin, report = {}) => {
      const result = await db.query(
        'select * from public.portal_admin_flag($1, $2, $3::jsonb)',
        [pin, action, JSON.stringify(report)]
      );
      return result.rows[0];
    };
    await db.exec('set role anon');
    assert.equal((await rpc('upsert', '0000', {})).status, 'bad_pin');
    for (let i = 0; i < 4; i++) assert.equal((await rpc('upsert', '0000', {})).status, 'bad_pin');
    assert.equal((await rpc('upsert', '1234', {})).status, 'too_many_attempts');
    await db.exec('reset role');
    await db.exec('truncate public.login_attempts');
    await db.exec('set role anon');

    const first = {
      key: '04_Advanced_Software_Eng|Quiz_Ch01_S01_Source_MCQs|q1',
      subjectId: '04_Advanced_Software_Eng',
      subjectTitle: 'هندسة البرمجيات',
      chapterNo: 1,
      quizId: 'Quiz_Ch01_S01_Source_MCQs',
      qid: 'q1',
      stem: 'Question?',
      tag: 'options',
      tagLabel: 'spoofed label',
      note: 'First note',
      ownerPin: 'must not be stored',
    };
    assert.equal((await rpc('upsert', '1234', first)).status, 'ok');
    assert.equal((await rpc('upsert', '1234', { ...first, note: 'Updated note' })).status, 'ok');
    await db.exec('reset role');
    const saved = await db.query('select report_key, payload from public.portal_admin_flags');
    assert.equal(saved.rows.length, 1);
    assert.equal(saved.rows[0].payload.note, 'Updated note');
    assert.equal(saved.rows[0].payload.tagLabel, 'خلل في الخيارات');
    assert.equal(saved.rows[0].payload.ownerPin, undefined);
    console.log('PASS server-authenticated upsert sanitizes fields and updates one key');

    await db.exec('set role anon');
    assert.equal((await rpc('delete', '1234', { key: first.key })).status, 'ok');
    assert.equal((await rpc('upsert', '1234', first)).status, 'ok');
    await assert.rejects(rpc(null, '1234', first), { code: '22023' });
    await assert.rejects(rpc('unexpected', '1234', first), { code: '22023' });
    await assert.rejects(
      rpc('upsert', '1234', { ...first, tag: 'untrusted' }),
      { code: '22023' }
    );
    await assert.rejects(
      rpc('upsert', '1234', { ...first, key: 'other|quiz|q2' }),
      { code: '22023' }
    );
    await assert.rejects(
      rpc('delete', '1234', { key: '__portal_admin_flags_meta__' }),
      { code: '22023' }
    );
    assert.equal((await rpc('import', '1234', {
      ...first,
      key: '04_Advanced_Software_Eng|Quiz_Ch01_S01_Source_MCQs|q2',
      qid: 'q2',
      note: 'Imported legacy note',
      updatedAt: 100,
    })).status, 'ok');
    assert.equal((await rpc('import', '1234', {
      ...first,
      key: '04_Advanced_Software_Eng|Quiz_Ch01_S01_Source_MCQs|q2',
      qid: 'q2',
      note: 'Stale import must not replace it',
      updatedAt: 99,
    })).status, 'ok');
    await rpc('delete', '1234', {
      key: '04_Advanced_Software_Eng|Quiz_Ch01_S01_Source_MCQs|q2',
    });
    await rpc('import', '1234', {
      ...first,
      key: '04_Advanced_Software_Eng|Quiz_Ch01_S01_Source_MCQs|q2',
      qid: 'q2',
      note: 'Deleted legacy note must not return',
      updatedAt: 200,
    });
    assert.equal((await rpc('clear', '1234', {})).status, 'ok');
    await rpc('import', '1234', {
      ...first,
      key: '04_Advanced_Software_Eng|Quiz_Ch01_S01_Source_MCQs|q3',
      qid: 'q3',
      note: 'Cleared legacy note must not return',
      updatedAt: 300,
    });
    await rpc('upsert', '1234', {
      ...first,
      key: '04_Advanced_Software_Eng|Quiz_Ch01_S01_Source_MCQs|q4',
      qid: 'q4',
      note: 'New report after clear',
    });
    await db.exec('reset role');
    const afterClear = await db.query(
      "select report_key, payload from public.portal_admin_flags where report_key <> '__portal_admin_flags_meta__'"
    );
    assert.equal(afterClear.rows.length, 1);
    assert.equal(afterClear.rows[0].report_key, '04_Advanced_Software_Eng|Quiz_Ch01_S01_Source_MCQs|q4');
    assert.equal(afterClear.rows[0].payload.note, 'New report after clear');
    console.log('PASS authenticated delete and clear are restricted to the owner RPC');
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
