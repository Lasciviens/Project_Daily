-- AFTER migration 241 ran twice (scripts/verify-db-watch-minute.mjs), on the database before.sql left: watches and
-- ledger rows written by the real 216 before 241, second-precise. A watch's time is a whole minute, as Trakt keeps it.
-- Setup and checks run as the superuser; app writes as `authenticated` (the owner); the pull's write as the sync
-- (wm_pull). wm_at() is the tick time before.sql used: a few minutes ago, 37 seconds into its minute.

-- ═══ M. The migration changed no row ═════════════════════════════════════════
select wm_ok((select jsonb_agg(to_jsonb(w) order by w.id) from public.media_watches w) = (select v from public.wm_keep where k = 'rows_before'),
  'M1 241 ran twice and changed no watch: every row is exactly as before it (no re-date, so no Trakt link dropped)');
select wm_ok((select watched_at = wm_at() and extract(second from watched_at) = 37 from wm_watches('d1000000-0000-0000-0000-000000000002')),
  'M1 a watch written before 241 still carries its seconds');
select wm_ok((select v ->> 'pinned' = 'false' from public.wm_keep where k = 'progress_before')
        and (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.sync_tv_entry_progress()'::regprocedure),
  'M2 050''s show-progress function had no search_path of its own before 241 (it ran under its caller''s); 241 pinned it: SECURITY DEFINER, search_path ''''');

-- ═══ S. Every writer's watch is stored at its whole minute ════════════════════
-- The Media page: a movie's watch, written "now" with seconds and milliseconds.
select wm_clear();
set role authenticated;
insert into public.media_watches (user_id, kind, movie_entry_id, watched_at) values
  ('00000000-0000-0000-0000-000000000001', 'movie', 'd1000000-0000-0000-0000-000000000006', '2026-12-01 20:15:37.482+00');
reset role;
select wm_ok((select watched_at = '2026-12-01 20:15:00+00' and source = 'app' and trakt_history_id is null from wm_watches('d1000000-0000-0000-0000-000000000006')),
  'S1 a watch inserted with seconds (20:15:37.482) is stored on the minute (20:15:00)');
select wm_ok((select (payload ->> 'watched_at')::timestamptz from wm_outbox('history_add', 'movie:9706')) = '2026-12-01 20:15:00+00'
        and (wm_film('d1000000-0000-0000-0000-000000000006')).watched_at = '2026-12-01 20:15:00+00'
        and (wm_film('d1000000-0000-0000-0000-000000000006')).status = 'completed',
  'S1 Trakt is sent that minute, and the film''s own date (the cache) holds it too');
-- An episode with no row yet (Watched again on an unwatched episode, a plan's tick, the pull): the before trigger
-- makes its episode row, and the show-progress function fires on that insert — both with search_path '' (G below).
set role authenticated;
insert into public.media_watches (user_id, kind, tv_series_id, season_number, episode_number, watched_at) values
  ('00000000-0000-0000-0000-000000000001', 'episode', 'd2000000-0000-0000-0000-000000000003', 1, 1, '2026-12-01 20:15:59.999+00');
reset role;
select wm_ok((select watched_at = '2026-12-01 20:15:00+00' from wm_ep_watches('d2000000-0000-0000-0000-000000000003', 1, 1))
        and (select watched_at = '2026-12-01 20:15:00+00' from public.user_tv_episodes where tv_series_id = 'd2000000-0000-0000-0000-000000000003' and season_number = 1 and episode_number = 1)
        and (wm_show('d3000000-0000-0000-0000-000000000003')).current_episode = 1
        and (select (payload ->> 'watched_at')::timestamptz from wm_outbox('history_add', 'ep:9753:1:1')) = '2026-12-01 20:15:00+00',
  'S2 an episode''s first watch (20:15:59.999): the watch, its new episode row and the add for Trakt are on the minute — never rounded up — and the show''s pointer follows');
-- The episode checkbox writes the episode row (the cache column); 149 turns it into a watch at the end of the save.
set role authenticated;
insert into public.user_tv_episodes (user_id, tv_entry_id, tv_series_id, season_number, episode_number, watched_at) values
  ('00000000-0000-0000-0000-000000000001', 'd3000000-0000-0000-0000-000000000003', 'd2000000-0000-0000-0000-000000000003', 1, 2, '2026-12-02 21:40:21+00');
reset role;
select wm_ok((select count(*) = 1 and bool_and(watched_at = '2026-12-02 21:40:00+00') from wm_ep_watches('d2000000-0000-0000-0000-000000000003', 1, 2))
        and (select watched_at = '2026-12-02 21:40:00+00' and repeat_count = 0 from public.user_tv_episodes where tv_series_id = 'd2000000-0000-0000-0000-000000000003' and season_number = 1 and episode_number = 2),
  'S3 a watch that comes in through the episode row (the checkbox): one watch on the minute, and the row''s own date follows it');
-- The pull's insert of a play, should Trakt ever answer with seconds.
select wm_clear();
begin;
set local app.trakt_sync = 'on';
insert into public.media_watches (user_id, kind, movie_entry_id, watched_at, trakt_history_id, source) values
  ('00000000-0000-0000-0000-000000000001', 'movie', 'd1000000-0000-0000-0000-000000000008', '2026-12-03 10:10:10+00', 8201, 'trakt');
commit;
select wm_ok((select watched_at = '2026-12-03 10:10:00+00' and trakt_history_id = 8201 and source = 'trakt' from wm_watches('d1000000-0000-0000-0000-000000000008'))
        and not exists (select 1 from public.trakt_outbox),
  'S4 the sync''s own insert is on the minute too (any writer), linked, nothing queued back');
-- Unknown dates stay what they are.
set role authenticated;
insert into public.media_watches (user_id, kind, movie_entry_id, watched_at) values
  ('00000000-0000-0000-0000-000000000001', 'movie', 'd1000000-0000-0000-0000-000000000007', null);
insert into public.media_watches (user_id, kind, tv_series_id, season_number, episode_number, watched_at) values
  ('00000000-0000-0000-0000-000000000001', 'episode', 'd2000000-0000-0000-0000-000000000003', 1, 3, '1970-01-01 00:00:05+00');
reset role;
select wm_ok((select watched_at is null from wm_watches('d1000000-0000-0000-0000-000000000007'))
        and (select watched_at = timestamptz 'epoch' from wm_ep_watches('d2000000-0000-0000-0000-000000000003', 1, 3)),
  'S5 an unknown date stays unknown: a movie''s NULL, an episode''s epoch (epoch + 5 s is the epoch)');

-- ═══ R. A new date ════════════════════════════════════════════════════════════
-- Another minute: the owner's re-date, as before — that play removed by its id, the new one added, the link dropped.
select wm_clear();
set role authenticated;
update public.media_watches set watched_at = '2026-12-04 19:30:44+00' where movie_entry_id = 'd1000000-0000-0000-0000-000000000008';
reset role;
select wm_ok((select watched_at = '2026-12-04 19:30:00+00' and trakt_history_id is null and source = 'app' from wm_watches('d1000000-0000-0000-0000-000000000008'))
        and (select count(*) = 1 and bool_and(payload ->> 'history_id' = '8201' and (payload ->> 'watched_at')::timestamptz = '2026-12-03 10:10:00+00') from wm_outbox('history_remove_play', 'movie:9708'))
        and (select count(*) = 1 and bool_and((payload ->> 'watched_at')::timestamptz = '2026-12-04 19:30:00+00') from wm_outbox('history_add', 'movie:9708')),
  'R1 re-dated to another minute by the owner: stored on the new minute, its Trakt link dropped, that one play removed by its id and the new one added (as before)');
-- The same minute is the same time: nothing changes, nothing goes to Trakt.
select wm_pull((select id from wm_watches('d1000000-0000-0000-0000-000000000008')), '2026-12-04 19:30:00+00', 8202);
select wm_clear();
set role authenticated;
update public.media_watches set watched_at = '2026-12-04 19:30:59+00' where movie_entry_id = 'd1000000-0000-0000-0000-000000000008';
-- (The Media page's date change is an upsert by id — PostgREST's shape.)
insert into public.media_watches (id, user_id, kind, movie_entry_id, watched_at)
select w.id, w.user_id, 'movie', w.movie_entry_id, timestamptz '2026-12-04 19:30:21+00' from wm_watches('d1000000-0000-0000-0000-000000000008') w
on conflict (id) do update set user_id = excluded.user_id, kind = excluded.kind, movie_entry_id = excluded.movie_entry_id, watched_at = excluded.watched_at;
reset role;
select wm_ok((select watched_at = '2026-12-04 19:30:00+00' and trakt_history_id = 8202 and source = 'app' from wm_watches('d1000000-0000-0000-0000-000000000008'))
        and not exists (select 1 from public.trakt_outbox),
  'R2 a new date inside the same minute (an update, and the page''s upsert) is no new date: the watch, its Trakt link and Trakt are left alone');
-- A forged play id never sticks — in the same-minute branch either (the delete target stays the sync's alone).
set role authenticated;
update public.media_watches set trakt_history_id = 424242, source = 'trakt', watched_at = '2026-12-04 19:30:05+00' where movie_entry_id = 'd1000000-0000-0000-0000-000000000008';
update public.media_watches set trakt_history_id = null where movie_entry_id = 'd1000000-0000-0000-0000-000000000008';
insert into public.media_watches (user_id, kind, movie_entry_id, watched_at, trakt_history_id, source) values
  ('00000000-0000-0000-0000-000000000001', 'movie', 'd1000000-0000-0000-0000-000000000008', '2026-12-05 12:00:00+00', 434343, 'trakt');
reset role;
select wm_ok((select trakt_history_id = 8202 and source = 'app' from wm_watches('d1000000-0000-0000-0000-000000000008') where watched_at = '2026-12-04 19:30:00+00')
        and (select trakt_history_id is null and source = 'app' from wm_watches('d1000000-0000-0000-0000-000000000008') where watched_at = '2026-12-05 12:00:00+00'),
  'R3 the browser can''t set, change or clear a watch''s Trakt play id — on an insert, on an update, or with a date in the same minute');
-- A row from before 241 that still carries seconds: the owner writing its own minute leaves it exactly as stored;
-- the pull's link (trakt-api links it by its minute now) moves it to the minute.
select wm_clear();
set role authenticated;
update public.media_watches set watched_at = date_trunc('minute', wm_at()) where movie_entry_id = 'd1000000-0000-0000-0000-000000000009';
reset role;
select wm_ok((select watched_at = wm_at() from wm_watches('d1000000-0000-0000-0000-000000000009')) and not exists (select 1 from public.trakt_outbox),
  'R4 a watch from before 241 (hh:mm:37): a write of its own minute changes nothing and queues nothing');
select wm_pull((select id from wm_watches('d1000000-0000-0000-0000-000000000009')), wm_at(), 8203);
select wm_ok((select watched_at = date_trunc('minute', wm_at()) and trakt_history_id = 8203 and source = 'app' from wm_watches('d1000000-0000-0000-0000-000000000009'))
        and (wm_film('d1000000-0000-0000-0000-000000000009')).watched_at = date_trunc('minute', wm_at())
        and not exists (select 1 from public.trakt_outbox),
  'R4 the pull''s link of that watch holds the minute (the film''s own date follows), nothing queued back');
-- Removing a watch not linked yet: the remove carries the stored minute (trakt-api finds its play in that minute).
set role authenticated;
delete from public.media_watches where movie_entry_id = 'd1000000-0000-0000-0000-000000000006';
reset role;
select wm_ok((select count(*) = 1 and bool_and(payload ->> 'history_id' is null and (payload ->> 'watched_at')::timestamptz = '2026-12-01 20:15:00+00') from wm_outbox('history_remove_play', 'movie:9706'))
        and not exists (select 1 from wm_outbox('history_remove', 'movie:9706')),
  'R5 a watch removed before a pull linked it: one single-play remove with no id and its minute — never the whole film');

-- ═══ T. A done plan's watch, and its untick ═══════════════════════════════════
select wm_clear();
set role authenticated;
select wm_plan('new', 'Watch: Minute Ten', wm_movie('d1000000-0000-0000-0000-000000000010'));
select wm_tick(wm_id('new'), wm_at());
reset role;
select wm_ok((select count(*) = 1 and bool_and(watched_at = date_trunc('minute', wm_at())) from wm_watches('d1000000-0000-0000-0000-000000000010'))
        and ((wm_effect(wm_id('new'), 'movie_watched')).after ->> 'watched_at')::timestamptz = date_trunc('minute', wm_at())
        and (select (payload ->> 'watched_at')::timestamptz from wm_outbox('history_add', 'movie:9710')) = date_trunc('minute', wm_at())
        and (wm_film('d1000000-0000-0000-0000-000000000010')).status = 'completed',
  'T1 a plan ticked at hh:mm:37: the watch, its ledger row and the add for Trakt are all at hh:mm:00');
-- The pull links the echo of that play (Trakt kept the same minute): nothing moves.
select wm_clear();
select wm_pull((select id from wm_watches('d1000000-0000-0000-0000-000000000010')), date_trunc('minute', wm_at()), 8301);
select wm_ok((select watched_at = date_trunc('minute', wm_at()) and trakt_history_id = 8301 and source = 'app' from wm_watches('d1000000-0000-0000-0000-000000000010'))
        and not exists (select 1 from public.trakt_outbox),
  'T2 the pull links the watch to its play: the date stays (it was the minute already), still the app''s watch, nothing queued');
set role authenticated;
select wm_set(wm_id('new'), 'open');
reset role;
select wm_ok(not exists (select 1 from wm_watches('d1000000-0000-0000-0000-000000000010'))
        and (wm_film('d1000000-0000-0000-0000-000000000010')).status = 'wishlist'
        and (select count(*) = 1 and bool_and(payload ->> 'history_id' = '8301') from wm_outbox('history_remove_play', 'movie:9710'))
        and not exists (select 1 from wm_outbox('history_remove', 'movie:9710'))
        and (wm_effect(wm_id('new'), 'movie_watched')).task_id is null,
  'T2 tick → the pull links it → untick: the watch is deleted, the film is back on Wishlist, and ONE single-play remove names the play by the id only the sync wrote');
-- Ledger rows from before 241 (hh:mm:37).
select wm_clear();
set role authenticated;
select wm_set(wm_id('old_plain'), 'open');
reset role;
select wm_ok(not exists (select 1 from wm_watches('d1000000-0000-0000-0000-000000000002'))
        and (wm_film('d1000000-0000-0000-0000-000000000002')).status = 'wishlist'
        and (select count(*) = 1 and bool_and(payload ->> 'history_id' is null and (payload ->> 'watched_at')::timestamptz = wm_at()) from wm_outbox('history_remove_play', 'movie:9702'))
        and not exists (select 1 from wm_outbox('history_remove', 'movie:9702')),
  'T3 an old ledger row, its watch never pulled (both hh:mm:37): the untick deletes the watch and queues its single-play remove');
set role authenticated;
select wm_set(wm_id('old_pulled'), 'open');
reset role;
select wm_ok(not exists (select 1 from wm_watches('d1000000-0000-0000-0000-000000000003'))
        and (wm_film('d1000000-0000-0000-0000-000000000003')).status = 'wishlist'
        and (select count(*) = 1 and bool_and(payload ->> 'history_id' = '8103') from wm_outbox('history_remove_play', 'movie:9703'))
        and not exists (select 1 from wm_outbox('history_remove', 'movie:9703'))
        and (wm_effect(wm_id('old_pulled'), 'movie_watched')).task_id is null,
  'T4 THE TRAP, fixed: an old ledger row (hh:mm:37) whose watch the pull moved to hh:mm:00 — the untick finds it, deletes it and removes that one play by its id');
set role authenticated;
select wm_set(wm_id('old_ep'), 'open');
reset role;
select wm_ok(not exists (select 1 from wm_ep_watches('d2000000-0000-0000-0000-000000000002', 1, 2))
        and (select count(*) = 1 and bool_and(payload ->> 'history_id' = '8104') from wm_outbox('history_remove_play', 'ep:9752:1:2'))
        and not exists (select 1 from wm_outbox('history_remove', 'ep:9752:1:2'))
        and (wm_show('d3000000-0000-0000-0000-000000000002')).status = 'wishlist'
        and (wm_show('d3000000-0000-0000-0000-000000000002')).started_at is null,
  'T5 the same for an episode: the watch goes, that one play is removed by its id (never the whole episode), and the show is back as it was (Wishlist, no start)');
-- Still the owner's: a watch re-dated before 241, and one the pull paired with the owner's own Trakt play.
select wm_clear();
set role authenticated;
select wm_set(wm_id('old_redated'), 'open');
select wm_set(wm_id('old_owners'), 'open');
reset role;
select wm_ok((select count(*) = 1 and bool_and(watched_at = '2026-11-20 21:00:00+01') from wm_watches('d1000000-0000-0000-0000-000000000004'))
        and (wm_film('d1000000-0000-0000-0000-000000000004')).status = 'completed'
        and (wm_effect(wm_id('old_redated'), 'movie_watched')).task_id is null,
  'T6 a watch the owner re-dated (another day): the untick leaves it and the Completed status, as before');
select wm_ok((select count(*) = 1 and bool_and(trakt_history_id = 8105 and watched_at = date_trunc('minute', wm_at()) - interval '2 hours') from wm_watches('d1000000-0000-0000-0000-000000000005'))
        and not exists (select 1 from public.trakt_outbox),
  'T7 a watch the pull linked to the owner''s own Trakt play at another time (Trakt''s date won): the untick keeps it and removes nothing on Trakt');
-- After 241: a date written inside the tick's minute is no re-date; another minute is.
set role authenticated;
select wm_plan('same', 'Watch: Minute Eleven', wm_movie('d1000000-0000-0000-0000-000000000011'));
select wm_tick(wm_id('same'), wm_at());
update public.media_watches set watched_at = date_trunc('minute', wm_at()) + interval '59 seconds' where movie_entry_id = 'd1000000-0000-0000-0000-000000000011';
select wm_set(wm_id('same'), 'open');
select wm_plan('moved', 'Watch: Minute Twelve', wm_movie('d1000000-0000-0000-0000-000000000012'));
select wm_tick(wm_id('moved'), wm_at());
update public.media_watches set watched_at = wm_at() + interval '1 minute' where movie_entry_id = 'd1000000-0000-0000-0000-000000000012';
select wm_set(wm_id('moved'), 'open');
reset role;
select wm_ok(not exists (select 1 from wm_watches('d1000000-0000-0000-0000-000000000011')),
  'T8 a date written inside the tick''s own minute is still the tick''s watch: the untick removes it');
select wm_ok((select count(*) = 1 and bool_and(watched_at = date_trunc('minute', wm_at()) + interval '1 minute') from wm_watches('d1000000-0000-0000-0000-000000000012'))
        and (wm_film('d1000000-0000-0000-0000-000000000012')).status = 'completed',
  'T8 a watch the owner moved to another minute is the owner''s: the untick leaves it');

-- ═══ P. A watch closes its plan: "not from before the plan was made", by the minute ═══
-- A plan made at 10:00:30; the film marked watched on the Media page 15 seconds later (stored at 10:00:00).
set role authenticated;
select wm_plan('p_after', 'Watch: Minute Thirteen', wm_movie('d1000000-0000-0000-0000-000000000013'));
select wm_plan('p_before', 'Watch: Minute Fourteen', wm_movie('d1000000-0000-0000-0000-000000000014'));
select wm_plan('p_show', 'Watch: Third Show', '{"kind":"tv","id":"d3000000-0000-0000-0000-000000000003"}');
reset role;
update public.tasks set created_at = timestamptz '2026-11-28 10:00:30+01' where id in (wm_id('p_after'), wm_id('p_before'), wm_id('p_show'));
set role authenticated;
insert into public.media_watches (user_id, kind, movie_entry_id, watched_at) values
  ('00000000-0000-0000-0000-000000000001', 'movie', 'd1000000-0000-0000-0000-000000000013', '2026-11-28 10:00:45+01');
reset role;
select wm_ok((wm_task(wm_id('p_after'))).status = 'done' and (wm_task(wm_id('p_after'))).completed_at = '2026-11-28 10:00:00+01'
        and (wm_effect(wm_id('p_after'), 'movie_watched')).task_id is null,
  'P1 a film marked watched seconds after its plan was made (the same minute) still closes the plan, at the watch''s minute — closed by a record, no ledger row');
set role authenticated;
insert into public.media_watches (user_id, kind, movie_entry_id, watched_at) values
  ('00000000-0000-0000-0000-000000000001', 'movie', 'd1000000-0000-0000-0000-000000000014', '2026-11-28 09:59:59+01');
reset role;
select wm_ok((wm_task(wm_id('p_before'))).status = 'open', 'P2 a watch dated in the minute BEFORE the plan was made closes nothing, as before');
set role authenticated;
insert into public.media_watches (user_id, kind, movie_entry_id, watched_at) values
  ('00000000-0000-0000-0000-000000000001', 'movie', 'd1000000-0000-0000-0000-000000000014', '2026-11-28 10:00:10+01');
reset role;
select wm_ok((wm_task(wm_id('p_before'))).status = 'done',
  'P3 the minute decides: a watch dated in the minute the plan was made closes it — a watch has no seconds to say it was 20 seconds earlier');
set role authenticated;
insert into public.media_watches (user_id, kind, tv_series_id, season_number, episode_number, watched_at) values
  ('00000000-0000-0000-0000-000000000001', 'episode', 'd2000000-0000-0000-0000-000000000003', 1, 4, '2026-11-28 10:00:45+01');
reset role;
select wm_ok((wm_task(wm_id('p_show'))).status = 'done' and (wm_task(wm_id('p_show'))).completed_at = '2026-11-28 10:00:00+01'
        and (wm_effect(wm_id('p_show'), 'episode_watched')).task_id is null,
  'P4 the same for an episode: a watch seconds after the whole-show plan was made closes it (216''s rule, by the minute)');
-- A book's reading keeps its exact clock (211's helper reads only a watch's plan by the minute).
insert into public.books (id, user_id, title) values ('60000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000001', 'Minute Book');
set role authenticated;
select wm_plan('p_book', 'Read Minute Book', '{"kind":"book","id":"60000000-0000-0000-0000-0000000000a1"}');
reset role;
update public.tasks set created_at = timestamptz '2026-11-28 10:00:30+01' where id = wm_id('p_book');
set role authenticated;
insert into public.reading_page_events (book_id, page, started_at) values ('60000000-0000-0000-0000-0000000000a1', 10, '2026-11-28 10:00:10+01');
reset role;
select wm_ok((wm_task(wm_id('p_book'))).status = 'open', 'P5 a book read 20 seconds before its plan was made (the same minute) closes nothing: a reading keeps its exact time, as before');
set role authenticated;
insert into public.reading_page_events (book_id, page, started_at) values ('60000000-0000-0000-0000-0000000000a1', 11, '2026-11-28 10:00:40+01');
reset role;
select wm_ok((wm_task(wm_id('p_book'))).status = 'done' and (wm_task(wm_id('p_book'))).completed_at = '2026-11-28 10:00:40+01',
  'P5 read 10 seconds after: closed, at the reading''s own second');

-- ═══ G. An episode's first watch through the trigger chain, with search_path '' on every link ═══
-- media_watch_before ('') inserts the episode's row; the show-progress function ('') fires on that insert and moves
-- the show's pointer (current_season / current_episode = the latest watched episode) and stamps the show, as 050 did.
insert into public.tv_series (id, tmdb_id, title) values ('d2000000-0000-0000-0000-000000000004', 9754, 'Fourth Show');
insert into public.user_tv_entries (id, user_id, title, tv_series_id, status, updated_at) values
  ('d3000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'Fourth Show', 'd2000000-0000-0000-0000-000000000004', 'watching', '2026-01-01 00:00+00');
select wm_ok((select current_season = 1 and current_episode = 0 from wm_show('d3000000-0000-0000-0000-000000000004'))
        and not exists (select 1 from public.user_tv_episodes where tv_series_id = 'd2000000-0000-0000-0000-000000000004'),
  'G setup: a show with no watched episode: the pointer is at season 1, episode 0, and it has no episode row');
-- The Media page (the browser's insert of a watch naming show + season + episode).
set role authenticated;
insert into public.media_watches (user_id, kind, tv_series_id, season_number, episode_number, watched_at) values
  ('00000000-0000-0000-0000-000000000001', 'episode', 'd2000000-0000-0000-0000-000000000004', 2, 3, '2026-12-06 20:15:10+00');
reset role;
select wm_ok((select count(*) = 1 and bool_and(e.tv_entry_id = 'd3000000-0000-0000-0000-000000000004' and e.watched_at = '2026-12-06 20:15:00+00'
                and e.id = (select w.episode_id from wm_ep_watches('d2000000-0000-0000-0000-000000000004', 2, 3) w))
                from public.user_tv_episodes e where e.tv_series_id = 'd2000000-0000-0000-0000-000000000004')
        and (select current_season = 2 and current_episode = 3 and updated_at > timestamptz '2026-12-01 00:00+00' from wm_show('d3000000-0000-0000-0000-000000000004')),
  'G1 an episode''s first watch from the Media page: the watch, its episode row (made by the trigger, linked to the watch) and the show''s pointer S2E3 — written and stamped as before');
-- A done plan of an episode (216's effect, itself search_path '').
set role authenticated;
select wm_plan('g_ep', 'Watch S2E5', '{"kind":"tv","id":"d3000000-0000-0000-0000-000000000004","season":2,"episode":5}');
select wm_tick(wm_id('g_ep'), wm_at());
reset role;
select wm_ok((select count(*) = 1 from wm_ep_watches('d2000000-0000-0000-0000-000000000004', 2, 5))
        and (select current_season = 2 and current_episode = 5 from wm_show('d3000000-0000-0000-0000-000000000004')),
  'G2 a ticked plan''s first watch of S2E5 (the tick → the watch → its episode row → the pointer): S2E5');
-- The pull's insert of a play (the service role's write).
select wm_clear();
begin;
set local app.trakt_sync = 'on';
insert into public.media_watches (user_id, kind, tv_series_id, season_number, episode_number, watched_at, trakt_history_id, source) values
  ('00000000-0000-0000-0000-000000000001', 'episode', 'd2000000-0000-0000-0000-000000000004', 3, 1, '2026-12-07 21:00:00+00', 8401, 'trakt');
commit;
select wm_ok((select current_season = 3 and current_episode = 1 from wm_show('d3000000-0000-0000-0000-000000000004')) and not exists (select 1 from public.trakt_outbox),
  'G3 a play pulled from Trakt for an episode with no row: its row is made and the pointer follows (S3E1), nothing queued back');
-- The episode checkbox (the browser writes the episode row itself): the function fires for the browser's own write too.
set role authenticated;
insert into public.user_tv_episodes (user_id, tv_entry_id, tv_series_id, season_number, episode_number, watched_at) values
  ('00000000-0000-0000-0000-000000000001', 'd3000000-0000-0000-0000-000000000004', 'd2000000-0000-0000-0000-000000000004', 3, 2, '2026-12-08 21:00:30+00');
reset role;
select wm_ok((select current_season = 3 and current_episode = 2 from wm_show('d3000000-0000-0000-0000-000000000004')),
  'G4 the browser''s own insert of an episode row (the checkbox) moves the pointer too (S3E2) — the function is revoked as an RPC, not as a trigger');
-- Back down: an episode row removed (Not watched), a last watch removed (the row stays, not watched), a tick undone.
set role authenticated;
delete from public.user_tv_episodes where tv_series_id = 'd2000000-0000-0000-0000-000000000004' and season_number = 3 and episode_number = 2;
reset role;
select wm_ok((select current_season = 3 and current_episode = 1 from wm_show('d3000000-0000-0000-0000-000000000004')), 'G5 an episode row removed (Not watched): the pointer steps back to S3E1');
set role authenticated;
delete from public.media_watches where kind = 'episode' and tv_series_id = 'd2000000-0000-0000-0000-000000000004' and season_number = 3 and episode_number = 1;
reset role;
select wm_ok((select current_season = 2 and current_episode = 5 from wm_show('d3000000-0000-0000-0000-000000000004'))
        and (select count(*) = 1 and bool_and(watched_at is null) from public.user_tv_episodes where tv_series_id = 'd2000000-0000-0000-0000-000000000004' and season_number = 3 and episode_number = 1),
  'G5 an episode''s last watch removed: its row stays, not watched (149), and the pointer steps back to S2E5');
set role authenticated;
select wm_set(wm_id('g_ep'), 'open');
delete from public.media_watches where kind = 'episode' and tv_series_id = 'd2000000-0000-0000-0000-000000000004';
reset role;
select wm_ok((select current_season = 1 and current_episode = 0 from wm_show('d3000000-0000-0000-0000-000000000004'))
        and not exists (select 1 from public.media_watches where tv_series_id = 'd2000000-0000-0000-0000-000000000004'),
  'G6 the tick undone and the last watch removed: no episode watched, the pointer is back at season 1, episode 0');

-- ═══ X. Rights ═══════════════════════════════════════════════════════════════
select wm_ok((select count(*) = 5 and bool_and(p.prosecdef and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
                from pg_proc p where p.oid in ('public.sync_tv_entry_progress()'::regprocedure, 'public.media_watch_before()'::regprocedure, 'public.tasks_link_effects()'::regprocedure,
                  'public.close_linked_plans(uuid, text, uuid, date, timestamptz, boolean)'::regprocedure, 'public.media_watch_closes_show_plans()'::regprocedure)),
  'X1 the five functions 241 replaced: SECURITY DEFINER, not callable by the browser or by anyone signed out');
select wm_ok((select count(*) = 5 and bool_and(p.proconfig @> array['search_path=""'] and array_length(p.proconfig, 1) = 1)
                from pg_proc p where p.oid in ('public.sync_tv_entry_progress()'::regprocedure, 'public.media_watch_before()'::regprocedure, 'public.tasks_link_effects()'::regprocedure,
                  'public.close_linked_plans(uuid, text, uuid, date, timestamptz, boolean)'::regprocedure, 'public.media_watch_closes_show_plans()'::regprocedure)),
  'X2 search_path '''' on all five — media_watch_before no longer keeps 149''s public, and 050''s progress function no longer runs under its caller''s');
select wm_ok((select count(*) from pg_trigger t where t.tgrelid = 'public.media_watches'::regclass and not t.tgisinternal and t.tgtype & 2 = 2
                and t.tgfoid in ('public.media_watch_before()'::regprocedure, 'public.media_watch_placeholder_lock()'::regprocedure)) = 2
        and (select count(*) from pg_trigger t where t.tgrelid = 'public.media_watches'::regclass and not t.tgisinternal and t.tgfoid = 'public.media_watch_before()'::regprocedure) = 1,
  'X3 media_watches has its one before trigger for a watch''s date (149''s, extended) and the placeholder lock — 241 added none beside them');
