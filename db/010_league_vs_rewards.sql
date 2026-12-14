-- Weekly league points now include a bounded VS contribution (max 75/week)
-- on top of the quiz-correct cap of 5000. No other table or policy changes.
begin;
alter table public.league_xp drop constraint if exists league_xp_xp_check;
alter table public.league_xp
  add constraint league_xp_xp_check check (xp >= 0 and xp <= 5075);
commit;
