-- ═══════════════════════════════════════════════════════════════════════════
-- 261 — The timed jobs' log is small at once, and stays small.
--
-- Why (29.12.2026): cron.job_run_details had 62 664 rows in 71 MB, a third of the database. pg_cron reads all of it at every
-- start of the server: 70 MB in one go, by far the largest read of that morning, just when the server came back and had the
-- least to spare. 258 takes the old rows away every night, but a table's file only gets shorter from its end, where the newest
-- rows stand: it would have stayed at 71 MB for two more weeks.
--
-- 1. Once, here: the last 7 days are put aside, the table is emptied (TRUNCATE gives the file back at once) and they are put
--    back: about 6 500 rows, 3 MB. The morning of the 29.12. is among them. Not allowed to empty it, or somebody holds it for
--    longer than the deploy waits: nothing is lost, the old rows go as 258 does it, and the file gets shorter within a week.
-- 2. From now on: cron_log_tidy() keeps 7 days instead of 14 (pg_cron's own documentation keeps 7).
--
-- Security: no new function or grant (cron_log_tidy() is 258's, the server's own); only pg_cron's log is touched. A second run
-- does the same again and keeps the same rows.
-- ═══════════════════════════════════════════════════════════════════════════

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
              where coalesce(d.end_time, d.start_time) < now() - interval '7 days'
                 or (d.end_time is null and d.start_time is null and d.runid < (select max(m.runid) - 10000 from cron.job_run_details m))$q$;
  get diagnostics v_n = row_count;
  return v_n;
end
$$;
revoke all on function public.cron_log_tidy() from public, anon, authenticated;
grant execute on function public.cron_log_tidy() to service_role;
comment on function public.cron_log_tidy() is
  'Takes the timed jobs'' log rows older than 7 days away (258, 261): nothing else ever cleans cron.job_run_details.';

do $$
declare
  v_put integer;
  v_back integer;
begin
  if to_regclass('cron.job_run_details') is null then return; end if;
  -- A sub-transaction: whatever goes wrong in it, the log stands as it was.
  begin
    -- Every user's rows or none: if this role only saw its own (row level security), the copy fails here instead of leaving
    -- out rows that the TRUNCATE would take.
    perform set_config('row_security', 'off', true);
    -- Held from here on: a run that ends meanwhile waits a moment and finds its row again.
    execute 'lock table cron.job_run_details in access exclusive mode';
    execute $q$create temp table job_log_kept on commit drop as
                 select * from cron.job_run_details where coalesce(end_time, start_time, now()) >= now() - interval '7 days'$q$;
    get diagnostics v_put = row_count;
    execute 'truncate table cron.job_run_details';
    execute 'insert into cron.job_run_details select * from job_log_kept';
    get diagnostics v_back = row_count;
    if v_back <> v_put then raise exception 'job log: % of % rows came back', v_back, v_put; end if;
    execute 'drop table job_log_kept';
    raise notice '261: the timed jobs'' log keeps its last 7 days, % rows', v_back;
  exception when others then
    raise notice '261: the log could not be emptied at once (%), its old rows go instead', sqlstate;
    perform public.cron_log_tidy();
  end;
end $$;
