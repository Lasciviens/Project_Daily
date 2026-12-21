-- Migration 240's scenarios (ES-DE sync v2), after base.sql, the real 089 and 093, seed.sql and 240 twice.
-- Setup and the catalogue checks run as the superuser; the esde-sync function's writes run as service_role (it skips
-- row level security, like Supabase's), the app's as `authenticated` under row level security and the owner lock.
-- Each `ok` raises on a mismatch.
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
grant execute on function public.t_ok(boolean, text) to anon, authenticated, service_role;

-- One run row: a valid row with `p`'s keys replacing its values.
create or replace function public.t_run_insert(p jsonb) returns void language plpgsql as $$
begin
  insert into public.esde_sync_runs (user_id, started_at, finished_at, trigger, status, games_on_card, created, updated,
                                     queue_games, failures_since_last_ok, error, health, script_version)
  select r.user_id, r.started_at, r.finished_at, r.trigger, r.status, r.games_on_card, r.created, r.updated,
         r.queue_games, r.failures_since_last_ok, r.error, r.health, r.script_version
  from jsonb_populate_record(null::public.esde_sync_runs, jsonb_build_object(
    'user_id', '00000000-0000-0000-0000-000000000001', 'started_at', '2026-12-21T22:00:00Z', 'finished_at', '2026-12-21T22:00:40Z',
    'trigger', 'sleep', 'status', 'ok', 'games_on_card', 1200, 'created', 1, 'updated', 3, 'queue_games', 12,
    'failures_since_last_ok', 0, 'error', null, 'health', '{"no_cover": 4}'::jsonb, 'script_version', '2.0.0') || p) r;
end $$;
create or replace function public.t_run_refused(p jsonb, msg text) returns void language plpgsql as $$
begin
  perform public.t_run_insert(p);
  perform public.t_ok(false, msg);
exception when check_violation or not_null_violation then
  perform public.t_ok(true, msg);
end $$;
grant execute on function public.t_run_insert(jsonb) to authenticated, service_role;
grant execute on function public.t_run_refused(jsonb, text) to service_role;

-- 139 put the owner lock on every table that existed then, the game tables among them.
select public.owner_lock_apply('public.games');
select public.owner_lock_apply('public.game_platforms');

-- ── 1. What 240 made (after two runs) ─────────────────────────────────────────
select t_ok((select count(*) from information_schema.columns where table_schema = 'public' and table_name in ('games', 'game_platforms')
              and column_name = 'esde_favorite' and data_type = 'boolean' and is_nullable = 'YES' and column_default is null) = 2,
            'S1 esde_favorite: a nullable boolean with no default on games and game_platforms');
select t_ok((select count(*) from public.game_platforms where esde_favorite is not null) = 0
            and (select count(*) from public.games where esde_favorite is not null) = 0, 'S1 existing rows stay unreported (null)');
select t_ok((select count(*) from public.esde_play_baseline) = 4, 'S1 the baseline is seeded once for each ES-DE variant (none for one without a path)');
select t_ok(exists (select 1 from public.esde_play_baseline b join public.game_platforms gp on gp.id = b.platform_id
                     where gp.id = 'b0000000-0000-4000-8000-000000000001' and b.playtime_seconds = 600 and b.playcount = 2
                       and b.synced_at = gp.synced_at and b.user_id = gp.user_id),
            'S1 a seeded baseline holds the RP6 sync''s figures, account and time');
select t_ok(exists (select 1 from public.esde_play_baseline where platform_id = 'b0000000-0000-4000-8000-000000000002'
                     and playtime_seconds = 0 and playcount = 0), 'S1 a never-played variant is seeded at 0, not null');
select t_ok(not exists (select 1 from information_schema.columns where table_name = 'game_play_sessions' and column_name = 'game_id')
            and exists (select 1 from information_schema.columns where table_name = 'game_play_sessions' and column_name = 'platform_id' and is_nullable = 'YES'),
            'S1 a session points at its variant only (no game_id; platform_id may become null)');
select t_ok((select confdeltype from pg_constraint where conrelid = 'public.game_play_sessions'::regclass and contype = 'f'
              and confrelid = 'public.game_platforms'::regclass) = 'n', 'S1 deleting a variant sets its sessions'' link to null');
select t_ok((select confdeltype from pg_constraint where conrelid = 'public.esde_play_baseline'::regclass and contype = 'f'
              and confrelid = 'public.game_platforms'::regclass) = 'c', 'S1 deleting a variant deletes its baseline');
select t_ok((select bool_and(relrowsecurity) from pg_class where oid in ('public.esde_play_baseline'::regclass,
              'public.game_play_sessions'::regclass, 'public.esde_sync_runs'::regclass)), 'S1 row level security is on for the three tables');
select t_ok((select count(*) from pg_policies where tablename = 'esde_play_baseline') = 1
            and exists (select 1 from pg_policies where tablename = 'esde_play_baseline' and policyname = 'app_owner_lock'),
            'S1 esde_play_baseline: the owner lock and no browser policy');
select t_ok((select count(*) from pg_policies where tablename = 'game_play_sessions') = 3
            and exists (select 1 from pg_policies where tablename = 'game_play_sessions' and cmd = 'SELECT' and permissive = 'PERMISSIVE'
                         and qual ilike '%( SELECT auth.uid()%')
            and exists (select 1 from pg_policies where tablename = 'game_play_sessions' and cmd = 'UPDATE' and permissive = 'PERMISSIVE'
                         and qual ilike '%( SELECT auth.uid()%' and with_check ilike '%( SELECT auth.uid()%')
            and exists (select 1 from pg_policies where tablename = 'game_play_sessions' and policyname = 'app_owner_lock' and permissive = 'RESTRICTIVE'),
            'S1 game_play_sessions: select-own and update-own (the relink) policies and the owner lock, and a second run added none');
select t_ok((select count(*) from pg_policies where tablename = 'esde_sync_runs') = 2
            and exists (select 1 from pg_policies where tablename = 'esde_sync_runs' and cmd = 'SELECT' and permissive = 'PERMISSIVE'
                         and qual ilike '%( SELECT auth.uid()%')
            and exists (select 1 from pg_policies where tablename = 'esde_sync_runs' and policyname = 'app_owner_lock' and permissive = 'RESTRICTIVE'),
            'S1 esde_sync_runs: one select-own policy and the owner lock, and a second run added none');
select t_ok(has_table_privilege('authenticated', 'public.game_play_sessions', 'SELECT')
            and has_table_privilege('authenticated', 'public.esde_sync_runs', 'SELECT'), 'S1 the app may read sessions and runs');
select t_ok(not has_table_privilege('authenticated', 'public.esde_play_baseline', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE'),
            'S1 the app may not even read the baseline');
select t_ok(not has_table_privilege('authenticated', 'public.game_play_sessions', 'INSERT, DELETE, TRUNCATE')
            and has_table_privilege('authenticated', 'public.game_play_sessions', 'UPDATE')
            and not has_table_privilege('authenticated', 'public.esde_sync_runs', 'INSERT, UPDATE, DELETE, TRUNCATE'),
            'S1 the app may not insert or delete sessions, may update them only under the guard, and may not write runs');
select t_ok(not has_table_privilege('anon', 'public.game_play_sessions', 'SELECT, INSERT, UPDATE, DELETE')
            and not has_table_privilege('anon', 'public.esde_sync_runs', 'SELECT, INSERT, UPDATE, DELETE')
            and not has_table_privilege('anon', 'public.esde_play_baseline', 'SELECT, INSERT, UPDATE, DELETE'), 'S1 a signed-out caller gets nothing');
select t_ok(has_table_privilege('service_role', 'public.esde_play_baseline', 'SELECT') and has_table_privilege('service_role', 'public.esde_play_baseline', 'UPDATE')
            and has_table_privilege('service_role', 'public.game_play_sessions', 'INSERT')
            and has_table_privilege('service_role', 'public.esde_sync_runs', 'INSERT') and has_table_privilege('service_role', 'public.esde_sync_runs', 'DELETE'),
            'S1 the service role (esde-sync and its triggers) reads and writes');
select t_ok(not exists (select 1 from pg_trigger where tgrelid in ('public.esde_play_baseline'::regclass, 'public.game_play_sessions'::regclass,
              'public.esde_sync_runs'::regclass) and not tgisinternal and tgname <> 'trg_game_play_sessions_guard')
            and (select count(*) from pg_trigger where tgrelid = 'public.game_play_sessions'::regclass and tgname = 'trg_game_play_sessions_guard') = 1,
            'S1 no audit trigger on the three new tables; the session guard once after two runs');
select t_ok((select not p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p where p.oid = 'public.game_play_sessions_guard()'::regprocedure)
            and not has_function_privilege('authenticated', 'public.game_play_sessions_guard()', 'execute'),
            'S1 the guard is SECURITY INVOKER with an empty search_path and not callable by the browser');
select t_ok((select count(*) from pg_trigger where tgrelid = 'public.game_platforms'::regclass
              and tgname in ('trg_game_platforms_play_session', 'trg_game_platforms_play_baseline')) = 2,
            'S1 the two triggers are on game_platforms once each after two runs');
select t_ok((select bool_and(not p.prosecdef and p.proconfig @> array['search_path=""']) from pg_proc p
              where p.oid in ('public.game_platforms_play_session()'::regprocedure, 'public.game_platforms_play_baseline()'::regprocedure)),
            'S1 both trigger functions are SECURITY INVOKER with an empty search_path');
select t_ok(not has_function_privilege('authenticated', 'public.game_platforms_play_session()', 'execute')
            and not has_function_privilege('authenticated', 'public.game_platforms_play_baseline()', 'execute'),
            'S1 the browser cannot call the trigger functions');
select t_ok(exists (select 1 from pg_indexes where indexname = 'idx_game_play_sessions_user_ended')
            and exists (select 1 from pg_indexes where indexname = 'idx_game_play_sessions_platform')
            and exists (select 1 from pg_indexes where indexname = 'idx_esde_sync_runs_user_finished')
            and exists (select 1 from pg_indexes where indexname = 'idx_esde_sync_runs_user_created'), 'S1 the four indexes exist');

-- ── 2. The service role's sync records the increase over its baseline ────────
set role service_role;
do $$
declare
  p1 constant uuid := 'b0000000-0000-4000-8000-000000000001';
  p2 constant uuid := 'b0000000-0000-4000-8000-000000000002';
  p3 constant uuid := 'b0000000-0000-4000-8000-000000000003';
  n int;
begin
  update public.game_platforms set esde_playcount = 3, esde_playtime_seconds = 1800, esde_last_played = '2026-12-02T21:00:00Z', synced_at = now()
   where id = p1;
  perform t_ok((select count(*) from public.game_play_sessions where platform_id = p1) = 1,
               'S2 the Odin''s first sync records the play since the RP6 sync (the seeded baseline)');
  perform t_ok(exists (select 1 from public.game_play_sessions where platform_id = p1 and seconds = 1200 and launches = 1
                        and ended_at = '2026-12-02T21:00:00Z' and user_id = '00000000-0000-0000-0000-000000000001' and source = 'esde'),
               'S2 it holds the deltas (1200 s, 1 launch), ends at the last-played time, with the variant and its account');
  perform t_ok(exists (select 1 from public.esde_play_baseline where platform_id = p1 and playtime_seconds = 1800 and playcount = 3 and synced_at = now()),
               'S2 and the baseline moves to what the sync sent');

  update public.game_platforms set esde_playcount = 3, esde_playtime_seconds = 1800, esde_last_played = '2026-12-02T21:00:00Z', synced_at = now()
   where id = p1;
  perform t_ok((select count(*) from public.game_play_sessions where platform_id = p1) = 1, 'S2 an identical re-sent batch records nothing');

  update public.game_platforms set esde_playcount = 2, esde_playtime_seconds = 1000 where id = p1;
  perform t_ok((select count(*) from public.game_play_sessions where platform_id = p1) = 1, 'S2 a decrease records nothing');
  perform t_ok(exists (select 1 from public.esde_play_baseline where platform_id = p1 and playtime_seconds = 1000 and playcount = 2),
               'S2 the baseline follows a decrease down');
  update public.game_platforms set esde_playcount = 3, esde_playtime_seconds = 1500 where id = p1;
  perform t_ok(exists (select 1 from public.game_play_sessions where platform_id = p1 and seconds = 500 and launches = 1),
               'S2 after a decrease the next increase counts from the lower value');

  update public.game_platforms set esde_playcount = 4 where id = p1;
  perform t_ok(exists (select 1 from public.game_play_sessions where platform_id = p1 and seconds = 0 and launches = 1),
               'S2 a launch with no play time is recorded with 0 seconds');

  update public.game_platforms set esde_playtime_seconds = 1600, esde_last_played = null where id = p1;
  perform t_ok(exists (select 1 from public.game_play_sessions where platform_id = p1 and seconds = 100 and launches = 0 and ended_at = now()),
               'S2 with no last-played time the session ends now');
  update public.game_platforms set esde_playtime_seconds = 1700, esde_last_played = now() + interval '30 days' where id = p1;
  perform t_ok(exists (select 1 from public.game_play_sessions where platform_id = p1 and seconds = 100 and launches = 0 and ended_at = now())
               and not exists (select 1 from public.game_play_sessions where ended_at > now()),
               'S2 a last-played time in the future ends the session now, never later');

  -- The baseline was taken in this transaction (now()), so the clock allows an hour of slack and no more.
  update public.game_platforms set esde_playtime_seconds = 1700 + 7200 where id = p1;
  perform t_ok(exists (select 1 from public.game_play_sessions where platform_id = p1 and seconds = 3600 and launches = 0),
               'S2 a session is capped at the time since the baseline plus an hour');
  perform t_ok(exists (select 1 from public.esde_play_baseline where platform_id = p1 and playtime_seconds = 8900),
               'S2 and the baseline still takes the figure the sync sent');

  update public.game_platforms set esde_playcount = null, esde_playtime_seconds = 8900 where id = p1;
  perform t_ok(exists (select 1 from public.esde_play_baseline where platform_id = p1 and playcount = 4),
               'S2 a figure the sync did not send keeps its baseline');
  update public.game_platforms set esde_playcount = 4 where id = p1;

  select count(*) into n from public.game_play_sessions;
  update public.game_platforms set esde_playtime_seconds = 100 + 900000 where id = p3;
  perform t_ok((select count(*) from public.game_play_sessions) = n
               and (select esde_playtime_seconds from public.game_platforms where id = p3) = 900100,
               'S2 a jump over 240 hours (with the clock allowing it) records nothing and never fails the sync''s update');
  update public.game_platforms set esde_playcount = 4 + 200000 where id = p1;
  perform t_ok((select count(*) from public.game_play_sessions) = n, 'S2 a jump over 100,000 launches records nothing');
  update public.game_platforms set esde_playcount = 4 where id = p1;

  update public.game_platforms set system = 'Mega Drive', esde_favorite = true where id = p1;
  perform t_ok((select count(*) from public.game_play_sessions) = n, 'S2 an update of other columns records nothing');
  perform t_ok((select esde_favorite from public.game_platforms where id = p1), 'S2 the service role writes esde_favorite');

  update public.game_platforms set esde_playcount = 1, esde_playtime_seconds = 1800 where id = p2;
  perform t_ok(exists (select 1 from public.game_play_sessions where platform_id = p2 and seconds = 1800 and launches = 1),
               'S2 the first play of a game the RP6 never played is recorded (seeded at 0)');

  -- A game the sync creates (the function inserts games, then game_platforms, as the service role).
  insert into public.games (id, user_id, title) values
    ('a0000000-0000-4000-8000-000000000006', '00000000-0000-0000-0000-000000000001', 'Kirby''s Dream Land'),
    ('a0000000-0000-4000-8000-000000000007', '00000000-0000-0000-0000-000000000001', 'Metroid II');
  insert into public.game_platforms (id, user_id, game_id, system, esde_system, esde_path, esde_playcount, esde_playtime_seconds) values
    ('b0000000-0000-4000-8000-000000000006', '00000000-0000-0000-0000-000000000001', 'a0000000-0000-4000-8000-000000000006', 'gb', 'gb', './Kirby.gb', null, null),
    ('b0000000-0000-4000-8000-000000000007', '00000000-0000-0000-0000-000000000001', 'a0000000-0000-4000-8000-000000000007', 'gb', 'gb', './Metroid II.gb', 5, 7200),
    ('b0000000-0000-4000-8000-000000000008', '00000000-0000-0000-0000-000000000001', 'a0000000-0000-4000-8000-000000000007', 'PC', null, null, null, null);
  perform t_ok(exists (select 1 from public.esde_play_baseline where platform_id = 'b0000000-0000-4000-8000-000000000006' and playtime_seconds = 0 and playcount = 0)
               and exists (select 1 from public.esde_play_baseline where platform_id = 'b0000000-0000-4000-8000-000000000007' and playtime_seconds = 7200 and playcount = 5)
               and not exists (select 1 from public.esde_play_baseline where platform_id = 'b0000000-0000-4000-8000-000000000008'),
               'S2 a variant the sync creates gets its baseline (missing figures as 0); one without an ES-DE path gets none');
  perform t_ok(not exists (select 1 from public.game_play_sessions where platform_id in ('b0000000-0000-4000-8000-000000000006', 'b0000000-0000-4000-8000-000000000007')),
               'S2 creating a game records no session, whatever it was played before');
  update public.game_platforms set esde_playcount = 1, esde_playtime_seconds = 1800 where id = 'b0000000-0000-4000-8000-000000000006';
  perform t_ok((select count(*) from public.game_play_sessions where platform_id = 'b0000000-0000-4000-8000-000000000006' and seconds = 1800 and launches = 1) = 1,
               'S2 a never-played game the sync created: its first synced play is one session');

  -- Accounts 2 and 3 get one session each, for the reading checks below.
  update public.game_platforms set esde_playcount = 2, esde_playtime_seconds = 900100 + 300 where id = p3;
  update public.game_platforms set esde_playcount = 2, esde_playtime_seconds = 120 where id = 'b0000000-0000-4000-8000-000000000004';
  perform t_ok((select count(*) from public.game_play_sessions where user_id = '00000000-0000-0000-0000-000000000002') = 1
               and (select count(*) from public.game_play_sessions where user_id = '00000000-0000-0000-0000-000000000003') = 1,
               'S2 each account''s session carries that account');
end $$;
reset role;

-- ── 3. Nobody else's write records a session or moves the baseline ─────────────
select set_config('test.uid', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
declare n int;
begin
  select count(*) into n from public.game_play_sessions;
  update public.game_platforms set esde_playcount = esde_playcount + 1, esde_playtime_seconds = esde_playtime_seconds + 600
   where id = 'b0000000-0000-4000-8000-000000000001';
  perform t_ok(found, 'S3 the owner may edit the play figures (089''s policy)');
  perform t_ok((select count(*) from public.game_play_sessions) = n, 'S3 none when an authenticated user raises the figures');
  -- Activity's Undo writes older figures back, as the owner.
  update public.game_platforms set esde_playcount = 0, esde_playtime_seconds = 0 where id = 'b0000000-0000-4000-8000-000000000001';
  perform t_ok((select count(*) from public.game_play_sessions) = n, 'S3 none when an Undo-like restore writes older figures back');
end $$;
reset role;
select t_ok(exists (select 1 from public.esde_play_baseline where platform_id = 'b0000000-0000-4000-8000-000000000001'
                     and playtime_seconds = 8900 and playcount = 4), 'S3 the owner''s edits did not move the baseline');
do $$
declare n int;
begin
  select count(*) into n from public.game_play_sessions;
  update public.game_platforms set esde_playcount = 9, esde_playtime_seconds = 99999 where id = 'b0000000-0000-4000-8000-000000000001';
  perform t_ok((select count(*) from public.game_play_sessions) = n
               and exists (select 1 from public.esde_play_baseline where platform_id = 'b0000000-0000-4000-8000-000000000001' and playtime_seconds = 8900),
               'S3 none, and no baseline move, for any other role (the SQL editor''s superuser): an allow-list of one');
end $$;
set role service_role;
do $$
declare n int;
begin
  select count(*) into n from public.game_play_sessions;
  -- The device's real figures, unchanged since its last sync, after the owner's edit and the Undo above.
  update public.game_platforms set esde_playcount = 4, esde_playtime_seconds = 8900 where id = 'b0000000-0000-4000-8000-000000000001';
  perform t_ok((select count(*) from public.game_play_sessions) = n, 'S3 the next sync after a browser edit and an Undo records no fake session');
  update public.game_platforms set esde_playcount = 5, esde_playtime_seconds = 8900 + 600 where id = 'b0000000-0000-4000-8000-000000000001';
  perform t_ok(exists (select 1 from public.game_play_sessions where platform_id = 'b0000000-0000-4000-8000-000000000001' and seconds = 600 and launches = 1)
               and (select count(*) from public.game_play_sessions) = n + 1, 'S3 and real play after it is counted once');
end $$;
reset role;
-- The browser raises one figure; the next sync sends only the other (ES-DE often writes no <playtime>).
select set_config('test.uid', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
update public.game_platforms set esde_playtime_seconds = 9500 + 5000 where id = 'b0000000-0000-4000-8000-000000000001';
reset role;
set role service_role;
do $$
declare n int;
begin
  select count(*) into n from public.game_play_sessions;
  update public.game_platforms set esde_playcount = 6 where id = 'b0000000-0000-4000-8000-000000000001';
  perform t_ok((select count(*) from public.game_play_sessions) = n + 1
               and exists (select 1 from public.game_play_sessions where platform_id = 'b0000000-0000-4000-8000-000000000001' and seconds = 0 and launches = 1)
               and not exists (select 1 from public.game_play_sessions where seconds = 5000),
               'S3 a figure the browser raised and the sync did not send makes no fake session');
  perform t_ok(exists (select 1 from public.esde_play_baseline where platform_id = 'b0000000-0000-4000-8000-000000000001' and playtime_seconds = 9500 and playcount = 6),
               'S3 and that figure keeps its baseline');
end $$;
reset role;
-- A variant Undo put back: the owner deletes it and the restore inserts it again, both as `authenticated`.
select set_config('test.uid', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
delete from public.game_platforms where id = 'b0000000-0000-4000-8000-000000000006';
insert into public.game_platforms (id, user_id, game_id, system, esde_system, esde_path, esde_playcount, esde_playtime_seconds) values
  ('b0000000-0000-4000-8000-000000000006', '00000000-0000-0000-0000-000000000001', 'a0000000-0000-4000-8000-000000000006', 'gb', 'gb', './Kirby.gb', 1, 1800);
reset role;
select t_ok(not exists (select 1 from public.esde_play_baseline where platform_id = 'b0000000-0000-4000-8000-000000000006'),
            'S3 a variant the browser put back has no baseline');
select t_ok(exists (select 1 from public.game_play_sessions where platform_id is null and seconds = 1800 and launches = 1
                     and user_id = '00000000-0000-0000-0000-000000000001'),
            'S3 its old session was kept through the delete, with no variant');
set role service_role;
do $$
declare n int;
begin
  select count(*) into n from public.game_play_sessions;
  update public.game_platforms set esde_playcount = 2, esde_playtime_seconds = 2400 where id = 'b0000000-0000-4000-8000-000000000006';
  perform t_ok((select count(*) from public.game_play_sessions) = n
               and exists (select 1 from public.esde_play_baseline where platform_id = 'b0000000-0000-4000-8000-000000000006' and playtime_seconds = 2400),
               'S3 its next sync records nothing (history unknown) and starts the baseline');
  update public.game_platforms set esde_playcount = 3, esde_playtime_seconds = 2700 where id = 'b0000000-0000-4000-8000-000000000006';
  perform t_ok(exists (select 1 from public.game_play_sessions where platform_id = 'b0000000-0000-4000-8000-000000000006' and seconds = 300 and launches = 1),
               'S3 and the sync after that records its play again');
end $$;
reset role;

-- ── 4. The runs table refuses what it must ────────────────────────────────────
set role service_role;
do $$
begin
  perform t_run_insert('{}');
  perform t_ok((select count(*) from public.esde_sync_runs) = 1, 'S4 a valid run is stored');
  perform t_run_insert(jsonb_build_object('trigger', 'manual', 'status', 'failed', 'error', repeat('x', 500), 'health', '{}'::jsonb,
                                          'script_version', repeat('9', 32), 'games_on_card', 1000000, 'failures_since_last_ok', 1000000));
  perform t_ok((select count(*) from public.esde_sync_runs) = 2, 'S4 the bounds themselves pass (500-character error, 32-character version, 1,000,000)');
  perform t_run_insert(jsonb_build_object('user_id', '00000000-0000-0000-0000-000000000002',
                                          'health', jsonb_build_object('notes', repeat('a', 20000))));
  perform t_ok((select count(*) from public.esde_sync_runs) = 3, 'S4 a 20 KB health report passes the table''s loose last-line check');
  perform t_run_insert(jsonb_build_object('user_id', '00000000-0000-0000-0000-000000000003'));
end $$;
select t_run_refused('{"trigger": "cron"}', 'S4 a trigger other than sleep or manual is refused');
select t_run_refused('{"trigger": null}', 'S4 a missing trigger is refused');
select t_run_refused('{"status": "partial"}', 'S4 a status other than ok or failed is refused');
select t_run_refused('{"games_on_card": -1}', 'S4 a negative games_on_card is refused');
select t_run_refused('{"created": 1000001}', 'S4 created over 1,000,000 is refused');
select t_run_refused('{"updated": -1}', 'S4 a negative updated is refused');
select t_run_refused('{"queue_games": 1000001}', 'S4 queue_games over 1,000,000 is refused');
select t_run_refused('{"failures_since_last_ok": -1}', 'S4 a negative failures_since_last_ok is refused');
select t_run_refused('{"games_on_card": null}', 'S4 a null count is refused');
select t_run_refused('{"error": ""}', 'S4 an empty error is refused');
select t_run_refused('{"error": "   "}', 'S4 an error of spaces only is refused');
select t_run_refused(jsonb_build_object('error', repeat('x', 501)), 'S4 an error over 500 characters is refused');
select t_run_refused('{"health": []}', 'S4 a health report that is an array is refused');
select t_run_refused('{"health": "fine"}', 'S4 a health report that is a string is refused');
select t_run_refused('{"health": null}', 'S4 a null health report is refused');
select t_run_refused(jsonb_build_object('health', jsonb_build_object('notes', repeat('a', 40000))), 'S4 a health report over 32 KB is refused');
select t_run_refused('{"script_version": ""}', 'S4 an empty script version is refused');
select t_run_refused('{"script_version": "  "}', 'S4 a script version of spaces only is refused');
select t_run_refused(jsonb_build_object('script_version', repeat('9', 33)), 'S4 a script version over 32 characters is refused');
select t_run_refused('{"script_version": null}', 'S4 a missing script version is refused');
select t_run_refused('{"started_at": null}', 'S4 a missing start time is refused');
select t_run_refused('{"finished_at": null}', 'S4 a missing finish time is refused');
reset role;
select t_ok((select count(*) from public.esde_sync_runs) = 4, 'S4 no refused run was stored');

-- ── 5. The browser writes none of the three tables ────────────────────────────
select set_config('test.uid', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
begin
  begin
    insert into public.game_play_sessions (platform_id, ended_at, seconds, launches)
    values ('b0000000-0000-4000-8000-000000000001', now(), 60, 1);
    perform t_ok(false, 'S5 authenticated cannot insert a session');
  exception when insufficient_privilege then perform t_ok(true, 'S5 authenticated cannot insert a session'); end;
  begin
    perform t_run_insert('{}');
    perform t_ok(false, 'S5 authenticated cannot insert a run');
  exception when insufficient_privilege then perform t_ok(true, 'S5 authenticated cannot insert a run'); end;
  begin
    update public.game_play_sessions set seconds = 1;
    perform t_ok(false, 'S5 the guard refuses a browser change of seconds');
  exception when insufficient_privilege then perform t_ok(true, 'S5 the guard refuses a browser change of seconds'); end;
  begin
    update public.game_play_sessions set ended_at = now() - interval '1 day';
    perform t_ok(false, 'S5 the guard refuses a browser change of ended_at');
  exception when insufficient_privilege then perform t_ok(true, 'S5 the guard refuses a browser change of ended_at'); end;
  begin
    update public.game_play_sessions set launches = launches + 1, platform_id = platform_id;
    perform t_ok(false, 'S5 the guard refuses a change of launches beside the link');
  exception when insufficient_privilege then perform t_ok(true, 'S5 the guard refuses a change of launches beside the link'); end;
  begin
    update public.game_play_sessions set user_id = '00000000-0000-0000-0000-000000000002';
    perform t_ok(false, 'S5 the guard refuses moving a session to another account');
  exception when insufficient_privilege then perform t_ok(true, 'S5 the guard refuses moving a session to another account'); end;
  begin
    update public.game_play_sessions set platform_id = 'b0000000-0000-4000-8000-000000000003';
    perform t_ok(false, 'S5 relinking a session to another account''s variant is refused');
  exception when insufficient_privilege then perform t_ok(true, 'S5 relinking a session to another account''s variant is refused'); end;
  begin
    update public.game_play_sessions set platform_id = 'b0000000-0000-4000-8000-0000000000ff' where platform_id is null;
    perform t_ok(false, 'S5 relinking a session to a variant that does not exist is refused');
  exception when insufficient_privilege then perform t_ok(true, 'S5 relinking a session to a variant that does not exist is refused'); end;
  begin
    update public.esde_sync_runs set status = 'failed';
    perform t_ok(false, 'S5 authenticated cannot change a run');
  exception when insufficient_privilege then perform t_ok(true, 'S5 authenticated cannot change a run'); end;
  begin
    delete from public.game_play_sessions;
    perform t_ok(false, 'S5 authenticated cannot delete a session');
  exception when insufficient_privilege then perform t_ok(true, 'S5 authenticated cannot delete a session'); end;
  begin
    delete from public.esde_sync_runs;
    perform t_ok(false, 'S5 authenticated cannot delete a run');
  exception when insufficient_privilege then perform t_ok(true, 'S5 authenticated cannot delete a run'); end;
  begin
    perform 1 from public.esde_play_baseline;
    perform t_ok(false, 'S5 authenticated cannot read the baseline');
  exception when insufficient_privilege then perform t_ok(true, 'S5 authenticated cannot read the baseline'); end;
  begin
    update public.esde_play_baseline set playtime_seconds = 0;
    perform t_ok(false, 'S5 authenticated cannot lower the baseline');
  exception when insufficient_privilege then perform t_ok(true, 'S5 authenticated cannot lower the baseline'); end;
  begin
    insert into public.esde_play_baseline (platform_id, playtime_seconds, playcount) values ('b0000000-0000-4000-8000-000000000005', 0, 0);
    perform t_ok(false, 'S5 authenticated cannot make a baseline');
  exception when insufficient_privilege then perform t_ok(true, 'S5 authenticated cannot make a baseline'); end;
  -- The one write the guard allows: the link, to one of the account's own variants (what Undo does).
  update public.game_play_sessions set platform_id = 'b0000000-0000-4000-8000-000000000005'
   where platform_id is null and seconds = 1800 and user_id = '00000000-0000-0000-0000-000000000001';
  perform t_ok(found, 'S5 the owner may point a session at one of their own variants');
  update public.game_play_sessions set platform_id = null where platform_id = 'b0000000-0000-4000-8000-000000000005';
  perform t_ok(found, 'S5 or at none');
end $$;
reset role;
set role service_role;
do $$
begin
  update public.game_play_sessions set seconds = seconds where platform_id = 'b0000000-0000-4000-8000-000000000001';
  update public.game_play_sessions set ended_at = ended_at - interval '1 second' where platform_id = 'b0000000-0000-4000-8000-000000000001';
  perform t_ok(found, 'S5 the service role is not held by the guard');
  update public.game_play_sessions set ended_at = ended_at + interval '1 second' where platform_id = 'b0000000-0000-4000-8000-000000000001';
end $$;
reset role;
set role anon;
do $$
begin
  begin
    perform 1 from public.game_play_sessions;
    perform t_ok(false, 'S5 a signed-out caller cannot read sessions');
  exception when insufficient_privilege then perform t_ok(true, 'S5 a signed-out caller cannot read sessions'); end;
  begin
    perform 1 from public.esde_sync_runs;
    perform t_ok(false, 'S5 a signed-out caller cannot read runs');
  exception when insufficient_privilege then perform t_ok(true, 'S5 a signed-out caller cannot read runs'); end;
end $$;
reset role;

-- ── 6. The owner reads their own rows only ────────────────────────────────────
select set_config('test.uid', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
select t_ok((select count(*) from public.game_play_sessions) >= 10
            and not exists (select 1 from public.game_play_sessions where user_id <> '00000000-0000-0000-0000-000000000001'),
            'S6 account 1 reads its own sessions and no one else''s');
select t_ok((select count(*) from public.esde_sync_runs) = 2
            and not exists (select 1 from public.esde_sync_runs where user_id <> '00000000-0000-0000-0000-000000000001'),
            'S6 account 1 reads its own runs and no one else''s');
reset role;
select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
select t_ok((select count(*) from public.game_play_sessions) = 1 and (select count(*) from public.esde_sync_runs) = 1
            and not exists (select 1 from public.game_play_sessions where user_id <> '00000000-0000-0000-0000-000000000002'),
            'S6 account 2 reads its one session and one run');
reset role;
select set_config('test.uid', '00000000-0000-0000-0000-000000000003', false);
set role authenticated;
select t_ok((select count(*) from public.game_play_sessions) = 0 and (select count(*) from public.esde_sync_runs) = 0,
            'S6 an account outside the owner lock reads nothing, not even its own rows');
reset role;
select set_config('test.uid', '', false);

-- ── 7. Delete's Undo (144's app_delete_rows / app_restore_rows, as the owner) relinks the sessions ──────
select set_config('test.uid', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
declare
  p6 constant uuid := 'b0000000-0000-4000-8000-000000000006';
  snap jsonb;
  res  jsonb;
  n    int;
begin
  select count(*) into n from public.game_play_sessions where platform_id = p6;
  perform t_ok(n = 1, 'S7 before: one session points at the variant');
  snap := public.app_delete_rows('games', array['a0000000-0000-4000-8000-000000000006']);
  perform t_ok(snap is not null and not exists (select 1 from public.game_platforms where id = p6), 'S7 the owner deletes the game with its variant');
  perform t_ok((select count(*) from public.game_play_sessions where platform_id = p6) = 0
               and exists (select 1 from public.game_play_sessions where platform_id is null and seconds = 300 and launches = 1),
               'S7 its session is kept, with a null platform_id');
  perform t_ok(exists (select 1 from jsonb_array_elements(snap -> 'links') l where l ->> 'table' = 'game_play_sessions' and l ->> 'col' = 'platform_id')
               and not (snap -> 'hidden') ? 'game_play_sessions',
               'S7 the delete holds the session as a link to put back');
  res := public.app_restore_rows(snap, '{}'::jsonb);
  perform t_ok(exists (select 1 from public.game_platforms where id = p6), 'S7 Undo puts the game and its variant back');
  perform t_ok((select count(*) from public.game_play_sessions where platform_id = p6) = n and (res ->> 'relinked')::int >= 1,
               'S7 and relinks its session');
  perform t_ok(not ((res -> 'skipped') ? 'game_play_sessions') and not ((snap -> 'hidden') ? 'game_play_sessions'),
               'S7 the Undo toast no longer lists game_play_sessions');
  perform t_ok((snap -> 'hidden') ? 'esde_play_baseline',
               'S7 the baseline is not brought back (service role only; documented in 240)');
end $$;
reset role;
select t_ok(not exists (select 1 from public.esde_play_baseline where platform_id = 'b0000000-0000-4000-8000-000000000006'),
            'S7 the variant Undo put back has no baseline');
set role service_role;
do $$
declare n int;
begin
  select count(*) into n from public.game_play_sessions;
  update public.game_platforms set esde_playcount = 4, esde_playtime_seconds = 3000 where id = 'b0000000-0000-4000-8000-000000000006';
  perform t_ok((select count(*) from public.game_play_sessions) = n, 'S7 its next sync records no session for that one interval and starts a new baseline');
end $$;
reset role;

-- ── 8. Deletes and merges keep the play history ───────────────────────────────
-- 131's merge moves the other copy's variants, then deletes that game: the sessions follow their variant.
update public.game_platforms set game_id = 'a0000000-0000-4000-8000-000000000001' where id = 'b0000000-0000-4000-8000-000000000002';
delete from public.games where id = 'a0000000-0000-4000-8000-000000000002';
select t_ok(exists (select 1 from public.game_play_sessions where platform_id = 'b0000000-0000-4000-8000-000000000002' and seconds = 1800),
            'S8 a merge keeps the merged copy''s sessions on its variant');
select set_config('test.uid', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
delete from public.games where id = 'a0000000-0000-4000-8000-000000000001';
reset role;
select t_ok(not exists (select 1 from public.game_platforms where game_id = 'a0000000-0000-4000-8000-000000000001')
            and not exists (select 1 from public.game_play_sessions where platform_id in ('b0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002'))
            and (select count(*) from public.game_play_sessions where platform_id is null and user_id = '00000000-0000-0000-0000-000000000001') >= 8,
            'S8 the owner deleting a game keeps its sessions, with no variant (set null, whatever the browser''s grants)');
select t_ok(not exists (select 1 from public.esde_play_baseline where platform_id in ('b0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002')),
            'S8 and deletes its variants'' baselines');
select t_ok((select count(*) from public.game_play_sessions where user_id = '00000000-0000-0000-0000-000000000002') = 1,
            'S8 another account''s sessions stay');
delete from auth.users where id = '00000000-0000-0000-0000-000000000003';
select t_ok(not exists (select 1 from public.game_play_sessions where user_id = '00000000-0000-0000-0000-000000000003')
            and not exists (select 1 from public.esde_sync_runs where user_id = '00000000-0000-0000-0000-000000000003')
            and not exists (select 1 from public.esde_play_baseline where user_id = '00000000-0000-0000-0000-000000000003'),
            'S8 deleting an account deletes its sessions, runs and baselines, and nothing aborts it');
