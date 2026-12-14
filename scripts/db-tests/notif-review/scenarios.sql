-- Migration 228 (the review fixes: the morning record's undo, the import run's problem per account, no notice for a
-- closed dose) after it ran twice (scripts/verify-db-notif-review.mjs), on the notification chain through 223 and 171's
-- icloud_credentials. Setup and the service role's calls run as the superuser (as push-send's and icloud-calendar's
-- service role, which bypasses row security); the browser's as `authenticated` (test.uid unset = the owner).
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
create or replace function public.t_refused(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'written';
exception when others then
  return sqlstate;
end $$;
grant execute on function public.t_ok(boolean, text), public.t_refused(text) to anon, authenticated;

-- ── A. The morning push's record, taken back when no device took the push ────
create temp table t_ids (name text primary key, id uuid);
insert into t_ids select 'm1', public.notify_delivery('00000000-0000-0000-0000-000000000001', 'morning_summary', '🌅 Good morning',
  array['✅ 3 tasks today'], '{}', timestamptz '2026-12-14 07:00+00');
select public.t_ok((select id from t_ids where name = 'm1') is not null
  and exists (select 1 from public.notification_deliveries d where d.notice_id = (select id from t_ids where name = 'm1')),
  'the morning record is written (its notice and what it said)');
select public.t_ok(public.notify_delivery('00000000-0000-0000-0000-000000000001', 'morning_summary', 'Again', array['x'], '{}',
  timestamptz '2026-12-14 07:05+00') is null, 'while it stands, a second run that day sends nothing (the day''s guard)');
select public.t_ok(not public.notify_delivery_undo('00000000-0000-0000-0000-000000000002', (select id from t_ids where name = 'm1'), timestamptz '2026-12-14 07:00+00')
  and exists (select 1 from public.notifications where id = (select id from t_ids where name = 'm1')),
  'another account''s undo takes nothing back');
select public.t_ok(not public.notify_delivery_undo('00000000-0000-0000-0000-000000000001', (select id from t_ids where name = 'm1'), timestamptz '2026-12-15 07:00+00')
  and exists (select 1 from public.notifications where id = (select id from t_ids where name = 'm1')),
  'an undo dated another Oslo day takes nothing back (only the run''s own day)');
-- (Two statements: a statement does not see what a function it called deleted.)
select public.t_ok(public.notify_delivery_undo('00000000-0000-0000-0000-000000000001', (select id from t_ids where name = 'm1'), timestamptz '2026-12-14 07:00+00'),
  'devices > 0, all refused: push-send''s undo answers that it took the record back');
select public.t_ok(not exists (select 1 from public.notifications where id = (select id from t_ids where name = 'm1'))
  and not exists (select 1 from public.notification_deliveries d where d.notice_id = (select id from t_ids where name = 'm1')),
  '…the record is gone, with what it said');
insert into t_ids select 'm2', public.notify_delivery('00000000-0000-0000-0000-000000000001', 'morning_summary', '🌅 Good morning',
  array['✅ 3 tasks today'], '{}', timestamptz '2026-12-14 09:00+00');
select public.t_ok((select id from t_ids where name = 'm2') is not null, '…so a later run that day records and sends it');
insert into t_ids select 'w1', public.notify_delivery('00000000-0000-0000-0000-000000000001', 'weekly_digest', '🔔 This week: 1 notification',
  array['x'], '{}', timestamptz '2026-12-14 07:00+00');
insert into t_ids select 'n1', public.notify_row('00000000-0000-0000-0000-000000000001', 'ai_rolled_back', null, null, null, null, 'ai_rolled_back:review228');
select public.t_ok(not public.notify_delivery_undo('00000000-0000-0000-0000-000000000001', (select id from t_ids where name = 'w1'), timestamptz '2026-12-14 07:00+00')
  and not public.notify_delivery_undo('00000000-0000-0000-0000-000000000001', (select id from t_ids where name = 'n1'), timestamptz '2026-12-14 07:00+00')
  and (select count(*) from public.notifications where id in ((select id from t_ids where name = 'w1'), (select id from t_ids where name = 'n1'))) = 2,
  'it never deletes another kind: not the digest (recorded only after a device took it), not any other notice');
select public.t_ok(not public.notify_delivery_undo('00000000-0000-0000-0000-000000000001', null, timestamptz '2026-12-14 07:00+00')
  and not public.notify_delivery_undo(null, (select id from t_ids where name = 'm2'), timestamptz '2026-12-14 07:00+00'),
  'no id or no account: nothing');
select public.t_ok(not has_function_privilege('authenticated', 'public.notify_delivery_undo(uuid, uuid, timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.notify_delivery_undo(uuid, uuid, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.notify_delivery_undo(uuid, uuid, timestamptz)', 'execute'),
  'the undo is push-send''s (the service role''s) only — the browser cannot call it');
set role authenticated;
select public.t_ok(public.t_refused($q$select public.notify_delivery_undo('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000009', now())$q$) = '42501',
  '…called as the browser, it is refused');
reset role;

-- ── B. The import run's problem, per account (171's token table) ─────────────
insert into public.icloud_credentials (user_id, app_password) values ('00000000-0000-0000-0000-000000000001', 'sealed');
update public.icloud_credentials set import_run_problem = 'Last read failed 14.12.2026 08:00 — Apple did not accept the app-specific password — enter a new one in Settings → Subscriptions → Apple Calendar'
 where user_id = '00000000-0000-0000-0000-000000000001';
select public.t_ok((select import_run_problem like 'Last read failed 14.12.2026 08:00 — %' from public.icloud_credentials where user_id = '00000000-0000-0000-0000-000000000001'),
  'the run''s line is kept on the account, in the app''s own words');
select public.t_ok(bool_and(public.t_refused(format($q$update public.icloud_credentials set import_run_problem = %L where user_id = '00000000-0000-0000-0000-000000000001'$q$, v)) = '23514'),
  'never an address, a file name, a control, format or bidi character, a blank or more than 500 characters')
  from unnest(array['Last read failed — at https://p01-caldav.icloud.com/x', 'Last read failed — p01-caldav.ICLOUD.COM', 'Last read failed — home.ics',
                    'Last read failed — HTTP://x', E'Last read failed\n— two lines', E'Last read failed ‮evil', E'Last read​ failed', '   ', '',
                    'Last read failed — ' || repeat('x', 490)]) v;
update public.icloud_credentials set import_run_problem = null where user_id = '00000000-0000-0000-0000-000000000001';
select public.t_ok((select import_run_problem is null from public.icloud_credentials where user_id = '00000000-0000-0000-0000-000000000001'),
  'a run that got as far as the calendars clears it');
set role authenticated;
select public.t_ok(public.t_refused($q$select import_run_problem from public.icloud_credentials$q$) = '42501'
  and public.t_refused($q$update public.icloud_credentials set import_run_problem = 'Last read failed — forged'$q$) = '42501',
  'the browser can neither read nor write it (171''s token table: the service role''s only)');
reset role;

-- ── C. No "not taken yet" notice for a dose already taken or skipped ─────────
insert into public.supplement_schedules (id, user_id, title, dose_amount, dose_unit) values
  ('52000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Kreatin', 5, 'g'),
  ('52000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', 'Omega-3', 2, 'capsule');
-- Taken between push-send's claim and its call (the settle trigger ran before any notice existed).
insert into public.food_log_entries (user_id, date, status, supplement_schedule_id, dose_time)
values ('00000000-0000-0000-0000-000000000001', date '2026-12-14', 'eaten', '52000000-0000-0000-0000-000000000001', time '08:00');
select public.t_ok(public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000001',
  date '2026-12-14', time '08:00', timestamptz '2026-12-14 07:15+00') = 'settled', 'a dose already taken answers "settled"');
select public.t_ok(not exists (select 1 from public.notifications where dedupe_key = 'supplement_due:52000000-0000-0000-0000-000000000001:2026-12-14:0800'),
  '…and no notice is made for it (before: an archived "not taken yet" for a taken dose)');
insert into public.supplement_dose_state (user_id, schedule_id, dose_date, dose_time, skipped_at)
values ('00000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000001', date '2026-12-14', time '12:00', timestamptz '2026-12-14 10:00+00');
select public.t_ok(public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000001',
  date '2026-12-14', time '12:00', timestamptz '2026-12-14 11:15+00') = 'settled', 'a dose already skipped answers "settled"');
select public.t_ok(not exists (select 1 from public.notifications where dedupe_key = 'supplement_due:52000000-0000-0000-0000-000000000001:2026-12-14:1200'),
  '…nor for a skipped one');
-- Open: the notice is made and stamped as pushed (Now).
select public.t_ok(public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000001',
  date '2026-12-14', time '18:00', timestamptz '2026-12-14 17:15+00') = 'push_now', 'an open dose answers its channel (Now)');
select public.t_ok((select read_at is null and pushed_at = timestamptz '2026-12-14 17:15+00' from public.notifications
        where dedupe_key = 'supplement_due:52000000-0000-0000-0000-000000000001:2026-12-14:1800'),
  'an open dose: its notice is made, unread, stamped as pushed (Now)');
-- Its notice exists and is unread when the dose closes without its trigger seeing it (a race): only archived.
alter table public.food_log_entries disable trigger user;
insert into public.food_log_entries (user_id, date, status, supplement_schedule_id, dose_time)
values ('00000000-0000-0000-0000-000000000001', date '2026-12-14', 'eaten', '52000000-0000-0000-0000-000000000001', time '18:00');
alter table public.food_log_entries enable trigger user;
select public.t_ok(public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000001',
  date '2026-12-14', time '18:00', timestamptz '2026-12-14 18:15+00') = 'settled', 'taken after its notice was made: "settled"');
select public.t_ok((select count(*) = 1 and bool_and(read_at = timestamptz '2026-12-14 18:15+00') from public.notifications
        where dedupe_key = 'supplement_due:52000000-0000-0000-0000-000000000001:2026-12-14:1800'),
  '…taken after its notice was made: that one notice is archived, none is added');
insert into public.notification_prefs (user_id, kind, channel) values ('00000000-0000-0000-0000-000000000001', 'supplement_due', 'in_app');
select public.t_ok(public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000001',
  date '2026-12-14', time '21:00', timestamptz '2026-12-14 20:15+00') = 'in_app', 'In app answers its channel');
select public.t_ok((select pushed_at is null and read_at is null from public.notifications where dedupe_key = 'supplement_due:52000000-0000-0000-0000-000000000001:2026-12-14:2100'),
  'In app: the notice is made, never stamped as pushed');
delete from public.notification_prefs where kind = 'supplement_due';
select public.t_ok(public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000002',
  date '2026-12-14', time '08:00', timestamptz '2026-12-14 07:15+00') is null
  and not exists (select 1 from public.notifications where dedupe_key like 'supplement_due:52000000-0000-0000-0000-000000000002:%'),
  'another account''s schedule makes nothing');
select public.t_ok(not has_function_privilege('authenticated', 'public.notify_supplement_due(uuid, uuid, date, time, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.notify_supplement_due(uuid, uuid, date, time, timestamptz)', 'execute'),
  'the producer stays the service role''s only');
