-- 227 · The job day's answer in one transaction, and On leave cleared when a day stops being skipped (deep review of
-- 225 after it went live; owner, 12.12.2026: "it should ask me if I was home or office and 3d option is on leave
-- (when choosed ask why -optional)" … "And lastly mark it skipped").
--
-- A. A day On leave is a skipped day. When a task leaves "skipped" (status cancelled without closed_reason 'missed')
--    — Undo skip in the row's ⋯, the Work board, a Google Tasks pull, Developer → Activity's undo, the job day's own
--    Undo, any writer — its `where: 'leave'` and `why` go with it (trg_tasks_leave_clears), so a live or done day never
--    reads "On leave". In and Out stay. Days reopened before 227 are cleaned once here.
-- B. app_job_day_answer(p_plan, p_day, p_answer, p_why, p_done_on): the question's answer as ONE write — the day ticked
--    (Home / Office) or skipped (On leave) through 156/219's app_repeat_day, and its Where (and reason) set — so a
--    failure leaves nothing half done. Only the caller's job (schedule_blocks.is_job, 225) answers it. It returns what
--    the day was before (status, closed_reason, completed_at, details; null when the day was no task yet) and what it
--    is now, for Undo. `p_done_on` dates the tick it makes to that day (between the day and today; owner, 14.12.2026,
--    asked whether a past work day answered Home or Office counts as done on that day or today: "on that day") — the
--    browser sends the day itself for a day before today and null for today (done now); a day already done keeps its
--    own done time.
-- C. app_job_day_undo(p_plan, p_day, p_before, p_after): puts back exactly what the answer read — the status, its
--    marker, the done date and the details — only while the day still holds what the answer wrote (a later change is
--    left alone). A day that was no task before is undone as Undo skip / Not done (app_repeat_day 'undo').
--
-- Security (AGENTS.md → the warning): every function is SECURITY INVOKER with search_path ''; the task is always found
-- from the caller's own repeat and day (auth.uid(), row security), never named by the caller. `p_before` / `p_after` come
-- from the browser — input: each field is checked (a status from the list, the missed marker only on cancelled, a
-- close time not in the future — 219's trigger refuses it anyway — details through task_details_ok) before it is
-- written, and they only ever restore what the browser could write to its own task. The reason is text in tasks.details
-- (225's check), never into SQL text, a URL, a header, an iCalendar line or a push. No new table or column, no outside
-- call (the iCloud and Google Tasks queues are fed by the existing triggers, as for every tick).

-- ── A. On leave goes when the day is no longer skipped ─────────────────────────

create or replace function public.task_leave_clears()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.status = 'cancelled' and old.closed_reason is distinct from 'missed'
     and not (new.status = 'cancelled' and new.closed_reason is distinct from 'missed')
     and jsonb_typeof(new.details) = 'object' and new.details ->> 'where' = 'leave' then
    new.details := new.details - 'where' - 'why';
    if new.details = '{}'::jsonb then new.details := null; end if;
  end if;
  return new;
end
$$;
revoke all on function public.task_leave_clears() from public, anon, authenticated;

-- The days reopened before 227 (Undo skip, the Work board, a Google pull): their stale On leave goes now (audited, so
-- Developer → Activity can undo it). Idempotent: a second run finds none.
update public.tasks
   set details = nullif(details - 'where' - 'why', '{}'::jsonb)
 where jsonb_typeof(details) = 'object' and details ->> 'where' = 'leave'
   and not (status = 'cancelled' and closed_reason is distinct from 'missed');

drop trigger if exists trg_tasks_leave_clears on public.tasks;
create trigger trg_tasks_leave_clears
  before update of status, closed_reason on public.tasks
  for each row execute function public.task_leave_clears();

-- ── B. The answer ──────────────────────────────────────────────────────────────

-- The day's task as it is now (its slot's, 142, else the one made on its day, 156), or null — never made here. Always
-- the caller's own (auth.uid(), never an account it is handed — guardian, 14.12.2026); the two RPCs call it with the
-- caller's rights, so the browser keeps its execute grant.
create or replace function public.job_day_task(p_plan uuid, p_day date)
returns uuid
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(
    (select b.task_id from public.time_blocks b
      where b.schedule_block_id = p_plan and b.occurrence_date = p_day and b.user_id = (select auth.uid()) and b.task_id is not null limit 1),
    (select t.id from public.tasks t where t.schedule_block_id = p_plan and t.occurrence_date = p_day and t.user_id = (select auth.uid()) limit 1))
$$;
revoke all on function public.job_day_task(uuid, date) from public, anon;
grant execute on function public.job_day_task(uuid, date) to authenticated;

create or replace function public.app_job_day_answer(p_plan uuid, p_day date, p_answer text, p_why text, p_done_on date default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_today  date := (now() at time zone 'Europe/Oslo')::date;
  v_why    text := nullif(btrim(coalesce(p_why, '')), '');
  v_task   uuid;
  v_before jsonb;
  v_ans    jsonb;
  v_base   jsonb;
  v_after  jsonb;
  t        public.tasks;
begin
  if v_user is null then
    raise exception 'app_job_day_answer: not signed in' using errcode = '28000';
  end if;
  if p_plan is null or p_day is null or p_answer is null or p_answer not in ('home', 'office', 'leave') then
    raise exception 'app_job_day_answer: a job, a day and home, office or leave are needed' using errcode = '22023';
  end if;
  if v_why is not null and p_answer <> 'leave' then
    raise exception 'app_job_day_answer: a reason goes only with On leave' using errcode = '22023';
  end if;
  if p_done_on is not null and (p_answer = 'leave' or p_done_on < p_day or p_done_on > v_today) then
    raise exception 'app_job_day_answer: a done day between the day and today, for Home or Office' using errcode = '22023';
  end if;
  if not exists (select 1 from public.schedule_blocks b where b.id = p_plan and b.user_id = v_user and b.is_job and b.category = 'work') then
    raise exception 'Only your job''s day is answered here' using errcode = '22023';
  end if;

  -- What the day was (Undo puts exactly this back).
  v_task := public.job_day_task(p_plan, p_day);
  if v_task is not null then
    select * into t from public.tasks where id = v_task and user_id = v_user for update;
    v_before := jsonb_build_object('status', t.status, 'closedReason', t.closed_reason, 'completedAt', t.completed_at, 'details', t.details);
  end if;

  -- The tick or the skip, as every way in does it (156/219: a past day's skip makes no slot; today's is 142's split).
  v_ans := public.app_repeat_day(p_plan, p_day, case p_answer when 'leave' then 'skip' else 'done' end, v_today);
  v_task := coalesce((v_ans ->> 'taskId')::uuid, public.job_day_task(p_plan, p_day));
  if v_task is null then
    raise exception 'That day is not a day of your job' using errcode = '22023';
  end if;
  -- Dated to its day only when this answer made the tick: a day already done keeps its own done time.
  if p_done_on is not null and coalesce((v_ans ->> 'changed')::boolean, false) then
    update public.tasks
       set completed_at = least(now(), ((p_done_on::text || ' 12:00')::timestamp at time zone 'Europe/Oslo'))
     where id = v_task and user_id = v_user and status = 'done';
  end if;

  -- Where (and the reason): In and Out already logged stay; anything else there goes (a repeat's day keeps no category).
  select * into t from public.tasks where id = v_task and user_id = v_user for update;
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_base
    from jsonb_each(case when jsonb_typeof(t.details) = 'object' then t.details else '{}'::jsonb end) e
   where e.key in ('in', 'out');
  v_after := v_base || jsonb_build_object('where', p_answer) || case when v_why is not null then jsonb_build_object('why', v_why) else '{}'::jsonb end;
  if not public.task_details_ok(v_after) then
    raise exception 'app_job_day_answer: that reason can''t be saved' using errcode = '22023';
  end if;
  update public.tasks set details = v_after where id = v_task and user_id = v_user and details is distinct from v_after;
  select * into t from public.tasks where id = v_task and user_id = v_user;

  return jsonb_build_object(
    'taskId', v_task, 'changed', coalesce((v_ans ->> 'changed')::boolean, false) or v_before is null
                                 or (v_before -> 'details') is distinct from coalesce(to_jsonb(t.details), 'null'::jsonb),
    'blockId', v_ans -> 'blockId', 'seriesEventId', v_ans -> 'seriesEventId',
    'before', v_before,
    'after', jsonb_build_object('status', t.status, 'closedReason', t.closed_reason, 'completedAt', t.completed_at, 'details', t.details));
end
$$;
revoke all on function public.app_job_day_answer(uuid, date, text, text, date) from public, anon, service_role;
grant execute on function public.app_job_day_answer(uuid, date, text, text, date) to authenticated;
comment on function public.app_job_day_answer(uuid, date, text, text, date) is
  'The job day''s answer (227): ticked (home, office) or skipped (leave) and its Where / reason set in one transaction; returns the day before and after, for Undo.';

-- ── C. Its Undo ────────────────────────────────────────────────────────────────

create or replace function public.app_job_day_undo(p_plan uuid, p_day date, p_before jsonb, p_after jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user    uuid := auth.uid();
  v_today   date := (now() at time zone 'Europe/Oslo')::date;
  v_task    uuid;
  v_status  text;
  v_reason  text;
  v_at      timestamptz;
  v_details jsonb;
  t         public.tasks;
  v_ans     jsonb;
begin
  if v_user is null then
    raise exception 'app_job_day_undo: not signed in' using errcode = '28000';
  end if;
  if p_plan is null or p_day is null or p_after is null or jsonb_typeof(p_after) <> 'object' then
    raise exception 'app_job_day_undo: nothing to put back' using errcode = '22023';
  end if;
  v_task := public.job_day_task(p_plan, p_day);
  if v_task is null then
    return jsonb_build_object('changed', false);
  end if;
  select * into t from public.tasks where id = v_task and user_id = v_user for update;
  -- Only while the day still holds what the answer wrote.
  if t.status is distinct from (p_after ->> 'status') or to_jsonb(t.details) is distinct from coalesce(p_after -> 'details', 'null'::jsonb) then
    return jsonb_build_object('changed', false, 'status', t.status, 'missed', t.status = 'cancelled' and coalesce(t.closed_reason = 'missed', false));
  end if;

  -- No task before: as Undo skip / Not done (a day still to come opens, a past one is Missed again — 219).
  if p_before is null or jsonb_typeof(p_before) <> 'object' then
    update public.tasks set details = null where id = v_task and user_id = v_user;
    v_ans := public.app_repeat_day(p_plan, p_day, 'undo', v_today);
    select * into t from public.tasks where id = v_task and user_id = v_user;
    return jsonb_build_object('changed', true, 'status', t.status, 'missed', t.status = 'cancelled' and coalesce(t.closed_reason = 'missed', false));
  end if;

  -- Input: each field checked before it is written.
  v_status := p_before ->> 'status';
  v_reason := p_before ->> 'closedReason';
  v_at := (p_before ->> 'completedAt')::timestamptz;
  v_details := case when jsonb_typeof(p_before -> 'details') = 'object' then p_before -> 'details' else null end;
  if v_status is null or v_status not in ('open', 'in_progress', 'waiting', 'done', 'cancelled')
     or (v_reason is not null and (v_reason <> 'missed' or v_status <> 'cancelled'))
     or (v_at is not null and v_at > now() + interval '5 minutes')
     or (v_details is not null and not public.task_details_ok(v_details)) then
    raise exception 'app_job_day_undo: that day can''t be put back' using errcode = '22023';
  end if;

  -- The status and its marker, then the done date (a write that changes the status is stamped now otherwise), then
  -- the details (after the status: leaving a skip clears On leave — A).
  update public.tasks set status = v_status, closed_reason = v_reason where id = v_task and user_id = v_user;
  if v_status in ('done', 'cancelled') and v_at is not null then
    update public.tasks set completed_at = v_at where id = v_task and user_id = v_user;
  end if;
  update public.tasks set details = v_details where id = v_task and user_id = v_user and details is distinct from v_details;
  -- What the day is now, for the toast ("done again", "skipped again", "open again", "back to missed").
  select * into t from public.tasks where id = v_task and user_id = v_user;
  return jsonb_build_object('changed', true, 'status', t.status, 'missed', t.status = 'cancelled' and coalesce(t.closed_reason = 'missed', false));
end
$$;
revoke all on function public.app_job_day_undo(uuid, date, jsonb, jsonb) from public, anon, service_role;
grant execute on function public.app_job_day_undo(uuid, date, jsonb, jsonb) to authenticated;
comment on function public.app_job_day_undo(uuid, date, jsonb, jsonb) is
  'The Undo of app_job_day_answer (227): the day put back exactly as the answer read it — status, marker, done date, details — only while it still holds what the answer wrote.';
