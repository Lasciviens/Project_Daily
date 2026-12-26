-- Migration 255 (Goals): what a row may hold, one goal per kind and year, at most 20 own goals, the figures of a few
-- hand-made rows (the big comparison with the pages is goals/figures.mjs), the zone of the phone, + and One less, the
-- order, Undo, another account, the owner lock, nothing for anon. Runs in one transaction that is rolled back, on a
-- database built from every migration. Checks run as the superuser, reads and writes as `authenticated`, like the app.
-- Accounts: …01 the owner, …02 another allowed account, …03 one the owner lock doesn't let in. Made-up data only.
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
create or replace function public.t_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then return sqlstate;
end $$;
create or replace function public.t_as(n integer) returns void language sql as $$
  select set_config('request.jwt.claim.sub', case when n is null then '' else '00000000-0000-0000-0000-00000000000' || n end, true)
$$;
-- One goal with some fields replaced: '' when the database takes it (and it is put back), else the error's code.
create or replace function public.t_goal(p jsonb) returns text language plpgsql as $$
declare v jsonb := '{"year":2027,"kind":"books","target":12,"title":null,"tally":0,"sort_order":0}'::jsonb || p;
begin
  begin
    insert into public.goals (year, kind, target, title, tally, sort_order)
    values ((v->>'year')::int, v->>'kind', (v->>'target')::numeric, v->>'title', (v->>'tally')::int, (v->>'sort_order')::int);
    raise exception using errcode = 'P0099';
  exception when sqlstate 'P0099' then return '';
            when others then return sqlstate;
  end;
end $$;
-- One figure of the caller's goal of a kind and year.
create or replace function public.t_value(p_year integer, p_kind text) returns numeric language sql as $$
  select round(g.value, 4) from public.goals_progress(p_year) g where g.kind = p_kind
$$;
grant execute on function public.t_ok(boolean, text), public.t_err(text), public.t_as(integer), public.t_goal(jsonb), public.t_value(integer, text) to authenticated, anon;

-- ═══ 1. The table as the migration leaves it ═══════════════════════════════
select public.t_ok((select relrowsecurity from pg_class where oid = 'public.goals'::regclass), 'row level security is on');
select public.t_ok((select count(*) = 2 and count(*) filter (where policyname = 'app_owner_lock') = 1 from pg_policies where tablename = 'goals'), 'two policies: the owner''s own rows and the owner lock');
select public.t_ok(exists (select 1 from pg_trigger where tgname = 'trg_audit' and tgrelid = 'public.goals'::regclass), 'audited');
select public.t_ok((select bool_and(has_table_privilege(r, 'public.goals', p)) from unnest(array['authenticated', 'service_role']) r, unnest(array['select', 'insert', 'update', 'delete']) p), 'the app and the service role may read and write it');
select public.t_ok((select not bool_or(has_table_privilege('authenticated', 'public.goals', p)) from unnest(array['truncate', 'references', 'trigger']) p)
  and (select not bool_or(has_table_privilege('anon', 'public.goals', p)) from unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p), 'the app does nothing else with it, anon nothing at all');
select public.t_ok((select count(*) = 11 and bool_and(not p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')
  and has_function_privilege('authenticated', p.oid, 'execute') = (p.proname <> 'goals_own_limit')) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'goal%'),
  'eleven functions, each with its caller''s rights and an empty search path, for the app alone');

-- ═══ 2. What a goal may hold ═══════════════════════════════════════════════
select public.t_as(1);
set local role authenticated;
select public.t_ok(public.t_goal('{}') = '' and public.t_goal('{"kind":"workouts","target":150}') = '' and public.t_goal('{"kind":"sleep","target":7.5}') = ''
  and public.t_goal('{"kind":"weight","target":null}') = '' and public.t_goal('{"kind":"own","title":"Try 20 new recipes","target":20,"tally":3}') = '', 'books, workouts, sleep, weight and an own goal');
select public.t_ok(public.t_goal('{"kind":"score"}') = '23514' and public.t_goal('{"kind":null}') = '23502', 'another kind, or none, is refused');
select public.t_ok(public.t_goal('{"target":0}') = '23514' and public.t_goal('{"target":-3}') = '23514' and public.t_goal('{"target":12.5}') = '23514' and public.t_goal('{"target":null}') = '23514'
  and public.t_goal('{"target":100001}') = '23514' and public.t_goal('{"target":"NaN"}') = '23514' and public.t_goal('{"target":"Infinity"}') in ('22003', '23514'), 'a target is a whole number of 1 or more, and there is one');
select public.t_ok(public.t_goal('{"kind":"sleep","target":17}') = '23514' and public.t_goal('{"kind":"steps","target":50}') = '23514' and public.t_goal('{"kind":"reading","target":5001}') = '23514', 'each average and the reading hours have their own bounds');
select public.t_ok(public.t_goal('{"kind":"weight","target":78}') = '23514', 'a weight goal holds no weight: the goal weight is Health''s');
select public.t_ok(public.t_goal('{"kind":"own"}') = '23514' and public.t_goal('{"kind":"own","title":"   "}') = '23514' and public.t_goal(jsonb_build_object('kind', 'own', 'title', repeat('x', 81))) = '23514'
  and public.t_goal(jsonb_build_object('kind', 'own', 'title', repeat('x', 80))) = '' and public.t_goal('{"title":"Books"}') = '23514', 'only an own goal has a name: 1 to 80 characters, not only spaces');
select public.t_ok(public.t_goal('{"tally":1}') = '23514' and public.t_goal('{"kind":"own","title":"a","tally":-1}') = '23514' and public.t_goal('{"kind":"own","title":"a","tally":1000001}') = '23514', 'only an own goal is counted by hand, from 0');
select public.t_ok(public.t_goal('{"year":2019}') = '23514' and public.t_goal('{"year":2101}') = '23514' and public.t_goal('{"sort_order":-1}') = '23514', 'a year from 2020 to 2100, a place from 0');
insert into public.goals (year, kind, target) values (2027, 'books', 12);
select public.t_ok(public.t_goal('{}') = '23505' and public.t_goal('{"year":2028}') = '', 'one goal per kind and year');
insert into public.goals (year, kind, title, target) select 2027, 'own', 'Own ' || n, 5 from generate_series(1, 20) n;
select public.t_ok(public.t_goal('{"kind":"own","title":"One more"}') = '23514' and public.t_goal('{"kind":"own","title":"One more","year":2028}') = '' and public.t_goal('{"kind":"films"}') = '', 'twenty own goals a year, the others beside them');
select public.t_ok(public.t_err($$update public.goals set target = 6 where kind = 'own'$$) is null and public.t_err($$update public.goals set kind = 'own', title = 'x' where kind = 'books'$$) = '23514', 'a full year''s own goals can still be edited; no other goal turns into the 21st');
delete from public.goals;

-- ═══ 3. The figures, by hand ═══════════════════════════════════════════════
-- 2024 (a finished year on Oslo's clock): a row a minute before and after each edge of the year.
reset role;
set local session_replication_role = replica;
insert into public.books (user_id, title, kind, finished_at) values
  (auth.uid(), 'In', 'book', '2023-12-31 23:00+00'), (auth.uid(), 'Last minute', 'book', '2024-12-31 22:59+00'), (auth.uid(), 'Before', 'book', '2023-12-31 22:59+00'),
  (auth.uid(), 'After', 'book', '2024-12-31 23:00+00'), (auth.uid(), 'News', 'news', '2024-06-01 12:00+00'), (auth.uid(), 'Not finished', 'book', null),
  ('00000000-0000-0000-0000-000000000002', 'Not yours', 'book', '2024-06-01 12:00+00');
insert into public.reading_page_events (user_id, book_id, page, started_at, duration_seconds) select auth.uid(), (select id from public.books where title = 'In'), n, '2024-03-01 20:00+00'::timestamptz + n * interval '1 minute', 90 from generate_series(1, 60) n;
insert into public.hevy_workouts (id, user_id, title, start_time, hevy_created_at, hevy_updated_at) values
  ('g1', auth.uid(), 'Upper A', '2024-01-01 09:00+01', '2024-01-03 09:00+01', now()), ('g2', auth.uid(), 'No start', null, '2024-05-01 09:00+01', now()),
  ('g3', auth.uid(), 'Logged late', '2023-12-30 09:00+01', '2024-01-02 09:00+01', now()), ('g4', '00000000-0000-0000-0000-000000000002', 'Not yours', '2024-02-01 09:00+01', now(), now());
insert into public.health_metrics (user_id, metric_name, date, recorded_at, unit, source, value) values
  -- 1 January: an hour that grew, then closed (400), and another; 2 January: one hour; the 3rd: no Watch.
  (auth.uid(), 'step_count', '2024-01-01', '2024-01-01 08:39:00+00', 'count', 'Watch', '{"qty": 900}'), (auth.uid(), 'step_count', '2024-01-01', '2024-01-01 08:00:00+00', 'count', 'Watch', '{"qty": 400}'),
  (auth.uid(), 'step_count', '2024-01-01', '2024-01-01 08:00:00+00', 'count', 'Watch|Phone', '{"qty": 390}'), (auth.uid(), 'step_count', '2024-01-01', '2024-01-01 09:00:00+00', 'count', 'Watch', '{"qty": 600}'),
  (auth.uid(), 'step_count', '2024-01-02', '2024-01-02 09:00:00+00', 'count', 'Watch', '{"qty": 3000}'), (auth.uid(), 'step_count', '2024-01-02', '2024-01-02 10:00:00+00', 'count', 'Watch', '{"qty": "a lot"}'),
  (auth.uid(), 'step_count', '2025-01-01', '2025-01-01 09:00:00+00', 'count', 'Watch', '{"qty": 99999}'), ('00000000-0000-0000-0000-000000000002', 'step_count', '2024-01-02', '2024-01-02 09:00:00+00', 'count', 'Watch', '{"qty": 50000}'),
  (auth.uid(), 'walking_running_distance', '2024-01-01', '2024-01-01 09:00:00+00', 'km', 'Watch', '{"qty": 4.2}'), (auth.uid(), 'walking_running_distance', '2024-07-01', '2024-07-01 09:00:00+00', 'km', 'Watch', '{"qty": 3.1}'),
  -- A night sent whole and again in part; the next one in two blocks; one entered by hand over the Watch's.
  (auth.uid(), 'sleep_analysis', '2024-02-01', '2024-02-01 07:00:00+00', 'hr', 'Watch', '{"totalSleep": 7, "sleepStart": "2024-01-31 23:30:00 +0100", "sleepEnd": "2024-02-01 07:00:00 +0100"}'),
  (auth.uid(), 'sleep_analysis', '2024-02-01', '2024-02-01 06:00:00+00', 'hr', 'Watch', '{"totalSleep": 3, "sleepStart": "2024-02-01 03:00:00 +0100", "sleepEnd": "2024-02-01 07:00:00 +0100"}'),
  (auth.uid(), 'sleep_analysis', '2024-02-02', '2024-02-02 03:00:00+00', 'hr', 'Watch', '{"totalSleep": 4, "sleepStart": "2024-02-01 23:00:00 +0100", "sleepEnd": "2024-02-02 03:20:00 +0100"}'),
  (auth.uid(), 'sleep_analysis', '2024-02-02', '2024-02-02 07:00:00+00', 'hr', 'Watch', '{"totalSleep": 4, "sleepStart": "2024-02-02 03:15:00 +0100", "sleepEnd": "2024-02-02 07:40:00 +0100"}'),
  (auth.uid(), 'sleep_analysis', '2024-02-03', '2024-02-03 07:00:00+00', 'hr', 'Watch', '{"totalSleep": 1, "sleepStart": "2024-02-02 23:00:00 +0100", "sleepEnd": "2024-02-03 00:10:00 +0100"}'),
  (auth.uid(), 'sleep_analysis', '2024-02-03', '2024-02-03 08:00:00+00', 'hr', 'manual', '{"value": "Asleep", "qty": 6}'),
  -- The scale beats Hevy's copy of the same morning; pounds are no weight in kg.
  (auth.uid(), 'weight_body_mass', '2024-01-05', '2024-01-05 07:00:00+00', 'kg', 'Scale App', '{"qty": 82.4}'), (auth.uid(), 'weight_body_mass', '2024-01-05', '2024-01-05 09:00:00+00', 'kg', 'Hevy', '{"qty": 83}'),
  (auth.uid(), 'weight_body_mass', '2024-11-20', '2024-11-20 07:00:00+00', 'kg', 'Scale App', '{"qty": 80.4}'), (auth.uid(), 'weight_body_mass', '2024-12-30', '2024-12-30 07:00:00+00', 'kg', 'Scale App', '{"qty": 812}');
insert into public.day_targets (user_id, goal_weight_kg) values (auth.uid(), 78);
insert into public.goals (year, kind, target, sort_order) values (2024, 'books', 12, 1), (2024, 'reading', 100, 2), (2024, 'workouts', 150, 3), (2024, 'steps', 8000, 4), (2024, 'distance', 1000, 5), (2024, 'sleep', 7.5, 6), (2024, 'weight', null, 7), (2024, 'films', 50, 8);
insert into public.goals (year, kind, title, target, tally, sort_order) values (2024, 'own', 'Try 20 new recipes', 20, 3, 0);
set local session_replication_role = origin;
set local role authenticated;

select public.t_ok((select array_agg(kind order by n) = array['own', 'books', 'reading', 'workouts', 'steps', 'distance', 'sleep', 'weight', 'films'] from (select kind, row_number() over () n from public.goals_progress(2024)) x), 'a year''s goals in the owner''s order');
select public.t_ok(public.t_value(2024, 'books') = 2, 'books: from midnight to midnight on Oslo''s clock, no news issue');
select public.t_ok(public.t_value(2024, 'reading') = 1.5, 'hours read: 60 pages of 90 seconds');
select public.t_ok(public.t_value(2024, 'workouts') = 2, 'workouts by the day they were done, never the day they were logged');
select public.t_ok(public.t_value(2024, 'steps') = 2000 and (select days = 2 from public.goals_progress(2024) where kind = 'steps'), 'steps: the closed hour counts once, a day without the Watch is no zero');
select public.t_ok(public.t_value(2024, 'distance') = 7.3, 'kilometres on foot add up');
select public.t_ok(public.t_value(2024, 'sleep') = 7 and (select days = 3 from public.goals_progress(2024) where kind = 'sleep'), 'sleep: a night sent again counts once, two blocks add up, a manual night wins');
select public.t_ok((select target = 78 and start_value = 82.4 and start_day = '2024-01-05' and value = 80.4 and latest_day = '2024-11-20' from public.goals_progress(2024) where kind = 'weight'), 'weight: Health''s goal weight, from the year''s first weigh-in to its latest');
select public.t_ok(public.t_value(2024, 'films') = 0 and public.t_value(2024, 'own') = 3, 'nothing watched is 0; an own goal stands at its tally');
select public.t_ok((select count(*) = 0 from public.goals_progress(2025)), 'a year without goals is empty');
select public.t_ok(public.t_err('select public.goals_progress(2019)') = '22023' and public.t_err('select public.goals_progress(null)') = '22023' and public.t_err('select public.goals_progress(99999999)') = '22023', 'a year outside 2020 to 2100 is refused');
-- On the phone's own clock: the year is New York's there, so the two books of Oslo's first and last minutes swap places.
select set_config('request.headers', '{"x-time-zone":"America/New_York"}', true);
select public.t_ok(public.t_value(2024, 'books') = 2 and (select count(*) = 1 from public.books where title = 'After' and finished_at < '2025-01-01 05:00+00'), 'days follow the phone''s zone: "In" is last year''s there, "After" this one''s');
select set_config('request.headers', '{"x-time-zone":"Nowhere/Land''; drop table goals"}', true);
select public.t_ok(public.t_value(2024, 'books') = 2 and public.t_value(2024, 'reading') = 1.5, 'an unknown zone is Oslo');
select set_config('request.headers', '', true);
reset role;
update public.books set finished_at = '2024-12-31 22:59+00' where title = 'In';
select public.t_ok((select count(*) from public.goals_progress(2024)) = 9, 'run as the superuser it is still the caller''s own rows');

-- ═══ 4. The year that hasn't begun, and the running one ════════════════════
set local role authenticated;
insert into public.goals (year, kind, target) select extract(year from now() at time zone 'Europe/Oslo')::int + 1, k, 200 from unnest(array['books', 'steps', 'workouts']) k;
insert into public.goals (year, kind) select extract(year from now() at time zone 'Europe/Oslo')::int + 1, 'weight';
select public.t_ok((select count(*) = 4 and count(value) = 2 and max(value) = 0 from public.goals_progress(extract(year from now() at time zone 'Europe/Oslo')::int + 1)), 'next year: counts stand at 0, averages and a weight have nothing yet');
delete from public.goals where year <> 2024;
reset role;
set local session_replication_role = replica;
insert into public.health_metrics (user_id, metric_name, date, recorded_at, unit, source, value)
  select auth.uid(), 'step_count', d, d::timestamp at time zone 'Europe/Oslo' + interval '30 minutes', 'count', 'Watch', jsonb_build_object('qty', q) from (values ((now() at time zone 'Europe/Oslo')::date, 10)) v(d, q);
insert into public.goals (year, kind, target) values (extract(year from now() at time zone 'Europe/Oslo')::int, 'steps', 8000);
set local session_replication_role = origin;
set local role authenticated;
select public.t_ok(public.t_value(extract(year from now() at time zone 'Europe/Oslo')::int, 'steps') is not distinct from (case when to_char(now() at time zone 'Europe/Oslo', 'MM-DD') = '01-01' then 10 end)::numeric,
  'today is still going on: it stays out of the steps'' average (but on 1 January it is all there is)');

-- ═══ 5. + and One less, the order ══════════════════════════════════════════
select public.t_ok((select public.goal_count(id, 1) from public.goals where kind = 'own') = 4 and (select public.goal_count(id, -1) from public.goals where kind = 'own') = 3, 'one more, one less, from what is stored');
update public.goals set tally = 0 where kind = 'own';
select public.t_ok((select public.goal_count(id, -1) from public.goals where kind = 'own') = 0, 'never below 0');
select public.t_ok((select public.goal_count(id, 1) from public.goals where kind = 'books') is null and public.goal_count(gen_random_uuid(), 1) is null, 'only an own goal is counted by hand; one that is gone answers nothing');
select public.t_ok(public.t_err('select public.goal_count(gen_random_uuid(), 5)') = '22023' and public.t_err('select public.goal_count(gen_random_uuid(), null)') = '22023', 'one at a time');
do $$ begin perform public.goals_save_order((select array_agg(id order by kind) from public.goals where year = 2024)); end $$;
select public.t_ok((select array_agg(kind order by n) = (select array_agg(k order by k) from unnest(array['own', 'books', 'reading', 'workouts', 'steps', 'distance', 'sleep', 'weight', 'films']) k) from (select kind, row_number() over () n from public.goals_progress(2024)) x), 'a new order in one call');
select public.t_ok(public.t_err('select public.goals_save_order(null)') = '22023' and public.t_err('select public.goals_save_order(array_fill(gen_random_uuid(), array[201]))') = '22023', 'an order of at most 200');

-- ═══ 6. Undo ═══════════════════════════════════════════════════════════════
create temp table t_gone as select public.app_delete_rows('goals', (select array_agg(id::text) from public.goals where kind = 'own')) as snapshot;
select public.t_ok(not exists (select 1 from public.goals where kind = 'own'), 'deleted');
do $$ begin perform public.app_restore_rows(snapshot, '{}') from t_gone; end $$;
select public.t_ok((select title = 'Try 20 new recipes' and target = 20 from public.goals where kind = 'own'), 'Undo puts the same goal back');

-- ═══ 7. Another account, the owner lock, anon ══════════════════════════════
select public.t_as(2);
select public.t_ok((select count(*) = 0 from public.goals) and (select count(*) = 0 from public.goals_progress(2024)), 'another account sees none of the owner''s goals');
select public.t_ok(public.t_err($$insert into public.goals (user_id, year, kind, target) values ('00000000-0000-0000-0000-000000000001', 2030, 'books', 1)$$) = '42501', 'nor writes in the owner''s name');
insert into public.goals (year, kind, target) values (2024, 'books', 5), (2024, 'steps', 8000);
select public.t_ok(public.t_value(2024, 'books') = 1 and public.t_value(2024, 'steps') = 50000, 'its own goals count its own rows');
reset role;
create temp table t_owner as select id, sort_order, tally from public.goals where user_id = '00000000-0000-0000-0000-000000000001';
grant select on t_owner to authenticated;
set local role authenticated;
do $$ begin perform public.goals_save_order((select array_agg(id order by sort_order desc) from t_owner)); perform public.goal_count(id, 1) from t_owner; end $$;
reset role;
select public.t_ok((select bool_and(g.sort_order = o.sort_order and g.tally = o.tally) from t_owner o join public.goals g on g.id = o.id), 'its order and its + never reach the owner''s goals');
select public.t_as(3);
set local role authenticated;
select public.t_ok((select count(*) = 0 from public.goals) and public.t_goal('{}') = '42501', 'an account the owner lock doesn''t let in reads and writes nothing');
reset role;
set local role anon;
select public.t_ok(public.t_err('select count(*) from public.goals') = '42501' and public.t_err('select public.goals_progress(2024)') = '42501' and public.t_err('select public.goal_count(gen_random_uuid(), 1)') = '42501', 'anon can''t read, ask or count');
reset role;
delete from auth.users where id = '00000000-0000-0000-0000-000000000002';
select public.t_ok(not exists (select 1 from public.goals where user_id = '00000000-0000-0000-0000-000000000002'), 'deleting an account takes its goals with it');
