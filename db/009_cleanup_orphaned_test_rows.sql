-- 009_cleanup_orphaned_test_rows.sql
-- Remove the two orphaned QA leaderboard identities confirmed by the owner.
-- The first identity has no portal_users account, but its encrypted bundle is
-- intentionally removed as part of this cleanup request.

do $$
begin
  if exists (
    select 1 from public.portal_users
    where handle in ('acc-aboalhasan-live', 'master_tester')
  ) then
    raise exception 'refusing cleanup: a matching portal_users account exists';
  end if;
end
$$;

delete from public.portal_data
where user_id = 'u:acc-aboalhasan-live';

delete from public.league_xp
where user_id in (
  'u:acc-aboalhasan-live',
  'u:test-uuid-subject-mastery'
);
