-- Migration 225 (the job day's question on tick: My job, On leave and its reason, a trip logs the job's day) on the
-- item chain with 210, 211, 215 and 222, after 222's own scenarios ran with no job marked and 225 ran twice
-- (scripts/verify-db-job-day.mjs). Setup and checks run as the superuser; app calls as `authenticated` (test.uid picks
-- the caller: unset = the owner, user 2 = another allowed account, 'none' = no user). Days are counted from today's Oslo
-- date. Made-up titles only. The owner's "Job Power" (a2220000-…-b1, every day 08:00–16:00 from 10 days ago) and user
-- 2's "Other job" (…-b2) come from the work log's scenarios.
--   R  the runs
--   J  My job: one per account for every writer, only a Work repeat, Undo's answer, another account, nobody signed in
--   C  the details check: On leave, its reason (bounds, only beside leave), 222's keys as before
--   L  a skipped day holds On leave and its reason (the day's task, a split-off day too)
--   T  a trip logs the job's day — never another Work repeat's or a dated Work item; with no job, 222's rule
create or replace function public.j_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
grant execute on function public.j_ok(boolean, text) to authenticated;
create or replace function public.j_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'written';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end $$;
grant execute on function public.j_err(text) to authenticated;
-- Read as the superuser sees it.
create or replace function public.j_job(p uuid) returns boolean language sql security definer set search_path = '' as $$
  select is_job from public.schedule_blocks where id = p
$$;
grant execute on function public.j_job(uuid) to authenticated;
create or replace function public.j_jobs(p_user uuid) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.schedule_blocks where user_id = p_user and is_job
$$;
grant execute on function public.j_jobs(uuid) to authenticated;

-- ═══ R. The runs ═════════════════════════════════════════════════════════════
select j_ok(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_blocks'
                     and column_name = 'is_job' and is_nullable = 'NO' and column_default = 'false')
        and (select count(*) from pg_indexes where indexname = 'schedule_blocks_one_job') = 1
        and (select count(*) from pg_trigger where tgname = 'trg_schedule_blocks_one_job') = 1
        and not exists (select 1 from public.schedule_blocks where is_job),
  'R1 225 ran twice: one column (false for every repeat), one index, one trigger; no repeat is a job by itself');
select j_ok((select count(*) from pg_proc where proname in ('app_set_job', 'schedule_blocks_one_job')) = 2
        and not exists (select 1 from pg_proc where proname in ('app_set_job', 'schedule_blocks_one_job', 'app_work_trip', 'task_details_ok') and prosecdef)
        and not has_function_privilege('anon', 'public.app_set_job(uuid, boolean)', 'execute')
        and has_function_privilege('authenticated', 'public.app_set_job(uuid, boolean)', 'execute')
        and not exists (select 1 from public.tasks where details is not null and not public.task_details_ok(details)),
  'R2 the functions with the caller''s rights; the browser may set the job, anon may not; every stored detail still valid');

-- ═══ Setup: an earlier Work repeat (Standup, 07:00), a Work repeat of user 2's, a Daily repeat ═══
insert into public.schedule_blocks (id, user_id, title, days_of_week, start_time, end_time, category, effective_from, except_dates,
                                    repeat_kind, google_target, domain, priority, busy) values
  ('a2250000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000001', 'Standup', '{0,1,2,3,4,5,6}', '07:00', '07:15',
   'work', w_d(-10), '{}', 'weekly', 'none', 'work', 'medium', true),
  ('a2250000-0000-4000-8000-0000000000c2', '00000000-0000-0000-0000-000000000002', 'Late shift', '{0,1,2,3,4,5,6}', '15:00', '23:00',
   'work', w_d(-10), '{}', 'weekly', 'none', 'work', 'medium', true);

-- ═══ T0. No job marked: 222's rule — the earliest Work repeat's day ═══════════
set role authenticated;
do $$
declare r jsonb;
begin
  r := public.app_work_trip(w_d(-3), 'to', w_at(-3, '08:10'));
  perform j_ok((r ->> 'taskId')::uuid = (w_day('a2250000-0000-4000-8000-0000000000c1', w_d(-3))).id and r ->> 'title' = 'Standup',
    'T0 no job marked: a trip logs the earliest Work repeat''s day, as 222 does (Standup at 07:00 before Job Power at 08:00)');
  perform public.app_work_trip_undo((r ->> 'taskId')::uuid, r -> 'after', r -> 'before');
end $$;

-- ═══ J. My job ═══════════════════════════════════════════════════════════════
do $$
declare jp uuid := 'a2220000-0000-4000-8000-0000000000b1'; st uuid := 'a2250000-0000-4000-8000-0000000000c1'; r jsonb;
begin
  r := public.app_set_job(jp, true);
  perform j_ok(j_job(jp) and j_jobs('00000000-0000-0000-0000-000000000001') = 1 and r -> 'previous' = 'null'::jsonb
      and (r ->> 'was')::boolean = false and (r ->> 'on')::boolean,
    'J1 Job Power becomes the job; the answer says there was none before (Undo takes the mark off)');
  r := public.app_set_job(st, true);
  perform j_ok(j_job(st) and not j_job(jp) and j_jobs('00000000-0000-0000-0000-000000000001') = 1 and (r ->> 'previous')::uuid = jp,
    'J2 one at a time: marking Standup takes the mark off Job Power; the answer names Job Power (Undo marks it again)');
  r := public.app_set_job(jp, true);
  perform j_ok(j_job(jp) and not j_job(st) and (r ->> 'previous')::uuid = st, 'J2 …and back');
  perform j_ok(j_err(format('select public.app_set_job(%L, true)', 'a2220000-0000-4000-8000-0000000000b3')) like '22023 Only a Work repeat can be your job%'
      and j_job(jp),
    'J3 a repeat of another category (Morning walk) can''t be the job; the job stays');
  r := public.app_set_job(jp, false);
  perform j_ok(not j_job(jp) and j_jobs('00000000-0000-0000-0000-000000000001') = 0 and (r ->> 'was')::boolean,
    'J4 off: no job (Undo marks it again)');
  r := public.app_set_job(jp, false);
  perform j_ok(not j_job(jp) and r -> 'previous' = 'null'::jsonb, 'J4 …a second off changes nothing');
  perform j_ok(j_err(format('select public.app_set_job(%L, null)', jp)) like '22023%' and j_err('select public.app_set_job(null, true)') like '22023%',
    'J5 a repeat and on or off are needed');
end $$;
reset role;

-- Every writer, not only app_set_job: the trigger keeps one job and only a Work one.
set role authenticated;
do $$
declare jp uuid := 'a2220000-0000-4000-8000-0000000000b1'; st uuid := 'a2250000-0000-4000-8000-0000000000c1';
begin
  update public.schedule_blocks set is_job = true where id = jp;
  update public.schedule_blocks set is_job = true where id = st;
  perform j_ok(j_job(st) and not j_job(jp) and j_jobs('00000000-0000-0000-0000-000000000001') = 1,
    'J6 a direct write (any writer) keeps one job: the other loses the mark');
  update public.schedule_blocks set category = 'daily' where id = st;
  perform j_ok(not j_job(st) and j_jobs('00000000-0000-0000-0000-000000000001') = 0,
    'J7 a job whose category leaves Work is no job any more');
  update public.schedule_blocks set category = 'work' where id = st;
  perform j_ok(not j_job(st), 'J7 …and coming back to Work doesn''t mark it again');
  update public.schedule_blocks set is_job = true where id = 'a2220000-0000-4000-8000-0000000000b3';
  perform j_ok(not j_job('a2220000-0000-4000-8000-0000000000b3'), 'J8 a Daily repeat written as the job stays no job');
  insert into public.schedule_blocks (id, user_id, title, days_of_week, start_time, end_time, category, effective_from, except_dates,
                                      repeat_kind, google_target, domain, priority, busy, is_job) values
    ('a2250000-0000-4000-8000-0000000000c3', '00000000-0000-0000-0000-000000000001', 'Side gig', '{6}', '10:00', '12:00', 'work', w_d(-10), '{}', 'weekly', 'none', 'work', 'medium', true, true);
  perform j_ok(j_job('a2250000-0000-4000-8000-0000000000c3') and j_jobs('00000000-0000-0000-0000-000000000001') = 1,
    'J9 a new repeat made as the job is the one job');
  perform public.app_set_job(jp, true);
  perform j_ok(j_job(jp) and not j_job('a2250000-0000-4000-8000-0000000000c3'), 'J9 …until another is marked');
end $$;
reset role;
select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
begin
  perform j_ok(j_err(format('select public.app_set_job(%L, false)', 'a2220000-0000-4000-8000-0000000000b1')) like 'P0002%'
      and j_job('a2220000-0000-4000-8000-0000000000b1'),
    'J10 another account can''t reach the owner''s repeat: "not there", the owner''s job stays');
  perform public.app_set_job('a2250000-0000-4000-8000-0000000000c2', true);
  perform j_ok(j_job('a2250000-0000-4000-8000-0000000000c2') and j_job('a2220000-0000-4000-8000-0000000000b1')
      and j_jobs('00000000-0000-0000-0000-000000000002') = 1 and j_jobs('00000000-0000-0000-0000-000000000001') = 1,
    'J11 one job per account: user 2 marking its own leaves the owner''s');
  perform public.app_set_job('a2250000-0000-4000-8000-0000000000c2', false);
end $$;
reset role;
select set_config('test.uid', 'none', false);
set role authenticated;
do $$
begin
  perform j_ok(j_err(format('select public.app_set_job(%L, true)', 'a2220000-0000-4000-8000-0000000000b1')) like '28000%',
    'J12 nobody signed in: refused');
end $$;
reset role;
select set_config('test.uid', '', false);

-- ═══ C. The details check: On leave and its reason ═══════════════════════════
insert into public.tasks (id, user_id, title, domain, section, status, due_date) values
  ('a2250000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000001', 'Check row', 'work', 'backlog', 'open', w_d(-30));
set role authenticated;
do $$
declare u text := 'update public.tasks set details = %L::jsonb where id = ''a2250000-0000-4000-8000-000000000001''';
begin
  perform j_ok(j_err(format(u, '{"where":"leave"}')) = 'written' and j_err(format(u, '{"where":"leave","why":"Vacation"}')) = 'written'
      and j_err(format(u, '{"category":"work","where":"leave","why":"Sick — fever, stayed home"}')) = 'written'
      and j_err(format(u, '{"where":"leave","in":"08:00","why":"Doctor"}')) = 'written',
    'C1 Where may be leave, with or without a reason (a Work item with no slot keeps its category; a time logged before stays)');
  perform j_ok(j_err(format(u, '{"why":"Vacation"}')) like '23514%' and j_err(format(u, '{"where":"home","why":"Vacation"}')) like '23514%'
      and j_err(format(u, '{"where":"office","why":"x"}')) like '23514%',
    'C2 a reason only beside On leave');
  perform j_ok(j_err(format(u, '{"where":"leave","why":""}')) like '23514%' and j_err(format(u, '{"where":"leave","why":"   "}')) like '23514%'
      and j_err(format(u, jsonb_build_object('where', 'leave', 'why', repeat('a', 101))::text)) like '23514%'
      and j_err(format(u, jsonb_build_object('where', 'leave', 'why', repeat('a', 100))::text)) = 'written'
      and j_err(format(u, '{"where":"leave","why":"a\nb"}')) like '23514%'
      and j_err(format(u, jsonb_build_object('where', 'leave', 'why', 'Vac' || chr(8203) || 'ation')::text)) like '23514%'
      and j_err(format(u, '{"where":"leave","why":7}')) like '23514%' and j_err(format(u, '{"where":"leave","why":["x"]}')) like '23514%',
    'C3 the reason: 1–100 characters, not only spaces, no control or invisible character, a text');
  perform j_ok(j_err(format(u, '{"where":"leave","why":"x","with":["Ola"]}')) like '23514%'
      and j_err(format(u, '{"category":"media","type":"movie","why":"x"}')) like '23514%'
      and j_err(format(u, '{"category":"games","why":"x"}')) like '23514%' and j_err(format(u, '{"category":"daily","where":"leave"}')) like '23514%',
    'C4 On leave and its reason are Work''s: never beside Media''s or Games'' keys, never under another category');
  perform j_ok(j_err(format(u, '{"where":"garden"}')) like '23514%' and j_err(format(u, '{"where":"Leave"}')) like '23514%'
      and j_err(format(u, '{"where":"home","in":"08:12","out":"16:05"}')) = 'written'
      and j_err(format(u, '{"category":"media","type":"cinema","with":["Ola"],"cost":{"amount":149.5,"currency":"NOK"},"seats":"H12","booking":"AB12","cinema":"Ringen kino"}')) = 'written',
    'C5 the rest as before: home, office or leave only (case included); 222''s log and 215''s cinema trip are taken');
end $$;
reset role;

-- ═══ L. A skipped day holds On leave and its reason ══════════════════════════
set role authenticated;
do $$
declare jp uuid := 'a2220000-0000-4000-8000-0000000000b1'; r jsonb; t public.tasks;
begin
  r := public.app_repeat_day(jp, w_d(-7), 'skip', w_d(0));
  perform public.app_repeat_day_details(jp, w_d(-7), '{"where":"leave","why":"Vacation"}');
  t := w_task((r ->> 'taskId')::uuid);
  perform j_ok(t.status = 'cancelled' and t.closed_reason is null and t.details = '{"why":"Vacation","where":"leave"}'::jsonb,
    'L1 On leave: the day is skipped and its task keeps Where leave and the reason');
  perform public.app_repeat_day_details(jp, w_d(-7), null);
  perform public.app_repeat_day(jp, w_d(-7), 'undo', w_d(0));
  t := w_task((r ->> 'taskId')::uuid);
  perform j_ok(t.status <> 'cancelled' or t.closed_reason = 'missed', 'L2 Undo: the details back and the day no longer skipped');
  perform j_ok(t.details is null, 'L2 …and nothing of the leave left');
  r := public.app_repeat_day(jp, w_d(0), 'skip', w_d(0));
  perform public.app_repeat_day_details(jp, w_d(0), '{"where":"leave"}');
  perform j_ok((w_task((r ->> 'taskId')::uuid)).details = '{"where":"leave"}'::jsonb and (w_task((r ->> 'taskId')::uuid)).status = 'cancelled',
    'L3 today''s day skipped (its own item, 142) holds On leave with no reason too');
end $$;

-- ═══ T. A trip logs the job's day ════════════════════════════════════════════
do $$
declare jp uuid := 'a2220000-0000-4000-8000-0000000000b1'; r jsonb;
begin
  perform j_ok(j_job(jp), 'T setup: Job Power is the job');
  r := public.app_work_trip(w_d(-3), 'to', w_at(-3, '08:05'));
  perform j_ok((r ->> 'taskId')::uuid = (w_day(jp, w_d(-3))).id and r ->> 'title' = 'Job Power'
      and (w_day('a2250000-0000-4000-8000-0000000000c1', w_d(-3))).details is null,
    'T1 a trip logs the job''s day, never the earlier Work repeat''s (Standup)');
  perform j_ok(j_err(format('select public.app_work_trip(%L, ''to'', %L)', w_d(-15), w_at(-15, '08:30'))) like 'P0002 No work day on%',
    'T2 a day the job doesn''t have is no work day — a dated Work item that day (Workshop) is never taken for it');
  perform j_ok(j_err(format('select public.app_work_trip(%L, ''to'', %L)', w_d(0), w_at(0, '00:01'))) like 'P0002 No work day on%',
    'T3 the job''s day skipped (On leave) is no work day, though Standup has the day');
  r := public.app_set_job(jp, false);
  r := public.app_work_trip(w_d(-8), 'to', w_at(-8, '08:20'));
  perform j_ok((r ->> 'taskId')::uuid = (w_day('a2250000-0000-4000-8000-0000000000c1', w_d(-8))).id,
    'T4 no job marked again: 222''s rule (the earliest Work repeat)');
  r := public.app_work_trip(w_d(-15), 'from', w_at(-15, '17:00'));
  perform j_ok(r ->> 'title' = 'Workshop', 'T4 …and a dated Work item again');
  perform public.app_set_job(jp, true);
end $$;
reset role;
select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare r jsonb;
begin
  r := public.app_work_trip(w_d(-3), 'to', w_at(-3, '08:55'));
  perform j_ok((w_task((r ->> 'taskId')::uuid)).user_id = '00000000-0000-0000-0000-000000000002'
      and (w_task((r ->> 'taskId')::uuid)).schedule_block_id = 'a2220000-0000-4000-8000-0000000000b2',
    'T5 another account with no job: its own earliest Work repeat, never the owner''s job');
end $$;
reset role;
select set_config('test.uid', '', false);
select j_ok((select count(*) from public.audit_logs where table_name = 'schedule_blocks' and operation = 'UPDATE'
               and row_id = 'a2220000-0000-4000-8000-0000000000b1' and new_data ? 'is_job') >= 2,
  'T6 every job change is an audited change of the repeat (Developer → Activity can undo it)');
