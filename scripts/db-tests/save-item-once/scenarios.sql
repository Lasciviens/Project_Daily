-- Migration 251 (a new item saved once per key) on the live item chain (135–220, built by
-- scripts/verify-db-save-item-once.mjs), after 251 ran twice. Setup and checks run as the superuser; saves run as
-- `authenticated`, like the app. Caller: test.uid unset = the owner (…01), …02 another allowed account, …03 an account
-- the owner lock doesn't let in. Made-up data only. Two calls at the same moment are the script's own part.
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
grant execute on function public.t_ok(boolean, text) to authenticated;
create or replace function public.t_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlstate;
end $$;
grant execute on function public.t_err(text) to authenticated;
create table public.t_keep (k text primary key, v jsonb);
grant all on public.t_keep to authenticated;
create or replace function public.t_v(p_k text) returns jsonb language sql stable as $$ select v from public.t_keep where k = p_k $$;
grant execute on function public.t_v(text) to authenticated;
-- A quick add as the app sends it.
create or replace function public.t_item(p jsonb default '{}') returns jsonb language sql immutable as $$
  select '{"title":"Gym","domain":"personal","priority":"medium","date":"2026-10-15","time":"17:30","durationMinutes":60,"repeat":null,
           "google":"calendar","section":"backlog","today":"2026-10-14","googleConnected":true}'::jsonb || p
$$;
grant execute on function public.t_item(jsonb) to authenticated;
create or replace function public.t_count(p_title text) returns bigint language sql stable security definer set search_path = '' as $$
  select (select count(*) from public.tasks where title = p_title) + (select count(*) from public.schedule_blocks where title = p_title) $$;
grant execute on function public.t_count(text) to authenticated;
create or replace function public.t_keys() returns bigint language sql stable security definer set search_path = '' as $$ select count(*) from public.item_save_keys $$;
grant execute on function public.t_keys() to authenticated;

-- ═══ 1. The table and the function as the migration leaves them ════════════
select public.t_ok((select relrowsecurity from pg_class where oid = 'public.item_save_keys'::regclass), 'row level security is on');
select public.t_ok((select count(*) = 2 and count(*) filter (where policyname = 'app_owner_lock') = 1 from pg_policies where tablename = 'item_save_keys'),
  'two policies: the owner''s own rows and the owner lock');
select public.t_ok(not exists (select 1 from pg_trigger where tgrelid = 'public.item_save_keys'::regclass and not tgisinternal), 'not audited: no trigger on it');
select public.t_ok((select bool_and(has_table_privilege('authenticated', 'public.item_save_keys', p)) from unnest(array['select', 'delete']) p)
  and (select not bool_or(has_table_privilege('authenticated', 'public.item_save_keys', p)) from unnest(array['insert', 'update', 'truncate', 'references', 'trigger']) p),
  'the app reads and deletes keys, and changes none');
select public.t_ok((select bool_and(has_column_privilege('authenticated', 'public.item_save_keys', c, 'insert')) from unnest(array['user_id', 'key', 'answer']) c)
  and not has_column_privilege('authenticated', 'public.item_save_keys', 'created_at', 'insert'),
  'it adds a key and its answer, never its date: one dated in the future would never be swept');
select public.t_ok((select not bool_or(has_table_privilege('anon', 'public.item_save_keys', p))
                    from unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p), 'anon has no right on it');
select public.t_ok(has_function_privilege('authenticated', 'public.app_save_item_once(uuid, jsonb, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.app_save_item_once(uuid, jsonb, uuid)', 'execute')
  and not has_function_privilege('service_role', 'public.app_save_item_once(uuid, jsonb, uuid)', 'execute'), 'the signed-in app may call it, nobody else');
select public.t_ok((select not prosecdef and proconfig @> array['search_path=""'] from pg_proc where proname = 'app_save_item_once'),
  'it runs as its caller, with an empty search path');

-- ═══ 2. The same key makes one item ════════════════════════════════════════
set role authenticated;
insert into public.t_keep select 'gym', public.app_save_item_once('00000000-0000-4000-8000-0000000000a1', public.t_item());
select public.t_ok(public.t_v('gym') ->> 'created' = 'true' and public.t_v('gym') ->> 'taskId' is not null and public.t_v('gym') ->> 'blockId' is not null,
  'a new key saves the item: its task and its slot');
select public.t_ok((select t.title = 'Gym' and t.due_date = '2026-10-15' and t.due_time = '17:30' and t.section = 'backlog' and t.google_target = 'calendar'
                           and b.start_time = '17:30' and b.duration_minutes = 60 and b.busy
                    from public.tasks t join public.time_blocks b on b.task_id = t.id where t.id = (public.t_v('gym') ->> 'taskId')::uuid),
  'stored as the one item save stores it');
select public.t_ok(public.app_save_item_once('00000000-0000-4000-8000-0000000000a1', public.t_item()) = public.t_v('gym'), 'the same key again answers the same');
select public.t_ok(public.app_save_item_once('00000000-0000-4000-8000-0000000000a1', public.t_item('{"title":"Something else"}')) = public.t_v('gym'),
  'also when its words differ: a key is one item');
-- Each count is a statement of its own: one beside the call would still see the rows from before it.
select public.t_ok(public.t_count('Gym') = 1 and public.t_count('Something else') = 0 and public.t_keys() = 1, 'one item, one key');
select public.app_save_item_once('00000000-0000-4000-8000-0000000000a2', public.t_item());
select public.t_ok(public.t_count('Gym') = 2, 'another key is another item: the same words typed twice are two');
insert into public.t_keep select 'plain', public.app_save_item(public.t_item('{"title":"Plain"}'));
select public.t_ok((select array_agg(k order by k) from jsonb_object_keys(public.t_v('plain')) k) = (select array_agg(k order by k) from jsonb_object_keys(public.t_v('gym')) k),
  'its answer holds what the plain save answers');
insert into public.t_keep select 'milk', public.app_save_item_once('00000000-0000-4000-8000-0000000000a3',
  public.t_item('{"title":"Milk","time":null,"durationMinutes":null,"google":"tasks"}'));
select public.app_save_item_once('00000000-0000-4000-8000-0000000000a3', public.t_item('{"title":"Milk","time":null,"durationMinutes":null,"google":"tasks"}'));
select public.t_ok(public.t_count('Milk') = 1 and (select count(*) = 1 from public.google_tasks_outbox where task_id = (public.t_v('milk') ->> 'taskId')::uuid),
  'a day with no time: one task, queued once for Google Tasks');
insert into public.t_keep select 'run', public.app_save_item_once('00000000-0000-4000-8000-0000000000a4',
  public.t_item('{"title":"Run","repeat":{"kind":"weekly","daysOfWeek":[1,3],"startsOn":"2026-10-15"}}'));
select public.t_ok(public.app_save_item_once('00000000-0000-4000-8000-0000000000a4',
  public.t_item('{"title":"Run","repeat":{"kind":"weekly","daysOfWeek":[1,3],"startsOn":"2026-10-15"}}')) = public.t_v('run'), 'a repeating item answers the same too');
select public.t_ok((select count(*) = 1 from public.schedule_blocks where title = 'Run'), '…and is one rule');

-- ═══ 3. Only a new item, and only a whole save ═════════════════════════════
select public.t_ok(public.t_err(format('select public.app_save_item_once(%L, %L)', gen_random_uuid(), public.t_item(jsonb_build_object(k, public.t_v('gym') ->> k)))) = '22023',
  'an item that names a ' || what || ' is refused') from (values ('taskId', 'task'), ('blockId', 'slot')) x(k, what);
select public.t_ok(public.t_err(format('select public.app_save_item_once(%L, %L)', gen_random_uuid(), public.t_item(jsonb_build_object('scheduleBlockId', public.t_v('run') ->> 'scheduleBlockId', 'scope', 'all')))) = '22023',
  'an item that names a repeat is refused');
select public.t_ok(public.t_err(format('select public.app_save_item_once(%L, %L, %L)', '00000000-0000-4000-8000-0000000000d1', public.t_item('{"title":"Not theirs"}'), gen_random_uuid())) = '42501'
  and not exists (select 1 from public.tasks where title = 'Not theirs') and not exists (select 1 from public.item_save_keys where key = '00000000-0000-4000-8000-0000000000d1'),
  'a tap made in another account is refused, and nothing is written');
select public.t_ok(public.t_err(format('select public.app_save_item_once(null, %L)', public.t_item())) = '22023', 'no key: refused');
select public.t_ok(public.t_err(format('select public.app_save_item_once(%L, %L)', '00000000-0000-4000-8000-0000000000b1', public.t_item('{"title":" "}'))) = 'IT001',
  'the save''s own no comes through');
select public.t_ok(public.t_keys() = 4, 'a refused save keeps no key');
select public.t_ok(public.app_save_item_once('00000000-0000-4000-8000-0000000000b1', public.t_item('{"title":"Second try"}')) ->> 'created' = 'true', '…so the same key can still save it');

-- ═══ 4. Deleted or undone since: the same key brings nothing back ══════════
delete from public.tasks where id = (public.t_v('milk') ->> 'taskId')::uuid;
select public.t_ok(public.app_save_item_once('00000000-0000-4000-8000-0000000000a3', public.t_item('{"title":"Milk"}')) = public.t_v('milk'), 'a deleted item sent again answers as the first time');
select public.t_ok(public.t_count('Milk') = 0, '…and stays deleted');
reset role;
insert into public.t_keep select 'tx', to_jsonb((select tx_id from public.audit_logs where table_name = 'tasks' and operation = 'INSERT' and row_id = public.t_v('gym') ->> 'taskId'));
select public.t_ok((select array_agg(distinct table_name order by table_name) <@ array['tasks', 'time_blocks']::text[] from public.audit_logs where tx_id = (public.t_v('tx') #>> '{}')::bigint)
  and not exists (select 1 from public.audit_logs where table_name = 'item_save_keys'), 'Developer → Activity shows the item''s own rows, never the key');
set role authenticated;
insert into public.t_keep select 'preview', public.app_undo_transaction((public.t_v('tx') #>> '{}')::bigint);
select public.t_ok(public.t_v('preview') ->> 'error' is null and public.t_v('preview')::text not like '%item_save_keys%', 'Undo this save knows only the item');
insert into public.t_keep select 'undone', public.app_undo_transaction((public.t_v('tx') #>> '{}')::bigint, true, public.t_v('preview') ->> 'confirm');
select public.t_ok(public.t_v('undone') ->> 'error' is null and not exists (select 1 from public.tasks where id = (public.t_v('gym') ->> 'taskId')::uuid)
  and not exists (select 1 from public.time_blocks where id = (public.t_v('gym') ->> 'blockId')::uuid), '…and takes it away, slot and all');
select public.app_save_item_once('00000000-0000-4000-8000-0000000000a1', public.t_item());
select public.t_ok(public.t_count('Gym') = 1, 'an undone item sent again stays undone (the one left is the other key''s)');

-- ═══ 5. Old keys go by themselves ══════════════════════════════════════════
reset role;
update public.item_save_keys set created_at = now() - interval '61 days' where key = '00000000-0000-4000-8000-0000000000a2';
update public.item_save_keys set created_at = now() - interval '59 days' where key = '00000000-0000-4000-8000-0000000000a4';
insert into public.item_save_keys (user_id, key, answer, created_at) values ('00000000-0000-0000-0000-000000000002', '00000000-0000-4000-8000-0000000000c9', '{}', now() - interval '90 days');
set role authenticated;
select public.app_save_item_once('00000000-0000-4000-8000-0000000000a5', public.t_item('{"title":"Later"}'));
select public.t_ok(not exists (select 1 from public.item_save_keys where key = '00000000-0000-4000-8000-0000000000a2')
  and exists (select 1 from public.item_save_keys where key = '00000000-0000-4000-8000-0000000000a4'), 'a save takes away the keys older than 60 days, and no younger one');
reset role;
select public.t_ok(exists (select 1 from public.item_save_keys where key = '00000000-0000-4000-8000-0000000000c9'), '…of its own account only');

-- ═══ 6. Other accounts, and no caller ══════════════════════════════════════
set role authenticated;
select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false);
select public.t_ok((select count(*) = 0 from public.item_save_keys where user_id <> '00000000-0000-0000-0000-000000000002'), 'another account reads no key of the owner''s');
select public.app_save_item_once('00000000-0000-4000-8000-0000000000a1', public.t_item('{"title":"Theirs"}'));
select public.t_ok((select count(*) = 1 from public.tasks where title = 'Theirs' and user_id = '00000000-0000-0000-0000-000000000002'),
  'the same key in another account is that account''s own item');
select public.t_ok(public.t_err($$insert into public.item_save_keys (user_id, key, answer) values ('00000000-0000-0000-0000-000000000001', gen_random_uuid(), '{}')$$) = '42501',
  'a key can''t be written for another account');
select set_config('test.uid', '00000000-0000-0000-0000-000000000003', false);
select public.t_ok(public.t_err($$insert into public.item_save_keys (key, answer) values (gen_random_uuid(), '{}')$$) = '42501', 'an account the owner lock keeps out writes none');
select set_config('test.uid', 'none', false);
select public.t_ok(public.t_err(format('select public.app_save_item_once(%L, %L)', gen_random_uuid(), public.t_item())) = '28000', 'no caller: refused');
select set_config('test.uid', '', false);
select public.t_ok(public.t_err($$update public.item_save_keys set answer = '{}'$$) = '42501', 'the browser changes no answer');
select public.t_ok(public.t_err(format('insert into public.item_save_keys (key, answer) values (gen_random_uuid(), %L)', jsonb_build_object('x', repeat('x', 2100)))) = '23514',
  'an answer has a size');
reset role;
