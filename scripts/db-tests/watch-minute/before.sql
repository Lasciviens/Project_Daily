-- BEFORE migration 241 (scripts/verify-db-watch-minute.mjs runs this on the live item chain with the real 149 / 161 /
-- 184 / 211 / 216 / 219, before 241 is applied). Two jobs:
--   1. It shows the trap on 216 as it is live: a plan ticked at a time with seconds, its watch moved to Trakt's whole
--      minute by the pull, then the plan reopened — the untick no longer finds "the watch the tick wrote" and leaves
--      it (and its Trakt play). docs/integrations/trakt.md → Traps.
--   2. It leaves behind what a live database holds when 241 arrives: ledger rows and watches written by the REAL 216,
--      with second-precise dates. scenarios.sql unticks them after 241.
-- Setup and checks run as the superuser; app writes as `authenticated` (the owner, test.uid unset); the pull's write
-- as the sync (app.trakt_sync, what 184 reads for trakt-api's service-role request). Made-up titles only.
create or replace function public.wm_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
grant execute on function public.wm_ok(boolean, text) to authenticated, service_role;
create table public.wm_keep (k text primary key, v jsonb);
grant all on public.wm_keep to authenticated, service_role;
create or replace function public.wm_id(p_k text) returns uuid language sql as $$
  select (v ->> 'taskId')::uuid from public.wm_keep where k = p_k
$$;
grant execute on function public.wm_id(text) to authenticated, service_role;
-- A plan of a movie, an episode or a whole show (the item screen's save with its link, 210), on a day.
create or replace function public.wm_plan(p_k text, p_title text, p_link jsonb, p_date date default date '2026-11-28') returns uuid language plpgsql as $$
declare r jsonb;
begin
  r := public.app_save_item(jsonb_build_object('title', p_title, 'domain', 'personal', 'priority', 'medium', 'date', p_date::text,
         'time', '19:00', 'durationMinutes', 60, 'google', 'none', 'today', '2026-11-25'), p_link);
  insert into public.wm_keep values (p_k, r) on conflict (k) do update set v = excluded.v;
  return (r ->> 'taskId')::uuid;
end $$;
grant execute on function public.wm_plan(text, text, jsonb, date) to authenticated;
create or replace function public.wm_movie(p_entry uuid) returns jsonb language sql as $$
  select jsonb_build_object('kind', 'movie', 'id', p_entry::text)
$$;
grant execute on function public.wm_movie(uuid) to authenticated;
-- A tick at a given time (the reopen toast's Undo writes completed_at the same way), and any other status.
create or replace function public.wm_tick(p_task uuid, p_at timestamptz) returns void language sql as $$
  update public.tasks set status = 'done', completed_at = p_at where id = p_task
$$;
grant execute on function public.wm_tick(uuid, timestamptz) to authenticated;
create or replace function public.wm_set(p_task uuid, p_status text) returns void language sql as $$
  update public.tasks set status = p_status where id = p_task
$$;
grant execute on function public.wm_set(uuid, text) to authenticated;
-- What the checks read, as the superuser sees it (the outbox and the ledger are not the browser's).
create or replace function public.wm_task(p uuid) returns public.tasks language sql security definer set search_path = '' as $$
  select * from public.tasks where id = p
$$;
grant execute on function public.wm_task(uuid) to authenticated, service_role;
create or replace function public.wm_film(p uuid) returns public.user_movie_entries language sql security definer set search_path = '' as $$
  select * from public.user_movie_entries where id = p
$$;
grant execute on function public.wm_film(uuid) to authenticated, service_role;
create or replace function public.wm_show(p uuid) returns public.user_tv_entries language sql security definer set search_path = '' as $$
  select * from public.user_tv_entries where id = p
$$;
grant execute on function public.wm_show(uuid) to authenticated, service_role;
create or replace function public.wm_watches(p_entry uuid) returns setof public.media_watches language sql security definer set search_path = '' as $$
  select * from public.media_watches where movie_entry_id = p_entry order by watched_at nulls first, created_at, id
$$;
grant execute on function public.wm_watches(uuid) to authenticated, service_role;
create or replace function public.wm_ep_watches(p_series uuid, p_s int, p_e int) returns setof public.media_watches language sql security definer set search_path = '' as $$
  select * from public.media_watches where kind = 'episode' and tv_series_id = p_series and season_number = p_s and episode_number = p_e
   order by watched_at, created_at, id
$$;
grant execute on function public.wm_ep_watches(uuid, int, int) to authenticated, service_role;
create or replace function public.wm_effect(p_task uuid, p_effect text) returns public.task_link_effects language sql security definer set search_path = '' as $$
  select * from public.task_link_effects where task_id = p_task and effect = p_effect
$$;
grant execute on function public.wm_effect(uuid, text) to authenticated, service_role;
create or replace function public.wm_outbox(p_op text, p_key text) returns setof public.trakt_outbox language sql security definer set search_path = '' as $$
  select * from public.trakt_outbox where op = p_op and item_key = p_key order by seq
$$;
grant execute on function public.wm_outbox(text, text) to authenticated, service_role;
create or replace function public.wm_clear() returns void language sql security definer set search_path = '' as $$
  delete from public.trakt_outbox
$$;
grant execute on function public.wm_clear() to authenticated, service_role;
-- The Trakt pull's write on one watch (trakt-api's applyWatchPlan: an upsert by id with Trakt's date and play id).
create or replace function public.wm_pull(p_watch uuid, p_at timestamptz, p_history bigint) returns void language plpgsql as $$
declare v_prev text := current_setting('app.trakt_sync', true);
begin
  perform set_config('app.trakt_sync', 'on', true);
  update public.media_watches set watched_at = p_at, trakt_history_id = p_history where id = p_watch;
  perform set_config('app.trakt_sync', coalesce(v_prev, ''), true);
end $$;
revoke all on function public.wm_pull(uuid, timestamptz, bigint) from public;

-- How the live database holds 050's show-progress function before 241: SECURITY DEFINER, no search_path of its own.
insert into public.wm_keep values ('progress_before', (select jsonb_build_object('definer', prosecdef, 'pinned', proconfig is not null)
  from pg_proc where oid = 'public.sync_tv_entry_progress()'::regprocedure));

-- ── The library: the owner's films and one show (Trakt connected, its whole history read) ──
update public.trakt_sync_state set history_synced_at = now() where user_id = '00000000-0000-0000-0000-000000000001';
insert into public.movies (id, tmdb_id, title) values
  ('d0000000-0000-0000-0000-000000000001', 9701, 'Minute One'),
  ('d0000000-0000-0000-0000-000000000002', 9702, 'Minute Two'),
  ('d0000000-0000-0000-0000-000000000003', 9703, 'Minute Three'),
  ('d0000000-0000-0000-0000-000000000004', 9704, 'Minute Four'),
  ('d0000000-0000-0000-0000-000000000005', 9705, 'Minute Five'),
  ('d0000000-0000-0000-0000-000000000006', 9706, 'Minute Six'),
  ('d0000000-0000-0000-0000-000000000007', 9707, 'Minute Seven'),
  ('d0000000-0000-0000-0000-000000000008', 9708, 'Minute Eight'),
  ('d0000000-0000-0000-0000-000000000009', 9709, 'Minute Nine'),
  ('d0000000-0000-0000-0000-000000000010', 9710, 'Minute Ten'),
  ('d0000000-0000-0000-0000-000000000011', 9711, 'Minute Eleven'),
  ('d0000000-0000-0000-0000-000000000012', 9712, 'Minute Twelve'),
  ('d0000000-0000-0000-0000-000000000013', 9713, 'Minute Thirteen'),
  ('d0000000-0000-0000-0000-000000000014', 9714, 'Minute Fourteen');
insert into public.user_movie_entries (id, user_id, title, movie_id, status)
select ('d1000000-0000-0000-0000-0000000000' || right(m.id::text, 2))::uuid, '00000000-0000-0000-0000-000000000001', m.title, m.id, 'wishlist'
  from public.movies m where m.tmdb_id between 9701 and 9714;
insert into public.tv_series (id, tmdb_id, title) values
  ('d2000000-0000-0000-0000-000000000001', 9751, 'Minute Show'),
  ('d2000000-0000-0000-0000-000000000002', 9752, 'Second Show'),
  ('d2000000-0000-0000-0000-000000000003', 9753, 'Third Show');
insert into public.user_tv_entries (id, user_id, title, tv_series_id, status) values
  ('d3000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Minute Show', 'd2000000-0000-0000-0000-000000000001', 'watching'),
  ('d3000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'Second Show', 'd2000000-0000-0000-0000-000000000002', 'watching'),
  ('d3000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'Third Show', 'd2000000-0000-0000-0000-000000000003', 'watching');
-- The tick time used throughout: a few minutes ago, 37 seconds into its minute (what a tap on the phone gives).
insert into public.wm_keep values ('tick', to_jsonb(date_trunc('minute', now()) - interval '5 minutes' + interval '37 seconds'));
create or replace function public.wm_at() returns timestamptz language sql as $$
  select (v #>> '{}')::timestamptz from public.wm_keep where k = 'tick'
$$;
grant execute on function public.wm_at() to authenticated, service_role;
select wm_clear();

-- ═══ B. The trap, on 216 as it is live ═══════════════════════════════════════
-- A film: ticked at hh:mm:37 → the add goes to Trakt → Trakt keeps hh:mm:00 → the pull links the watch (date order)
-- and Trakt's date wins → the plan is reopened.
set role authenticated;
select wm_plan('trap', 'Watch: Minute One', wm_movie('d1000000-0000-0000-0000-000000000001'));
select wm_tick(wm_id('trap'), wm_at());
reset role;
select wm_ok((select count(*) from wm_watches('d1000000-0000-0000-0000-000000000001')) = 1
        and (select watched_at = wm_at() and extract(second from watched_at) = 37 from wm_watches('d1000000-0000-0000-0000-000000000001'))
        and ((wm_effect(wm_id('trap'), 'movie_watched')).after ->> 'watched_at')::timestamptz = wm_at()
        and (select (payload ->> 'watched_at')::timestamptz from wm_outbox('history_add', 'movie:9701')) = wm_at(),
  'B1 before 241: the tick''s watch, its ledger row and the add queued for Trakt all carry the tick''s seconds (:37)');
select wm_pull((select id from wm_watches('d1000000-0000-0000-0000-000000000001')), date_trunc('minute', wm_at()), 8101);
select wm_ok((select watched_at = date_trunc('minute', wm_at()) and trakt_history_id = 8101 and source = 'app' from wm_watches('d1000000-0000-0000-0000-000000000001')),
  'B1 the pull links the watch to its play and moves it to Trakt''s whole minute (still the app''s watch)');
select wm_clear();
set role authenticated;
select wm_set(wm_id('trap'), 'open');
reset role;
select wm_ok((wm_task(wm_id('trap'))).status = 'open'
        and (select count(*) from wm_watches('d1000000-0000-0000-0000-000000000001')) = 1
        and (wm_film('d1000000-0000-0000-0000-000000000001')).status = 'completed'
        and not exists (select 1 from wm_outbox('history_remove_play', 'movie:9701'))
        and (wm_effect(wm_id('trap'), 'movie_watched')).task_id is null,
  'B2 THE TRAP (216 alone): the plan is reopened, but the watch stays, the film stays Completed and nothing is removed on Trakt — hh:mm:00 is not "the tick''s date" hh:mm:37 any more, and the ledger has forgotten it');
-- An episode: the same comparison, the same result.
set role authenticated;
select wm_plan('trap_ep', 'Watch S1E1', '{"kind":"tv","id":"d3000000-0000-0000-0000-000000000001","season":1,"episode":1}');
select wm_tick(wm_id('trap_ep'), wm_at());
reset role;
select wm_pull((select id from wm_ep_watches('d2000000-0000-0000-0000-000000000001', 1, 1)), date_trunc('minute', wm_at()), 8102);
select wm_clear();
set role authenticated;
select wm_set(wm_id('trap_ep'), 'open');
reset role;
select wm_ok((select count(*) from wm_ep_watches('d2000000-0000-0000-0000-000000000001', 1, 1)) = 1
        and not exists (select 1 from wm_outbox('history_remove_play', 'ep:9751:1:1'))
        and (wm_effect(wm_id('trap_ep'), 'episode_watched')).task_id is null,
  'B3 THE TRAP for an episode (216 alone): reopened, the episode''s watch and its Trakt play stay');

-- ═══ L. What a live database holds when 241 arrives (written by the real 216, second-precise) ═══
set role authenticated;
-- L1 ticked, not pulled yet: the watch and the ledger at hh:mm:37.
select wm_plan('old_plain', 'Watch: Minute Two', wm_movie('d1000000-0000-0000-0000-000000000002'));
select wm_tick(wm_id('old_plain'), wm_at());
-- L2 ticked, then pulled: the watch at Trakt's minute and linked, the ledger still at hh:mm:37 (the trap's state).
select wm_plan('old_pulled', 'Watch: Minute Three', wm_movie('d1000000-0000-0000-0000-000000000003'));
select wm_tick(wm_id('old_pulled'), wm_at());
-- L3 the same for an episode of a show on Wishlist (the tick moved it to Watching and set its start).
update public.user_tv_entries set status = 'wishlist' where id = 'd3000000-0000-0000-0000-000000000002';
select wm_plan('old_ep', 'Watch S1E2', '{"kind":"tv","id":"d3000000-0000-0000-0000-000000000002","season":1,"episode":2}');
select wm_tick(wm_id('old_ep'), wm_at());
-- L4 ticked, then the owner re-dated the watch on the Media page (another day): the owner's watch now.
select wm_plan('old_redated', 'Watch: Minute Four', wm_movie('d1000000-0000-0000-0000-000000000004'));
select wm_tick(wm_id('old_redated'), wm_at());
update public.media_watches set watched_at = '2026-11-20 21:00:00+01' where movie_entry_id = 'd1000000-0000-0000-0000-000000000004';
-- L5 ticked while Trakt already had the owner's own play of that film that day (the add was held back): the pull
--    linked the tick's watch to that play, at Trakt's time — two hours earlier.
select wm_plan('old_owners', 'Watch: Minute Five', wm_movie('d1000000-0000-0000-0000-000000000005'));
select wm_tick(wm_id('old_owners'), wm_at());
-- L6 a watch marked on the Media page a moment before 241 arrived (no plan): hh:mm:37, not pulled yet.
insert into public.media_watches (user_id, kind, movie_entry_id, watched_at) values
  ('00000000-0000-0000-0000-000000000001', 'movie', 'd1000000-0000-0000-0000-000000000009', wm_at());
reset role;
select wm_pull((select id from wm_watches('d1000000-0000-0000-0000-000000000003')), date_trunc('minute', wm_at()), 8103);
select wm_pull((select id from wm_ep_watches('d2000000-0000-0000-0000-000000000002', 1, 2)), date_trunc('minute', wm_at()), 8104);
select wm_pull((select id from wm_watches('d1000000-0000-0000-0000-000000000005')), date_trunc('minute', wm_at()) - interval '2 hours', 8105);
select wm_ok((select watched_at = wm_at() and trakt_history_id is null from wm_watches('d1000000-0000-0000-0000-000000000002'))
        and (select watched_at = wm_at() from wm_watches('d1000000-0000-0000-0000-000000000009'))
        and (select watched_at = date_trunc('minute', wm_at()) and trakt_history_id = 8103 from wm_watches('d1000000-0000-0000-0000-000000000003'))
        and (select watched_at = date_trunc('minute', wm_at()) and trakt_history_id = 8104 from wm_ep_watches('d2000000-0000-0000-0000-000000000002', 1, 2))
        and (select count(*) from public.task_link_effects x where x.task_id in (wm_id('old_plain'), wm_id('old_pulled'), wm_id('old_ep'), wm_id('old_redated'), wm_id('old_owners'))
                and extract(second from (x.after ->> 'watched_at')::timestamptz) = 37) = 5,
  'L setup: five plans ticked before 241 — their ledger rows hold hh:mm:37; one tick''s watch and a Media page watch still do, two were moved to the minute by the pull');
insert into public.wm_keep values ('rows_before', (select jsonb_agg(to_jsonb(w) order by w.id) from public.media_watches w));
select wm_clear();
