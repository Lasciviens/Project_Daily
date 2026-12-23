-- Run on the database as migrations 001–243 leave it, BEFORE 244 (scripts/verify-db-definer-path.mjs, in one
-- transaction that is rolled back): it shows what the owner-critic review of PR #693 read from the code — "A cache-column write
-- that only changes seconds, with the same play count, leaves seconds in `watched_at` on the episode or movie row while
-- the watch stays on the minute." 244's scenarios.sql has the same writes with the opposite outcome.
\set u1 '00000000-0000-0000-0000-000000000001'
select set_config('request.jwt.claim.sub', :'u1', true);
insert into public.tv_series (id, tmdb_id, title) values ('aa000000-0000-0000-0000-000000000001', 9001, 'A made-up show');
insert into public.movies (id, tmdb_id, title) values ('bb000000-0000-0000-0000-000000000001', 8001, 'A made-up film');
insert into public.user_tv_entries (id, user_id, tv_series_id, status) values ('aa100000-0000-0000-0000-000000000001', :'u1', 'aa000000-0000-0000-0000-000000000001', 'watching');
insert into public.user_movie_entries (id, user_id, movie_id, status) values ('bb100000-0000-0000-0000-000000000001', :'u1', 'bb000000-0000-0000-0000-000000000001', 'wishlist');
insert into public.media_watches (id, user_id, kind, tv_series_id, season_number, episode_number, watched_at)
values ('cc000000-0000-0000-0000-000000000001', :'u1', 'episode', 'aa000000-0000-0000-0000-000000000001', 1, 1, '2026-12-01 20:15:00+00');
insert into public.media_watches (id, user_id, kind, movie_entry_id, watched_at)
values ('cc000000-0000-0000-0000-000000000002', :'u1', 'movie', 'bb100000-0000-0000-0000-000000000001', '2026-12-02 21:30:00+00');
set constraints all immediate;
set constraints all deferred;

update public.user_tv_episodes set watched_at = '2026-12-01 20:15:37+00' where tv_series_id = 'aa000000-0000-0000-0000-000000000001';
update public.user_movie_entries set watched_at = '2026-12-02 21:30:42+00' where id = 'bb100000-0000-0000-0000-000000000001';
set constraints all immediate;

do $$
begin
  if not (select e.watched_at = '2026-12-01 20:15:37+00' from public.user_tv_episodes e where e.tv_series_id = 'aa000000-0000-0000-0000-000000000001')
     or not (select w.watched_at = '2026-12-01 20:15:00+00' from public.media_watches w where w.id = 'cc000000-0000-0000-0000-000000000001') then
    raise exception 'FAIL  before 244 the episode''s cache column was expected to keep the seconds while its watch stays on the minute';
  end if;
  raise notice 'ok  before 244: an episode''s cache column keeps the seconds (20:15:37) while its watch says 20:15:00';
  if not (select m.watched_at = '2026-12-02 21:30:42+00' from public.user_movie_entries m where m.id = 'bb100000-0000-0000-0000-000000000001')
     or not (select w.watched_at = '2026-12-02 21:30:00+00' from public.media_watches w where w.id = 'cc000000-0000-0000-0000-000000000002') then
    raise exception 'FAIL  before 244 the film''s cache column was expected to keep the seconds while its watch stays on the minute';
  end if;
  raise notice 'ok  before 244: a film''s cache column keeps the seconds (21:30:42) while its watch says 21:30:00';
end $$;
