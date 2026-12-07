-- Migration 221 (the iPhone calendar import's notices) after it ran twice (scripts/verify-db-icloud-import-notices.mjs),
-- on 211–218 and the stand-ins of icloud-import-notices/seed.sql. Setup runs as the superuser; the import's writes run as
-- `service_role` (as the icloud-calendar function makes them); app reads run as `authenticated` (test.uid picks the
-- caller: unset = the owner …01, …02 = another allowed account; 'none' = no user).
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
-- The owner's notices of a kind (the superuser's and the service role's view).
create or replace function public.t_n(p_kind text, p_link_kind text default null) returns integer language sql volatile as $$
  select count(*)::integer from public.notifications
   where user_id = '00000000-0000-0000-0000-000000000001' and kind = p_kind and (p_link_kind is null or link_kind = p_link_kind)
$$;
grant execute on function public.t_n(text, text) to service_role;

-- Two calendars of the owner (Home: first import still running, no token; Work: imported, a token), one of another
-- account. Series ids 7100…, calendars 7000….
insert into public.icloud_import_calendars (id, user_id, href, name, picked, sync_token) values
  ('70000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'https://p01-caldav.icloud.com/1/calendars/home/', 'Home', true, null),
  ('70000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'https://p01-caldav.icloud.com/1/calendars/work/', 'Work', true, 'tok-1'),
  ('70000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002', 'https://p01-caldav.icloud.com/2/calendars/home/', 'Not yours', true, 'tok-2');

-- ── The migration ────────────────────────────────────────────────────────────
select public.t_ok((select count(*) from pg_proc where proname = 'notification_subject') = 1
  and (select count(*) from pg_proc where proname = 'notification_extra') = 1
  and (select count(*) from pg_trigger where tgname like 'trg_icloud_import_%' and not tgisinternal) = 4,
  'two runs leave one subject and extra function and the four triggers once each');
select public.t_ok(public.notification_default_channel('icloud_series_new') = 'push_now'
  and public.notification_default_channel('icloud_held') = 'push_now',
  'both kinds go Now by default');
select public.t_ok(public.t_refused($$insert into public.notification_prefs (user_id, kind, channel) values
    ('00000000-0000-0000-0000-000000000001', 'icloud_series_new', 'in_app'), ('00000000-0000-0000-0000-000000000001', 'icloud_held', 'push_morning')$$) = 'written',
  'the owner can choose where each goes (notification_prefs knows both)');
delete from public.notification_prefs where kind in ('icloud_series_new', 'icloud_held');

-- ── The shapes ───────────────────────────────────────────────────────────────
set role service_role;
select public.t_ok(public.t_refused($$select public.notify_row('00000000-0000-0000-0000-000000000001', 'icloud_series_new', null, null, null, null, 'icloud_series_new:x')$$) = '23514'
  and public.t_refused($$select public.notify_row('00000000-0000-0000-0000-000000000001', 'icloud_series_new', 'shop_item', gen_random_uuid(), null, null, 'icloud_series_new:y')$$) = '23514'
  and public.t_refused($$select public.notify_row('00000000-0000-0000-0000-000000000001', 'icloud_held', 'icloud_import_series', gen_random_uuid(), null, null, 'icloud_held:z')$$) = '23514'
  and public.t_refused($$select public.notify_row('00000000-0000-0000-0000-000000000001', 'icloud_held', null, null, 'icloud', null, 'icloud_held:w')$$) = '23514'
  and public.t_refused($$select public.notify_row('00000000-0000-0000-0000-000000000001', 'icloud_held', null, null, null, current_date, 'icloud_held:v')$$) = '23514',
  'a series notice must link a series or a calendar; a held one a calendar or nothing; neither has a service or a day');

-- ── A calendar's first import: one notice for the calendar, its count live ───
insert into public.icloud_import_series (id, user_id, calendar_id, uid, href, summary, rule, state) values
  ('71000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', 'a@x', '/a.ics', 'Gym', '{"repeat_kind":"weekly","days_of_week":[1]}', 'asked'),
  ('71000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', 'b@x', '/b.ics', 'Choir', '{"repeat_kind":"weekly","days_of_week":[3]}', 'asked'),
  ('71000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', 'c@x', '/c.ics', 'Old one', null, 'declined');
select public.t_ok(public.t_n('icloud_series_new', 'icloud_import_calendar') = 1 and public.t_n('icloud_series_new', 'icloud_import_series') = 0
  and (select dedupe_key from public.notifications where kind = 'icloud_series_new') = 'icloud_series_new:calendar:70000000-0000-0000-0000-000000000001:first',
  'a first import asks once for the calendar, not once per repeating event (a declined one asks nothing)');
reset role;
set role authenticated;
select public.t_ok((select subject = 'Home' and subject_extra = '2' and link_kind = 'icloud_import_calendar' from public.notification_feed(50) where kind = 'icloud_series_new'),
  'the owner''s bell names the calendar and counts its 2 waiting repeats (read through the definer: the browser has no right on 220''s tables)');
select public.t_ok(public.t_refused('select count(*) from public.icloud_import_series') = '42501'
  and public.t_refused('select count(*) from public.icloud_import_calendars') = '42501'
  and public.t_refused($$insert into public.icloud_import_series (user_id, calendar_id, uid, href, summary, state) values ('00000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000002', 'evil', '/e.ics', 'Evil', 'asked')$$) = '42501',
  'the browser can''t read or write the series or the calendars (so it can''t make or re-point these notices)');
select public.t_ok(not has_function_privilege('authenticated', 'public.notify_icloud_held(uuid, uuid, integer, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.notify_icloud_held_settle(uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.icloud_import_series_notify()', 'execute')
  and not has_function_privilege('authenticated', 'public.icloud_import_series_unnotify()', 'execute')
  and not has_function_privilege('authenticated', 'public.icloud_import_rule_words(jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.icloud_import_notice_name(uuid, text, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.icloud_import_notice_extra(uuid, uuid, text)', 'execute'),
  'the producer, the settle and the triggers'' functions are the server''s; the two readers are never anon''s');
select public.t_ok(public.icloud_import_notice_name('00000000-0000-0000-0000-000000000001', 'icloud_import_calendar', '70000000-0000-0000-0000-000000000001') = 'Home',
  'a reader answers the caller''s own row');
set test.uid = '00000000-0000-0000-0000-000000000002';
select public.t_ok(public.icloud_import_notice_name('00000000-0000-0000-0000-000000000001', 'icloud_import_calendar', '70000000-0000-0000-0000-000000000001') is null
  and public.icloud_import_notice_extra('00000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', 'icloud_series_new:calendar:x') is null
  and public.icloud_import_notice_name('00000000-0000-0000-0000-000000000002', 'icloud_import_calendar', '70000000-0000-0000-0000-000000000001') is null
  and not exists (select 1 from public.notification_feed(50) where kind = 'icloud_series_new'),
  'another account gets nothing: not by naming the owner, not by naming the owner''s calendar under its own id, not in its feed');
set test.uid = 'none';
select public.t_ok(public.icloud_import_notice_name('00000000-0000-0000-0000-000000000001', 'icloud_import_calendar', '70000000-0000-0000-0000-000000000001') is null,
  'the browser''s role with no user gets nothing');
reset test.uid;
reset role;

-- ── After the first import: one notice per series, the rule in words ─────────
set role service_role;
update public.icloud_import_calendars set sync_token = 'tok-home' where id = '70000000-0000-0000-0000-000000000001';
insert into public.icloud_import_series (id, user_id, calendar_id, uid, href, summary, rule, unsupported, state) values
  ('71000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000002', 'd@x', '/d.ics', 'Standup',
   '{"repeat_kind":"interval","repeat_interval":2,"repeat_unit":"week","days_of_week":[4,2]}', null, 'asked'),
  ('71000000-0000-0000-0000-000000000012', '00000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000002', 'e@x', '/e.ics', 'Board',
   null, 'nth-weekday', 'unsupported');
reset role;
set role authenticated;
select public.t_ok((select subject = 'Standup' and subject_extra = 'Every 2 weeks on Tue and Thu' from public.notification_feed(50) where link_id = '71000000-0000-0000-0000-000000000011')
  and (select subject = 'Board' and subject_extra = 'The app can’t follow this repeat yet' from public.notification_feed(50) where link_id = '71000000-0000-0000-0000-000000000012'),
  'a later series asks on its own: its name and its repeat in words, or that the app can''t follow it (only Decline then)');
reset role;

-- push-send's claim (the service role, no user): the same name and extra reach the push.
set role service_role;
set test.uid = 'none';
select public.t_ok((select count(*) = 3 and bool_and(subject is not null) and bool_and(extra is not null)
                      from public.notifications_claim('00000000-0000-0000-0000-000000000001', 'push_now', now())
                     where kind = 'icloud_series_new'),
  'the Now push claims the three series notices with their names and extras (the service role, no user)');
reset test.uid;

-- ── At most 10 series notices a day; past that, one per calendar and day ─────
insert into public.icloud_import_series (user_id, calendar_id, uid, href, summary, rule, state)
select '00000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000002', 'spam' || g || '@x', '/s' || g || '.ics', 'Spam ' || g, null, 'asked'
  from generate_series(1, 12) g;
select public.t_ok(public.t_n('icloud_series_new', 'icloud_import_series') = 10
  and (select count(*) from public.notifications where kind = 'icloud_series_new' and link_kind = 'icloud_import_calendar'
         and link_id = '70000000-0000-0000-0000-000000000002'
         and dedupe_key = 'icloud_series_new:calendar:70000000-0000-0000-0000-000000000002:' || to_char((now() at time zone 'Europe/Oslo')::date, 'YYYY-MM-DD')) = 1,
  'invitation spam can''t flood the bell: 10 series notices today, then one "N waiting" for the calendar');
select public.t_ok((select public.notification_extra(user_id, kind, link_id, dedupe_key) from public.notifications
                     where kind = 'icloud_series_new' and link_id = '70000000-0000-0000-0000-000000000002') = '14',
  '…whose count is every waiting repeat of the calendar, read live (12 + Standup + Board)');

-- ── An answer archives the question; a removed series archives it too ────────
update public.icloud_import_series set state = 'accepted' where id = '71000000-0000-0000-0000-000000000011';
update public.icloud_import_series set state = 'declined' where id = '71000000-0000-0000-0000-000000000001';
select public.t_ok((select read_at is not null and acted_at is not null from public.notifications where link_id = '71000000-0000-0000-0000-000000000011')
  and (select read_at is null from public.notifications where link_id = '70000000-0000-0000-0000-000000000001'),
  'Accept archives its notice as acted on; the calendar''s question stays while one of its repeats still waits');
update public.icloud_import_series set state = 'declined' where id = '71000000-0000-0000-0000-000000000002';
select public.t_ok((select read_at is not null from public.notifications where link_id = '70000000-0000-0000-0000-000000000001'),
  'once none of Home''s repeats waits, its question is archived');
delete from public.icloud_import_series where id = '71000000-0000-0000-0000-000000000012';
select public.t_ok((select read_at is not null and acted_at is null from public.notifications where link_id = '71000000-0000-0000-0000-000000000012'),
  'a removed series archives its notice (read, not acted on) — nothing is deleted behind the owner''s back');
update public.icloud_import_series set state = 'asked' where id = '71000000-0000-0000-0000-000000000001';
select public.t_ok(public.t_n('icloud_series_new', 'icloud_import_series') = 10
  and (select read_at is not null from public.notifications where link_id = '70000000-0000-0000-0000-000000000001'),
  'Ask again (declined → asked, from Settings) makes no new notice and doesn''t bring the old one back');

-- ── Held deletes ─────────────────────────────────────────────────────────────
select public.t_ok(public.notify_icloud_held('00000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000002', 34) is not null
  and public.notify_icloud_held('00000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000002', 40) is null
  and public.notify_icloud_held('00000000-0000-0000-0000-000000000001', null, 21) is not null
  and public.notify_icloud_held('00000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000003', 25) is null
  and public.t_refused($$select public.notify_icloud_held('00000000-0000-0000-0000-000000000001', null, 0)$$) = '22023'
  and public.t_refused($$select public.notify_icloud_held('00000000-0000-0000-0000-000000000001', null, 100000)$$) = '22023',
  'held deletes: one unread notice per way (the iPhone''s for a calendar, the app''s for the account); another account''s calendar or a count out of range is refused');
select public.t_ok((select array_agg(public.notification_extra(user_id, kind, link_id, dedupe_key) || '/' || coalesce(link_kind, '-') order by link_kind nulls first)
                      from public.notifications where kind = 'icloud_held') = array['21/-', '34/icloud_import_calendar'],
  'the count comes from the dedupe key the producer built; the iPhone''s hold names its calendar');
select public.t_ok(public.notify_icloud_held_settle('00000000-0000-0000-0000-000000000001', null) = 1, 'the settle archives one held notice');
select public.t_ok((select read_at is not null and acted_at is not null from public.notifications where kind = 'icloud_held' and link_id is null)
  and (select read_at is null from public.notifications where kind = 'icloud_held' and link_id is not null),
  'Send or Keep archives only that way''s held notice, as acted on');

-- ── Let go: a calendar gone, a repeat the app can't follow any more ──────────
select public.t_ok(public.notify_icloud_import_changed('00000000-0000-0000-0000-000000000001', 'calendar_gone', '70000000-0000-0000-0000-000000000002', null) is not null
  and public.notify_icloud_import_changed('00000000-0000-0000-0000-000000000001', 'calendar_gone', '70000000-0000-0000-0000-000000000002', null) is null
  and public.notify_icloud_import_changed('00000000-0000-0000-0000-000000000001', 'rule_unsupported', null, '71000000-0000-0000-0000-000000000011') is not null
  and public.notify_icloud_import_changed('00000000-0000-0000-0000-000000000001', 'calendar_gone', '70000000-0000-0000-0000-000000000003', null) is null
  and public.notify_icloud_import_changed('00000000-0000-0000-0000-000000000001', 'rule_unsupported', '70000000-0000-0000-0000-000000000001', '71000000-0000-0000-0000-000000000011') is null
  and public.t_refused($$select public.notify_icloud_import_changed('00000000-0000-0000-0000-000000000001', 'evil', '70000000-0000-0000-0000-000000000002', null)$$) = '22023'
  and public.t_refused($$select public.notify_icloud_import_changed('00000000-0000-0000-0000-000000000001', 'calendar_gone', null, '71000000-0000-0000-0000-000000000011')$$) = '22023'
,
  'let go: one per thing and day, only the account''s own calendar or series (and the series'' own calendar), an allow-listed reason, the right id for it');
select public.t_ok(public.notify_icloud_import_changed('00000000-0000-0000-0000-000000000001', 'app_deletes', null, null) is not null,
  'the app''s deletes (guardian review, 07.12.2026): the first of the Oslo day makes a notice');
select public.t_ok(public.notify_icloud_import_changed('00000000-0000-0000-0000-000000000001', 'app_deletes', null, null) is null
  and public.t_refused($$select public.notify_icloud_import_changed('00000000-0000-0000-0000-000000000001', 'app_deletes', '70000000-0000-0000-0000-000000000002', null)$$) = '22023',
  '…one a day, and never with an id');
select public.t_ok((select link_kind is null and link_id is null and public.notification_extra(user_id, kind, link_id, dedupe_key) = 'app_deletes'
         from public.notifications where dedupe_key like 'icloud_import_changed:app_deletes:account:%'),
  '…unlinked, its reason code as the extra');
select public.t_ok((select array_agg(link_kind || '/' || public.notification_extra(user_id, kind, link_id, dedupe_key) || '/' || public.notification_default_channel(kind) order by link_kind)
                      from public.notifications where kind = 'icloud_import_changed' and link_kind is not null)
  = array['icloud_import_calendar/calendar_gone/in_app', 'icloud_import_series/rule_unsupported/in_app'],
  'the reason code is the extra (the registry builds the words); In app by default');
select public.t_ok(not has_function_privilege('authenticated', 'public.notify_icloud_import_changed(uuid, text, uuid, uuid, timestamptz)', 'execute'),
  'the let-go producer is the server''s');

-- ── A removed calendar archives the notices that name it ─────────────────────
delete from public.icloud_import_calendars where id = '70000000-0000-0000-0000-000000000002';
select public.t_ok(not exists (select 1 from public.notifications where link_id = '70000000-0000-0000-0000-000000000002' and read_at is null)
  and (select count(*) from public.notifications where link_id = '70000000-0000-0000-0000-000000000002') = 3
  and not exists (select 1 from public.notifications n where n.link_kind = 'icloud_import_series' and n.read_at is null),
  'a removed calendar (and its series) archives every notice that names it — a let-go one too —, deleting none');
reset role;

-- ── The rule in words (a mirror of importRuleInWords: verify-notifications checks it gives these words) ──
select public.t_ok(array[
    public.icloud_import_rule_words('{"days_of_week":[1]}'),
    public.icloud_import_rule_words('{"days_of_week":[3,1]}'),
    public.icloud_import_rule_words('{"days_of_week":[0,1,2,3,4,5,6]}'),
    public.icloud_import_rule_words('{"days_of_week":[1,2,3,4,5]}'),
    public.icloud_import_rule_words('{"days_of_week":[0,2,5],"repeat_kind":"weekly"}'),
    public.icloud_import_rule_words('{"days_of_week":[],"repeat_kind":"interval","repeat_interval":3,"repeat_unit":"day"}'),
    public.icloud_import_rule_words('{"days_of_week":[2,4],"repeat_kind":"interval","repeat_interval":2,"repeat_unit":"week"}'),
    public.icloud_import_rule_words('{"days_of_week":[],"repeat_kind":"interval","repeat_interval":1,"repeat_unit":"month","effective_from":"2026-12-14"}'),
    public.icloud_import_rule_words('{"days_of_week":[],"repeat_kind":"interval","repeat_interval":12,"repeat_unit":"month","effective_from":"2026-03-01"}'),
    public.icloud_import_rule_words('{"days_of_week":[],"repeat_kind":"monthly","effective_from":"2026-12-22"}'),
    public.icloud_import_rule_words('{"days_of_week":[2],"repeat_kind":"monthly","effective_from":"2026-12-13"}'),
    public.icloud_import_rule_words('{"days_of_week":[],"repeat_kind":"monthly","effective_from":"2026-12-31"}'),
    public.icloud_import_rule_words('{"days_of_week":[],"repeat_kind":"monthly"}'),
    public.icloud_import_rule_words('{"days_of_week":[],"repeat_kind":"interval","repeat_interval":2,"repeat_unit":"week"}'),
    public.icloud_import_rule_words('{"days_of_week":[],"repeat_kind":"interval","repeat_interval":24,"repeat_unit":"month","effective_from":"2026-03-14"}'),
    public.icloud_import_rule_words('{"days_of_week":[1],"repeat_kind":"weekly","effective_from":"2026-12-07","repeat_until":null,"repeat_count":10}'),
    public.icloud_import_rule_words('{"days_of_week":[1],"repeat_kind":"weekly","effective_from":"2026-12-07","repeat_until":null,"repeat_count":1}'),
    public.icloud_import_rule_words('{"days_of_week":[],"repeat_kind":"interval","repeat_interval":3,"repeat_unit":"day","effective_from":"2026-12-07","repeat_until":"2026-12-31","repeat_count":null}')]
  = array['Every week on Mon', 'Every week on Mon and Wed', 'Every day', 'Every weekday', 'Every week on Tue, Fri and Sun', 'Every 3 days',
    'Every 2 weeks on Tue and Thu', 'Every month on the 14th', 'Every 12 months on the 1st', 'Every month on the 22nd',
    'Every month, the Tuesday nearest the 13th', 'Every month on the 31st (or the last day)', 'Every month on the start date',
    'Every 2 weeks, no day picked', 'Every 24 months on the 14th', 'Every week on Mon · 10 times', 'Every week on Mon · 1 time',
    'Every 3 days · until 31.12.2026'],
  'the rule in words matches importRuleInWords'' (repeatSummary — a yearly one in months, as the app''s own — and the end), kind by kind');
select public.t_ok(public.icloud_import_rule_words(null) is null and public.icloud_import_rule_words('[1]') is null
  and public.icloud_import_rule_words('{"days_of_week":["1;drop", 9, -1, 1.5, "<b>"]}') = 'No day picked'
  and public.icloud_import_rule_words('{"repeat_kind":"<script>","days_of_week":[1]}') = 'Every week on Mon'
  and public.icloud_import_rule_words('{"repeat_kind":"monthly","effective_from":"<b>x</b>"}') = 'Every month on the start date'
  and public.icloud_import_rule_words('{"repeat_kind":"interval","repeat_interval":"9; x","repeat_unit":"day"}') = 'Every day'
  and public.icloud_import_rule_words('{"days_of_week":[1],"repeat_count":"10; x","repeat_until":"31.12.2026"}') = 'Every week on Mon'
  and public.icloud_import_rule_words('{"days_of_week":[1],"repeat_count":99999}') = 'Every week on Mon',
  'only allow-listed values reach the words (a stored rule is input): anything else is left out');
