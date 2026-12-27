-- ═══════════════════════════════════════════════════════════════════════════
-- 256 — Repeat after done, and earlier items while a title is typed (owner,
-- 26.12.2026: "Repeat after done; to exact match the words might be hard. So
-- when I start to type bring similar cases so I can easily pick that.").
--
-- What the owner picked, in the lead's words: "A task that comes back some time
-- after you last did it, for example 'clean the coffee machine, 4 weeks after
-- the last time'." How it works here is the lead's decision, not the owner's:
--
-- A. The rule stands on the task: tasks.after_done_every (1–99) and
--    after_done_unit (day / week / month). It is no schedule_blocks repeat: it
--    has no days known ahead.
-- B. When such a task becomes done — by any door: a tick (also one sent hours
--    later with its own time), Google Tasks' pull, a linked plan another rule
--    closes, plain SQL — trg_tasks_after_done makes the next one, once: the same
--    title, notes, area, priority, labels, list, category, details and slot, on
--    the day it was done (Europe/Oslo) plus the interval, at the same time of
--    day. It names the task it came after (after_done_of, unique): never two.
--    · Reopened, or cancelled after done: the next one goes again while nobody
--      has touched it (after_done_untouched) — else it stays.
--    · Done on (219): an untouched next one moves with the new day.
--    · The next one deleted or cancelled: it ends there; Undo of either brings
--      it back. Nothing here acts on a delete.
--    · Developer → Activity's Undo puts back the whole save, the next one
--      included: the rule steps aside there.
--    · Google's bin is no tick: a done task deleted on Google (google_deleted)
--      reads cancelled here, and its next one stays.
--    · A task Google Tasks held gets a Google Task of its own for the next one:
--      the writes run with the pull's "don't echo" flag off (as 169, 177 D).
--    · Not carried over: a deadline, a window, Waiting for, the focus, the link
--      to a thing (210 — it is done) and what was true of that one day only (a
--      work day's Where / In / Out / Why, a cinema trip's seats and booking).
--    · A repeat's day, a training session and a project's task make none: their
--      days come from their plan, and a phase would never end.
-- C. app_save_item(jsonb): 220's copy with `repeatAfter` ({every, unit}, null =
--    none, left out = kept), refused beside set days (IT025), and
--    `afterDone: true` in its answer (a website on an older database says so).
--    app_save_item_once: 251's copy; a new item may bring its `details` (the
--    category of an item with no slot lives there, 215).
-- D. app_similar_items(text): the caller's own earlier items that fit the words
--    (252's search_fit), each title once. Reads only; nothing is stored.
--
-- E. A task's Google Tasks list is its own account's, for every writer
--    (trg_tasks_google_list_owner, IT011 as 210's links): an old gap that got two
--    more writers here, the kept quick add's list and the next one's copy.
--
-- Security: every function runs as its caller with an empty search path, so row
-- security decides what is read and written, except the two owner checks:
-- after_done_of and google_tasklist_id are foreign keys the browser can write and
-- such a key admits any account's id, so tasks_after_done_owner() and
-- tasks_google_list_owner() read past row security, answer nothing and can't be
-- called by hand. Undo needs no change: app_delete_rows follows the
-- new key (SET NULL) by itself, and Activity's Undo runs through these triggers.
-- Re-runnable: IF NOT EXISTS, DROP TRIGGER / CONSTRAINT IF EXISTS, CREATE OR REPLACE.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── A. The rule and the link ─────────────────────────────────────────────────

alter table public.tasks
  add column if not exists after_done_every integer,
  add column if not exists after_done_unit  text,
  add column if not exists after_done_of    uuid;
comment on column public.tasks.after_done_every is
  'It comes back this many after_done_unit after it is done (256); null = it doesn''t.';
comment on column public.tasks.after_done_unit is 'day, week or month — with after_done_every (256).';
comment on column public.tasks.after_done_of is
  'The task whose tick made this one (256, written by trg_tasks_after_done): one each, so a tick never makes two.';

alter table public.tasks drop constraint if exists tasks_after_done_rule;
alter table public.tasks add constraint tasks_after_done_rule check (
  (after_done_every is null and after_done_unit is null)
  or coalesce(after_done_every between 1 and 99 and after_done_unit in ('day', 'week', 'month'), false));
alter table public.tasks drop constraint if exists tasks_after_done_of_other;
alter table public.tasks add constraint tasks_after_done_of_other check (after_done_of is null or after_done_of <> id);
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.tasks'::regclass and conname = 'tasks_after_done_of_fkey') then
    alter table public.tasks add constraint tasks_after_done_of_fkey
      foreign key (after_done_of) references public.tasks(id) on delete set null;
  end if;
end $$;
create unique index if not exists tasks_after_done_of_key on public.tasks (after_done_of) where after_done_of is not null;

-- The task it came after is its own account's, for every writer. Only another account's is refused (23503, so a
-- restore that lacks its parent tries again); one that isn't there is the foreign key's own no.
create or replace function public.tasks_after_done_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.tasks x where x.id = new.after_done_of and x.user_id is distinct from new.user_id) then
    raise exception 'That task is not yours, or it is not there any more' using errcode = '23503';
  end if;
  return new;
end
$$;
revoke all on function public.tasks_after_done_owner() from public, anon, authenticated;
drop trigger if exists trg_tasks_after_done_owner on public.tasks;
create trigger trg_tasks_after_done_owner
  before insert or update of after_done_of, user_id on public.tasks
  for each row when (new.after_done_of is not null) execute function public.tasks_after_done_owner();

-- E. The Google Tasks list a task is on: checked when it is set or changed, so a row that has held another account's since
-- before is still ticked and edited. A list deleted meanwhile (a quick add kept without a connection names one) is none, as
-- the foreign key leaves a task whose list goes.
create or replace function public.tasks_google_list_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  if tg_op = 'UPDATE' and (new.google_tasklist_id, new.user_id) is not distinct from (old.google_tasklist_id, old.user_id) then return new; end if;
  select l.user_id into v_owner from public.google_task_lists l where l.id = new.google_tasklist_id;
  if v_owner is null then
    new.google_tasklist_id := null;
  elsif v_owner is distinct from new.user_id then
    raise exception 'That Google Tasks list is not yours, or it is not there any more' using errcode = 'IT011';
  end if;
  return new;
end
$$;
revoke all on function public.tasks_google_list_owner() from public, anon, authenticated;
drop trigger if exists trg_tasks_google_list_owner on public.tasks;
create trigger trg_tasks_google_list_owner
  before insert or update of google_tasklist_id, user_id on public.tasks
  for each row when (new.google_tasklist_id is not null) execute function public.tasks_google_list_owner();

-- ── B. The next one ──────────────────────────────────────────────────────────

-- The day it comes back: the day it was done plus the interval; a month that is too short ends on its last day
-- (31.01 + 1 month = 28.02). Its browser copy: todo/afterDoneDay.backOnDay (verify-db-after-done compares them).
create or replace function public.after_done_day(p_done date, p_every integer, p_unit text)
returns date
language sql
immutable
set search_path = ''
as $$
  select case p_unit
    when 'day' then p_done + p_every
    when 'week' then p_done + 7 * p_every
    when 'month' then (p_done + make_interval(months => p_every))::date
  end
$$;

-- Whether its tick makes a next one: the rule, on a task of its own (not a repeat's day, a training session or a
-- project's task), done at a real moment ('-infinity' is a time the database takes, and no day). Its browser copy: todo/afterDone.comesBack.
create or replace function public.after_done_returns(p public.tasks)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p.after_done_every is not null and p.after_done_unit is not null and coalesce(isfinite(p.completed_at), false)
     and p.schedule_block_id is null and p.project_id is null
     and p.hevy_routine_id is null and p.source_type <> 'training_session'
$$;

-- The next one of a done task, as the tick makes it (no id: it isn't written here) — read again to tell whether
-- anybody has touched it since.
create or replace function public.after_done_next(p public.tasks)
returns public.tasks
language plpgsql
stable
set search_path = ''
as $$
declare
  n public.tasks;
  s public.time_blocks;
begin
  select * into s from public.time_blocks x where x.task_id = p.id and x.user_id = p.user_id;
  n.user_id := p.user_id;
  n.title := p.title;
  n.description := p.description;
  n.domain := p.domain;
  n.priority := p.priority;
  n.status := 'open';
  n.due_date := public.after_done_day((p.completed_at at time zone 'Europe/Oslo')::date, p.after_done_every, p.after_done_unit);
  -- Its own time: the slot's when it has one (the due is then its own, or a deadline that stays behind).
  n.due_time := case when s.id is not null then s.start_time else p.due_time end;
  n.section := public.item_section_for_day(n.due_date, (now() at time zone 'Europe/Oslo')::date);
  n.labels := p.labels;
  n.details := nullif(p.details - array['where', 'in', 'out', 'why', 'seats', 'booking'], '{}'::jsonb);
  n.google_target := p.google_target;
  n.google_sync_enabled := coalesce(p.google_sync_enabled, false);
  -- Only a list of its own account: a row from before the owner check may name another's, and its tick must not fail on that.
  select l.id into n.google_tasklist_id from public.google_task_lists l where l.id = p.google_tasklist_id and l.user_id = p.user_id;
  n.sort_order := p.sort_order;
  -- A subtask stays one while its parent is still to do.
  select x.id into n.parent_task_id from public.tasks x
   where x.id = p.parent_task_id and x.user_id = p.user_id and x.status in ('open', 'in_progress', 'waiting');
  n.after_done_every := p.after_done_every;
  n.after_done_unit := p.after_done_unit;
  n.after_done_of := p.id;
  return n;
end
$$;

-- Nobody has touched the next one: still open and as the tick made it, slot and all, with nothing hung on it. What a
-- sync keeps on it (Google's ids and list) and its place in a list don't count.
create or replace function public.after_done_untouched(p public.tasks, n public.tasks)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  w public.tasks := public.after_done_next(p);
  s public.time_blocks;
  b public.time_blocks;
begin
  if n.status <> 'open' or coalesce(n.is_focused, false) or n.waiting_for is not null or n.start_date is not null
     or num_nonnulls(n.hevy_routine_id, n.movie_entry_id, n.tv_entry_id, n.shop_item_id, n.wish_item_id, n.football_plan_id,
                     n.game_id, n.book_id, n.project_id, n.schedule_block_id) > 0
     or (n.title, coalesce(n.description, ''), n.domain, n.priority, n.due_date, n.due_time, n.labels, n.details, n.google_target,
         n.parent_task_id, n.after_done_every, n.after_done_unit)
        is distinct from
        (w.title, coalesce(w.description, ''), w.domain, w.priority, w.due_date, w.due_time, w.labels, w.details, w.google_target,
         w.parent_task_id, w.after_done_every, w.after_done_unit)
     or exists (select 1 from public.tasks x where x.parent_task_id = n.id or x.after_done_of = n.id) then
    return false;
  end if;
  select * into s from public.time_blocks x where x.task_id = p.id and x.user_id = p.user_id;
  select * into b from public.time_blocks x where x.task_id = n.id and x.user_id = n.user_id;
  if s.id is null or b.id is null then return s.id is null and b.id is null; end if;
  return b.date is not distinct from n.due_date
     and (b.start_time, b.duration_minutes, b.busy, b.color, b.category, coalesce(b.notes, ''), b.time_zone, b.place, b.alerts, b.show_as,
          b.url, b.travel_minutes)
         is not distinct from
         (s.start_time, least(s.duration_minutes, 1440), s.busy, s.color, s.category, coalesce(s.notes, ''), s.time_zone, s.place, s.alerts,
          s.show_as, s.url, s.travel_minutes);
end
$$;

create or replace function public.tasks_after_done()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_google text := current_setting('app.google_sync_write', true);
  v_icloud text := current_setting('app.icloud_readback', true);
  n        public.tasks;
  v_next   uuid;
  v_day    date;
  v_stack  text;
begin
  -- Google's bin (a task deleted there, or brought back) is no tick and no untick.
  if new.google_deleted is distinct from old.google_deleted then return null; end if;
  -- Developer → Activity's Undo puts back every row of the save itself, the next one included: a rule that made or took
  -- one on the way would stand in its way (156's rule steps aside the same way).
  get diagnostics v_stack = pg_context;
  if v_stack ~ 'function (public\.)?app_undo_(transaction|steps)\(' then return null; end if;

  -- Its own writes go out like the owner's, also inside Google's pull or the iPhone's read-back (169, 177 D).
  perform set_config('app.google_sync_write', '', true);
  perform set_config('app.icloud_readback', 'off', true);

  if new.status = 'done' and old.status <> 'done' then
    if public.after_done_returns(new) then
      n := public.after_done_next(new);
      insert into public.tasks (user_id, title, description, domain, priority, status, due_date, due_time, section, labels, details,
                                google_target, google_sync_enabled, google_tasklist_id, sort_order, parent_task_id,
                                after_done_every, after_done_unit, after_done_of)
      values (n.user_id, n.title, n.description, n.domain, n.priority, n.status, n.due_date, n.due_time, n.section, n.labels, n.details,
              n.google_target, n.google_sync_enabled, n.google_tasklist_id, n.sort_order, n.parent_task_id,
              n.after_done_every, n.after_done_unit, n.after_done_of)
      on conflict (after_done_of) where after_done_of is not null do nothing
      returning id into v_next;
      -- Its slot: the same one on the new day — a plain one, whatever the old was made from (an iPhone event, a plan).
      if v_next is not null then
        insert into public.time_blocks (user_id, task_id, date, title, start_time, duration_minutes, busy, color, category, source_type,
                                        notes, time_zone, place, alerts, show_as, url, travel_minutes)
        select n.user_id, v_next, n.due_date, n.title, s.start_time, least(s.duration_minutes, 1440), s.busy, s.color, s.category, 'manual',
               s.notes, s.time_zone, s.place, s.alerts, s.show_as, s.url, s.travel_minutes
          from public.time_blocks s where s.task_id = new.id and s.user_id = new.user_id;
      end if;
    end if;

  elsif old.status = 'done' then
    select * into n from public.tasks x where x.after_done_of = new.id and x.user_id = new.user_id for update;
    if n.id is not null and public.after_done_untouched(old, n) then
      if new.status <> 'done' then
        delete from public.tasks where id = n.id and user_id = n.user_id;
      else
        -- Done on another day (219): the next one follows it; a slot moves its due along (155).
        v_day := case when isfinite(new.completed_at) then public.after_done_day((new.completed_at at time zone 'Europe/Oslo')::date, n.after_done_every, n.after_done_unit) end;
        if v_day is not null and v_day is distinct from n.due_date then
          update public.time_blocks set date = v_day where task_id = n.id and user_id = n.user_id;
          if not found then
            update public.tasks set due_date = v_day, section = public.item_section_for_day(v_day, (now() at time zone 'Europe/Oslo')::date)
             where id = n.id and user_id = n.user_id;
          end if;
        end if;
      end if;
    end if;
  end if;

  perform set_config('app.google_sync_write', coalesce(v_google, ''), true);
  perform set_config('app.icloud_readback', coalesce(v_icloud, ''), true);
  return null;
end
$$;
revoke all on function public.tasks_after_done() from public, anon, authenticated;
drop trigger if exists trg_tasks_after_done on public.tasks;
create trigger trg_tasks_after_done
  after update of status, completed_at on public.tasks
  for each row
  when (coalesce(new.after_done_every, old.after_done_every) is not null
        and (old.status is distinct from new.status or old.completed_at is distinct from new.completed_at)
        and (old.status = 'done' or new.status = 'done'))
  execute function public.tasks_after_done();

do $$ declare f text; begin
  foreach f in array array['after_done_day(date, integer, text)', 'after_done_returns(public.tasks)', 'after_done_next(public.tasks)',
                           'after_done_untouched(public.tasks, public.tasks)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;

-- ── C. The save ──────────────────────────────────────────────────────────────

create or replace function public.app_save_item(p_item jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user      uuid := auth.uid();
  v_title     text := btrim(coalesce(p_item ->> 'title', ''));
  v_notes     text := nullif(btrim(coalesce(p_item ->> 'notes', '')), '');
  v_domain    text := coalesce(nullif(p_item ->> 'domain', ''), 'personal');
  v_priority  text := coalesce(nullif(p_item ->> 'priority', ''), 'medium');
  v_date      date := nullif(p_item ->> 'date', '')::date;
  v_time      time := nullif(p_item ->> 'time', '')::time;
  v_minutes   integer := nullif(p_item ->> 'durationMinutes', '')::integer;
  v_dl_date   date := nullif(p_item #>> '{deadline,date}', '')::date;
  v_dl_time   time := nullif(p_item #>> '{deadline,time}', '')::time;
  v_repeat    jsonb := case when jsonb_typeof(p_item -> 'repeat') = 'object' then p_item -> 'repeat' end;
  v_google    text := coalesce(nullif(p_item ->> 'google', ''), 'none');
  v_connected boolean := coalesce((p_item ->> 'googleConnected')::boolean, true);
  v_today     date := coalesce(nullif(p_item ->> 'today', '')::date, (now() at time zone 'Europe/Oslo')::date);
  v_section   text := nullif(p_item ->> 'section', '');
  v_scope     text := coalesce(nullif(p_item ->> 'scope', ''), 'item');
  v_task_id   uuid := nullif(p_item ->> 'taskId', '')::uuid;
  v_block_id  uuid := nullif(p_item ->> 'blockId', '')::uuid;
  v_plan_id   uuid := nullif(p_item ->> 'scheduleBlockId', '')::uuid;
  v_occ       date := nullif(p_item ->> 'occurrenceDate', '')::date;
  v_list_raw  text := nullif(p_item ->> 'googleTaskList', '');
  v_labels    text[] := case when jsonb_typeof(p_item -> 'labels') = 'array' then array(
                          select e #>> '{}' from jsonb_array_elements(p_item -> 'labels') e where jsonb_typeof(e) = 'string') end;
  -- 183: the sheet's zone; one the database doesn't know is left out (an edit keeps the item's, a new item takes
  -- the phone's or the home zone) — a phone reporting an old name never fails a save.
  v_zone      text := case when public.time_zone_ok(btrim(p_item ->> 'timeZone')) then btrim(p_item ->> 'timeZone') end;
  -- 186: the sheet's place — no 'place' key: keep the item's; null: none; an object: checked below.
  v_has_place boolean := p_item ? 'place';
  v_place     jsonb := case when jsonb_typeof(p_item -> 'place') = 'object' then p_item -> 'place' end;
  v_old_place jsonb;  -- a repeat turned into a one-off: the place it had
  -- 193: the item's calendar fields — a key left out: keep the item's; null: none of its own (alerts: the area's,
  -- showAs: by its length, travelMinutes: automatic, repeatEnd: never); a value: checked below.
  v_has_alerts boolean := p_item ? 'alerts';
  v_alerts     integer[];
  v_has_show   boolean := p_item ? 'showAs';
  v_show       text := nullif(p_item ->> 'showAs', '');
  v_has_url    boolean := p_item ? 'url';
  v_url        text := nullif(btrim(coalesce(p_item ->> 'url', '')), '');
  v_has_travel boolean := p_item ? 'travelMinutes';
  v_travel     integer;
  v_has_end    boolean := p_item ? 'repeatEnd';
  v_until      date;
  v_count      integer;
  v_old_alerts integer[];  -- the one-off a repeat was (or the repeat a one-off was): its fields
  v_old_show   text;
  v_old_url    text;
  v_old_travel integer;
  v_src_type  text := nullif(p_item #>> '{source,type}', '');
  v_src_raw   text := nullif(p_item #>> '{source,id}', '');
  -- The sheet's extras: the slot's (and a repeat's) look, a window's start,
  -- the slot's own origin (time_blocks' vocabulary, a TV episode's numbers).
  v_cat_in    text := nullif(p_item ->> 'category', '');
  v_color_in  text := nullif(p_item ->> 'color', '');
  v_has_start boolean := p_item ? 'startDate';
  v_start     date := nullif(p_item ->> 'startDate', '')::date;
  v_bsrc      jsonb := case when jsonb_typeof(p_item -> 'blockSource') = 'object' then p_item -> 'blockSource' end;
  v_bsrc_type text;
  v_bsrc_id   uuid;
  v_season    integer;
  v_episode   integer;
  v_uuid_re   constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_list      uuid;
  v_src_id    uuid;
  t           public.tasks%rowtype;
  b           public.time_blocks%rowtype;
  p           public.schedule_blocks%rowtype;
  v_created   boolean := false;
  v_sync_was  boolean := false;
  v_sync      boolean;
  v_want_blk  boolean;
  v_busy      boolean;
  v_drop      uuid;
  v_replaced_task uuid;
  v_replaced_plan uuid;
  v_replaced_event text;
  v_kind      text;
  v_days      integer[];
  v_interval  integer;
  v_unit      text;
  v_dates     date[];
  v_starts    date;
  v_end       time;
  v_category  text;
  v_task_src  text;
  v_is_occ    boolean := false;
  v_due_date  date;
  v_due_time  time;
  v_day_task  uuid;
  v_plan_target text;
  v_day_link  record;
  v_day_plan  uuid;
  v_keep_start boolean := false;
  -- 220: an iPhone calendar's event over several days (D9). endDate: an all-day item's last day (included); a key
  -- left out keeps the item's span (its start moved, its length kept). A timed item's span is its length.
  v_has_span  boolean := p_item ? 'endDate';
  v_span_end  date := nullif(p_item ->> 'endDate', '')::date;
  -- 256: "every N days / weeks / months after done" — a key left out keeps the item's, null takes it off.
  v_has_after boolean := p_item ? 'repeatAfter';
  v_after_n   integer;
  v_after_u   text;
begin
  v_created := v_task_id is null and v_block_id is null and v_plan_id is null;
  if v_user is null then
    raise exception 'app_save_item: not signed in' using errcode = '28000';
  end if;
  if v_title = '' then
    raise exception 'A title is needed' using errcode = 'IT001';
  end if;
  if v_domain not in ('personal', 'work', 'media') or v_priority not in ('low', 'medium', 'high')
     or v_google not in ('tasks', 'calendar', 'both', 'none') or v_scope not in ('item', 'day', 'all') then
    raise exception 'app_save_item: unknown domain, priority, Google target or scope' using errcode = '22023';
  end if;
  if v_list_raw ~ v_uuid_re then v_list := v_list_raw::uuid; end if;
  if v_src_raw ~ v_uuid_re then v_src_id := v_src_raw::uuid; end if;
  if v_bsrc is not null then
    v_bsrc_type := public.item_block_source(nullif(v_bsrc ->> 'type', ''));
    if (v_bsrc ->> 'id') ~ v_uuid_re then v_bsrc_id := (v_bsrc ->> 'id')::uuid; end if;
    v_season := nullif(v_bsrc ->> 'seasonNumber', '')::integer;
    v_episode := nullif(v_bsrc ->> 'episodeNumber', '')::integer;
  end if;
  if v_cat_in is not null and v_cat_in not in ('daily', 'training', 'media', 'games', 'work', 'projects', 'football', 'other') then v_cat_in := null; end if;
  if v_time is null then v_minutes := null; end if;
  if v_minutes is not null and (v_minutes < 1 or v_minutes > case when v_repeat is null or v_scope = 'day' then 527040 else 1440 end) then
    raise exception 'A length is 1 minute to 24 hours' using errcode = 'IT005';
  end if;
  if v_section is not null and v_section not in ('inbox', 'today', 'backlog') then v_section := null; end if;
  if v_has_place and jsonb_typeof(p_item -> 'place') not in ('object', 'null') then
    raise exception 'That place can''t be saved' using errcode = '22023';
  end if;
  if v_place is not null and (v_place = '{}'::jsonb or not public.place_ok(v_place)) then
    raise exception 'That place can''t be saved' using errcode = '22023';
  end if;
  -- 193: each calendar field checked where it enters, by the columns' own rules (item_alerts_ok, item_url_ok, the
  -- travel and Show As lists) — a value that fails stops the save with a message, never dropped without a word.
  if v_has_alerts and (jsonb_typeof(p_item -> 'alerts') not in ('array', 'null')
     or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_item -> 'alerts') = 'array' then p_item -> 'alerts' else '[]'::jsonb end) e
                 where jsonb_typeof(e) <> 'number' or e::text !~ '^[0-9]{1,5}$')) then
    raise exception 'Those alerts can''t be saved' using errcode = '22023';
  end if;
  if jsonb_typeof(p_item -> 'alerts') = 'array' then
    v_alerts := array(select x.e::text::integer from jsonb_array_elements(p_item -> 'alerts') with ordinality as x(e, n) order by x.n);
    if not public.item_alerts_ok(v_alerts) then
      raise exception 'Those alerts can''t be saved' using errcode = '22023';
    end if;
  end if;
  if v_has_show and (jsonb_typeof(p_item -> 'showAs') not in ('string', 'null') or v_show not in ('busy', 'free')) then
    raise exception 'Show As is Busy or Free' using errcode = '22023';
  end if;
  if v_has_url and (jsonb_typeof(p_item -> 'url') not in ('string', 'null') or (v_url is not null and not public.item_url_ok(v_url))) then
    raise exception 'That link can''t be saved: a web address starting with https:// (at most 2048 characters)' using errcode = '22023';
  end if;
  if v_has_travel and (jsonb_typeof(p_item -> 'travelMinutes') not in ('number', 'null')
     or (jsonb_typeof(p_item -> 'travelMinutes') = 'number'
         and ((p_item ->> 'travelMinutes') !~ '^[0-9]{1,3}$' or (p_item ->> 'travelMinutes')::integer not in (0, 5, 15, 30, 60, 90, 120)))) then
    raise exception 'That travel time can''t be saved' using errcode = '22023';
  end if;
  if jsonb_typeof(p_item -> 'travelMinutes') = 'number' then v_travel := (p_item ->> 'travelMinutes')::integer; end if;
  if v_has_end and jsonb_typeof(p_item -> 'repeatEnd') not in ('object', 'null') then
    raise exception 'End Repeat is never, a day or a number of times' using errcode = '22023';
  end if;
  if jsonb_typeof(p_item -> 'repeatEnd') = 'object' then
    if exists (select 1 from jsonb_object_keys(p_item -> 'repeatEnd') k where k not in ('until', 'count'))
       or ((p_item -> 'repeatEnd') ? 'until') = ((p_item -> 'repeatEnd') ? 'count')
       or ((p_item -> 'repeatEnd') ? 'until' and coalesce(p_item #>> '{repeatEnd,until}', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
       or ((p_item -> 'repeatEnd') ? 'count' and (jsonb_typeof(p_item #> '{repeatEnd,count}') <> 'number'
           or (p_item #>> '{repeatEnd,count}') !~ '^[0-9]{1,3}$' or (p_item #>> '{repeatEnd,count}')::integer not between 1 and 999)) then
      raise exception 'End Repeat is never, a day or 1 to 999 times' using errcode = '22023';
    end if;
    v_until := (p_item #>> '{repeatEnd,until}')::date;
    v_count := (p_item #>> '{repeatEnd,count}')::integer;
  end if;
  -- 256: after done — checked where it enters, by the columns' own rule; only for a one-off.
  if v_has_after and jsonb_typeof(p_item -> 'repeatAfter') not in ('object', 'null') then
    raise exception 'After done is every 1 to 99 days, weeks or months' using errcode = '22023';
  end if;
  if jsonb_typeof(p_item -> 'repeatAfter') = 'object' then
    if exists (select 1 from jsonb_object_keys(p_item -> 'repeatAfter') k where k not in ('every', 'unit'))
       or jsonb_typeof(p_item #> '{repeatAfter,every}') is distinct from 'number'
       or (p_item #>> '{repeatAfter,every}') !~ '^[1-9][0-9]?$'
       or jsonb_typeof(p_item #> '{repeatAfter,unit}') is distinct from 'string'
       or (p_item #>> '{repeatAfter,unit}') not in ('day', 'week', 'month') then
      raise exception 'After done is every 1 to 99 days, weeks or months' using errcode = '22023';
    end if;
    v_after_n := (p_item #>> '{repeatAfter,every}')::integer;
    v_after_u := p_item #>> '{repeatAfter,unit}';
    if v_repeat is not null or v_scope = 'day' then
      raise exception 'After done is for an item that doesn''t repeat on set days' using errcode = 'IT025';
    end if;
  end if;

  -- 156: a repeat sent with a day's task (its sheet opened from a list) is
  -- that day's repeat — All days of it, never a second repeat; its start stays.
  if v_repeat is not null and v_scope <> 'day' and v_plan_id is null and v_task_id is not null then
    select x.schedule_block_id into v_day_plan from public.tasks x
     where x.id = v_task_id and x.user_id = v_user and x.occurrence_date is not null
       and exists (select 1 from public.schedule_blocks s where s.id = x.schedule_block_id);
    if v_day_plan is not null then
      v_plan_id := v_day_plan;
      v_scope := 'all';
      v_task_id := null;
      v_block_id := null;
      v_keep_start := true;
    end if;
  end if;

  -- ── A repeating item's rule ────────────────────────────────────────────
  if v_repeat is not null and v_scope <> 'day' then
    v_kind := coalesce(nullif(v_repeat ->> 'kind', ''), 'weekly');
    v_days := coalesce(array(select distinct x::integer from jsonb_array_elements_text(coalesce(v_repeat -> 'daysOfWeek', '[]'::jsonb)) x order by 1), '{}');
    v_interval := nullif(v_repeat ->> 'interval', '')::integer;
    v_unit := nullif(v_repeat ->> 'unit', '');
    v_dates := coalesce(array(select distinct x::date from jsonb_array_elements_text(coalesce(v_repeat -> 'dates', '[]'::jsonb)) x order by 1), '{}');
    v_starts := coalesce(nullif(v_repeat ->> 'startsOn', '')::date, v_date, v_today);
    -- One shape per meaning (planModal.config.repeatRowFromForm).
    if v_kind = 'interval' and coalesce(v_interval, 1) = 1 then
      if v_unit = 'week' then v_kind := 'weekly';
      elsif v_unit = 'month' then v_kind := 'monthly';
      elsif v_unit = 'day' then v_kind := 'weekly'; v_days := array[0, 1, 2, 3, 4, 5, 6];
      end if;
    end if;
    if v_kind = 'weekly' then
      if cardinality(v_days) = 0 then raise exception 'Pick at least one day' using errcode = 'IT006'; end if;
      v_interval := null; v_unit := null; v_dates := null;
    elsif v_kind = 'monthly' then
      v_days := v_days[1:1]; v_interval := null; v_unit := null; v_dates := null;
    elsif v_kind = 'interval' then
      v_dates := null;
      if v_unit = 'day' then v_days := '{}';
      elsif v_unit = 'month' then v_days := v_days[1:1];
      end if;
    elsif v_kind = 'dates' then
      if cardinality(v_dates) = 0 then raise exception 'Pick at least one date' using errcode = 'IT006'; end if;
      v_days := '{}'; v_interval := null; v_unit := null;
      v_starts := least(v_starts, v_dates[1]);
    else
      raise exception 'app_save_item: unknown repeat kind' using errcode = '22023';
    end if;
    v_end := case when v_time is null then null else (v_time + make_interval(mins => coalesce(v_minutes, 15)))::time end;
    v_busy := v_time is not null and v_minutes is not null;

    if v_plan_id is not null then
      select * into p from public.schedule_blocks s where s.id = v_plan_id and s.user_id = v_user for update;
      if not found then raise exception 'This repeating item is not there any more' using errcode = 'IT004'; end if;
      if v_keep_start then v_starts := least(p.effective_from, coalesce(v_dates[1], p.effective_from)); end if;
      if (v_has_end and v_until < v_starts) or (not v_has_end and p.repeat_count is null and p.repeat_until < v_starts) then
        raise exception 'The repeat ends before it starts: pick a later End Repeat' using errcode = 'IT007';
      end if;
      update public.schedule_blocks set
        title = v_title, notes = v_notes, domain = v_domain, priority = v_priority,
        days_of_week = v_days, repeat_kind = v_kind, repeat_interval = v_interval, repeat_unit = v_unit, repeat_dates = v_dates,
        effective_from = v_starts, start_time = v_time, end_time = v_end, busy = v_busy,
        category = coalesce(v_cat_in, p.category), color = coalesce(v_color_in, p.color),
        time_zone = coalesce(v_zone, p.time_zone),
        place = case when v_has_place then v_place else p.place end,
        alerts = case when v_has_alerts then v_alerts else p.alerts end,
        show_as = case when v_has_show then v_show else p.show_as end,
        url = case when v_has_url then v_url else p.url end,
        travel_minutes = case when v_has_travel then v_travel else p.travel_minutes end,
        repeat_until = case when v_has_end then v_until else p.repeat_until end,
        repeat_count = case when v_has_end then v_count else p.repeat_count end,
        google_target = v_google, updated_at = now()
      where id = v_plan_id;
    else
      v_task_src := public.item_task_source(v_src_type);
      v_category := coalesce(v_cat_in, public.item_default_category(v_domain, v_task_src));
      -- A one-off item turned into a repeat: its slot's category stays.
      if v_task_id is not null and v_cat_in is null then
        select * into b from public.time_blocks x where x.task_id = v_task_id and x.user_id = v_user;
        if found then v_category := b.category; end if;
      end if;
      if v_until < v_starts then
        raise exception 'The repeat ends before it starts: pick a later End Repeat' using errcode = 'IT007';
      end if;
      -- 193: a one-off turned into a repeat keeps its calendar fields, as it keeps its place.
      if v_task_id is not null then
        select x.alerts, x.show_as, x.url, x.travel_minutes into v_old_alerts, v_old_show, v_old_url, v_old_travel
          from public.time_blocks x where x.task_id = v_task_id and x.user_id = v_user;
      end if;
      insert into public.schedule_blocks (user_id, title, notes, domain, priority, days_of_week, repeat_kind, repeat_interval,
                                          repeat_unit, repeat_dates, effective_from, start_time, end_time, busy, color, category,
                                          google_target, time_zone, place, alerts, show_as, url, travel_minutes,
                                          repeat_until, repeat_count)
      values (v_user, v_title, v_notes, v_domain, v_priority, v_days, v_kind, v_interval, v_unit, v_dates, v_starts,
              v_time, v_end, v_busy, coalesce(v_color_in, 'blue'), v_category, v_google, coalesce(v_zone, ''),
              case when v_has_place then v_place
                   else coalesce((select x.place from public.time_blocks x where x.task_id = v_task_id and x.user_id = v_user), '{}'::jsonb) end,
              case when v_has_alerts then v_alerts else v_old_alerts end, case when v_has_show then v_show else v_old_show end,
              case when v_has_url then v_url else v_old_url end, case when v_has_travel then v_travel else v_old_travel end,
              v_until, v_count)
      returning id into v_plan_id;
      if v_task_id is not null then
        -- The one-off it was: its slot goes with it (ON DELETE CASCADE), and the
        -- outboxes queue its Google Task and event for removal (the browser
        -- removes the event right away too: replacedEventId).
        select x.google_calendar_event_id into v_replaced_event from public.time_blocks x where x.task_id = v_task_id;
        delete from public.tasks where id = v_task_id and user_id = v_user;
        if found then v_replaced_task := v_task_id; else v_replaced_event := null; end if;
      end if;
    end if;
    -- 156: its untouched days from today on follow the rule, and today's task
    -- is made now when the repeat has today (the job would make it within the hour).
    v_day_task := public.repeat_days_follow_rule(v_plan_id, v_today, v_connected);
    -- Only a day still waiting for its Google Task is worth waiting for (a
    -- series moving to Google Tasks goes once it is there); one ticked or not
    -- on Google Tasks: nothing to wait for.
    select x.id into v_day_task from public.tasks x
     where x.id = v_day_task and x.status in ('open', 'in_progress', 'waiting') and x.google_sync_enabled;
    return jsonb_build_object('taskId', null, 'blockId', null, 'scheduleBlockId', v_plan_id, 'created', v_created,
                              'replacedTaskId', v_replaced_task, 'replacedEventId', v_replaced_event, 'occurrence', false,
                              'dayTaskId', v_day_task, 'calendarFields', true, 'afterDone', true);
  end if;

  -- 156: a day's task opened as a plain item (Home's list, the Tasks tab) is
  -- still that day of its repeat: its edit is the day's ("This day" — 142's
  -- split, reusing the task), never a slot its repeat doesn't know about.
  if v_repeat is null and v_scope = 'item' and v_task_id is not null and v_block_id is null then
    select x.schedule_block_id, x.occurrence_date into v_day_link from public.tasks x
     where x.id = v_task_id and x.user_id = v_user and x.schedule_block_id is not null and x.occurrence_date is not null
       and not exists (select 1 from public.time_blocks y where y.task_id = x.id);
    if v_day_link.schedule_block_id is not null then
      v_plan_id := v_day_link.schedule_block_id;
      v_occ := v_day_link.occurrence_date;
      v_scope := 'day';
    end if;
  end if;

  -- ── One day of a repeating item ─────────────────────────────────────────
  if v_scope = 'day' then
    if v_plan_id is null or v_occ is null then
      raise exception 'app_save_item: a day of a repeat needs scheduleBlockId and occurrenceDate' using errcode = '22023';
    end if;
    select o.block_id, o.task_id into v_block_id, v_task_id
      from public.item_occurrence(v_plan_id, v_occ, v_today, v_user) o;
    v_is_occ := true;
    v_created := false;
    -- A day of a repeat on Google Tasks (156) keeps it; a day of any other
    -- repeat doesn't move there on its own (its series holds the day).
    select public.repeat_day_target(s) into v_plan_target from public.schedule_blocks s where s.id = v_plan_id;
    if v_google in ('tasks', 'both') and coalesce(v_plan_target, 'none') not in ('tasks', 'both') then v_google := 'calendar'; end if;
  end if;

  -- ── A one-off item (or that day) ────────────────────────────────────────
  if v_time is not null and v_date is null then
    raise exception 'A time needs a day' using errcode = 'IT003';
  end if;
  if v_google in ('calendar', 'both') and v_date is null then
    raise exception 'Google Calendar needs a day: pick one, or choose Google Tasks' using errcode = 'IT003';
  end if;

  -- A repeating item given "no repeat" becomes a one-off item: only when the
  -- save edits the rule itself (scope 'all', no task or slot of its own) —
  -- never by leaving the repeat out of a day's or an item's save. The rule
  -- goes (its series through the calendar outbox); days already split off stay.
  if v_repeat is null and v_plan_id is not null and v_scope = 'all' and not v_is_occ
     and v_task_id is null and v_block_id is null then
    select s.google_calendar_event_id, s.place, s.alerts, s.show_as, s.url, s.travel_minutes
      into v_replaced_event, v_old_place, v_old_alerts, v_old_show, v_old_url, v_old_travel
      from public.schedule_blocks s where s.id = v_plan_id and s.user_id = v_user;
    delete from public.schedule_blocks where id = v_plan_id and user_id = v_user;
    if found then v_replaced_plan := v_plan_id; else v_replaced_event := null; end if;
    v_plan_id := null;
  end if;

  if v_task_id is null and v_block_id is not null then
    -- An old standalone slot opened in the sheet: it gets its task now.
    select * into b from public.time_blocks x where x.id = v_block_id and x.user_id = v_user for update;
    if not found then raise exception 'This item is not there any more' using errcode = 'IT004'; end if;
    v_task_id := b.task_id;
    if v_src_type is null and b.source_type is not null then
      v_src_type := b.source_type; v_src_id := coalesce(v_src_id, b.source_id);
    end if;
  end if;

  -- A training session's day IS its deadline (142 moves the two together):
  -- it never has one of its own.
  if v_task_id is not null then
    select * into t from public.tasks x where x.id = v_task_id and x.user_id = v_user for update;
    if not found then raise exception 'This item is not there any more' using errcode = 'IT004'; end if;
  end if;
  v_task_src := case when v_src_type is not null then public.item_task_source(v_src_type) else coalesce(t.source_type, 'manual') end;
  if v_task_src = 'training_session' or t.hevy_routine_id is not null then
    v_dl_date := null; v_dl_time := null;
  end if;
  -- 256: one day of a repeat (a day's task routed here), a training session or a project's task never comes back by itself.
  -- One that had the rule before it became one keeps it unused: refusing it would stop every later edit of the item.
  if v_after_n is not null and t.after_done_every is null and (v_is_occ or v_task_src = 'training_session' or t.hevy_routine_id is not null
                                or t.schedule_block_id is not null or t.project_id is not null) then
    raise exception 'After done is for an item of its own' using errcode = 'IT025';
  end if;
  -- "+ Deadline" is the task's due; without one, the due is the item's own day and time.
  v_due_date := coalesce(v_dl_date, v_date);
  v_due_time := case when v_dl_date is not null then v_dl_time else v_time end;

  if v_task_id is null then
    v_sync := v_connected and v_google in ('tasks', 'both');
    insert into public.tasks (user_id, title, description, domain, section, status, priority, start_date, due_date, due_time,
                             source_type, source_id, google_target, google_sync_enabled, google_tasklist_id, labels,
                             after_done_every, after_done_unit)
    values (v_user, v_title, v_notes, v_domain, coalesce(v_section, public.item_section_for_day(v_date, v_today)), 'open',
            v_priority, v_start, v_due_date, v_due_time, v_task_src, v_src_id, v_google, v_sync, v_list, coalesce(v_labels, '{}'),
            v_after_n, v_after_u)
    returning * into t;
    v_task_id := t.id;
  else
    v_sync_was := t.google_sync_enabled;
    v_sync := case
      when v_google in ('tasks', 'both') then v_connected or t.google_sync_enabled
      when v_google = 'calendar' then t.google_sync_enabled
      else false
    end;
    update public.tasks set
      title = v_title, description = v_notes, domain = v_domain, priority = v_priority,
      section = coalesce(v_section,
                         case when v_date is not null then public.item_section_for_day(v_date, v_today)
                              when t.section in ('inbox', 'today', 'backlog') then t.section
                              else 'backlog' end),
      start_date = case when v_has_start then v_start else t.start_date end,
      due_date = v_due_date, due_time = v_due_time,
      google_target = v_google, google_sync_enabled = v_sync,
      google_tasklist_id = coalesce(v_list, t.google_tasklist_id),
      labels = coalesce(v_labels, t.labels),
      after_done_every = case when v_has_after then v_after_n else t.after_done_every end,
      after_done_unit = case when v_has_after then v_after_u else t.after_done_unit end,
      source_type = v_task_src,
      source_id = case when v_src_type is not null then v_src_id else t.source_id end
    where id = v_task_id
    returning * into t;
  end if;

  -- The slot: the item's day and time — wanted for a time, for a day on
  -- Google Calendar, and for a day whose deadline is elsewhere.
  v_want_blk := v_time is not null
    or (v_date is not null and (v_google in ('calendar', 'both') or v_dl_date is not null));
  v_busy := v_time is not null and v_minutes is not null;
  if v_block_id is not null then
    select * into b from public.time_blocks x where x.id = v_block_id and x.user_id = v_user for update;
    if not found then v_block_id := null; end if;
  end if;
  if v_block_id is null then
    select * into b from public.time_blocks x where x.task_id = v_task_id and x.user_id = v_user for update;
    if found then v_block_id := b.id; end if;
  end if;

  -- 220: over 24 hours or to a later day only for an iPhone calendar's event (time_blocks_span_ok); its end day after
  -- its start, within a year.
  if (coalesce(v_minutes, 0) > 1440 or (v_has_span and v_span_end is not null and v_time is null))
     and coalesce(b.source_type, '') <> 'calendar' then
    raise exception 'A length is 1 minute to 24 hours' using errcode = 'IT005';
  end if;
  if v_has_span and v_span_end is not null and v_time is null and (v_date is null or v_span_end <= v_date or v_span_end > v_date + 366) then
    raise exception 'The end day is after the start day, within a year' using errcode = 'IT005';
  end if;
  if v_want_blk then
    if v_block_id is not null then
      update public.time_blocks set
        date = v_date, start_time = v_time,
        duration_minutes = case when v_time is null then b.duration_minutes else coalesce(v_minutes, 15) end,
        busy = v_busy, title = v_title, task_id = v_task_id,
        time_zone = coalesce(v_zone, b.time_zone),
        place = case when v_has_place then v_place else b.place end,
        alerts = case when v_has_alerts then v_alerts else b.alerts end,
        show_as = case when v_has_show then v_show else b.show_as end,
        url = case when v_has_url then v_url else b.url end,
        travel_minutes = case when v_has_travel then v_travel else b.travel_minutes end,
        end_date = case when v_has_span and v_time is null then v_span_end else b.end_date end,
        category = coalesce(v_cat_in, b.category), color = coalesce(v_color_in, b.color),
        source_type = case when v_bsrc is not null then v_bsrc_type else b.source_type end,
        source_id = case when v_bsrc is not null then v_bsrc_id else b.source_id end,
        season_number = case when v_bsrc is not null then v_season else b.season_number end,
        episode_number = case when v_bsrc is not null then v_episode else b.episode_number end,
        updated_at = now()
      where id = v_block_id;
      -- 220: the end day sent as it was while the start moved — it stays (time_block_span moved it along).
      if v_has_span and v_time is null and v_span_end is not null and v_span_end is not distinct from b.end_date
         and v_date is distinct from b.date then
        update public.time_blocks set end_date = v_span_end where id = v_block_id;
      end if;
    else
      insert into public.time_blocks (user_id, date, title, start_time, duration_minutes, busy, color, category, task_id,
                                      source_type, source_id, season_number, episode_number, time_zone, place,
                                      alerts, show_as, url, travel_minutes)
      values (v_user, v_date, v_title, v_time, case when v_time is null then 60 else coalesce(v_minutes, 15) end, v_busy,
              coalesce(v_color_in, 'accent'), coalesce(v_cat_in, public.item_default_category(v_domain, t.source_type)), v_task_id,
              case when v_bsrc is not null then v_bsrc_type else public.item_block_source(coalesce(v_src_type, t.source_type)) end,
              case when v_bsrc is not null then v_bsrc_id else coalesce(v_src_id, t.source_id) end,
              v_season, v_episode, coalesce(v_zone, ''), case when v_has_place then v_place else coalesce(v_old_place, '{}'::jsonb) end,
              case when v_has_alerts then v_alerts else v_old_alerts end, case when v_has_show then v_show else v_old_show end,
              case when v_has_url then v_url else v_old_url end, case when v_has_travel then v_travel else v_old_travel end)
      returning id into v_block_id;
    end if;
  elsif v_block_id is not null then
    if b.google_calendar_event_id is not null then
      -- Its event goes first (the browser), then the slot.
      v_drop := v_block_id;
    else
      -- A day split off a repeat keeps its day out of the repeat (142).
      delete from public.time_blocks where id = v_block_id;
      v_block_id := null;
    end if;
  end if;

  return jsonb_build_object(
    'taskId', v_task_id, 'blockId', v_block_id, 'scheduleBlockId', case when v_is_occ then v_plan_id end,
    'created', v_created, 'occurrence', v_is_occ, 'occurrenceDate', case when v_is_occ then v_occ end,
    'blockToDrop', v_drop, 'replacedScheduleBlockId', v_replaced_plan, 'replacedEventId', v_replaced_event,
    'googleSyncWas', v_sync_was, 'googleSync', t.google_sync_enabled, 'labels', to_jsonb(t.labels), 'calendarFields', true, 'afterDone', true);
end;
$$;
revoke all on function public.app_save_item(jsonb) from public, anon;
grant execute on function public.app_save_item(jsonb) to authenticated;

create or replace function public.app_save_item_once(p_key uuid, p_item jsonb, p_user uuid default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_answer jsonb;
begin
  if v_user is null then
    raise exception 'app_save_item_once: not signed in' using errcode = '28000';
  end if;
  -- The account the tap was made in: one that waited while somebody else signed in is never theirs.
  if p_user is not null and p_user <> v_user then
    raise exception 'app_save_item_once: made in another account' using errcode = '42501';
  end if;
  if p_key is null then
    raise exception 'app_save_item_once: a key is needed' using errcode = '22023';
  end if;
  if concat(p_item ->> 'taskId', p_item ->> 'blockId', p_item ->> 'scheduleBlockId') <> '' then
    raise exception 'app_save_item_once: only a new item is saved by its key' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('app_save_item_once:' || v_user::text || ':' || p_key::text, 0));
  select k.answer into v_answer from public.item_save_keys k where k.user_id = v_user and k.key = p_key;
  if found then
    return v_answer;
  end if;

  -- 256: a quick add picked from an earlier item may bring its category (215's details), in the same transaction.
  if p_item ? 'details' then
    v_answer := public.app_save_item(p_item - 'details', null, p_item -> 'details');
  else
    v_answer := public.app_save_item(p_item);
  end if;
  insert into public.item_save_keys (user_id, key, answer) values (v_user, p_key, v_answer);
  delete from public.item_save_keys k where k.user_id = v_user and k.created_at < now() - interval '60 days';
  return v_answer;
end
$$;
revoke all on function public.app_save_item_once(uuid, jsonb, uuid) from public, anon, service_role;
grant execute on function public.app_save_item_once(uuid, jsonb, uuid) to authenticated;

-- ── D. Earlier items while a title is typed ──────────────────────────────────

-- The caller's earlier items that fit the words typed so far (three letters or more), each title once (compared by
-- search_norm): the open one when there is one (its nearest day), else the one done last. A cancelled one isn't
-- offered, nor a training session (Training plans those). Best fit first, then the latest; an open one that comes back
-- after done and has exactly these words stands first.
create or replace function public.app_similar_items(p_text text, p_limit integer default 5)
returns table (
  task_id uuid, title text, is_open boolean, day date, domain text, category text, priority text, labels text[],
  duration_minutes integer, google_tasklist_id uuid, after_done_every integer, after_done_unit text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with asked as materialized (
    select n.q, array_agg('%' || w || '%') as somewhere, array_agg('% ' || w || '%') as begins
      from (select public.search_norm(left(p_text, 200)) as q) n, unnest((string_to_array(n.q, ' '))[1:8]) w
     where char_length(n.q) >= 3 group by n.q
  ),
  -- Each different title is made comparable once, however often it was done; the fit is search_fit's own four steps, worked out
  -- here (as 257: a call of it for each of thousands of titles took seconds; the scenarios compare the two).
  titles as materialized (
    select k.title, k.key, case when k.key = a.q then 0 when starts_with(k.key, a.q) then 1 when ' ' || k.key like all (a.begins) then 2 else 3 end as fit
      from asked a cross join (select distinct t.title from public.tasks t
                                where t.user_id = (select auth.uid()) and t.status <> 'cancelled'
                                  and t.source_type <> 'training_session' and t.hevy_routine_id is null) d
           cross join lateral (select d.title, public.search_norm(d.title) as key offset 0) k
     where k.key like all (a.somewhere)
  ),
  found as (
    select distinct on (f.key) f.fit, t.*, t.status <> 'done' as still_open
      from titles f
      join public.tasks t on t.title = f.title and t.user_id = (select auth.uid()) and t.status <> 'cancelled'
                         and t.source_type <> 'training_session' and t.hevy_routine_id is null
     order by f.key, t.status <> 'done' desc, case when t.status <> 'done' then t.due_date end asc nulls last,
              t.completed_at desc nulls last, t.created_at desc, t.id
  ),
  dated as (
    select f.*, case when f.still_open then coalesce(b.date, f.due_date) else (f.completed_at at time zone 'Europe/Oslo')::date end as shown_day,
           coalesce(b.category, f.details ->> 'category') as shown_category,
           case when b.busy and b.start_time is not null then least(b.duration_minutes, 1440) end as minutes
      from found f
      left join public.time_blocks b on b.task_id = f.id and b.user_id = f.user_id
  )
  select d.id, d.title, d.still_open, d.shown_day, d.domain, d.shown_category, d.priority, d.labels, d.minutes, d.google_tasklist_id,
         d.after_done_every, d.after_done_unit
    from dated d
   order by (d.fit = 0 and d.still_open and d.after_done_every is not null) desc, d.fit,
            coalesce(d.shown_day, (d.created_at at time zone 'Europe/Oslo')::date) desc, d.title, d.id
   limit least(greatest(coalesce(p_limit, 5), 1), 10)
$$;
revoke all on function public.app_similar_items(text, integer) from public, anon, service_role;
grant execute on function public.app_similar_items(text, integer) to authenticated;
comment on function public.app_similar_items(text, integer) is
  'Earlier items of the caller that fit the words typed so far (256), each title once: open, or when it was last done.';
