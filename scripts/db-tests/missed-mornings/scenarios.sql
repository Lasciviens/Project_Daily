-- Migration 258 (a missed morning is made up for; the timed jobs' log is kept short), run by scripts/verify-db-missed-mornings.mjs
-- on every migration, in one transaction that is rolled back. pg_cron and pg_net are stand-ins: a call is a row in net.http_request_queue.
\set u1 '00000000-0000-0000-0000-000000000001'
\set u2 '00000000-0000-0000-0000-000000000002'
create function pg_temp.ok(boolean, text) returns void language plpgsql as $$ begin if $1 is distinct from true then raise exception 'FAIL  %', $2; end if; raise notice 'ok  %', $2; end $$;
create function pg_temp.notices(k text) returns bigint language sql as $$ select count(*) from public.notifications where kind = k $$;
-- What pg_cron runs, at a moment of the scenario's choosing.
create function pg_temp.job(at timestamptz) returns integer language plpgsql as $$
declare v integer; begin
  delete from net.http_request_queue;
  execute replace((select command from cron.job where jobname = 'lascis-morning-catch-up'), 'morning_catch_up(now())', format('morning_catch_up(%L::timestamptz)', at));
  select count(*) into v from net.http_request_queue; return v;
end $$;

insert into auth.users (id) values (:'u1'), (:'u2') on conflict do nothing;
insert into public.app_allowed_users (user_id) values (:'u1') on conflict do nothing;
delete from public.connection_checks; -- 248 writes one as it is applied
insert into vault.secrets (name, secret) values ('PUSH_CRON_SECRET', 'made-up') on conflict (name) do nothing;
insert into public.important_dates (user_id, name, kind, month, day, remind_days) values (:'u1', 'Ola Nordmann', 'birthday', 1, 5, '{0,7}');

-- 1. The night was missed (05:42 never came): 06:20 UTC makes its notices, before the morning push's own time.
select pg_temp.ok(pg_temp.notices('important_date') = 0, 'nothing told yet');
select pg_temp.ok(not public.morning_catch_up('2026-12-29 06:20Z'), 'at 06:20 the morning push is not missing yet: its time is 07:00');
select pg_temp.ok(pg_temp.notices('important_date') = 1, 'the warning the night would have given is there');
select pg_temp.ok((select count(*) from public.connection_checks where user_id = :'u1' and checked_at = '2026-12-29 06:20Z') = 1, 'the connection check ran');

-- 2. Run again: nothing twice, and the connection check not again that day.
select public.morning_catch_up('2026-12-29 08:20Z');
select pg_temp.ok(pg_temp.notices('important_date') = 1, 'a second run makes nothing twice');
select pg_temp.ok((select checked_at from public.connection_checks where user_id = :'u1') = '2026-12-29 06:20Z', 'one connection check a day');

-- After a normal night nothing runs again: a date added since is told the next night, as always.
insert into public.important_dates (user_id, name, kind, month, day, remind_days) values (:'u1', 'Added at breakfast', 'birthday', 12, 29, '{0}');
select public.morning_catch_up('2026-12-29 07:20Z');
select pg_temp.ok(pg_temp.notices('important_date') = 1, 'the night ran: the catch-up tells nothing new');

-- 3. No device: nothing to send to, so no call.
select pg_temp.ok(not public.morning_catch_up('2026-12-29 07:20Z'), 'no device: no push is missing');
select pg_temp.ok(pg_temp.job('2026-12-29 07:20Z') = 0, '…and the job calls nobody');

-- 4. A device and no record of the day: the job calls push-send once, as the 07:00 job does.
insert into auth.sessions (id, user_id) values ('00000000-0000-4000-8000-00000000aaaa', :'u1');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, touch_screen, session_id, last_seen_at)
values (:'u1', 'https://web.push.apple.com/made-up', 'k', 'a', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)', true, '00000000-0000-4000-8000-00000000aaaa', now());
select pg_temp.ok((select count(*) from public.push_live_subscriptions(:'u1')) = 1, 'the phone is there');
select pg_temp.ok(pg_temp.job('2026-12-29 06:20Z') = 0, 'before 07:00 UTC the job sends nothing');
select pg_temp.ok(pg_temp.job('2026-12-29 07:20Z') = 1, 'at 07:20 the missing morning push is asked for');
select pg_temp.ok((select url like '%/functions/v1/push-send' and convert_from(body, 'UTF8')::jsonb = '{"trigger": "morning"}' and headers ->> 'x-cron-secret' = 'made-up' from net.http_request_queue), '…the same call as the morning''s own');

-- 5. Sent (push-send writes the day's record): no more calls that day, and again on the next one.
select public.notify_delivery(:'u1', 'morning_summary', 'Good morning', array['3 open tasks'], '{}', '2026-12-29 07:20:05Z');
select pg_temp.ok(pg_temp.job('2026-12-29 08:20Z') = 0, 'sent: the job calls nobody again that day');
select pg_temp.ok(pg_temp.job('2026-12-30 07:20Z') = 1, 'a new day has its own');
-- The Oslo day counts, not UTC's: 23:30 UTC on the 29th is the 30th in Oslo.
select pg_temp.ok(public.morning_catch_up('2026-12-29 23:30Z'), 'the day is Oslo''s');

-- 6. An account outside the owner lock is nobody's morning.
-- (First: a second account in the lock with a phone. push-send serves the owner alone, so that one never has a record.)
insert into auth.sessions (id, user_id) values ('00000000-0000-4000-8000-00000000cccc', :'u2');
insert into public.app_allowed_users (user_id) values (:'u2') on conflict do nothing;
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, touch_screen, session_id, last_seen_at)
values (:'u2', 'https://web.push.apple.com/made-up-3', 'k', 'a', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)', true, '00000000-0000-4000-8000-00000000cccc', now());
select pg_temp.ok(pg_temp.job('2026-12-29 09:20Z') = 0, 'the owner''s record is there: a second account''s phone asks for nothing');
delete from public.push_subscriptions where user_id = :'u2';
delete from public.app_allowed_users where user_id = :'u2';
select public.notify_delivery(:'u1', 'morning_summary', 'Good morning', array['1 open task'], '{}', '2026-12-31 07:00Z');
insert into auth.sessions (id, user_id) values ('00000000-0000-4000-8000-00000000bbbb', :'u2');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, touch_screen, session_id, last_seen_at)
values (:'u2', 'https://web.push.apple.com/made-up-2', 'k', 'a', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)', true, '00000000-0000-4000-8000-00000000bbbb', now());
select pg_temp.ok(not public.morning_catch_up('2026-12-31 07:20Z'), 'an account outside the owner lock is not looked at');

-- 7. One job's error stops neither the others nor the answer.
alter function public.notifications_daily(timestamptz) rename to notifications_daily_gone;
select pg_temp.ok(public.morning_catch_up('2027-01-05 07:20Z'), 'a broken job: the answer still comes');
select pg_temp.ok((select count(*) from public.notifications where kind = 'important_date' and due_on = '2027-01-05' and dedupe_key like '%:0') = 1, '…and the other job still ran');
alter function public.notifications_daily_gone(timestamptz) rename to notifications_daily;

-- 8. The log: 7 days stay (258 said 14; 261).
insert into cron.job_run_details (jobid, status, return_message, start_time, end_time)
select 1, 'succeeded', '1 row', now() - i * interval '1 day', now() - i * interval '1 day' + interval '1 second' from generate_series(0, 40) i;
insert into cron.job_run_details (jobid, status, return_message) values (1, 'failed', 'server restarted');
select pg_temp.ok(public.cron_log_tidy() between 33 and 34, 'rows older than 7 days go');
select pg_temp.ok((select count(*) from cron.job_run_details) between 8 and 9, 'the last 7 days and a row without a time stay');
select pg_temp.ok(public.cron_log_tidy() = 0, 'a second run finds nothing');
select pg_temp.ok((select schedule = '35 2 * * *' from cron.job where jobname = 'lascis-cron-log-tidy') and (select count(*) = 1 from cron.job where jobname = 'lascis-morning-catch-up' and schedule = '20 6-9 * * *'), 'one job each, at their times');

-- 9. Nothing of it is the browser's.
set local role authenticated;
do $$ begin perform public.morning_catch_up(now()); raise exception 'FAIL  the browser ran the catch-up'; exception when insufficient_privilege then raise notice 'ok  the browser can''t run the catch-up'; end $$;
do $$ begin perform public.cron_log_tidy(); raise exception 'FAIL  the browser cleaned the log'; exception when insufficient_privilege then raise notice 'ok  the browser can''t clean the log'; end $$;
reset role;
