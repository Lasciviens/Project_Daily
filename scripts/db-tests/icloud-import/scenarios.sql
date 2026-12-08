-- Migration 220 (iPhone calendars in the app) on the live item chain (135–215 with 208, built by
-- scripts/verify-db-icloud-import.mjs), after 220 ran twice. Setup, checks and the server's calls (icloud-calendar, the
-- service role) run as the superuser with no caller (test.uid 'none'); the app's writes as `authenticated` (test.uid
-- unset = the owner, user 2 = another allowed account, user 3 = an account the owner lock keeps out). Made-up data:
-- example.com, Ola Nordmann, Jernbanetorget.
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
grant execute on function public.t_ok(boolean, text) to authenticated;
create table public.t_keep (k text primary key, v jsonb);
grant all on public.t_keep to authenticated;
-- A statement that must be refused: its error's code, or 'done'.
create or replace function public.t_refused(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'done';
exception when others then
  return sqlstate;
end $$;
grant execute on function public.t_refused(text) to authenticated;
-- Refused where it enters: by the guard trigger (22023) or the column's CHECK (23514).
create or replace function public.t_no(p_sql text) returns boolean language sql as $$ select public.t_refused(p_sql) in ('22023', '23514') $$;
create or replace function public.t_today() returns date language sql stable as $$ select (now() at time zone 'Europe/Oslo')::date $$;
grant execute on function public.t_today() to authenticated;
create or replace function public.t_v(p_k text) returns jsonb language sql stable as $$ select v from public.t_keep where k = p_k $$;
grant execute on function public.t_v(text) to authenticated;
create or replace function public.t_id(p_k text, p_f text) returns uuid language sql stable as $$ select (v ->> p_f)::uuid from public.t_keep where k = p_k $$;
grant execute on function public.t_id(text, text) to authenticated;
create or replace function public.t_block(p uuid) returns public.time_blocks language sql security definer set search_path = '' as $$
  select * from public.time_blocks where id = p $$;
grant execute on function public.t_block(uuid) to authenticated;
create or replace function public.t_task(p uuid) returns public.tasks language sql security definer set search_path = '' as $$
  select * from public.tasks where id = p $$;
grant execute on function public.t_task(uuid) to authenticated;
create or replace function public.t_outbox(p_entity text, p_id uuid) returns public.icloud_outbox language sql stable security definer set search_path = '' as $$
  select * from public.icloud_outbox where entity = p_entity and entity_id = p_id $$;
grant execute on function public.t_outbox(text, uuid) to authenticated;
-- The server's call with one change read from iCloud.
create or replace function public.t_apply(p_event uuid, p_change jsonb, p_user uuid default '00000000-0000-0000-0000-000000000001')
returns jsonb language sql as $$ select public.apply_icloud_import(p_user, p_event, p_change, '"etag-1"') $$;
-- A one-off event: an hour at 10:00 in Oslo, `p_days` from today, in the calendar kept as `p_cal`; `extra` overrides.
create or replace function public.t_event(p_uid text, p_cal text, p_days integer, extra jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('op', 'upsert', 'calendarId', public.t_id(p_cal, 'id'), 'uid', p_uid,
    'href', (select c.href from public.icloud_import_calendars c where c.id = public.t_id(p_cal, 'id')) || p_uid || '.ics',
    'title', 'Event ' || p_uid, 'date', public.t_today() + p_days, 'time', '10:00', 'minutes', 60, 'timeZone', 'Europe/Oslo',
    'lastModified', now() - interval '1 hour',
    'ics', 'BEGIN:VCALENDAR' || chr(13) || chr(10) || 'UID:' || p_uid || chr(13) || chr(10) || 'END:VCALENDAR') || extra
$$;
set test.uid = 'none';

-- ═══ I0. The migration ═══════════════════════════════════════════════════════
select t_ok((select count(*) = 4 from information_schema.tables where table_schema = 'public'
              and table_name in ('icloud_import_calendars', 'icloud_import_events', 'icloud_import_days', 'icloud_import_series')),
  'I0 the four server-only tables');
select t_ok((select count(*) = 4 from pg_policies where schemaname = 'public' and policyname = 'app_owner_lock'
              and tablename in ('icloud_import_calendars', 'icloud_import_events', 'icloud_import_days', 'icloud_import_series'))
        and not exists (select 1 from pg_policies where schemaname = 'public' and policyname <> 'app_owner_lock'
              and tablename in ('icloud_import_calendars', 'icloud_import_events', 'icloud_import_days', 'icloud_import_series'))
        and (select bool_and(relrowsecurity) from pg_class where relname in ('icloud_import_calendars', 'icloud_import_events', 'icloud_import_days', 'icloud_import_series')),
  'I0 row level security on, the owner lock, no browser policy (after two runs)');
select t_ok((select count(*) = 1 from information_schema.columns where table_schema = 'public' and table_name = 'time_blocks' and column_name = 'end_date' and is_nullable = 'YES')
        and (select count(*) = 4 from information_schema.columns where table_schema = 'public' and table_name = 'icloud_outbox'
              and column_name in ('import_fields', 'invitees_ok_at', 'held_at', 'held_released')),
  'I0 time_blocks.end_date and the queue''s four new columns');
select t_ok((select count(*) = 1 from pg_constraint where conname = 'time_blocks_span_ok')
        and (select count(*) = 1 from pg_constraint where conname = 'time_blocks_duration_minutes_range')
        and (select count(*) = 1 from pg_trigger where tgname = 'trg_time_block_span' and not tgisinternal)
        and (select count(*) = 1 from pg_trigger where tgname = 'trg_icloud_import_slot_guard' and not tgisinternal),
  'I0 one span check, one length check, one trigger each after two runs');
select t_ok(not exists (select 1 from public.time_blocks b where b.end_date is not null)
        and not exists (select 1 from public.t_blocks_before220 x join public.time_blocks b on b.id = x.id
                         where (b.date, b.start_time, b.duration_minutes) is distinct from (x.date, x.start_time, x.duration_minutes))
        and not exists (select 1 from public.t_before220 x join public.tasks t on t.id = x.id
                         where (t.status, t.title, t.due_date) is distinct from (x.status, x.title, x.due_date))
        and (select count(*) from public.tasks) = (select count(*) from public.t_before220)
        and not exists (select 1 from public.icloud_outbox),
  'I0 nothing backfilled: every item as it was, nothing queued');
select t_ok((select command ~ 'icloud_import_calendars ic join public.icloud_credentials c on c.user_id = ic.user_id' and command ~ 'ic\.picked'
                    and command ~ 'icloud_writes_on' and command ~ 'icloud_horizon' and schedule = '*/5 * * * *'
               from cron.job where jobname = 'lascis-icloud-calendar'),
  'I0 the timer also runs for an account that reads a picked iPhone calendar (176''s conditions kept)');

-- ═══ I1. The walls ═══════════════════════════════════════════════════════════
set role authenticated;
reset test.uid;
select t_ok(t_refused('select * from public.icloud_import_calendars') = '42501' and t_refused('select * from public.icloud_import_events') = '42501'
        and t_refused('select * from public.icloud_import_days') = '42501' and t_refused('select * from public.icloud_import_series') = '42501',
  'I1 the browser can''t read the four tables (no address, UID or version reaches it)');
select t_ok(t_refused($q$insert into public.icloud_import_calendars (href, name) values ('https://p42-caldav.icloud.com/1234567/calendars/x/', 'x')$q$) = '42501'
        and t_refused($q$update public.icloud_import_events set href = 'x'$q$) = '42501'
        and t_refused($q$insert into public.icloud_outbox (entity, entity_id, import_fields) values ('slot', gen_random_uuid(), '{delete}')$q$) = '42501',
  'I1 …nor write them, nor the queue');
select t_ok(t_refused($q$select public.apply_icloud_import(auth.uid(), null, '{"op":"upsert"}', null)$q$) = '42501'
        and t_refused($q$select public.icloud_import_release_held(auth.uid(), true)$q$) = '42501'
        and t_refused($q$select public.icloud_import_delete_room(auth.uid())$q$) = '42501'
        and t_refused($q$select public.icloud_import_enqueue(auth.uid(), 'slot', gen_random_uuid(), '{delete}')$q$) = '42501'
        and t_refused($q$select public.icloud_import_put_back(auth.uid(), 'slot', gen_random_uuid())$q$) = '42501'
        and t_refused($q$select public.icloud_import_series_days(auth.uid(), gen_random_uuid(), gen_random_uuid(), '{}', current_date)$q$) = '42501'
        and t_refused($q$select public.icloud_import_fields('{}', current_date)$q$) = '42501',
  'I1 …nor call the server''s functions');
select t_ok(t_refused('select * from public.app_icloud_import_marks()') = 'done', 'I1 the marks are the browser''s one read');
reset role;
select t_ok(not has_function_privilege('anon', 'public.app_icloud_import_marks()', 'execute')
        and not has_function_privilege('anon', 'public.app_icloud_import_confirm(text, uuid, boolean, timestamptz)', 'execute')
        and has_function_privilege('authenticated', 'public.app_icloud_import_confirm(text, uuid, boolean, timestamptz)', 'execute')
        and to_regprocedure('public.app_icloud_import_confirm(text, uuid, boolean)') is null
        and not has_function_privilege('anon', 'public.icloud_import_day_rules(uuid, date)', 'execute'),
  'I1 a signed-out caller can call none of them (the Send is one function, and it always names the change shown: p_seen)');
set test.uid = '00000000-0000-0000-0000-000000000003';
set role authenticated;
select t_ok(t_refused($q$select public.app_icloud_import_confirm('slot', gen_random_uuid(), true, now())$q$) = '42501'
        and (select count(*) = 0 from public.app_icloud_import_marks()),
  'I1 an account the owner lock keeps out gets no marks and can''t confirm');
reset role;
set test.uid = 'none';

-- ═══ I2. A calendar's address: exactly the home + one segment ═══════════════
do $$
declare v uuid;
begin
  insert into public.icloud_import_calendars (user_id, href, name, color, category, picked)
  values ('00000000-0000-0000-0000-000000000001', 'https://p42-caldav.icloud.com/1234567/calendars/home/', 'Home' || chr(7) || chr(8238), '#ff2968ff', 'other', true)
  returning id into v;
  insert into public.t_keep values ('home', jsonb_build_object('id', v));
  insert into public.icloud_import_calendars (user_id, href, name, category, picked)
  values ('00000000-0000-0000-0000-000000000001', 'https://p42-caldav.icloud.com/1234567/calendars/work-2026/', 'Work', 'work', true)
  returning id into v;
  insert into public.t_keep values ('work', jsonb_build_object('id', v));
  insert into public.icloud_import_calendars (user_id, href, name, category, picked, shared, read_only, shared_by)
  values ('00000000-0000-0000-0000-000000000001', 'https://p42-caldav.icloud.com/1234567/calendars/F8A1-shared/', 'Club', 'football', true, true, true, 'Kari Nordmann')
  returning id into v;
  insert into public.t_keep values ('ro', jsonb_build_object('id', v));
  insert into public.icloud_import_calendars (user_id, href, name, category, picked, shared)
  values ('00000000-0000-0000-0000-000000000001', 'https://p42-caldav.icloud.com/1234567/calendars/family/', 'Family', 'daily', true, true)
  returning id into v;
  insert into public.t_keep values ('family', jsonb_build_object('id', v));
  insert into public.icloud_import_calendars (user_id, href, name, picked)
  values ('00000000-0000-0000-0000-000000000002', 'https://p07-caldav.icloud.com/7654321/calendars/home/', 'Their home', true)
  returning id into v;
  insert into public.t_keep values ('theirs', jsonb_build_object('id', v));
end $$;
select t_ok((select name = 'Home' and color = '#FF2968' from public.icloud_import_calendars where id = t_id('home', 'id'))
        and (select shared and read_only and shared_by = 'Kari Nordmann' from public.icloud_import_calendars where id = t_id('ro', 'id')),
  'I2 a calendar of the home is kept; its name loses control and direction characters, its colour is #RRGGBB; a read-only share');
select t_ok(t_no(format($q$update public.icloud_import_calendars set held_removals = 0 where id = %L$q$, t_id('home', 'id')))
        and t_no(format($q$update public.icloud_import_calendars set first_token = 'a b' where id = %L$q$, t_id('home', 'id')))
        and (select first_token is null and held_removals is null from public.icloud_import_calendars where id = t_id('home', 'id')),
  'I2 a held count is 1 or more (null: none held); the first import''s token is printable text, as the sync token');
select t_ok(t_no($q$insert into public.icloud_import_calendars (user_id, href, name) values ('00000000-0000-0000-0000-000000000001', 'https://evil.example.com/1234567/calendars/x/', 'x')$q$)
        and t_no($q$insert into public.icloud_import_calendars (user_id, href, name) values ('00000000-0000-0000-0000-000000000001', 'https://p07-caldav.icloud.com/7654321/calendars/x/', 'x')$q$)
        and t_no($q$insert into public.icloud_import_calendars (user_id, href, name) values ('00000000-0000-0000-0000-000000000001', 'https://p42-caldav.icloud.com/1234567/calendars/../x/', 'x')$q$)
        and t_no($q$insert into public.icloud_import_calendars (user_id, href, name) values ('00000000-0000-0000-0000-000000000001', 'https://p42-caldav.icloud.com/1234567/calendars/../', 'x')$q$)
        and t_no($q$insert into public.icloud_import_calendars (user_id, href, name) values ('00000000-0000-0000-0000-000000000001', 'https://p42-caldav.icloud.com/1234567/calendars/a%2Fb/', 'x')$q$)
        and t_no($q$insert into public.icloud_import_calendars (user_id, href, name) values ('00000000-0000-0000-0000-000000000001', 'https://p42-caldav.icloud.com/1234567/calendars/a/b/', 'x')$q$)
        and t_no($q$insert into public.icloud_import_calendars (user_id, href, name) values ('00000000-0000-0000-0000-000000000001', 'https://p42-caldav.icloud.com/1234567/calendars/a/?x=1', 'x')$q$)
        and t_no($q$insert into public.icloud_import_calendars (user_id, href, name) values ('00000000-0000-0000-0000-000000000001', 'https://p42-caldav.icloud.com/1234567/calendars/x', 'x')$q$)
        and t_no($q$insert into public.icloud_import_calendars (user_id, href, name) values ('00000000-0000-0000-0000-000000000001', 'http://p42-caldav.icloud.com/1234567/calendars/x/', 'x')$q$)
        and t_no($q$insert into public.icloud_import_calendars (user_id, href, name) values ('00000000-0000-0000-0000-000000000001', 'https://p42-caldav.icloud.com.evil.example/1234567/calendars/x/', 'x')$q$)
        and t_no($q$insert into public.icloud_import_calendars (user_id, href, name) values ('00000000-0000-0000-0000-000000000001', 'https://user@p42-caldav.icloud.com/1234567/calendars/x/', 'x')$q$)
        and t_no($q$insert into public.icloud_import_calendars (user_id, href, name) values ('00000000-0000-0000-0000-000000000003', 'https://p42-caldav.icloud.com/1234567/calendars/x/', 'x')$q$)
        and t_no($q$update public.icloud_import_calendars set href = 'https://p42-caldav.icloud.com/1234567/calendars/other/x/' where id = public.t_id('home', 'id')$q$)
        and t_no($q$update public.icloud_import_calendars set user_id = '00000000-0000-0000-0000-000000000002' where id = public.t_id('home', 'id')$q$),
  'I2 refused: another host, another account''s home, ../, .., an encoded /, a deeper path, a query, no trailing /, http, a look-alike host, a user name, an account with no home, a changed address, another owner');
select t_ok(t_no($q$update public.icloud_import_calendars set last_error = 'PUT https://p42-caldav.icloud.com/1234567/calendars/home/x.ics: 412' where id = public.t_id('home', 'id')$q$),
  'I2 an error text never keeps an address');
do $$
declare i integer;
begin
  for i in 1 .. 6 loop
    insert into public.icloud_import_calendars (user_id, href, name, picked)
    values ('00000000-0000-0000-0000-000000000001', 'https://p42-caldav.icloud.com/1234567/calendars/extra-' || i || '/', 'Extra ' || i, true);
  end loop;
end $$;
select t_ok(t_refused($q$insert into public.icloud_import_calendars (user_id, href, name, picked) values ('00000000-0000-0000-0000-000000000001', 'https://p42-caldav.icloud.com/1234567/calendars/extra-7/', 'Extra 7', true)$q$) = '22023'
        and t_refused($q$insert into public.icloud_import_calendars (user_id, href, name, picked) values ('00000000-0000-0000-0000-000000000001', 'https://p42-caldav.icloud.com/1234567/calendars/extra-7/', 'Extra 7', false)$q$) = 'done',
  'I2 at most 10 picked calendars (an 11th can be listed, not picked)');
delete from public.icloud_import_calendars where href ~ '/extra-[0-9]/$';

-- ═══ I3. An event's address: exactly its calendar + one .ics name ═══════════
select t_ok(t_no(format($q$insert into public.icloud_import_events (user_id, calendar_id, href, uid, entity, entity_id) values ('00000000-0000-0000-0000-000000000001', %L, 'https://p42-caldav.icloud.com/1234567/calendars/work-2026/A.ics', 'A', 'slot', gen_random_uuid())$q$, t_id('home', 'id')))
        and t_no(format($q$insert into public.icloud_import_events (user_id, calendar_id, href, uid, entity, entity_id) values ('00000000-0000-0000-0000-000000000001', %L, 'https://p42-caldav.icloud.com/1234567/calendars/home/../work-2026/A.ics', 'A', 'slot', gen_random_uuid())$q$, t_id('home', 'id')))
        and t_no(format($q$insert into public.icloud_import_events (user_id, calendar_id, href, uid, entity, entity_id) values ('00000000-0000-0000-0000-000000000001', %L, 'https://p42-caldav.icloud.com/1234567/calendars/home/x%%2FA.ics', 'A', 'slot', gen_random_uuid())$q$, t_id('home', 'id')))
        and t_no(format($q$insert into public.icloud_import_events (user_id, calendar_id, href, uid, entity, entity_id) values ('00000000-0000-0000-0000-000000000001', %L, 'https://p42-caldav.icloud.com/1234567/calendars/home/A.txt', 'A', 'slot', gen_random_uuid())$q$, t_id('home', 'id')))
        and t_no(format($q$insert into public.icloud_import_events (user_id, calendar_id, href, uid, entity, entity_id) values ('00000000-0000-0000-0000-000000000001', %L, 'https://p42-caldav.icloud.com/1234567/calendars/home/sub/A.ics', 'A', 'slot', gen_random_uuid())$q$, t_id('home', 'id')))
        and t_no(format($q$insert into public.icloud_import_events (user_id, calendar_id, href, uid, entity, entity_id) values ('00000000-0000-0000-0000-000000000001', %L, 'https://p07-caldav.icloud.com/7654321/calendars/home/A.ics', 'A', 'slot', gen_random_uuid())$q$, t_id('theirs', 'id')))
        and t_no(format($q$insert into public.icloud_import_events (user_id, calendar_id, href, uid, entity, entity_id) values ('00000000-0000-0000-0000-000000000001', %L, 'https://p42-caldav.icloud.com/1234567/calendars/home/A.ics', 'A B', 'slot', gen_random_uuid())$q$, t_id('home', 'id')))
        and t_no(format($q$insert into public.icloud_import_events (user_id, calendar_id, href, uid, etag, entity, entity_id) values ('00000000-0000-0000-0000-000000000001', %L, 'https://p42-caldav.icloud.com/1234567/calendars/home/A.ics', 'A', 'x" y', 'slot', gen_random_uuid())$q$, t_id('home', 'id')))
        and t_no(format($q$insert into public.icloud_import_series (user_id, calendar_id, href, uid, summary, rule) values ('00000000-0000-0000-0000-000000000001', %L, 'https://p42-caldav.icloud.com/1234567/calendars/family/S.ics', 'S', 'x', '{"repeat_kind":"weekly","days_of_week":[1],"effective_from":"2026-01-05"}')$q$, t_id('home', 'id'))),
  'I3 refused: another calendar''s file, ../, an encoded /, not .ics, a deeper path, another account''s calendar, a UID with a space, a forged version, a series in another calendar');

-- ═══ I4. A one-off read in ═══════════════════════════════════════════════════
update public.icloud_import_calendars set category = 'work' where id = t_id('work', 'id');
do $$
declare r jsonb; b public.time_blocks; t public.tasks; m public.icloud_import_events;
begin
  r := public.t_apply(null, public.t_event('EVT-1', 'work', 2, jsonb_build_object('title', chr(8238) || 'Standup' || chr(10) || 'now',
    'notes', 'Agenda' || chr(10) || 'Room 4', 'place', '{"name": "Jernbanetorget", "lat": 59.911, "lon": 10.75}'::jsonb,
    'url', 'https://example.com/meet', 'alerts', '[15]'::jsonb, 'travel', 15, 'showAs', 'busy')));
  insert into public.t_keep values ('evt1', r);
  b := public.t_block((r ->> 'entityId')::uuid);
  t := public.t_task((r ->> 'taskId')::uuid);
  select * into m from public.icloud_import_events where id = (r ->> 'eventId')::uuid;
  perform t_ok(r ->> 'result' = 'new' and t.title = 'Standup now' and b.title = 'Standup now' and t.description = 'Agenda' || chr(10) || 'Room 4',
    'I4 a new event becomes an item: its title cleaned (no direction or control characters), its notes kept');
  perform t_ok(t.source_type = 'calendar' and t.google_target = 'calendar' and not t.google_sync_enabled and t.status = 'open'
               and t.domain = 'work' and t.due_date = public.t_today() + 2 and t.due_time = '10:00'
               and b.source_type = 'calendar' and b.category = 'work' and b.task_id = t.id and b.start_time = '10:00'
               and b.duration_minutes = 60 and b.busy and b.end_date is null and b.time_zone = 'Europe/Oslo',
    'I4 …a task and its slot, in its calendar''s category (D6), never a Google Task, open, on its day and time');
  perform t_ok(b.place ->> 'name' = 'Jernbanetorget' and b.url = 'https://example.com/meet' and b.alerts = '{15}' and b.travel_minutes = 15
               and b.show_as = 'busy',
    'I4 …with its place, link, alert, travel time and Show As');
  perform t_ok(m.state = 'linked' and m.entity = 'slot' and m.entity_id = b.id and m.task_id = t.id and m.etag = '"etag-1"' and m.uid = 'EVT-1'
               and m.href = 'https://p42-caldav.icloud.com/1234567/calendars/work-2026/EVT-1.ics' and m.last_ics like 'BEGIN:VCALENDAR%',
    'I4 …mapped on the server (address, UID, version, the object as read)');
  perform t_ok(not exists (select 1 from public.icloud_outbox), 'I4 …and nothing is queued back');
  r := public.t_apply(null, public.t_event('EVT-2', 'work', 3, '{"url": "http://example.com/x", "alerts": [7], "travel": 45, "place": {"name": "x", "evil": 1}}'));
  insert into public.t_keep values ('evt2', r);
  b := public.t_block((r ->> 'entityId')::uuid);
  perform t_ok(b.url is null and b.alerts is null and b.travel_minutes is null and b.place is null,
    'I4 a link, an alert, a travel time or a place the app can''t keep is left out (it stays on the iPhone)');
  r := public.t_apply(null, public.t_event('EVT-1', 'work', 2, jsonb_build_object('title', 'Standup', 'notes', 'Agenda' || chr(10) || 'Room 4',
    'place', '{"name": "Jernbanetorget", "lat": 59.911, "lon": 10.75}'::jsonb, 'url', 'https://example.com/meet', 'alerts', '[15]'::jsonb, 'travel', 15)));
  perform t_ok(r ->> 'result' = 'changed' and r -> 'fields' = '["title"]' and r ->> 'eventId' = (public.t_v('evt1') ->> 'eventId')
               and (select count(*) = 1 from public.icloud_import_events where uid = 'EVT-1'),
    'I4 the same UID read again is the same item (only its changed title applied), never a second one');
end $$;
select t_ok((t_apply(null, t_event('X', 'theirs', 1)) ->> 'result') = 'not_picked'
        and (t_apply(null, t_event('lasci-slot-' || gen_random_uuid() || '@lasciviens.github.io', 'home', 1)) ->> 'result') = 'own'
        and (t_apply(null, t_event('X', 'home', 1, '{"timeZone": "Mars/Olympus"}')) ->> 'why') = 'zone'
        and (t_apply(null, t_event('X', 'home', 400)) ->> 'why') = 'day'
        and (t_apply(null, t_event('X', 'home', 1, '{"time": "25:99"}')) ->> 'why') = 'value'
        and (t_apply(null, t_event('X', 'home', 1, '{"uid": "a\u0001b"}')) ->> 'why') = 'uid'
        and (t_apply(null, t_event('X', 'home', 1), '00000000-0000-0000-0000-000000000003') ->> 'why') = 'account'
        and (t_apply(null, '{"op": "drop table"}') ->> 'why') = 'shape'
        and not exists (select 1 from public.icloud_import_events where uid = 'X'),
  'I4 refused: another account''s calendar, the app''s own event, an unknown zone, a day over a year away, a bad time, a bad UID, a locked-out account, an unknown change');

-- ═══ I5. D1: the first import goes back; a past event arrives done ══════════
do $$
declare r jsonb; t public.tasks;
begin
  r := public.t_apply(null, public.t_event('PAST-1', 'home', -10, '{"time": "18:00", "minutes": 90}'));
  t := public.t_task((r ->> 'taskId')::uuid);
  perform t_ok(t.status = 'done' and t.completed_at = (((public.t_today() - 10) + time '18:00') at time zone 'Europe/Oslo') + interval '90 minutes'
               and t.closed_reason is null,
    'I5 an event whose day passed arrives done, closed at its end (never overdue, never missed)');
  r := public.t_apply(null, public.t_event('PAST-2', 'home', -40, jsonb_build_object('allDay', true, 'endDate', public.t_today() - 38)));
  t := public.t_task((r ->> 'taskId')::uuid);
  perform t_ok(t.status = 'done' and t.completed_at = ((public.t_today() - 37)::timestamp at time zone 'Europe/Oslo') - interval '1 second',
    'I5 …an all-day one over three days, at the last second of its last day');
  insert into public.t_keep values ('past2', r);
  -- D1 is the end instant against now(), never the day (owner-critic, 07.12.2026).
  r := public.t_apply(null, public.t_event('TODAY-1', 'home', 0, '{"allDay": true}'));
  insert into public.t_keep values ('today1', r);
  perform t_ok((public.t_task((r ->> 'taskId')::uuid)).status = 'open', 'I5 an all-day event today stays open (its Oslo day hasn''t ended)');
end $$;
do $$
declare
  r jsonb; t public.tasks;
  v_start timestamp := date_trunc('minute', (now() at time zone 'Europe/Oslo') - interval '61 minutes');
  v_run   timestamp := date_trunc('minute', (now() at time zone 'Europe/Oslo') - interval '30 minutes');
  v_ny    timestamp := date_trunc('minute', (now() at time zone 'America/New_York') - interval '30 minutes');
begin
  r := public.t_apply(null, public.t_event('ENDED-1', 'home', 0, jsonb_build_object('date', v_start::date, 'time', to_char(v_start, 'HH24:MI'), 'minutes', 60)));
  t := public.t_task((r ->> 'taskId')::uuid);
  perform t_ok(t.status = 'done' and t.completed_at = (v_start at time zone 'Europe/Oslo') + interval '60 minutes' and t.closed_reason is null,
    'I5 an hour that ended a minute ago arrives done at its end — the same day, never open until the day rules call it missed');
  r := public.t_apply(null, public.t_event('RUNNING-1', 'home', 0, jsonb_build_object('date', v_run::date, 'time', to_char(v_run, 'HH24:MI'), 'minutes', 120)));
  perform t_ok((public.t_task((r ->> 'taskId')::uuid)).status = 'open' and (public.t_task((r ->> 'taskId')::uuid)).completed_at is null,
    'I5 one still running arrives open');
  -- Its own zone: 30 minutes into a two-hour event in New York is running, whatever the day in Oslo.
  r := public.t_apply(null, public.t_event('RUNNING-NY', 'home', 0, jsonb_build_object('date', v_ny::date, 'time', to_char(v_ny, 'HH24:MI'),
         'minutes', 120, 'timeZone', 'America/New_York')));
  perform t_ok((public.t_task((r ->> 'taskId')::uuid)).status = 'open', 'I5 …its end is read in its own zone');
  r := public.t_apply(null, public.t_event('ENDED-NY', 'home', 0, jsonb_build_object('date', (v_ny - interval '3 hours')::date,
         'time', to_char(v_ny - interval '3 hours', 'HH24:MI'), 'minutes', 60, 'timeZone', 'America/New_York')));
  t := public.t_task((r ->> 'taskId')::uuid);
  perform t_ok(t.status = 'done' and t.completed_at = ((v_ny - interval '3 hours') at time zone 'America/New_York') + interval '60 minutes',
    'I5 …and one over there is done at its own end');
  r := public.t_apply(null, public.t_event('YDAY-1', 'home', -1, '{"allDay": true}'));
  t := public.t_task((r ->> 'taskId')::uuid);
  perform t_ok(t.status = 'done' and t.completed_at = (public.t_today()::timestamp at time zone 'Europe/Oslo') - interval '1 second',
    'I5 an all-day event yesterday is over at Oslo''s midnight: done, at the last second of its day');
  -- Out of the later scenarios' way, as the server's read would (nothing queued back).
  set local app.icloud_readback = 'on';
  delete from public.tasks where id in (select task_id from public.icloud_import_events where uid in ('ENDED-1', 'RUNNING-1', 'RUNNING-NY', 'ENDED-NY', 'YDAY-1'));
  delete from public.time_blocks where id in (select entity_id from public.icloud_import_events where uid in ('ENDED-1', 'RUNNING-1', 'RUNNING-NY', 'ENDED-NY', 'YDAY-1'));
  delete from public.icloud_import_events where uid in ('ENDED-1', 'RUNNING-1', 'RUNNING-NY', 'ENDED-NY', 'YDAY-1');
end $$;

-- ═══ I6. D9: a span over several days ═══════════════════════════════════════
do $$
declare r jsonb; b public.time_blocks;
begin
  r := public.t_apply(null, public.t_event('TRIP', 'home', 5, jsonb_build_object('allDay', true, 'endDate', public.t_today() + 7)));
  insert into public.t_keep values ('trip', r);
  b := public.t_block((r ->> 'entityId')::uuid);
  perform t_ok(b.start_time is null and b.date = public.t_today() + 5 and b.end_date = public.t_today() + 7 and not b.busy and b.show_as = 'free'
               and b.time_zone is null,
    'I6 an all-day event over three days: one item, its last day kept (end_date)');
  r := public.t_apply(null, public.t_event('CONF', 'home', 9, '{"time": "18:00", "minutes": 2520}'));
  insert into public.t_keep values ('conf', r);
  b := public.t_block((r ->> 'entityId')::uuid);
  perform t_ok(b.start_time = '18:00' and b.duration_minutes = 2520 and b.end_date = public.t_today() + 11,
    'I6 a timed event from 18:00 for 42 hours: its length kept, its last day derived');
  r := public.t_apply(null, public.t_event('LATE', 'home', 9, '{"time": "22:00", "minutes": 1560}'));
  b := public.t_block((r ->> 'entityId')::uuid);
  perform t_ok(b.end_date = public.t_today() + 10, 'I6 …one ending at midnight covers up to the day before');
  r := public.t_apply(null, public.t_event('NIGHT', 'home', 9, '{"time": "22:00", "minutes": 180}'));
  b := public.t_block((r ->> 'entityId')::uuid);
  perform t_ok(b.end_date is null and b.duration_minutes = 180, 'I6 …one crossing midnight within 24 hours stays a one-day item (080)');
  perform t_ok((public.t_apply(null, public.t_event('LONG', 'home', 9, '{"minutes": 600000}')) ->> 'why') = 'length'
               and (public.t_apply(null, public.t_event('LONG', 'home', 9, jsonb_build_object('allDay', true, 'endDate', public.t_today() + 400))) ->> 'why') = 'length',
    'I6 refused: longer than a year');
end $$;
select t_ok(t_refused($q$update public.time_blocks set end_date = date + 2, start_time = null where id = 'b0000000-0000-0000-0000-000000000001'$q$) = '23514'
        and t_refused($q$update public.time_blocks set duration_minutes = 2000 where id = 'b0000000-0000-0000-0000-000000000001'$q$) = '23514'
        and t_refused(format($q$update public.time_blocks set end_date = date - 1 where id = %L$q$, t_id('trip', 'entityId'))) = '23514'
        and t_refused(format($q$update public.time_blocks set end_date = date + 367 where id = %L$q$, t_id('trip', 'entityId'))) = '23514'
        and t_refused(format($q$update public.time_blocks set duration_minutes = 600000 where id = %L$q$, t_id('conf', 'entityId'))) = '23514',
  'I6 refused for every writer: a span on an app item, over 24 hours on an app item, an end before the start, over a year');
select t_ok((select end_date is null and duration_minutes = 1440 and start_time = '10:00' from public.time_blocks where id = 'b0000000-0000-0000-0000-000000000002'),
  'I6 an old slot labelled calendar (no mapping) keeps its one day');
-- Any writer moving the day keeps an all-day span's length; a timed span's last day follows its start.
do $$
declare b public.time_blocks;
begin
  set local app.icloud_readback = 'on';
  update public.time_blocks set date = date + 1 where id = public.t_id('trip', 'entityId');
  b := public.t_block(public.t_id('trip', 'entityId'));
  perform t_ok(b.date = public.t_today() + 6 and b.end_date = public.t_today() + 8, 'I6 moving an all-day span''s start keeps its length');
  update public.time_blocks set date = date - 1, end_date = public.t_today() + 7 where id = public.t_id('trip', 'entityId');
  update public.time_blocks set start_time = '00:00' where id = public.t_id('conf', 'entityId');
  b := public.t_block(public.t_id('conf', 'entityId'));
  perform t_ok(b.end_date = public.t_today() + 10, 'I6 a timed span''s last day follows its start');
  update public.time_blocks set start_time = '18:00' where id = public.t_id('conf', 'entityId');
end $$;

-- ═══ I7. The app's edits: their fields queued, never an area copy ═══════════
set role authenticated;
reset test.uid;
do $$
declare r jsonb := public.t_v('evt1'); s jsonb; o public.icloud_outbox;
  base jsonb := jsonb_build_object('taskId', r ->> 'taskId', 'blockId', r ->> 'entityId', 'domain', 'work', 'priority', 'medium',
    'google', 'calendar', 'date', public.t_today() + 2, 'time', '10:00', 'durationMinutes', 60, 'notes', 'Agenda' || chr(10) || 'Room 4',
    'today', public.t_today());
begin
  s := public.app_save_item(base || '{"title": "Standup moved"}');
  o := public.t_outbox('slot', (r ->> 'entityId')::uuid);
  perform t_ok(o.import_fields = '{title}' and o.area is null and o.changed_at is not null,
    'I7 a title changed in the item screen queues only {title}, as an iPhone event (no area)');
  s := public.app_save_item(base || jsonb_build_object('title', 'Standup moved', 'time', '11:30', 'durationMinutes', 45, 'place', null));
  o := public.t_outbox('slot', (r ->> 'entityId')::uuid);
  perform t_ok(o.import_fields = '{place,time,title}', 'I7 …then the time and the place: merged {place, time, title}');
  update public.tasks set status = 'done', priority = 'high', labels = '{gym}' where id = (r ->> 'taskId')::uuid;
  update public.time_blocks set category = 'daily', color = 'blue' where id = (r ->> 'entityId')::uuid;
  perform t_ok((public.t_outbox('slot', (r ->> 'entityId')::uuid)).import_fields = '{place,time,title}',
    'I7 a tick, the priority, labels and the category stay in the app (D7): nothing more to send');
  update public.tasks set status = 'open' where id = (r ->> 'taskId')::uuid;
  update public.tasks set description = 'Room 5' where id = (r ->> 'taskId')::uuid;
  perform t_ok((public.t_outbox('slot', (r ->> 'entityId')::uuid)).import_fields = '{notes,place,time,title}', 'I7 the notes are the event''s DESCRIPTION');
  update public.time_blocks set date = date + 1 where id = 'b0000000-0000-0000-0000-000000000001';
  perform t_ok((public.t_outbox('slot', 'b0000000-0000-0000-0000-000000000001')).id is not null
               and (public.t_outbox('slot', 'b0000000-0000-0000-0000-000000000001')).import_fields is null,
    'I7 the app''s own item beside it still goes to its area calendar (the area writer''s row)');
end $$;
reset role;
set test.uid = 'none';
select t_ok(not exists (select 1 from public.icloud_outbox o join public.icloud_import_events e on e.entity = o.entity and e.entity_id = o.entity_id
                         where o.import_fields is null),
  'I7 no iPhone event ever has an area writer''s row');
update public.calendar_prefs set prefs = jsonb_set(prefs, '{areas,personal,emoji}', '"🏠"') where user_id = '00000000-0000-0000-0000-000000000001';
select t_ok(not exists (select 1 from public.icloud_outbox o join public.icloud_import_events e on e.entity = o.entity and e.entity_id = o.entity_id
                         where o.import_fields is null),
  'I7 a settings change re-sends area events only (an iPhone event has no area)');

-- ═══ I8. Guards for every writer ════════════════════════════════════════════
set role authenticated;
reset test.uid;
select t_ok(t_refused(format('update public.tasks set google_sync_enabled = true where id = %L', t_id('evt1', 'taskId'))) = 'IT023'
        and t_refused(format($q$update public.tasks set google_target = 'tasks' where id = %L$q$, t_id('evt1', 'taskId'))) = 'IT023'
        and t_refused(format($q$select public.app_save_item(jsonb_build_object('taskId', %L, 'blockId', %L, 'title', 'Standup moved', 'date', current_date + 2, 'time', '11:30', 'durationMinutes', 45, 'google', 'both', 'today', current_date))$q$,
                             t_id('evt1', 'taskId'), t_id('evt1', 'entityId'))) = 'IT023',
  'I8 an iPhone event never becomes a Google Task (a direct write, the item save)');
select t_ok(t_refused(format('delete from public.time_blocks where id = %L', t_id('evt1', 'entityId'))) = 'IT024'
        and t_refused(format($q$select public.app_item_drop_block(%L)$q$, t_id('evt1', 'entityId'))) in ('IT024', 'done')
        and exists (select 1 from public.time_blocks where id = t_id('evt1', 'entityId'))
        and t_refused(format($q$select public.app_save_item(jsonb_build_object('taskId', %L, 'blockId', %L, 'title', 'Trip', 'date', current_date + 5, 'google', 'none', 'today', current_date))$q$,
                             t_id('trip', 'taskId'), t_id('trip', 'entityId'))) in ('IT023', 'IT024'),
  'I8 its slot never goes while its item stays (its day is the event)');
reset role;
set test.uid = 'none';
do $$ begin insert into public.t_keep values ('ro1', public.t_apply(null, public.t_event('RO-1', 'ro', 4, '{"title": "Match"}'))); end $$;
set role authenticated;
reset test.uid;
select t_ok(t_refused(format($q$update public.tasks set title = 'Mine now' where id = %L$q$, t_id('ro1', 'taskId'))) = 'IT021'
        and t_refused(format($q$update public.time_blocks set start_time = '12:00' where id = %L$q$, t_id('ro1', 'entityId'))) = 'IT021'
        and t_refused(format($q$select public.app_delete_rows('tasks', array[%L])$q$, t_id('ro1', 'taskId'))) = 'IT021',
  'I8 a read-only shared calendar''s event can''t be changed or deleted in the app (D10)');
select t_ok(t_refused(format($q$update public.tasks set status = 'done', priority = 'high' where id = %L$q$, t_id('ro1', 'taskId'))) = 'done'
        and t_refused(format($q$update public.time_blocks set category = 'football' where id = %L$q$, t_id('ro1', 'entityId'))) = 'done'
        and (t_outbox('slot', t_id('ro1', 'entityId'))).id is null,
  'I8 …its tick and category are the app''s own, and send nothing');
reset role;
set test.uid = 'none';

-- ═══ I9. D3: the newer side wins, field by field; a delete beats an edit ════
do $$
declare r jsonb := public.t_v('evt1'); x jsonb; b public.time_blocks; t public.tasks; v_req timestamptz;
begin
  -- Waiting from I7: the app's title, time, place and notes. An iPhone change made an hour before them.
  v_req := (public.t_outbox('slot', (r ->> 'entityId')::uuid)).requested_at;
  x := public.t_apply((r ->> 'eventId')::uuid, public.t_event('EVT-1', 'work', 2, jsonb_build_object('title', 'iPhone title', 'time', '09:00',
         'url', 'https://example.com/iphone', 'lastModified', now() - interval '1 hour')));
  b := public.t_block((r ->> 'entityId')::uuid);
  t := public.t_task((r ->> 'taskId')::uuid);
  perform t_ok(x ->> 'result' = 'changed' and t.title = 'Standup moved' and b.start_time = '11:30' and b.url = 'https://example.com/iphone',
    'I9 an older iPhone change: the app''s waiting title and time win; its link (not changed in the app) is taken');
  perform t_ok((public.t_outbox('slot', b.id)).import_fields = '{notes,place,time,title}' and (public.t_outbox('slot', b.id)).requested_at = v_req,
    'I9 …the app''s change still waits to be sent, and what was applied is not queued back');
  x := public.t_apply((r ->> 'eventId')::uuid, public.t_event('EVT-1', 'work', 2, jsonb_build_object('title', 'iPhone title', 'time', '09:00',
         'url', 'https://example.com/iphone', 'lastModified', now() + interval '2 days')));
  b := public.t_block((r ->> 'entityId')::uuid);
  t := public.t_task((r ->> 'taskId')::uuid);
  perform t_ok(t.title = 'iPhone title' and b.title = 'iPhone title' and b.start_time = '09:00' and b.duration_minutes = 60,
    'I9 a newer iPhone change wins (a stamp in the future counts as now)');
end $$;
-- A delete in the app beats an edit on the iPhone: nothing comes back while the delete waits.
set role authenticated;
reset test.uid;
do $$ begin perform public.t_ok(public.app_delete_rows('tasks', array[public.t_id('evt2', 'taskId')::text]) is not null, 'I9 setup: the app deletes an event'); end $$;
reset role;
set test.uid = 'none';
select t_ok((t_outbox('slot', t_id('evt2', 'entityId'))).import_fields = '{delete}'
        and (t_apply(t_id('evt2', 'eventId'), t_event('EVT-2', 'work', 3, '{"title": "Edited on the iPhone"}')) ->> 'result') = 'pending_delete'
        and not exists (select 1 from public.tasks where title = 'Edited on the iPhone'),
  'I9 an app delete waits as {delete}; an iPhone edit of it meanwhile brings nothing back');

-- ═══ I10. Deleted on the iPhone ═════════════════════════════════════════════
do $$ begin insert into public.t_keep values ('gone1', public.t_apply(null, public.t_event('GONE-1', 'home', 6, '{"title": "Dentist"}'))); end $$;
do $$
declare r jsonb := public.t_v('gone1'); x jsonb; v_slot uuid; v_task uuid;
begin
  v_slot := (r ->> 'entityId')::uuid; v_task := (r ->> 'taskId')::uuid;
  perform public.icloud_import_enqueue('00000000-0000-0000-0000-000000000001', 'slot', v_slot, '{title}');
  x := public.t_apply((r ->> 'eventId')::uuid, '{"op": "deleted"}');
  perform t_ok(x ->> 'result' = 'deleted' and not exists (select 1 from public.tasks where id = v_task)
               and not exists (select 1 from public.time_blocks where id = v_slot) and (public.t_outbox('slot', v_slot)).id is null,
    'I10 a future event deleted on the iPhone deletes its item (a delete beats the app''s waiting edit)');
  perform t_ok(exists (select 1 from public.audit_logs a where a.table_name = 'tasks' and a.operation = 'DELETE' and a.row_id = v_task::text
                         and a.old_data ->> 'title' = 'Dentist' and a.old_data ->> 'due_date' = (public.t_today() + 6)::text and a.actor = 'service')
               and exists (select 1 from public.audit_logs a where a.table_name = 'time_blocks' and a.operation = 'DELETE' and a.row_id = v_slot::text
                         and a.old_data ->> 'date' = (public.t_today() + 6)::text),
    'I10 …logged: Activity shows the delete with its title and day (D3)');
  perform t_ok((select state = 'deleted' and deleted_by = 'iphone' and deleted_at is not null and last_ics is not null
                  from public.icloud_import_events where id = (r ->> 'eventId')::uuid),
    'I10 …the mapping keeps the object for 30 days (Undo)');
  x := public.t_apply(public.t_id('past2', 'eventId'), '{"op": "deleted"}');
  perform t_ok(x ->> 'result' = 'released' and exists (select 1 from public.tasks where id = public.t_id('past2', 'taskId'))
               and (select state = 'released' from public.icloud_import_events where id = public.t_id('past2', 'eventId')),
    'I10 a past event deleted on the iPhone lets go: its item stays, as the record it is');
  perform t_ok((public.t_apply(public.t_id('past2', 'eventId'), '{"op": "deleted"}') ->> 'result') = 'not_ours',
    'I10 …and is never applied twice');
end $$;
-- Activity's Undo of the iPhone's delete puts the item back and asks for the event back (its object is kept).
do $$
declare tx bigint; p jsonb;
begin
  select a.tx_id into tx from public.audit_logs a where a.table_name = 'tasks' and a.operation = 'DELETE' and a.row_id = public.t_id('gone1', 'taskId')::text;
  set local test.uid = '00000000-0000-0000-0000-000000000001';
  p := public.app_undo_transaction(tx);
  p := public.app_undo_transaction(tx, true, p ->> 'confirm');
  perform t_ok(p ->> 'error' is null and exists (select 1 from public.tasks where id = public.t_id('gone1', 'taskId'))
               and (public.t_outbox('slot', public.t_id('gone1', 'entityId'))).import_fields = '{restore}',
    'I10 Activity''s Undo of it brings the item back and queues {restore} (' || coalesce(p ->> 'error', 'ok') || ')');
end $$;

-- ═══ I11. A delete in the app and its Undo ══════════════════════════════════
set role authenticated;
reset test.uid;
do $$
declare r jsonb := public.t_v('evt1'); d jsonb;
begin
  d := public.app_delete_rows('tasks', array[r ->> 'taskId']);
  perform t_ok((public.t_outbox('slot', (r ->> 'entityId')::uuid)).import_fields @> '{delete}', 'I11 deleting an iPhone event in the app queues {delete}');
  perform public.app_restore_rows(d);
  perform t_ok(exists (select 1 from public.tasks where id = (r ->> 'taskId')::uuid)
               and (public.t_outbox('slot', (r ->> 'entityId')::uuid)).import_fields = '{notes,place,time,title}',
    'I11 Undo before it was sent takes the delete back (the waiting edit stays), never an area copy');
  d := public.app_delete_rows('tasks', array[r ->> 'taskId']);
  insert into public.t_keep values ('evt1_snap', d);
end $$;
reset role;
set test.uid = 'none';
-- The drain sent the DELETE (icloud-calendar marks the mapping and takes the row).
update public.icloud_import_events set state = 'deleted', deleted_by = 'app', deleted_at = now() where id = t_id('evt1', 'eventId');
delete from public.icloud_outbox where entity_id = t_id('evt1', 'entityId');
select t_ok(public.icloud_import_delete_room('00000000-0000-0000-0000-000000000001') = 19
        and public.icloud_import_delete_room('00000000-0000-0000-0000-000000000002') = 20,
  'I11 the hour''s room for deletes: 20 less the deletes sent, per account');
set role authenticated;
reset test.uid;
do $$ begin perform public.app_restore_rows(public.t_v('evt1_snap')); end $$;
reset role;
set test.uid = 'none';
select t_ok((t_outbox('slot', t_id('evt1', 'entityId'))).import_fields = '{restore}'
        and exists (select 1 from public.time_blocks where id = t_id('evt1', 'entityId')),
  'I11 Undo after it was sent queues {restore}: the event is put back from the kept object');
-- A raw insert reusing the old ids restores nothing (only Undo's two doors do), and is never an area copy.
delete from public.icloud_outbox where entity_id = t_id('evt1', 'entityId');
set role authenticated;
reset test.uid;
do $$ begin perform public.app_delete_rows('tasks', array[public.t_id('evt1', 'taskId')::text]); end $$;
insert into public.tasks (id, title, source_type, google_target) values (t_id('evt1', 'taskId'), 'Forged', 'calendar', 'calendar');
insert into public.time_blocks (id, date, title, task_id, source_type) values (t_id('evt1', 'entityId'), current_date + 1, 'Forged', t_id('evt1', 'taskId'), 'calendar');
reset role;
set test.uid = 'none';
select t_ok((t_outbox('slot', t_id('evt1', 'entityId'))).id is null,
  'I11 a raw insert reusing an old id queues nothing — no restore, no area copy');
-- After the 30 days nothing is restored (the object is gone).
set role authenticated;
reset test.uid;
do $$ declare d jsonb; begin d := public.app_delete_rows('tasks', array[public.t_id('evt1', 'taskId')::text]); update public.t_keep set v = d where k = 'evt1_snap'; end $$;
reset role;
set test.uid = 'none';
update public.icloud_import_events set deleted_at = now() - interval '31 days' where id = t_id('evt1', 'eventId');
select public.icloud_import_day_rules('00000000-0000-0000-0000-000000000001', t_today());
set role authenticated;
reset test.uid;
do $$ begin perform public.app_restore_rows(public.t_v('evt1_snap')); end $$;
reset role;
set test.uid = 'none';
select t_ok((t_outbox('slot', t_id('evt1', 'entityId'))).id is null
        and (select last_ics is null from public.icloud_import_events where id = t_id('evt1', 'eventId')),
  'I11 after 30 days the copy is gone and Undo brings back the item only');

-- ═══ I12. D11: an event with invitees, changed only after the owner's Send ══
do $$
declare r jsonb;
begin
  r := public.t_apply(null, public.t_event('INV-1', 'family', 8, '{"title": "Dinner", "invitees": 3}'));
  insert into public.t_keep values ('inv', r);
  perform t_ok((select invited and invitees = 3 from public.icloud_import_events where id = (r ->> 'eventId')::uuid),
    'I12 an event with invitees comes in, editable (D11)');
end $$;
set role authenticated;
reset test.uid;
update public.tasks set title = 'Dinner at 8' where id = t_id('inv', 'taskId');
select t_ok((select invitees = 3 and confirm_needed and shared and not read_only and not hidden and calendar_name = 'Family'
               from public.app_icloud_import_marks() where entity_id = t_id('inv', 'entityId')),
  'I12 its change waits for the owner''s Send (marks: 3 invitees, Send needed, a shared calendar)');
-- D11 names the change shown (guardian review, 07.12.2026): the mark carries the queue row waiting, and the Send hands
-- its requested_at back as p_seen.
select t_ok((select waiting_entity = 'slot' and waiting_id = t_id('inv', 'entityId')
                    and waiting_requested_at = (t_outbox('slot', t_id('inv', 'entityId'))).requested_at
               from public.app_icloud_import_marks() where entity_id = t_id('inv', 'entityId'))
        and (select waiting_entity is null and waiting_id is null and waiting_requested_at is null and not confirm_needed
               from public.app_icloud_import_marks() where entity_id = t_id('trip', 'entityId')),
  'I12 the mark names the queue row waiting and the change it holds (its requested_at); none when nothing waits');
insert into public.t_keep select 'inv_seen', to_jsonb(waiting_requested_at) from public.app_icloud_import_marks() where entity_id = t_id('inv', 'entityId');
-- A newer change merges into the row after the question was shown.
update public.tasks set description = 'Bring dessert' where id = t_id('inv', 'taskId');
select t_ok(app_icloud_import_confirm('slot', t_id('inv', 'entityId'), true, (t_v('inv_seen') #>> '{}')::timestamptz) = 'changed'
        and app_icloud_import_confirm('slot', t_id('inv', 'entityId'), false, (t_v('inv_seen') #>> '{}')::timestamptz) = 'changed'
        and (select confirm_needed and waiting_requested_at > (t_v('inv_seen') #>> '{}')::timestamptz
               from public.app_icloud_import_marks() where entity_id = t_id('inv', 'entityId')),
  'I12 a Send or Don''t send for a change no longer the one waiting answers "changed"…');
reset role;
set test.uid = 'none';
select t_ok((select invitees_ok_at is null and import_fields = '{notes,title}' from public.icloud_outbox where entity_id = t_id('inv', 'entityId')),
  'I12 …and sets nothing: the row waits, both changes in it, no Send');
set role authenticated;
reset test.uid;
select t_ok(app_icloud_import_confirm('slot', t_id('inv', 'entityId'), true,
              (select waiting_requested_at from public.app_icloud_import_marks() where entity_id = t_id('inv', 'entityId'))) = 'confirmed',
  'I12 Send for the change shown confirms it');
select t_ok(not (select confirm_needed or waiting_id is not null from public.app_icloud_import_marks() where entity_id = t_id('inv', 'entityId')),
  'I12 …and nothing waits for a Send');
reset role;
set test.uid = 'none';
select t_ok((select next_try_at <= now() and last_error is null and invitees_ok_at = requested_at
               from public.icloud_outbox where entity_id = t_id('inv', 'entityId')),
  'I12 a Send makes the row due now: the next drain sends it');
-- The drain read the row before the Send landed and parks it for 7 days after: a confirmed row is never parked.
update public.icloud_outbox set next_try_at = now() + interval '7 days', last_error = 'Waiting for your Send'
 where entity_id = t_id('inv', 'entityId') and requested_at = (select requested_at from public.icloud_outbox where entity_id = t_id('inv', 'entityId'));
select t_ok((select next_try_at <= now() and last_error is null from public.icloud_outbox where entity_id = t_id('inv', 'entityId')),
  'I12 …a drain that read it before the Send can''t park it for a week afterwards');
update public.icloud_outbox set attempts = attempts + 1, next_try_at = now() + interval '2 minutes', last_error = 'iCloud answered 503'
 where entity_id = t_id('inv', 'entityId');
select t_ok((select next_try_at > now() + interval '1 minute' and last_error = 'iCloud answered 503' from public.icloud_outbox where entity_id = t_id('inv', 'entityId')),
  'I12 …while a failed try keeps its retry time');
update public.icloud_outbox set attempts = 0, next_try_at = now(), last_error = null where entity_id = t_id('inv', 'entityId');
set role authenticated;
reset test.uid;
update public.time_blocks set start_time = '20:00' where id = t_id('inv', 'entityId');
select t_ok((select confirm_needed from public.app_icloud_import_marks() where entity_id = t_id('inv', 'entityId')),
  'I12 …a later change needs a new Send');
reset role;
set test.uid = 'none';
update public.icloud_outbox set next_try_at = now() + interval '7 days', last_error = 'Waiting for your Send' where entity_id = t_id('inv', 'entityId');
select t_ok((select next_try_at > now() + interval '6 days' and last_error = 'Waiting for your Send' from public.icloud_outbox where entity_id = t_id('inv', 'entityId')),
  'I12 a change with no Send for it is parked as the drain says');
set role authenticated;
reset test.uid;
select t_ok(app_icloud_import_confirm('slot', t_id('inv', 'entityId'), false,
              (select waiting_requested_at from public.app_icloud_import_marks() where entity_id = t_id('inv', 'entityId'))) = 'dropped',
  'I12 Don''t send for the change shown drops it');
reset role;
set test.uid = 'none';
select t_ok((t_outbox('slot', t_id('inv', 'entityId'))).id is null
        and (select refresh from public.icloud_import_events where id = t_id('inv', 'eventId')),
  'I12 …and the event is read again as the iPhone has it');
set role authenticated;
reset test.uid;
select t_ok(app_icloud_import_confirm('slot', t_id('inv', 'entityId'), true, now()) = 'nothing'
        and t_refused($q$select public.app_icloud_import_confirm('workout', gen_random_uuid(), true, now())$q$) = '22023'
        and t_refused($q$select public.app_icloud_import_confirm('slot', null, true, now())$q$) = '22023',
  'I12 nothing waiting answers nothing; an unknown kind or no id is refused');
update public.tasks set title = 'Trip north' where id = t_id('trip', 'taskId');
-- p_seen is required (guardian review, 08.12.2026): no call answers for "whatever waits now", even with a row waiting.
select t_ok(t_refused($q$select public.app_icloud_import_confirm('slot', t_id('trip', 'entityId'), true, null)$q$) = '22023'
        and t_refused($q$select public.app_icloud_import_confirm('slot', t_id('trip', 'entityId'), false, null)$q$) = '22023'
        and t_refused($q$select public.app_icloud_import_confirm('slot', t_id('trip', 'entityId'), true)$q$) = '42883',
  'I12 a Send or Don''t send without the change shown (a null p_seen, or the old 3-argument call) is refused');
select t_ok(app_icloud_import_confirm('slot', t_id('trip', 'entityId'), true, (t_outbox('slot', t_id('trip', 'entityId'))).requested_at) = 'not_needed',
  'I12 an event without invitees needs no Send');
reset role;
set test.uid = '00000000-0000-0000-0000-000000000002';
set role authenticated;
select t_ok(app_icloud_import_confirm('slot', t_id('trip', 'entityId'), true, now()) = 'nothing'
        and (select count(*) = 0 from public.app_icloud_import_marks()),
  'I12 another account confirms nothing of the owner''s and sees none of their marks');
reset role;
set test.uid = 'none';

-- ═══ I13. Held deletes: Send or Keep ════════════════════════════════════════
do $$ begin
  insert into public.t_keep values ('hold1', public.t_apply(null, public.t_event('HOLD-1', 'home', 12))),
                                   ('hold2', public.t_apply(null, public.t_event('HOLD-2', 'home', 13)));
end $$;
set role authenticated;
reset test.uid;
do $$ begin perform public.app_delete_rows('tasks', array[public.t_id('hold1', 'taskId')::text, public.t_id('hold2', 'taskId')::text]); end $$;
reset role;
set test.uid = 'none';
-- The drain held them (past the hour's 20).
update public.icloud_outbox set held_at = now() where entity_id in (t_id('hold1', 'entityId'), t_id('hold2', 'entityId'));
select t_ok(public.icloud_import_release_held('00000000-0000-0000-0000-000000000002', true) = 0
        and public.icloud_import_release_held('00000000-0000-0000-0000-000000000001', true) = 2,
  'I13 Send releases the owner''s held deletes (another account''s call releases nothing)');
select t_ok((select bool_and(held_at is null and held_released) from public.icloud_outbox where entity_id in (t_id('hold1', 'entityId'), t_id('hold2', 'entityId'))),
  'I13 …past the hour''s 20');
update public.icloud_outbox set held_at = now(), held_released = false where entity_id in (t_id('hold1', 'entityId'), t_id('hold2', 'entityId'));
select t_ok(public.icloud_import_release_held('00000000-0000-0000-0000-000000000001', false) = 2, 'I13 Keep drops them');
select t_ok((t_outbox('slot', t_id('hold1', 'entityId'))).id is null
        and (select bool_and(refresh) from public.icloud_import_events where id in (t_id('hold1', 'eventId'), t_id('hold2', 'eventId'))),
  'I13 …and asks for the events again');
select t_ok((t_apply(t_id('hold1', 'eventId'), t_event('HOLD-1', 'home', 12)) ->> 'result') = 'recreated', 'I13 the next read recreates it');
select t_ok(exists (select 1 from public.icloud_import_events e join public.tasks t on t.id = e.task_id where e.id = t_id('hold1', 'eventId') and e.state = 'linked')
        and not exists (select 1 from public.icloud_outbox o join public.icloud_import_events e on e.entity_id = o.entity_id where e.id = t_id('hold1', 'eventId')),
  'I13 …as an item of the app again (nothing queued back)');

-- ═══ I14. Repeating events: asked, accepted, declined ═══════════════════════
do $$
declare r jsonb; s jsonb; p public.schedule_blocks; v_href text;
begin
  v_href := (select href from public.icloud_import_calendars where id = public.t_id('home', 'id'));
  r := public.t_apply(null, jsonb_build_object('op', 'series', 'calendarId', public.t_id('home', 'id'), 'uid', 'GYM', 'href', v_href || 'GYM.ics',
         'summary', 'Gym' || chr(8238), 'rule', jsonb_build_object('repeat_kind', 'weekly', 'days_of_week', '[0,1,2,3,4,5,6]'::jsonb, 'effective_from', public.t_today() - 30)));
  insert into public.t_keep values ('gym', r);
  perform t_ok(r ->> 'result' = 'new' and r ->> 'state' = 'asked'
               and (select summary = 'Gym' from public.icloud_import_series where id = (r ->> 'seriesId')::uuid)
               and not exists (select 1 from public.schedule_blocks where title like 'Gym%'),
    'I14 a new repeating object is asked about, never imported by itself (its summary cleaned)');
  r := public.t_apply(null, jsonb_build_object('op', 'series', 'calendarId', public.t_id('home', 'id'), 'uid', 'GYM', 'href', v_href || 'GYM.ics',
         'summary', 'Gym', 'rule', jsonb_build_object('repeat_kind', 'weekly', 'days_of_week', '[0,1,2,3,4,5,6]'::jsonb, 'effective_from', public.t_today() - 30)));
  perform t_ok(r ->> 'result' = 'known' and r ->> 'seriesId' = public.t_v('gym') ->> 'seriesId', 'I14 …once (seen again it is known)');
  r := public.t_apply(null, jsonb_build_object('op', 'series', 'calendarId', public.t_id('home', 'id'), 'uid', 'TUE2', 'href', v_href || 'TUE2.ics',
         'summary', 'Board', 'rule', null, 'unsupported', 'nth-weekday'));
  insert into public.t_keep values ('tue2', r);
  perform t_ok(r ->> 'state' = 'unsupported'
               and (select unsupported = 'nth-weekday' and rule is null from public.icloud_import_series where id = (r ->> 'seriesId')::uuid),
    'I14 one the app can''t follow is unsupported, with its reason');
  r := public.t_apply(null, jsonb_build_object('op', 'series', 'calendarId', public.t_id('home', 'id'), 'uid', 'M30', 'href', v_href || 'M30.ics',
         'summary', 'Rent', 'rule', jsonb_build_object('repeat_kind', 'monthly', 'days_of_week', '[]'::jsonb, 'effective_from', '2026-01-30'), 'unsupported', 'hack'));
  perform t_ok((select state = 'unsupported' and unsupported = 'other' from public.icloud_import_series where id = (r ->> 'seriesId')::uuid),
    'I14 a rule outside the allow-list (a day after the 28th) or a reason outside the list: unsupported, "other"');
  perform t_ok(public.icloud_import_rule_ok(jsonb_build_object('repeat_kind', 'interval', 'repeat_interval', 2, 'repeat_unit', 'week', 'days_of_week', '[1,3]'::jsonb, 'effective_from', '2026-01-05', 'repeat_count', 10))
               and public.icloud_import_rule_ok(jsonb_build_object('repeat_kind', 'interval', 'repeat_interval', 12, 'repeat_unit', 'month', 'days_of_week', '[]'::jsonb, 'effective_from', '2026-01-05'))
               and public.icloud_import_rule_ok(jsonb_build_object('repeat_kind', 'interval', 'repeat_interval', 3, 'repeat_unit', 'day', 'days_of_week', '[]'::jsonb, 'effective_from', '2026-01-05', 'repeat_until', '2026-06-01'))
               and not public.icloud_import_rule_ok(jsonb_build_object('repeat_kind', 'weekly', 'days_of_week', '[1,1]'::jsonb, 'effective_from', '2026-01-05'))
               and not public.icloud_import_rule_ok(jsonb_build_object('repeat_kind', 'weekly', 'days_of_week', '[1]'::jsonb, 'effective_from', '2026-01-05', 'repeat_count', 5, 'repeat_until', '2026-03-01'))
               and not public.icloud_import_rule_ok(jsonb_build_object('repeat_kind', 'interval', 'repeat_interval', 100, 'repeat_unit', 'day', 'days_of_week', '[]'::jsonb, 'effective_from', '2026-01-05'))
               and not public.icloud_import_rule_ok(jsonb_build_object('repeat_kind', 'weekly', 'days_of_week', '[1]'::jsonb, 'effective_from', '2026-01-05', 'repeat_count', 1000))
               and not public.icloud_import_rule_ok(jsonb_build_object('repeat_kind', 'weekly', 'days_of_week', '[1]'::jsonb, 'effective_from', '2026-01-05', 'rrule', 'FREQ=WEEKLY'))
               and not public.icloud_import_rule_ok(jsonb_build_object('repeat_kind', 'weekly', 'days_of_week', '[7]'::jsonb, 'effective_from', '2026-01-05'))
               and not public.icloud_import_rule_ok(jsonb_build_object('repeat_kind', 'weekly', 'days_of_week', '[1]'::jsonb, 'effective_from', '2026-01-05', 'repeat_until', '2025-01-01'))
               and not public.icloud_import_rule_ok(jsonb_build_object('repeat_kind', 'dates', 'days_of_week', '[]'::jsonb, 'effective_from', '2026-01-05')),
    'I14 the mapped rules: every 2 weeks, yearly as 12 months, every 3 days; refused: a day twice, count and until, over 99, over 999, an unknown key, a weekday 7, an end before the start, picked dates');
  -- P2's ImportRule exactly as mapImportRrule gives it (its nulls included) is the shape kept; the sheet's camelCase
  -- RepeatInput is not. 221's words read the same shape (when 221 is loaded).
  perform t_ok(public.icloud_import_rule_ok('{"repeat_kind":"weekly","days_of_week":[1,3],"repeat_interval":null,"repeat_unit":null,"effective_from":"2026-12-07","repeat_until":null,"repeat_count":10}')
               and public.icloud_import_rule_ok('{"repeat_kind":"interval","days_of_week":[],"repeat_interval":12,"repeat_unit":"month","effective_from":"2027-03-14","repeat_until":null,"repeat_count":null}')
               and not public.icloud_import_rule_ok('{"kind":"weekly","daysOfWeek":[1],"startsOn":"2026-12-07"}'),
    'I14 the rule kept is P2''s ImportRule (the schedule_blocks columns; a null reads as left out), never the sheet''s shape');
  if to_regprocedure('public.icloud_import_rule_words(jsonb)') is not null then
    perform t_ok(public.icloud_import_rule_words('{"repeat_kind":"weekly","days_of_week":[1,3],"repeat_interval":null,"repeat_unit":null,"effective_from":"2026-12-07","repeat_until":null,"repeat_count":10}')
                   = 'Every week on Mon and Wed · 10 times'
                 and public.icloud_import_rule_words('{"repeat_kind":"interval","days_of_week":[],"repeat_interval":12,"repeat_unit":"month","effective_from":"2027-03-14","repeat_until":null,"repeat_count":null}')
                   = 'Every 12 months on the 14th',
      'I14 221''s rule in words reads the rule 220 keeps');
  end if;
  -- Decline is remembered; Ask again asks.
  s := public.t_apply(public.t_id('tue2', 'seriesId'), '{"op": "answer", "answer": "accept"}');
  perform t_ok(s ->> 'result' = 'not_asked', 'I14 an unsupported one can only be declined');
  s := public.t_apply(public.t_id('tue2', 'seriesId'), '{"op": "answer", "answer": "decline"}');
  r := public.t_apply(null, jsonb_build_object('op', 'series', 'calendarId', public.t_id('home', 'id'), 'uid', 'TUE2', 'href', v_href || 'TUE2.ics',
         'summary', 'Board', 'rule', jsonb_build_object('repeat_kind', 'weekly', 'days_of_week', '[2]'::jsonb, 'effective_from', '2026-01-06')));
  perform t_ok(s ->> 'result' = 'declined' and r ->> 'state' = 'declined', 'I14 Decline is remembered: seen again, never asked again');
  s := public.t_apply(public.t_id('tue2', 'seriesId'), '{"op": "answer", "answer": "ask"}');
  perform t_ok(s ->> 'state' = 'asked', 'I14 …until Ask again');
  perform t_ok((public.t_apply(public.t_id('tue2', 'seriesId'), '{"op": "answer", "answer": "accept"}', '00000000-0000-0000-0000-000000000002') ->> 'result') = 'not_ours',
    'I14 another account can''t answer it');
  -- Accept: a repeat from the mapped rule, today's day a task (156), its exceptions from today on.
  s := public.t_apply(public.t_id('gym', 'seriesId'), jsonb_build_object('op', 'answer', 'answer', 'accept',
         'rule', jsonb_build_object('repeat_kind', 'weekly', 'days_of_week', '[0,1,2,3,4,5,6]'::jsonb, 'effective_from', public.t_today() - 30, 'repeat_until', public.t_today() + 60),
         'title', 'Gym', 'date', public.t_today() - 30, 'time', '07:00', 'minutes', 60, 'timeZone', 'Europe/Oslo', 'invitees', 0,
         'exdates', jsonb_build_array(public.t_today() - 3, public.t_today() + 4),
         'days', jsonb_build_array(jsonb_build_object('recurrenceId', public.t_today() + 2, 'date', public.t_today() + 2, 'time', '18:00', 'minutes', 30, 'title', 'Gym (late)'),
                                   jsonb_build_object('recurrenceId', public.t_today() + 3, 'cancelled', true)),
         'ics', 'BEGIN:VCALENDAR'));
  insert into public.t_keep values ('gym_plan', s);
  select * into p from public.schedule_blocks where id = (s ->> 'planId')::uuid;
  perform t_ok(s ->> 'result' = 'accepted' and p.title = 'Gym' and p.repeat_kind = 'weekly' and p.days_of_week = '{0,1,2,3,4,5,6}'
               and p.start_time = '07:00' and p.end_time = '08:00' and p.effective_from = public.t_today() - 30
               and p.repeat_until = public.t_today() + 60 and p.google_target = 'calendar' and p.category = 'other' and p.icloud_area is null,
    'I14 Accept makes one repeat from the mapped rule (its start, its end, never a Google Task, no area)');
  perform t_ok(public.t_today() + 4 = any (p.except_dates) and public.t_today() + 3 = any (p.except_dates)
               and not (public.t_today() - 3 = any (p.except_dates)),
    'I14 …an EXDATE and a cancelled day from today on leave it (a past one is a record)');
  perform t_ok(exists (select 1 from public.tasks where schedule_block_id = p.id and occurrence_date = public.t_today() and status = 'open'),
    'I14 …today''s day is a task (156)');
  perform t_ok(exists (select 1 from public.time_blocks b join public.tasks t on t.id = b.task_id
                        where b.schedule_block_id = p.id and b.occurrence_date = public.t_today() + 2 and b.start_time = '18:00'
                          and b.duration_minutes = 30 and t.title = 'Gym (late)')
               and exists (select 1 from public.icloud_import_days d where d.event_id = (s ->> 'eventId')::uuid and d.recurrence_id = public.t_today() + 2),
    'I14 …a day moved on the iPhone is its own item (142), mapped to its override');
  perform t_ok((select state = 'accepted' and plan_id = p.id from public.icloud_import_series where id = public.t_id('gym', 'seriesId'))
               and (select entity = 'plan' and state = 'linked' from public.icloud_import_events where id = (s ->> 'eventId')::uuid)
               and not exists (select 1 from public.icloud_outbox o where o.entity_id = p.id),
    'I14 …mapped as a plan, and nothing queued back');
  perform t_ok((public.t_apply(public.t_id('gym', 'seriesId'), '{"op": "answer", "answer": "decline"}') ->> 'result') = 'not_asked'
               and (public.t_apply(null, jsonb_build_object('op', 'series', 'calendarId', public.t_id('home', 'id'), 'uid', 'GYM', 'href', v_href || 'GYM.ics',
                      'summary', 'Gym', 'rule', p.id)) ->> 'result') = 'accepted',
    'I14 an accepted one is not asked again');
end $$;
-- The app's edits of an accepted series: its title goes, its time and rule are the iPhone's.
set role authenticated;
reset test.uid;
update public.schedule_blocks set title = 'Gym session' where id = t_id('gym_plan', 'planId');
select t_ok((t_outbox('plan', t_id('gym_plan', 'planId'))).import_fields = '{title}', 'I14 the app''s title change of a series queues {title}');
select t_ok(t_refused(format($q$update public.schedule_blocks set start_time = '08:00', end_time = '09:00' where id = %L$q$, t_id('gym_plan', 'planId'))) = 'IT022'
        and t_refused(format($q$update public.schedule_blocks set days_of_week = '{1}' where id = %L$q$, t_id('gym_plan', 'planId'))) = 'IT022'
        and t_refused(format($q$update public.schedule_blocks set google_target = 'tasks' where id = %L$q$, t_id('gym_plan', 'planId'))) = 'IT023',
  'I14 its time and repeat are changed on the iPhone (IT022); never Google Tasks (IT023)');
do $$
declare d jsonb;
begin
  -- A day's task deleted in the app: the day leaves the repeat (156) — an EXDATE to send.
  d := public.app_delete_rows('tasks', array[(select id::text from public.tasks where schedule_block_id = public.t_id('gym_plan', 'planId') and occurrence_date = public.t_today())]);
  perform t_ok((public.t_outbox('plan', public.t_id('gym_plan', 'planId'))).import_fields = '{except,title}',
    'I14 deleting a day''s task queues {except} for the series');
end $$;
reset role;
set test.uid = 'none';
do $$
declare s jsonb := public.t_v('gym_plan'); x jsonb; p public.schedule_blocks;
begin
  -- The iPhone changed the rule (Mondays only) and renamed it an hour before the app did: the rule follows, the app's title waits.
  x := public.t_apply((s ->> 'eventId')::uuid, jsonb_build_object('op', 'plan', 'title', 'Gym (iPhone)', 'date', public.t_today() - 30,
         'time', '07:30', 'minutes', 45, 'timeZone', 'Europe/Oslo', 'lastModified', now() - interval '1 hour',
         'rule', jsonb_build_object('repeat_kind', 'weekly', 'days_of_week', '[1]'::jsonb, 'effective_from', public.t_today() - 30)));
  select * into p from public.schedule_blocks where id = (s ->> 'planId')::uuid;
  perform t_ok(x ->> 'result' = 'changed' and p.title = 'Gym session' and p.days_of_week = '{1}' and p.start_time = '07:30'
               and p.end_time = '08:15' and p.repeat_until is null,
    'I14 a rule changed on the iPhone is followed; the app''s newer title waits');
  -- Then a rule the app can't follow: the plan lets go and stays, only in this app.
  x := public.t_apply((s ->> 'eventId')::uuid, jsonb_build_object('op', 'plan', 'title', 'Gym', 'date', public.t_today() - 30,
         'time', '07:30', 'minutes', 45, 'timeZone', 'Europe/Oslo', 'rule', null, 'unsupported', 'setpos'));
  perform t_ok(x ->> 'result' = 'released' and exists (select 1 from public.schedule_blocks where id = (s ->> 'planId')::uuid)
               and x ->> 'why' = 'rule_unsupported' and (x ->> 'seriesId')::uuid = public.t_id('gym', 'seriesId')
               and (select state = 'unsupported' and unsupported = 'setpos' from public.icloud_import_series where id = public.t_id('gym', 'seriesId')),
    'I14 a rule the app can''t follow lets the plan go (kept, only in this app), the series reads unsupported, and the answer names it for the let-go notice');
end $$;
-- A series deleted on the iPhone: its days from today on go, its past days stay.
do $$
declare v_href text := (select href from public.icloud_import_calendars where id = public.t_id('home', 'id')); r jsonb; s jsonb; v_old uuid;
begin
  r := public.t_apply(null, jsonb_build_object('op', 'series', 'calendarId', public.t_id('home', 'id'), 'uid', 'YOGA', 'href', v_href || 'YOGA.ics',
         'summary', 'Yoga', 'rule', jsonb_build_object('repeat_kind', 'weekly', 'days_of_week', '[0,1,2,3,4,5,6]'::jsonb, 'effective_from', public.t_today() - 7)));
  s := public.t_apply((r ->> 'seriesId')::uuid, jsonb_build_object('op', 'answer', 'answer', 'accept',
         'rule', jsonb_build_object('repeat_kind', 'weekly', 'days_of_week', '[0,1,2,3,4,5,6]'::jsonb, 'effective_from', public.t_today() - 7),
         'title', 'Yoga', 'date', public.t_today() - 7, 'allDay', true, 'invitees', 0,
         'days', jsonb_build_array(jsonb_build_object('recurrenceId', public.t_today() + 1, 'date', public.t_today() + 1, 'allDay', true, 'title', 'Yoga outside'))));
  perform t_ok(s ->> 'result' = 'accepted' and exists (select 1 from public.tasks where title = 'Yoga outside'), 'I14 setup: an all-day series with a moved day');
  insert into public.tasks (user_id, title, schedule_block_id, occurrence_date, due_date, status)
  values ('00000000-0000-0000-0000-000000000001', 'Yoga', (s ->> 'planId')::uuid, public.t_today() - 1, public.t_today() - 1, 'done') returning id into v_old;
  r := public.t_apply((s ->> 'eventId')::uuid, '{"op": "deleted"}');
  perform t_ok(r ->> 'result' = 'deleted' and not exists (select 1 from public.schedule_blocks where id = (s ->> 'planId')::uuid)
               and exists (select 1 from public.tasks where id = v_old)
               and not exists (select 1 from public.tasks where title = 'Yoga outside')
               and not exists (select 1 from public.tasks where title = 'Yoga' and occurrence_date >= public.t_today()),
    'I14 a series deleted on the iPhone: the repeat and its days from today go; a past day stays');
end $$;
select t_ok((t_apply(null, jsonb_build_object('op', 'series', 'calendarId', t_id('home', 'id'), 'uid', 'WKND',
                'href', (select href from public.icloud_import_calendars where id = t_id('home', 'id')) || 'WKND.ics', 'summary', 'Cabin',
                'rule', jsonb_build_object('repeat_kind', 'monthly', 'days_of_week', '[]'::jsonb, 'effective_from', '2026-01-09'))) ->> 'result') = 'new',
  'I14 setup: a monthly series');
select t_ok((t_apply((select id from public.icloud_import_series where uid = 'WKND'), jsonb_build_object('op', 'answer', 'answer', 'accept',
                'title', 'Cabin', 'date', t_today(), 'allDay', true, 'endDate', t_today() + 2)) ->> 'why') = 'several-days',
  'I14 a repeating event over several days can''t be followed yet…');
select t_ok((select state = 'unsupported' and unsupported = 'several-days' from public.icloud_import_series where uid = 'WKND'),
  'I14 …it reads unsupported');

-- ═══ I15. D5: a day that passed unticked closes as missed ═══════════════════
do $$
declare r jsonb;
begin
  r := public.t_apply(null, public.t_event('MISS-1', 'home', 1));
  insert into public.t_keep values ('miss1', r);
  -- Its day passed (moved there by the server's read, so nothing is queued).
  set local app.icloud_readback = 'on';
  update public.time_blocks set date = public.t_today() - 1 where id = (r ->> 'entityId')::uuid;
end $$;
do $$
declare r jsonb := public.t_v('miss1'); t public.tasks;
begin
  perform t_ok(public.icloud_import_day_rules('00000000-0000-0000-0000-000000000001', public.t_today()) >= 1, 'I15 setup: closed');
  t := public.t_task((r ->> 'taskId')::uuid);
  perform t_ok(t.status = 'cancelled' and t.closed_reason = 'missed'
               and t.completed_at = (public.t_today()::timestamp at time zone 'Europe/Oslo') - interval '1 second',
    'I15 an iPhone event''s day passed unticked: closed as missed on its own day (156''s rule)');
  perform t_ok((public.t_task(public.t_id('today1', 'taskId'))).status = 'open'
               and (public.t_task(public.t_id('trip', 'taskId'))).status = 'open'
               and (select status = 'open' from public.tasks where id = 'a0000000-0000-0000-0000-000000000002'),
    'I15 …never today''s, never a span still running, never an old item labelled calendar');
  perform t_ok((public.t_outbox('slot', (r ->> 'entityId')::uuid)).id is null, 'I15 …and nothing is sent (the tick is the app''s, D7)');
end $$;
do $$
declare r jsonb := public.t_v('miss1'); j jsonb;
begin
  update public.tasks set status = 'open' where id = (r ->> 'taskId')::uuid;
  j := public.repeat_days_run();
  perform t_ok((public.t_task((r ->> 'taskId')::uuid)).closed_reason = 'missed' and (j ->> 'missed')::integer >= 1,
    'I15 the hourly job closes it too');
end $$;
set role authenticated;
reset test.uid;
do $$
declare r jsonb := public.t_v('miss1');
begin
  update public.tasks set status = 'open' where id = (r ->> 'taskId')::uuid;
  perform public.app_repeat_days_today(public.t_today() + 1);
  perform t_ok((public.t_task((r ->> 'taskId')::uuid)).closed_reason = 'missed' and (public.t_task(public.t_id('today1', 'taskId'))).status = 'open',
    'I15 …and the app''s call — a device a day ahead never closes today''s');
  perform public.icloud_import_day_rules('00000000-0000-0000-0000-000000000002', public.t_today() + 30);
  perform t_ok((public.t_task(public.t_id('trip', 'taskId'))).status = 'open', 'I15 the browser closes only its own account''s days that passed in Oslo');
end $$;
reset role;
set test.uid = 'none';

-- ═══ I16. The marks, and D8: un-ticking only hides ══════════════════════════
set role authenticated;
reset test.uid;
select t_ok((select calendar_name = 'Home' and calendar_color = '#FF2968' and not read_only and not shared and not hidden and invitees = 0
               and not confirm_needed and task_id = t_id('conf', 'taskId') and entity = 'slot'
               from public.app_icloud_import_marks() where entity_id = t_id('conf', 'entityId'))
        and (select read_only and shared from public.app_icloud_import_marks() where entity_id = t_id('ro1', 'entityId'))
        and not exists (select 1 from public.app_icloud_import_marks() where entity_id = t_id('past2', 'entityId'))
        and exists (select 1 from public.app_icloud_import_marks() where entity = 'plan' and entity_id = t_id('gym_plan', 'planId')) = false,
  'I16 the marks: linked iPhone events only, their calendar, read-only and shared (a released one has none)');
reset role;
select t_ok(pg_get_function_result('public.app_icloud_import_marks()'::regprocedure) !~ '\m(href|uid|etag|last_ics)\M',
  'I16 …never an address, a UID or a version');
update public.icloud_import_calendars set picked = false where id = t_id('family', 'id');
set role authenticated;
reset test.uid;
select t_ok((select hidden from public.app_icloud_import_marks() where entity_id = t_id('inv', 'entityId'))
        and exists (select 1 from public.tasks where id = t_id('inv', 'taskId'))
        and exists (select 1 from public.time_blocks where id = t_id('inv', 'entityId')),
  'I16 un-ticking a calendar hides its items (D8): nothing deleted, nothing changed');
reset role;
set test.uid = 'none';
select t_ok((t_apply(t_id('inv', 'eventId'), t_event('INV-1', 'family', 8, '{"title": "Changed while hidden"}')) ->> 'result') = 'not_picked',
  'I16 …and it is not read while un-ticked');
select t_ok((select title = 'Dinner at 8' from public.tasks where id = t_id('inv', 'taskId')), 'I16 …its item stays as it was');
update public.icloud_import_calendars set picked = true where id = t_id('family', 'id');
select t_ok((t_apply(t_id('inv', 'eventId'), t_event('INV-1', 'family', 8, '{"title": "Dinner", "invitees": 3}')) ->> 'result') = 'changed',
  'I16 re-ticked, it is read again');

-- ═══ I17. Moved between two picked calendars ════════════════════════════════
select t_ok((t_apply(t_id('trip', 'eventId'), jsonb_build_object('op', 'move', 'calendarId', t_id('work', 'id'),
              'href', (select href from public.icloud_import_calendars where id = t_id('work', 'id')) || 'TRIP.ics')) ->> 'result') = 'moved',
  'I17 the same UID moved to another picked calendar…');
select t_ok((select calendar_id = t_id('work', 'id') and href like '%/work-2026/TRIP.ics' from public.icloud_import_events where id = t_id('trip', 'eventId'))
        and exists (select 1 from public.tasks where id = t_id('trip', 'taskId')),
  'I17 …the mapping follows, no new item');
select t_ok(t_refused(format($q$select public.t_apply(%L, jsonb_build_object('op', 'move', 'calendarId', %L, 'href', 'https://p42-caldav.icloud.com/1234567/calendars/home/TRIP.ics'))$q$,
                             t_id('trip', 'eventId'), t_id('work', 'id'))) = '22023'
        and (t_apply(t_id('trip', 'eventId'), jsonb_build_object('op', 'move', 'calendarId', t_id('theirs', 'id'), 'href', 'x')) ->> 'result') = 'not_picked',
  'I17 refused: an address outside the target calendar, another account''s calendar');

-- ═══ I18. The item screen's save of a span ══════════════════════════════════
set role authenticated;
reset test.uid;
do $$
declare r jsonb := public.t_v('trip'); s jsonb; b public.time_blocks;
  base jsonb := jsonb_build_object('taskId', r ->> 'taskId', 'blockId', r ->> 'entityId', 'title', 'Trip north', 'domain', 'personal',
    'priority', 'medium', 'google', 'calendar', 'today', public.t_today());
begin
  s := public.app_save_item(base || jsonb_build_object('date', public.t_today() + 6));
  b := public.t_block((r ->> 'entityId')::uuid);
  perform t_ok(b.date = public.t_today() + 6 and b.end_date = public.t_today() + 8, 'I18 moving a span''s start in the item screen keeps its length');
  s := public.app_save_item(base || jsonb_build_object('date', public.t_today() + 6, 'endDate', public.t_today() + 10));
  b := public.t_block((r ->> 'entityId')::uuid);
  perform t_ok(b.end_date = public.t_today() + 10, 'I18 …its end day is saved');
  s := public.app_save_item(base || jsonb_build_object('date', public.t_today() + 5, 'endDate', public.t_today() + 10));
  b := public.t_block((r ->> 'entityId')::uuid);
  perform t_ok(b.date = public.t_today() + 5 and b.end_date = public.t_today() + 10, 'I18 …an end sent as it was while the start moves stays where it was');
  perform t_ok((public.t_outbox('slot', b.id)).import_fields @> '{time}', 'I18 …and the change is queued as {time}');
  s := public.app_save_item(base || jsonb_build_object('date', public.t_today() + 5, 'time', '09:00', 'durationMinutes', 2880));
  b := public.t_block((r ->> 'entityId')::uuid);
  perform t_ok(b.start_time = '09:00' and b.duration_minutes = 2880 and b.end_date = public.t_today() + 7, 'I18 a timed span of two days is saved');
end $$;
select t_ok(t_refused(format($q$select public.app_save_item(jsonb_build_object('taskId', %L, 'blockId', %L, 'title', 'Trip north', 'date', current_date + 5, 'endDate', current_date + 4, 'google', 'calendar', 'today', current_date))$q$,
                             t_id('trip', 'taskId'), t_id('trip', 'entityId'))) = 'IT005'
        and t_refused($q$select public.app_save_item(jsonb_build_object('title', 'Long app item', 'date', current_date + 1, 'time', '09:00', 'durationMinutes', 2000, 'google', 'calendar', 'today', current_date))$q$) = 'IT005'
        and t_refused($q$select public.app_save_item(jsonb_build_object('title', 'App trip', 'date', current_date + 1, 'endDate', current_date + 3, 'google', 'calendar', 'today', current_date))$q$) = 'IT005'
        and t_refused($q$select public.app_save_item(jsonb_build_object('title', 'Long repeat', 'date', current_date + 1, 'time', '09:00', 'durationMinutes', 2000, 'google', 'calendar', 'today', current_date, 'repeat', jsonb_build_object('kind', 'weekly', 'daysOfWeek', jsonb_build_array(1))))$q$) = 'IT005',
  'I18 refused by the save: an end before the start; over 24 hours or a span for an app item; over 24 hours for a repeat');
select t_ok((select (s ->> 'calendarFields')::boolean from (select public.app_save_item(jsonb_build_object('title', 'Plain', 'date', current_date + 1, 'time', '09:00',
              'durationMinutes', 60, 'google', 'calendar', 'today', current_date)) s) x),
  'I18 an app item saves as before (193)');
reset role;
set test.uid = 'none';
select t_ok(not exists (select 1 from public.icloud_outbox o join public.icloud_import_events e on e.entity = o.entity and e.entity_id = o.entity_id
                         where o.import_fields is null)
        and not exists (select 1 from public.icloud_outbox where import_fields is not null and area is not null),
  'I18 still: no iPhone event in the area writer''s queue');

-- ═══ I19. The guardian's hardening (07.12.2026) ══
reset role;
set test.uid = 'none';
-- Read-only is any calendar the account can't write — not only a share.
do $$
declare v uuid;
begin
  insert into public.icloud_import_calendars (user_id, href, name, picked, read_only)
  values ('00000000-0000-0000-0000-000000000001', 'https://p42-caldav.icloud.com/1234567/calendars/holidays/', 'Holidays', false, true)
  returning id into v;
  perform t_ok((select read_only and not shared from public.icloud_import_calendars where id = v),
    'I19 a calendar the account can''t write is read-only without being a share');
end $$;
-- The app's deletes: 60 an Oslo day, as well as 20 an hour.
do $$
declare
  v_cal  uuid := public.t_id('home', 'id');
  v_href text := (select href from public.icloud_import_calendars where id = public.t_id('home', 'id'));
  v_mid  timestamptz := (((now() at time zone 'Europe/Oslo')::date)::timestamp at time zone 'Europe/Oslo');
  i      integer;
begin
  for i in 1..60 loop
    insert into public.icloud_import_events (user_id, calendar_id, href, uid, entity, entity_id, state, deleted_by, deleted_at)
    values ('00000000-0000-0000-0000-000000000001', v_cal, v_href || 'cap-' || i || '.ics', 'CAP-' || i, 'slot', gen_random_uuid(),
            'deleted', 'app', v_mid + interval '1 second');
  end loop;
  perform t_ok(public.icloud_import_delete_room('00000000-0000-0000-0000-000000000001') = 0,
    'I19 60 app deletes since Oslo''s midnight: no room left today, whatever the hour');
  update public.icloud_import_events set deleted_at = v_mid - interval '2 hours' where uid like 'CAP-%';
  perform t_ok(public.icloud_import_delete_room('00000000-0000-0000-0000-000000000001') > 0,
    'I19 …yesterday''s deletes don''t count today');
  delete from public.icloud_import_events where uid like 'CAP-%';
end $$;
-- Undo of an invited event (sent delete, then Undo through Undo's own door): the marks show it with the row waiting, so
-- the item screen asks at Undo time (owner-critic #5), and the owner's Send reaches its restore.
delete from public.icloud_outbox where entity_id = t_id('inv', 'entityId');
update public.icloud_import_events set last_ics = 'BEGIN:VCALENDAR' where id = t_id('inv', 'eventId');
set role authenticated;
reset test.uid;
do $$ declare d jsonb; begin d := public.app_delete_rows('tasks', array[public.t_id('inv', 'taskId')::text]); insert into public.t_keep values ('inv_snap', d); end $$;
reset role;
set test.uid = 'none';
-- The drain sent the DELETE after its Send (icloud-calendar marks the mapping and takes the row).
update public.icloud_import_events set state = 'deleted', deleted_by = 'app', deleted_at = now() where id = t_id('inv', 'eventId');
delete from public.icloud_outbox where entity_id = t_id('inv', 'entityId');
set role authenticated;
reset test.uid;
do $$ begin perform public.app_restore_rows(public.t_v('inv_snap')); end $$;
reset role;
set test.uid = 'none';
select t_ok((select import_fields = '{restore}' and invitees_ok_at is null from public.icloud_outbox where entity_id = t_id('inv', 'entityId')),
  'I19 setup: Undo queued the invited event''s restore, with no Send');
-- The drain finds no Send and parks it for 7 days.
update public.icloud_outbox set next_try_at = now() + interval '7 days', last_error = 'Waiting for your Send' where entity_id = t_id('inv', 'entityId');
set role authenticated;
reset test.uid;
select t_ok((select confirm_needed and invitees = 3 and waiting_entity = 'slot' and waiting_id = t_id('inv', 'entityId')
                    and waiting_requested_at = (t_outbox('slot', t_id('inv', 'entityId'))).requested_at
               from public.app_icloud_import_marks() where entity_id = t_id('inv', 'entityId')),
  'I19 an invited event''s Undo waiting to be put back shows in the marks, its Send needed, naming the restore waiting');
select t_ok(app_icloud_import_confirm('slot', t_id('inv', 'entityId'), true,
              (select waiting_requested_at from public.app_icloud_import_marks() where entity_id = t_id('inv', 'entityId'))) = 'confirmed',
  'I19 …and the Send reaches it (not "not needed")');
reset role;
set test.uid = 'none';
select t_ok((select invitees_ok_at = requested_at and next_try_at <= now() and last_error is null
               from public.icloud_outbox where entity_id = t_id('inv', 'entityId')),
  'I19 …for exactly that restore, due now: the 7-day park never holds a Send back');
update public.icloud_outbox set invitees_ok_at = null where entity_id = t_id('inv', 'entityId');
set role authenticated;
reset test.uid;
select t_ok(app_icloud_import_confirm('slot', t_id('inv', 'entityId'), false,
              (select waiting_requested_at from public.app_icloud_import_marks() where entity_id = t_id('inv', 'entityId'))) = 'dropped',
  'I19 Don''t send drops the restore');
reset role;
set test.uid = 'none';
select t_ok((t_outbox('slot', t_id('inv', 'entityId'))).id is null
        and (select state = 'released' from public.icloud_import_events where id = t_id('inv', 'eventId')),
  'I19 …the item stays in the app only, no longer following the deleted event');

-- ═══ I20. Review fixes (07.12.2026) ═════════════════════════════════════════
-- IT021's words are neutral: a read-only calendar need not be a share.
set role authenticated;
reset test.uid;
do $$
begin
  update public.tasks set title = 'Mine now' where id = public.t_id('ro1', 'taskId');
  perform t_ok(false, 'I20 setup: IT021 refused');
exception when sqlstate 'IT021' then
  perform t_ok(sqlerrm = 'This calendar is read-only: change it on the iPhone', 'I20 IT021 says "This calendar is read-only: change it on the iPhone"');
end $$;
reset role;
set test.uid = 'none';
-- A series with invitees: what waits for its Send may be one of its day slots, and the plan's mark names that row.
do $$
declare v_href text := (select href from public.icloud_import_calendars where id = public.t_id('home', 'id')); r jsonb; s jsonb;
begin
  r := public.t_apply(null, jsonb_build_object('op', 'series', 'calendarId', public.t_id('home', 'id'), 'uid', 'BOOK', 'href', v_href || 'BOOK.ics',
         'summary', 'Book club', 'rule', jsonb_build_object('repeat_kind', 'weekly', 'days_of_week', '[0,1,2,3,4,5,6]'::jsonb, 'effective_from', public.t_today() - 7)));
  s := public.t_apply((r ->> 'seriesId')::uuid, jsonb_build_object('op', 'answer', 'answer', 'accept',
         'rule', jsonb_build_object('repeat_kind', 'weekly', 'days_of_week', '[0,1,2,3,4,5,6]'::jsonb, 'effective_from', public.t_today() - 7),
         'title', 'Book club', 'date', public.t_today() - 7, 'time', '19:00', 'minutes', 60, 'timeZone', 'Europe/Oslo', 'invitees', 2,
         'days', jsonb_build_array(jsonb_build_object('recurrenceId', public.t_today() + 2, 'date', public.t_today() + 2, 'time', '20:00', 'minutes', 60, 'title', 'Book club (late)')),
         'ics', 'BEGIN:VCALENDAR'));
  insert into public.t_keep values ('book', s || jsonb_build_object('daySlot',
    (select b.id from public.time_blocks b where b.schedule_block_id = (s ->> 'planId')::uuid and b.occurrence_date = public.t_today() + 2)));
  perform t_ok(s ->> 'result' = 'accepted' and (select invitees = 2 from public.icloud_import_events where id = (s ->> 'eventId')::uuid)
               and public.t_id('book', 'daySlot') is not null,
    'I20 setup: an accepted series with invitees and a day moved on the iPhone');
end $$;
set role authenticated;
reset test.uid;
update public.time_blocks set title = 'Book club (on the roof)' where id = t_id('book', 'daySlot');
select t_ok((select confirm_needed and waiting_entity = 'slot' and waiting_id = t_id('book', 'daySlot')
                    and waiting_requested_at = (t_outbox('slot', t_id('book', 'daySlot'))).requested_at
               from public.app_icloud_import_marks() where entity = 'plan' and entity_id = t_id('book', 'planId'))
        and (t_outbox('plan', t_id('book', 'planId'))).id is null,
  'I20 a series'' mark names the day slot actually waiting, not the plan');
select t_ok(app_icloud_import_confirm('plan', t_id('book', 'planId'), true, now()) = 'nothing',
  'I20 …(a Send for the plan itself finds nothing of the plan''s waiting)');
update public.schedule_blocks set title = 'Book club (Jernbanetorget)' where id = t_id('book', 'planId');
select t_ok((select waiting_entity = 'slot' and waiting_id = t_id('book', 'daySlot')
               from public.app_icloud_import_marks() where entity = 'plan' and entity_id = t_id('book', 'planId')),
  'I20 …with the plan''s own change queued later, the oldest waits first');
select t_ok(app_icloud_import_confirm('slot', t_id('book', 'daySlot'), true,
              (select waiting_requested_at from public.app_icloud_import_marks() where entity = 'plan' and entity_id = t_id('book', 'planId'))) = 'confirmed',
  'I20 Send with the row named confirms that day');
select t_ok((select confirm_needed and waiting_entity = 'plan' and waiting_id = t_id('book', 'planId')
                    and waiting_requested_at = (t_outbox('plan', t_id('book', 'planId'))).requested_at
               from public.app_icloud_import_marks() where entity = 'plan' and entity_id = t_id('book', 'planId')),
  'I20 …then the plan''s own change is the one waiting');
select t_ok(app_icloud_import_confirm('plan', t_id('book', 'planId'), true,
              (select waiting_requested_at from public.app_icloud_import_marks() where entity = 'plan' and entity_id = t_id('book', 'planId'))) = 'confirmed',
  'I20 …Send for it confirms it');
select t_ok(not (select confirm_needed or waiting_id is not null from public.app_icloud_import_marks() where entity = 'plan' and entity_id = t_id('book', 'planId')),
  'I20 …and once both are sent, nothing waits');
reset role;
set test.uid = 'none';
select t_ok((select bool_and(invitees_ok_at = requested_at and next_try_at <= now()) from public.icloud_outbox
              where entity_id in (t_id('book', 'daySlot'), t_id('book', 'planId'))),
  'I20 …both rows due now, each with its own Send');
