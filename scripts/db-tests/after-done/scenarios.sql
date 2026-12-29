-- Migration 256 (repeat after done; earlier items while a title is typed) on a database built from every migration
-- (scripts/verify-db-after-done.mjs), after 256 ran twice. Each statement is its own transaction, as the app's writes
-- are. Setup runs as the superuser, the owner's own writes as `authenticated`. Account 1 is the owner, 2 a test account,
-- 3 is outside the owner lock. Made-up data only.
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
create or replace function public.t_err(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return null; exception when others then return sqlstate; end $$;
create or replace function public.t_oslo(p_at timestamptz default now()) returns date language sql stable as $$ select (p_at at time zone 'Europe/Oslo')::date $$;
create table public.t_keep (k text primary key, v text);
grant all on public.t_keep to authenticated, service_role;
create or replace function public.t_set(p_k text, p_v text) returns void language sql as $$
  insert into public.t_keep values (p_k, p_v) on conflict (k) do update set v = excluded.v $$;
create or replace function public.t_v(p_k text) returns text language sql stable as $$ select v from public.t_keep where k = p_k $$;
create or replace function public.t_id(p_k text) returns uuid language sql stable as $$ select v::uuid from public.t_keep where k = p_k $$;
-- The task a tick made (null: none).
create or replace function public.t_next(p_k text) returns public.tasks language sql stable as $$ select t from public.tasks t where t.after_done_of = public.t_id(p_k) $$;
create or replace function public.t_task(p_k text) returns public.tasks language sql stable as $$ select t from public.tasks t where t.id = public.t_id(p_k) $$;
-- An item as the screen sends it: 4 weeks after done, on a day, with no time.
create or replace function public.t_item(p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('title', 'Clean the coffee machine', 'notes', 'Citric acid', 'domain', 'personal', 'priority', 'high', 'date', public.t_oslo()::text,
    'time', null, 'durationMinutes', null, 'repeat', null, 'google', 'tasks', 'section', 'today', 'today', public.t_oslo()::text, 'googleConnected', true,
    'labels', jsonb_build_array('Kitchen'), 'repeatAfter', jsonb_build_object('every', 4, 'unit', 'week')) || p $$;
-- Saves an item and keeps its task's id under a name.
create or replace function public.t_new(p_k text, p jsonb default '{}', p_details jsonb default null) returns void language plpgsql as $$
declare a jsonb := case when p_details is null then public.app_save_item(public.t_item(p)) else public.app_save_item(public.t_item(p), null, p_details) end;
begin perform public.t_set(p_k, a ->> 'taskId'); end $$;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 't\_%' loop
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
-- The newest transaction that wrote a task (Developer → Activity's "Undo this save").
create or replace function public.t_tx(p_k text) returns bigint language sql stable security definer as $$
  select tx_id from public.audit_logs where table_name = 'tasks' and row_id = public.t_v(p_k) order by seq desc limit 1 $$;
grant execute on function public.t_tx(text) to authenticated;
create or replace function public.t_undo(p_tx bigint) returns jsonb language plpgsql as $$
declare p jsonb := public.app_undo_transaction(p_tx);
begin return public.app_undo_transaction(p_tx, true, p ->> 'confirm'); end $$;
grant execute on function public.t_undo(bigint) to authenticated;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
insert into public.google_task_lists (id, user_id, google_id, title)
  values ('00000000-0000-4000-8000-00000000a001', '00000000-0000-0000-0000-000000000001', 'list-1', 'Home'),
         ('00000000-0000-4000-8000-00000000a002', '00000000-0000-0000-0000-000000000002', 'list-2', 'Another account''s'),
         ('00000000-0000-4000-8000-00000000a003', '00000000-0000-0000-0000-000000000001', 'list-3', 'Soon gone');
-- iCloud connected (made-up values): a changed slot is queued for Apple Calendar.
insert into public.icloud_credentials (user_id, apple_id, app_password) values ('00000000-0000-0000-0000-000000000001', 'ola.nordmann@example.com', 'enc:v1:not-a-real-one');

-- ═══ 1. The columns, for every writer ══════════════════════════════════════
select public.t_ok(public.t_err(format('insert into public.tasks (user_id, title, after_done_every, after_done_unit) values (%L, %L, %s, %s)',
    '00000000-0000-0000-0000-000000000001', 'Bad', n, u)) = '23514', 'refused: every ' || n || ' ' || u)
  from (values ('0', '''week'''), ('100', '''day'''), ('4', '''year'''), ('4', 'null'), ('null', '''week''')) x(n, u);
select public.t_ok((select not prosecdef and proconfig @> array['search_path=""'] from pg_proc where proname = 'tasks_after_done'), 'the rule runs as its writer, with an empty search path');
select public.t_ok((select bool_and(not has_function_privilege('anon', p.oid, 'execute')) from pg_proc p
    where p.proname in ('after_done_day', 'after_done_returns', 'after_done_next', 'after_done_untouched', 'app_similar_items', 'tasks_after_done', 'tasks_after_done_owner', 'tasks_google_list_owner')), 'anon may call none of them');
select public.t_ok(not has_function_privilege('authenticated', 'public.tasks_after_done_owner()', 'execute') and not has_function_privilege('authenticated', 'public.tasks_google_list_owner()', 'execute'), 'the owner checks can''t be called by hand');
insert into public.tasks (id, user_id, title) values ('00000000-0000-4000-8000-00000000b001', '00000000-0000-0000-0000-000000000002', 'Another account''s');
set role authenticated;
select public.t_ok(public.t_err($$insert into public.tasks (title, after_done_of) values ('Mine', '00000000-0000-4000-8000-00000000b001')$$) = '23503', 'a link to another account''s task is refused on insert');
insert into public.tasks (title) values ('Mine');
select public.t_ok(public.t_err($$update public.tasks set after_done_of = '00000000-0000-4000-8000-00000000b001' where title = 'Mine'$$) = '23503', '…and on update');
select public.t_ok(public.t_err($$update public.tasks set after_done_of = id where title = 'Mine'$$) = '23514', 'a task never comes after itself');
reset role;
select public.t_ok(public.t_err($$update public.tasks set after_done_of = '00000000-0000-4000-8000-00000000b001' where title = 'Mine'$$) = '23503', '…also for the server''s own writes');
-- A task's Google Tasks list, the same way.
set role authenticated;
select public.t_ok(public.t_err($$insert into public.tasks (title, google_tasklist_id) values ('On their list', '00000000-0000-4000-8000-00000000a002')$$) = 'IT011', 'another account''s Google Tasks list is refused on insert');
select public.t_ok(public.t_err($$update public.tasks set google_tasklist_id = '00000000-0000-4000-8000-00000000a002' where title = 'Mine'$$) = 'IT011', '…on update');
select public.t_ok(public.t_err(format('select public.app_save_item(%L)', public.t_item('{"title":"Saved there","googleTaskList":"00000000-0000-4000-8000-00000000a002"}'))) = 'IT011'
  and public.t_err(format('select public.app_save_item_once(%L, %L)', gen_random_uuid(), public.t_item('{"title":"Saved there","googleTaskList":"00000000-0000-4000-8000-00000000a002"}'))) = 'IT011', '…and in both saves');
select public.t_ok(not exists (select 1 from public.tasks where title in ('On their list', 'Saved there')), '…and nothing is written');
select public.t_new('gone list', '{"title":"Kept while its list went","googleTaskList":"00000000-0000-4000-8000-00000000a0ff"}');
select public.t_ok((select t.google_tasklist_id is null and t.after_done_every = 4 from public.t_task('gone list') t), 'a list deleted meanwhile is none, and the item is saved');
select public.t_new('own list', '{"title":"On my list","googleTaskList":"00000000-0000-4000-8000-00000000a003"}');
select public.t_ok((public.t_task('own list')).google_tasklist_id = '00000000-0000-4000-8000-00000000a003', 'one''s own list stays');
delete from public.google_task_lists where id = '00000000-0000-4000-8000-00000000a003';
select public.t_ok((public.t_task('own list')).google_tasklist_id is null, '…until the list goes');
reset role;
select public.t_ok(public.t_err($$update public.tasks set google_tasklist_id = '00000000-0000-4000-8000-00000000a002' where title = 'Mine'$$) = 'IT011', 'the server''s own writes are checked too');
-- A row from before the check that holds another account's list.
alter table public.tasks disable trigger trg_tasks_google_list_owner;
update public.tasks set google_tasklist_id = '00000000-0000-4000-8000-00000000a002', after_done_every = 1, after_done_unit = 'week' where title = 'Mine';
alter table public.tasks enable trigger trg_tasks_google_list_owner;
select public.t_set('mine', (select id::text from public.tasks where title = 'Mine'));
set role authenticated;
update public.tasks set description = 'A note' where id = public.t_id('mine');
select public.app_save_item((public.t_item('{"title":"Mine, renamed","google":"none"}') - 'repeatAfter') || jsonb_build_object('taskId', public.t_v('mine')));
update public.tasks set status = 'done' where id = public.t_id('mine');
select public.t_ok((public.t_task('mine')).title = 'Mine, renamed' and (public.t_task('mine')).status = 'done' and (public.t_next('mine')).id is not null and (public.t_next('mine')).google_tasklist_id is null,
  'a row that held one since before is still edited and ticked, and its next one is on no list');
reset role;
delete from public.google_tasks_outbox;
delete from public.tasks where title in ('Mine, renamed', 'Another account''s', 'Kept while its list went', 'On my list');

-- ═══ 2. The save ═══════════════════════════════════════════════════════════
set role authenticated;
select public.t_new('a', '{"googleTaskList":"00000000-0000-4000-8000-00000000a001"}', '{"category":"daily"}');
select public.t_ok((public.t_task('a')).after_done_every = 4 and (public.t_task('a')).after_done_unit = 'week' and (public.t_task('a')).after_done_of is null, 'the save keeps the rule');
select public.t_ok(public.app_save_item(public.t_item('{"title":"Answers"}')) ->> 'afterDone' = 'true', 'its answer says it knows the field');
select public.t_ok(public.t_err(format('select public.app_save_item(%L)', public.t_item(p))) = c, what) from (values
  ('{"repeatAfter":{"every":0,"unit":"week"}}'::jsonb, '22023', 'every 0 is refused'),
  ('{"repeatAfter":{"every":100,"unit":"week"}}', '22023', 'every 100 is refused'),
  ('{"repeatAfter":{"every":1.5,"unit":"week"}}', '22023', 'every 1.5 is refused'),
  ('{"repeatAfter":{"every":"4","unit":"week"}}', '22023', 'a text for a number is refused'),
  ('{"repeatAfter":{"every":4,"unit":"year"}}', '22023', 'another unit is refused'),
  ('{"repeatAfter":{"every":4}}', '22023', 'no unit is refused'),
  ('{"repeatAfter":{"every":4,"unit":"week","of":"x"}}', '22023', 'a key it doesn''t know is refused'),
  ('{"repeatAfter":"4 weeks"}', '22023', 'words are refused'),
  ('{"repeat":{"kind":"weekly","daysOfWeek":[1],"startsOn":"2026-12-28"}}', 'IT025', 'set days are refused')) x(p, c, what);
select public.t_ok(not exists (select 1 from public.tasks where title = 'Clean the coffee machine' and id <> public.t_id('a')), 'a refused save writes nothing');
select public.app_save_item((public.t_item('{"title":"Clean the coffee machine"}') - 'repeatAfter') || jsonb_build_object('taskId', public.t_v('a')));
select public.t_ok((public.t_task('a')).after_done_every = 4, 'a save that leaves the field out keeps the rule');
select public.t_new('off');
select public.app_save_item(public.t_item('{"repeatAfter":null}') || jsonb_build_object('taskId', public.t_v('off')));
select public.t_ok((public.t_task('off')).after_done_every is null and (public.t_task('off')).after_done_unit is null, 'null takes it off');
select public.app_save_item(public.t_item() || jsonb_build_object('taskId', public.t_v('off')));
select public.t_ok((public.t_task('off')).after_done_every = 4, '…and an item saved before can get it');
select public.t_set('once', public.app_save_item_once('00000000-0000-4000-8000-0000000000e1', public.t_item('{"title":"Kept quick add","details":{"category":"work"}}')) ->> 'taskId');
select public.t_ok(public.app_save_item_once('00000000-0000-4000-8000-0000000000e1', public.t_item('{"title":"Kept quick add","details":{"category":"work"}}')) ->> 'taskId' = public.t_v('once')
  and (select count(*) = 1 from public.tasks where title = 'Kept quick add'), 'a quick add sent twice is one item');
select public.t_ok((public.t_task('once')).after_done_every = 4 and (public.t_task('once')).details = '{"category":"work"}', '…with its rule and its category');
select public.t_ok(public.t_err(format('select public.app_save_item_once(%L, %L)', gen_random_uuid(), public.t_item('{"title":"Bad details","details":{"category":"x"}}'))) = '22023'
  and not exists (select 1 from public.tasks where title = 'Bad details'), '…a category it doesn''t know is refused whole');

-- ═══ 3. A tick on the screen ═══════════════════════════════════════════════
update public.tasks set status = 'done' where id = public.t_id('a');
select public.t_ok((select n.status = 'open' and n.due_date = public.t_oslo() + 28 and n.due_time is null and n.completed_at is null
    from public.t_next('a') n), 'done: the next one is open, 4 weeks on');
select public.t_ok((select (n.title, n.description, n.domain, n.priority, n.labels, n.details, n.google_tasklist_id, n.google_target, n.after_done_every, n.after_done_unit)
    is not distinct from (a.title, a.description, a.domain, a.priority, a.labels, a.details, a.google_tasklist_id, a.google_target, a.after_done_every, a.after_done_unit)
    from public.t_next('a') n, public.t_task('a') a), '…with the same title, notes, area, priority, labels, category, list and rule');
select public.t_ok((public.t_next('a')).section = 'backlog' and (public.t_next('a')).source_type = 'manual', '…filed by its day');
select public.t_ok((select count(*) = 1 from public.google_tasks_outbox where task_id = (public.t_next('a')).id and operation = 'create'), '…and queued as a Google Task of its own');
select public.t_set('a1', (public.t_next('a')).id::text);
update public.tasks set status = 'done' where id = public.t_id('a');
update public.tasks set status = 'done', completed_at = now() - interval '3 hours' where id = public.t_id('a');
select public.t_ok((select count(*) = 1 from public.tasks where after_done_of = public.t_id('a')) and (public.t_next('a')).id = public.t_id('a1'), 'the same tick again makes no second one');
select public.t_ok((select count(*) = 0 from public.tasks t where t.due_date = public.t_oslo() and t.title = 'Clean the coffee machine' and t.status = 'open' and t.id = public.t_id('a1')), 'today''s lists don''t get it');
select public.repeat_days_for_user('00000000-0000-0000-0000-000000000001', public.t_oslo() + 1);
select public.t_ok((public.t_task('a1')).status = 'open', 'the repeats'' hourly job leaves it alone');

-- ═══ 4. The tick taken back ════════════════════════════════════════════════
update public.tasks set status = 'open' where id = public.t_id('a');
select public.t_ok((public.t_next('a')).id is null and (public.t_task('a')).status = 'open', 'reopened: the untouched next one is gone');
update public.tasks set status = 'done' where id = public.t_id('a');
select public.t_ok((public.t_next('a')).id is not null, 'ticked again: a next one again');
reset role;
select public.apply_google_task_snapshot((public.t_next('a')).id, 'g-next', now(), 'etag', '0001', 'https://example.com/task', p_user_id => '00000000-0000-0000-0000-000000000001')
  from (select set_config('request.jwt.claim.role', 'service_role', false)) x;
select set_config('request.jwt.claim.role', '', false), set_config('app.google_sync_write', '', false);
delete from public.google_tasks_outbox;
set role authenticated;
update public.tasks set status = 'in_progress' where id = public.t_id('a');
select public.t_ok((public.t_next('a')).id is null, 'Google''s own ids on it are no touch: started again, it goes');
select public.t_ok((select count(*) = 1 from public.google_tasks_outbox where operation = 'delete' and payload ->> 'google_task_id' = 'g-next'), '…and its Google Task with it');

-- Touched, one thing at a time: it stays.
reset role;
create or replace function public.t_touched(p_what text, p_sql text) returns void language plpgsql as $$
declare k text := 'touch ' || p_what;
begin
  perform public.t_new(k, '{"title":"Touch","google":"none","time":"10:00"}');
  update public.tasks set status = 'done' where id = public.t_id(k);
  perform public.t_set('touched', (public.t_next(k)).id::text);
  execute replace(p_sql, '$id', quote_literal(public.t_v('touched')));
  update public.tasks set status = 'open' where id = public.t_id(k);
  perform public.t_ok((public.t_task('touched')).id is not null, 'touched (' || p_what || '): it stays');
  update public.tasks set status = 'done' where id = public.t_id(k);
  perform public.t_ok((select count(*) = 1 from public.tasks where after_done_of = public.t_id(k)), '…and the next tick makes no second one');
end $$;
grant execute on function public.t_touched(text, text) to authenticated;
set role authenticated;
select public.t_touched(w, s) from (values
  ('a new title', 'update public.tasks set title = ''Other'' where id = $id'),
  ('a note', 'update public.tasks set description = ''Remember'' where id = $id'),
  ('another day', 'update public.time_blocks set date = date + 3 where task_id = $id'),
  ('another time', 'update public.time_blocks set start_time = ''11:00'' where task_id = $id'),
  ('a length', 'update public.time_blocks set busy = true, duration_minutes = 30 where task_id = $id'),
  ('a place', 'update public.time_blocks set place = ''{"name":"Jernbanetorget"}'' where task_id = $id'),
  ('its slot taken off', 'delete from public.time_blocks where task_id = $id'),
  ('a label', 'update public.tasks set labels = array[''Phone''] where id = $id'),
  ('started', 'update public.tasks set status = ''in_progress'' where id = $id'),
  ('in focus', 'update public.tasks set is_focused = true where id = $id'),
  ('done', 'update public.tasks set status = ''done'' where id = $id'),
  ('cancelled', 'update public.tasks set status = ''cancelled'' where id = $id'),
  ('another rule', 'update public.tasks set after_done_every = 2 where id = $id'),
  ('a subtask under it', 'insert into public.tasks (title, parent_task_id) values (''Buy acid'', $id)')) x(w, s);

-- ═══ 5. With a time: its slot comes along ══════════════════════════════════
select public.t_new('slot', '{"title":"Water the plants","time":"18:30","google":"calendar","repeatAfter":{"every":1,"unit":"month"},"category":"projects","color":"green","alerts":[30],"place":{"name":"Jernbanetorget"},"url":"https://example.com/plants","showAs":"free"}');
update public.tasks set status = 'done', completed_at = '2026-01-31 23:30+01' where id = public.t_id('slot');
select public.t_ok((select n.due_date = '2026-02-28' and n.due_time = '18:30' and b.date = '2026-02-28' and b.start_time = '18:30' and not b.busy and b.category = 'projects'
      and b.color = 'green' and b.alerts = array[30] and b.place ->> 'name' = 'Jernbanetorget' and b.url = 'https://example.com/plants' and b.show_as = 'free'
      and b.icloud_area is null and b.source_type = 'manual' and b.title = 'Water the plants'
    from public.t_next('slot') n join public.time_blocks b on b.task_id = n.id), 'a month after 31.01 is 28.02, at the same time, with the slot''s category, alert, place, link and Show As');
reset role;
select public.t_ok((select count(*) = 1 from public.icloud_outbox o join public.time_blocks b on b.id = o.entity_id where b.task_id = (public.t_next('slot')).id), 'its slot is queued for Apple Calendar like any other');
set role authenticated;
update public.tasks set status = 'open' where id = public.t_id('slot');
select public.t_ok((public.t_next('slot')).id is null and (select count(*) = 1 from public.time_blocks where title = 'Water the plants'), 'reopened: it goes, slot and all');
select public.t_new('dl', jsonb_build_object('title', 'Descale', 'time', '09:00', 'google', 'none', 'deadline', jsonb_build_object('date', (public.t_oslo() + 3)::text, 'time', '12:00'), 'startDate', (public.t_oslo() - 1)::text));
update public.tasks set status = 'done' where id = public.t_id('dl');
select public.t_ok((select n.due_date = public.t_oslo() + 28 and n.due_time = '09:00' and n.start_date is null from public.t_next('dl') n), 'a deadline and a window stay behind: the due is its own day and time');
select public.t_new('undated', '{"title":"Someday sort","date":null,"section":"inbox","google":"none","repeatAfter":{"every":10,"unit":"day"}}');
update public.tasks set status = 'done' where id = public.t_id('undated');
select public.t_ok((public.t_next('undated')).due_date = public.t_oslo() + 10, 'an undated one comes back with a day');
select public.t_new('trip', '{"title":"Wash the car","google":"none"}', '{"category":"work","where":"office","in":"08:00"}');
update public.tasks set status = 'done' where id = public.t_id('trip');
select public.t_ok((public.t_next('trip')).details = '{"category":"work"}', 'what was true of one day (Where, In) is not carried over');

-- With a length too: an item like any other, that comes back.
select public.t_new('len', '{"title":"Clean the big machine","time":"18:00","durationMinutes":30,"google":"calendar"}');
reset role;
create temporary view t_queued as select o.*, b.task_id from public.icloud_outbox o join public.time_blocks b on b.id = o.entity_id where o.entity = 'slot';
select public.t_ok((select b.busy and b.duration_minutes = 30 and t.after_done_every = 4 from public.t_task('len') t join public.time_blocks b on b.task_id = t.id), 'a length and the rule are saved together');
-- What the app sends when the owner changes a note, the title and the time: every field each time, the rule and the length too.
create or replace function public.t_edit(p_k text, p jsonb) returns void language plpgsql as $$
declare b public.time_blocks;
begin
  select * into b from public.time_blocks where task_id = public.t_id(p_k);
  perform public.app_save_item(public.t_item('{"title":"Clean the big machine","time":"18:00","durationMinutes":30,"google":"calendar"}') || p || jsonb_build_object('taskId', public.t_v(p_k), 'blockId', b.id));
end $$;
grant execute on function public.t_edit(text, jsonb) to authenticated;
set role authenticated;
select public.t_edit('len', '{"notes":"Two tablets"}');
select public.t_edit('len', '{"notes":"Two tablets","title":"Clean the big machine well"}');
select public.t_edit('len', '{"notes":"Two tablets","title":"Clean the big machine well","time":"19:15"}');
select public.t_ok((select t.description = 'Two tablets' and t.title = 'Clean the big machine well' and t.after_done_every = 4 and b.start_time = '19:15' and b.duration_minutes = 30 and b.busy
    from public.t_task('len') t join public.time_blocks b on b.task_id = t.id), 'its note, its title and its time can be edited, and the rule and the length stay');
update public.tasks set status = 'done' where id = public.t_id('len');
select public.t_ok((select n.due_date = public.t_oslo() + 28 and b.date = n.due_date and n.due_time = '19:15' and b.start_time = '19:15' and b.duration_minutes = 30 and b.busy and b.title = n.title
    from public.t_next('len') n join public.time_blocks b on b.task_id = n.id), 'done: the next one has the same time and the same length');
select public.t_new('usual', '{"title":"Any timed item","time":"19:15","durationMinutes":30,"google":"calendar","repeatAfter":null}');
reset role;
select public.t_ok((select count(*) = 1 from t_queued where task_id = (public.t_next('len')).id)
  and (select to_jsonb(a) - array['id', 'entity_id', 'task_id', 'requested_at', 'created_at', 'changed_at', 'next_try_at'] from t_queued a where a.task_id = (public.t_next('len')).id)
    = (select to_jsonb(b) - array['id', 'entity_id', 'task_id', 'requested_at', 'created_at', 'changed_at', 'next_try_at'] from t_queued b where b.task_id = public.t_id('usual')),
  'its calendar event is queued once, exactly as an item typed by hand is');
-- The calendar function wrote the event and says so on the slot; then the tick is taken back.
select public.t_set('len slot', (select b.id::text from public.time_blocks b where b.task_id = (public.t_next('len')).id));
update public.time_blocks set icloud_area = 'personal' where id = public.t_id('len slot');
delete from public.icloud_outbox;
set role authenticated;
update public.tasks set status = 'open' where id = public.t_id('len');
reset role;
select public.t_ok((public.t_next('len')).id is null and not exists (select 1 from public.time_blocks where id = public.t_id('len slot'))
  and (select count(*) = 1 from public.icloud_outbox where entity_id = public.t_id('len slot') and area = 'personal'), 'unticked: the next one goes, its slot too, and its event is queued to be taken off');
-- A length given on the iPhone (the read-back writes the slot): the item is still edited like any other.
update public.time_blocks set duration_minutes = 45 where task_id = public.t_id('len');
set role authenticated;
select public.t_edit('len', '{"title":"Clean the big machine","durationMinutes":45}');
select public.t_ok((select b.duration_minutes = 45 and t.title = 'Clean the big machine' and t.after_done_every = 4 from public.t_task('len') t join public.time_blocks b on b.task_id = t.id), 'a length given on the iPhone stays, and stops no later edit');
select public.t_set('once len', public.app_save_item_once('00000000-0000-4000-8000-0000000000e2', public.t_item('{"title":"Quick with both","time":"18:00","durationMinutes":30,"google":"calendar"}')) ->> 'taskId');
select public.t_ok((select t.after_done_every = 4 and b.duration_minutes = 30 and b.busy from public.t_task('once len') t join public.time_blocks b on b.task_id = t.id), 'a quick add brings both');

-- ═══ 6. Hours late, and Done on ════════════════════════════════════════════
select public.t_new('late', '{"title":"Late tick","google":"none"}');
update public.tasks set created_at = now() - interval '30 days' where id = public.t_id('late');
update public.tasks set status = 'done', completed_at = now() - interval '2 days' where id = public.t_id('late');
select public.t_ok((public.t_next('late')).due_date = public.t_oslo(now() - interval '2 days') + 28, 'a tick sent two days late counts from the moment of the tap');
select public.t_set('late1', (public.t_next('late')).id::text);
update public.tasks set completed_at = now() - interval '9 days' where id = public.t_id('late');
select public.t_ok((public.t_next('late')).due_date = public.t_oslo(now() - interval '9 days') + 28 and (public.t_next('late')).id = public.t_id('late1'), 'Done on another day: the next one moves along');
update public.tasks set due_date = due_date + 1 where id = public.t_id('late1');
update public.tasks set completed_at = now() - interval '1 day' where id = public.t_id('late');
select public.t_ok((public.t_next('late')).due_date = public.t_oslo(now() - interval '9 days') + 29, '…but not one the owner has moved');
select public.t_new('late2', '{"title":"Late with a time","google":"none","time":"07:00"}');
update public.tasks set created_at = now() - interval '30 days' where id = public.t_id('late2');
update public.tasks set status = 'done' where id = public.t_id('late2');
update public.tasks set completed_at = now() - interval '5 days' where id = public.t_id('late2');
select public.t_ok((select n.due_date = b.date and b.date = public.t_oslo(now() - interval '5 days') + 28 and n.due_time = '07:00' from public.t_next('late2') n join public.time_blocks b on b.task_id = n.id), 'with a time, its slot and its due move together');
select public.t_ok(public.after_done_day('2024-01-31', 1, 'month') = '2024-02-29' and public.after_done_day('2026-12-26', 4, 'week') = '2027-01-23' and public.after_done_day('2026-12-26', 99, 'month') = '2035-03-26', 'the day counts through leap years and years');

select public.t_new('never', '{"title":"Done at no time","google":"none"}');
update public.tasks set status = 'done', completed_at = '-infinity' where id = public.t_id('never');
select public.t_ok((public.t_task('never')).status = 'done' and (public.t_next('never')).id is null, 'done at "-infinity": no next one');
select public.t_new('never2', '{"title":"Done, then at no time","google":"none"}');
update public.tasks set status = 'done' where id = public.t_id('never2');
update public.tasks set completed_at = '-infinity' where id = public.t_id('never2');
select public.t_ok((public.t_next('never2')).due_date = public.t_oslo() + 28, '…and one there already keeps its day');

-- ═══ 7. Cancel and delete ══════════════════════════════════════════════════
select public.t_new('c', '{"title":"Cancel me","google":"none"}');
update public.tasks set status = 'done' where id = public.t_id('c');
select public.t_set('c1', (public.t_next('c')).id::text);
update public.tasks set status = 'cancelled' where id = public.t_id('c1');
select public.t_ok(not exists (select 1 from public.tasks where after_done_of = public.t_id('c1')) and (public.t_task('c')).status = 'done', 'the open one cancelled: it ends there');
update public.tasks set status = 'open' where id = public.t_id('c1');
update public.tasks set status = 'done' where id = public.t_id('c1');
select public.t_ok((public.t_next('c1')).status = 'open', 'Undo of the cancel: it goes on, and its tick makes the next');
-- 259: ticked by mistake, the next one cancelled, the tick taken back: the real tick later makes a new one.
select public.t_new('m', '{"title":"Mistake","google":"none"}');
update public.tasks set status = 'done' where id = public.t_id('m');
select public.t_set('m1', (public.t_next('m')).id::text);
update public.tasks set status = 'cancelled' where id = public.t_id('m1');
update public.tasks set status = 'open' where id = public.t_id('m');
select public.t_ok((public.t_task('m1')).status = 'cancelled' and (public.t_task('m1')).after_done_of is null, 'reopened: a cancelled next one lets go of it and stays cancelled');
update public.tasks set status = 'done' where id = public.t_id('m');
select public.t_ok((public.t_next('m')).status = 'open' and (public.t_next('m')).id <> public.t_id('m1'), '…and ticked again it comes back');
-- 259: a done one thrown away, its series ended before: Undo (ticked at its own time) doesn't start it again.
select public.t_new('e', '{"title":"Ended","google":"none"}');
update public.tasks set status = 'done' where id = public.t_id('e');
update public.tasks set status = 'cancelled' where after_done_of = public.t_id('e');
update public.tasks set status = 'cancelled' where id = public.t_id('e');
update public.tasks set status = 'done', completed_at = now() - interval '1 hour' where id = public.t_id('e');
select public.t_ok((select count(*) = 1 and bool_and(status = 'cancelled') from public.tasks where after_done_of = public.t_id('e')), 'cancelled and undone: the series the owner ended stays ended');
select public.t_new('cd', '{"title":"Cancel a done one","google":"none"}');
update public.tasks set status = 'done' where id = public.t_id('cd');
update public.tasks set status = 'cancelled' where id = public.t_id('cd');
select public.t_ok((public.t_next('cd')).id is null, 'a done one cancelled takes its untouched next one back');
update public.tasks set status = 'done', completed_at = now() - interval '1 hour' where id = public.t_id('cd');
select public.t_ok((public.t_next('cd')).id is not null, '…and Undo (ticked at its own time) makes it again');
select public.t_new('d', '{"title":"Delete me","google":"none","time":"12:00"}');
update public.tasks set status = 'done' where id = public.t_id('d');
select public.t_set('d1', (public.t_next('d')).id::text);
select public.t_set('snap', public.app_delete_rows('tasks', array[public.t_v('d1')])::text);
select public.t_ok((public.t_next('d')).id is null and (public.t_task('d')).status = 'done', 'the open one deleted: it ends there');
select public.app_restore_rows(public.t_v('snap')::jsonb);
select public.t_ok((public.t_next('d')).id = public.t_id('d1') and exists (select 1 from public.time_blocks where task_id = public.t_id('d1')), 'Undo brings it back, slot and link');
select public.t_set('snap', public.app_delete_rows('tasks', array[public.t_v('d')])::text);
select public.t_ok((public.t_task('d1')).status = 'open' and (public.t_task('d1')).after_done_of is null, 'the done one deleted: the open one stays');
select public.app_restore_rows(public.t_v('snap')::jsonb);
select public.t_ok((public.t_next('d')).id = public.t_id('d1') and (select count(*) = 1 from public.tasks where after_done_of = public.t_id('d')), 'Undo puts it back with its link, and makes no second one');
select public.t_set('snap', public.app_delete_rows('tasks', array[public.t_v('d'), public.t_v('d1')])::text);
select public.app_restore_rows(public.t_v('snap')::jsonb);
select public.t_ok((public.t_next('d')).id = public.t_id('d1'), 'both deleted at once come back linked');

-- ═══ 8. Developer → Activity ═══════════════════════════════════════════════
select public.t_new('act', '{"title":"Activity","google":"none","time":"08:15"}');
update public.tasks set status = 'done' where id = public.t_id('act');
select public.t_set('tick', public.t_tx('act')::text);
select public.t_set('undo', public.t_undo(public.t_v('tick')::bigint)::text);
select public.t_ok((public.t_task('act')).status = 'open' and (public.t_next('act')).id is null and (select count(*) = 1 from public.time_blocks where title = 'Activity'), 'Undo of the tick: open again, the next one and its slot gone');
select public.t_set('undo', public.t_undo(public.t_tx('act'))::text);
select public.t_ok((public.t_task('act')).status = 'done' and (select count(*) = 1 from public.tasks where after_done_of = public.t_id('act')), 'Undo of that Undo: done, with exactly one next one');
update public.tasks set status = 'open' where id = public.t_id('act');
select public.t_undo(public.t_tx('act'));
select public.t_ok((public.t_task('act')).status = 'done' and (select count(*) = 1 from public.tasks t join public.time_blocks b on b.task_id = t.id where t.after_done_of = public.t_id('act')),
  'Undo of an untick puts back the tick and the one next task it had, slot and all');
select public.t_new('act2', '{"title":"Activity, moved","google":"none"}');
update public.tasks set status = 'done' where id = public.t_id('act2');
select public.t_set('tick', public.t_tx('act2')::text);
update public.tasks set due_date = due_date + 7 where after_done_of = public.t_id('act2');
select public.t_set('undo', public.app_undo_transaction(public.t_v('tick')::bigint)::text);
select public.t_ok(public.t_v('undo')::jsonb ->> 'error' is null and (public.t_next('act2')).id is not null, 'a preview changes nothing, also when the next one was moved since');

-- ═══ 9. Google Tasks' pull ═════════════════════════════════════════════════
select public.t_new('g', '{"title":"From Google"}');
reset role;
delete from public.google_tasks_outbox;
update public.tasks set google_task_id = 'g-1' where id = public.t_id('g');
delete from public.google_tasks_outbox;
select set_config('request.jwt.claim.role', 'service_role', false), set_config('request.jwt.claim.sub', '', false);
create or replace function public.t_pull(p_status text, p_deleted boolean default false, p_done timestamptz default null) returns void language sql as $$
  select public.upsert_task_from_google('g-1', 'From Google', 'Citric acid', public.t_oslo(), p_status, now(), p_completed_at => p_done, p_google_deleted => p_deleted,
    p_user_id => '00000000-0000-0000-0000-000000000001') $$;
grant execute on function public.t_pull(text, boolean, timestamptz) to service_role;
set role service_role;
select public.t_set('g list', public.upsert_task_from_google('g-9', 'New in Google', null, public.t_oslo(), 'needsAction', now(), p_google_tasklist_id => '00000000-0000-4000-8000-00000000a001', p_user_id => '00000000-0000-0000-0000-000000000001')::text);
select public.t_ok((public.t_task('g list')).google_tasklist_id = '00000000-0000-4000-8000-00000000a001', 'the pull files a new task in its own list, as before');
select public.t_pull('completed', false, now() - interval '1 day');
select public.t_ok((public.t_next('g')).due_date = public.t_oslo(now() - interval '1 day') + 28, 'ticked in Google Tasks: the next one, counted from Google''s time');
select public.t_ok((select count(*) = 1 from public.google_tasks_outbox where task_id = (public.t_next('g')).id and operation = 'create')
  and not exists (select 1 from public.google_tasks_outbox where task_id = public.t_id('g')), '…queued as a Google Task of its own, while the pulled tick is not sent back');
reset role;
update public.tasks set google_task_id = 'g-2' where after_done_of = public.t_id('g');
delete from public.google_tasks_outbox;
set role service_role;
select public.t_pull('completed', false, now() - interval '1 day');
select public.t_ok((select count(*) = 1 from public.tasks where after_done_of = public.t_id('g')), 'pulled again: no second one');
select public.t_pull('needsAction');
select public.t_ok((public.t_next('g')).id is null and (select count(*) = 1 from public.google_tasks_outbox where operation = 'delete' and payload ->> 'google_task_id' = 'g-2'), 'unticked in Google Tasks: the next one goes, on Google too');
select public.t_pull('completed', false, now());
select public.t_pull('completed', true);
select public.t_ok((public.t_task('g')).status = 'cancelled' and (public.t_next('g')).status = 'open', 'the done one thrown away on Google: the next one stays');
select public.t_pull('completed', false, now());
select public.t_ok((public.t_task('g')).status = 'done' and (select count(*) = 1 from public.tasks where after_done_of = public.t_id('g')), '…and brought back there: still one');
reset role;
select set_config('app.google_sync_write', '', false);
delete from public.google_tasks_outbox;
update public.tasks set google_task_id = 'g-3' where after_done_of = public.t_id('g');
select public.upsert_task_from_google('g-3', 'From Google', 'Citric acid', public.t_oslo() + 28, 'needsAction', now(), p_google_deleted => true, p_user_id => '00000000-0000-0000-0000-000000000001');
select public.t_ok((public.t_next('g')).status = 'cancelled' and not exists (select 1 from public.tasks where after_done_of = (public.t_next('g')).id), 'the open one deleted on Google: it ends there');

-- ═══ 10. The other doors ═══════════════════════════════════════════════════
select set_config('request.jwt.claim.role', '', false), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false), set_config('app.google_sync_write', '', false);
insert into public.books (id, user_id, title) values ('00000000-0000-4000-8000-00000000c001', '00000000-0000-0000-0000-000000000001', 'A made-up book');
set role authenticated;
select public.t_new('link', '{"title":"Read a chapter","google":"none","repeatAfter":{"every":3,"unit":"day"}}');
update public.tasks set book_id = '00000000-0000-4000-8000-00000000c001' where id = public.t_id('link');
reset role;
select public.close_linked_plans('00000000-0000-0000-0000-000000000001', 'book_id', '00000000-0000-4000-8000-00000000c001', public.t_oslo(), now(), true);
select public.t_ok((public.t_task('link')).status = 'done' and (public.t_next('link')).due_date = public.t_oslo() + 3 and (public.t_next('link')).book_id is null and (public.t_next('link')).source_type = 'manual',
  'a linked plan closed by its record: the next one comes, with no link');
insert into public.projects (id, user_id, name, area) values ('00000000-0000-4000-8000-00000000d001', '00000000-0000-0000-0000-000000000001', 'A made-up project', 'personal');
set role authenticated;
select public.t_new('pr', '{"title":"In a project","google":"none"}');
update public.tasks set project_id = '00000000-0000-4000-8000-00000000d001' where id = public.t_id('pr');
update public.tasks set status = 'done' where id = public.t_id('pr');
select public.t_ok((public.t_next('pr')).id is null, 'a project''s task makes none');
select public.app_save_item(public.t_item('{"title":"In a project, renamed","google":"none"}') || jsonb_build_object('taskId', public.t_v('pr')));
select public.t_ok((public.t_task('pr')).title = 'In a project, renamed' and (public.t_task('pr')).after_done_every = 4, '…and one that had the rule before can still be edited');
select public.app_save_item(public.t_item('{"title":"In a project","google":"none","repeatAfter":null}') || jsonb_build_object('taskId', public.t_v('pr')));
select public.t_ok(public.t_err(format('select public.app_save_item(%L)', public.t_item('{"title":"In a project","google":"none"}') || jsonb_build_object('taskId', public.t_v('pr')))) = 'IT025', '…but it can''t get one there');
insert into public.schedule_blocks (id, title, days_of_week, start_time, end_time, effective_from, category, google_target)
  values ('00000000-0000-4000-8000-00000000f001', 'A walk', array[0,1,2,3,4,5,6], '07:00', '07:30', public.t_oslo() - 7, 'daily', 'none');
select public.app_repeat_days_today(public.t_oslo());
update public.tasks set after_done_every = 1, after_done_unit = 'day' where schedule_block_id = '00000000-0000-4000-8000-00000000f001';
select public.app_repeat_day('00000000-0000-4000-8000-00000000f001', public.t_oslo(), 'done', public.t_oslo());
select public.t_ok((select count(*) = 1 from public.tasks where title = 'A walk'), 'a repeat''s day makes none: its days come from its repeat');
select public.t_new('parent', '{"title":"Kitchen","google":"none","repeatAfter":null}');
select public.t_new('sub', '{"title":"Clean the filter","google":"none"}');
update public.tasks set parent_task_id = public.t_id('parent') where id = public.t_id('sub');
update public.tasks set status = 'done' where id = public.t_id('sub');
select public.t_ok((public.t_next('sub')).parent_task_id = public.t_id('parent'), 'a subtask''s next one stays under its open parent');
update public.tasks set status = 'done' where id = public.t_id('parent');
update public.tasks set status = 'done' where id = (public.t_next('sub')).id;
select public.t_ok((select n.parent_task_id is null from public.tasks n where n.after_done_of = (public.t_next('sub')).id), '…and stands alone once that is done');
insert into public.tasks (title, status, completed_at, after_done_every, after_done_unit) values ('Made as done', 'done', now(), 1, 'week');
select public.t_ok((select count(*) = 1 from public.tasks where title = 'Made as done'), 'a row put in as done (an import, an Undo) is no tick');
reset role;
select public.t_ok(not exists (select 1 from public.tasks group by after_done_of having after_done_of is not null and count(*) > 1), 'no task anywhere has two next ones');

-- ═══ 11. Another account ═══════════════════════════════════════════════════
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select public.t_new('two', '{"title":"Clean the coffee machine","google":"none"}');
update public.tasks set status = 'done' where id = public.t_id('two');
select public.t_ok((public.t_next('two')).user_id = '00000000-0000-0000-0000-000000000002', 'another account''s next one is its own');
select public.t_ok((select count(*) = 1 from public.app_similar_items('coffee')), '…and it finds only its own items');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
select public.t_ok((select count(*) = 0 from public.app_similar_items('coffee')), 'an account outside the owner lock finds none');
select set_config('request.jwt.claim.sub', '', false);
select public.t_ok((select count(*) = 0 from public.app_similar_items('coffee')), 'no caller: none');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);

-- ═══ 12. Earlier items while a title is typed ══════════════════════════════
reset role;
delete from public.tasks where user_id = '00000000-0000-0000-0000-000000000001';
insert into public.tasks (id, user_id, title, status, completed_at, due_date, domain, priority, labels, details, after_done_every, after_done_unit, created_at) values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-0000-0000-000000000001', 'Clean the coffee machine', 'done', '2026-10-01 10:00+02', '2026-10-01', 'personal', 'low', '{}', null, null, null, '2026-09-01'),
  ('00000000-0000-4000-8000-000000000102', '00000000-0000-0000-0000-000000000001', 'clean the  coffee machine!', 'done', '2026-11-28 23:30+01', '2026-11-28', 'personal', 'high', '{Kitchen}', '{"category":"daily"}', 4, 'week', '2026-11-01'),
  ('00000000-0000-4000-8000-000000000103', '00000000-0000-0000-0000-000000000001', 'Coffee with Ola', 'done', '2026-12-20 10:00+01', '2026-12-20', 'work', 'medium', '{}', null, null, null, '2026-12-01'),
  ('00000000-0000-4000-8000-000000000104', '00000000-0000-0000-0000-000000000001', 'Buy coffee', 'open', null, '2027-01-03', 'personal', 'medium', '{}', null, null, null, '2026-12-01'),
  ('00000000-0000-4000-8000-000000000105', '00000000-0000-0000-0000-000000000001', 'Buy coffee', 'done', '2026-12-24 10:00+01', '2026-12-24', 'personal', 'medium', '{}', null, null, null, '2026-12-02'),
  ('00000000-0000-4000-8000-000000000106', '00000000-0000-0000-0000-000000000001', 'Coffee cancelled', 'cancelled', '2026-12-24 10:00+01', '2026-12-24', 'personal', 'medium', '{}', null, null, null, '2026-12-02'),
  ('00000000-0000-4000-8000-000000000107', '00000000-0000-0000-0000-000000000001', 'Blåbær & fløte', 'done', '2026-12-01 10:00+01', '2026-12-01', 'personal', 'medium', '{}', null, null, null, '2026-11-02');
insert into public.time_blocks (user_id, task_id, date, title, start_time, duration_minutes, busy, category)
  values ('00000000-0000-0000-0000-000000000001', '00000000-0000-4000-8000-000000000103', '2026-12-20', 'Coffee with Ola', '10:00', 45, true, 'work');
set role authenticated;
select public.t_ok((select array_agg(s.title) = array['Coffee with Ola', 'Buy coffee', 'clean the  coffee machine!'] from public.app_similar_items('coff') s), 'begins with it first, then the latest; each title once, no cancelled one');
select public.t_ok((select not s.is_open and s.day = '2026-11-28' and s.task_id = '00000000-0000-4000-8000-000000000102' and s.after_done_every = 4 and s.after_done_unit = 'week'
    and s.priority = 'high' and s.labels = '{Kitchen}' and s.category = 'daily' and s.duration_minutes is null from public.app_similar_items('machine cof') s),
  'words in any order; the same title in other capitals is one, as it was last done, with all it fills');
select public.t_ok((select s.is_open and s.day = '2027-01-03' and s.task_id = '00000000-0000-4000-8000-000000000104' from public.app_similar_items('buy coffee') s), 'an open one stands for its title');
select public.t_ok((select s.duration_minutes = 45 and s.category = 'work' and s.domain = 'work' from public.app_similar_items('coffee with') s), 'a length and a category come from its slot');
select public.t_ok((select count(*) = 1 from public.app_similar_items('blabaer flote')), 'æ, å and ø don''t matter');
select public.t_ok((select count(*) = 0 from public.app_similar_items(q)), 'nothing for ' || coalesce(quote_literal(q), 'null')) from (values ('co'), (''), ('  c '), ('zzz'), (null), ('%%%')) x(q);
select public.t_ok((select count(*) = 0 from (values ('coffee'), ('cof mach'), ('machine cof'), ('offe'), ('the coffee machine clean'), ('ola coffee'), ('Clean, the coffee  machine'), ('buy'), ('BLÅBÆR og'), ('fløte blå'), ('a b c'), ('100%'), ('a_b')) q(q),
    lateral (select array(select distinct public.search_norm(t.title) from public.tasks t where t.user_id = '00000000-0000-0000-0000-000000000001' and t.status <> 'cancelled' and public.search_fit(t.title, q.q) is not null
                      and (public.search_fit(t.title, q.q) < 3 or (select max(length(w)) from unnest(string_to_array(public.search_norm(q.q), ' ')) w) >= 3) order by 1) as want,
                    array(select public.search_norm(s.title) from public.app_similar_items(q.q, 10) s order by 1) as got) x where x.want <> x.got),
  'it finds what 252''s search_fit finds, its fit worked out in place; the middle of a word from three letters on (259)');
insert into public.tasks (title) values ('Go to the bank'), ('Category tools');
select public.t_ok((select array_agg(s.title) = array['Go to the bank'] from public.app_similar_items('go to') s), 'two short words don''t find a word''s middle');
delete from public.tasks where title in ('Go to the bank', 'Category tools');
select public.t_ok((select count(*) = 1 from public.app_similar_items('coffee', 1)) and (select count(*) = 3 from public.app_similar_items('coffee', 1000000)), 'the limit is kept in bounds');
insert into public.tasks (title, due_date, after_done_every, after_done_unit) values ('Coffee', '2027-06-01', 4, 'week');
insert into public.tasks (title, status, completed_at) select 'Coffee ' || n, 'done', now() from generate_series(1, 9) n;
select public.t_ok((select (array_agg(s.title))[1] = 'Coffee' and count(*) = 5 from public.app_similar_items('coffee') s), 'an open one that comes back and has exactly these words stands first; five at most');

-- ═══ 13. An account deleted ════════════════════════════════════════════════
reset role;
select public.t_ok((select count(*) > 0 from public.tasks where user_id = '00000000-0000-0000-0000-000000000002' and after_done_of is not null), 'the test account holds a pair');
delete from auth.users where id = '00000000-0000-0000-0000-000000000002';
select public.t_ok((select count(*) = 0 from public.tasks where user_id = '00000000-0000-0000-0000-000000000002'), 'deleting an account takes them all');
