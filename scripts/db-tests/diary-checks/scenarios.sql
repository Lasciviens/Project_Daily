-- Migration 224 ("Check your day": the owner's answers to the Diary's questions): the allow-listed codes and answers,
-- the subject's strict shape, the note (the owner's words, at most 1000 characters, never blank), one row per day,
-- check and subject, the app's upsert, audited and undoable from Developer → Activity, closed to other accounts by
-- row level security and the owner lock, and nothing for anon. Setup and checks run as the superuser; writes run as
-- `authenticated`, like the app. Caller: test.uid unset = the owner (…01), …02 another allowed account, …03 an
-- account the owner lock doesn't let in.
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
grant execute on function public.t_ok(boolean, text) to authenticated, anon;
create or replace function public.t_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlstate;
end $$;
grant execute on function public.t_err(text) to authenticated, anon;
-- The newest audited transaction that touched diary_checks (each top-level statement below is its own transaction).
create or replace function public.t_last_tx() returns bigint language sql stable as $$
  select tx_id from public.audit_logs where table_name = 'diary_checks' order by created_at desc, tx_id desc limit 1
$$;
-- Activity's Undo as the app runs it: the plan first, then apply with its confirm token.
create or replace function public.t_undo(p_tx bigint) returns jsonb language plpgsql as $$
declare p jsonb;
begin
  p := public.app_undo_transaction(p_tx);
  if p ->> 'error' is not null then return p; end if;
  return public.app_undo_transaction(p_tx, true, p ->> 'confirm');
end $$;
grant execute on function public.t_last_tx(), public.t_undo(bigint) to authenticated;

-- ═══ 1. The table as the migration leaves it ═══════════════════════════════
select public.t_ok((select relrowsecurity from pg_class where oid = 'public.diary_checks'::regclass), '224: row level security is on');
select public.t_ok((select count(*) from pg_policies where tablename = 'diary_checks' and policyname = 'app_owner_lock') = 1,
  '224: the owner lock is on');
select public.t_ok((select count(*) from pg_policies where tablename = 'diary_checks') = 2,
  '224: two policies (the owner''s own rows and the owner lock), not one more after the re-run');
select public.t_ok(exists (select 1 from pg_trigger where tgname = 'trg_audit' and tgrelid = 'public.diary_checks'::regclass)
                   and exists (select 1 from pg_trigger where tgname = 'trg_diary_checks_updated_at' and tgrelid = 'public.diary_checks'::regclass),
  '224: audited (undoable from Developer → Activity) and updated_at kept');
select public.t_ok((select array_agg(a.attname::text) from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
                    where i.indrelid = 'public.diary_checks'::regclass and i.indisprimary) = array['id'],
  '224: a single id primary key (Activity''s Undo restores by it)');
-- has_table_privilege with a list is true when ANY is held, so each right is asked on its own.
select public.t_ok((select bool_and(has_table_privilege(r, 'public.diary_checks', p))
                    from unnest(array['authenticated', 'service_role']) r, unnest(array['select', 'insert', 'update', 'delete']) p),
  '224: the app and the service role (Phase 3''s batch) may read and write it');
select public.t_ok((select not bool_or(has_table_privilege('anon', 'public.diary_checks', p))
                    from unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p),
  '224: anon has no right on it');
set role anon;
select public.t_ok(public.t_err($$select count(*) from public.diary_checks$$) = '42501', 'anon reading it is refused');
select public.t_ok(public.t_err($$insert into public.diary_checks (user_id, day, check_code, answer)
  values ('00000000-0000-0000-0000-000000000001', '2026-12-10', 'food_none', 'fine')$$) = '42501', 'anon writing it is refused');
reset role;

-- ═══ 2. What a row may hold ════════════════════════════════════════════════
set role authenticated;
insert into public.diary_checks (day, check_code, answer) values ('2026-12-10', 'food_none', 'not_tracked');
select public.t_ok((select user_id = '00000000-0000-0000-0000-000000000001' and subject = '' and note is null
                    from public.diary_checks where day = '2026-12-10' and check_code = 'food_none'),
  'an answer is stored for the caller, about the day itself ('''') with no note');
insert into public.diary_checks (day, check_code, subject, answer)
  values ('2026-12-10', 'work_where', '0f8fad5b-d9cb-469f-a165-70867728950e', 'fine'),
         ('2026-12-10', 'dose_open', '0f8fad5b-d9cb-469f-a165-70867728950e|08:00', 'unknown'),
         ('2026-12-10', 'dose_open', '0f8fad5b-d9cb-469f-a165-70867728950e|23:59', 'fine');
select public.t_ok((select count(*) from public.diary_checks) = 4, 'a subject may be a uuid, or a uuid|HH:MM (a dose)');

select public.t_ok(public.t_err($$insert into public.diary_checks (day, check_code, answer) values ('2026-12-10', 'sleep_late', 'fine')$$) = '23514',
  'a code outside the list is refused');
select public.t_ok(public.t_err($$insert into public.diary_checks (day, check_code, answer) values ('2026-12-10', 'SLEEP_MISSING', 'fine')$$) = '23514',
  'a code in another case is refused');
select public.t_ok(public.t_err($$insert into public.diary_checks (day, check_code, answer) values ('2026-12-10', 'sleep_odd', 'later')$$) = '23514',
  'an answer outside the list is refused ("Later" is never stored)');
select public.t_ok(public.t_err($$insert into public.diary_checks (day, check_code, answer) values ('2026-12-10', 'sleep_odd', null)$$) = '23502',
  'an answer is required');
select public.t_ok(public.t_err($$insert into public.diary_checks (day, check_code, answer) values (null, 'sleep_odd', 'fine')$$) = '23502',
  'a day is required');
select public.t_ok(public.t_err($$insert into public.diary_checks (day, check_code, answer) values ('2019-12-31', 'sleep_odd', 'fine')$$) = '23514',
  'a day before 2020 is refused');
select public.t_ok(public.t_err($$insert into public.diary_checks (day, check_code, subject, answer) values ('2026-12-10', 'work_where', null, 'fine')$$) = '23502',
  'a subject is never null ('''' is the day itself)');
select public.t_ok(public.t_err($$insert into public.diary_checks (day, check_code, subject, answer) values ('2026-12-10', 'work_where', 'https://example.com/x', 'fine')$$) = '23514'
                   and public.t_err($$insert into public.diary_checks (day, check_code, subject, answer) values ('2026-12-10', 'work_where', 'abc', 'fine')$$) = '23514'
                   and public.t_err($$insert into public.diary_checks (day, check_code, subject, answer) values ('2026-12-10', 'work_where', ' ', 'fine')$$) = '23514',
  'a subject that is not a uuid (an address, a word, a space) is refused');
select public.t_ok(public.t_err($$insert into public.diary_checks (day, check_code, subject, answer) values ('2026-12-10', 'work_where', '0F8FAD5B-D9CB-469F-A165-70867728950E', 'fine')$$) = '23514'
                   and public.t_err($$insert into public.diary_checks (day, check_code, subject, answer) values ('2026-12-10', 'work_where', '0f8fad5b-d9cb-469f-a165-70867728950e ', 'fine')$$) = '23514'
                   and public.t_err($$insert into public.diary_checks (day, check_code, subject, answer) values ('2026-12-10', 'work_where', E'0f8fad5b-d9cb-469f-a165-70867728950e\n', 'fine')$$) = '23514'
                   and public.t_err($$insert into public.diary_checks (day, check_code, subject, answer) values ('2026-12-10', 'work_where', 'x0f8fad5b-d9cb-469f-a165-70867728950e', 'fine')$$) = '23514',
  'a subject in capitals, or with anything before or after the uuid (a space, a line break, a letter), is refused');
select public.t_ok(public.t_err($$insert into public.diary_checks (day, check_code, subject, answer) values ('2026-12-10', 'dose_open', '0f8fad5b-d9cb-469f-a165-70867728950e|24:00', 'fine')$$) = '23514'
                   and public.t_err($$insert into public.diary_checks (day, check_code, subject, answer) values ('2026-12-10', 'dose_open', '0f8fad5b-d9cb-469f-a165-70867728950e|8:00', 'fine')$$) = '23514'
                   and public.t_err($$insert into public.diary_checks (day, check_code, subject, answer) values ('2026-12-10', 'dose_open', '0f8fad5b-d9cb-469f-a165-70867728950e|08:60', 'fine')$$) = '23514'
                   and public.t_err($$insert into public.diary_checks (day, check_code, subject, answer) values ('2026-12-10', 'dose_open', '0f8fad5b-d9cb-469f-a165-70867728950e|', 'fine')$$) = '23514',
  'a dose subject''s time is HH:MM, 00:00–23:59 (24:00, 8:00, 08:60 and an empty time refused)');

select public.t_ok(public.t_err($$insert into public.diary_checks (day, check_code, answer, note) values ('2026-12-10', 'sleep_odd', 'fine', '')$$) = '23514'
                   and public.t_err($$insert into public.diary_checks (day, check_code, answer, note) values ('2026-12-10', 'sleep_odd', 'fine', '   ')$$) = '23514'
                   and public.t_err($$insert into public.diary_checks (day, check_code, answer, note) values ('2026-12-10', 'sleep_odd', 'fine', E' \n\t ')$$) = '23514',
  'a blank note (empty, spaces, a line break and a tab) is refused — no note is null');
select public.t_ok(public.t_err($$insert into public.diary_checks (day, check_code, answer, note) values ('2026-12-10', 'sleep_odd', 'fine', repeat('x', 1001))$$) = '23514'
                   and public.t_err($$insert into public.diary_checks (day, check_code, answer, note) values ('2026-12-10', 'sleep_odd', 'fine', repeat(' ', 1000) || 'x')$$) = '23514',
  'a note is at most 1000 characters, spaces counted (a thousand spaces around one letter is refused)');
insert into public.diary_checks (day, check_code, answer, note) values ('2026-12-10', 'sleep_odd', 'fine', repeat('æ', 999) || 'ø');
select public.t_ok((select char_length(note) = 1000 from public.diary_checks where check_code = 'sleep_odd'),
  'a note of exactly 1000 characters (æ and ø count as one each) is kept');
insert into public.diary_checks (day, check_code, answer, note) values ('2026-12-09', 'sleep_odd', 'fine', E'  Sov på sofaen.\n');
select public.t_ok((select note = E'  Sov på sofaen.\n' from public.diary_checks where day = '2026-12-09' and check_code = 'sleep_odd'),
  'a note is saved as typed (its spaces, line break and å kept)');

-- ═══ 3. One row per day, check and subject ═════════════════════════════════
select public.t_ok(public.t_err($$insert into public.diary_checks (day, check_code, answer) values ('2026-12-10', 'food_none', 'fine')$$) = '23505',
  'a second answer to the same day, check and subject is refused');
insert into public.diary_checks (day, check_code, answer) values ('2026-12-11', 'food_none', 'fine');
insert into public.diary_checks (day, check_code, subject, answer) values ('2026-12-10', 'food_none', '0f8fad5b-d9cb-469f-a165-70867728950e', 'fine');
select public.t_ok((select count(*) from public.diary_checks where check_code = 'food_none') = 3,
  'another day, or another subject the same day, is its own row');
-- The app's upsert (onConflict user_id,day,check_code,subject) edits the answer in place.
insert into public.diary_checks (user_id, day, check_code, subject, answer, note)
  values ('00000000-0000-0000-0000-000000000001', '2026-12-10', 'food_none', '', 'fine', 'Fasted.')
  on conflict (user_id, day, check_code, subject) do update set answer = excluded.answer, note = excluded.note;
select public.t_ok((select count(*) = 1 and max(answer) = 'fine' and max(note) = 'Fasted.' and bool_and(updated_at >= created_at)
                    from public.diary_checks where day = '2026-12-10' and check_code = 'food_none' and subject = ''),
  'answering again (the app''s upsert) changes the answer and note in place — still one row');
reset role;
select public.t_ok((select count(*) from public.audit_logs where table_name = 'diary_checks' and operation = 'INSERT') = 8
                   and (select count(*) from public.audit_logs where table_name = 'diary_checks' and operation = 'UPDATE') = 1,
  'every stored answer and the edit are in the audit log');

-- ═══ 4. Another account, and the owner lock ════════════════════════════════
set role authenticated;
select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false);
select public.t_ok((select count(*) from public.diary_checks) = 0, 'another account sees none of the owner''s answers');
update public.diary_checks set answer = 'unknown';
delete from public.diary_checks;
select public.t_ok(public.t_err($$insert into public.diary_checks (user_id, day, check_code, answer)
  values ('00000000-0000-0000-0000-000000000001', '2026-12-08', 'food_none', 'fine')$$) = '42501',
  'another account can''t write an answer in the owner''s name');
insert into public.diary_checks (day, check_code, answer) values ('2026-12-10', 'food_none', 'fine');
select public.t_ok((select count(*) from public.diary_checks) = 1, 'another account answers its own same day and check');
select set_config('test.uid', '00000000-0000-0000-0000-000000000003', false);
select public.t_ok((select count(*) from public.diary_checks) = 0, 'an account the owner lock doesn''t let in reads nothing');
select public.t_ok(public.t_err($$insert into public.diary_checks (day, check_code, answer) values ('2026-12-10', 'food_none', 'fine')$$) = '42501',
  'an account the owner lock doesn''t let in can''t write');
select set_config('test.uid', '', false);
reset role;
select public.t_ok((select count(*) from public.diary_checks where user_id = '00000000-0000-0000-0000-000000000001') = 8
                   and (select count(*) from public.diary_checks where user_id = '00000000-0000-0000-0000-000000000001' and answer = 'unknown') = 1,
  'the other account''s update and delete left every one of the owner''s answers as it was');

-- ═══ 5. Activity's Undo, and the app's own Undo (a delete by id) ═══════════
-- Each Undo and its check are a DO block: a statement's snapshot would not see what the Undo inside it changed.
set role authenticated;
insert into public.diary_checks (day, check_code, subject, answer) values ('2026-12-05', 'training_open', '7c9e6679-7425-40de-944b-e07fc1f90ae7', 'fine');
do $$ begin
  perform public.t_ok((public.t_undo(public.t_last_tx()) ->> 'error') is null, 'Activity''s Undo of a new answer runs');
  perform public.t_ok(not exists (select 1 from public.diary_checks where day = '2026-12-05'),
    'Activity''s Undo of a new answer takes it away (the question asks again)');
end $$;
update public.diary_checks set answer = 'unknown', note = 'Not sure, check the photo.' where day = '2026-12-11' and check_code = 'food_none';
do $$ begin
  perform public.t_ok((public.t_undo(public.t_last_tx()) ->> 'error') is null, 'Activity''s Undo of a changed answer runs');
  perform public.t_ok((select answer = 'fine' and note is null from public.diary_checks where day = '2026-12-11' and check_code = 'food_none'),
    'Activity''s Undo of a changed answer puts the answer and note back as they were');
end $$;
create temp table t_before as select * from public.diary_checks where day = '2026-12-09' and check_code = 'sleep_odd';
delete from public.diary_checks where id = (select id from t_before);
select public.t_ok(not exists (select 1 from public.diary_checks where day = '2026-12-09'), 'the app''s Undo (a delete by id) takes the answer away');
do $$ begin
  perform public.t_ok((public.t_undo(public.t_last_tx()) ->> 'error') is null, 'Activity''s Undo of that delete runs');
  perform public.t_ok((select d.id = b.id and d.note = b.note and d.created_at = b.created_at
                       from public.diary_checks d, t_before b where d.day = '2026-12-09' and d.check_code = 'sleep_odd'),
    'Activity''s Undo of that delete puts the same row back (same id, note and time)');
end $$;
reset role;
select public.t_ok((select count(*) from public.diary_checks where user_id = '00000000-0000-0000-0000-000000000002') = 1,
  'the owner''s undos left the other account''s answer alone');

-- ═══ 6. A deleted account ════════════════════════════════════════════════
delete from auth.users where id = '00000000-0000-0000-0000-000000000002';
select public.t_ok(not exists (select 1 from public.diary_checks where user_id = '00000000-0000-0000-0000-000000000002'),
  'deleting an account takes its answers with it (and the audit trigger doesn''t abort it)');
