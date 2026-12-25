-- Migration 247's scenarios (a ROM file's size and hashes on its variant), after the esde-sync-v2 base and seed
-- (scripts/db-tests/esde-sync-v2), the real 089, 093, 144 and 240, and 247 twice. The esde-sync function's writes run
-- as service_role, the app's as `authenticated` under row level security and the owner lock. Made-up values only.
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
grant execute on function public.t_ok(boolean, text) to anon, authenticated, service_role;
select public.owner_lock_apply('public.games');
select public.owner_lock_apply('public.game_platforms');

\set P1 'b0000000-0000-4000-8000-000000000001'
\set P2 'b0000000-0000-4000-8000-000000000002'

-- The four facts of a file, and the file inside a ZIP beside them.
create function public.t_file() returns jsonb language sql immutable as $$
  select jsonb_build_object('size', 749652, 'crc32', '50abc90a', 'md5', repeat('a', 32), 'sha1', repeat('b', 40)) $$;
create function public.t_zip() returns jsonb language sql immutable as $$
  select public.t_file() || '{"content_size": 1048576, "content_crc32": "7b905383"}'::jsonb $$;
create function public.t_refused(v jsonb, msg text) returns void language plpgsql as $$
begin
  update public.game_platforms set esde_rom_hashes = v where id = 'b0000000-0000-4000-8000-000000000001';
  perform public.t_ok(false, 'refused: ' || msg);
exception when check_violation then
  perform public.t_ok(true, 'refused: ' || msg);
end $$;
grant execute on function public.t_file(), public.t_zip(), public.t_refused(jsonb, text) to authenticated, service_role;

-- ── 1. What 247 made (after two runs) ─────────────────────────────────────────
select t_ok((select count(*) from information_schema.columns where table_schema = 'public' and column_name = 'esde_rom_hashes') = 1
            and exists (select 1 from information_schema.columns where table_name = 'game_platforms' and column_name = 'esde_rom_hashes'
                         and data_type = 'jsonb' and is_nullable = 'YES' and column_default is null),
            'one nullable jsonb column, on the variant only (nothing on games)');
select t_ok((select count(*) from pg_constraint where conrelid = 'public.game_platforms'::regclass and conname = 'game_platforms_esde_rom_hashes_shape' and convalidated) = 1,
            'its shape check is there once, and validated');
select t_ok((select count(*) from public.game_platforms where esde_rom_hashes is not null) = 0, 'no existing row was changed');

-- ── 2. The shape ──────────────────────────────────────────────────────────────
update public.game_platforms set esde_rom_hashes = public.t_file() where id = :'P1';
select t_ok((select esde_rom_hashes from public.game_platforms where id = :'P1') = public.t_file(), 'the four facts of a file are taken');
update public.game_platforms set esde_rom_hashes = public.t_zip() where id = :'P1';
update public.game_platforms set esde_rom_hashes = public.t_file() || '{"size": 0}' where id = :'P1';
update public.game_platforms set esde_rom_hashes = public.t_file() || '{"size": 9007199254740991}' where id = :'P1';
update public.game_platforms set esde_rom_hashes = null where id = :'P1';
select t_ok(true, 'so are the six of a ZIP, a size of zero, the biggest whole number a browser holds, and null');

select t_refused('null', 'a JSON null (the column''s own null is the one way to say "not known")');
select t_refused('"50abc90a"', 'text');
select t_refused('7', 'a number');
select t_refused('true', 'true');
select t_refused('[]', 'a list');
select t_refused(jsonb_build_array(public.t_file()), 'a list with the facts in it');
select t_refused('{}', 'an empty object');
select t_refused(public.t_file() - k, 'no ' || k) from unnest(array['size', 'crc32', 'md5', 'sha1']) k;
select t_refused(public.t_zip() - k, 'a ZIP''s ' || k || ' missing beside the other') from unnest(array['content_size', 'content_crc32']) k;
select t_refused(public.t_file() || jsonb_build_object(k, null), k || ' that is null') from unnest(array['size', 'crc32', 'md5', 'sha1', 'content_size', 'content_crc32']) k;
select t_refused(public.t_file() || '{"note": "x"}', 'an unknown key');
select t_refused(public.t_file() || jsonb_build_object('url', 'https://example.com', 'x', repeat('y', 100000)), 'a link and a long text');
select t_refused(public.t_file() || '{"size": -1}', 'a negative size');
select t_refused(public.t_file() || '{"size": 1.5}', 'half a byte');
select t_refused(public.t_file() || '{"size": 1e30}', 'a size no file has');
select t_refused(public.t_file() || '{"size": "749652"}', 'a size as text');
select t_refused(public.t_file() || '{"size": {"a": 1}}', 'a size that is an object');
select t_refused(public.t_file() || '{"crc32": 12345678}', 'a CRC as a number');
select t_refused(public.t_file() || '{"crc32": "50abc90"}', 'a CRC one short');
select t_refused(public.t_file() || '{"crc32": "50abc90a0"}', 'a CRC one long');
select t_refused(public.t_file() || '{"crc32": "50ABC90A"}', 'a CRC in capitals');
select t_refused(public.t_file() || '{"crc32": "50abc90g"}', 'a CRC that is not hex');
select t_refused(public.t_file() || jsonb_build_object('crc32', E'50abc90a\n'), 'a CRC with a line break after it');
select t_refused(public.t_file() || jsonb_build_object('md5', repeat('a', 31) || '&'), 'an MD5 with a parameter mark');
select t_refused(public.t_file() || jsonb_build_object('sha1', repeat('b', 41)), 'a SHA1 one long');
select t_refused(public.t_zip() || '{"content_crc32": "7B905383"}', 'an inner CRC in capitals');

-- ── 3. The sync writes it, and only it ────────────────────────────────────────
create temp table before_sync as
  select (to_jsonb(p) - 'updated_at' - 'esde_rom_hashes') as platform, (select to_jsonb(g) from public.games g where g.id = p.game_id) as game,
         (select to_jsonb(b) from public.esde_play_baseline b where b.platform_id = p.id) as baseline
  from public.game_platforms p where p.id = :'P1';
set role service_role;
update public.game_platforms set esde_rom_hashes = public.t_zip() where id = :'P1' and user_id = '00000000-0000-0000-0000-000000000001';
reset role;
select t_ok((select esde_rom_hashes from public.game_platforms where id = :'P1') = public.t_zip(), 'the sync''s write (service role) lands');
select t_ok((select count(*) from public.game_play_sessions) = 0, '…and is no play session');
select t_ok((select b.platform = (to_jsonb(p) - 'updated_at' - 'esde_rom_hashes') and b.game = (select to_jsonb(g) from public.games g where g.id = p.game_id)
                and b.baseline = (select to_jsonb(x) from public.esde_play_baseline x where x.platform_id = p.id)
              from before_sync b, public.game_platforms p where p.id = :'P1'),
            '…with the variant''s other columns, the game and the play baseline as they were');
set role service_role;
do $$ begin
  update public.game_platforms set esde_rom_hashes = '{"size": 1}' where id = 'b0000000-0000-4000-8000-000000000001';
  perform public.t_ok(false, 'the check holds for the service role too');
exception when check_violation then perform public.t_ok(true, 'the check holds for the service role too');
end $$;
reset role;

-- ── 4. The browser ────────────────────────────────────────────────────────────
set role authenticated;
select set_config('test.uid', '00000000-0000-0000-0000-000000000001', false);
select t_ok((select esde_rom_hashes ->> 'crc32' from public.game_platforms where id = :'P1') = '50abc90a', 'the owner reads their own (One game''s form)');
update public.game_platforms set esde_rom_hashes = public.t_file() where id = :'P2';
select t_ok((select esde_rom_hashes from public.game_platforms where id = :'P2') = public.t_file(), 'the owner can write their row, as every column of it: so the function checks it again before use');
select t_refused(public.t_file() || '{"note": "x"}', 'the browser''s other shape');
update public.game_platforms set esde_rom_hashes = public.t_file() where user_id <> '00000000-0000-0000-0000-000000000001';
select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false);
select t_ok((select count(*) from public.game_platforms where esde_rom_hashes is not null) = 0, 'another account sees none of it, and its rows were not written');
reset role;
select t_ok((select count(*) from public.game_platforms where esde_rom_hashes is not null) = 2, 'only the two rows of the first account hold hashes');

-- ── 5. Delete's Undo brings it back ───────────────────────────────────────────
set role authenticated;
select set_config('test.uid', '00000000-0000-0000-0000-000000000001', false);
do $$
declare snap jsonb;
begin
  snap := public.app_delete_rows('games', array['a0000000-0000-4000-8000-000000000001']);
  perform public.t_ok(not exists (select 1 from public.game_platforms where id = 'b0000000-0000-4000-8000-000000000001'), 'a deleted game takes its variant along');
  perform public.app_restore_rows(snap, '{}'::jsonb);
  perform public.t_ok((select esde_rom_hashes from public.game_platforms where id = 'b0000000-0000-4000-8000-000000000001') = public.t_zip(), '…and Undo puts it back with its hashes');
end $$;
reset role;
