-- Migration 218 (media alerts) after it ran twice (scripts/verify-db-media-alerts.mjs), on 211–217 and the stand-ins of
-- notifications/seed.sql, notification-center/seed.sql and media-alerts/seed.sql. Setup runs as the superuser; the daily
-- check's calls run as `service_role` (as the media-watch function makes them); app reads and writes run as
-- `authenticated` (test.uid picks the caller: unset = the owner …01, …02 = another allowed account, …03 = an account
-- outside the owner lock). Days are relative to today, at least 20 days away, so Oslo's day and the server's agree.
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
grant execute on function public.t_ok(boolean, text) to authenticated, service_role;
create or replace function public.t_refused(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'written';
exception when others then
  return sqlstate;
end $$;
grant execute on function public.t_refused(text) to authenticated, service_role;
-- A day n days from today, as the batch sends it.
create or replace function public.t_d(n integer) returns text language sql stable as $$ select to_char(current_date + n, 'YYYY-MM-DD') $$;
grant execute on function public.t_d(integer) to service_role;
-- The daily check's call for the owner.
create or replace function public.t_apply(p_items jsonb) returns jsonb language sql as $$
  select public.media_watch_apply('00000000-0000-0000-0000-000000000001', p_items)
$$;
grant execute on function public.t_apply(jsonb) to service_role;
create or replace function public.t_events(p_kind text) returns integer language sql volatile as $$
  select count(*)::integer from public.media_title_events where user_id = '00000000-0000-0000-0000-000000000001' and kind = p_kind
$$;
grant execute on function public.t_events(text) to service_role;
-- "A day later": every event so far moves one day back (the daily check runs once a day; news is at most one per title,
-- kind and Oslo day).
create or replace function public.t_next_day(p_days integer default 1) returns void language sql as $$
  update public.media_title_events set created_at = created_at - make_interval(days => p_days)
$$;
grant execute on function public.t_next_day(integer) to service_role;

-- The library: the owner's films and shows in every status (Dropped too), a catalogue name and poster that are input,
-- another account's film. Film ids 1001…, show ids 2001…, bookmarks 3001….
insert into public.movies (id, tmdb_id, title, poster_path) values
  ('61000000-0000-0000-0000-000000000001', 1001, 'Dune: Part Three', '/dune3.jpg'),
  ('61000000-0000-0000-0000-000000000002', 1002, 'Dune: Part Two', '/dune2.jpg'),
  ('61000000-0000-0000-0000-000000000003', 1003, 'A Dropped Film', null),
  ('61000000-0000-0000-0000-000000000004', 1004, 'Not yours', null),
  ('61000000-0000-0000-0000-000000000005', 1005, E'Evil\u0007\nName', 'https://evil.example/x.jpg'),
  ('61000000-0000-0000-0000-000000000006', 1006, 'A Paused Film', null);
insert into public.user_movie_entries (user_id, movie_id, status) values
  ('00000000-0000-0000-0000-000000000001', '61000000-0000-0000-0000-000000000001', 'wishlist'),
  ('00000000-0000-0000-0000-000000000001', '61000000-0000-0000-0000-000000000002', 'completed'),
  ('00000000-0000-0000-0000-000000000001', '61000000-0000-0000-0000-000000000003', 'dropped'),
  ('00000000-0000-0000-0000-000000000002', '61000000-0000-0000-0000-000000000004', 'watching'),
  ('00000000-0000-0000-0000-000000000001', '61000000-0000-0000-0000-000000000005', 'watching'),
  ('00000000-0000-0000-0000-000000000001', '61000000-0000-0000-0000-000000000006', 'paused');
insert into public.tv_series (id, tmdb_id, title, poster_path) values
  ('62000000-0000-0000-0000-000000000001', 2001, 'Severance', '/sev.jpg'),
  ('62000000-0000-0000-0000-000000000002', 2002, 'A Dropped Show', null),
  ('62000000-0000-0000-0000-000000000003', 2003, 'A New Show', null);
insert into public.user_tv_entries (user_id, tv_series_id, status) values
  ('00000000-0000-0000-0000-000000000001', '62000000-0000-0000-0000-000000000001', 'completed'),
  ('00000000-0000-0000-0000-000000000001', '62000000-0000-0000-0000-000000000002', 'dropped'),
  ('00000000-0000-0000-0000-000000000001', '62000000-0000-0000-0000-000000000003', 'wishlist');

-- ── The migration ────────────────────────────────────────────────────────────
select public.t_ok(to_regprocedure('public.notification_feed(integer, timestamptz, boolean, text[], boolean, uuid, uuid[])') is not null
  and (select count(*) from pg_proc where proname = 'notification_feed') = 1
  and (select count(*) from pg_proc where proname = 'notifications_claim') = 1,
  'two runs leave the feed and the claim with one signature each');
select public.t_ok((select count(*) from cron.job where jobname = 'lascis-media-watch') = 1
  and (select command from cron.job where jobname = 'lascis-media-watch') like '%functions/v1/media-watch%'
  and (select command from cron.job where jobname = 'lascis-media-watch') like '%name = ''PUSH_CRON_SECRET''%'
  and (select schedule from cron.job where jobname = 'lascis-media-watch') = '0 9 * * *',
  'one daily timer calls media-watch with the cron secret read from Vault inside the job');
select public.t_ok((select array_agg(public.notification_default_channel(k) order by o)
                      from unnest(array['season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival']) with ordinality u(k, o))
  = array['push_now', 'push_now', 'in_app', 'push_now', 'in_app'],
  'the five kinds'' defaults: a season and a cinema date Now, a trailer and a streaming service In app');

-- ── The browser can't call the functions or write the state and the events ───
select public.t_ok(not has_function_privilege('authenticated', p, 'execute') and not has_function_privilege('anon', p, 'execute'),
  format('the browser cannot call %s', p))
  from unnest(array['public.media_watch_apply(uuid, jsonb)', 'public.media_watch_targets(uuid)', 'public.notifications_claim(uuid, text, timestamptz)',
    'public.media_watch_int(jsonb, text, integer, integer)', 'public.media_watch_day(jsonb, text)', 'public.media_watch_list(jsonb, text, text)',
    'public.media_watch_title(text)']) p;
select public.t_ok(not has_table_privilege('authenticated', t, p), format('the browser has no %s on %s', p, t))
  from unnest(array['public.media_title_state', 'public.media_title_events']) t, unnest(array['insert', 'delete']) p;
select public.t_ok(not has_table_privilege('authenticated', 'public.media_title_state', 'update')
  and not has_column_privilege('authenticated', 'public.media_title_events', 'title', 'update')
  and not has_column_privilege('authenticated', 'public.media_title_events', 'kind', 'update')
  and has_column_privilege('authenticated', 'public.media_title_events', 'seen_at', 'update'),
  'the browser changes no snapshot, and of an event only seen_at');
select public.t_ok(not has_table_privilege('anon', t, 'select'), format('anon reads nothing of %s', t))
  from unnest(array['public.media_title_state', 'public.media_title_events', 'public.media_bookmarks']) t;
set role authenticated;
select public.t_ok(public.t_refused($q$select public.media_watch_apply('00000000-0000-0000-0000-000000000001', '[]')$q$) = '42501',
  'a signed-in browser calling media_watch_apply is refused');
select public.t_ok(public.t_refused($q$insert into public.media_title_events (media_type, tmdb_id, kind, title, video_key) values ('movie', 1001, 'title_trailer', 'Forged', 'abcdefghijk')$q$) = '42501',
  'a forged event from the browser is refused');
select public.t_ok(public.t_refused($q$insert into public.media_title_state (media_type, tmdb_id, title) values ('movie', 1001, 'Forged')$q$) = '42501',
  'a forged snapshot from the browser is refused');
reset role;

-- ── The bookmark: the owner's own, under the owner lock ──────────────────────
set role authenticated;
insert into public.media_bookmarks (tmdb_id, title, poster_path) values (3001, 'A Bookmarked Film', '/bm.jpg');
insert into public.media_bookmarks (tmdb_id, title, poster_path) values (1001, 'Dune 3 (bookmark name)', null);
select public.t_ok((select user_id from public.media_bookmarks where tmdb_id = 3001) = '00000000-0000-0000-0000-000000000001',
  'a bookmark is the signed-in account''s (user_id defaults to it)');
select public.t_ok(public.t_refused($q$insert into public.media_bookmarks (tmdb_id, title) values (3001, 'Twice')$q$) = '23505',
  'a film is bookmarked once');
select public.t_ok(public.t_refused($q$insert into public.media_bookmarks (tmdb_id, title, poster_path) values (3002, 'X', 'https://evil.example/p.jpg')$q$) = '23514'
  and public.t_refused($q$insert into public.media_bookmarks (tmdb_id, title) values (3003, '   ')$q$) = '23514'
  and public.t_refused($q$insert into public.media_bookmarks (tmdb_id, title) values (0, 'X')$q$) = '23514'
  and public.t_refused($q$insert into public.media_bookmarks (tmdb_id, title) values (3004, repeat('x', 301))$q$) = '23514',
  'a bookmark''s poster is a TMDB path, its name not blank and at most 300, its id positive');
set test.uid = '00000000-0000-0000-0000-000000000002';
select public.t_ok((select count(*) from public.media_bookmarks) = 0, 'another account sees none of the owner''s bookmarks');
update public.media_bookmarks set title = 'Taken' where tmdb_id = 3001;
delete from public.media_bookmarks where tmdb_id = 3001;
select public.t_ok(public.t_refused($q$insert into public.media_bookmarks (user_id, tmdb_id, title) values ('00000000-0000-0000-0000-000000000001', 3005, 'Planted')$q$) = '42501',
  'another account cannot plant a bookmark on the owner''s account');
set test.uid = '00000000-0000-0000-0000-000000000003';
select public.t_ok(public.t_refused($q$insert into public.media_bookmarks (tmdb_id, title) values (3006, 'Outsider')$q$) = '42501',
  'an account outside the owner lock cannot bookmark');
reset test.uid;
select public.t_ok((select title from public.media_bookmarks where tmdb_id = 3001) = 'A Bookmarked Film',
  '…nor change or delete the owner''s (row level security)');
reset role;
select public.t_ok(exists (select 1 from public.audit_logs where table_name = 'media_bookmarks' and operation = 'INSERT' and row_id is not null),
  'a bookmark is audited with its id (Activity''s Undo)');

-- ── What the daily check watches ─────────────────────────────────────────────
set role service_role;
select public.t_ok((select array_agg(media_type || ':' || tmdb_id order by media_type, tmdb_id) from public.media_watch_targets('00000000-0000-0000-0000-000000000001'))
  = array['movie:1001', 'movie:1002', 'movie:1003', 'movie:1005', 'movie:1006', 'movie:3001', 'tv:2001', 'tv:2002', 'tv:2003'],
  'the targets: every library title whatever its status (Dropped and Paused too), plus bookmarked films; not another account''s; a film once');
select public.t_ok((select title from public.media_watch_targets('00000000-0000-0000-0000-000000000001') where tmdb_id = 1001) = 'Dune: Part Three'
  and (select title || '|' || coalesce(poster_path, 'none') from public.media_watch_targets('00000000-0000-0000-0000-000000000001') where tmdb_id = 1005) = 'Evil Name|none',
  'a library name wins over a bookmark''s; a catalogue name is cleaned and a poster that is not a TMDB path is dropped');
reset role;

-- ── Bad input is refused, and writes nothing ─────────────────────────────────
set role service_role;
select public.t_ok(public.t_refused(q) = '22023', format('refused: %s', left(q, 150)))
  from unnest(array[
    $q$select public.t_apply('{"media_type":"movie","tmdb_id":1001}')$q$,
    $q$select public.t_apply('null')$q$,
    $q$select public.t_apply((select jsonb_agg(jsonb_build_object('media_type', 'movie', 'tmdb_id', 1001)) from generate_series(1, 201)))$q$,
    $q$select public.t_apply('["movie"]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":1001,"url":"https://evil.example"}]')$q$,
    $q$select public.t_apply('[{"media_type":"game","tmdb_id":1001}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":"1001"}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":0}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":1001.5}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie"}]')$q$,
    $q$select public.t_apply('[{"media_type":"tv","tmdb_id":2001,"tv_status":"Hacked"}]')$q$,
    $q$select public.t_apply('[{"media_type":"tv","tmdb_id":2001,"season_count":501}]')$q$,
    $q$select public.t_apply('[{"media_type":"tv","tmdb_id":2001,"next_episode":-1}]')$q$,
    $q$select public.t_apply('[{"media_type":"tv","tmdb_id":2001,"next_air_date":"2027-02-30"}]')$q$,
    $q$select public.t_apply('[{"media_type":"tv","tmdb_id":2001,"next_air_date":"14.03.2027"}]')$q$,
    $q$select public.t_apply('[{"media_type":"tv","tmdb_id":2001,"next_air_date":"2101-01-01"}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":1001,"trailer_keys":["javascript:alert(1)"]}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":1001,"trailer_keys":"abcdefghijk"}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":1001,"trailer_keys":[12345678901]}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":1001,"providers":["<script>"]}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":1001,"providers":["Netflix\n"]}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":1001,"providers":["Netflix‮"]}]')$q$,
    $q$select public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 1001, 'providers', (select jsonb_agg('P' || g) from generate_series(1, 51) g))))$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":1001,"season_count":2}]')$q$,
    $q$select public.t_apply('[{"media_type":"tv","tmdb_id":2001,"no_cinema_date":"2027-01-01"}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":1001,"gone":"yes"}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":1001,"gone":true,"no_cinema_date":"2027-01-01"}]')$q$,
    $q$select public.media_watch_apply(null, '[]')$q$,
    $q$select public.media_watch_apply('00000000-0000-0000-0000-000000000003', '[]')$q$
  ]) q;
select public.t_ok(not exists (select 1 from public.media_title_state) and not exists (select 1 from public.media_title_events),
  'a refused batch writes nothing (one transaction)');
reset role;

-- ── The first snapshot is a baseline ─────────────────────────────────────────
-- A reminder the owner made for the bookmarked film, on a date that is not the Norwegian one.
insert into public.media_release_reminders (id, user_id, media_type, tmdb_id, title, release_date, offsets, sent_offsets) values
  ('63000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'movie', 1001, 'Dune: Part Three', current_date + 60, '{30,7}', '{30}'),
  ('63000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'movie', 3001, 'A Bookmarked Film', current_date + 90, '{7}', '{}');
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(
    jsonb_build_object('media_type', 'movie', 'tmdb_id', 1001, 'trailer_keys', jsonb_build_array('aaaaaaaaaaa'), 'providers', '[]'::jsonb),
    jsonb_build_object('media_type', 'movie', 'tmdb_id', 1002, 'providers', '[]'::jsonb),
    jsonb_build_object('media_type', 'movie', 'tmdb_id', 1003),
    jsonb_build_object('media_type', 'movie', 'tmdb_id', 1004, 'no_cinema_date', public.t_d(30)),
    jsonb_build_object('media_type', 'movie', 'tmdb_id', 3001, 'no_cinema_date', public.t_d(25)),
    jsonb_build_object('media_type', 'tv', 'tmdb_id', 2001, 'tv_status', 'Ended', 'season_count', 2),
    jsonb_build_object('media_type', 'tv', 'tmdb_id', 2002, 'tv_status', 'Returning Series', 'season_count', 3),
    jsonb_build_object('media_type', 'tv', 'tmdb_id', 2003, 'tv_status', 'In Production', 'season_count', 1, 'next_season', 1, 'next_episode', 1, 'next_air_date', public.t_d(40)),
    jsonb_build_object('media_type', 'tv', 'tmdb_id', 9999, 'season_count', 1)
  )) = '{"titles": 7, "events": 0}',
  'the first snapshot of each title is stored as a baseline: no news; a title not in the account''s library or bookmarks is skipped');
reset role;
select public.t_ok(not exists (select 1 from public.notifications where link_kind = 'media_title_event'), '…and no notice');
select public.t_ok(not exists (select 1 from public.media_title_state where tmdb_id in (1004, 9999)), '…another account''s film and an unknown id are not stored');
select public.t_ok(not exists (select 1 from public.media_release_reminders where tmdb_id = 2003),
  'a new show''s start day at its baseline makes no reminder (none unless the owner made one)');
select public.t_ok((select release_date = current_date + 25 and sent_offsets = '{}' from public.media_release_reminders where id = '63000000-0000-0000-0000-000000000002'),
  'an existing film reminder follows the Norwegian cinema date even at the baseline (no notice)');
select public.t_ok((select title from public.media_title_state where tmdb_id = 1001) = 'Dune: Part Three'
  and (select providers from public.media_title_state where tmdb_id = 1001) = '{}'
  and (select providers from public.media_title_state where tmdb_id = 1003) is null,
  'the snapshot keeps the library''s name; an empty list is "none", a missing one unknown');

-- The same batch again adds nothing.
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(
    jsonb_build_object('media_type', 'movie', 'tmdb_id', 1001, 'trailer_keys', jsonb_build_array('aaaaaaaaaaa'), 'providers', '[]'::jsonb),
    jsonb_build_object('media_type', 'movie', 'tmdb_id', 3001, 'no_cinema_date', public.t_d(25)),
    jsonb_build_object('media_type', 'tv', 'tmdb_id', 2001, 'tv_status', 'Ended', 'season_count', 2),
    jsonb_build_object('media_type', 'tv', 'tmdb_id', 2003, 'tv_status', 'In Production', 'season_count', 1, 'next_season', 1, 'next_episode', 1, 'next_air_date', public.t_d(40))
  )) ->> 'events' = '0', 'a repeat of the same snapshot adds nothing');
reset role;

-- ── season_announced (a Dropped show too) ────────────────────────────────────
set role service_role;
select public.t_ok(public.t_apply('[{"media_type":"tv","tmdb_id":2002,"tv_status":"Returning Series","season_count":4}]') ->> 'events' = '1',
  'a Dropped show''s season count grows: news');
select public.t_ok(public.t_apply('[{"media_type":"tv","tmdb_id":2002,"tv_status":"Returning Series","season_count":4}]') ->> 'events' = '0'
  and public.t_events('season_announced') = 1, '…once: the repeat adds nothing');
select public.t_ok(public.t_apply('[{"media_type":"tv","tmdb_id":2002,"season_count":null,"tv_status":null}]') ->> 'events' = '0', 'a null season count is no change');
select public.t_ok((select season_count || ' ' || tv_status from public.media_title_state where tmdb_id = 2002) = '4 Returning Series', '…and the stored one stays');
reset role;
select public.t_ok((select n.kind || ' ' || coalesce(n.due_on::text, '-') || ' ' || n.dedupe_key = 'season_announced - season_announced:' || e.id
                      from public.notifications n join public.media_title_events e on e.id = n.link_id
                     where e.kind = 'season_announced'),
  'the notice: its kind, no day (none announced), a dedupe key built from the event');
select public.t_ok(public.notification_extra('00000000-0000-0000-0000-000000000001', 'season_announced',
                     (select id from public.media_title_events where kind = 'season_announced'), null) = 'Season 4',
  '…its extra says the season');

-- ── season_premiere: news, a reminder on its start day, a moved day ──────────
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'tv', 'tmdb_id', 2001, 'tv_status', 'Returning Series',
    'season_count', 3, 'next_season', 3, 'next_episode', 1, 'next_air_date', public.t_d(100)))) ->> 'events' = '1'
  and public.t_events('season_premiere') = 1 and public.t_events('season_announced') = 1,
  'a completed show gets season 3 with its start day: one premiere notice (the start day says the season is coming; no second "announced")');
reset role;
select public.t_ok((select n.due_on = current_date + 100 from public.notifications n join public.media_title_events e on e.id = n.link_id
                     where e.kind = 'season_premiere'), '…its day is the start day');
select public.t_ok((select release_date = current_date + 100 and offsets = '{0}' and sent_offsets = '{}' and title = 'Severance'
                      from public.media_release_reminders where media_type = 'tv' and tmdb_id = 2001),
  '…and the show gets a start-day reminder (122) on it');
update public.media_release_reminders set offsets = '{7,0}', sent_offsets = '{7}' where media_type = 'tv' and tmdb_id = 2001;
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'tv', 'tmdb_id', 2001,
    'season_count', 3, 'next_season', 3, 'next_episode', 1, 'next_air_date', public.t_d(100)))) ->> 'events' = '0',
  'the same start day again: nothing');
select public.t_next_day();
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'tv', 'tmdb_id', 2001,
    'season_count', 3, 'next_season', 3, 'next_episode', 1, 'next_air_date', public.t_d(110)))) ->> 'events' = '1'
  and public.t_events('season_premiere') = 2, 'a day later the start day moves: news again');
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'tv', 'tmdb_id', 2001,
    'season_count', null, 'next_season', null, 'next_episode', null, 'next_air_date', null))) ->> 'events' = '0',
  'a snapshot of nulls is no change');
select public.t_ok((select next_air_date = current_date + 110 and next_season = 3 and season_count = 3 from public.media_title_state where tmdb_id = 2001),
  '…and the stored season and day stay');
reset role;
select public.t_ok((select release_date = current_date + 110 and offsets = '{7,0}' and sent_offsets = '{}'
                      from public.media_release_reminders where media_type = 'tv' and tmdb_id = 2001),
  'the reminder follows the moved day, keeps the owner''s marks and starts them again');
select public.t_ok((select count(*) from public.notifications where kind = 'season_premiere') = 2,
  'two premiere notices, one per day');
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'tv', 'tmdb_id', 2001,
    'next_season', 3, 'next_episode', 2, 'next_air_date', public.t_d(117)))) ->> 'events' = '0',
  'the next episode is not a season''s first: no premiere news');
reset role;

-- ── title_trailer ────────────────────────────────────────────────────────────
set role service_role;
select public.t_ok(public.t_apply('[{"media_type":"movie","tmdb_id":1001,"trailer_keys":["bbbbbbbbbbb","ccccccccccc","aaaaaaaaaaa"]}]') ->> 'events' = '1',
  'new trailers: news');
select public.t_ok((select string_agg(video_key, ',') from public.media_title_events where kind = 'title_trailer') = 'bbbbbbbbbbb',
  '…one per title and run, the first new key');
select public.t_ok(public.t_apply('[{"media_type":"movie","tmdb_id":1001,"trailer_keys":["bbbbbbbbbbb","ccccccccccc","aaaaaaaaaaa"]}]') ->> 'events' = '0',
  '…the repeat adds nothing');
select public.t_ok(public.t_apply('[{"media_type":"movie","tmdb_id":1001,"trailer_keys":["aaaaaaaaaaa"]}]') ->> 'events' = '0'
  and public.t_apply('[{"media_type":"movie","tmdb_id":1001,"trailer_keys":["ccccccccccc","aaaaaaaaaaa"]}]') ->> 'events' = '0'
  and public.t_apply('[{"media_type":"movie","tmdb_id":1001,"trailer_keys":null}]') ->> 'events' = '0',
  'a key that drops out of TMDB''s list and comes back is not news; a null list is no change');
select public.t_ok((select trailer_keys from public.media_title_state where tmdb_id = 1001) = '{ccccccccccc,aaaaaaaaaaa,bbbbbbbbbbb}',
  'the stored keys gather, newest first');
select public.t_ok(public.t_apply('[{"media_type":"movie","tmdb_id":1003,"trailer_keys":["ddddddddddd"]}]') ->> 'events' = '0'
  and public.t_apply('[{"media_type":"movie","tmdb_id":1003,"trailer_keys":["eeeeeeeeeee","ddddddddddd"]}]') ->> 'events' = '1',
  'a Dropped film: its first known list is the baseline, a later key is news');
reset role;
select public.t_ok((select count(*) from public.notifications where kind = 'title_trailer' and due_on is null) = 2, 'two trailer notices, no day');

-- ── cinema_date ──────────────────────────────────────────────────────────────
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 1001, 'no_cinema_date', public.t_d(30)))) ->> 'events' = '1',
  'a Norwegian cinema date is announced: news');
reset role;
select public.t_ok((select release_date = current_date + 30 and offsets = '{30,7}' and sent_offsets = '{}'
                      from public.media_release_reminders where id = '63000000-0000-0000-0000-000000000001'),
  '…the owner''s film reminder follows it and starts its marks again');
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 1001, 'no_cinema_date', public.t_d(30)))) ->> 'events' = '0',
  '…the repeat adds nothing');
select public.t_next_day();
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 1001, 'no_cinema_date', public.t_d(44)))) ->> 'events' = '1'
  and public.t_events('cinema_date') = 2, 'a day later the date moves: news again');
select public.t_ok(public.t_apply('[{"media_type":"movie","tmdb_id":1001,"no_cinema_date":null}]') ->> 'events' = '0', 'a null date is no change');
select public.t_ok((select no_cinema_date from public.media_title_state where tmdb_id = 1001) = current_date + 44, '…and the stored one stays');
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 1001, 'no_cinema_date', public.t_d(-30)))) ->> 'events' = '0',
  'a date in the past is not news');
reset role;
select public.t_ok((select release_date from public.media_release_reminders where id = '63000000-0000-0000-0000-000000000001') = current_date + 44,
  '…and a reminder never follows a past date');
select public.t_ok(not exists (select 1 from public.media_release_reminders where media_type = 'movie' and tmdb_id = 1002),
  'a film without a reminder gets none');
select public.t_ok((select string_agg(n.due_on::text, ',' order by n.due_on) from public.notifications n where n.kind = 'cinema_date')
  = (current_date + 30)::text || ',' || (current_date + 44)::text, 'each cinema notice carries its date');

-- ── streaming_arrival ────────────────────────────────────────────────────────
set role service_role;
select public.t_ok(public.t_apply('[{"media_type":"movie","tmdb_id":1002,"providers":["Netflix"]}]') ->> 'events' = '1',
  'a film arrives on a streaming service in Norway: news');
select public.t_ok(public.t_apply('[{"media_type":"movie","tmdb_id":1002,"providers":["Netflix"]}]') ->> 'events' = '0'
  and public.t_apply('[{"media_type":"movie","tmdb_id":1002,"providers":null}]') ->> 'events' = '0',
  '…the repeat and a null list add nothing');
select public.t_ok(public.t_apply('[{"media_type":"movie","tmdb_id":1002,"providers":["Netflix","Strøm Play","Netflix"]}]') ->> 'events' = '1',
  'another service: one more (a name with ø is kept as it is; a duplicate counts once)');
reset role;
select public.t_ok((select array_agg(provider order by created_at, provider) from public.media_title_events where kind = 'streaming_arrival') = '{Netflix,"Strøm Play"}'
  and public.notification_extra('00000000-0000-0000-0000-000000000001', 'streaming_arrival',
        (select id from public.media_title_events where provider = 'Strøm Play'), null) = 'Strøm Play',
  '…each arrival names its service (the notice''s extra)');
set role service_role;
select public.t_ok(public.t_apply('[{"media_type":"movie","tmdb_id":1003,"providers":["Viaplay"]}]') ->> 'events' = '0'
  and public.t_apply('[{"media_type":"movie","tmdb_id":1003,"providers":["Viaplay","Max"]}]') ->> 'events' = '1',
  'a list never known before is its baseline; a service after it is news');
select public.t_ok(public.t_apply('[{"media_type":"movie","tmdb_id":1006,"providers":[]}]') ->> 'events' = '0'
  and public.t_apply('[{"media_type":"movie","tmdb_id":1006,"providers":["A1","B2","C3","D4","E5"]}]') ->> 'events' = '3',
  'at most three arrivals per title and run');
reset role;

-- ── An empty trailer list stays empty: the first key is news ─────────────────
set role service_role;
select public.t_ok(public.t_apply('[{"media_type":"movie","tmdb_id":1002,"trailer_keys":[]}]') ->> 'events' = '0', 'a title snapshotted with no trailers: no news');
reset role;
select public.t_ok((select trailer_keys from public.media_title_state where tmdb_id = 1002) = '{}', '…stored as an empty list (known: none), not as unknown');
set role service_role;
select public.t_ok(public.t_apply('[{"media_type":"movie","tmdb_id":1002,"trailer_keys":["hhhhhhhhhhh"]}]') ->> 'events' = '1', '…its first trailer is news');
reset role;
select public.t_ok((select count(*) from public.notifications n join public.media_title_events e on e.id = n.link_id
                     where e.tmdb_id = 1002 and e.kind = 'title_trailer' and n.kind = 'title_trailer' and e.video_key = 'hhhhhhhhhhh') = 1,
  '…a title_trailer notice');

-- ── A date TMDB flips back and forth (A → B → A): news once a day at most, once per day named ──
update public.media_release_reminders set sent_offsets = '{7}' where id = '63000000-0000-0000-0000-000000000002';
select public.t_next_day();
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 3001, 'no_cinema_date', public.t_d(50)))) ->> 'events' = '1',
  'flip: the bookmarked film''s date moves to A: news');
reset role;
select public.t_ok((select release_date = current_date + 50 and sent_offsets = '{}' from public.media_release_reminders where id = '63000000-0000-0000-0000-000000000002'),
  '…its reminder follows A and starts its marks again');
update public.media_release_reminders set sent_offsets = '{7}' where id = '63000000-0000-0000-0000-000000000002';
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 3001, 'no_cinema_date', public.t_d(60)))) ->> 'events' = '0',
  'flip: the same day it moves on to B: no second notice that day');
reset role;
select public.t_ok((select no_cinema_date from public.media_title_state where tmdb_id = 3001) = current_date + 60
  and (select release_date from public.media_release_reminders where id = '63000000-0000-0000-0000-000000000002') = current_date + 60,
  '…the snapshot and the reminder still follow B');
update public.media_release_reminders set sent_offsets = '{7}' where id = '63000000-0000-0000-0000-000000000002';
select public.t_next_day();
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 3001, 'no_cinema_date', public.t_d(50)))) ->> 'events' = '0',
  'flip: a day later back to A, news within 7 days: no notice');
reset role;
select public.t_ok((select release_date = current_date + 50 and sent_offsets = '{7}' from public.media_release_reminders where id = '63000000-0000-0000-0000-000000000002'),
  '…the reminder follows A and keeps its marks (not started again)');
select public.t_next_day();
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 3001, 'no_cinema_date', public.t_d(60)))) ->> 'events' = '1',
  'flip: a day later B again, never news before: one notice');
select public.t_next_day();
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 3001, 'no_cinema_date', public.t_d(50)))) ->> 'events' = '0', 'flip: A again: nothing');
select public.t_next_day();
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 3001, 'no_cinema_date', public.t_d(60)))) ->> 'events' = '0', 'flip: B again: nothing');
select public.t_next_day(8);
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 3001, 'no_cinema_date', public.t_d(50)))) ->> 'events' = '1',
  'flip: back to A more than 7 days after it was news: news again');
reset role;
select public.t_next_day();
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'tv', 'tmdb_id', 2001,
    'season_count', 3, 'next_season', 3, 'next_episode', 1, 'next_air_date', public.t_d(120)))) ->> 'events' = '1',
  'flip: a show''s start day moves to a new day: news');
select public.t_next_day();
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'tv', 'tmdb_id', 2001,
    'season_count', 3, 'next_season', 3, 'next_episode', 1, 'next_air_date', public.t_d(130)))) ->> 'events' = '1',
  'flip: a day later it moves again, to a day never news: news');
select public.t_next_day();
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'tv', 'tmdb_id', 2001,
    'season_count', 3, 'next_season', 3, 'next_episode', 1, 'next_air_date', public.t_d(120)))) ->> 'events' = '0'
  and public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'tv', 'tmdb_id', 2001,
    'season_count', 3, 'next_season', 3, 'next_episode', 1, 'next_air_date', public.t_d(130)))) ->> 'events' = '0',
  'flip: back to a start day that was news within 7 days, and on again the same day: nothing');
reset role;
select public.t_ok(public.media_watch_title(E'Dune​ ‮Part⁦ Two﻿') = 'Dune Part Two',
  'a name loses zero-width and bidi format characters and control characters');

-- ── A cinema date that is news gives a film its reminder ────────────────────
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 1006, 'no_cinema_date', public.t_d(40)))) ->> 'events' = '1',
  'a library film without a reminder gets its Norwegian cinema date: news');
reset role;
select public.t_ok((select release_date = current_date + 40 and offsets = '{7,0}' and sent_offsets = '{}' and title = 'A Paused Film' and poster_path is null
                      from public.media_release_reminders where media_type = 'movie' and tmdb_id = 1006),
  '…and a reminder (122''s default: a week before and on the day) on that date, with the library''s name');
select public.t_next_day();
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 1006, 'no_cinema_date', public.t_d(47)))) ->> 'events' = '1',
  '…a day later the date moves: news');
reset role;
select public.t_ok((select count(*) = 1 and min(release_date) = current_date + 47 and bool_and(offsets = '{7,0}')
                      from public.media_release_reminders where media_type = 'movie' and tmdb_id = 1006),
  '…the one reminder follows it');
set role authenticated;
insert into public.media_bookmarks (tmdb_id, title, poster_path) values (3010, 'Bookmarked Later', '/b2.jpg');
reset role;
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 3010, 'no_cinema_date', public.t_d(40)))) ->> 'events' = '0',
  'a bookmarked film''s first snapshot with a cinema date: a baseline, no news');
reset role;
select public.t_ok(not exists (select 1 from public.media_release_reminders where tmdb_id = 3010), '…and no reminder (no news)');
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 3010, 'no_cinema_date', public.t_d(52)))) ->> 'events' = '1',
  'its date moves: news');
reset role;
select public.t_ok((select release_date = current_date + 52 and offsets = '{7,0}' and title = 'Bookmarked Later' and poster_path = '/b2.jpg'
                      from public.media_release_reminders where media_type = 'movie' and tmdb_id = 3010),
  '…and a reminder with the bookmark''s name and poster');

-- ── TMDB refusing the server's key is a notice; TMDB answering again archives it ──
set role service_role;
select public.t_ok(public.notify_service_problem('00000000-0000-0000-0000-000000000001', 'tmdb') is not null, 'media-watch can say TMDB refused its key');
select public.t_ok(public.notify_service_problem('00000000-0000-0000-0000-000000000001', 'tmdb') is null, '…once while it is unread');
select public.t_ok(public.t_refused($q$select public.notify_service_problem('00000000-0000-0000-0000-000000000001', 'imdb')$q$) = '22023',
  'a service outside the list is refused');
reset role;
select public.t_ok((select kind || ' ' || service || ' ' || coalesce(due_on::text, '-') from public.notifications where service = 'tmdb') = 'sign_in_failed tmdb -',
  '…a "sign-in failed" notice for TMDB');
set role service_role;
select public.t_ok(public.t_apply('[{"media_type":"tv","tmdb_id":9999,"season_count":1}]') = '{"titles": 0, "events": 0}', 'a batch that stores nothing…');
reset role;
select public.t_ok((select read_at from public.notifications where service = 'tmdb') is null, '…leaves the TMDB notice unread');
set role service_role;
select public.t_ok(public.t_apply('[{"media_type":"tv","tmdb_id":2002,"season_count":4}]') ->> 'titles' = '1', 'the next batch TMDB answered…');
reset role;
select public.t_ok((select read_at from public.notifications where service = 'tmdb') is not null, '…archives the TMDB notice');
set role service_role;
select public.t_ok(public.notify_service_problem('00000000-0000-0000-0000-000000000001', 'tmdb') is null,
  'the same Oslo day a new failure finds its notice (one per day, 212''s rule)');
reset role;

-- ── "Not found" on TMDB: a mark, no notice; the daily check skips it for 30 days ──
set role service_role;
select public.t_ok(public.t_apply('[{"media_type":"movie","tmdb_id":1003,"gone":true}]') = '{"titles": 1, "events": 0}',
  'a title TMDB no longer finds: marked, no notice');
reset role;
select public.t_ok((select gone_at is not null and checked_at is not null and providers = '{Viaplay,Max}' and trailer_keys = '{eeeeeeeeeee,ddddddddddd}'
                      from public.media_title_state where tmdb_id = 1003),
  '…only gone_at changes: the snapshot and its time stay');
set role service_role;
select public.t_ok(not exists (select 1 from public.media_watch_targets('00000000-0000-0000-0000-000000000001') where tmdb_id = 1003),
  '…and the daily check leaves it out');
select public.t_ok(public.t_apply('[{"media_type":"movie","tmdb_id":1003,"providers":["Viaplay","Max"],"gone":false}]') = '{"titles": 1, "events": 0}',
  'a snapshot of it again (gone false): no news for what it already had');
reset role;
select public.t_ok((select gone_at from public.media_title_state where tmdb_id = 1003) is null, '…and it clears the mark');
set role service_role;
select public.t_ok(exists (select 1 from public.media_watch_targets('00000000-0000-0000-0000-000000000001') where tmdb_id = 1003),
  '…so the daily check watches it again');
reset role;
update public.media_title_state set gone_at = now() - interval '31 days' where tmdb_id = 1006;
set role service_role;
select public.t_ok(exists (select 1 from public.media_watch_targets('00000000-0000-0000-0000-000000000001') where tmdb_id = 1006),
  'a mark older than 30 days: the daily check asks TMDB again');
reset role;
insert into public.movies (id, tmdb_id, title) values ('61000000-0000-0000-0000-000000000007', 1007, 'A Film Not Found Yet');
insert into public.user_movie_entries (user_id, movie_id, status) values ('00000000-0000-0000-0000-000000000001', '61000000-0000-0000-0000-000000000007', 'wishlist');
set role service_role;
select public.t_ok(public.t_apply('[{"media_type":"movie","tmdb_id":1007,"gone":true}]') ->> 'events' = '0',
  'a title never snapshotted and not found: marked');
reset role;
select public.t_ok((select checked_at is null and gone_at is not null and no_cinema_date is null from public.media_title_state where tmdb_id = 1007),
  '…a row with no snapshot (never checked)');
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 1007, 'no_cinema_date', public.t_d(30),
    'trailer_keys', jsonb_build_array('fffffffffff'), 'providers', '[]'::jsonb))) ->> 'events' = '0',
  'its first real snapshot is still a baseline: no news');
reset role;
select public.t_ok((select checked_at is not null and gone_at is null and no_cinema_date = current_date + 30 from public.media_title_state where tmdb_id = 1007),
  '…stored, the mark cleared');
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 1007, 'no_cinema_date', public.t_d(35)))) ->> 'events' = '1',
  '…and the next change is news as usual');
reset role;

-- ── The shapes ───────────────────────────────────────────────────────────────
select public.t_ok(public.t_refused($q$select public.notify_row('00000000-0000-0000-0000-000000000001', 'title_trailer', 'media_title_event', (select id from public.media_title_events where kind = 'title_trailer' limit 1), null, current_date, 'title_trailer:x')$q$) = '23514'
  and public.t_refused($q$select public.notify_row('00000000-0000-0000-0000-000000000001', 'cinema_date', 'media_title_event', (select id from public.media_title_events where kind = 'cinema_date' limit 1), null, null, 'cinema_date:x')$q$) = '23514'
  and public.t_refused($q$select public.notify_row('00000000-0000-0000-0000-000000000001', 'season_premiere', 'media_follow_event', gen_random_uuid(), null, current_date, 'season_premiere:x')$q$) = '23514',
  'each notice kind has one shape (a trailer has no day, a cinema date has one, a title event is the only link)');
select public.t_ok(public.t_refused($q$insert into public.media_title_events (user_id, media_type, tmdb_id, kind, title, air_date) values ('00000000-0000-0000-0000-000000000001', 'tv', 2001, 'cinema_date', 'X', current_date)$q$) = '23514'
  and public.t_refused($q$insert into public.media_title_events (user_id, media_type, tmdb_id, kind, title, provider) values ('00000000-0000-0000-0000-000000000001', 'movie', 1001, 'streaming_arrival', 'X', '<b>')$q$) = '23514'
  and public.t_refused($q$insert into public.media_title_events (user_id, media_type, tmdb_id, kind, title, video_key) values ('00000000-0000-0000-0000-000000000001', 'movie', 1001, 'title_trailer', 'X', 'a b')$q$) = '23514'
  and public.t_refused($q$insert into public.media_title_state (user_id, media_type, tmdb_id, title, trailer_keys) values ('00000000-0000-0000-0000-000000000001', 'movie', 4242, 'X', '{"javascript:x"}')$q$) = '23514',
  'the tables refuse what slipped through (a cinema date for a show, a service name or a key of the wrong shape)');

-- ── The feed, the claim, one "read", a removed event ─────────────────────────
set role authenticated;
select public.t_ok((select count(*) from public.notification_feed(200, null, false, array['season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival']))
  = (select count(*) from public.media_title_events), 'the owner''s feed has a notice for every event');
select public.t_ok((select subject || '|' || subject_tmdb || '|' || subject_media || '|' || coalesce(subject_poster, 'none') || '|' || subject_extra
                      from public.notification_feed(200, null, false, array['season_premiere']) limit 1) = 'Severance|2001|tv|/sev.jpg|Season 3',
  '…with the title, its TMDB id and type (its popup), its checked poster and the season');
select public.t_ok((select subject || '|' || subject_media from public.notification_feed(200, null, false, array['cinema_date']) where subject_tmdb = 1001 limit 1) = 'Dune: Part Three|movie',
  '…a film''s cinema notice names the film');
set test.uid = '00000000-0000-0000-0000-000000000002';
select public.t_ok((select count(*) from public.media_title_events) = 0 and (select count(*) from public.media_title_state) = 0
  and (select count(*) from public.notification_feed(200)) = 0, 'another account reads none of the owner''s news, snapshots or notices');
reset test.uid;
select public.t_ok((select count(*) from public.media_title_state) > 0, 'the owner reads its own snapshots (the weekly report''s dates)');
select public.t_ok(public.t_refused($q$update public.media_title_events set title = 'Forged' where kind = 'cinema_date'$q$) = '42501',
  'the browser cannot change an event''s words');
update public.media_title_events set seen_at = now() where kind = 'season_announced';
reset role;
select public.t_ok((select n.read_at is not null from public.notifications n where n.kind = 'season_announced'),
  'an event marked seen archives its notice (one "read")');
set role authenticated;
update public.notifications set read_at = now() where kind = 'cinema_date' and read_at is null;
reset role;
select public.t_ok(not exists (select 1 from public.media_title_events where kind = 'cinema_date' and seen_at is null),
  'a notice read marks its event seen');
set role authenticated;
update public.notifications set read_at = null where kind = 'cinema_date';
reset role;
select public.t_ok(not exists (select 1 from public.media_title_events where kind = 'cinema_date' and seen_at is not null),
  '…made unread again, the event is new again');
delete from public.media_title_events where kind = 'title_trailer' and video_key = 'eeeeeeeeeee';
select public.t_ok((select count(*) from public.notifications where kind = 'title_trailer') = 3
  and (select count(*) from public.notifications where kind = 'title_trailer' and read_at is not null) = 1,
  'a removed event archives its notice (never deletes it)');

set role service_role;
select public.t_ok((select array_agg(distinct kind || ':' || subject_tmdb || ':' || subject_media)
                      from public.notifications_claim('00000000-0000-0000-0000-000000000001', 'push_now', now())
                     where kind in ('season_premiere', 'cinema_date')) @> array['cinema_date:1001:movie', 'season_premiere:2001:tv'],
  'push-send''s claim gives a title notice''s TMDB id and type (the push opens its popup)');
reset role;

-- An event the server did not write makes no notice (212's allow-list): a role outside the list, given the insert right
-- only for this test.
create role t_other;
grant usage on schema public to t_other;
grant insert, select on public.media_title_events to t_other;
grant execute on function public.media_watch_list_ok(text[], text) to t_other;
alter table public.media_title_events disable row level security;
set role t_other;
insert into public.media_title_events (user_id, media_type, tmdb_id, kind, title, video_key)
values ('00000000-0000-0000-0000-000000000001', 'movie', 1001, 'title_trailer', 'Not the server', 'zzzzzzzzzzz');
reset role;
alter table public.media_title_events enable row level security;
select public.t_ok(not exists (select 1 from public.notifications n join public.media_title_events e on e.id = n.link_id where e.video_key = 'zzzzzzzzzzz'),
  'an event written by a role outside the server''s makes no notice');
revoke all on public.media_title_events from t_other;
revoke all on function public.media_watch_list_ok(text[], text) from t_other;
revoke usage on schema public from t_other;
drop role t_other;
