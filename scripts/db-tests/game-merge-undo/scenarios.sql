-- Migration 246's scenarios (merge two game copies, undo it), on the database scripts/verify-db-game-merge-undo.mjs
-- builds from every migration. Setup and the checks of the stored rows run as the superuser; the app's calls run as
-- `authenticated` with the request's account in request.jwt.claim.sub (base.sql's auth.uid()), the handheld sync's
-- writes as service_role. Each `t_ok` raises on a mismatch. A refusal scenario runs in a transaction that is rolled
-- back, so the next one starts from the same rows. Made-up data only.
\set u1 '00000000-0000-0000-0000-000000000001'
\set u2 '00000000-0000-0000-0000-000000000002'
\set A1 'a1000000-0000-4000-8000-000000000001'
\set A2 'a1000000-0000-4000-8000-000000000002'
\set B1 'a1000000-0000-4000-8000-000000000011'
\set B2 'a1000000-0000-4000-8000-000000000012'
\set C1 'a1000000-0000-4000-8000-000000000021'
\set C2 'a1000000-0000-4000-8000-000000000022'
\set C3 'a1000000-0000-4000-8000-000000000023'
\set D1 'a1000000-0000-4000-8000-000000000031'
\set D2 'a1000000-0000-4000-8000-000000000032'
\set S1 'a1000000-0000-4000-8000-000000000041'
\set X1 'a2000000-0000-4000-8000-000000000001'
\set X2 'a2000000-0000-4000-8000-000000000002'
\set PA1 'b1000000-0000-4000-8000-000000000001'
\set PA2 'b1000000-0000-4000-8000-000000000002'
\set PA3 'b1000000-0000-4000-8000-000000000003'
\set T1 'c1000000-0000-4000-8000-000000000001'

create function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;

-- Every row the merge and its undo could touch, of EVERY account. updated_at is the trigger's (002) and left out.
create function public.t_state() returns jsonb language sql security definer set search_path = '' as $$
  select jsonb_build_object(
    'games', (select coalesce(jsonb_object_agg(g.id, to_jsonb(g) - 'updated_at'), '{}'::jsonb) from public.games g),
    'platforms', (select coalesce(jsonb_object_agg(p.id, to_jsonb(p) - 'updated_at'), '{}'::jsonb) from public.game_platforms p),
    'records', (select coalesce(jsonb_object_agg(r.game_id, to_jsonb(r)), '{}'::jsonb) from public.game_scrape_records r),
    'decisions', (select coalesce(jsonb_object_agg(s.id, to_jsonb(s)), '{}'::jsonb) from public.scrape_decisions s),
    'tasks', (select coalesce(jsonb_object_agg(t.id, jsonb_build_object('game_id', t.game_id, 'status', t.status, 'source_type', t.source_type, 'source_id', t.source_id, 'title', t.title)), '{}'::jsonb) from public.tasks t),
    'baselines', (select coalesce(jsonb_object_agg(b.platform_id, to_jsonb(b)), '{}'::jsonb) from public.esde_play_baseline b),
    'sessions', (select coalesce(jsonb_object_agg(x.id, to_jsonb(x)), '{}'::jsonb) from public.game_play_sessions x))
$$;
create table public.t_states (name text primary key, s jsonb not null);
create function public.t_keep(p_name text) returns void language sql security definer set search_path = '' as $$
  insert into public.t_states (name, s) values (p_name, public.t_state()) on conflict (name) do update set s = excluded.s
$$;
-- "table/id: columns" for every row of state a that is not the same in state b ('' = none).
create function public.t_diff(p_a text, p_b text) returns text language sql security definer set search_path = '' as $$
  select coalesce(string_agg(d.tbl || '/' || d.id || ': ' || d.cols, '; ' order by d.tbl, d.id), '')
    from (
      select t.key as tbl, x.key as id,
             coalesce((select string_agg(c.key, ',' order by c.key) from jsonb_each(x.value) c
                        where c.value is distinct from (b.s -> t.key -> x.key -> c.key)), 'row') as cols
        from (select s from public.t_states where name = p_a) a
        cross join (select s from public.t_states where name = p_b) b
        cross join lateral jsonb_object_keys(a.s) t(key)
        cross join lateral jsonb_each(a.s -> t.key) x
       where x.value is distinct from (b.s -> t.key -> x.key)
    ) d
$$;
create function public.t_same(p_a text, p_b text, msg text) returns void language plpgsql as $$
begin
  perform public.t_keep(p_b);
  perform public.t_ok(public.t_diff(p_a, p_b) = '' and public.t_diff(p_b, p_a) = '', msg || coalesce(' — differs: ' || nullif(public.t_diff(p_a, p_b) || ' | ' || public.t_diff(p_b, p_a), ' | '), ''));
end $$;
-- A call that must be refused with this SQLSTATE.
create function public.t_refused(p_sql text, p_state text, msg text) returns void language plpgsql as $$
declare
  v_state text;
  v_text  text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_text = message_text;
  end;
  perform public.t_ok(v_state = p_state, msg || case when v_state is null then ' (it went through)' when v_state <> p_state then ' (refused with ' || v_state || ': ' || v_text || ')' else '' end);
end $$;
grant select, insert, update on public.t_states to authenticated, service_role, anon;

-- ── The library ──────────────────────────────────────────────────────────────
-- A: the Odin's copy (nothing but the file and its play figures) and the older copy with the owner's work.
insert into public.games (id, user_id, title, library, play_status, external_source, esde_playcount, esde_playtime_seconds, esde_last_played, esde_favorite, synced_at, created_at)
values (:'A1', :'u1', 'Chrono Quest', 'retro', 'backlog', 'esde', 2, 600, '2026-12-22T19:00:00Z', true, '2026-12-22T20:00:00Z', '2026-12-21T21:14:00Z');
insert into public.games (id, user_id, title, library, play_status, rating, play_order, play_notes, game_log, description, storyline, developer, publisher,
  series_name, players, age_rating, primary_cover_url, screenshot_url, fanart_url, coop_notes, tier, release_year, genres, modes, media, ss_jeu_id,
  ss_scraped_at, provider_data, igdb_id, igdb_slug, igdb_url, igdb_match, igdb_matched_at, igdb_fetched_at, igdb_rating, igdb_rating_count,
  igdb_critic_rating, igdb_critic_count, igdb_total_rating, igdb_total_count, ttb_main_seconds, ttb_extra_seconds, ttb_full_seconds, ttb_count, igdb_data,
  is_coop, is_iconic, external_source, external_ref, esde_playcount, esde_playtime_seconds, esde_last_played, play_count, play_seconds, last_played_at,
  started_at, first_played_at, finished_at, synced_at, created_at, provider_kind)
values (:'A2', :'u1', 'Chrono Quest (Europe)', 'retro', 'completed', 9.5, 4, 'Finished it on a night train.', '12.10.2026 the last boss', 'A made-up adventure through time.',
  'A longer made-up story.', 'Made-up Studio', 'Made-up Press', 'Chrono', '1', 'PEGI 7', 'https://example.com/cover.png', 'https://example.com/shot.png',
  'https://example.com/fan.png', 'Two pads', 'S', 1995, '{Role-playing,Adventure}', '{Single player}', '{"box-2D": "https://example.com/box.png"}', '4711',
  '2026-10-02T10:00:00Z', '{"jeu": "4711", "saved": 3}', 4711, 'chrono-quest', 'https://example.com/igdb/chrono-quest', 'exact', '2026-10-03T10:00:00Z',
  '2026-10-03T10:00:01Z', 91.5, 1200, 93, 40, 92.2, 1240, 72000, 90000, 120000, 55, '{"themes": ["Fantasy"]}', true, true, 'manual', 'old-1', 5, 7200,
  '2026-10-12T21:30:00Z', 3, 100, '2026-10-12T21:30:00Z', '2026-09-20T18:00:00Z', '2026-09-20T18:00:00Z', '2026-10-12T21:30:00Z', '2026-10-13T06:00:00Z',
  '2026-09-15T12:00:00Z', 'game');
insert into public.game_platforms (id, user_id, game_id, system, esde_system, esde_path, is_primary_variant, external_source, esde_playcount, esde_playtime_seconds, esde_last_played, esde_favorite, synced_at) values
  (:'PA1', :'u1', :'A1', 'snes', 'snes', './Chrono Quest (USA).sfc', true, 'esde', 2, 600, '2026-12-22T19:00:00Z', true, '2026-12-22T20:00:00Z'),
  (:'PA2', :'u1', :'A2', 'Super Nintendo', 'snes', './old/Chrono Quest (E).sfc', true, 'esde', 5, 7200, '2026-10-12T21:30:00Z', null, '2026-10-13T06:00:00Z'),
  (:'PA3', :'u1', :'A2', 'Super Nintendo', null, null, false, 'manual', null, null, null, null, null);
insert into public.game_scrape_records (game_id, user_id, jeu_id, fetched_at, summary, raw)
values (:'A2', :'u1', '4711', '2026-10-02T10:00:00.123456Z', '{"title": "Chrono Quest"}', '{"jeu": {"id": "4711", "noms": ["Chrono Quest"]}}');
insert into public.scrape_decisions (id, user_id, game_id, run_id, decision, jeu_id, matched_title, system_used, fields_written, written_values, storage_paths, prior_needs_review, created_at, prior_values, replaced_paths) values
  ('d1000000-0000-4000-8000-000000000001', :'u1', :'A2', 'd9000000-0000-4000-8000-000000000001', 'applied', '4711', 'Chrono Quest', 'snes', '{description,developer}',
   '{"description": "A made-up adventure through time."}', '{"u1/ss/4711/box.png"}', true, '2026-10-02T10:00:00Z', '{"description": null}', '{}'),
  ('d1000000-0000-4000-8000-000000000002', :'u1', :'A2', 'd9000000-0000-4000-8000-000000000002', 'rejected', '4712', 'Chrono Quest II', 'snes', '{}', '{}', '{}', null, '2026-10-01T10:00:00Z', '{}', '{}');
-- The sync's own record of the older copy's file, and a play session of it (240).
insert into public.esde_play_baseline (platform_id, user_id, playtime_seconds, playcount, synced_at) values (:'PA2', :'u1', 7200, 5, '2026-10-13T06:00:00Z')
  on conflict (platform_id) do update set playtime_seconds = excluded.playtime_seconds, playcount = excluded.playcount, synced_at = excluded.synced_at;
insert into public.game_play_sessions (user_id, platform_id, ended_at, seconds, launches) values (:'u1', :'PA2', '2026-10-12T21:30:00Z', 3600, 1);
-- A plan that names the older copy (210).
insert into public.tasks (id, user_id, title, game_id) values (:'T1', :'u1', 'Play Chrono Quest again', :'A2');

-- B: two copies that both hold the owner's work, with different ScreenScraper matches.
insert into public.games (id, user_id, title, library, play_status, rating, play_order, play_notes, game_log, description, genres, modes, ss_jeu_id, ss_scraped_at,
  provider_data, igdb_id, igdb_slug, esde_playcount, esde_playtime_seconds, esde_last_played, synced_at, created_at, started_at)
values (:'B1', :'u1', 'Star Lancer', 'retro', 'playing', 7, 2, 'Kept notes.', 'Kept log.', 'Kept description.', '{Shooter}', '{Single player}', '100',
  '2026-11-01T10:00:00Z', '{"jeu": "100"}', 11, 'star-lancer', 1, 60, '2026-11-05T20:00:00Z', '2026-11-06T06:00:00Z', '2026-11-01T09:00:00Z', '2026-11-05T19:00:00Z');
insert into public.games (id, user_id, title, library, play_status, rating, play_order, play_notes, game_log, storyline, genres, modes, ss_jeu_id, ss_scraped_at,
  provider_data, igdb_id, igdb_slug, esde_playcount, esde_playtime_seconds, esde_last_played, synced_at, created_at, started_at, finished_at)
values (:'B2', :'u1', 'Star Lancer', 'retro', 'completed', 9, 1, 'Other notes.', 'Other log.', 'Only the other copy has a story.', '{shooter,Arcade}', '{Co-op}', '200',
  '2026-08-01T10:00:00Z', '{"jeu": "200"}', 22, 'star-lancer-2', 4, 400, '2026-08-09T20:00:00Z', '2026-08-10T06:00:00Z', '2026-08-01T09:00:00Z', '2026-08-02T19:00:00Z', '2026-08-09T20:00:00Z');
insert into public.game_platforms (id, user_id, game_id, system, esde_system, esde_path, is_primary_variant, esde_playcount, esde_playtime_seconds) values
  ('b1000000-0000-4000-8000-000000000011', :'u1', :'B1', 'genesis', null, null, true, null, null),
  ('b1000000-0000-4000-8000-000000000012', :'u1', :'B2', 'genesis', 'genesis', './Star Lancer.md', true, 4, 400);
insert into public.game_scrape_records (game_id, user_id, jeu_id, fetched_at, summary, raw) values
  (:'B1', :'u1', '100', '2026-11-01T10:00:00Z', '{"title": "Star Lancer"}', '{"jeu": {"id": "100"}}'),
  (:'B2', :'u1', '200', '2026-08-01T10:00:00Z', '{"title": "Star Lancer (Beta)"}', '{"jeu": {"id": "200"}}');
insert into public.scrape_decisions (id, user_id, game_id, run_id, decision, jeu_id, created_at) values
  ('d1000000-0000-4000-8000-000000000011', :'u1', :'B1', 'd9000000-0000-4000-8000-000000000011', 'applied', '100', '2026-11-01T10:00:00Z'),
  ('d1000000-0000-4000-8000-000000000012', :'u1', :'B2', 'd9000000-0000-4000-8000-000000000012', 'applied', '200', '2026-08-01T10:00:00Z');

-- C: three copies that are the same in everything.
insert into public.games (id, user_id, title, library, esde_playcount, esde_playtime_seconds, created_at, synced_at) values
  (:'C1', :'u1', 'Tiny Kart', 'retro', 1, 100, '2026-12-01T10:00:00Z', '2026-12-01T10:00:00Z'),
  (:'C2', :'u1', 'Tiny Kart', 'retro', 1, 100, '2026-12-01T10:00:00Z', '2026-12-01T10:00:00Z'),
  (:'C3', :'u1', 'Tiny Kart', 'retro', 1, 100, '2026-12-01T10:00:00Z', '2026-12-01T10:00:00Z');
insert into public.game_platforms (id, user_id, game_id, system, esde_system, esde_path, is_primary_variant, esde_playcount, esde_playtime_seconds) values
  ('b1000000-0000-4000-8000-000000000021', :'u1', :'C1', 'gba', 'gba', './Tiny Kart.gba', true, 1, 100),
  ('b1000000-0000-4000-8000-000000000022', :'u1', :'C2', 'gba', 'gba', './Tiny Kart (1).gba', true, 1, 100),
  ('b1000000-0000-4000-8000-000000000023', :'u1', :'C3', 'gba', 'gba', './Tiny Kart (2).gba', true, 1, 100);

-- D: a kept game with no variant at all; the other copy's primary stays primary.
insert into public.games (id, user_id, title, library, play_status, rating) values (:'D1', :'u1', 'Moon Diver', 'retro', 'wishlist', 6);
insert into public.games (id, user_id, title, library) values (:'D2', :'u1', 'Moon Diver', 'retro');
insert into public.game_platforms (id, user_id, game_id, system, esde_system, esde_path, is_primary_variant) values
  ('b1000000-0000-4000-8000-000000000031', :'u1', :'D2', 'nes', 'nes', './Moon Diver.nes', true),
  ('b1000000-0000-4000-8000-000000000032', :'u1', :'D2', 'nes', 'nes', './Moon Diver (Rev A).nes', false);

-- A Steam row (never merged), and another account's library with the same titles.
insert into public.games (id, user_id, title, library, external_source, external_ref) values (:'S1', :'u1', 'Chrono Quest', 'steam', 'steam', '4711');
insert into public.games (id, user_id, title, library, description) values (:'X1', :'u2', 'Chrono Quest', 'retro', null), (:'X2', :'u2', 'Chrono Quest', 'retro', 'Another account''s text.');
insert into public.game_platforms (id, user_id, game_id, system, is_primary_variant) values
  ('b2000000-0000-4000-8000-000000000001', :'u2', :'X1', 'snes', true), ('b2000000-0000-4000-8000-000000000002', :'u2', :'X2', 'snes', true);
insert into public.game_scrape_records (game_id, user_id, jeu_id) values (:'X2', :'u2', '4711');

select set_config('request.jwt.claim.sub', :'u1', false);
select public.t_keep('start');

-- ── 1. The Odin's empty copy kept, the owner's older copy merged in ───────────
set role authenticated;
select public.merge_games(:'A1', :'A2') as m \gset
reset role;
select (:'m'::jsonb ->> 'journal_id') as ja \gset
select t_ok(:'m'::jsonb @> '{"moved_platforms": 2, "took_screenscraper": true, "moved_scrape_record": true, "took_igdb": true}'::jsonb and :'ja' is not null,
            '1 merge_games answers what it moved, and the journal row''s id');
select t_ok(not exists (select 1 from public.games where id = :'A2')
            and (select count(*) = 3 and count(*) filter (where is_primary_variant) = 1 from public.game_platforms where game_id = :'A1')
            and (select is_primary_variant from public.game_platforms where id = :'PA1'), '1 the copy is gone, its two variants are on the kept game, the kept primary stays');
select t_ok((select title = 'Chrono Quest' and play_status = 'completed' and rating = 9.5 and play_order = 4 and play_notes = 'Finished it on a night train.'
                    and ss_jeu_id = '4711' and igdb_id = 4711 and esde_playcount = 7 and esde_playtime_seconds = 7800 and created_at = '2026-09-15T12:00:00Z'
               from public.games where id = :'A1'),
            '1 the kept game keeps its title and takes the owner''s status, rating, notes, queue place, matches and the summed play figures');
select t_ok((select count(*) = 1 from public.game_scrape_records where game_id = :'A1' and jeu_id = '4711')
            and not exists (select 1 from public.scrape_decisions where game_id = :'A2'), '1 the ScreenScraper record moved; the copy''s scrape history went with it');
select t_ok((select game_id is null from public.tasks where id = :'T1'), '1 the plan that named the removed copy lost its link (210''s foreign key)');
select t_ok((select count(*) = 1 from public.game_merge_journal j where j.id = :'ja' and j.user_id = :'u1' and j.kept_id = :'A1' and j.removed_id = :'A2'
                and j.removed_title = 'Chrono Quest (Europe)' and j.run_id is null and j.undone_at is null
                and j.snapshot -> 'removed' ->> 'title' = 'Chrono Quest (Europe)' and jsonb_array_length(j.snapshot -> 'variants') = 2
                and jsonb_array_length(j.snapshot -> 'decisions') = 2 and j.snapshot -> 'tasks' = jsonb_build_array(:'T1')
                and (j.snapshot -> 'record' ->> 'moved')::boolean and j.snapshot -> 'record' -> 'row' = 'null'::jsonb
                and j.snapshot -> 'kept' -> 'before' ->> 'play_status' = 'backlog' and j.snapshot -> 'kept' -> 'after' ->> 'play_status' = 'completed'),
            '1 the journal row holds the removed game, its variants, history and task, and what changed on the kept game');
select t_ok((select not (j.snapshot -> 'kept' -> 'before') ? 'title' and not (j.snapshot -> 'kept' -> 'before') ? 'updated_at' and not (j.snapshot -> 'kept' -> 'before') ? 'esde_favorite'
               from public.game_merge_journal j where j.id = :'ja'), '1 a column the merge left alone is not in the journal');
set role authenticated;
select public.undo_game_merge(:'ja') as u \gset
reset role;
select t_ok(:'u'::jsonb @> jsonb_build_object('status', 'restored', 'kept', :'A1', 'removed', :'A2', 'moved_platforms', 2, 'relinked_tasks', 1), '1 undo answers restored, two variants back, one task relinked');
select t_same('start', 'now', '1 after the undo every game, variant, record, history row, task link, baseline and session is as before the merge');
select t_ok((select undone_at is not null and snapshot is null from public.game_merge_journal where id = :'ja'), '1 the journal row is marked undone and its snapshot emptied');

-- ── 2. Two rich copies: the kept game's own rating, status and match stay ─────
set role authenticated;
select public.merge_games(:'B1', :'B2') as m \gset
reset role;
select (:'m'::jsonb ->> 'journal_id') as jb \gset
select t_ok(:'m'::jsonb @> '{"moved_platforms": 1, "took_screenscraper": false, "moved_scrape_record": false, "took_igdb": false}'::jsonb, '2 nothing of the matches moves when the kept game has its own');
select t_ok((select rating = 7 and play_status = 'playing' and play_order = 1 and ss_jeu_id = '100' and igdb_id = 11
                    and play_notes = E'Kept notes.\n\n— From the merged copy —\nOther notes.' and game_log = E'Kept log.\n\n— From the merged copy —\nOther log.'
                    and storyline = 'Only the other copy has a story.' and description = 'Kept description.' and genres = '{Shooter,Arcade}' and modes = '{Single player,Co-op}'
               from public.games where id = :'B1'),
            '2 the kept rating, status and matches stay; notes and log are joined; empty text is filled; genres and modes are joined; the better queue place');
select t_ok(not exists (select 1 from public.game_scrape_records where game_id = :'B2') and (select jeu_id = '100' from public.game_scrape_records where game_id = :'B1')
            and (select snapshot -> 'record' -> 'row' ->> 'jeu_id' = '200' and not (snapshot -> 'record' ->> 'moved')::boolean from public.game_merge_journal where id = :'jb'),
            '2 the other copy''s record is deleted with it, and kept whole in the journal');
set role authenticated;
select public.undo_game_merge(:'jb') as u \gset
reset role;
select t_ok(:'u'::jsonb ->> 'status' = 'restored', '2 undo answers restored');
select t_same('start', 'now', '2 after the undo both copies, both records and both histories are as before');

-- ── 3. Identical copies, and 4. a kept game with no variant ──────────────────
set role authenticated;
select public.merge_games(:'C1', :'C2') ->> 'journal_id' as jc \gset
select public.merge_games(:'D1', :'D2') ->> 'journal_id' as jd \gset
reset role;
select t_ok((select esde_playcount = 2 and esde_playtime_seconds = 200 from public.games where id = :'C1')
            and (select count(*) = 2 and count(*) filter (where is_primary_variant) = 1 from public.game_platforms where game_id = :'C1'), '3 identical copies: the figures are summed, one primary');
select t_ok((select count(*) = 2 and count(*) filter (where is_primary_variant) = 1 from public.game_platforms where game_id = :'D1')
            and (select is_primary_variant from public.game_platforms where id = 'b1000000-0000-4000-8000-000000000031')
            and (select play_status = 'wishlist' and rating = 6 from public.games where id = :'D1'), '4 a kept game without a variant: the moved primary stays primary');
set role authenticated;
select t_ok(public.undo_game_merge(:'jd') ->> 'status' = 'restored' and public.undo_game_merge(:'jc') ->> 'status' = 'restored', '3/4 both are undone');
reset role;
select t_same('start', 'now', '3/4 after the undo the identical copies and the variant-less game are as before');

-- ── 5. One "Merge all" run: the same run id on every merge, undone newest first ─
\set run 'e1000000-0000-4000-8000-000000000001'
set role authenticated;
select public.merge_games(:'A1', :'A2', :'run') ->> 'journal_id' as r1 \gset
select public.merge_games(:'B1', :'B2', :'run') ->> 'journal_id' as r2 \gset
select public.merge_games(:'C1', :'C2', :'run') ->> 'journal_id' as r3 \gset
select public.merge_games(:'C1', :'C3', :'run') ->> 'journal_id' as r4 \gset
select public.merge_games(:'D1', :'D2', :'run') ->> 'journal_id' as r5 \gset
select t_ok((select count(*) = 5 and count(*) filter (where undone_at is null) = 5 from public.game_merge_journal where run_id = :'run'),
            '5 the owner reads the run''s five merges (the light columns)');
select t_refused('select snapshot from public.game_merge_journal limit 1', '42501', '5 the browser cannot read a snapshot');
select t_refused('select * from public.game_merge_journal limit 1', '42501', '5 nor the whole row');
select t_refused(format('insert into public.game_merge_journal (kept_id, removed_id, removed_title) values (%L, %L, %L)', :'A1', :'A2', 'x'), '42501', '5 the browser cannot write a journal row');
select t_refused('update public.game_merge_journal set undone_at = null', '42501', '5 nor change one');
select t_refused('delete from public.game_merge_journal', '42501', '5 nor delete one');
-- The first merge of the three-copy group cannot be undone while the second one stands.
select public.undo_game_merge(:'r3') as u \gset
select t_ok(:'u'::jsonb ->> 'status' = 'refused' and :'u'::jsonb ->> 'reason' = 'kept_changed' and :'u'::jsonb -> 'fields' @> '["esde_playcount", "esde_playtime_seconds"]'::jsonb,
            '5 an earlier merge is refused while a later merge of the same game stands (the summed figures changed)');
select t_ok(public.undo_game_merge(:'r5') ->> 'status' = 'restored' and public.undo_game_merge(:'r4') ->> 'status' = 'restored'
            and public.undo_game_merge(:'r3') ->> 'status' = 'restored' and public.undo_game_merge(:'r2') ->> 'status' = 'restored'
            and public.undo_game_merge(:'r1') ->> 'status' = 'restored', '5 the run is undone newest first');
select public.undo_game_merge(:'r1') as u \gset
select t_ok(:'u'::jsonb ->> 'status' = 'refused' and :'u'::jsonb ->> 'reason' = 'already_undone', '5 a second undo of the same merge is refused: already undone');
reset role;
select t_same('start', 'now', '5 after the run''s undo everything is as before the run');

-- ── 6. Refusals: nothing newer is overwritten ────────────────────────────────
-- 6a. The owner edited a field the merge had filled.
begin;
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
update public.games set description = 'My own words.', rating = 8 where id = :'A1';
select public.t_keep('before-try');
select public.undo_game_merge(:'j') as u \gset
select t_ok(:'u'::jsonb ->> 'status' = 'refused' and :'u'::jsonb ->> 'reason' = 'kept_changed' and :'u'::jsonb -> 'fields' = '["description", "rating"]'::jsonb,
            '6a an edit of a merged field refuses the undo and names the fields');
select t_same('before-try', 'after-try', '6a a refused undo writes nothing');
select t_ok((select undone_at is null from public.game_merge_journal where id = :'j'), '6a and the merge stays undoable');
-- Put the merge's values back: the same undo then works.
update public.games set description = 'A made-up adventure through time.', rating = 9.5 where id = :'A1';
select t_ok(public.undo_game_merge(:'j') ->> 'status' = 'restored', '6a with the merged values back, the undo goes through');
rollback;

-- 6b. An edit of a field the merge did not touch is kept by the undo.
begin;
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
update public.games set title = 'Chrono Quest DX', needs_review = true where id = :'A1';
select t_ok(public.undo_game_merge(:'j') ->> 'status' = 'restored', '6b an edit of a field the merge left alone does not stop the undo');
reset role;
select t_ok((select title = 'Chrono Quest DX' and needs_review and play_status = 'backlog' and rating is null from public.games where id = :'A1')
            and (select title = 'Chrono Quest (Europe)' from public.games where id = :'A2'), '6b the newer title stays; the merged fields are as before');
rollback;

-- 6c. The handheld synced new play of the merged game (the sync's writes, as the service role).
begin;
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
set local role service_role;
update public.game_platforms set esde_playtime_seconds = 9000, esde_playcount = 6, esde_last_played = now(), synced_at = now() where id = :'PA2';
update public.games set esde_playtime_seconds = 9600, esde_playcount = 8, esde_last_played = now(), synced_at = now() where id = :'A1';
set local role authenticated;
select public.undo_game_merge(:'j') as u \gset
select t_ok(:'u'::jsonb ->> 'reason' = 'kept_changed' and :'u'::jsonb -> 'fields' = '["esde_playcount", "esde_playtime_seconds"]'::jsonb,
            '6c play synced since the merge refuses the undo (the summed figures are named; the sync clock, and a last-played time the merge had not changed, are not)');
rollback;

-- 6d. Only the sync's clock moved (a full sync re-sent the same figures): the undo works and keeps the newer clock.
begin;
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
set local role service_role;
update public.games set synced_at = '2026-12-24T08:00:00Z' where id = :'A1';
set local role authenticated;
select t_ok(public.undo_game_merge(:'j') ->> 'status' = 'restored', '6d a moved sync clock alone does not stop the undo');
reset role;
select public.t_keep('clock');
select t_ok(public.t_diff('start', 'clock') = 'games/' || :'A1' || ': synced_at' and (select synced_at = '2026-12-24T08:00:00Z' from public.games where id = :'A1'),
            '6d everything is as before except the kept game''s newer sync clock');
rollback;

-- 6e. A moved variant was deleted, or made the primary one.
begin;
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
delete from public.game_platforms where id = :'PA3';
select public.undo_game_merge(:'j') as u \gset
select t_ok(:'u'::jsonb ->> 'status' = 'refused' and :'u'::jsonb ->> 'reason' = 'variants_changed', '6e a moved variant deleted since refuses the undo');
rollback;
begin;
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
update public.game_platforms set is_primary_variant = false where id = :'PA1';
update public.game_platforms set is_primary_variant = true where id = :'PA2';
select t_ok(public.undo_game_merge(:'j') ->> 'reason' = 'variants_changed', '6e a moved variant made primary since refuses the undo');
rollback;

-- 6f. The kept game was deleted; a game with the removed id exists again.
begin;
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
delete from public.games where id = :'A1';
select t_ok(public.undo_game_merge(:'j') ->> 'reason' = 'kept_gone', '6f the kept game deleted since: refused');
rollback;
begin;
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
reset role;
insert into public.games (id, user_id, title, library) values (:'A2', :'u2', 'Someone else''s row under that id', 'retro');
set local role authenticated;
select t_ok(public.undo_game_merge(:'j') ->> 'reason' = 'removed_exists', '6f a game with the removed copy''s id exists again: refused');
rollback;

-- 6g. The game was scraped again (the moved record replaced by the ScreenScraper function).
begin;
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
set local role service_role;
update public.game_scrape_records set fetched_at = '2026-12-24T09:00:00Z' where game_id = :'A1';
set local role authenticated;
select t_ok(public.undo_game_merge(:'j') ->> 'reason' = 'record_changed', '6g the moved ScreenScraper record replaced since: refused');
rollback;

-- 6h. The plan got the kept game as its link since: the undo leaves it there.
begin;
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
update public.tasks set game_id = :'A1' where id = :'T1';
select public.undo_game_merge(:'j') as u \gset
select t_ok(:'u'::jsonb ->> 'status' = 'restored' and (:'u'::jsonb ->> 'relinked_tasks')::int = 0 and (select game_id = :'A1' from public.tasks where id = :'T1'),
            '6h a task linked anew since the merge keeps its newer link');
rollback;

-- 6i. The two calls ran in different time zones: a time still reads as the same time.
begin;
set local role authenticated;
set local time zone 'Asia/Tokyo';
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
set local time zone 'America/Lima';
select t_ok(public.undo_game_merge(:'j') ->> 'status' = 'restored', '6i a merge in one time zone is undone in another');
reset role;
set local time zone 'UTC';
select t_same('start', 'zones', '6i and every time is back as it was');
rollback;

-- 6j. A plan of the KEPT game that the merge itself closes (211's trigger reads the merged play figures as play):
--     the undo reopens it. The times are relative to now, as the trigger's own checks are.
begin;
insert into public.tasks (id, user_id, title, game_id, created_at) values ('c1000000-0000-4000-8000-000000000002', :'u1', 'Play Chrono Quest on the Odin', :'A1', now() - interval '20 days');
update public.games set last_played_at = now() - interval '10 days' where id = :'A2';
select public.t_keep('with-plan');
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
reset role;
select t_ok((select status = 'done' and completed_at is not null from public.tasks where id = 'c1000000-0000-4000-8000-000000000002')
            and (select jsonb_array_length(snapshot -> 'closed_tasks') = 1 and snapshot -> 'closed_tasks' -> 0 ->> 'status' = 'open'
                        and snapshot -> 'closed_tasks' -> 0 -> 'completed_at' = 'null'::jsonb and snapshot -> 'closed_tasks' -> 0 ->> 'closed_at' is not null
                   from public.game_merge_journal where id = :'j'),
            '6j the merge ticks an open plan of the kept game (the merged play time reads as play) and the journal records it');
set local role authenticated;
select public.undo_game_merge(:'j') as u \gset
reset role;
select t_ok(:'u'::jsonb @> '{"status": "restored", "reopened_plans": 1}'::jsonb
            and (select status = 'open' and completed_at is null from public.tasks where id = 'c1000000-0000-4000-8000-000000000002'), '6j the undo reopens the plan the merge closed');
select t_same('with-plan', 'plan-back', '6j and everything else is as before the merge');
rollback;

-- 6k. The owner touched that plan since (reopened it and ticked it again: another completed_at): it stays done.
begin;
insert into public.tasks (id, user_id, title, game_id, created_at) values ('c1000000-0000-4000-8000-000000000002', :'u1', 'Play Chrono Quest on the Odin', :'A1', now() - interval '20 days');
update public.games set last_played_at = now() - interval '10 days' where id = :'A2';
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
update public.tasks set completed_at = completed_at + interval '1 minute' where id = 'c1000000-0000-4000-8000-000000000002';
select public.undo_game_merge(:'j') as u \gset
reset role;
select t_ok(:'u'::jsonb @> '{"status": "restored", "reopened_plans": 0}'::jsonb
            and (select status = 'done' from public.tasks where id = 'c1000000-0000-4000-8000-000000000002'), '6k a plan the owner closed anew since the merge stays done');
rollback;

-- 6l. The undo's own UPDATE never ticks a plan: a plan dated on the kept game's earlier last-played day, which the
--     last-played time going back would close (211), is open after the undo as it was before it.
begin;
update public.games set last_played_at = now() - interval '5 days' where id = :'A1';
update public.games set last_played_at = now() - interval '2 days', play_seconds = null where id = :'A2';
insert into public.tasks (id, user_id, title, game_id, created_at) values ('c1000000-0000-4000-8000-000000000003', :'u1', 'A plan from before that play', :'A1', now() - interval '9 days');
insert into public.time_blocks (id, user_id, date, title, start_time, duration_minutes, task_id)
values ('c2000000-0000-4000-8000-000000000003', :'u1', ((now() - interval '5 days') at time zone 'Europe/Oslo')::date, 'A plan from before that play', '19:00', 60, 'c1000000-0000-4000-8000-000000000003');
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
reset role;
select t_ok((select status = 'open' from public.tasks where id = 'c1000000-0000-4000-8000-000000000003'), '6l the merge leaves this plan open (its day is not the merged last-played day)');
set local role authenticated;
select public.undo_game_merge(:'j') as u \gset
reset role;
select t_ok(:'u'::jsonb ->> 'status' = 'restored' and (select status = 'open' and completed_at is null from public.tasks where id = 'c1000000-0000-4000-8000-000000000003'),
            '6l the undo, which sets the last-played time back to that day, does not tick it');
rollback;

-- 6m. The last-line guard: a snapshot whose removed game is not a retro game is not one a merge wrote.
begin;
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
reset role;
update public.game_merge_journal set snapshot = jsonb_set(snapshot, '{removed,library}', '"steam"') where id = :'j';
set local role authenticated;
select t_refused(format('select public.undo_game_merge(%L)', :'j'), '22023', '6m a snapshot that would bring back a Steam row is refused');
reset role;
update public.game_merge_journal set snapshot = jsonb_set(jsonb_set(snapshot, '{removed,library}', '"retro"'), '{kept,before,title}', '"Forged"') where id = :'j';
set local role authenticated;
select t_refused(format('select public.undo_game_merge(%L)', :'j'), '22023', '6m and one that names a column the merge never sets (the title)');
rollback;

-- ── 7. Whose merge it is ─────────────────────────────────────────────────────
begin;
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
select t_refused(format('select public.merge_games(%L, %L)', :'A1', :'X1'), 'P0002', '7 merging another account''s game into one''s own is refused');
select t_refused(format('select public.merge_games(%L, %L)', :'X1', :'X2'), 'P0002', '7 merging two games of another account is refused');
select t_refused(format('select public.merge_games(%L, %L)', :'A1', :'S1'), '22023', '7 a Steam row is never merged');
select t_refused(format('select public.merge_games(%L, %L)', :'A1', :'A1'), '22023', '7 a game is not merged with itself');
select set_config('request.jwt.claim.sub', :'u2', true);
select public.t_keep('before-other');
select public.undo_game_merge(:'j') as u \gset
select t_ok(:'u'::jsonb = '{"status": "refused", "reason": "gone"}'::jsonb, '7 another account undoing this merge gets "gone", the same as an id that never existed');
select t_ok(public.undo_game_merge('e9000000-0000-4000-8000-000000000009') = '{"status": "refused", "reason": "gone"}'::jsonb, '7 an unknown id answers "gone"');
select t_ok((select count(*) = 0 from public.game_merge_journal), '7 another account reads none of this account''s merges');
select t_same('before-other', 'after-other', '7 and nothing was written');
select public.merge_games(:'X1', :'X2') ->> 'journal_id' as jx \gset
select t_ok((select description = 'Another account''s text.' from public.games where id = :'X1') and public.undo_game_merge(:'jx') ->> 'status' = 'restored', '7 the other account merges and undoes its own games');
select set_config('request.jwt.claim.sub', '', true);
select t_refused(format('select public.merge_games(%L, %L)', :'B1', :'B2'), '42501', '7 a call with no account is refused (merge)');
select t_refused(format('select public.undo_game_merge(%L)', :'j'), '42501', '7 a call with no account is refused (undo)');
set local role anon;
select t_refused(format('select public.merge_games(%L, %L)', :'B1', :'B2'), '42501', '7 anon cannot call merge_games');
select t_refused(format('select public.undo_game_merge(%L)', :'j'), '42501', '7 anon cannot call undo_game_merge');
rollback;
select t_same('start', 'now', '7 after all of sections 6 and 7 the library is as at the start (the other account''s rows too)');
select t_ok((select count(*) = 0 from public.game_merge_journal where user_id = :'u2'), '7 no journal row of the other account is left');

-- ── 8. Thirty days ───────────────────────────────────────────────────────────
begin;
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
reset role;
update public.game_merge_journal set created_at = now() - interval '31 days' where id = :'j';
set local role authenticated;
select public.merge_games(:'B1', :'B2') ->> 'journal_id' as j2 \gset
select t_ok(public.undo_game_merge(:'j') = '{"status": "refused", "reason": "gone"}'::jsonb and public.undo_game_merge(:'j2') ->> 'status' = 'restored',
            '8 a merge older than 30 days is removed from the journal by the next merge and can no longer be undone; the new one can');
rollback;
-- The 30 days hold in the undo itself, with no later merge to delete the row.
begin;
set local role authenticated;
select public.merge_games(:'A1', :'A2') ->> 'journal_id' as j \gset
reset role;
select public.t_keep('merged-45');
update public.game_merge_journal set created_at = now() - interval '45 days' where id = :'j';
set local role authenticated;
select t_ok(public.undo_game_merge(:'j') = '{"status": "refused", "reason": "gone"}'::jsonb, '8 a 45-day-old merge is refused as gone, though its row is still there');
reset role;
select t_same('merged-45', 'still-merged', '8 and nothing was written');
update public.game_merge_journal set created_at = now() - interval '29 days' where id = :'j';
set local role authenticated;
select t_ok(public.undo_game_merge(:'j') ->> 'status' = 'restored', '8 a 29-day-old merge is undone');
rollback;

-- ── 9. What the catalogue says ───────────────────────────────────────────────
select t_ok((select relrowsecurity from pg_class where oid = 'public.game_merge_journal'::regclass)
            and (select count(*) = 1 from pg_policies where tablename = 'game_merge_journal' and cmd = 'SELECT' and permissive = 'PERMISSIVE')
            and (select count(*) = 1 from pg_policies where tablename = 'game_merge_journal' and policyname = 'app_owner_lock' and permissive = 'RESTRICTIVE')
            and (select count(*) = 2 from pg_policies where tablename = 'game_merge_journal'), '9 the journal: row level security, one read policy, the owner lock, no write policy');
select t_ok(not has_table_privilege('authenticated', 'public.game_merge_journal', 'select, insert, update, delete')
            and not has_any_column_privilege('anon', 'public.game_merge_journal', 'select')
            and has_column_privilege('authenticated', 'public.game_merge_journal', 'removed_title', 'select')
            and not has_column_privilege('authenticated', 'public.game_merge_journal', 'snapshot', 'select')
            and not has_any_column_privilege('authenticated', 'public.game_merge_journal', 'insert, update'),
            '9 the browser reads the light columns only and writes nothing; anon nothing');
select t_ok((select count(*) = 0 from pg_constraint where conrelid = 'public.game_merge_journal'::regclass and contype = 'f' and confrelid = 'public.games'::regclass)
            and (select count(*) = 0 from pg_trigger where tgrelid = 'public.game_merge_journal'::regclass and not tgisinternal), '9 no foreign key to games and no trigger on the journal');
select t_ok((select count(*) = 1 from pg_proc where proname = 'merge_games' and pronamespace = 'public'::regnamespace)
            and (select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = 'public.merge_games(uuid, uuid, uuid)'::regprocedure)
            and (select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = 'public.undo_game_merge(uuid)'::regprocedure),
            '9 one merge_games (three arguments) and undo_game_merge, both SECURITY DEFINER with search_path ''''');
select t_ok(not has_function_privilege('anon', 'public.merge_games(uuid, uuid, uuid)', 'execute') and not has_function_privilege('anon', 'public.undo_game_merge(uuid)', 'execute')
            and has_function_privilege('authenticated', 'public.merge_games(uuid, uuid, uuid)', 'execute') and has_function_privilege('authenticated', 'public.undo_game_merge(uuid)', 'execute'),
            '9 the signed-in app may call both; anon neither');
