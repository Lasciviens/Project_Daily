-- 222 · The work log (owner, 07.12.2026: "'Job Power Missed' this is something i made that is scheduled. Basically my
-- job days so it blocks the day. I want it to be special task so I can add spesific things like: worked from home or
-- office. If I take a bus to/from job it means I went/left job. So we can log my come in come out times."; asked what to
-- log each work day: "home or office, in and out times. One more thing, if i pick route from transport section on the
-- app that is from/to work than the app should understand this is time i left/went. Left time is when the transport
-- starts, went to job is when i arrive to work.").
--
-- A. task_details_ok (215's allow-list, for every writer — the CHECK on tasks.details): the Work category's add-on
--    fields — `where` (home | office), `in` and `out` (HH:MM, 24 h). A Work item with no slot or repeat keeps its
--    category with them (215's one source); a work day of a repeat or an item with a slot keeps them without one. The
--    work keys never stand beside Media's or Games' keys. Everything 215 allowed is still allowed (a later copy only
--    widens the rule: no stored row turns invalid).
-- B. app_repeat_day_details(p_plan, p_day, p_details): one day of a repeat's add-on fields — the item screen's
--    "This day" when only its fields changed. The day's task is the one repeat_day_task names or makes (no slot: the
--    series keeps the day — no EXDATE and no extra event per day, 156), never 142's split. Logging a work day is
--    not editing the day.
-- C. app_work_trip(p_day, p_direction, p_at): a trip from the trip planner to or from the saved Work place logs that
--    day's work: to work → `in` = the trip's arrival, `where` = office; from work → `out` = the trip's start. The day's
--    work item: a day of a Work repeat (its task — made by repeat_day_task when the repeat has the day and it has none
--    yet), else a dated Work item (a slot of category Work on the day, or a Work item with no slot due that day).
--    A skipped day is no work day; a missed one is (the owner may have gone and forgotten the tick). None → "No work
--    day on 08.12.2026" (P0002). app_work_trip_undo(p_task, p_after, p_before) puts the details back only while they
--    are still what the trip wrote (the toast's Undo never overwrites a later change).
--
-- Security (AGENTS.md → the warning): the trip's time comes from EnTur through the browser — input. It must be a time
-- on that Oslo day and not more than a day ahead; only its Oslo HH:MM is stored, through the same CHECK. The direction
-- is one of two words. The work item is found by the caller's own rows only (auth.uid(), and row security: SECURITY
-- INVOKER, search_path ''); the caller never names the task. Nothing here goes into SQL text, a URL, a header or an
-- iCalendar line (Apple's event is built from the title and notes only; 071's Google Tasks outbox only fields Google
-- shows). No new table, no outside call. Not in app_undo_links: nothing here names an outside copy. A confirmed Ask
-- AI proposal never writes tasks.details (its column lists are fixed; verify-ai-confirm).

-- ── A. The rule ────────────────────────────────────────────────────────────────

-- A time of day as the log keeps it: HH:MM, 24 h.
create or replace function public.task_details_hhmm_ok(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p) = 'string' and (p #>> '{}') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
$$;
revoke all on function public.task_details_hhmm_ok(jsonb) from public, anon;
grant execute on function public.task_details_hhmm_ok(jsonb) to authenticated, service_role;

create or replace function public.task_details_ok(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p is not null
     and jsonb_typeof(p) = 'object'
     and p <> '{}'::jsonb
     and char_length(p::text) <= 2000
     and (not p ? 'category' or (jsonb_typeof(p -> 'category') = 'string'
          and p ->> 'category' in ('daily', 'training', 'media', 'games', 'work', 'projects', 'football', 'other')))
     -- Each category's keys (without one: Media's, Games' or Work's, never two of them), and each media type's fields.
     and not (p ? 'on' and p ? 'type')
     and not ((p ? 'where' or p ? 'in' or p ? 'out')
              and (p ? 'type' or p ? 'with' or p ? 'on' or p ? 'cost' or p ? 'seats' or p ? 'booking' or p ? 'cinema'))
     and not exists (
       select 1 from jsonb_object_keys(p) k
        where k <> 'category'
          -- coalesce: a key the rule can't decide on (no type: NULL) is refused, never let through.
          and not coalesce(case coalesce(p ->> 'category', '')
                    when 'media' then k in ('type', 'with') or (k in ('cost', 'seats', 'booking', 'cinema') and coalesce(p ->> 'type', '') = 'cinema')
                    when 'games' then k in ('on', 'with')
                    when 'work' then k in ('where', 'in', 'out')
                    when '' then k in ('type', 'with', 'on', 'where', 'in', 'out')
                                 or (k in ('cost', 'seats', 'booking', 'cinema') and coalesce(p ->> 'type', '') = 'cinema')
                    else false
                  end, false))
     and (not p ? 'type' or p -> 'type' in ('"movie"'::jsonb, '"tv"'::jsonb, '"cinema"'::jsonb))
     and (not p ? 'with' or (
           jsonb_typeof(p -> 'with') = 'array'
           and jsonb_array_length(p -> 'with') between 1 and 10
           and not exists (select 1 from jsonb_array_elements(p -> 'with') n where not public.task_details_text_ok(n, 40))))
     and (not p ? 'seats' or public.task_details_text_ok(p -> 'seats', 60))
     and (not p ? 'booking' or public.task_details_text_ok(p -> 'booking', 60))
     and (not p ? 'cinema' or public.task_details_text_ok(p -> 'cinema', 60))
     and (not p ? 'on' or public.task_details_text_ok(p -> 'on', 30))
     and (not p ? 'cost' or (
           jsonb_typeof(p -> 'cost') = 'object'
           and not exists (select 1 from jsonb_object_keys(p -> 'cost') k where k not in ('amount', 'currency'))
           and jsonb_typeof(p #> '{cost,amount}') = 'number'
           and (p #>> '{cost,amount}')::numeric between 0 and 1000000
           and (p #>> '{cost,amount}')::numeric = round((p #>> '{cost,amount}')::numeric, 2)
           and p #> '{cost,currency}' in ('"NOK"'::jsonb, '"TRY"'::jsonb, '"EUR"'::jsonb, '"USD"'::jsonb)))
     and (not p ? 'where' or p -> 'where' in ('"home"'::jsonb, '"office"'::jsonb))
     and (not p ? 'in' or public.task_details_hhmm_ok(p -> 'in'))
     and (not p ? 'out' or public.task_details_hhmm_ok(p -> 'out'))
$$;
revoke all on function public.task_details_ok(jsonb) from public, anon;
grant execute on function public.task_details_ok(jsonb) to authenticated, service_role;
comment on function public.task_details_ok(jsonb) is
  'An item''s category add-on fields (215; Work''s where / in / out since 222): the allow-list every writer meets (tasks_details_ok). Its browser copy is items/categoryDetails.cleanDetails.';

-- ── B. One day of a repeat: its add-on fields only ─────────────────────────────

create or replace function public.app_repeat_day_details(p_plan uuid, p_day date, p_details jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user    uuid := auth.uid();
  v_today   date := (now() at time zone 'Europe/Oslo')::date;
  v_details jsonb := case when p_details is null or jsonb_typeof(p_details) = 'null' or p_details = '{}'::jsonb then null else p_details end;
  v_task    uuid;
begin
  if v_user is null then
    raise exception 'app_repeat_day_details: not signed in' using errcode = '28000';
  end if;
  if p_plan is null or p_day is null then
    raise exception 'app_repeat_day_details: a repeating item and a day are needed' using errcode = '22023';
  end if;
  if v_details is not null and not public.task_details_ok(v_details) then
    raise exception 'app_repeat_day_details: those details can''t be saved' using errcode = '22023';
  end if;
  -- One source: a repeat's day keeps its category (and a place) on the repeat, never here too.
  v_details := v_details - 'category' - 'cinema';
  if v_details = '{}'::jsonb then v_details := null; end if;

  -- The day's task (repeat_day_task locks the caller's own repeat first; another account's is "not there").
  select d.task_id into v_task from public.repeat_day_task(p_plan, p_day, v_today, v_user) d;
  if v_task is null then
    raise exception 'That day is not a day of this repeat' using errcode = '22023';
  end if;
  update public.tasks set details = v_details
   where id = v_task and user_id = v_user and details is distinct from v_details;
  return jsonb_build_object('taskId', v_task, 'details', v_details);
end
$$;
revoke all on function public.app_repeat_day_details(uuid, date, jsonb) from public, anon, service_role;
grant execute on function public.app_repeat_day_details(uuid, date, jsonb) to authenticated;
comment on function public.app_repeat_day_details(uuid, date, jsonb) is
  'One day of a repeat: its category add-on fields only (222) — the day''s task as repeat_day_task names or makes it (no slot, never 142''s split).';

-- ── C. A trip to or from work logs the day ─────────────────────────────────────

create or replace function public.app_work_trip(p_day date, p_direction text, p_at timestamptz)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_today  date := (now() at time zone 'Europe/Oslo')::date;
  v_hhmm   text;
  v_task   uuid;
  v_found  uuid;
  v_status text;
  v_reason text;
  v_title  text;
  v_before jsonb;
  v_base   jsonb;
  v_after  jsonb;
  s        record;
begin
  if v_user is null then
    raise exception 'app_work_trip: not signed in' using errcode = '28000';
  end if;
  if p_direction is null or p_direction not in ('to', 'from') then
    raise exception 'app_work_trip: the direction is to or from work' using errcode = '22023';
  end if;
  if p_day is null or p_at is null then
    raise exception 'app_work_trip: a day and the trip''s time are needed' using errcode = '22023';
  end if;
  -- EnTur's time, through the browser: on that Oslo day, and not more than a day ahead.
  if (p_at at time zone 'Europe/Oslo')::date <> p_day then
    raise exception 'The trip''s time is not on %', to_char(p_day, 'DD.MM.YYYY') using errcode = '22023';
  end if;
  if p_at > now() + interval '1 day' then
    raise exception 'That trip is more than a day ahead' using errcode = '22023';
  end if;
  v_hhmm := to_char(p_at at time zone 'Europe/Oslo', 'HH24:MI');

  -- 1. A day of a Work repeat (the earliest by its time): its task, or made now when the repeat has the day.
  for s in
    select b.id from public.schedule_blocks b
     where b.user_id = v_user and b.category = 'work'
     order by b.start_time nulls last, b.created_at, b.id
  loop
    v_found := null;
    select x.task_id into v_found from public.time_blocks x
     where x.schedule_block_id = s.id and x.occurrence_date = p_day and x.user_id = v_user and x.task_id is not null;
    if v_found is null then
      select t.id into v_found from public.tasks t
       where t.schedule_block_id = s.id and t.occurrence_date = p_day and t.user_id = v_user;
    end if;
    if v_found is null then
      if not exists (select 1 from public.schedule_blocks b where b.id = s.id and public.repeat_occurs_on(b, p_day)) then
        continue;
      end if;
      select d.task_id into v_found from public.repeat_day_task(s.id, p_day, v_today, v_user) d;
    end if;
    if v_found is null then continue; end if;
    select t.status, t.closed_reason into v_status, v_reason from public.tasks t where t.id = v_found and t.user_id = v_user;
    -- A skipped day is no work day.
    if v_status = 'cancelled' and v_reason is distinct from 'missed' then continue; end if;
    v_task := v_found;
    exit;
  end loop;

  -- 2. A dated Work item: its slot on the day, else a Work item with no slot due that day.
  if v_task is null then
    select t.id into v_task
      from public.tasks t
      left join public.time_blocks b on b.task_id = t.id and b.user_id = v_user
     where t.user_id = v_user
       and not (t.status = 'cancelled' and t.closed_reason is distinct from 'missed')
       and ((b.id is not null and b.category = 'work' and b.date = p_day)
            or (b.id is null and t.schedule_block_id is null and t.due_date = p_day and t.details ->> 'category' = 'work'))
     order by coalesce(b.start_time, t.due_time) nulls last, t.created_at, t.id
     limit 1;
  end if;
  if v_task is null then
    raise exception 'No work day on %', to_char(p_day, 'DD.MM.YYYY') using errcode = 'P0002';
  end if;

  select t.details, t.title into v_before, v_title from public.tasks t where t.id = v_task and t.user_id = v_user for update;
  -- The log's own keys are kept (and a Work item's own category); anything else there was another category's.
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_base
    from jsonb_each(case when jsonb_typeof(v_before) = 'object' then v_before else '{}'::jsonb end) e
   where e.key in ('where', 'in', 'out') or (e.key = 'category' and e.value = '"work"'::jsonb);
  v_after := case p_direction
               when 'to' then v_base || jsonb_build_object('in', v_hhmm, 'where', 'office')
               else v_base || jsonb_build_object('out', v_hhmm)
             end;
  if not public.task_details_ok(v_after) then
    raise exception 'app_work_trip: the log can''t be saved' using errcode = '22023';
  end if;
  update public.tasks set details = v_after
   where id = v_task and user_id = v_user and details is distinct from v_after;

  return jsonb_build_object('taskId', v_task, 'title', v_title, 'day', p_day, 'direction', p_direction, 'time', v_hhmm,
                            'where', v_after ->> 'where', 'in', v_after ->> 'in', 'out', v_after ->> 'out',
                            'before', v_before, 'after', v_after);
end
$$;
revoke all on function public.app_work_trip(date, text, timestamptz) from public, anon, service_role;
grant execute on function public.app_work_trip(date, text, timestamptz) to authenticated;
comment on function public.app_work_trip(date, text, timestamptz) is
  'A trip to or from the saved Work place logs that day''s work (222): to → in = the arrival, where = office; from → out = the start.';

create or replace function public.app_work_trip_undo(p_task uuid, p_after jsonb, p_before jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_before jsonb := case when p_before is null or jsonb_typeof(p_before) = 'null' then null else p_before end;
  v_id     uuid;
begin
  if v_user is null then
    raise exception 'app_work_trip_undo: not signed in' using errcode = '28000';
  end if;
  if p_task is null or p_after is null or (v_before is not null and not public.task_details_ok(v_before)) then
    raise exception 'app_work_trip_undo: nothing to put back' using errcode = '22023';
  end if;
  -- Only while the details are still what the trip wrote.
  update public.tasks set details = v_before
   where id = p_task and user_id = v_user and details = p_after
  returning id into v_id;
  return jsonb_build_object('changed', v_id is not null);
end
$$;
revoke all on function public.app_work_trip_undo(uuid, jsonb, jsonb) from public, anon, service_role;
grant execute on function public.app_work_trip_undo(uuid, jsonb, jsonb) to authenticated;
comment on function public.app_work_trip_undo(uuid, jsonb, jsonb) is
  'The Undo of app_work_trip (222): the details put back only while they are still what the trip wrote.';
