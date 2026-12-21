-- Migration 240's scenarios (ES-DE sync v2), after base.sql, the real 089 and 093, and 240 twice.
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

-- Accounts 1 and 2 are allowed, 3 is not. g1/p1 has play figures, g2/p2 has never reported any.
insert into public.games (id, user_id, title) values
  ('a0000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000001', 'Sonic the Hedgehog 3'),
  ('a0000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000001', 'Contra'),
  ('a0000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000002', 'Tetris'),
  ('a0000000-0000-4000-8000-000000000004', '00000000-0000-0000-0000-000000000003', 'Pong');
insert into public.game_platforms (id, user_id, game_id, system, esde_system, esde_path, esde_playcount, esde_playtime_seconds, esde_last_played) values
  ('b0000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000001', 'a0000000-0000-4000-8000-000000000001',
   'genesis', 'genesis', './Sonic 3.md', 2, 600, '2026-12-01T20:00:00Z'),
  ('b0000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000001', 'a0000000-0000-4000-8000-000000000002',
   'nes', 'nes', './Contra.nes', null, null, null),
  ('b0000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000002', 'a0000000-0000-4000-8000-000000000003',
   'gb', 'gb', './Tetris.gb', 1, 100, '2026-12-01T20:00:00Z'),
  ('b0000000-0000-4000-8000-000000000004', '00000000-0000-0000-0000-000000000003', 'a0000000-0000-4000-8000-000000000004',
   'atari2600', 'atari2600', './Pong.a26', 1, 60, '2026-12-01T20:00:00Z');

-- ── 1. What 240 made (after two runs) ─────────────────────────────────────────
select t_ok((select count(*) from information_schema.columns where table_schema = 'public' and table_name in ('games', 'game_platforms')
              and column_name = 'esde_favorite' and data_type = 'boolean' and is_nullable = 'YES' and column_default is null) = 2,
            'S1 esde_favorite: a nullable boolean with no default on games and game_platforms');
select t_ok((select count(*) from public.game_platforms where esde_favorite is not null) = 0
            and (select count(*) from public.games where esde_favorite is not null) = 0, 'S1 existing rows stay unreported (null)');
select t_ok((select relrowsecurity from pg_class where oid = 'public.game_play_sessions'::regclass)
            and (select relrowsecurity from pg_class where oid = 'public.esde_sync_runs'::regclass), 'S1 row level security is on for both tables');
select t_ok((select count(*) from pg_policies where tablename = 'game_play_sessions') = 2
            and exists (select 1 from pg_policies where tablename = 'game_play_sessions' and cmd = 'SELECT' and permissive = 'PERMISSIVE'
                         and qual ilike '%( SELECT auth.uid()%')
            and exists (select 1 from pg_policies where tablename = 'game_play_sessions' and policyname = 'app_owner_lock' and permissive = 'RESTRICTIVE'),
            'S1 game_play_sessions: one select-own policy and the owner lock, and a second run added none');
select t_ok((select count(*) from pg_policies where tablename = 'esde_sync_runs') = 2
            and exists (select 1 from pg_policies where tablename = 'esde_sync_runs' and cmd = 'SELECT' and permissive = 'PERMISSIVE'
                         and qual ilike '%( SELECT auth.uid()%')
            and exists (select 1 from pg_policies where tablename = 'esde_sync_runs' and policyname = 'app_owner_lock' and permissive = 'RESTRICTIVE'),
            'S1 esde_sync_runs: one select-own policy and the owner lock, and a second run added none');
select t_ok(has_table_privilege('authenticated', 'public.game_play_sessions', 'SELECT')
            and has_table_privilege('authenticated', 'public.esde_sync_runs', 'SELECT'), 'S1 the app may read both tables');
select t_ok(not has_table_privilege('authenticated', 'public.game_play_sessions', 'INSERT, UPDATE, DELETE, TRUNCATE')
            and not has_table_privilege('authenticated', 'public.esde_sync_runs', 'INSERT, UPDATE, DELETE, TRUNCATE'),
            'S1 the app may not write either (Supabase''s default grant taken back)');
select t_ok(not has_table_privilege('anon', 'public.game_play_sessions', 'SELECT, INSERT, UPDATE, DELETE')
            and not has_table_privilege('anon', 'public.esde_sync_runs', 'SELECT, INSERT, UPDATE, DELETE'), 'S1 a signed-out caller gets nothing');
select t_ok(has_table_privilege('service_role', 'public.game_play_sessions', 'SELECT') and has_table_privilege('service_role', 'public.game_play_sessions', 'INSERT')
            and has_table_privilege('service_role', 'public.esde_sync_runs', 'SELECT') and has_table_privilege('service_role', 'public.esde_sync_runs', 'INSERT')
            and has_table_privilege('service_role', 'public.esde_sync_runs', 'DELETE'), 'S1 the service role (esde-sync) reads, inserts and deletes');
select t_ok(not exists (select 1 from pg_trigger where tgrelid in ('public.game_play_sessions'::regclass, 'public.esde_sync_runs'::regclass) and not tgisinternal),
            'S1 no trigger on either new table (no trg_audit: machine-written logs)');
select t_ok((select count(*) from pg_trigger where tgrelid = 'public.game_platforms'::regclass and tgname = 'trg_game_platforms_play_session') = 1,
            'S1 the session trigger is on game_platforms once after two runs');
select t_ok((select not p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p where p.oid = 'public.game_platforms_play_session()'::regprocedure),
            'S1 the trigger function is SECURITY INVOKER with an empty search_path');
select t_ok(not has_function_privilege('authenticated', 'public.game_platforms_play_session()', 'execute')
            and not has_function_privilege('anon', 'public.game_platforms_play_session()', 'execute'), 'S1 the browser cannot call the trigger function');
select t_ok(exists (select 1 from pg_indexes where indexname = 'idx_game_play_sessions_user_ended')
            and exists (select 1 from pg_indexes where indexname = 'idx_game_play_sessions_game')
            and exists (select 1 from pg_indexes where indexname = 'idx_esde_sync_runs_user_finished'), 'S1 the three indexes exist');

-- ── 2. The service role's update records the increase ─────────────────────────
set role service_role;
do $$
declare
  p1 constant uuid := 'b0000000-0000-4000-8000-000000000001';
  p2 constant uuid := 'b0000000-0000-4000-8000-000000000002';
  n int;
begin
  update public.game_platforms set esde_playcount = 3, esde_playtime_seconds = 1800, esde_last_played = '2026-12-02T21:00:00Z', synced_at = now()
   where id = p1;
  perform t_ok((select count(*) from public.game_play_sessions where platform_id = p1) = 1, 'S2 a playtime increase by the service role records one session');
  perform t_ok(exists (select 1 from public.game_play_sessions where platform_id = p1 and seconds = 1200 and launches = 1
                        and ended_at = '2026-12-02T21:00:00Z' and game_id = 'a0000000-0000-4000-8000-000000000001'
                        and user_id = '00000000-0000-0000-0000-000000000001' and source = 'esde'),
               'S2 it holds the deltas (1200 s, 1 launch), ends at the new last-played time, with the variant''s game and account');

  update public.game_platforms set esde_playcount = 3, esde_playtime_seconds = 1800, esde_last_played = '2026-12-02T21:00:00Z', synced_at = now()
   where id = p1;
  perform t_ok((select count(*) from public.game_play_sessions where platform_id = p1) = 1, 'S2 an identical re-sent batch records nothing');

  update public.game_platforms set esde_playcount = 2, esde_playtime_seconds = 1000 where id = p1;
  perform t_ok((select count(*) from public.game_play_sessions where platform_id = p1) = 1, 'S2 a decrease records nothing');
  perform t_ok((select esde_playtime_seconds from public.game_platforms where id = p1) = 1000, 'S2 and the decrease itself is stored');

  update public.game_platforms set esde_playcount = 3, esde_playtime_seconds = 1500 where id = p1;
  perform t_ok(exists (select 1 from public.game_play_sessions where platform_id = p1 and seconds = 500 and launches = 1),
               'S2 after a decrease the next increase counts from the lower value');

  update public.game_platforms set esde_playcount = 4 where id = p1;
  perform t_ok(exists (select 1 from public.game_play_sessions where platform_id = p1 and seconds = 0 and launches = 1),
               'S2 a launch with no play time is recorded with 0 seconds');

  update public.game_platforms set esde_playtime_seconds = 1600, esde_last_played = null where id = p1;
  perform t_ok(exists (select 1 from public.game_play_sessions where platform_id = p1 and seconds = 100 and launches = 0 and ended_at = now()),
               'S2 with no last-played time the session ends now');

  update public.game_platforms set esde_playcount = 5, esde_playtime_seconds = 3000 where id = p2;
  perform t_ok((select count(*) from public.game_play_sessions where platform_id = p2) = 0,
               'S2 none when the old play time and play count were both null (the first report)');
  update public.game_platforms set esde_playcount = 6, esde_playtime_seconds = 3600 where id = p2;
  perform t_ok(exists (select 1 from public.game_play_sessions where platform_id = p2 and seconds = 600 and launches = 1),
               'S2 the report after the first one records its increase');

  select count(*) into n from public.game_play_sessions;
  update public.game_platforms set esde_playtime_seconds = 1600 + 900000 where id = p1;
  perform t_ok((select count(*) from public.game_play_sessions) = n
               and (select esde_playtime_seconds from public.game_platforms where id = p1) = 901600,
               'S2 a jump over 240 hours records nothing and never fails the sync''s update');
  update public.game_platforms set esde_playtime_seconds = 1600 where id = p1;
  update public.game_platforms set esde_playcount = 4 + 200000 where id = p1;
  perform t_ok((select count(*) from public.game_play_sessions) = n, 'S2 a jump over 100,000 launches records nothing');
  update public.game_platforms set esde_playcount = 4 where id = p1;

  update public.game_platforms set system = 'Mega Drive', esde_favorite = true where id = p1;
  perform t_ok((select count(*) from public.game_play_sessions) = n, 'S2 an update of other columns records nothing');
  perform t_ok((select esde_favorite from public.game_platforms where id = p1), 'S2 the service role writes esde_favorite');

  -- Accounts 2 and 3 get one session each, for the reading checks below.
  update public.game_platforms set esde_playcount = 2, esde_playtime_seconds = 400 where id = 'b0000000-0000-4000-8000-000000000003';
  update public.game_platforms set esde_playcount = 2, esde_playtime_seconds = 120 where id = 'b0000000-0000-4000-8000-000000000004';
  perform t_ok((select count(*) from public.game_play_sessions where user_id = '00000000-0000-0000-0000-000000000002') = 1
               and (select count(*) from public.game_play_sessions where user_id = '00000000-0000-0000-0000-000000000003') = 1,
               'S2 each account''s session carries that account');
end $$;
reset role;

-- ── 3. Nobody else's update records a session ─────────────────────────────────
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
end $$;
reset role;
do $$
declare n int;
begin
  select count(*) into n from public.game_play_sessions;
  update public.game_platforms set esde_playcount = esde_playcount + 1, esde_playtime_seconds = esde_playtime_seconds + 600
   where id = 'b0000000-0000-4000-8000-000000000001';
  perform t_ok((select count(*) from public.game_play_sessions) = n, 'S3 none for any other role (the SQL editor''s superuser): an allow-list of one');
end $$;

-- ── 4. The runs table refuses what it must ────────────────────────────────────
set role service_role;
do $$
begin
  perform t_run_insert('{}');
  perform t_ok((select count(*) from public.esde_sync_runs) = 1, 'S4 a valid run is stored');
  perform t_run_insert(jsonb_build_object('trigger', 'manual', 'status', 'failed', 'error', repeat('x', 500), 'health', '{}'::jsonb,
                                          'script_version', repeat('9', 32), 'games_on_card', 1000000, 'failures_since_last_ok', 1000000));
  perform t_ok((select count(*) from public.esde_sync_runs) = 2, 'S4 the bounds themselves pass (500-character error, 32-character version, 1,000,000)');
  perform t_run_insert(jsonb_build_object('user_id', '00000000-0000-0000-0000-000000000002'));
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
select t_run_refused(jsonb_build_object('health', jsonb_build_object('notes', repeat('a', 20000))), 'S4 a health report over 16 KB is refused');
select t_run_refused('{"script_version": ""}', 'S4 an empty script version is refused');
select t_run_refused('{"script_version": "  "}', 'S4 a script version of spaces only is refused');
select t_run_refused(jsonb_build_object('script_version', repeat('9', 33)), 'S4 a script version over 32 characters is refused');
select t_run_refused('{"script_version": null}', 'S4 a missing script version is refused');
select t_run_refused('{"started_at": null}', 'S4 a missing start time is refused');
select t_run_refused('{"finished_at": null}', 'S4 a missing finish time is refused');
reset role;
select t_ok((select count(*) from public.esde_sync_runs) = 4, 'S4 no refused run was stored');

-- ── 5. The browser writes neither table ───────────────────────────────────────
select set_config('test.uid', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
begin
  begin
    insert into public.game_play_sessions (game_id, platform_id, ended_at, seconds, launches)
    values ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', now(), 60, 1);
    perform t_ok(false, 'S5 authenticated cannot insert a session');
  exception when insufficient_privilege then perform t_ok(true, 'S5 authenticated cannot insert a session'); end;
  begin
    perform t_run_insert('{}');
    perform t_ok(false, 'S5 authenticated cannot insert a run');
  exception when insufficient_privilege then perform t_ok(true, 'S5 authenticated cannot insert a run'); end;
  begin
    update public.game_play_sessions set seconds = 1;
    perform t_ok(false, 'S5 authenticated cannot change a session');
  exception when insufficient_privilege then perform t_ok(true, 'S5 authenticated cannot change a session'); end;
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
select t_ok((select count(*) from public.game_play_sessions) >= 5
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

-- ── 7. Deletes take the sessions with them ────────────────────────────────────
select set_config('test.uid', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
delete from public.games where id = 'a0000000-0000-4000-8000-000000000002';
reset role;
select t_ok((select count(*) from public.game_play_sessions where game_id = 'a0000000-0000-4000-8000-000000000002') = 0
            and not exists (select 1 from public.game_platforms where id = 'b0000000-0000-4000-8000-000000000002'),
            'S7 the owner deleting a game deletes its variants and sessions (cascade, whatever the browser''s grants)');
set role service_role;
delete from public.game_platforms where id = 'b0000000-0000-4000-8000-000000000001';
reset role;
select t_ok((select count(*) from public.game_play_sessions where platform_id = 'b0000000-0000-4000-8000-000000000001') = 0,
            'S7 deleting a variant deletes its sessions');
select t_ok((select count(*) from public.game_play_sessions where user_id = '00000000-0000-0000-0000-000000000002') = 1,
            'S7 another account''s sessions stay');
delete from auth.users where id = '00000000-0000-0000-0000-000000000003';
select t_ok(not exists (select 1 from public.game_play_sessions where user_id = '00000000-0000-0000-0000-000000000003')
            and not exists (select 1 from public.esde_sync_runs where user_id = '00000000-0000-0000-0000-000000000003'),
            'S7 deleting an account deletes its sessions and runs, and nothing aborts it');
