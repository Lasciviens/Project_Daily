-- Migration 227 (the job day's answer in one transaction, its Undo, On leave cleared when a day stops being skipped),
-- after 225's scenarios, 129's real close stamp, 219 and 227 twice (scripts/verify-db-job-day.mjs). Job Power
-- (a2220000-…-b1, every day 08:00–16:00 from 10 days ago) is the owner's job (225's scenarios leave it marked).
-- Made-up titles only.
--   R  the runs
--   A  On leave goes when a day stops being skipped — for every writer
--   B  app_job_day_answer: Home / Office tick, On leave skips, In and Out kept, one transaction, the job only, its checks
--   U  app_job_day_undo: exactly what was there — status, marker, done date, details; never over a later change
create or replace function public.k_at(p uuid) returns timestamptz language sql security definer set search_path = '' as $$
  select completed_at from public.tasks where id = p
$$;
grant execute on function public.k_at(uuid) to authenticated;

-- ═══ R ═════════════════════════════════════════════════════════════════════
select j_ok((select count(*) from pg_trigger where tgname = 'trg_tasks_leave_clears') = 1
        and (select count(*) from pg_proc where proname in ('app_job_day_answer', 'app_job_day_undo', 'job_day_task', 'task_leave_clears')) = 4
        and not exists (select 1 from pg_proc where proname in ('app_job_day_answer', 'app_job_day_undo', 'job_day_task', 'task_leave_clears') and prosecdef)
        and not has_function_privilege('anon', 'public.app_job_day_answer(uuid, date, text, text, date)', 'execute')
        and has_function_privilege('authenticated', 'public.app_job_day_answer(uuid, date, text, text, date)', 'execute')
        and has_function_privilege('authenticated', 'public.app_job_day_undo(uuid, date, jsonb, jsonb)', 'execute')
        and j_job('a2220000-0000-4000-8000-0000000000b1'),
  'R1 227 ran twice: one trigger, four functions with the caller''s rights; the browser may answer and undo, anon may not');

select j_ok((w_day('a2220000-0000-4000-8000-0000000000b1', w_d(-7))).details = '{"in":"08:01"}'::jsonb
        and not exists (select 1 from public.tasks where details ->> 'where' = 'leave' and not (status = 'cancelled' and closed_reason is distinct from 'missed')),
  'R2 a day reopened before 227 with On leave still on it is cleaned once (In stays); no live day reads On leave');

-- ═══ A. On leave goes when a day stops being skipped ═════════════════════════
select public.repeat_day_task('a2220000-0000-4000-8000-0000000000b1', w_d(-9), w_d(0), '00000000-0000-0000-0000-000000000001');
update public.tasks set status = 'cancelled', closed_reason = null, details = '{"where":"leave","why":"Vacation","in":"08:00"}'
 where schedule_block_id = 'a2220000-0000-4000-8000-0000000000b1' and occurrence_date = w_d(-9);
set role authenticated;
do $$
declare p uuid := 'a2220000-0000-4000-8000-0000000000b1';
begin
  update public.tasks set status = 'open' where id = (w_day(p, w_d(-9))).id;
  perform j_ok((w_day(p, w_d(-9))).details = '{"in":"08:00"}'::jsonb,
    'A1 a skipped day reopened by any writer (Undo skip, the Work board, a Google pull …) loses On leave and its reason; In stays');
  update public.tasks set status = 'cancelled', closed_reason = null, details = '{"where":"leave"}' where id = (w_day(p, w_d(-9))).id;
  update public.tasks set status = 'done' where id = (w_day(p, w_d(-9))).id;
  perform j_ok((w_day(p, w_d(-9))).details is null, 'A2 …or ticked: nothing else left, the details are empty (null)');
  update public.tasks set status = 'cancelled', closed_reason = null, details = '{"where":"leave","why":"Sick"}' where id = (w_day(p, w_d(-9))).id;
  update public.tasks set closed_reason = 'missed' where id = (w_day(p, w_d(-9))).id;
  perform j_ok((w_day(p, w_d(-9))).details is null, 'A3 …or turned Missed (219''s Undo of a past day)');
  update public.tasks set closed_reason = null, details = '{"where":"leave","why":"Sick"}' where id = (w_day(p, w_d(-9))).id;
  update public.tasks set title = 'Job Power' where id = (w_day(p, w_d(-9))).id;
  perform j_ok((w_day(p, w_d(-9))).details = '{"why":"Sick","where":"leave"}'::jsonb, 'A4 a write that keeps the day skipped keeps On leave');
  update public.tasks set status = 'open', details = '{"where":"office"}' where id = (w_day(p, w_d(-9))).id;
  perform j_ok((w_day(p, w_d(-9))).details = '{"where":"office"}'::jsonb, 'A5 a day leaving its skip with another Where keeps that one');
end $$;
reset role;

-- ═══ B. The answer ═══════════════════════════════════════════════════════════
set role authenticated;
do $$
declare p uuid := 'a2220000-0000-4000-8000-0000000000b1'; r jsonb; v uuid;
begin
  perform public.app_repeat_day_details(p, w_d(-6 + 0), '{"in":"07:55"}');
  r := public.app_job_day_answer(p, w_d(-6), 'office', null);
  v := (r ->> 'taskId')::uuid;
  insert into public.w_keep values ('office', r);
  perform j_ok((w_task(v)).status = 'done' and (w_task(v)).details = '{"in":"07:55","where":"office"}'::jsonb
      and r -> 'after' ->> 'status' = 'done' and r -> 'before' ->> 'status' is not null,
    'B1 Office: the day ticked and Where set in one call; In logged before stays; the answer says before and after');
  r := public.app_job_day_answer(p, w_d(-4), 'leave', 'Vacation in Bergen');
  v := (r ->> 'taskId')::uuid;
  insert into public.w_keep values ('leave', r);
  perform j_ok((w_task(v)).status = 'cancelled' and (w_task(v)).closed_reason is null
      and (w_task(v)).details = '{"why":"Vacation in Bergen","where":"leave"}'::jsonb,
    'B2 On leave: the day skipped, Where leave and the reason (another category''s old keys left out)');
  perform j_ok(j_err(format('select public.app_job_day_answer(%L, %L, ''home'', ''x'')', p, w_d(-3))) like '22023%'
      and j_err(format('select public.app_job_day_answer(%L, %L, ''garden'', null)', p, w_d(-3))) like '22023%'
      and j_err(format('select public.app_job_day_answer(%L, %L, ''leave'', %L)', p, w_d(-3), repeat('a', 101))) like '22023%',
    'B3 a reason only with On leave, the three answers only, a reason of at most 100 characters — refused, nothing written');
  perform j_ok((w_day(p, w_d(-3))).details is null or (w_day(p, w_d(-3))).details ->> 'where' is distinct from 'leave',
    'B3 …the refused long reason left no half-done skip (one transaction)');
  perform j_ok(j_err(format('select public.app_job_day_answer(%L, %L, ''office'', null)', 'a2250000-0000-4000-8000-0000000000c1', w_d(-3))) like '22023 Only your job%',
    'B4 another Work repeat (not the job) is never answered here');
  perform j_ok(j_err(format('select public.app_job_day_answer(%L, %L, ''office'', null, %L)', p, w_d(-3), w_d(1))) like '22023%'
      and j_err(format('select public.app_job_day_answer(%L, %L, ''office'', null, %L)', p, w_d(-3), w_d(-5))) like '22023%'
      and j_err(format('select public.app_job_day_answer(%L, %L, ''leave'', null, %L)', p, w_d(-3), w_d(-3))) like '22023%',
    'B5 a done day only between the day and today, and only for Home or Office');
  r := public.app_job_day_answer(p, w_d(-2), 'home', null, w_d(-2));
  perform j_ok(((w_task((r ->> 'taskId')::uuid)).completed_at at time zone 'Europe/Oslo')::date = w_d(-2),
    'B6 p_done_on dates the tick to its day (the owner''s choice for Check your day''s past days — off by default)');
end $$;
select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false);
do $$
begin
  perform j_ok(j_err(format('select public.app_job_day_answer(%L, %L, ''office'', null)', 'a2220000-0000-4000-8000-0000000000b1', w_d(-1))) like '22023 Only your job%',
    'B7 another account can''t answer the owner''s job');
  perform j_ok(public.job_day_task('a2220000-0000-4000-8000-0000000000b1', w_d(-6)) is null
      and not exists (select 1 from pg_proc where proname = 'job_day_task' and pronargs <> 2),
    'B7 …and the day-task helper only ever finds the caller''s own (auth.uid(); it takes no account)');
end $$;
select set_config('test.uid', 'none', false);
do $$
begin
  perform j_ok(j_err(format('select public.app_job_day_answer(%L, %L, ''office'', null)', 'a2220000-0000-4000-8000-0000000000b1', w_d(-1))) like '28000%'
      and j_err(format('select public.app_job_day_undo(%L, %L, null, %L)', 'a2220000-0000-4000-8000-0000000000b1', w_d(-1), '{}')) like '28000%',
    'B8 nobody signed in: refused');
end $$;
select set_config('test.uid', '', false);
reset role;

-- A day already done keeps its own done time: p_done_on dates only the tick the answer makes (owner, 14.12.2026:
-- "on that day").
update public.tasks set status = 'done' where schedule_block_id = 'a2220000-0000-4000-8000-0000000000b1' and occurrence_date = w_d(-9);
update public.tasks set completed_at = w_at(-9, '13:00') where schedule_block_id = 'a2220000-0000-4000-8000-0000000000b1' and occurrence_date = w_d(-9);
set role authenticated;
do $$
declare r jsonb;
begin
  r := public.app_job_day_answer('a2220000-0000-4000-8000-0000000000b1', w_d(-9), 'home', null, w_d(-9));
  perform j_ok(k_at((r ->> 'taskId')::uuid) = w_at(-9, '13:00') and (w_task((r ->> 'taskId')::uuid)).details ->> 'where' = 'home',
    'B9 a day already done answered Home with its day: Where set, its own done time kept (only a tick the answer makes is dated)');
end $$;
reset role;

-- ═══ U. Its Undo ═════════════════════════════════════════════════════════════
-- A past day ticked on its own day (done at 14:00 that day), then answered On leave: Undo puts back done AND that time.
select public.repeat_day_task('a2220000-0000-4000-8000-0000000000b1', w_d(-8), w_d(0), '00000000-0000-0000-0000-000000000001');
update public.tasks set status = 'done' where schedule_block_id = 'a2220000-0000-4000-8000-0000000000b1' and occurrence_date = w_d(-8);
update public.tasks set completed_at = w_at(-8, '14:00') where schedule_block_id = 'a2220000-0000-4000-8000-0000000000b1' and occurrence_date = w_d(-8);
set role authenticated;
do $$
declare p uuid := 'a2220000-0000-4000-8000-0000000000b1'; r jsonb; u jsonb; v uuid;
begin
  r := public.app_job_day_answer(p, w_d(-8), 'leave', 'Sick');
  v := (r ->> 'taskId')::uuid;
  perform j_ok((w_task(v)).status = 'cancelled' and r -> 'before' ->> 'status' = 'done', 'U setup: a ticked past day answered On leave');
  u := public.app_job_day_undo(p, w_d(-8), r -> 'before', r -> 'after');
  perform j_ok((u ->> 'changed')::boolean and (w_task(v)).status = 'done' and k_at(v) = w_at(-8, '14:00') and (w_task(v)).details is null,
    'U1 Undo: done again, on its own day at its own time (not today), with no leave left');
  perform j_ok(u ->> 'status' = 'done' and not (u ->> 'missed')::boolean, 'U1 …and its answer says what the day is now (done), for the toast');
  u := public.app_job_day_undo(p, w_d(-8), r -> 'before', r -> 'after');
  perform j_ok(not (u ->> 'changed')::boolean and (w_task(v)).status = 'done', 'U2 a second Undo changes nothing');
  -- Office over a day On leave, then Undo: skipped On leave again, with its reason.
  r := public.app_job_day_answer(p, w_d(-4), 'office', null);
  perform j_ok((w_task((r ->> 'taskId')::uuid)).status = 'done' and (w_task((r ->> 'taskId')::uuid)).details = '{"where":"office"}'::jsonb,
    'U3 setup: Office over On leave ticks it (the reason goes)');
  u := public.app_job_day_undo(p, w_d(-4), r -> 'before', r -> 'after');
  perform j_ok(u ->> 'status' = 'cancelled' and not (u ->> 'missed')::boolean, 'U3 …the answer says skipped (cancelled, not missed)');
  perform j_ok((w_task((r ->> 'taskId')::uuid)).status = 'cancelled' and (w_task((r ->> 'taskId')::uuid)).closed_reason is null
      and (w_task((r ->> 'taskId')::uuid)).details = '{"why":"Vacation in Bergen","where":"leave"}'::jsonb,
    'U3 …Undo: skipped On leave again, with its reason');
  -- A later change: Undo leaves it alone.
  r := public.app_job_day_answer(p, w_d(-1), 'home', null);
  perform public.app_repeat_day_details(p, w_d(-1), '{"where":"office","in":"09:00"}');
  u := public.app_job_day_undo(p, w_d(-1), r -> 'before', r -> 'after');
  perform j_ok(not (u ->> 'changed')::boolean and (w_day(p, w_d(-1))).details = '{"in":"09:00","where":"office"}'::jsonb,
    'U4 an Undo after a later change never overwrites it');
  -- Input checked: a forged "before" is refused.
  r := public.app_job_day_answer(p, w_d(-5), 'office', null);
  perform j_ok(j_err(format('select public.app_job_day_undo(%L, %L, %L, %L)', p, w_d(-5), '{"status":"gone"}', r -> 'after')) like '22023%'
      and j_err(format('select public.app_job_day_undo(%L, %L, %L, %L)', p, w_d(-5), '{"status":"open","closedReason":"missed"}', r -> 'after')) like '22023%'
      and j_err(format('select public.app_job_day_undo(%L, %L, %L, %L)', p, w_d(-5), '{"status":"open","details":{"where":"garden"}}', r -> 'after')) like '22023%'
      and j_err(format('select public.app_job_day_undo(%L, %L, %L, %L)', p, w_d(-5), jsonb_build_object('status', 'done', 'completedAt', now() + interval '2 days'), r -> 'after')) like '22023%',
    'U5 a "before" that isn''t one (a status not in the list, the missed marker on an open day, details the rule refuses, a close ahead) is refused');
end $$;
select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false);
do $$
declare before_ jsonb := to_jsonb((w_day('a2220000-0000-4000-8000-0000000000b1', w_d(-5))).details);
begin
  perform j_ok(not ((public.app_job_day_undo('a2220000-0000-4000-8000-0000000000b1', w_d(-5), '{"status":"open"}', jsonb_build_object('status', 'done', 'details', before_))) ->> 'changed')::boolean
      and (w_day('a2220000-0000-4000-8000-0000000000b1', w_d(-5))).status = 'done',
    'U6 another account''s Undo can''t reach the owner''s day');
end $$;
select set_config('test.uid', '', false);
reset role;
-- A day that was no task yet: Undo is Undo skip / Not done (a past day Missed again — 219).
set role authenticated;
do $$
declare p uuid := 'a2220000-0000-4000-8000-0000000000b1'; r jsonb; u jsonb;
begin
  perform j_ok(w_day(p, w_d(-10)) is null, 'U7 setup: the repeat''s first day is no task yet');
  r := public.app_job_day_answer(p, w_d(-10), 'office', null);
  perform j_ok(r -> 'before' = 'null'::jsonb and (w_day(p, w_d(-10))).status = 'done', 'U7 …answered Office: made and ticked; nothing before');
  u := public.app_job_day_undo(p, w_d(-10), r -> 'before', r -> 'after');
  perform j_ok((u ->> 'changed')::boolean and (w_day(p, w_d(-10))).status = 'cancelled' and (w_day(p, w_d(-10))).closed_reason = 'missed'
      and (w_day(p, w_d(-10))).details is null,
    'U7 …Undo: Missed again on its day (219), no Where left');
  perform j_ok(u ->> 'status' = 'cancelled' and (u ->> 'missed')::boolean, 'U7 …and the answer says back to missed');
end $$;
reset role;
