-- Migration 222 (the work log: Work's add-on fields in tasks.details, one day of a repeat's fields with no split, a trip
-- to or from work logging the day) on the item chain with 210, 211 and 215, after 222 ran twice
-- (scripts/verify-db-worklog.mjs). Setup and checks run as the superuser; app calls as `authenticated` (test.uid picks
-- the caller: unset = the owner, user 2 = another allowed account, 'none' = no user). Days are counted from today's
-- Oslo date, so the run never depends on the calendar. Made-up titles only.
--   R  the runs: one CHECK, every row as it was
--   C  the details check (Work's where / in / out; 215's fields still taken; never mixed)
--   B  app_repeat_day_details: a repeat's day, no slot, no EXDATE; not a day of it; another account's
--   T  app_work_trip both ways, its Undo, no work day, a skipped / missed day, a dated Work item, times out of range,
--      another account, not signed in
create or replace function public.w_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
grant execute on function public.w_ok(boolean, text) to authenticated;
-- The SQLSTATE and message a statement fails with, or 'written'.
create or replace function public.w_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'written';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end $$;
grant execute on function public.w_err(text) to authenticated;
create table public.w_keep (k text primary key, v jsonb);
grant all on public.w_keep to authenticated;
create or replace function public.w_v(p_k text) returns jsonb language sql as $$ select v from public.w_keep where k = p_k $$;
grant execute on function public.w_v(text) to authenticated;
-- Read as the superuser sees it.
create or replace function public.w_task(p uuid) returns public.tasks language sql security definer set search_path = '' as $$
  select * from public.tasks where id = p
$$;
grant execute on function public.w_task(uuid) to authenticated;
create or replace function public.w_day(p_plan uuid, p_date date) returns public.tasks language sql security definer set search_path = '' as $$
  select * from public.tasks where schedule_block_id = p_plan and occurrence_date = p_date
$$;
grant execute on function public.w_day(uuid, date) to authenticated;
create or replace function public.w_slots(p_plan uuid) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.time_blocks where schedule_block_id = p_plan
$$;
grant execute on function public.w_slots(uuid) to authenticated;
-- Today in Oslo, and a day counted from it.
create or replace function public.w_d(n integer) returns date language sql stable as $$
  select (now() at time zone 'Europe/Oslo')::date + n
$$;
grant execute on function public.w_d(integer) to authenticated;
-- A time on a day, Oslo's clock.
create or replace function public.w_at(n integer, hhmm text) returns timestamptz language sql stable as $$
  select ((public.w_d(n)::text || ' ' || hhmm)::timestamp at time zone 'Europe/Oslo')
$$;
grant execute on function public.w_at(integer, text) to authenticated;

-- ═══ R. The runs ═════════════════════════════════════════════════════════════
select w_ok((select count(*) from pg_constraint where conname = 'tasks_details_ok') = 1
        and not exists (select 1 from public.tasks where details is not null and not public.task_details_ok(details))
        and (select count(*) from public.tasks) = (select count(*) from public.w_before222),
  'R1 one CHECK on the column, every task still there and every stored detail still valid after 222 ran twice');
select w_ok((select count(*) from pg_proc where proname in ('app_repeat_day_details', 'app_work_trip', 'app_work_trip_undo')) = 3
        and not exists (select 1 from pg_proc where proname in ('app_repeat_day_details', 'app_work_trip', 'app_work_trip_undo', 'task_details_ok', 'task_details_hhmm_ok') and prosecdef)
        and not has_function_privilege('anon', 'public.app_work_trip(date, text, timestamptz)', 'execute')
        and has_function_privilege('authenticated', 'public.app_work_trip(date, text, timestamptz)', 'execute'),
  'R2 the three functions, each once, all with the caller''s rights; the browser may call them, anon may not');

-- ═══ C. The details check ════════════════════════════════════════════════════
insert into public.tasks (id, user_id, title, domain, section, status, due_date) values
  ('a2220000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000001', 'Check row', 'work', 'backlog', 'open', w_d(-30));
set role authenticated;
do $$
declare u text := 'update public.tasks set details = %L::jsonb where id = ''a2220000-0000-4000-8000-000000000001''';
begin
  perform w_ok(w_err(format(u, '{"category":"work","where":"office","in":"08:12","out":"16:05"}')) = 'written',
    'C1 a Work item with no slot keeps its category with Where, In and Out');
  perform w_ok(w_err(format(u, '{"where":"home","in":"07:00"}')) = 'written' and w_err(format(u, '{"out":"23:59"}')) = 'written'
      and w_err(format(u, '{"in":"00:00"}')) = 'written',
    'C2 …and without a category (a repeat''s day, an item with a slot): any of them alone; 00:00 and 23:59 are times');
  perform w_ok(w_err(format(u, '{"where":"garden"}')) like '23514%' and w_err(format(u, '{"where":"Office"}')) like '23514%'
      and w_err(format(u, '{"where":["home"]}')) like '23514%',
    'C3 Where is home or office, nothing else (case included)');
  perform w_ok(w_err(format(u, '{"in":"8:12"}')) like '23514%' and w_err(format(u, '{"in":"24:00"}')) like '23514%'
      and w_err(format(u, '{"in":"08:60"}')) like '23514%' and w_err(format(u, '{"in":812}')) like '23514%'
      and w_err(format(u, '{"out":" 08:00"}')) like '23514%' and w_err(format(u, '{"out":"08:00:00"}')) like '23514%'
      and w_err(format(u, '{"out":"08:00\n"}')) like '23514%' and w_err(format(u, '{"in":"０８:１２"}')) like '23514%',
    'C4 In and Out are HH:MM, 24 h — never 8:12, 24:00, 08:60, a number, spaces, seconds, a newline or other digits');
  perform w_ok(w_err(format(u, '{"where":"home","with":["Ola"]}')) like '23514%' and w_err(format(u, '{"in":"08:00","type":"movie"}')) like '23514%'
      and w_err(format(u, '{"out":"16:00","on":"PS5"}')) like '23514%' and w_err(format(u, '{"category":"work","on":"PS5"}')) like '23514%'
      and w_err(format(u, '{"category":"media","type":"movie","where":"home"}')) like '23514%'
      and w_err(format(u, '{"category":"games","in":"08:00"}')) like '23514%' and w_err(format(u, '{"category":"work","note":"x"}')) like '23514%'
      and w_err(format(u, '{"category":"daily","in":"08:00"}')) like '23514%',
    'C5 Work''s keys never stand beside Media''s or Games'', never under another category, and Work takes no other key');
  perform w_ok(w_err(format(u, '{"category":"media","type":"cinema","with":["Ola"],"cost":{"amount":149.5,"currency":"NOK"},"seats":"H12","booking":"AB12","cinema":"Ringen kino"}')) = 'written'
      and w_err(format(u, '{"category":"games","on":"RP6","with":["Kari"]}')) = 'written' and w_err(format(u, '{"on":"RP6"}')) = 'written'
      and w_err(format(u, '{"category":"media","type":"movie","cost":{"amount":1,"currency":"NOK"}}')) like '23514%',
    'C6 215''s fields are taken as before (a cinema trip, Games'' On), and refused as before (a cost on a movie at home)');
end $$;
reset role;

-- ═══ Setup: "Job Power", every day from 10 days ago at 08:00–16:00, category Work ═══
insert into public.schedule_blocks (id, user_id, title, days_of_week, start_time, end_time, category, effective_from, except_dates,
                                    repeat_kind, google_target, domain, priority, busy) values
  ('a2220000-0000-4000-8000-0000000000b1', '00000000-0000-0000-0000-000000000001', 'Job Power', '{0,1,2,3,4,5,6}', '08:00', '16:00',
   'work', w_d(-10), '{}', 'weekly', 'none', 'work', 'medium', true),
  -- Another account's work repeat (user 2), and a repeat of the owner's that isn't Work.
  ('a2220000-0000-4000-8000-0000000000b2', '00000000-0000-0000-0000-000000000002', 'Other job', '{0,1,2,3,4,5,6}', '09:00', '17:00',
   'work', w_d(-40), '{}', 'weekly', 'none', 'work', 'medium', true),
  ('a2220000-0000-4000-8000-0000000000b3', '00000000-0000-0000-0000-000000000001', 'Morning walk', '{0,1,2,3,4,5,6}', '07:00', '07:30',
   'daily', w_d(-40), '{}', 'weekly', 'none', 'personal', 'medium', true);

-- ═══ B. One day of a repeat: its fields only ═════════════════════════════════
set role authenticated;
do $$
declare p uuid := 'a2220000-0000-4000-8000-0000000000b1'; r jsonb; t public.tasks;
begin
  r := public.app_repeat_day_details(p, w_d(-2), '{"category":"work","where":"home","in":"08:00"}');
  t := w_day(p, w_d(-2));
  perform w_ok(t.id = (r ->> 'taskId')::uuid and t.details = '{"where":"home","in":"08:00"}'::jsonb and r -> 'details' = t.details,
    'B1 a repeat''s day gets its fields on the day''s task (made now), without the category (it is the repeat''s)');
  perform w_ok(w_slots(p) = 0 and (select except_dates = '{}' from public.schedule_blocks where id = p) and t.status = 'open'
      and t.due_date = w_d(-2) and public.repeat_day_untouched(t),
    'B1 …no slot and no day taken out of the repeat (no EXDATE, no extra event): the day stays the repeat''s');
  r := public.app_repeat_day_details(p, w_d(-2), '{"where":"office","in":"08:00","out":"16:00"}');
  perform w_ok((w_day(p, w_d(-2))).details = '{"where":"office","in":"08:00","out":"16:00"}'::jsonb and (w_day(p, w_d(-2))).id = t.id,
    'B2 a second save changes the same task');
  r := public.app_repeat_day_details(p, w_d(-2), null);
  perform w_ok((w_day(p, w_d(-2))).details is null and r -> 'details' = 'null'::jsonb, 'B3 null clears them');
  perform w_ok(w_err(format('select public.app_repeat_day_details(%L, %L, null)', p, w_d(-11))) like '22023 That day is not a day of this repeat%',
    'B4 a day the repeat doesn''t have: refused, nothing made');
  perform w_ok(w_err(format('select public.app_repeat_day_details(%L, %L, %L)', p, w_d(-2), '{"where":"garden"}')) like '22023%'
      and w_err(format('select public.app_repeat_day_details(%L, %L, %L)', p, w_d(-2), '{"category":"work","with":["Ola"]}')) like '22023%',
    'B5 details the rule refuses are refused before anything is written');
end $$;
select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false);
do $$
begin
  perform w_ok(w_err(format('select public.app_repeat_day_details(%L, %L, %L)', 'a2220000-0000-4000-8000-0000000000b1', w_d(-3), '{"where":"home"}')) like 'IT010%'
      and w_day('a2220000-0000-4000-8000-0000000000b1', w_d(-3)) is null,
    'B6 another account can''t reach the owner''s repeat: "not there", nothing made');
end $$;
select set_config('test.uid', '', false);
reset role;

-- ═══ T. A trip to or from work ═══════════════════════════════════════════════
set role authenticated;
do $$
declare p uuid := 'a2220000-0000-4000-8000-0000000000b1'; r jsonb; v uuid;
begin
  r := public.app_work_trip(w_d(-1), 'to', w_at(-1, '08:12'));
  v := (r ->> 'taskId')::uuid;
  insert into public.w_keep values ('to', r);
  perform w_ok(v = (w_day(p, w_d(-1))).id and (w_task(v)).details = '{"in":"08:12","where":"office"}'::jsonb
      and r ->> 'in' = '08:12' and r ->> 'where' = 'office' and r ->> 'time' = '08:12' and r -> 'before' = 'null'::jsonb
      and r ->> 'title' = 'Job Power',
    'T1 to work: the Work repeat''s day — In is the arrival (Oslo''s clock), Where is office; the answer says what it wrote');
  perform w_ok(w_slots(p) = 0 and (select except_dates = '{}' from public.schedule_blocks where id = p) and (w_task(v)).status = 'open',
    'T1 …the day''s task made with no slot (no EXDATE, no extra event); nothing ticked');
  r := public.app_work_trip(w_d(-1), 'from', w_at(-1, '16:05'));
  insert into public.w_keep values ('from', r);
  perform w_ok((r ->> 'taskId')::uuid = v and (w_task(v)).details = '{"in":"08:12","out":"16:05","where":"office"}'::jsonb
      and r -> 'before' = '{"in":"08:12","where":"office"}'::jsonb and r ->> 'out' = '16:05',
    'T2 from work: Out is the trip''s start; In and Where stay');
  -- Undo of the leaving trip: back to what it was; a second Undo changes nothing.
  r := public.app_work_trip_undo(v, w_v('from') -> 'after', w_v('from') -> 'before');
  perform w_ok((r ->> 'changed')::boolean and (w_task(v)).details = '{"in":"08:12","where":"office"}'::jsonb, 'T3 Undo puts the details back');
  r := public.app_work_trip_undo(v, w_v('from') -> 'after', w_v('from') -> 'before');
  perform w_ok(not (r ->> 'changed')::boolean and (w_task(v)).details = '{"in":"08:12","where":"office"}'::jsonb, 'T3 …a second Undo changes nothing');
  -- A change made after the trip: its Undo leaves it alone.
  perform public.app_repeat_day_details(p, w_d(-1), '{"where":"home","in":"08:30"}');
  r := public.app_work_trip_undo(v, w_v('to') -> 'after', w_v('to') -> 'before');
  perform w_ok(not (r ->> 'changed')::boolean and (w_task(v)).details = '{"where":"home","in":"08:30"}'::jsonb,
    'T4 an Undo after a later change never overwrites it');
  r := public.app_work_trip(w_d(-1), 'to', w_at(-1, '07:58'));
  perform w_ok((w_task(v)).details = '{"where":"office","in":"07:58"}'::jsonb, 'T5 a trip to work again: the new arrival, at the office');
end $$;

do $$
declare p uuid := 'a2220000-0000-4000-8000-0000000000b1';
begin
  perform w_ok(w_err(format('select public.app_work_trip(%L, ''to'', %L)', w_d(-20), w_at(-20, '08:00'))) = 'P0002 No work day on ' || to_char(w_d(-20), 'DD.MM.YYYY'),
    'T6 no work day (before the repeat starts, no Work item): "No work day on DD.MM.YYYY", nothing made');
  perform w_ok(not exists (select 1 from public.tasks where due_date = w_d(-20) and title = 'Job Power'), 'T6 …and nothing was made');
end $$;
reset role;

-- A skipped day is no work day; a missed day is one (the owner may have gone and forgotten the tick).
select public.repeat_day_task('a2220000-0000-4000-8000-0000000000b1', w_d(-6), w_d(0), '00000000-0000-0000-0000-000000000001');
select public.repeat_day_task('a2220000-0000-4000-8000-0000000000b1', w_d(-5), w_d(0), '00000000-0000-0000-0000-000000000001');
update public.tasks set status = 'cancelled', closed_reason = null where schedule_block_id = 'a2220000-0000-4000-8000-0000000000b1' and occurrence_date = w_d(-6);
update public.tasks set status = 'cancelled', closed_reason = 'missed' where schedule_block_id = 'a2220000-0000-4000-8000-0000000000b1' and occurrence_date = w_d(-5);
set role authenticated;
do $$
declare p uuid := 'a2220000-0000-4000-8000-0000000000b1'; r jsonb;
begin
  perform w_ok(w_err(format('select public.app_work_trip(%L, ''to'', %L)', w_d(-6), w_at(-6, '08:00'))) like 'P0002 No work day on%'
      and (w_day(p, w_d(-6))).details is null,
    'T7 a skipped day of the work repeat is no work day');
  r := public.app_work_trip(w_d(-5), 'from', w_at(-5, '15:40'));
  perform w_ok((r ->> 'taskId')::uuid = (w_day(p, w_d(-5))).id and (w_day(p, w_d(-5))).details = '{"out":"15:40"}'::jsonb
      and (w_day(p, w_d(-5))).status = 'cancelled' and (w_day(p, w_d(-5))).closed_reason = 'missed',
    'T8 a missed day is logged and stays as it is (nothing ticked or reopened)');
end $$;
reset role;

-- A day of the repeat that held another category's fields (the repeat was Media before): only the log's keys go on.
select public.repeat_day_task('a2220000-0000-4000-8000-0000000000b1', w_d(-4), w_d(0), '00000000-0000-0000-0000-000000000001');
update public.tasks set details = '{"type":"movie","with":["Ola"]}' where schedule_block_id = 'a2220000-0000-4000-8000-0000000000b1' and occurrence_date = w_d(-4);
set role authenticated;
do $$
declare p uuid := 'a2220000-0000-4000-8000-0000000000b1'; r jsonb;
begin
  r := public.app_work_trip(w_d(-4), 'to', w_at(-4, '08:40'));
  perform w_ok((w_day(p, w_d(-4))).details = '{"in":"08:40","where":"office"}'::jsonb and r -> 'before' = '{"type":"movie","with":["Ola"]}'::jsonb,
    'T9 another category''s old fields are left out (the rule never mixes them); the answer keeps them for Undo');
  r := public.app_work_trip_undo((r ->> 'taskId')::uuid, r -> 'after', r -> 'before');
  perform w_ok((w_day(p, w_d(-4))).details = '{"type":"movie","with":["Ola"]}'::jsonb, 'T9 …and Undo puts them back');
end $$;

-- Dated Work items before the repeat starts: a one-off with a slot of category Work, and one with no slot.
do $$
declare r jsonb; v uuid;
begin
  r := public.app_save_item(jsonb_build_object('title', 'Workshop', 'domain', 'work', 'priority', 'medium', 'date', w_d(-15),
    'time', '09:00', 'durationMinutes', 240, 'google', 'none', 'today', w_d(0), 'category', 'work'), null, '{"category":"work","where":"home"}');
  v := (r ->> 'taskId')::uuid;
  insert into public.w_keep values ('workshop', r);
  perform w_ok((w_task(v)).details = '{"where":"home"}'::jsonb, 'T10 setup: the one save keeps a slot item''s Work fields without the category (215''s one source)');
  r := public.app_work_trip(w_d(-15), 'to', w_at(-15, '08:55'));
  perform w_ok((r ->> 'taskId')::uuid = v and (w_task(v)).details = '{"in":"08:55","where":"office"}'::jsonb,
    'T10 a dated Work item with a slot on the day is the work day');
  insert into public.tasks (id, title, domain, section, status, due_date, details) values
    ('a2220000-0000-4000-8000-000000000002', 'Office day', 'work', 'backlog', 'open', w_d(-16), '{"category":"work"}');
  r := public.app_work_trip(w_d(-16), 'from', w_at(-16, '17:10'));
  perform w_ok((r ->> 'taskId')::uuid = 'a2220000-0000-4000-8000-000000000002'
      and (w_task('a2220000-0000-4000-8000-000000000002')).details = '{"category":"work","out":"17:10"}'::jsonb,
    'T11 a Work item with no slot due that day is the work day, and keeps its category');
  perform w_ok(w_err(format('select public.app_work_trip(%L, ''to'', %L)', w_d(-17), w_at(-17, '08:00'))) like 'P0002%',
    'T12 a day with only other categories'' items (Morning walk) is no work day');
end $$;

-- Times out of range, words out of the list, nobody signed in.
do $$
begin
  perform w_ok(w_err(format('select public.app_work_trip(%L, ''to'', %L)', w_d(-1), w_at(-2, '08:00'))) like '22023 The trip''s time is not on%'
      and w_err(format('select public.app_work_trip(%L, ''to'', %L)', w_d(-1), w_at(0, '08:00'))) like '22023%',
    'T13 a time on another day than the one named is refused');
  perform w_ok(w_err(format('select public.app_work_trip(%L, ''to'', %L)', w_d(-1), w_at(-1, '23:30') + interval '45 minutes')) like '22023%',
    'T13 …Oslo''s day decides (23:30 + 45 minutes is the next day there)');
  perform w_ok(w_err(format('select public.app_work_trip(((now() + interval ''2 days'') at time zone ''Europe/Oslo'')::date, ''to'', now() + interval ''2 days'')')) like '22023 That trip is more than a day ahead%',
    'T14 a trip more than a day ahead is refused');
  perform w_ok(w_err(format('select public.app_work_trip(((now() + interval ''23 hours'') at time zone ''Europe/Oslo'')::date, ''to'', now() + interval ''23 hours'')')) = 'written',
    'T14 …within a day ahead is taken (the day''s task made by the repeat''s own maker)');
  perform w_ok(w_err(format('select public.app_work_trip(%L, ''sideways'', %L)', w_d(-1), w_at(-1, '08:00'))) like '22023%'
      and w_err(format('select public.app_work_trip(%L, null, %L)', w_d(-1), w_at(-1, '08:00'))) like '22023%'
      and w_err(format('select public.app_work_trip(%L, ''to'', null)', w_d(-1))) like '22023%'
      and w_err(format('select public.app_work_trip(null, ''to'', %L)', w_at(-1, '08:00'))) like '22023%',
    'T15 the direction is to or from; a day and a time are needed');
end $$;
select set_config('test.uid', 'none', false);
do $$
begin
  perform w_ok(w_err(format('select public.app_work_trip(%L, ''to'', %L)', w_d(-1), w_at(-1, '08:00'))) like '28000%'
      and w_err(format('select public.app_repeat_day_details(%L, %L, null)', 'a2220000-0000-4000-8000-0000000000b1', w_d(-1))) like '28000%'
      and w_err(format('select public.app_work_trip_undo(%L, %L, null)', 'a2220000-0000-4000-8000-000000000002', '{}')) like '28000%',
    'T16 nobody signed in: refused');
end $$;

-- Another account: its own work day only; the owner's rows untouched.
select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false);
do $$
declare r jsonb; owner_before jsonb := (w_day('a2220000-0000-4000-8000-0000000000b1', w_d(-1))).details;
begin
  r := public.app_work_trip(w_d(-1), 'to', w_at(-1, '09:03'));
  perform w_ok((w_task((r ->> 'taskId')::uuid)).user_id = '00000000-0000-0000-0000-000000000002'
      and (w_day('a2220000-0000-4000-8000-0000000000b2', w_d(-1))).details = '{"in":"09:03","where":"office"}'::jsonb
      and (w_day('a2220000-0000-4000-8000-0000000000b1', w_d(-1))).details = owner_before,
    'T17 another account''s trip logs its own work day, never the owner''s');
  r := public.app_work_trip(w_d(-15), 'from', w_at(-15, '17:00'));
  perform w_ok((w_task((r ->> 'taskId')::uuid)).user_id = '00000000-0000-0000-0000-000000000002'
      and (w_task((r ->> 'taskId')::uuid)).schedule_block_id = 'a2220000-0000-4000-8000-0000000000b2'
      and (w_task((w_v('workshop') ->> 'taskId')::uuid)).details = '{"in":"08:55","where":"office"}'::jsonb,
    'T17 …the owner''s dated Work item that day is never theirs (their own repeat''s day is)');
  r := public.app_work_trip_undo('a2220000-0000-4000-8000-000000000002', '{"category":"work","out":"17:10"}', null);
  perform w_ok(not (r ->> 'changed')::boolean
      and (w_task('a2220000-0000-4000-8000-000000000002')).details = '{"category":"work","out":"17:10"}'::jsonb,
    'T18 another account''s Undo can''t touch the owner''s task');
end $$;
select set_config('test.uid', '', false);
do $$
begin
  perform w_ok(w_err(format('select public.app_work_trip_undo(%L, %L, %L)', 'a2220000-0000-4000-8000-000000000002',
      '{"category":"work","out":"17:10"}', '{"where":"garden"}')) like '22023%'
      and (w_task('a2220000-0000-4000-8000-000000000002')).details = '{"category":"work","out":"17:10"}'::jsonb,
    'T19 an Undo with details the rule refuses is refused');
end $$;
reset role;
select w_ok((select count(*) from public.audit_logs where table_name = 'tasks' and operation = 'UPDATE' and new_data ? 'details'
               and row_id = (select id::text from public.tasks where schedule_block_id = 'a2220000-0000-4000-8000-0000000000b1' and occurrence_date = w_d(-1))) >= 3,
  'T20 every log write is an audited change of the task (Developer → Activity can undo it)');
