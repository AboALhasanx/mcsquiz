-- 007_portal_data_sync_capacity.sql
-- Leave headroom for encrypted personal bundles after client-side compression.

alter table public.portal_data
  drop constraint if exists portal_data_data_check;

alter table public.portal_data
  add constraint portal_data_data_check
  check (octet_length(data::text) <= 1000000);
