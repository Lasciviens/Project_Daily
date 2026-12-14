-- Migration 229 (meal names, and the owner's words placed on the Diary's rows): meal_names is read by the owner and
-- written only through meal_name_set (the owner's rename, with Undo) and meal_names_put_ai (the night's job, service
-- role only, never over the owner's name); ai_day_stories gets placements, server-written and readable. Setup and checks
-- run as the superuser; the app's calls run as `authenticated`, the function's as `service_role`. Caller: test.uid
-- unset = the owner (…01), …02 another allowed account, …03 an account the owner lock doesn't let in, 'none' = no user.
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
grant execute on function public.t_ok(boolean, text) to authenticated, anon, service_role;
create or replace function public.t_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlstate;
end $$;
grant execute on function public.t_err(text) to authenticated, anon, service_role;
-- The superuser's view of one row (the checks read what is really stored).
create or replace function public.t_name(p_user uuid, p_day date, p_sitting text) returns text language sql stable as $$
  select name || '|' || source || '|' || coalesce(ai_name, '-') from public.meal_names where user_id = p_user and day = p_day and sitting = p_sitting
$$;
grant execute on function public.t_name(uuid, date, text) to authenticated, service_role;

-- ═══ 1. The table as the migration leaves it ═══════════════════════════════
select public.t_ok((select relrowsecurity from pg_class where oid = 'public.meal_names'::regclass), '229: row level security is on');
select public.t_ok((select count(*) from pg_policies where tablename = 'meal_names') = 2
                   and exists (select 1 from pg_policies where tablename = 'meal_names' and policyname = 'app_owner_lock')
                   and not exists (select 1 from pg_policies where tablename = 'meal_names' and policyname <> 'app_owner_lock' and cmd <> 'SELECT'),
  '229: two policies (reading one''s own rows, and the owner lock) — none that writes, not one more after the re-run');
select public.t_ok((select bool_and(not has_table_privilege('authenticated', 'public.meal_names', p))
                    from unnest(array['insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p)
                   and has_table_privilege('authenticated', 'public.meal_names', 'select'),
  '229: the browser may read meal_names and nothing else (no insert, update or delete)');
select public.t_ok((select not bool_or(has_table_privilege('anon', 'public.meal_names', p))
                    from unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p)
                   and not has_function_privilege('anon', 'public.meal_name_set(date, text, text)', 'execute'),
  '229: anon has no right on meal_names, nor the rename');
select public.t_ok(has_function_privilege('authenticated', 'public.meal_name_set(date, text, text)', 'execute')
                   and not has_function_privilege('authenticated', 'public.meal_names_put_ai(uuid, date, jsonb)', 'execute')
                   and has_function_privilege('service_role', 'public.meal_names_put_ai(uuid, date, jsonb)', 'execute'),
  '229: the browser may rename; only the service role may write the AI''s names');
select public.t_ok((select prosecdef from pg_proc where proname = 'meal_name_set') and not (select prosecdef from pg_proc where proname = 'meal_names_put_ai')
                   and (select proconfig from pg_proc where proname = 'meal_name_set') = array['search_path=""']
                   and (select proconfig from pg_proc where proname = 'meal_names_put_ai') = array['search_path=""'],
  '229: the rename is SECURITY DEFINER, the AI''s writer SECURITY INVOKER, both with an empty search_path');

-- ═══ 2. The browser cannot write the table ═════════════════════════════════
set role authenticated;
select public.t_ok(public.t_err($$insert into public.meal_names (day, sitting, name, source) values ('2026-12-12', 'food:dinner:18:30', 'Taco', 'owner')$$) = '42501',
  'the browser inserting a name directly is refused');
reset role;
set role service_role;
select public.t_ok(public.meal_names_put_ai('00000000-0000-0000-0000-000000000001', '2026-12-12',
  '[{"sitting": "food:dinner:18:30", "name": "Chicken in crème fraîche sauce with rice"}, {"sitting": "food:breakfast:07:10", "name": "Oatmeal with berries"}]'::jsonb) = 2,
  'the night''s job writes two names for the owner''s day');
reset role;
select public.t_ok(public.t_name('00000000-0000-0000-0000-000000000001', '2026-12-12', 'food:dinner:18:30') = 'Chicken in crème fraîche sauce with rice|ai|Chicken in crème fraîche sauce with rice',
  'an AI name is shown, marked ai, and kept as the AI''s own (ai_name)');
set role authenticated;
select public.t_ok(public.t_err($$update public.meal_names set name = 'Mine', source = 'ai', ai_name = 'Mine'$$) = '42501',
  'the browser updating a row directly (a name passed off as the AI''s) is refused');
select public.t_ok(public.t_err($$delete from public.meal_names$$) = '42501', 'the browser deleting rows directly is refused');
select public.t_ok(public.t_err($$select public.meal_names_put_ai('00000000-0000-0000-0000-000000000001', '2026-12-12', '[{"sitting": "food:dinner:18:30", "name": "Pwned"}]'::jsonb)$$) = '42501',
  'the browser calling the AI''s writer is refused');
select public.t_ok((select count(*) from public.meal_names) = 2, 'the owner reads their own two names');
reset role;

-- ═══ 3. The owner's rename, and its Undo ═══════════════════════════════════
set role authenticated;
select public.t_ok((select public.meal_name_set('2026-12-12', 'food:dinner:18:30', '  Kyllinggryte med ris  ')) = '{"name": "Chicken in crème fraîche sauce with rice", "source": "ai"}'::jsonb,
  'a rename answers the name before (the AI''s), for the Undo');
reset role;
select public.t_ok(public.t_name('00000000-0000-0000-0000-000000000001', '2026-12-12', 'food:dinner:18:30') = 'Kyllinggryte med ris|owner|Chicken in crème fraîche sauce with rice',
  'the owner''s name is saved as typed (Norwegian kept; only the spaces around it trimmed), the AI''s kept beneath it');
set role service_role;
select public.t_ok(public.meal_names_put_ai('00000000-0000-0000-0000-000000000001', '2026-12-12', '[{"sitting": "food:dinner:18:30", "name": "Creamy chicken and rice"}]'::jsonb) = 1,
  'a rewrite of the night''s names runs');
reset role;
select public.t_ok(public.t_name('00000000-0000-0000-0000-000000000001', '2026-12-12', 'food:dinner:18:30') = 'Kyllinggryte med ris|owner|Creamy chicken and rice',
  'the AI never overwrites the owner''s name: only its own ai_name moves');
set role authenticated;
select public.t_ok((select public.meal_name_set('2026-12-12', 'food:dinner:18:30', '')) = '{"name": "Kyllinggryte med ris", "source": "owner"}'::jsonb,
  'an empty name puts the AI''s back and answers the owner''s name before');
reset role;
select public.t_ok(public.t_name('00000000-0000-0000-0000-000000000001', '2026-12-12', 'food:dinner:18:30') = 'Creamy chicken and rice|ai|Creamy chicken and rice',
  '…the AI''s latest name is shown again, marked ai');
set role authenticated;
select public.meal_name_set('2026-12-12', 'food:dinner:18:30', 'Kyllinggryte med ris');
reset role;
select public.t_ok(public.t_name('00000000-0000-0000-0000-000000000001', '2026-12-12', 'food:dinner:18:30') = 'Kyllinggryte med ris|owner|Creamy chicken and rice',
  'Undo of that is the same call with the name before: the owner''s name is back');
set role authenticated;
select public.t_ok((select public.meal_name_set('2026-12-12', 'food:lunch:12:05', 'Leftover taco')) is null,
  'naming a meal the AI never named answers null (there was no name before)');
select public.t_ok((select public.meal_name_set('2026-12-12', 'food:lunch:12:05', '')) = '{"name": "Leftover taco", "source": "owner"}'::jsonb,
  '…and its Undo (an empty name, no AI name to go back to) answers the owner''s name before');
select public.t_ok((select count(*) from public.meal_names where sitting = 'food:lunch:12:05') = 0, '…and removes the row');
select public.t_ok((select public.meal_name_set('2026-12-12', 'food:lunch:12:05', '')) is null, 'an empty name for a meal with no row changes nothing');
reset role;

-- ═══ 4. What a name and a sitting may be ═══════════════════════════════════
set role authenticated;
select public.t_ok(public.t_err($$select public.meal_name_set('2026-12-12', 'food:supplement:08:00', 'Pills')$$) = '22023'
                   and public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner:24:00', 'X')$$) = '22023'
                   and public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner:8:00', 'X')$$) = '22023'
                   and public.t_err($$select public.meal_name_set('2026-12-12', 'training:abc', 'X')$$) = '22023'
                   and public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner:18:30 ', 'X')$$) = '22023'
                   and public.t_err($$select public.meal_name_set('2026-12-12', E'food:dinner\n', 'X')$$) = '22023'
                   and public.t_err($$select public.meal_name_set('2026-12-12', null, 'X')$$) = '22023',
  'a sitting is food:<breakfast|lunch|dinner|snack>[:HH:MM] exactly (a dose, 24:00, 8:00, another row, a space, a line break, null refused)');
select public.t_ok(public.t_err($$select public.meal_name_set('2019-12-31', 'food:dinner', 'X')$$) = '22023'
                   and public.t_err($$select public.meal_name_set(current_date + 5, 'food:dinner', 'X')$$) = '22023'
                   and public.t_err($$select public.meal_name_set(null, 'food:dinner', 'X')$$) = '22023',
  'a day before 2020, days ahead, or none is refused');
select public.t_ok(public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner', repeat('x', 81))$$) = '22023'
                   and public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner', E'Taco\nplate')$$) = '22023'
                   and public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner', E'Taco\tplate')$$) = '22023'
                   and public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner', E'Taco\u200bplate')$$) = '22023'
                   and public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner', E'Taco \u202eetalp')$$) = '22023',
  'a name over 80 characters, or with a line break, a tab, a zero-width or a direction mark, is refused');
select public.t_ok(public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner', E'Taco\u2028plate')$$) = '22023'
                   and public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner', E'Taco\u2029plate')$$) = '22023'
                   and public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner', E'Taco\u00adplate')$$) = '22023'
                   and public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner', E'Taco\u061cplate')$$) = '22023'
                   and public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner', E'Taco\u2060plate')$$) = '22023'
                   and public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner', E'Taco\u2064plate')$$) = '22023',
  'the guardian''s marks too: line and paragraph separators, the soft hyphen, the Arabic letter mark, the word joiner and the invisible operators');
select public.meal_name_set('2026-12-12', 'food:dinner', repeat('æ', 79) || 'ø');
select public.t_ok((select char_length(name) from public.meal_names where sitting = 'food:dinner') = 80,
  'a name of exactly 80 characters (æ and ø count as one each) is kept');
reset role;
select public.t_ok(public.t_err($$insert into public.meal_names (user_id, day, sitting, name, source) values ('00000000-0000-0000-0000-000000000001', '2026-12-13', 'food:dinner', repeat(' ', 80) || 'x', 'owner')$$) = '23514'
                   and public.t_err($$insert into public.meal_names (user_id, day, sitting, name, source) values ('00000000-0000-0000-0000-000000000001', '2026-12-13', 'food:dinner', '   ', 'owner')$$) = '23514'
                   and public.t_err($$insert into public.meal_names (user_id, day, sitting, name, source) values ('00000000-0000-0000-0000-000000000001', '2026-12-13', 'food:dinner', 'Taco', 'robot')$$) = '23514'
                   and public.t_err($$insert into public.meal_names (user_id, day, sitting, name, source, ai_name) values ('00000000-0000-0000-0000-000000000001', '2026-12-13', 'food:dinner', 'Taco', 'ai', 'Burrito')$$) = '23514'
                   and public.t_err($$insert into public.meal_names (user_id, day, sitting, name, source) values ('00000000-0000-0000-0000-000000000001', '2026-12-13', 'food:dinner', 'Taco', 'ai')$$) = '23514'
                   and public.t_err($$insert into public.meal_names (user_id, day, sitting, name, source) values ('00000000-0000-0000-0000-000000000001', '2026-12-13', 'food:dinner', E'Taco\u2062plate', 'owner')$$) = '23514'
                   and public.t_err($$insert into public.meal_names (user_id, day, sitting, name, source) values ('00000000-0000-0000-0000-000000000001', '2026-12-13', 'food:dinner', E'Taco\u2028plate', 'owner')$$) = '23514',
  'the table''s own checks hold for every writer: no blank name, none over 80 characters with its spaces counted, a source from the list, an ai row always shows its own ai_name, and no hidden mark (U+2062, U+2028)');
set role service_role;
select public.t_ok(public.meal_names_put_ai('00000000-0000-0000-0000-000000000001', '2026-12-13',
  '[{"sitting": "food:supplement:08:00", "name": "Pills"}, {"sitting": "food:dinner", "name": "Line\nbreak"}, {"sitting": "food:dinner", "name": ""},
    {"sitting": "food:dinner", "name": "x"}, {"sitting": "food:dinner", "name": "Soft\u00adhyphen"}, "not an object", {"sitting": "../etc", "name": "X"}, {"name": "No sitting"}]'::jsonb) = 1
                   and public.meal_names_put_ai('00000000-0000-0000-0000-000000000001', '2026-12-13', '{"sitting": "food:dinner"}'::jsonb) = 0
                   and public.meal_names_put_ai(null, '2026-12-13', '[]'::jsonb) = 0,
  'the AI''s writer skips every bad entry (a dose, a line break, an empty name, not an object, another key) and takes the good one; a non-list or no user writes nothing');
select public.t_ok(public.meal_names_put_ai('00000000-0000-0000-0000-000000000001', '2026-12-14',
  (select jsonb_agg(jsonb_build_object('sitting', 'food:snack:' || lpad(h::text, 2, '0') || ':00', 'name', 'Snack')) from generate_series(0, 23) h)) = 20,
  'at most 20 names a call');
reset role;

-- ═══ 5. Other accounts ═════════════════════════════════════════════════════
set test.uid = '00000000-0000-0000-0000-000000000002';
set role authenticated;
select public.t_ok((select count(*) from public.meal_names) = 0, 'another account reads none of the owner''s names');
select public.meal_name_set('2026-12-12', 'food:dinner:18:30', 'Someone else''s dinner');
reset role;
select public.t_ok(public.t_name('00000000-0000-0000-0000-000000000001', '2026-12-12', 'food:dinner:18:30') = 'Kyllinggryte med ris|owner|Creamy chicken and rice'
                   and public.t_name('00000000-0000-0000-0000-000000000002', '2026-12-12', 'food:dinner:18:30') = 'Someone else''s dinner|owner|-',
  'another account''s rename writes its own row and never the owner''s');
set test.uid = '00000000-0000-0000-0000-000000000003';
set role authenticated;
select public.t_ok(public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner:18:30', 'Locked out')$$) = '42501',
  'an account the owner lock does not let in cannot rename');
select public.t_ok((select count(*) from public.meal_names) = 0, '…and reads nothing');
reset role;
set test.uid = 'none';
set role authenticated;
select public.t_ok(public.t_err($$select public.meal_name_set('2026-12-12', 'food:dinner:18:30', 'No user')$$) = '42501', 'a call with no user is refused');
reset role;
reset test.uid;

-- ═══ 6. ai_day_stories.placements ══════════════════════════════════════════
select public.t_ok((select data_type from information_schema.columns where table_name = 'ai_day_stories' and column_name = 'placements') = 'jsonb'
                   and (select column_default from information_schema.columns where table_name = 'ai_day_stories' and column_name = 'placements') like '''[]''::jsonb%',
  '229: ai_day_stories has placements, a list that starts empty');
select public.t_ok(has_column_privilege('authenticated', 'public.ai_day_stories', 'placements', 'select')
                   and not has_column_privilege('authenticated', 'public.ai_day_stories', 'placements', 'update')
                   and not has_column_privilege('authenticated', 'public.ai_day_stories', 'batch_id', 'select')
                   and not has_table_privilege('authenticated', 'public.ai_day_stories', 'select'),
  'the browser may read placements (and still never batch_id); it writes none');
insert into public.ai_day_stories (id, user_id, day, made_by, status, content, facts)
  values ('aaaaaaaa-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000001', '2026-12-12', 'schedule', 'ready', 'An old story, kept as it was.', '{}');
select public.t_ok((select placements = '[]'::jsonb and content = 'An old story, kept as it was.' from public.ai_day_stories where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  'a story written before keeps its text, with no placements');
set role service_role;
update public.ai_day_stories set placements = '[{"row": "training:abc", "text": "gym was hard"}]' where id = 'aaaaaaaa-0000-4000-8000-000000000001';
reset role;
select public.t_ok((select placements -> 0 ->> 'text' = 'gym was hard' from public.ai_day_stories where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  'the service role writes the placements');
select public.t_ok(public.t_err($$update public.ai_day_stories set placements = '{"row": "x"}' where id = 'aaaaaaaa-0000-4000-8000-000000000001'$$) = '23514'
                   and public.t_err($$update public.ai_day_stories set placements = (select jsonb_agg(jsonb_build_object('row', 'sleep', 'text', 'x')) from generate_series(1, 9)) where id = 'aaaaaaaa-0000-4000-8000-000000000001'$$) = '23514'
                   and public.t_err($$update public.ai_day_stories set placements = jsonb_build_array(jsonb_build_object('row', 'sleep', 'text', repeat('x', 9000))) where id = 'aaaaaaaa-0000-4000-8000-000000000001'$$) = '23514'
                   and public.t_err($$update public.ai_day_stories set placements = null where id = 'aaaaaaaa-0000-4000-8000-000000000001'$$) = '23502',
  'placements is a list of at most 8, at most 8 KB, never null');
set role authenticated;
select public.t_ok(public.t_err($$update public.ai_day_stories set placements = '[]' where id = 'aaaaaaaa-0000-4000-8000-000000000001'$$) = '42501',
  'the browser writing placements is refused');
select public.t_ok((select placements -> 0 ->> 'row' = 'training:abc' from public.ai_day_stories where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  'the owner reads the placements of their story');
reset role;

-- ═══ 7. Deleting the account ═══════════════════════════════════════════════
delete from public.ai_day_stories where user_id = '00000000-0000-0000-0000-000000000002';
delete from auth.users where id = '00000000-0000-0000-0000-000000000002';
select public.t_ok((select count(*) from public.meal_names where user_id = '00000000-0000-0000-0000-000000000002') = 0,
  'deleting an account deletes its meal names');
