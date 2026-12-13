-- 225 · The job day's question on tick (owner, 12.12.2026: "when I comple Job Power task(i dont know how you identify
-- that task as my job?) it should ask me if I was home or office and 3d option is on leave (when choosed ask why
-- -optional)"; asked how the app knows it, the owner said: "Not all work tasks are same.. This one is the one that
-- represent my physical working env. So just this one spesfic task should be like this not other work tasks. And
-- lastly mark it skipped").
--
-- A. schedule_blocks.is_job: the one repeat that is "My job" (the owner's "Job Power"). At most one per account, for
--    every writer: a trigger takes the mark off the account's other repeat when one gets it, and off a repeat whose
--    category leaves Work (a partial unique index is the last line). Set through app_set_job (the item screen's My job
--    switch, its Undo). Not a link to anything outside, not in an iCloud field list (an Apple event never changes for
--    it), never a column a confirmed Ask AI proposal writes (their lists are fixed; verify-ai-confirm).
-- B. task_details_ok (222's allow-list, for every writer): Where may also be `leave` (the On leave answer — the day is
--    skipped through app_repeat_day), and `why` is the leave's optional reason: the owner's words as typed (trimmed by
--    the browser), 1–100 characters, no control or format character, only beside `where: leave`. Everything 222
--    allowed is still allowed (a later copy only widens the rule: no stored row turns invalid).
-- C. app_work_trip (222): a trip logs the job's day when a job is marked — never another Work repeat's or a dated Work
--    item; with no job marked it finds the day as 222 did. Otherwise 222's function, word for word.
--
-- Security (AGENTS.md → the warning): `why` is input (the browser) — the CHECK bounds it for every writer; it never
-- goes into SQL text, a URL, a header or an iCalendar line (Apple's event is built from the title and notes only), and
-- never into a push. is_job is written by the caller's own rights (SECURITY INVOKER, search_path ''), on the caller's
-- own rows only (auth.uid() and row security). No new table, no outside call, nothing queued.

-- ── A. My job: one repeat per account ──────────────────────────────────────────

alter table public.schedule_blocks add column if not exists is_job boolean not null default false;
comment on column public.schedule_blocks.is_job is
  'My job (225): the one Work repeat whose day asks Home / Office / On leave when ticked. At most one per account.';

create or replace function public.schedule_blocks_one_job()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- Only a Work repeat is the job: a category change away from Work takes the mark off.
  if new.is_job and new.category is distinct from 'work' then
    new.is_job := false;
  end if;
  -- One at a time: the account's other job loses the mark (its own update sees is_job false and stops there).
  if new.is_job and (tg_op = 'INSERT' or not coalesce(old.is_job, false)) then
    update public.schedule_blocks set is_job = false
     where user_id = new.user_id and id <> new.id and is_job;
  end if;
  return new;
end
$$;
revoke all on function public.schedule_blocks_one_job() from public, anon, authenticated;

drop trigger if exists trg_schedule_blocks_one_job on public.schedule_blocks;
create trigger trg_schedule_blocks_one_job
  before insert or update of is_job, category on public.schedule_blocks
  for each row execute function public.schedule_blocks_one_job();

create unique index if not exists schedule_blocks_one_job on public.schedule_blocks (user_id) where is_job;

-- The item screen's My job switch: p_on marks the repeat (the account's other job loses the mark), false takes it off.
-- The answer names the job there was before, for Undo.
create or replace function public.app_set_job(p_plan uuid, p_on boolean)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user     uuid := auth.uid();
  v_category text;
  v_was      boolean;
  v_previous uuid;
begin
  if v_user is null then
    raise exception 'app_set_job: not signed in' using errcode = '28000';
  end if;
  if p_plan is null or p_on is null then
    raise exception 'app_set_job: a repeating item and on or off are needed' using errcode = '22023';
  end if;
  select b.category, b.is_job into v_category, v_was
    from public.schedule_blocks b where b.id = p_plan and b.user_id = v_user for update;
  if not found then
    raise exception 'This repeating item is not there any more' using errcode = 'P0002';
  end if;
  if p_on and v_category is distinct from 'work' then
    raise exception 'Only a Work repeat can be your job' using errcode = '22023';
  end if;
  select b.id into v_previous from public.schedule_blocks b
   where b.user_id = v_user and b.is_job and b.id <> p_plan
   limit 1;
  update public.schedule_blocks set is_job = p_on
   where id = p_plan and user_id = v_user and is_job is distinct from p_on;
  return jsonb_build_object('planId', p_plan, 'on', p_on, 'was', v_was, 'previous', v_previous);
end
$$;
revoke all on function public.app_set_job(uuid, boolean) from public, anon, service_role;
grant execute on function public.app_set_job(uuid, boolean) to authenticated;
comment on function public.app_set_job(uuid, boolean) is
  'My job (225): marks one Work repeat as the job (the account''s other job loses the mark) or takes the mark off.';

-- ── B. The rule: On leave and its reason ───────────────────────────────────────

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
     and not ((p ? 'where' or p ? 'in' or p ? 'out' or p ? 'why')
              and (p ? 'type' or p ? 'with' or p ? 'on' or p ? 'cost' or p ? 'seats' or p ? 'booking' or p ? 'cinema'))
     and not exists (
       select 1 from jsonb_object_keys(p) k
        where k <> 'category'
          -- coalesce: a key the rule can't decide on (no type: NULL) is refused, never let through.
          and not coalesce(case coalesce(p ->> 'category', '')
                    when 'media' then k in ('type', 'with') or (k in ('cost', 'seats', 'booking', 'cinema') and coalesce(p ->> 'type', '') = 'cinema')
                    when 'games' then k in ('on', 'with')
                    when 'work' then k in ('where', 'in', 'out', 'why')
                    when '' then k in ('type', 'with', 'on', 'where', 'in', 'out', 'why')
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
     and (not p ? 'where' or p -> 'where' in ('"home"'::jsonb, '"office"'::jsonb, '"leave"'::jsonb))
     and (not p ? 'in' or public.task_details_hhmm_ok(p -> 'in'))
     and (not p ? 'out' or public.task_details_hhmm_ok(p -> 'out'))
     -- On leave's reason (225): only beside where = leave.
     -- (`is not distinct from`: with no Where at all the answer is false, never NULL — a NULL would pass the CHECK.)
     and (not p ? 'why' or ((p -> 'where') is not distinct from '"leave"'::jsonb and public.task_details_text_ok(p -> 'why', 100)))
$$;
revoke all on function public.task_details_ok(jsonb) from public, anon;
grant execute on function public.task_details_ok(jsonb) to authenticated, service_role;
comment on function public.task_details_ok(jsonb) is
  'An item''s category add-on fields (215; Work''s where / in / out since 222; On leave and its why since 225): the allow-list every writer meets (tasks_details_ok). Its browser copy is items/categoryDetails.cleanDetails.';

-- ── C. A trip logs the job's day ───────────────────────────────────────────────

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
  v_job    uuid;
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

  -- 225: the job, when one is marked, is the only work day a trip logs.
  select b.id into v_job from public.schedule_blocks b
   where b.user_id = v_user and b.is_job and b.category = 'work'
   limit 1;

  -- 1. A day of a Work repeat (the job; with none, the earliest by its time): its task, or made now when the repeat
  --    has the day.
  for s in
    select b.id from public.schedule_blocks b
     where b.user_id = v_user and b.category = 'work' and (v_job is null or b.id = v_job)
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

  -- 2. With no job marked: a dated Work item — its slot on the day, else a Work item with no slot due that day.
  if v_task is null and v_job is null then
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
  'A trip to or from the saved Work place logs that day''s work (222; the job''s day when one is marked, 225): to → in = the arrival, where = office; from → out = the start.';
