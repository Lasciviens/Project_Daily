-- ═══════════════════════════════════════════════════════════════════════════
-- 258 — A missed morning is made up for, and the timed jobs' log is kept short.
--
-- Why (29.12.2026): the database stood still from shortly before 07:00 to 08:11 Oslo time. pg_cron starts a job once, at
-- its minute: the morning push (07:00 UTC) and whatever was due in that hour simply did not happen that day. And
-- cron.job_run_details, which nothing ever cleaned, held 62 664 rows since July: 71 MB, a third of the database, read
-- from end to end at every start of the server.
--
-- 1. morning_catch_up(now) — at :20 from 06:20 to 09:20 UTC. When the night was missed, its jobs that write notices are run
--    now (notifications_daily 05:40, deadlines_daily 05:42, connections_check 05:50). Missed: the last of them has not
--    finished this Oslo day (connection_checks, 248). After a normal night nothing runs again: an ordinary morning is as it
--    was. It answers whether this day's morning push is still missing.
-- 2. The job sends it then, exactly as the 07:00 job does. push-send itself keeps it to one a day: the record of the day
--    (morning_summary) is the guard, a second call finds it and sends nothing.
-- 3. cron_log_tidy() — nightly: the log's rows older than 14 days go. The file gets smaller by itself once its end is
--    empty (autovacuum), about two weeks after this first ran.
--
-- Security: both functions are the server's (pg_cron, the service role), take no text and make no outside call; the send
-- is the job's own line, the same address and secret as 068's. No new table, nothing the browser can call or read.
-- An error in one of the night's jobs stops neither the others nor the answer.
-- Safe to re-run. No BEGIN/COMMIT: the deploy runs it as one transaction.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.morning_catch_up(p_now timestamptz default now())
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_today date := (p_now at time zone 'Europe/Oslo')::date;
begin
  if exists (select 1 from public.app_allowed_users a
              where not exists (select 1 from public.connection_checks c
                                 where c.user_id = a.user_id and (c.checked_at at time zone 'Europe/Oslo')::date = v_today)) then
    begin
      perform public.notifications_daily(p_now);
    exception when others then
      raise warning 'morning_catch_up: notifications_daily (%)', sqlstate;
    end;
    begin
      perform public.deadlines_daily(p_now);
    exception when others then
      raise warning 'morning_catch_up: deadlines_daily (%)', sqlstate;
    end;
    begin
      perform public.connections_check(p_now);
    exception when others then
      raise warning 'morning_catch_up: connections_check (%)', sqlstate;
    end;
  end if;
  -- Missing: its own time is over, there is a device, and the day has no record of it. push-send serves one account, the
  -- owner's: a second one in the lock never gets a record, so one record of the day is enough.
  return (p_now at time zone 'UTC')::time >= time '07:05'
     and exists (select 1 from public.app_allowed_users a where exists (select 1 from public.push_live_subscriptions(a.user_id)))
     and not exists (select 1 from public.app_allowed_users a join public.notifications n on n.user_id = a.user_id
                      where n.dedupe_key = 'morning_summary:' || to_char(v_today, 'YYYY-MM-DD'));
end
$$;
revoke all on function public.morning_catch_up(timestamptz) from public, anon, authenticated;
grant execute on function public.morning_catch_up(timestamptz) to service_role;
comment on function public.morning_catch_up(timestamptz) is
  'Runs the night''s notice jobs that a standstill of the database left out, and says whether today''s morning push is still missing (258).';

select cron.unschedule('lascis-morning-catch-up')
 where exists (select 1 from cron.job where jobname = 'lascis-morning-catch-up');
select cron.schedule('lascis-morning-catch-up', '20 6-9 * * *', $cron$
  select net.http_post(
    url := 'https://hsaedwwqpcjizeozjbch.supabase.co/functions/v1/push-send',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'PUSH_CRON_SECRET'), '')
    ),
    body := jsonb_build_object('trigger', 'morning')
  )
  where public.morning_catch_up(now());
$cron$);

create or replace function public.cron_log_tidy()
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_n integer := 0;
begin
  -- pg_cron's own table: absent in a database without it, and its place is pg_cron's to change.
  if to_regclass('cron.job_run_details') is null then return 0; end if;
  execute $q$delete from cron.job_run_details d
              where coalesce(d.end_time, d.start_time) < now() - interval '14 days'
                 or (d.end_time is null and d.start_time is null and d.runid < (select max(m.runid) - 20000 from cron.job_run_details m))$q$;
  get diagnostics v_n = row_count;
  return v_n;
end
$$;
revoke all on function public.cron_log_tidy() from public, anon, authenticated;
grant execute on function public.cron_log_tidy() to service_role;
comment on function public.cron_log_tidy() is
  'Takes the timed jobs'' log rows older than 14 days away (258): nothing else ever cleans cron.job_run_details.';

select cron.unschedule('lascis-cron-log-tidy')
 where exists (select 1 from cron.job where jobname = 'lascis-cron-log-tidy');
select cron.schedule('lascis-cron-log-tidy', '35 2 * * *', $cron$select public.cron_log_tidy();$cron$);

do $$
declare
  f text;
begin
  foreach f in array array['public.morning_catch_up(timestamptz)', 'public.cron_log_tidy()'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception 'Migration 258 assertion failed: the browser can call %', f;
    end if;
  end loop;
end $$;
