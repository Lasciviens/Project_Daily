-- Migration 242 (digital release notices) after it ran twice on 218's setup, and after media-alerts/scenarios.sql ran
-- again on it (scripts/verify-db-digital-release.mjs: every notice 218 made is still made). Setup runs as the
-- superuser; the daily check's calls run as `service_role`; app reads run as `authenticated` (test.uid unset = the owner
-- …01, …02 = another allowed account). Film ids 4001… are this file's own. Days are Oslo's, as the function's are.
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
create or replace function public.t_apply(p_items jsonb) returns jsonb language sql as $$
  select public.media_watch_apply('00000000-0000-0000-0000-000000000001', p_items)
$$;
grant execute on function public.t_apply(jsonb) to service_role;
-- Oslo's day n days from today, as a date and as the batch sends it.
create or replace function public.t_od(n integer) returns date language sql stable as $$ select (now() at time zone 'Europe/Oslo')::date + n $$;
create or replace function public.t_o(n integer) returns text language sql stable as $$ select to_char(public.t_od(n), 'YYYY-MM-DD') $$;
grant execute on function public.t_od(integer), public.t_o(integer) to authenticated, service_role;
-- One film's item with only its digital date (null = TMDB lists none), applied: how many events it made.
create or replace function public.t_dig(p_tmdb integer, p_day text) returns integer language sql as $$
  select (public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', p_tmdb, 'no_digital_date', p_day))) ->> 'events')::integer
$$;
grant execute on function public.t_dig(integer, text) to service_role;
-- A film's digital release events: how many, and the newest one's day.
create or replace function public.t_dig_events(p_tmdb integer) returns integer language sql volatile as $$
  select count(*)::integer from public.media_title_events
   where user_id = '00000000-0000-0000-0000-000000000001' and tmdb_id = p_tmdb and kind = 'digital_release'
$$;
create or replace function public.t_dig_last(p_tmdb integer) returns date language sql volatile as $$
  select air_date from public.media_title_events
   where user_id = '00000000-0000-0000-0000-000000000001' and tmdb_id = p_tmdb and kind = 'digital_release'
   order by created_at desc, id desc limit 1
$$;
-- A film's stored days: "date|counted as out".
create or replace function public.t_dig_state(p_tmdb integer) returns text language sql volatile as $$
  select coalesce(no_digital_date::text, 'none') || '|' || coalesce(no_digital_out::text, 'none') from public.media_title_state
   where user_id = '00000000-0000-0000-0000-000000000001' and media_type = 'movie' and tmdb_id = p_tmdb
$$;
-- Has the film's digital date been compared (false = followed before 242, its next comparison is a silent baseline)?
create or replace function public.t_dig_seen(p_tmdb integer) returns boolean language sql volatile as $$
  select no_digital_seen from public.media_title_state
   where user_id = '00000000-0000-0000-0000-000000000001' and media_type = 'movie' and tmdb_id = p_tmdb
$$;
-- A film's digital release notices: "unread:<how many>[ <moment> <day>…]|archived:<how many>" (moment: ahead or out).
create or replace function public.t_dig_notices(p_tmdb integer) returns text language sql volatile as $$
  select 'unread:' || count(*) filter (where n.read_at is null)
         || coalesce(string_agg(' ' || case when e.ahead then 'ahead' else 'out' end || ' ' || n.due_on::text, '' order by n.due_on) filter (where n.read_at is null), '')
         || '|archived:' || count(*) filter (where n.read_at is not null)
    from public.notifications n join public.media_title_events e on e.id = n.link_id
   where n.user_id = '00000000-0000-0000-0000-000000000001' and n.kind = 'digital_release' and n.link_kind = 'media_title_event'
     and e.tmdb_id = p_tmdb
$$;
grant execute on function public.t_dig_events(integer), public.t_dig_last(integer), public.t_dig_state(integer), public.t_dig_seen(integer),
  public.t_dig_notices(integer) to service_role;
-- "A day later": every event so far moves back (news ahead is at most one per title, kind and Oslo day).
create or replace function public.t_next_day(p_days integer default 1) returns void language sql as $$
  update public.media_title_events set created_at = created_at - make_interval(days => p_days)
$$;
grant execute on function public.t_next_day(integer) to service_role;

-- The library: films the owner waits for (Wishlist, Upcoming, Paused, Watching), a Completed and a Dropped one, a film
-- only bookmarked, a Completed one that is also bookmarked, another account's film.
insert into public.movies (id, tmdb_id, title, poster_path) values
  ('64000000-0000-0000-0000-000000000001', 4001, 'The Quiet Harbour', '/harbour.jpg'),
  ('64000000-0000-0000-0000-000000000002', 4002, 'Northern Signal', null),
  ('64000000-0000-0000-0000-000000000003', 4003, 'Copper Coast', null),
  ('64000000-0000-0000-0000-000000000004', 4004, 'Ice Road Nine', null),
  ('64000000-0000-0000-0000-000000000005', 4005, 'An Old Film', null),
  ('64000000-0000-0000-0000-000000000006', 4006, 'Thirty Days Ago', null),
  ('64000000-0000-0000-0000-000000000007', 4007, 'Seen In The Cinema', null),
  ('64000000-0000-0000-0000-000000000008', 4008, 'Given Up', null),
  ('64000000-0000-0000-0000-000000000010', 4010, 'Seen, Still Bookmarked', null),
  ('64000000-0000-0000-0000-000000000011', 4011, 'Flip Flop', null),
  ('64000000-0000-0000-0000-000000000012', 4012, 'All At Once', null),
  ('64000000-0000-0000-0000-000000000013', 4013, 'Not Yours Either', null),
  ('64000000-0000-0000-0000-000000000014', 4014, 'Date Comes Later', null),
  ('64000000-0000-0000-0000-000000000020', 4020, 'Ahead Then Out', null),
  ('64000000-0000-0000-0000-000000000021', 4021, 'Moved Date', null),
  ('64000000-0000-0000-0000-000000000030', 4030, 'Followed Before, Date Ahead', null),
  ('64000000-0000-0000-0000-000000000031', 4031, 'Followed Before, Already Out', null),
  ('64000000-0000-0000-0000-000000000032', 4032, 'Followed Before, No Date Yet', null),
  ('64000000-0000-0000-0000-000000000033', 4033, 'Followed Before, Then Its Day', null);
insert into public.user_movie_entries (user_id, movie_id, status) values
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000001', 'wishlist'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000002', 'upcoming'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000003', 'wishlist'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000004', 'paused'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000005', 'watching'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000006', 'wishlist'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000007', 'completed'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000008', 'dropped'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000010', 'completed'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000011', 'wishlist'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000012', 'wishlist'),
  ('00000000-0000-0000-0000-000000000002', '64000000-0000-0000-0000-000000000013', 'wishlist'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000014', 'wishlist'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000020', 'wishlist'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000021', 'wishlist'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000030', 'wishlist'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000031', 'upcoming'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000032', 'paused'),
  ('00000000-0000-0000-0000-000000000001', '64000000-0000-0000-0000-000000000033', 'wishlist');
insert into public.media_bookmarks (user_id, tmdb_id, title, poster_path) values
  ('00000000-0000-0000-0000-000000000001', 4009, 'Only Bookmarked', null),
  ('00000000-0000-0000-0000-000000000001', 4010, 'Seen, Still Bookmarked', null);

-- ── The migration ────────────────────────────────────────────────────────────
select public.t_ok((select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'media_title_state'
                     and column_name in ('no_digital_date', 'no_digital_out') and data_type = 'date') = 2
  and (select count(*) from information_schema.columns where table_schema = 'public'
        and ((table_name = 'media_title_state' and column_name = 'no_digital_seen') or (table_name = 'media_title_events' and column_name = 'ahead'))
        and data_type = 'boolean') = 2,
  'two runs leave the snapshot with its two digital days and its mark, and the event with its moment');
select public.t_ok((select count(*) from pg_proc where proname = 'media_watch_apply') = 1
  and (select count(*) from pg_proc where proname = 'media_title_events_notify') = 1,
  '…and one media_watch_apply and one notice trigger function');
select public.t_ok(public.notification_default_channel('digital_release') = 'push_now'
  and (select array_agg(public.notification_default_channel(k) order by o)
         from unnest(array['season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival']) with ordinality u(k, o))
      = array['push_now', 'push_now', 'in_app', 'push_now', 'in_app'],
  'digital_release is Now (a push) by default — the owner''s answer, 22.12.2026; 218''s five keep their defaults');
select public.t_ok(not has_function_privilege('authenticated', 'public.media_watch_apply(uuid, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.media_watch_apply(uuid, jsonb)', 'execute')
  and not has_table_privilege('authenticated', 'public.media_title_state', 'update')
  and not has_column_privilege('authenticated', 'public.media_title_state', 'no_digital_out', 'update')
  and not has_column_privilege('authenticated', 'public.media_title_state', 'no_digital_seen', 'update')
  and not has_column_privilege('authenticated', 'public.media_title_events', 'ahead', 'update')
  and has_column_privilege('authenticated', 'public.media_title_state', 'no_digital_date', 'select')
  and not has_table_privilege('authenticated', 'public.media_title_events', 'insert'),
  'the browser still cannot call media_watch_apply, write a snapshot (its digital days too) or an event; it reads its own');
set role authenticated;
select public.t_ok(public.t_refused($q$insert into public.media_title_events (media_type, tmdb_id, kind, title, air_date, ahead) values ('movie', 4001, 'digital_release', 'Forged', current_date, false)$q$) = '42501',
  'a forged digital release event from the browser is refused');
reset role;
select public.t_ok(public.t_refused($q$insert into public.media_title_events (user_id, media_type, tmdb_id, kind, title, air_date) values ('00000000-0000-0000-0000-000000000001', 'movie', 4001, 'digital_release', 'No moment', current_date)$q$) = '23514'
  and public.t_refused($q$insert into public.media_title_events (user_id, media_type, tmdb_id, kind, title, air_date, ahead) values ('00000000-0000-0000-0000-000000000001', 'movie', 4001, 'cinema_date', 'Not its field', current_date, true)$q$) = '23514',
  'a digital release event always says its moment (ahead or not), and no other kind carries one');

-- ── Bad input is refused, and writes nothing ─────────────────────────────────
create temp table t_before as select (select count(*) from public.media_title_state) as states, (select count(*) from public.media_title_events) as events;
grant select on t_before to service_role;
set role service_role;
select public.t_ok(public.t_refused(q) = '22023', format('refused: %s', left(q, 150)))
  from unnest(array[
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":4001,"no_digital_date":"14.02.2027"}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":4001,"no_digital_date":"2027-02-30"}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":4001,"no_digital_date":"2101-01-01"}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":4001,"no_digital_date":"1899-12-31"}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":4001,"no_digital_date":20270214}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":4001,"no_digital_date":"2027-02-14T00:00:00.000Z"}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":4001,"no_digital_date":"2027-02-14; drop table x"}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":4001,"no_digital_date":"https://evil.example/2027-02-14"}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":4001,"no_digital_date":["2027-02-14"]}]')$q$,
    $q$select public.t_apply('[{"media_type":"tv","tmdb_id":2001,"no_digital_date":"2027-02-14"}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":4001,"gone":true,"no_digital_date":"2027-02-14"}]')$q$,
    $q$select public.t_apply('[{"media_type":"movie","tmdb_id":4001,"no_physical_date":"2027-02-14"}]')$q$
  ]) q;
select public.t_ok((select count(*) from public.media_title_state) = (select states from t_before)
  and (select count(*) from public.media_title_events) = (select events from t_before),
  'a refused batch writes nothing (one transaction)');
reset role;

-- ── The first snapshot is still a baseline ───────────────────────────────────
-- Films added after 242: media-watch sends the key on every film's item (null when TMDB lists no Norwegian date).
set role service_role;
select public.t_ok(public.t_apply(jsonb_build_array(
    jsonb_build_object('media_type', 'movie', 'tmdb_id', 4001, 'no_digital_date', public.t_o(-5)),
    jsonb_build_object('media_type', 'movie', 'tmdb_id', 4002, 'no_digital_date', public.t_o(25)),
    jsonb_build_object('media_type', 'movie', 'tmdb_id', 4012, 'no_digital_date', null, 'trailer_keys', jsonb_build_array('bbbbbbbbbbb'), 'providers', '[]'::jsonb),
    jsonb_build_object('media_type', 'movie', 'tmdb_id', 4013, 'no_digital_date', public.t_o(-1))
  ) || (select jsonb_agg(jsonb_build_object('media_type', 'movie', 'tmdb_id', id, 'no_digital_date', null))
          from unnest(array[4003, 4004, 4005, 4006, 4007, 4008, 4009, 4010, 4011, 4014, 4020, 4021]) id)
  ) = '{"titles": 15, "events": 0}',
  'the first snapshot of each film is its baseline: no news, also for a digital date already passed or still ahead; another account''s film is skipped');
select public.t_ok(public.t_dig_seen(4001) and public.t_dig_seen(4003),
  'a film first snapshotted with the key has had its digital date compared: the normal rules follow');
select public.t_ok(public.t_dig_state(4001) = public.t_o(-5) || '|' || public.t_o(-5),
  'a digital date already passed at the baseline is stored and counted as out (a film from before is never announced)');
select public.t_ok(public.t_dig_state(4002) = public.t_o(25) || '|none', 'a digital date ahead at the baseline is stored, not yet counted as out');
select public.t_ok(public.t_dig_state(4003) = 'none|none', 'a film TMDB lists no Norwegian digital date for has none');
select public.t_ok(public.t_dig(4001, public.t_o(-5)) = 0 and public.t_dig(4002, public.t_o(25)) = 0,
  'the same dates again the next run: nothing');
reset role;
select public.t_ok(not exists (select 1 from public.notifications where kind = 'digital_release'), '…and no notice so far');

-- ── The date arrives: told once ──────────────────────────────────────────────
-- 4002's stored date (still ahead when it was stored) is today: nothing moved, the day came.
update public.media_title_state set no_digital_date = public.t_od(0) where tmdb_id = 4002 and user_id = '00000000-0000-0000-0000-000000000001';
set role service_role;
select public.t_ok(public.t_dig(4002, public.t_o(0)) = 1 and public.t_dig_last(4002) = public.t_od(0),
  'a film added after 242, its date ahead at its baseline: the day it comes, one digital_release event with that day');
select public.t_ok((select not ahead from public.media_title_events where tmdb_id = 4002 and kind = 'digital_release')
  and public.t_dig_notices(4002) = 'unread:1 out ' || public.t_o(0) || '|archived:0',
  '…written as "out" (not ahead), one unread notice');
select public.t_ok(public.t_dig_state(4002) = public.t_o(0) || '|' || public.t_o(0), '…and the date is counted as out');
select public.t_ok(public.t_dig(4002, public.t_o(0)) = 0 and public.t_dig_events(4002) = 1, 'the same run again the same day: no second notice');
select public.t_next_day();
select public.t_ok(public.t_dig(4002, public.t_o(0)) = 0 and public.t_dig_events(4002) = 1, '…nor the next day, nor ever for that date');
reset role;
select public.t_ok((select count(*) from public.notifications n join public.media_title_events e on e.id = n.link_id
                     where n.kind = 'digital_release' and n.link_kind = 'media_title_event' and n.due_on = public.t_od(0)
                       and n.service is null and n.read_at is null and n.dedupe_key = 'digital_release:' || e.id::text
                       and e.tmdb_id = 4002 and e.title = 'Northern Signal') = 1,
  'the event is one unread notice of the kind, with the day as due_on and the library''s own name');

-- ── Found already passed, not yet told ───────────────────────────────────────
set role service_role;
select public.t_ok(public.t_dig(4004, public.t_o(-3)) = 1 and public.t_dig_last(4004) = public.t_od(-3),
  'a watched-for film whose digital date TMDB lists late (3 days ago): told once, with its real day');
select public.t_ok(public.t_dig(4004, public.t_o(-3)) = 0, '…once');
select public.t_ok(public.t_dig(4004, public.t_o(-10)) = 0 and public.t_dig_state(4004) = public.t_o(-10) || '|' || public.t_o(-3),
  'the date moves to an earlier day: no notice (it is out, and that was told); the snapshot follows');
select public.t_ok(public.t_dig_notices(4004) = 'unread:1 out ' || public.t_o(-3) || '|archived:0',
  '…and the unread "out" notice stays: the film is out');
select public.t_ok(public.t_dig(4004, public.t_o(-3)) = 0 and public.t_dig_events(4004) = 1,
  '…and back to the day already told: the old date is not announced again');
select public.t_ok(public.t_dig(4004, public.t_o(-1)) = 1 and public.t_dig_last(4004) = public.t_od(-1) and public.t_dig_state(4004) = public.t_o(-1) || '|' || public.t_o(-1),
  'a later date that has come (TMDB corrected it forward) is told once, as its own day');
select public.t_ok(public.t_dig_notices(4004) = 'unread:1 out ' || public.t_o(-1) || '|archived:1',
  '…and it takes the earlier notice''s place: one unread notice, the other archived');
select public.t_ok(public.t_dig(4004, public.t_o(-3)) = 0 and public.t_dig(4004, public.t_o(-1)) = 0 and public.t_dig_events(4004) = 2,
  '…and flipping between the two told days tells nothing more');

-- A film from long ago is never announced; 30 days is the limit.
select public.t_ok(public.t_dig(4005, public.t_o(-31)) = 0 and public.t_dig_state(4005) = public.t_o(-31) || '|' || public.t_o(-31),
  'a digital date more than 30 days old when first seen: no notice, counted as out');
select public.t_ok(public.t_dig(4005, '2019-06-01') = 0 and public.t_dig(4005, public.t_o(-31)) = 0 and public.t_dig_events(4005) = 0,
  '…and a years-old date, or the same one again, never makes one');
select public.t_ok(public.t_dig(4006, public.t_o(-30)) = 1, 'a digital date exactly 30 days old is still told');

-- ── Ahead: announced or moved (cinema_date's pattern) ────────────────────────
select public.t_ok(public.t_dig(4003, public.t_o(40)) = 1 and public.t_dig_last(4003) = public.t_od(40) and public.t_dig_state(4003) = public.t_o(40) || '|none',
  'a digital date ahead appears: one event with the day; not counted as out');
select public.t_ok((select ahead from public.media_title_events where tmdb_id = 4003 and kind = 'digital_release')
  and public.t_dig_notices(4003) = 'unread:1 ahead ' || public.t_o(40) || '|archived:0', '…written as "ahead", one unread notice');
select public.t_ok(public.t_dig(4003, public.t_o(40)) = 0, 'the same date the next run: nothing');
select public.t_next_day();
select public.t_ok(public.t_dig(4003, public.t_o(50)) = 1 and public.t_dig_last(4003) = public.t_od(50), 'the date moves, a day later: told again with the new day');
select public.t_ok(public.t_dig_notices(4003) = 'unread:1 ahead ' || public.t_o(50) || '|archived:1',
  '…and the notice that named the old day is archived (never deleted): the owner sees one, with the new day');
select public.t_ok(public.t_dig(4003, public.t_o(55)) = 0 and public.t_dig_state(4003) = public.t_o(55) || '|none',
  'a second move the same Oslo day: no second notice; the snapshot follows');
select public.t_ok(public.t_dig_notices(4003) = 'unread:0|archived:2',
  '…and the notice that now names a wrong day is archived all the same: no unread notice says something false');
select public.t_next_day();
select public.t_ok(public.t_dig(4003, public.t_o(50)) = 0 and public.t_dig_events(4003) = 2,
  'the date flips back to a day that was news within 7 days: not news again');
select public.t_next_day(8);
select public.t_ok(public.t_dig(4003, null) = 0 and public.t_dig_state(4003) = public.t_o(50) || '|none',
  'a null date (TMDB lists none, or did not answer) is never a change: the stored day stays');
select public.t_ok(public.t_dig(4014, public.t_o(33)) = 1 and public.t_dig(4014, null) = 0 and public.t_dig_state(4014) = public.t_o(33) || '|none',
  'a film snapshotted before TMDB listed any date gets its notice when one appears');
reset role;
select public.t_ok((select count(*) from public.notifications n join public.media_title_events e on e.id = n.link_id
                     where n.kind = 'digital_release' and e.tmdb_id = 4003 and n.due_on = e.air_date and n.due_on > public.t_od(0) and e.ahead) = 2,
  'each date ahead was a notice with that day as due_on (both still there, archived)');
select public.t_ok(not exists (select 1 from public.media_release_reminders where tmdb_id in (4002, 4003, 4004, 4014)),
  'a digital date makes no release reminder (122''s follows the cinema date only)');

-- ── Announced ahead, then its day comes: one notice, not two ─────────────────
set role service_role;
select public.t_ok(public.t_dig(4020, public.t_o(10)) = 1 and public.t_dig_notices(4020) = 'unread:1 ahead ' || public.t_o(10) || '|archived:0',
  'a date 10 days ahead is announced: one unread "ahead" notice');
reset role;
-- Ten days later: the announced day is today (the event, its notice and the stored date all name it; nothing moved).
update public.media_title_events set air_date = public.t_od(0), created_at = created_at - interval '10 days' where tmdb_id = 4020 and kind = 'digital_release';
update public.notifications n set due_on = public.t_od(0), created_at = n.created_at - interval '10 days'
 where n.kind = 'digital_release' and n.link_id in (select id from public.media_title_events where tmdb_id = 4020);
update public.media_title_state set no_digital_date = public.t_od(0) where tmdb_id = 4020 and user_id = '00000000-0000-0000-0000-000000000001';
set role service_role;
select public.t_ok(public.t_dig(4020, public.t_o(0)) = 1 and public.t_dig_events(4020) = 2, 'the day comes: the "out" event is written');
select public.t_ok(public.t_dig_notices(4020) = 'unread:1 out ' || public.t_o(0) || '|archived:1',
  '…and the unread "ahead" notice of that film and day is archived as it is written: the owner sees one notice, not two');
select public.t_ok((select count(*) from public.media_title_events where tmdb_id = 4020 and kind = 'digital_release' and ahead and seen_at is not null) = 1,
  '…archived, not deleted: the ahead event and its notice are still there, marked seen (218''s one "read")');
select public.t_ok(public.t_dig(4020, public.t_o(0)) = 0 and public.t_dig_notices(4020) = 'unread:1 out ' || public.t_o(0) || '|archived:1',
  'the next run: nothing more');
reset role;
set role authenticated;
select public.t_ok((select string_agg(subject_extra || ':' || (read_at is null)::text, ',' order by subject_extra)
                      from public.notification_feed(200, null, false, array['digital_release']) where subject_tmdb = 4020) = 'ahead:false,out:true',
  'each notice keeps its own moment (the feed''s extra: "ahead" or "out", from the event) whatever the day it is read on');
reset role;

-- ── A date that moves: the old notice goes, the new day is announced ─────────
set role service_role;
select public.t_ok(public.t_dig(4021, public.t_o(14)) = 1 and public.t_dig_notices(4021) = 'unread:1 ahead ' || public.t_o(14) || '|archived:0',
  'a date ahead is announced');
select public.t_next_day();
select public.t_ok(public.t_dig(4021, public.t_o(48)) = 1 and public.t_dig_notices(4021) = 'unread:1 ahead ' || public.t_o(48) || '|archived:1',
  'TMDB moves it: the notice that named the old day is archived and the new day is announced — one unread notice, the true one');
select public.t_ok((select count(*) from public.notifications n join public.media_title_events e on e.id = n.link_id
                     where e.tmdb_id = 4021 and n.kind = 'digital_release') = 2, '…nothing is deleted: both notices exist');
reset role;

-- ── A film followed before 242: its first comparison is a silent baseline ────
-- (The lead's decision, 22.12.2026: the first run after the deploy must not flood the owner.) These four were
-- snapshotted by a media-watch that sent no no_digital_date key — every row made before 242 looks like this.
set role service_role;
select public.t_ok(public.t_apply((select jsonb_agg(jsonb_build_object('media_type', 'movie', 'tmdb_id', id)) from unnest(array[4030, 4031, 4032, 4033]) id))
    = '{"titles": 4, "events": 0}'
  and not public.t_dig_seen(4030) and not public.t_dig_seen(4031) and not public.t_dig_seen(4032) and not public.t_dig_seen(4033),
  'a film snapshotted without the key (before 242, or by a media-watch not yet redeployed) has not had its digital date compared');
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 4031, 'providers', '[]'::jsonb))) ->> 'events' = '0'
  and not public.t_dig_seen(4031),
  '…and another run of the old media-watch after the migration does not use the baseline up');
-- The first run of the new media-watch: every film at once.
select public.t_ok(public.t_apply(jsonb_build_array(
    jsonb_build_object('media_type', 'movie', 'tmdb_id', 4030, 'no_digital_date', public.t_o(20)),
    jsonb_build_object('media_type', 'movie', 'tmdb_id', 4031, 'no_digital_date', public.t_o(-5)),
    jsonb_build_object('media_type', 'movie', 'tmdb_id', 4032, 'no_digital_date', null),
    jsonb_build_object('media_type', 'movie', 'tmdb_id', 4033, 'no_digital_date', public.t_o(9))
  )) = '{"titles": 4, "events": 0}',
  'the first run after the deploy tells nothing: not a date ahead, not a film out 5 days ago');
select public.t_ok(public.t_dig_state(4030) = public.t_o(20) || '|none' and public.t_dig_state(4031) = public.t_o(-5) || '|' || public.t_o(-5)
  and public.t_dig_state(4032) = 'none|none' and public.t_dig_state(4033) = public.t_o(9) || '|none'
  and public.t_dig_seen(4030) and public.t_dig_seen(4031) and public.t_dig_seen(4032) and public.t_dig_seen(4033),
  '…the dates are stored, one already passed is counted as out, one still ahead is not, and each film is marked compared');
select public.t_ok(public.t_dig(4030, public.t_o(20)) = 0 and public.t_dig(4031, public.t_o(-5)) = 0 and public.t_dig(4032, null) = 0 and public.t_dig(4033, public.t_o(9)) = 0,
  'the second run, nothing changed: still nothing (the film out 5 days ago is never told)');
select public.t_ok(not exists (select 1 from public.notifications n join public.media_title_events e on e.id = n.link_id
                                where n.kind = 'digital_release' and e.tmdb_id in (4030, 4031, 4032, 4033)), '…and no notice');
-- From then on, the normal rules.
select public.t_ok(public.t_dig(4030, public.t_o(34)) = 1 and public.t_dig_notices(4030) = 'unread:1 ahead ' || public.t_o(34) || '|archived:0',
  'from then on: a date taken silently that moves is announced ahead');
select public.t_ok(public.t_dig(4032, public.t_o(12)) = 1 and public.t_dig_notices(4032) = 'unread:1 ahead ' || public.t_o(12) || '|archived:0',
  '…and a date that appears for a film that had none is announced ahead');
reset role;
-- 4033's silently taken date is today: it has not been counted as out, so its day is told.
update public.media_title_state set no_digital_date = public.t_od(0) where tmdb_id = 4033 and user_id = '00000000-0000-0000-0000-000000000001';
set role service_role;
select public.t_ok(public.t_dig(4033, public.t_o(0)) = 1 and public.t_dig_notices(4033) = 'unread:1 out ' || public.t_o(0) || '|archived:0',
  '…and a date taken silently at the baseline is told on the day it comes');
select public.t_ok(public.t_dig(4033, public.t_o(0)) = 0, '…once');
reset role;

-- ── A told date, then a move ahead, then back ────────────────────────────────
set role service_role;
select public.t_ok(public.t_dig(4011, public.t_o(-2)) = 1, 'a date that has come is told (A)');
select public.t_next_day();
select public.t_ok(public.t_dig(4011, public.t_o(20)) = 1 and public.t_dig_last(4011) = public.t_od(20), 'TMDB moves it ahead (B): the new date is announced');
select public.t_ok(public.t_dig_notices(4011) = 'unread:1 ahead ' || public.t_o(20) || '|archived:1',
  '…and the "out" notice, which it makes false, is archived');
select public.t_next_day();
select public.t_ok(public.t_dig(4011, public.t_o(-2)) = 0 and public.t_dig_events(4011) = 2 and public.t_dig_state(4011) = public.t_o(-2) || '|' || public.t_o(-2),
  '…and back to A: the old date is not announced again');
select public.t_ok(public.t_dig_notices(4011) = 'unread:0|archived:2', '…and B''s notice, now false, is archived');
reset role;
-- B's own day comes: told, since it is later than the day counted as out.
update public.media_title_state set no_digital_date = public.t_od(0) where tmdb_id = 4011 and user_id = '00000000-0000-0000-0000-000000000001';
set role service_role;
select public.t_next_day(8);
select public.t_ok(public.t_dig(4011, public.t_o(0)) = 1 and public.t_dig_events(4011) = 3, 'a later date whose day comes is told once more, as its own day');
select public.t_ok(public.t_dig(4011, public.t_o(0)) = 0, '…once');

-- ── Only a film the owner has not watched yet ────────────────────────────────
select public.t_ok(public.t_dig(4007, public.t_o(20)) = 0 and public.t_dig_state(4007) = public.t_o(20) || '|none',
  'a Completed film: no notice for a date ahead; the snapshot follows');
select public.t_ok(public.t_dig(4007, public.t_o(0)) = 0 and public.t_dig_state(4007) = public.t_o(0) || '|' || public.t_o(0) and public.t_dig_events(4007) = 0,
  '…nor when it has come; the date is counted as out');
select public.t_ok(public.t_dig(4008, public.t_o(-2)) = 0 and public.t_dig(4008, public.t_o(30)) = 0 and public.t_dig_events(4008) = 0,
  'a Dropped film: no digital release notice either');
select public.t_ok(public.t_dig(4009, public.t_o(0)) = 1, 'a film that is only bookmarked is told');
select public.t_ok((select title from public.media_title_events where tmdb_id = 4009 and kind = 'digital_release') = 'Only Bookmarked',
  '…by its bookmark''s name');
select public.t_ok(public.t_dig(4010, public.t_o(15)) = 1, 'a Completed film that is bookmarked is told (the bookmark says the owner waits for it)');
select public.t_ok(public.t_dig(4013, public.t_o(0)) is not distinct from 0 and not exists (select 1 from public.media_title_state where tmdb_id = 4013),
  'another account''s film is skipped: nothing stored, nothing told');

-- ── Every other notice is still made, in the same batch ──────────────────────
select public.t_ok(public.t_apply(jsonb_build_array(jsonb_build_object('media_type', 'movie', 'tmdb_id', 4012,
    'no_cinema_date', to_char(current_date + 30, 'YYYY-MM-DD'), 'no_digital_date', public.t_o(70),
    'trailer_keys', jsonb_build_array('ccccccccccc', 'bbbbbbbbbbb'), 'providers', jsonb_build_array('Netflix')))) = '{"titles": 1, "events": 4}',
  'one film, one batch: its cinema date, its new trailer, its streaming service and its digital date are four events');
reset role;
select public.t_ok((select array_agg(kind order by kind) from public.media_title_events where tmdb_id = 4012)
    = array['cinema_date', 'digital_release', 'streaming_arrival', 'title_trailer']
  and (select count(*) from public.notifications n join public.media_title_events e on e.id = n.link_id where e.tmdb_id = 4012) = 4,
  '…one of each kind, each with its notice');
select public.t_ok((select release_date = current_date + 30 and offsets = '{7,0}' from public.media_release_reminders where tmdb_id = 4012),
  '…and the reminder is the cinema date''s, as before');

-- ── The notice: its switch, the feed, the push's claim, one "read" ───────────
set role authenticated;
select public.t_ok((select count(*) from public.notification_feed(200, null, false, array['digital_release'])
                     where link_kind = 'media_title_event' and subject_media = 'movie' and subject_tmdb is not null and due_on is not null and subject is not null)
  = (select count(*) from public.notifications where kind = 'digital_release')
  and (select subject || '|' || subject_tmdb || '|' || coalesce(subject_poster, 'none') || '|' || coalesce(subject_extra, 'none')
         from public.notification_feed(200, null, false, array['digital_release']) where subject_tmdb = 4009) = 'Only Bookmarked|4009|none|out',
  'the feed gives each digital release its film''s name, TMDB id and type (the panel reads the title by them), and its moment as the extra');
select public.t_ok(public.t_refused($q$insert into public.notification_prefs (kind, channel) values ('digital_releases', 'push_now')$q$) = '23514',
  'the channel list refuses a kind it does not know');
insert into public.notification_prefs (kind, channel) values ('digital_release', 'push_now');
select public.t_ok(public.notification_channel('00000000-0000-0000-0000-000000000001', 'digital_release') = 'push_now',
  'the owner switches the kind where the other film notices are: its channel is the stored choice');
reset role;
set role service_role;
select public.t_ok((select count(*) from public.notifications_claim('00000000-0000-0000-0000-000000000001', 'push_now', now())
                     where kind = 'digital_release' and subject_media = 'movie' and subject_tmdb is not null and subject is not null and due_on is not null
                       and extra in ('ahead', 'out')) >= 1,
  'set to Now, the push''s claim carries the notice with its film''s name, day, moment, TMDB id and type');
reset role;
set role authenticated;
update public.notifications set read_at = now() where kind = 'digital_release' and link_id = (select id from public.media_title_events where tmdb_id = 4009 and kind = 'digital_release');
select public.t_ok((select seen_at is not null from public.media_title_events where tmdb_id = 4009 and kind = 'digital_release'),
  'reading the notice marks its event seen (218''s one "read")');
reset role;
