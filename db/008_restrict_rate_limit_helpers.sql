-- 008_restrict_rate_limit_helpers.sql
-- These SECURITY DEFINER helpers are only called by the account RPCs below.
-- Keep direct Data API callers from choosing arbitrary lock keys and durations.
-- The account RPCs execute as their owner (postgres), which retains EXECUTE.

revoke execute on function public.portal_bump_attempt(text, integer, integer)
  from public, anon, authenticated, service_role;

revoke execute on function public.portal_block_until(text)
  from public, anon, authenticated, service_role;
