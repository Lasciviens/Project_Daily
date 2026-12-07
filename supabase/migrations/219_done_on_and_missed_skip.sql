-- 219 · Done on, and Skip on a missed day (Dev Request "daily fixes", owner, 07.12.2026).
--
-- A. Done on. The owner: "'Watch Hunger Games Personal 8d overdue' when i mark it done it marks as done today, that
--    works sometime but here in this case i just forgot to mark it done so it is wrong that it was done today." The
--    owner chose "Today, change later": a tick stays "done today", and the item screen's Done on field changes
--    tasks.completed_at afterwards. 129's stamp already keeps a completed_at the writer sends — also a new one on a task
--    that is already closed (only NULL is refilled). What it lacked is a limit: a close time in the future is refused
--    now, for EVERY writer (the item screen, the assistant, a Google Tasks pull, plain SQL), checked only when the write
--    sets or changes completed_at (an old row is never blocked by an unrelated write). Five minutes of slack cover a
--    device's or an outside service's clock running ahead of the database's. A close further ahead that another
--    trigger derives from an outside time (211's close_linked_plans from a Kobo reading or a game's last play, which accept device times up
--    to a day ahead; a watch; a Hevy workout's end) is clamped to now instead (pg_trigger_depth() > 1): refusing it
--    would roll back the sync's own write (up to 1000 reading events) and keep the sync failing. "Not before the task was made" is the
--    item screen's limit only: the database's own writers date a close before created_at on purpose (156 closes a day
--    split off after its day as missed at the last second of ITS day; a Google task made here later than Google closed
--    it). A re-dated close moves no watch: 216's tick effect fires on a status change only, so a film or episode watch
--    the tick wrote (and sent to Trakt) keeps its own date (owner: no re-dating of watches).
-- B. Skip on a missed day. The owner: "'Job Power Missed' its skipped not missed and still has the marking thing 'Mark
--    this day done' open." The owner chose "Skip works, no tick": Skip this day also works on a day that passed unticked
--    and turns it into Skipped; a skipped day has no tick (only Undo skip), a missed day keeps its late tick.
--    156's app_repeat_day did nothing there: the day's task is already cancelled, so the status stayed, closed_reason
--    stayed 'missed' (the marker clears only when the status leaves cancelled) and the answer was changed:false ("Already
--    skipped") while the row still read Missed — and it split the past day off with a slot of its own first (142's
--    split, item_occurrence), for a day that is over. Now a skip of a day that has passed (its task's day — its slot's,
--    else its due day, as 156's job reads it — before today) makes no slot: the day's task (made now when the day has
--    none, with no slot — repeat_day_task) is cancelled with no marker and closed at the last second of ITS day (as the
--    job closes a missed one: it shows on its day, never as cancelled today); a missed day loses its marker and keeps
--    its close time; the answer is changed:true. A day already skipped answers changed:false, as before.
--    Undo of a day that has passed puts it back to Missed: the task opens again first (every reopen rule runs — 142's
--    skip row goes, 216 takes back the watch of a tick) and is then closed as missed on its day, exactly as 156's job
--    would close it within the hour (owner, 156: "never carried over"). So Undo of that skip, of a late tick, and Undo
--    skip / Not done on a past day all end as Missed (the answer says missed:true); a day still to come opens as before.
--    Everything else is 156's, word for word.
--
-- Security (AGENTS.md → the warning): app_repeat_day stays SECURITY INVOKER (row security applies: the repeat is read
-- `where user_id = v_user`, and the tasks and slots it reaches are the caller's own under RLS); no new table, column,
-- grant or outside call; the guard only refuses. Nothing here reads a value back from a browser-writable column to aim a
-- write anywhere else.

-- ── A. The close time: never in the future ──────────────────────────────────

create or replace function public.stamp_task_closed_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status in ('done', 'cancelled') then
    if tg_op = 'INSERT' then
      new.completed_at := coalesce(new.completed_at, now());
    elsif old.status is distinct from new.status then
      -- Closed (or moved done ↔ cancelled) by this write: stamp it, unless
      -- the writer sent its own time (a Google pull carries Google's).
      if new.completed_at is not distinct from old.completed_at or new.completed_at is null then
        new.completed_at := now();
      end if;
    elsif new.completed_at is null then
      -- Still closed; a write that blanked the stamp keeps the old one.
      new.completed_at := coalesce(old.completed_at, now());
    end if;
    -- 219: a close time the write set is never in the future (a few minutes of clock slack). A direct write (the
    -- browser, an RPC, the Google pull) is refused; a close another trigger derived from an outside time (211's
    -- close_linked_plans from a Kobo reading or a game's last play — both take device times up to a day ahead — a
    -- watch, a Hevy workout's end) is clamped to now: refusing it would roll back the sync's own write.
    if new.completed_at > now() + interval '5 minutes'
       and (tg_op = 'INSERT' or new.completed_at is distinct from old.completed_at) then
      if pg_trigger_depth() > 1 then
        new.completed_at := now();
      else
        raise exception 'A task can''t be done on a day that hasn''t come yet' using errcode = '23514';
      end if;
    end if;
  else
    new.completed_at := null;
  end if;
  return new;
end;
$$;

-- 129's trigger, as it is (named again so a database that missed it gets it).
drop trigger if exists trg_tasks_closed_at on public.tasks;
create trigger trg_tasks_closed_at
  before insert or update on public.tasks
  for each row execute function public.stamp_task_closed_at();

comment on column public.tasks.completed_at is
  'When the task was closed (status done or cancelled); NULL while open. Stamped by trg_tasks_closed_at for every writer; a writer may send its own (a Google pull, the item screen''s Done on), never in the future (219). Use this — never updated_at — for "finished today".';

-- ── B. One day of a repeat: skip and undo on a day that has passed ─────────

/*
 * One day of ANY repeating item (155's app_repeat_day), with 156's day task:
 *   done    the day's task (made now if the day has none — repeat_day_task;
 *           NO slot, so its Google series keeps the day) is done. A day the
 *           repeat no longer has becomes an item of its own first (155).
 *   skip    142's split, as 155 had it: the day becomes its own item (the
 *           day's task reused) and is cancelled — off Google with its EXDATE.
 *           219: a day that has passed gets no split: its task (made now, no
 *           slot, when it has none) is cancelled on its own day, and a missed
 *           day becomes skipped (the marker goes).
 *   undo    the day's task (a split day's, or the one made on its day) opens
 *           again. 219: a day that has passed is closed as missed again.
 *   remove  "Only this day" for a day with no item of its own: the day leaves
 *           the repeat — and an untouched task made on it goes too.
 *   restore puts a removed day back (and today's task with it, when it is
 *           today — the job's day).
 * A missed day is never carried over: nothing here moves a day.
 */
create or replace function public.app_repeat_day(p_plan uuid, p_date date, p_action text, p_today date default null)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user    uuid := auth.uid();
  v_today   date := coalesce(p_today, (now() at time zone 'Europe/Oslo')::date);
  v_block   uuid;
  v_task    uuid;
  v_created boolean := false;
  v_status  text;
  v_prev    text;
  v_reason  text;
  v_day     date;
  v_event   text;
  v_series  text;
  v_changed boolean := false;
  v_missed  boolean := false;
begin
  if v_user is null then raise exception 'app_repeat_day: not signed in' using errcode = '28000'; end if;
  if p_action not in ('done', 'skip', 'undo', 'remove', 'restore') then
    raise exception 'app_repeat_day: unknown action %', p_action using errcode = '22023';
  end if;
  select google_calendar_event_id into v_series from public.schedule_blocks where id = p_plan and user_id = v_user for update;
  if not found then raise exception 'This repeating item is not there any more' using errcode = 'IT004'; end if;

  if p_action = 'remove' then
    -- The day's untouched task goes with the day (its delete takes the day out too).
    delete from public.tasks t
     where t.schedule_block_id = p_plan and t.occurrence_date = p_date and t.user_id = v_user
       and public.repeat_day_untouched(t);
    v_changed := found;
    update public.schedule_blocks set except_dates = array_append(except_dates, p_date), updated_at = now()
     where id = p_plan and not (p_date = any (except_dates));
    v_changed := v_changed or found;
    return jsonb_build_object('scheduleBlockId', p_plan, 'date', p_date, 'action', p_action, 'changed', v_changed,
                              'seriesEventId', v_series);
  end if;

  if p_action = 'restore' then
    -- Only a day nothing was split off for (a split-off day is its own item).
    update public.schedule_blocks set except_dates = array_remove(except_dates, p_date), updated_at = now()
     where id = p_plan and p_date = any (except_dates)
       and not exists (select 1 from public.time_blocks b where b.schedule_block_id = p_plan and b.occurrence_date = p_date);
    v_changed := found;
    if v_changed and p_date = v_today then
      select d.task_id into v_task from public.repeat_day_task(p_plan, p_date, v_today, v_user) d;
    end if;
    return jsonb_build_object('scheduleBlockId', p_plan, 'date', p_date, 'action', p_action, 'changed', v_changed,
                              'taskId', v_task, 'seriesEventId', v_series);
  end if;

  if p_action = 'undo' then
    select b.id, b.task_id, b.google_calendar_event_id into v_block, v_task, v_event
      from public.time_blocks b where b.schedule_block_id = p_plan and b.occurrence_date = p_date;
    if v_task is null then
      -- 156: the task made on its day (no slot).
      v_block := null;
      v_event := null;
      select t.id into v_task from public.tasks t where t.schedule_block_id = p_plan and t.occurrence_date = p_date;
    end if;
    if v_task is null then
      return jsonb_build_object('scheduleBlockId', p_plan, 'date', p_date, 'action', p_action, 'changed', false);
    end if;
    select t.status, t.closed_reason, coalesce((select min(b.date) from public.time_blocks b where b.task_id = t.id), t.due_date)
      into v_prev, v_reason, v_day
      from public.tasks t where t.id = v_task for update;
    if v_prev in ('done', 'cancelled') and v_reason is distinct from 'missed' then
      update public.tasks set status = 'open' where id = v_task;
      v_changed := true;
    end if;
    -- 219: a day that has passed is missed again, on its own day (156's job, now) — never open on a past day.
    if v_day < v_today and (v_changed or v_prev in ('open', 'in_progress', 'waiting')) then
      update public.tasks
         set status = 'cancelled', closed_reason = 'missed',
             completed_at = ((v_day + 1)::timestamp at time zone 'Europe/Oslo') - interval '1 second'
       where id = v_task;
      v_changed := true;
    end if;
    v_missed := coalesce(v_day < v_today, false);
    return jsonb_build_object('scheduleBlockId', p_plan, 'date', p_date, 'action', p_action, 'changed', v_changed,
                              'taskId', v_task, 'blockId', v_block, 'previousStatus', v_prev, 'blockEventId', v_event,
                              'seriesEventId', v_series, 'missed', v_missed);
  end if;

  -- 219: skip on a day that has passed — no split, no slot; a missed day becomes skipped.
  if p_action = 'skip' and p_date < v_today then
    select d.task_id, d.block_id, d.created into v_task, v_block, v_created
      from public.repeat_day_task(p_plan, p_date, v_today, v_user) d;
    if v_task is not null then
      select t.status, t.closed_reason, coalesce((select min(b.date) from public.time_blocks b where b.task_id = t.id), t.due_date)
        into v_prev, v_reason, v_day
        from public.tasks t where t.id = v_task for update;
      if v_day < v_today then
        if v_prev = 'cancelled' and v_reason = 'missed' then
          update public.tasks set closed_reason = null where id = v_task;
          v_changed := true;
        elsif v_prev is distinct from 'cancelled' then
          update public.tasks
             set status = 'cancelled', closed_reason = null,
                 completed_at = ((v_day + 1)::timestamp at time zone 'Europe/Oslo') - interval '1 second'
           where id = v_task;
          v_changed := true;
        end if;
        if v_block is not null then
          select google_calendar_event_id into v_event from public.time_blocks where id = v_block;
        end if;
        return jsonb_build_object('scheduleBlockId', p_plan, 'date', p_date, 'action', p_action, 'changed', v_changed,
                                  'created', v_created, 'taskId', v_task, 'blockId', v_block, 'previousStatus', v_prev,
                                  'previousReason', v_reason, 'blockEventId', v_event, 'seriesEventId', v_series);
      end if;
    end if;
    -- The day's task was moved to a day still to come (or to no date): 156's split, below.
    v_task := null;
    v_block := null;
    v_created := false;
    v_prev := null;
  end if;

  if p_action = 'done' then
    select d.task_id, d.block_id, d.created into v_task, v_block, v_created
      from public.repeat_day_task(p_plan, p_date, v_today, v_user) d;
  end if;
  if v_task is null then
    -- skip (142's split), or done on a day the repeat no longer has.
    select o.block_id, o.task_id, o.created into v_block, v_task, v_created
      from public.item_occurrence(p_plan, p_date, v_today, v_user) o;
  end if;
  v_status := case p_action when 'done' then 'done' else 'cancelled' end;
  select status into v_prev from public.tasks where id = v_task for update;
  if v_prev is distinct from v_status then
    update public.tasks set status = v_status where id = v_task;
    v_changed := true;
  end if;
  if v_block is not null then
    select google_calendar_event_id into v_event from public.time_blocks where id = v_block;
  end if;
  return jsonb_build_object('scheduleBlockId', p_plan, 'date', p_date, 'action', p_action, 'changed', v_changed,
                            'created', v_created, 'taskId', v_task, 'blockId', v_block, 'previousStatus', v_prev,
                            'blockEventId', v_event, 'seriesEventId', v_series);
end;
$$;

revoke all on function public.app_repeat_day(uuid, date, text, date) from public, anon;
grant execute on function public.app_repeat_day(uuid, date, text, date) to authenticated;
