-- Migration 249's scenarios (a short version of a session), run by scripts/verify-db-short-sessions.mjs on a database
-- built from every migration, in one transaction that is rolled back. Account 1 is the owner, 2 a second app account, 3 is
-- outside the owner lock. Routines: LB and UA (the program), SHORT (the one short routine in Hevy). Made-up data only.
\set u1 '00000000-0000-0000-0000-000000000001'
\set u2 '00000000-0000-0000-0000-000000000002'
\set u3 '00000000-0000-0000-0000-000000000003'

-- Supabase's service role reads past row security; another verify script may have made the role without it.
do $$ begin if not (select rolbypassrls from pg_roles where rolname = 'service_role') then alter role service_role bypassrls; end if; end $$;
create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FAIL  %', p_name; end if;
  raise notice 'ok  %', p_name;
end $$;
-- What a statement answers: 'done' or the error's code.
create function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'done';
exception when others then return sqlstate;
end $$;
-- The four Hevy functions' own write (upsertWorkoutToDb): an upsert on the id that names the routine as Hevy has it.
create function pg_temp.hevy_says(p_id text, p_routine text, p_start timestamptz, p_title text default 'Workout', p_user uuid default '00000000-0000-0000-0000-000000000001')
returns void language sql as $$
  insert into public.hevy_workouts (id, user_id, title, routine_id, description, start_time, end_time, hevy_updated_at, hevy_created_at, synced_at)
  values (p_id, p_user, p_title, p_routine, null, p_start, p_start + interval '35 minutes', p_start + interval '1 hour', p_start + interval '1 hour', clock_timestamp())
  on conflict (id) do update set user_id = excluded.user_id, title = excluded.title, routine_id = excluded.routine_id, description = excluded.description,
    start_time = excluded.start_time, end_time = excluded.end_time, hevy_updated_at = excluded.hevy_updated_at, hevy_created_at = excluded.hevy_created_at, synced_at = excluded.synced_at
$$;
create function pg_temp.workout(p_id text) returns text language sql as $$
  select routine_id || case when is_short then ' short' else '' end from public.hevy_workouts where id = p_id
$$;
create function pg_temp.sent(p_source text, p_at timestamptz, p_short text default 'SHORT', p_user uuid default '00000000-0000-0000-0000-000000000001') returns void language sql as $$
  insert into public.training_short_sends (user_id, short_routine_id, source_routine_id, sent_at) values (p_user, p_short, p_source, p_at)
$$;
-- The routine as hevy-api and the syncs store it (upsertRoutineToDb).
create function pg_temp.routine(p_id text, p_title text, p_user uuid default '00000000-0000-0000-0000-000000000001') returns void language sql as $$
  insert into public.hevy_routines (id, user_id, title, hevy_updated_at, hevy_created_at) values (p_id, p_user, p_title, now(), now())
  on conflict (id) do update set user_id = excluded.user_id, title = excluded.title, hevy_updated_at = excluded.hevy_updated_at
$$;
create function pg_temp.plan(p_n int, p_routine text, p_day date) returns void language sql as $$
  insert into public.tasks (id, user_id, title, source_type, hevy_routine_id, due_date)
  values (('97000000-0000-0000-0000-' || lpad(p_n::text, 12, '0'))::uuid, '00000000-0000-0000-0000-000000000001', p_routine, 'training_session', p_routine, p_day)
$$;
create function pg_temp.plan_is(p_n int) returns text language sql as $$
  select status || ' ' || coalesce(hevy_workout_id, '-') from public.tasks where id = ('97000000-0000-0000-0000-' || lpad(p_n::text, 12, '0'))::uuid
$$;

select pg_temp.routine('LB', 'Lower B'), pg_temp.routine('UA', 'Upper A');
insert into public.current_program_routines (user_id, routine_id) values (:'u1', 'LB'), (:'u1', 'UA');

-- ════ 1. The short routine, whoever stores it ═══════════════════════════════════════════════════════════════════════
select pg_temp.routine('SHORT', 'Lower B · short');
select pg_temp.ok((select not is_short from public.hevy_routines where id = 'SHORT'), 'R1 a routine nothing was sent to is an ordinary one');
select pg_temp.sent('LB', '2026-03-02 08:00+00');
select pg_temp.routine('SHORT', 'Lower B · short');
select pg_temp.ok((select is_short from public.hevy_routines where id = 'SHORT'), 'R2 stored after its send: known as the short one');
select pg_temp.routine('SHORT', 'Upper A · short');
select pg_temp.ok((select is_short and title = 'Upper A · short' from public.hevy_routines where id = 'SHORT'), 'R3 Sync stores it again: still the short one');
delete from public.hevy_routines where id = 'SHORT';
select pg_temp.routine('SHORT', 'Lower B · short');
select pg_temp.ok((select is_short from public.hevy_routines where id = 'SHORT'), 'R4 gone here and brought back by Import all: still the short one');
select pg_temp.ok((select count(*) = 2 from public.hevy_routines where user_id = :'u1' and not is_short), 'R5 the real routines are not marked');

-- ════ 2. A short session is its real routine's session ══════════════════════════════════════════════════════════════
select pg_temp.plan(1, 'LB', '2026-03-02');
select pg_temp.plan(2, 'UA', '2026-03-02');
select pg_temp.hevy_says('w1', 'SHORT', '2026-03-02 09:00+00', 'Lower B · short');
select pg_temp.ok(pg_temp.workout('w1') = 'LB short', 'W1 a workout from the short routine is Lower B, and says it was short');
select pg_temp.ok(pg_temp.plan_is(1) = 'done w1' and pg_temp.plan_is(2) = 'open -', 'W2 it closes the planned Lower B, never the other session of that day');
select pg_temp.ok((select completed_at = '2026-03-02 09:35+00' from public.tasks where hevy_workout_id = 'w1'), 'W3 done at the workout''s end, as any session');

-- ════ 3. Written again ══════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.hevy_says('w1', 'SHORT', '2026-03-02 09:00+00', 'Lower B · short');
select pg_temp.ok(pg_temp.workout('w1') = 'LB short' and pg_temp.plan_is(1) = 'done w1', 'A1 the same workout stored again: nothing changes');
select pg_temp.hevy_says('w1', 'SHORT', '2026-03-02 07:30+00', 'Lower B · short');
select pg_temp.ok(pg_temp.workout('w1') = 'LB short', 'A2 its start moved in Hevy to before the send: what was decided stays');
-- Another routine's short session, days later; then Import all writes the old workout once more.
select pg_temp.sent('UA', '2026-03-06 16:00+00');
select pg_temp.hevy_says('w2', 'SHORT', '2026-03-06 17:00+00', 'Upper A · short');
select pg_temp.hevy_says('w1', 'SHORT', '2026-03-02 09:00+00', 'Lower B · short');
select pg_temp.ok(pg_temp.workout('w2') = 'UA short' and pg_temp.workout('w1') = 'LB short', 'A3 the same short routine later held Upper A: each workout keeps its own');
select pg_temp.ok(pg_temp.plan_is(2) = 'done w2', 'A4 …and the second one closes Upper A (late, inside its week)');
-- Import all after the workouts were deleted here: they come back one by one, long after both sends.
update public.tasks set hevy_workout_id = null where hevy_workout_id in ('w1', 'w2');
delete from public.hevy_workouts;
select pg_temp.hevy_says('w2', 'SHORT', '2026-03-06 17:00+00');
select pg_temp.hevy_says('w1', 'SHORT', '2026-03-02 09:00+00');
select pg_temp.ok(pg_temp.workout('w1') = 'LB short' and pg_temp.workout('w2') = 'UA short', 'A5 both stored for the first time long after: the send at or before each start decides');

-- ════ 4. The edges ══════════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.hevy_says('w3', 'SHORT', '2026-03-06 16:00+00');
select pg_temp.ok(pg_temp.workout('w3') = 'UA short', 'E1 started at the very moment of the send: that send');
select pg_temp.hevy_says('w4', 'SHORT', '2026-03-01 10:00+00');
select pg_temp.ok(pg_temp.workout('w4') = 'LB short', 'E2 started before the first send (a start moved back): the first one after it');
insert into public.hevy_workouts (id, user_id, title, routine_id, hevy_updated_at, hevy_created_at) values ('w5', :'u1', 'x', 'SHORT', '2026-03-07', '2026-03-07');
select pg_temp.ok(pg_temp.workout('w5') = 'UA short', 'E3 no start at all: the day Hevy made it');
-- Created again in Hevy after a 404: another id; the old one still explains its own workouts.
select pg_temp.sent('LB', '2026-03-09 08:00+00', 'SHORT2');
select pg_temp.hevy_says('w6', 'SHORT2', '2026-03-09 09:00+00');
select pg_temp.hevy_says('w2', 'SHORT', '2026-03-06 17:00+00');
select pg_temp.ok(pg_temp.workout('w6') = 'LB short' and pg_temp.workout('w2') = 'UA short', 'E4 the short routine made again under another id: both are known');
-- Stored before anything was known of the short routine, then again.
select pg_temp.hevy_says('w7', 'SHORT3', '2026-03-10 09:00+00');
select pg_temp.ok(pg_temp.workout('w7') = 'SHORT3', 'E5 a routine nobody sent is left as Hevy names it');
select pg_temp.sent('LB', '2026-03-10 08:00+00', 'SHORT3');
select pg_temp.hevy_says('w7', 'SHORT3', '2026-03-10 09:00+00');
select pg_temp.ok(pg_temp.workout('w7') = 'LB short', 'E6 …and once its send is known, the next sync puts it right');

-- ════ 5. Ordinary workouts ══════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.plan(3, 'LB', '2026-03-16');
select pg_temp.hevy_says('n1', 'LB', '2026-03-16 09:00+00', 'Lower B');
select pg_temp.hevy_says('n1', 'LB', '2026-03-16 09:00+00', 'Lower B');
select pg_temp.hevy_says('n2', null, '2026-03-17 09:00+00', 'Freestyle');
select pg_temp.ok(pg_temp.workout('n1') = 'LB' and pg_temp.plan_is(3) = 'done n1', 'N1 the full Lower B is not short, and closes its session as before');
select pg_temp.ok((select routine_id is null and not is_short from public.hevy_workouts where id = 'n2'), 'N2 a workout from no routine is left alone');
-- 166/213's look-again writes routine_id = routine_id: a short workout stays what it is and finds a session planned later.
update public.tasks set status = 'cancelled' where hevy_routine_id = 'LB' and hevy_workout_id is null;
select pg_temp.plan(4, 'LB', '2026-03-09');
select public.training_workout_relink('w6');
select pg_temp.ok(pg_temp.workout('w6') = 'LB short' and pg_temp.plan_is(4) = 'done w6', 'N3 the look-again (166) of a short workout finds its real routine''s session');

-- ════ 6. Another account ════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.hevy_says('o1', 'SHORT', '2026-03-06 18:00+00', 'x', :'u2');
select pg_temp.ok(pg_temp.workout('o1') = 'SHORT', 'O1 another account''s workout is never read by this account''s sends');
select pg_temp.routine('SHORT9', 'x', :'u2');
select pg_temp.sent('LB', '2026-03-06 18:00+00', 'SHORT9');
select pg_temp.routine('SHORT9', 'x', :'u2');
select pg_temp.ok((select not is_short from public.hevy_routines where id = 'SHORT9'), 'O2 nor is its routine marked by them');

-- ════ 7. The server (service role) and the browser ══════════════════════════════════════════════════════════════════
grant execute on all functions in schema pg_temp to service_role, authenticated, anon;
set local role service_role;
select pg_temp.sent('LB', '2026-03-20 08:00+00');
select pg_temp.hevy_says('s1', 'SHORT', '2026-03-20 09:00+00');
select pg_temp.routine('SHORT', 'Lower B · short');
select pg_temp.ok(pg_temp.workout('s1') = 'LB short' and (select is_short from public.hevy_routines where id = 'SHORT'), 'S1 the same as the service role, which every Hevy function writes with');
reset role;

select set_config('request.jwt.claim.sub', :'u1', true);
set local role authenticated;
select pg_temp.ok((select count(*) from public.training_short_sends) = 6, 'B1 the browser reads its own sends');
select pg_temp.ok(pg_temp.try($q$insert into public.training_short_sends (short_routine_id, source_routine_id) values ('LB', 'UA')$q$) = '42501'
              and pg_temp.try($q$update public.training_short_sends set source_routine_id = 'UA'$q$) = '42501'
              and pg_temp.try($q$delete from public.training_short_sends$q$) = '42501', 'B2 it writes none: it could otherwise name a routine for the server to write over');
select pg_temp.ok(pg_temp.try($q$update public.hevy_workouts set is_short = false where id = 's1'$q$) = '42501', 'B3 it never changes a stored workout (182)');
insert into public.hevy_workouts (id, user_id, title, routine_id, start_time, hevy_updated_at, hevy_created_at, is_short) values ('b1', :'u1', 'x', 'MADE-UP', now(), now(), now(), true);
select pg_temp.ok(pg_temp.workout('b1') = 'MADE-UP', 'B4 a row it puts in as "short" for a routine that never was: not short');
update public.hevy_routines set is_short = true where id = 'LB';
select pg_temp.ok((select not is_short from public.hevy_routines where id = 'LB'), 'B5 it can''t hide a routine');
update public.hevy_routines set is_short = false where id = 'SHORT';
select pg_temp.ok((select is_short from public.hevy_routines where id = 'SHORT'), 'B6 nor bring the short one into the lists');
-- Check workouts with Hevy: deleted as the caller, and put back by its Undo.
create temp table snap on commit drop as select public.app_delete_rows('hevy_workouts', array['s1', 'w2']) as s;
select pg_temp.ok((select count(*) = 0 from public.hevy_workouts where id in ('s1', 'w2')), 'B7 deleted from the app');
select public.app_restore_rows((select s from snap));
select pg_temp.ok(pg_temp.workout('s1') = 'LB short' and pg_temp.workout('w2') = 'UA short', 'B8 Undo puts them back as the short sessions they were');
reset role;

select set_config('request.jwt.claim.sub', :'u2', true);
set local role authenticated;
select pg_temp.ok((select count(*) from public.training_short_sends) = 0, 'B9 another account reads none of them');
reset role;
select set_config('request.jwt.claim.sub', :'u3', true);
set local role authenticated;
select pg_temp.ok((select count(*) from public.training_short_sends) = 0, 'B10 nor does one outside the owner lock');
reset role;
select set_config('request.jwt.claim.sub', '', true);
set local role anon;
select pg_temp.ok(pg_temp.try('select 1 from public.training_short_sends') = '42501', 'B11 a visitor is refused');
reset role;

-- ════ 8. What the table takes ═══════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok(pg_temp.try($q$select pg_temp.sent('../me', now())$q$) = '23514' and pg_temp.try($q$select pg_temp.sent('LB', now(), 'a b')$q$) = '23514', 'T1 only Hevy''s own ids');
select pg_temp.ok(pg_temp.try($q$select pg_temp.sent('LB', now(), 'LB')$q$) = '23514', 'T2 a routine is never the short version of itself');
delete from auth.users where id = :'u2';
delete from public.app_allowed_users where user_id = :'u1';
delete from auth.users where id = :'u1';
select pg_temp.ok((select count(*) from public.training_short_sends) = 0, 'T3 deleting the account takes them with it');
