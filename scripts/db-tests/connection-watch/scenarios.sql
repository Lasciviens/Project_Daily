-- Migration 248's scenarios (a connection that has quietly stopped), run by scripts/verify-db-connection-watch.mjs on a
-- database built from every migration, in one transaction that is rolled back. The clock is always an argument: "now" is
-- 24.12.2026 05:50 UTC (the daily check's time) unless a line says otherwise. Account 1 is the owner, 2 a second app
-- account, 3 is outside the owner lock. Made-up data only.
\set u1 '00000000-0000-0000-0000-000000000001'
\set u2 '00000000-0000-0000-0000-000000000002'
\set u3 '00000000-0000-0000-0000-000000000003'

create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FAIL  %', p_name; end if;
  raise notice 'ok  %', p_name;
end $$;
create function pg_temp.t0() returns timestamptz language sql as $$ select '2026-12-24 05:50:00+00'::timestamptz $$;
-- One connection of an account at a moment, as text: "none" (not set up), "never", "fresh <time>" or "stopped <time>".
create function pg_temp.is(p_connection text, p_now timestamptz default pg_temp.t0(), p_user uuid default '00000000-0000-0000-0000-000000000001')
returns text language sql as $$
  select case when not w.set_up then 'none' when w.last_worked_at is null then 'never'
              else (case when w.stopped then 'stopped ' else 'fresh ' end) || to_char(w.last_worked_at at time zone 'UTC', 'DD.MM HH24:MI') end
    from public.connection_watch(p_user, p_now) w where w.connection = p_connection
$$;
create function pg_temp.stopped(p_now timestamptz default pg_temp.t0(), p_user uuid default '00000000-0000-0000-0000-000000000001') returns text language sql as $$
  select coalesce(string_agg(w.connection, ' ' order by w.connection), '') from public.connection_watch(p_user, p_now) w where w.stopped and w.connection <> 'daily_check'
$$;
-- The daily check at a moment; the rows it writes are dated by that moment too (a transaction's now() stands still).
create function pg_temp.check_at(p_now timestamptz) returns integer language plpgsql as $$
declare v integer;
begin
  v := public.connections_check(p_now);
  update public.notifications set created_at = p_now where kind = 'connection_stopped' and created_at = now();
  return v;
end $$;
-- An account's connection_stopped notices, oldest first: "google 22.12 unread to-push | trakt 21.12 read pushed".
create function pg_temp.notices(p_user uuid default '00000000-0000-0000-0000-000000000001') returns text language sql as $$
  select coalesce(string_agg(n.service || ' ' || to_char(n.due_on, 'DD.MM') || ' ' || case when n.read_at is null then 'unread' else 'read' end || ' '
           || case when n.pushed_at is null then 'to-push' else 'quiet' end, ' | ' order by n.created_at, n.service), '')
    from public.notifications n where n.user_id = p_user and n.kind = 'connection_stopped'
$$;

-- ════ 1. Nothing set up ═════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok((select count(*) = 10 and count(*) filter (where set_up) = 1 and bool_and(not stopped) from public.connection_watch(:'u1', now())),
  'ten things are watched; with nothing set up only the daily check itself counts, and nothing has stopped');
select pg_temp.ok((select string_agg(w.connection || ':' || w.silent_days, ' ' order by w.connection) from public.connection_watch(:'u1', now()) w)
  = 'anthropic:3 apple_health:3 daily_check:2 google:1 icloud:1 kobo:30 odin:14 shop_prices:3 tmdb:3 trakt:1', 'the limits, in days');
select pg_temp.ok(pg_temp.check_at(pg_temp.t0()) = 0 and pg_temp.notices() = '', 'the check with nothing set up tells nothing');

-- ════ 2. Each connection: never set up, set up but never worked, fresh, silent, disconnected or switched off ═════════
-- Google Tasks: a day.
insert into public.user_calendar_tokens (user_id, refresh_token, updated_at) values (:'u1', 'made-up', '2026-10-01 10:00+00');
select pg_temp.ok(pg_temp.is('google') = 'never', 'Google Tasks: connected with no run on record is "never", not "stopped"');
insert into public.google_tasks_sync_state (user_id, last_success_at, last_error, last_error_at) values (:'u1', '2026-12-23 05:50:00+00', null, null);
select pg_temp.ok(pg_temp.is('google') = 'fresh 23.12 05:50', 'Google Tasks: exactly a day is still fine');
update public.google_tasks_sync_state set last_success_at = '2026-12-23 05:49:59+00', last_error = 'made-up', last_error_at = '2026-12-24 05:40+00' where user_id = :'u1';
select pg_temp.ok(pg_temp.is('google') = 'stopped 23.12 05:49', 'Google Tasks: a second over a day has stopped, however new its last failure is');
update public.user_calendar_tokens set refresh_token = 'made-up-2' where user_id = :'u1';
select pg_temp.ok(pg_temp.is('google', now() + interval '1 hour') = 'fresh 23.12 05:49',
  'Google Tasks: connected again just now is not called stopped before it had its day');
select pg_temp.ok((select silent_since = now() and last_worked_at = '2026-12-23 05:49:59+00' from public.connection_watch(:'u1', now()) where connection = 'google'),
  '…its silence counts from the reconnect; its last good run stays what it was');
delete from public.user_calendar_tokens where user_id = :'u1';
select pg_temp.ok(pg_temp.is('google') = 'none', 'Google Tasks: disconnected is not watched');
insert into public.user_calendar_tokens (user_id, refresh_token, updated_at) values (:'u1', 'made-up', '2026-10-01 10:00+00');

-- Apple Calendar: a day; the newest clean read of any calendar.
insert into public.icloud_credentials (user_id, apple_id, app_password, calendar_home_url, connected_at)
values (:'u1', 'ola@example.com', 'made-up', 'https://caldav.icloud.com/1/calendars/', '2026-11-01 10:00+00');
select pg_temp.ok(pg_temp.is('icloud') = 'never', 'Apple Calendar: connected, no calendar made or read yet');
insert into public.icloud_sync_state (user_id, area, synced_at, last_error) values (:'u1', 'work', '2026-12-21 14:30+00', 'made-up problem'), (:'u1', 'training', '2026-12-20 08:00+00', null);
select pg_temp.ok(pg_temp.is('icloud') = 'stopped 21.12 14:30', 'Apple Calendar: the newest read of any calendar, three days ago: stopped');
insert into public.icloud_import_calendars (user_id, href, name, picked, last_read_at, last_error)
values (:'u1', 'https://caldav.icloud.com/1/calendars/a/', 'Home', true, '2026-12-24 05:45+00', 'made-up problem'),
       (:'u1', 'https://caldav.icloud.com/1/calendars/b/', 'Old', false, '2026-12-24 05:45+00', null);
select pg_temp.ok(pg_temp.is('icloud') = 'stopped 21.12 14:30', 'Apple Calendar: a failed read of a picked calendar and a calendar not picked are no good read');
update public.icloud_import_calendars set last_error = null where name = 'Home';
select pg_temp.ok(pg_temp.is('icloud') = 'fresh 24.12 05:45', 'Apple Calendar: a clean read of a picked calendar is');
delete from public.icloud_import_calendars where user_id = :'u1';

-- Trakt: a day; nothing before the first import.
insert into public.trakt_tokens (user_id, access_token, refresh_token, expires_at, connected_at) values (:'u1', 'made-up', 'made-up', '2027-03-01', '2026-10-05 10:00+00');
insert into public.trakt_sync_state (user_id, last_sync_at) values (:'u1', '2026-12-22 22:37+00');
select pg_temp.ok(pg_temp.is('trakt') = 'none', 'Trakt: before the first import its timer has nothing to do');
update public.trakt_sync_state set imported_at = '2026-10-05 10:05+00' where user_id = :'u1';
select pg_temp.ok(pg_temp.is('trakt') = 'stopped 22.12 22:37' and pg_temp.is('trakt', '2026-12-23 20:00+00') like 'fresh%', 'Trakt: fresh within a day, stopped after it');

-- The day notes: three days; the night's own rows.
insert into public.ai_day_stories (user_id, day, made_by, status, content, ready_at) values
  (:'u1', '2026-12-19', 'schedule', 'ready', 'Made-up notes.', '2026-12-20 04:40+00'),
  (:'u1', '2026-12-20', 'schedule', 'skipped', null, '2026-12-21 04:41+00'),
  (:'u1', '2026-12-21', 'schedule', 'failed', null, '2026-12-22 04:42+00'),
  (:'u1', '2026-12-18', 'app', 'ready', 'Made-up notes.', '2026-12-23 20:00+00');
select pg_temp.ok(pg_temp.is('anthropic') = 'stopped 21.12 04:41', 'day notes: a day with too little to tell is a night that worked; a failed night and notes written by hand are not');
select pg_temp.ok(pg_temp.is('anthropic', '2026-12-24 04:41+00') = 'fresh 21.12 04:41', 'day notes: three days are allowed');
update public.ai_day_stories set made_by = 'app', previous_content = 'Made-up notes.', previous_ready_at = '2026-12-23 04:43+00' where user_id = :'u1' and day = '2026-12-18';
select pg_temp.ok(pg_temp.is('anthropic') = 'fresh 23.12 04:43', 'day notes: written again by hand, the night''s own text still counts, by its own time');
update public.ai_day_stories set previous_content = null, previous_ready_at = null where user_id = :'u1' and day = '2026-12-18';
insert into public.ai_job_settings (user_id, job, enabled) values (:'u1', 'day_story', false);
select pg_temp.ok(pg_temp.is('anthropic') = 'none', 'day notes: the owner switched the job off: not watched');
update public.ai_job_settings set enabled = true where user_id = :'u1';
insert into public.ai_settings (user_id, ai_enabled) values (:'u1', false);
select pg_temp.ok(pg_temp.is('anthropic') = 'none', 'day notes: all AI switched off: not watched');
update public.ai_settings set ai_enabled = true where user_id = :'u1';
select pg_temp.ok(pg_temp.is('anthropic') = 'stopped 21.12 04:41', 'day notes: switched on again, watched again');

-- The film and TV watch: three days, and only with a film (a show is read only when TMDB changed it).
insert into public.tv_series (id, tmdb_id, title) values ('aa000000-0000-0000-0000-000000000001', 9001, 'A made-up show');
insert into public.user_tv_entries (user_id, tv_series_id, status) values (:'u1', 'aa000000-0000-0000-0000-000000000001', 'watching');
insert into public.media_title_state (user_id, media_type, tmdb_id, title, checked_at) values (:'u1', 'tv', 9001, 'A made-up show', '2026-12-20 09:00+00');
select pg_temp.ok(pg_temp.is('tmdb') = 'none', 'film and TV watch: with shows only, quiet days mean nothing: not watched');
insert into public.movies (id, tmdb_id, title) values ('bb000000-0000-0000-0000-000000000001', 8001, 'A made-up film');
insert into public.user_movie_entries (user_id, movie_id, status) values (:'u1', 'bb000000-0000-0000-0000-000000000001', 'wishlist');
select pg_temp.ok(pg_temp.is('tmdb') = 'stopped 20.12 09:00', 'film and TV watch: with a film it is, and three missed mornings are a stop');
select pg_temp.ok(pg_temp.is('tmdb', '2026-12-23 05:50+00') = 'fresh 20.12 09:00', '…the third morning''s own check is not late yet');

-- Shop prices: three days, and only while a link that was read before is followed.
insert into public.shop_items (id, user_id, title, url) values ('cc000000-0000-0000-0000-000000000001', :'u1', 'A made-up lamp', 'https://example.com/lamp');
select pg_temp.ok(pg_temp.is('shop_prices') = 'none', 'shop prices: a link that was never read is no trace');
insert into public.shop_price_watch (item_id, user_id, url, checked_at, status, low, last_ok_at)
values ('cc000000-0000-0000-0000-000000000001', :'u1', 'https://example.com/lamp', '2026-12-24 05:23+00', 'no_price', 199, '2026-12-20 05:23+00');
select pg_temp.ok(pg_temp.is('shop_prices') = 'stopped 20.12 05:23', 'shop prices: checked today, but no price read for three days: stopped');
insert into public.shop_items (id, user_id, title, url) values ('cc000000-0000-0000-0000-000000000002', :'u1', 'A made-up chair', 'https://example.com/chair');
insert into public.shop_price_watch (item_id, user_id, url, checked_at, status, low, last_ok_at)
values ('cc000000-0000-0000-0000-000000000002', :'u1', 'https://example.com/chair', '2026-12-24 05:24+00', 'ok', 299, '2026-12-24 05:24+00');
select pg_temp.ok(pg_temp.is('shop_prices') = 'fresh 24.12 05:24', 'shop prices: one price read is enough');
update public.shop_items set status = 'bought' where id = 'cc000000-0000-0000-0000-000000000002';
select pg_temp.ok(pg_temp.is('shop_prices') = 'stopped 20.12 05:23', 'shop prices: a bought thing with no return day left is not followed');
update public.shop_items set return_by = '2026-12-24' where id = 'cc000000-0000-0000-0000-000000000002';
select pg_temp.ok(pg_temp.is('shop_prices') = 'fresh 24.12 05:24', 'shop prices: until its return day it is');
update public.shop_items set return_by = '2026-12-23' where id = 'cc000000-0000-0000-0000-000000000002';
update public.shop_price_watch set status = 'not_allowed' where item_id = 'cc000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.is('shop_prices') = 'none', 'shop prices: a shop the app may not read is not followed: nothing to watch');
update public.shop_price_watch set status = 'blocked' where item_id = 'cc000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.is('shop_prices') = 'stopped 20.12 05:23', 'shop prices: a shop that began to block the app is');

-- Apple Health: three days, by when it arrived — not by the day the figures are about.
insert into public.health_metrics (user_id, metric_name, date, recorded_at, source, value, synced_at) values
  (:'u1', 'step_count', '2026-12-20', '2026-12-20 10:00+00', 'Watch', '{"qty": 100}', '2026-12-20 21:00+00'),
  (:'u1', 'step_count', '2026-12-21', '2026-12-21 10:00+00', 'Watch', '{"qty": 100}', '2026-12-21 05:00+00'),
  (:'u1', 'sleep_analysis', '2026-12-19', '2026-12-19 02:00+00', 'Watch', '{"asleep": 7}', '2026-12-21 05:30+00'),
  (:'u1', 'weight_body_mass', '2026-11-01', '2026-11-01 10:00+00', 'Watch', '{"qty": 70}', '2026-11-01 11:00+00');
select pg_temp.ok(pg_temp.is('apple_health') = 'stopped 21.12 05:30', 'Apple Health: the newest arrival over every metric, three days and twenty minutes ago');
insert into public.health_metrics (user_id, metric_name, date, recorded_at, source, source_family, value, synced_at) values
  (:'u1', 'sleep_analysis', '2026-12-23', '2026-12-23 02:00+00', 'manual', 'manual', '{"qty": 7}', '2026-12-24 05:00+00'),
  (:'u1', 'sleep_analysis', '2026-12-19', '2026-12-19 03:00+00', 'manual', 'apple', '{"qty": 7}', '2026-12-24 05:00+00'),
  (:'u1', 'sleep_analysis', '2026-12-19', '2026-12-19 04:00+00', 'Fitbit', 'fitbit', '{"qty": 7}', '2026-12-24 05:00+00'),
  (:'u1', 'sleep_analysis', '2026-12-24', '2026-12-24 02:00+00', 'manual', 'apple', '{"qty": 7}', '2026-12-24 05:00+00');
select pg_temp.ok(pg_temp.is('apple_health') = 'stopped 21.12 05:30', 'Apple Health: a night typed in by hand did not come from the phone (nor one saved before there was a mark for it, nor another source''s)');
select pg_temp.ok(pg_temp.is('apple_health', '2026-12-24 05:30+00') like 'fresh%', 'Apple Health: exactly three days are allowed');

-- The Odin 3: 14 days, by its last run that went well.
insert into public.esde_sync_runs (user_id, started_at, finished_at, trigger, status, script_version, created_at) values
  (:'u1', '2026-12-10 05:00+00', '2026-12-10 05:01+00', 'sleep', 'ok', '2.0', '2026-12-10 05:49+00'),
  (:'u1', '2026-12-23 05:00+00', '2026-12-23 05:01+00', 'sleep', 'failed', '2.0', '2026-12-23 05:01+00');
select pg_temp.ok(pg_temp.is('odin') = 'stopped 10.12 05:49' and pg_temp.is('odin', '2026-12-24 05:49+00') like 'fresh%',
  'the Odin 3: 14 days, a failed run is no good run, and the server''s clock counts');

-- The Kobo: 30 days; the plugin's sync, else the catalogue.
insert into public.kobo_feed_state (user_id, last_feed_at) values (:'u1', '2026-12-01 10:00+00');
select pg_temp.ok(pg_temp.is('kobo') = 'fresh 01.12 10:00', 'the Kobo: without the plugin, the last time it read the catalogue');
update public.kobo_feed_state set last_sync_at = '2026-11-23 10:00+00' where user_id = :'u1';
select pg_temp.ok(pg_temp.is('kobo') = 'stopped 23.11 10:00' and pg_temp.is('kobo', '2026-12-23 10:00+00') like 'fresh%', 'the Kobo: 30 days of the plugin''s sync');

-- ════ 3. One notice each, once ══════════════════════════════════════════════════════════════════════════════════════
update public.google_tasks_sync_state set last_success_at = '2026-12-21 23:30+00' where user_id = :'u1';
select pg_temp.ok(pg_temp.stopped() = 'anthropic apple_health google icloud kobo odin shop_prices tmdb trakt', 'all nine have stopped');
select pg_temp.ok(pg_temp.check_at(pg_temp.t0()) = 9, 'the check writes nine notices');
select pg_temp.ok(pg_temp.notices() = 'anthropic 21.12 unread to-push | apple_health 21.12 unread to-push | google 22.12 unread to-push | icloud 21.12 unread to-push | kobo 23.11 unread to-push | odin 10.12 unread to-push | shop_prices 20.12 unread to-push | tmdb 20.12 unread to-push | trakt 22.12 unread to-push',
  'each names its connection and the Oslo day it last worked (Google 21.12 23:30 UTC is 22.12 in Oslo): ' || pg_temp.notices());
select pg_temp.ok((select bool_and(link_kind is null and link_id is null) from public.notifications where kind = 'connection_stopped'), 'a notice holds a code and a day, no link');
select pg_temp.ok(pg_temp.check_at('2026-12-25 05:50+00') = 0 and pg_temp.check_at('2026-12-26 05:50+00') = 0, 'no repeat on the next days');
-- The morning push takes them all in one claim (push-send makes one line of them), once.
select pg_temp.ok((select count(*) = 9 and bool_and(service is not null and due_on is not null) from public.notifications_claim(:'u1', 'push_morning', '2026-12-24 07:00+00') where kind = 'connection_stopped'),
  'the morning push claims all nine at once, each with its code and day');
select pg_temp.ok((select count(*) = 0 from public.notifications_claim(:'u1', 'push_morning', '2026-12-25 07:00+00') where kind = 'connection_stopped')
  and (select count(*) = 0 from public.notifications_claim(:'u1', 'push_now', '2026-12-24 07:00+00') where kind = 'connection_stopped'), '…and never again, nor as a push of its own');
update public.notifications set read_at = '2026-12-25 08:00+00' where kind = 'connection_stopped' and service = 'kobo';
select pg_temp.ok(pg_temp.check_at('2026-12-27 05:50+00') = 0 and (select count(*) = 1 from public.notifications where kind = 'connection_stopped' and service = 'kobo'),
  'one the owner archived by hand (not reading for a month) is not said again');

-- ════ 4. It clears by itself ════════════════════════════════════════════════════════════════════════════════════════
update public.google_tasks_sync_state set last_success_at = '2026-12-27 06:20+00' where user_id = :'u1';
select pg_temp.ok(public.connections_settle('2026-12-27 06:30+00') = 1 and pg_temp.notices() like '%google 22.12 read%' and pg_temp.notices() like '%trakt 22.12 unread%',
  'Google Tasks works again: its notice is archived, the others stay');
delete from public.trakt_tokens where user_id = :'u1';
update public.ai_job_settings set enabled = false where user_id = :'u1';
select pg_temp.ok(public.connections_settle('2026-12-27 06:30+00') = 2 and pg_temp.notices() like '%trakt 22.12 read%' and pg_temp.notices() like '%anthropic 21.12 read%',
  'disconnected, or its job switched off: archived too');
select public.notify_service_problem(:'u1', 'icloud');
select pg_temp.ok(public.connections_settle('2026-12-27 06:30+00') = 1 and pg_temp.notices() like '%icloud 21.12 read%', 'a sign-in notice of the same service takes over: it says what to do');
select pg_temp.ok(public.connections_settle('2026-12-27 06:30+00') = 0, 'settling again changes nothing');
select pg_temp.ok(pg_temp.check_at('2026-12-28 05:50+00') = 0 and pg_temp.stopped('2026-12-28 05:50+00') like '%icloud%', 'while that sign-in notice is unread, no notice of a stop: the card still says it');
-- A sign-in notice present before the stop is noticed: never a second notice.
delete from public.notifications where kind = 'connection_stopped' and service = 'icloud';
select pg_temp.ok(pg_temp.check_at('2026-12-28 05:50+00') = 0, 'nor a first one');
update public.notifications set read_at = now() where kind = 'sign_in_failed' and service = 'icloud';
select pg_temp.ok(pg_temp.check_at('2026-12-28 05:50+00') = 1, 'with the sign-in notice gone and still no read, it is said');
-- The Claude key's own notice counts for the day notes.
update public.ai_job_settings set enabled = true where user_id = :'u1';
delete from public.notifications where kind = 'connection_stopped' and service = 'anthropic';
select public.notify_service_problem(:'u1', 'anthropic');
select pg_temp.ok(pg_temp.check_at('2026-12-28 05:50+00') = 0, 'a rejected Claude key is the day notes'' sign-in notice');
delete from public.notifications where kind = 'claude_key_rejected';

-- ════ 5. A flapping hour ════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok(pg_temp.stopped('2026-12-29 05:50+00') like '%google%', 'Google Tasks worked for an hour on 27.12 and stopped again');
select pg_temp.check_at('2026-12-29 05:50+00');
select pg_temp.ok(pg_temp.notices() like '%google 27.12 unread quiet%', 'it is told in the app, but not pushed a second time within the week');
select pg_temp.ok((select count(*) = 0 from public.notifications_claim(:'u1', 'push_morning', '2026-12-29 07:00+00') where kind = 'connection_stopped' and service = 'google'), '…the morning push does not take it');
update public.google_tasks_sync_state set last_success_at = '2027-01-20 06:20+00' where user_id = :'u1';
select pg_temp.check_at('2027-01-20 06:30+00');
select pg_temp.check_at('2027-01-22 05:50+00');
select pg_temp.ok(pg_temp.notices() like '%google 27.12 read quiet%google 20.01 unread to-push%', 'after weeks of working, a new stop is a new problem: pushed');
-- An unread notice whose connection worked later and stopped again (no settling between) names the new day.
update public.google_tasks_sync_state set last_success_at = '2027-01-24 06:20+00' where user_id = :'u1';
select pg_temp.check_at('2027-01-26 05:50+00');
select pg_temp.ok(pg_temp.notices() like '%google 20.01 read%google 24.01 unread quiet%', 'an unread notice never keeps an older day than the truth');

-- ════ 6. The clock: midnight, summer time ═══════════════════════════════════════════════════════════════════════════
delete from public.notifications where kind = 'connection_stopped';
insert into public.trakt_tokens (user_id, access_token, refresh_token, expires_at, connected_at) values (:'u1', 'made-up', 'made-up', '2027-03-01', '2026-01-05 10:00+00');
update public.trakt_sync_state set last_sync_at = '2026-07-01 21:59+00', imported_at = '2026-01-05 10:05+00' where user_id = :'u1';
select pg_temp.check_at('2026-07-03 05:50+00');
select pg_temp.ok((select due_on = '2026-07-01' from public.notifications where kind = 'connection_stopped' and service = 'trakt'), 'summer: 23:59 in Oslo is that day');
delete from public.notifications where kind = 'connection_stopped';
update public.trakt_sync_state set last_sync_at = '2026-07-01 22:00+00' where user_id = :'u1';
select pg_temp.check_at('2026-07-03 05:50+00');
select pg_temp.ok((select due_on = '2026-07-02' from public.notifications where kind = 'connection_stopped' and service = 'trakt'), 'summer: midnight in Oslo is the next');
do $$
declare z text;
begin
  -- The night summer time begins (29.03.2026) is 23 hours long: a day is 24 hours whatever the session's zone.
  foreach z in array array['UTC', 'Europe/Oslo', 'America/New_York'] loop
    perform set_config('timezone', z, true);
    update public.trakt_sync_state set last_sync_at = '2026-03-28 05:50+00' where user_id = '00000000-0000-0000-0000-000000000001';
    perform pg_temp.ok(pg_temp.is('trakt', '2026-03-29 05:50+00') like 'fresh%' and pg_temp.is('trakt', '2026-03-29 05:50:01+00') like 'stopped%',
      'the night the clocks change is no longer or shorter a day (session in ' || z || ')');
  end loop;
  perform set_config('timezone', 'UTC', true);
end $$;

-- ════ 7. The check itself ═══════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.check_at(pg_temp.t0());
select pg_temp.ok(pg_temp.is('daily_check', '2026-12-26 05:50+00') = 'fresh 24.12 05:50' and pg_temp.is('daily_check', '2026-12-26 05:51+00') = 'stopped 24.12 05:50',
  'the daily check''s own trace: older than two days, it has stopped');
select pg_temp.ok((select count(*) = 0 from public.notifications where service = 'daily_check') and pg_temp.check_at('2026-12-30 05:50+00') >= 0
  and pg_temp.is('daily_check', '2026-12-30 05:50+00') = 'fresh 30.12 05:50', '…it writes no notice about itself, and its next run counts again');
select pg_temp.ok((select string_agg(jobname || ' ' || schedule, ', ' order by jobname) from cron.job where jobname like 'lascis-connections-%')
  = 'lascis-connections-check 50 5 * * *, lascis-connections-settle */15 * * * *', 'its two timers');
do $$
declare r record;
begin
  for r in select command from cron.job where jobname like 'lascis-connections-%' order by jobname loop execute r.command; end loop;
  perform pg_temp.ok((select checked_at = now() from public.connection_checks where user_id = '00000000-0000-0000-0000-000000000001'), 'both timers'' commands run');
  delete from public.notifications where kind = 'connection_stopped';
  execute (select command from cron.job where jobname = 'lascis-connections-settle');
  perform pg_temp.ok(true, 'the settling timer with nothing to settle');
end $$;

-- ════ 8. Whose is it ════════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.check_at('2026-12-30 05:50+00');
select pg_temp.ok(pg_temp.notices() <> '' and pg_temp.notices(:'u2') = '' and pg_temp.stopped('2026-12-30 05:50+00', :'u2') = '', 'the second account has none of it');
insert into public.kobo_feed_state (user_id, last_sync_at) values (:'u2', '2026-11-01 10:00+00'), (:'u3', '2026-11-01 10:00+00');
select pg_temp.check_at('2026-12-30 05:50+00');
select pg_temp.ok(pg_temp.notices(:'u2') = 'kobo 01.11 unread to-push' and pg_temp.notices(:'u3') = '', 'its own Kobo is told to it alone; an account outside the owner lock gets nothing');
grant execute on function pg_temp.ok(boolean, text) to authenticated, anon;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'u2', true);
select pg_temp.ok((select string_agg(connection, ' ' order by connection) from public.connections_status()) = 'daily_check kobo', 'the browser reads its own connections, only those set up');
select set_config('request.jwt.claim.sub', :'u1', true);
select pg_temp.ok((select count(*) = 10 from public.connections_status()) and (select last_worked_at = '2026-11-23 10:00+00' and silent_days = 30 and stopped from public.connections_status() where connection = 'kobo'),
  'the owner''s cards read all of theirs: when, the limit, stopped');
select set_config('request.jwt.claim.sub', :'u3', true);
select pg_temp.ok((select count(*) = 0 from public.connections_status()), 'an account outside the owner lock reads nothing');
select set_config('request.jwt.claim.sub', '', true);
select pg_temp.ok((select count(*) = 0 from public.connections_status()), 'no account, nothing');
select set_config('request.jwt.claim.sub', :'u1', true);
do $$
declare q text;
begin
  foreach q in array array['select * from public.connection_watch(''00000000-0000-0000-0000-000000000002'')', 'select public.connections_check()', 'select public.connections_settle()',
                           'select * from public.connection_checks', 'insert into public.connection_checks (user_id) values (''00000000-0000-0000-0000-000000000001'')',
                           'update public.connection_checks set checked_at = now()', 'delete from public.connection_checks',
                           'insert into public.notifications (user_id, kind, service, due_on, dedupe_key) values (''00000000-0000-0000-0000-000000000001'', ''connection_stopped'', ''google'', ''2026-12-24'', ''connection_stopped:google:2026-12-24'')'] loop
    begin
      execute q;
      raise exception 'FAIL  the browser may: %', q;
    exception when insufficient_privilege then perform pg_temp.ok(true, 'the browser may not: ' || left(q, 60));
    end;
  end loop;
end $$;
reset role;
set local role anon;
do $$
begin
  perform * from public.connections_status();
  raise exception 'FAIL  signed out may read connections_status';
exception when insufficient_privilege then perform pg_temp.ok(true, 'signed out: refused');
end $$;
reset role;

-- ════ 9. The notice's shape and channel ═════════════════════════════════════════════════════════════════════════════
do $$
declare
  u uuid := '00000000-0000-0000-0000-000000000001';
  c record;
begin
  for c in select * from (values
    ('no connection', null, date '2026-12-01'), ('no day', 'odin', null), ('a service that is not watched', 'psn', date '2026-12-01'),
    ('Strava', 'strava', date '2026-12-01'), ('an unknown code', 'evil', date '2026-12-01'), ('the check itself', 'daily_check', date '2026-12-01')) as v(what, service, day) loop
    begin
      insert into public.notifications (user_id, kind, service, due_on, dedupe_key) values (u, 'connection_stopped', c.service, c.day, 'connection_stopped:x:y');
      raise exception 'FAIL  a notice with % is taken', c.what;
    exception when check_violation then perform pg_temp.ok(true, 'refused: a notice with ' || c.what);
    end;
  end loop;
  begin
    insert into public.notifications (user_id, kind, service, dedupe_key) values (u, 'sign_in_failed', 'kobo', 'sign_in_failed:x:y');
    raise exception 'FAIL  a sign-in notice for the Kobo is taken';
  exception when check_violation then perform pg_temp.ok(true, 'the four without a sign-in have no sign-in notice');
  end;
  perform pg_temp.ok(public.notification_channel(u, 'connection_stopped') = 'push_morning', 'Morning by default');
  insert into public.notification_prefs (user_id, kind, channel) values (u, 'connection_stopped', 'in_app');
  perform pg_temp.ok(public.notification_channel(u, 'connection_stopped') = 'in_app', 'the owner''s choice wins');
end $$;
