-- The library as the RP6 sync left it, before migration 240 runs (verify-db-esde-sync-v2.mjs: base.sql, 089, 093,
-- this file, then 240 twice). Accounts 1 and 2 are allowed, 3 is not. 240 seeds a baseline for every ES-DE variant
-- here (null figures as 0, at its synced_at) and none for p5, which has no ES-DE path.
insert into public.games (id, user_id, title) values
  ('a0000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000001', 'Sonic the Hedgehog 3'),
  ('a0000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000001', 'Contra'),
  ('a0000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000002', 'Tetris'),
  ('a0000000-0000-4000-8000-000000000004', '00000000-0000-0000-0000-000000000003', 'Pong'),
  ('a0000000-0000-4000-8000-000000000005', '00000000-0000-0000-0000-000000000001', 'A game added by hand');
insert into public.game_platforms (id, user_id, game_id, system, esde_system, esde_path, esde_playcount, esde_playtime_seconds,
                                  esde_last_played, synced_at) values
  ('b0000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000001', 'a0000000-0000-4000-8000-000000000001',
   'genesis', 'genesis', './Sonic 3.md', 2, 600, '2026-12-01T20:00:00Z', now() - interval '20 days'),
  ('b0000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000001', 'a0000000-0000-4000-8000-000000000002',
   'nes', 'nes', './Contra.nes', null, null, null, now() - interval '20 days'),
  ('b0000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000002', 'a0000000-0000-4000-8000-000000000003',
   'gb', 'gb', './Tetris.gb', 1, 100, '2026-12-01T20:00:00Z', now() - interval '20 days'),
  ('b0000000-0000-4000-8000-000000000004', '00000000-0000-0000-0000-000000000003', 'a0000000-0000-4000-8000-000000000004',
   'atari2600', 'atari2600', './Pong.a26', 1, 60, '2026-12-01T20:00:00Z', now() - interval '20 days'),
  ('b0000000-0000-4000-8000-000000000005', '00000000-0000-0000-0000-000000000001', 'a0000000-0000-4000-8000-000000000005',
   'PC', null, null, null, null, null, null);
