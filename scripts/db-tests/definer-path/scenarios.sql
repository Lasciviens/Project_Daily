-- Migration 244's scenarios: every function it gives `search_path = ''` is RUN with it, on the database built from
-- every migration (scripts/verify-db-definer-path.mjs wraps this file in one transaction that is rolled back, so it
-- has no BEGIN/COMMIT of its own; a deferred trigger is fired with `set constraints all immediate`).
-- The runner also runs this file once per schema-qualified name in each of those functions, with that one name
-- unqualified: the run must then FAIL — which is how a statement that these scenarios never reach is noticed. So:
--   · an expected refusal is caught by its own SQLSTATE and words, never by `when others` (an unresolved name is
--     42P01 / 42883 / 42704 and must stay an error);
--   · a function that swallows errors (repeat_days_run) is judged by what it returns.
-- Made-up data only. Account 1 is the owner, 3 is an account outside the owner lock (the runner seeds both).
\set u1 '00000000-0000-0000-0000-000000000001'
\set u3 '00000000-0000-0000-0000-000000000003'
\set show1 'aa000000-0000-0000-0000-000000000001'
\set film1 'bb000000-0000-0000-0000-000000000001'
\set film2 'bb000000-0000-0000-0000-000000000002'

create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FAIL  %', p_name; end if;
  raise notice 'ok  %', p_name;
end $$;
-- The queued Trakt operations of one item as "op op op", in alphabetical order (one transaction is one moment, so
-- the queue's own order by time says nothing here).
create function pg_temp.trakt_ops(p_key text) returns text language sql as $$
  select coalesce(string_agg(o.op, ' ' order by o.op), '') from public.trakt_outbox o where o.item_key = p_key
$$;
create function pg_temp.google_ops(p_task uuid) returns text language sql as $$
  select coalesce(string_agg(x.op, ' ' order by x.op), '')
    from (select o.operation || case when o.payload ? 'force_recreate' then ':' || (o.payload ->> 'force_recreate') else '' end as op
            from public.google_tasks_outbox o where o.task_id = p_task) x
$$;
-- Deferred triggers (149's cache translation) run now instead of at the end of the transaction.
create function pg_temp.settle() returns void language plpgsql as $$
begin
  set constraints all immediate;
  set constraints all deferred;
end $$;

-- One transaction is one moment (now() does not move), and the Google queue tells an edit by the task's edit clock
-- moving. So the clock is put an hour back, as Google's own write would leave it untouched, before each edit.
create function pg_temp.earlier(p_task uuid) returns void language plpgsql as $$
begin
  perform set_config('app.google_sync_write', 'true', true);
  update public.tasks set google_local_edit_at = now() - interval '1 hour' where id = p_task;
  perform set_config('app.google_sync_write', '', true);
end $$;

-- The caller is the owner's browser session unless a block says otherwise.
select set_config('request.jwt.claim.sub', :'u1', true);

-- ════ Trakt: the queue and its six triggers (117, 118, 136, 149) ════════════════════════════════════════════════════
insert into public.trakt_tokens (user_id, access_token, refresh_token, expires_at) values (:'u1', 'made-up', 'made-up', now() + interval '1 day');
insert into public.tv_series (id, tmdb_id, title) values (:'show1', 9001, 'A made-up show');
insert into public.movies (id, tmdb_id, title) values (:'film1', 8001, 'A made-up film'), (:'film2', 8002, 'Another made-up film');

-- trakt_enqueue itself: queued for an account that exists, nothing for one that is gone.
select public.trakt_enqueue(:'u1', 'watchlist_add', 'movie:1', '{"type":"movie","tmdb":1}');
select public.trakt_enqueue('00000000-0000-0000-0000-0000000000ff', 'watchlist_add', 'movie:1', '{}');
select pg_temp.ok((select count(*) = 1 from public.trakt_outbox where item_key = 'movie:1'), 'trakt_enqueue queues for an account that exists, and only for one');
delete from public.trakt_outbox where item_key = 'movie:1';

-- trakt_outbox_show: watchlist, dropped, rating — each add and each remove.
insert into public.user_tv_entries (id, user_id, tv_series_id, status) values ('aa100000-0000-0000-0000-000000000001', :'u1', :'show1', 'wishlist');
update public.user_tv_entries set status = 'watching' where id = 'aa100000-0000-0000-0000-000000000001';
update public.user_tv_entries set status = 'dropped' where id = 'aa100000-0000-0000-0000-000000000001';
update public.user_tv_entries set status = 'watching' where id = 'aa100000-0000-0000-0000-000000000001';
update public.user_tv_entries set rating = 8 where id = 'aa100000-0000-0000-0000-000000000001';
update public.user_tv_entries set rating = null where id = 'aa100000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.trakt_ops('show:9001') = 'dropped_add dropped_remove rating_add rating_remove watchlist_add watchlist_remove',
  'trakt_outbox_show queues each watchlist, dropped and rating change of a show: ' || pg_temp.trakt_ops('show:9001'));

-- trakt_outbox_movie: watchlist, rating, and "want to watch again" / removed = no plays.
insert into public.user_movie_entries (id, user_id, movie_id, status) values ('bb100000-0000-0000-0000-000000000002', :'u1', :'film2', 'wishlist');
update public.user_movie_entries set status = 'watching' where id = 'bb100000-0000-0000-0000-000000000002';
update public.user_movie_entries set rating = 7 where id = 'bb100000-0000-0000-0000-000000000002';
update public.user_movie_entries set rating = null where id = 'bb100000-0000-0000-0000-000000000002';
update public.user_movie_entries set status = 'wishlist' where id = 'bb100000-0000-0000-0000-000000000002';
select pg_temp.settle();
select pg_temp.ok(pg_temp.trakt_ops('movie:8002') = 'history_remove rating_add rating_remove watchlist_add watchlist_add watchlist_remove',
  'trakt_outbox_movie queues each watchlist and rating change of a film, and no plays for one wanted again: ' || pg_temp.trakt_ops('movie:8002'));

-- trakt_outbox_favorite: a film and a show, on and off.
update public.user_movie_entries set is_favorite = true where id = 'bb100000-0000-0000-0000-000000000002';
update public.user_movie_entries set is_favorite = false where id = 'bb100000-0000-0000-0000-000000000002';
update public.user_tv_entries set is_favorite = true where id = 'aa100000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.trakt_ops('fav:movie:8002') = 'favorite_add favorite_remove' and pg_temp.trakt_ops('fav:show:9001') = 'favorite_add',
  'trakt_outbox_favorite queues a favourite film and show');

-- trakt_outbox_note: a note set and taken away, for a film and a show; a removed entry takes its Trakt note along.
update public.user_movie_entries set personal_note = 'A made-up note' where id = 'bb100000-0000-0000-0000-000000000002';
update public.user_movie_entries set personal_note = null where id = 'bb100000-0000-0000-0000-000000000002';
update public.user_tv_entries set personal_note = 'A made-up note' where id = 'aa100000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.trakt_ops('note:movie:8002') = 'note_remove note_set' and pg_temp.trakt_ops('note:show:9001') = 'note_set',
  'trakt_outbox_note queues a note set and removed');
select set_config('app.trakt_sync', 'on', true);
update public.user_movie_entries set trakt_note_id = 4242 where id = 'bb100000-0000-0000-0000-000000000002';
select set_config('app.trakt_sync', '', true);
delete from public.user_movie_entries where id = 'bb100000-0000-0000-0000-000000000002';
select pg_temp.ok(pg_temp.trakt_ops('note:movie:8002') = 'note_remove note_remove note_set'
  and (select count(*) = 1 from public.trakt_outbox where item_key = 'note:movie:8002' and payload ->> 'note_id' = '4242')
  and pg_temp.trakt_ops('movie:8002') = 'history_remove history_remove rating_add rating_remove watchlist_add watchlist_add watchlist_remove watchlist_remove',
  'a removed film takes its Trakt note and its plays along (trakt_outbox_note, trakt_outbox_movie on DELETE)');

-- ════ Watches: the cache, the play queue, the cache translation (149, 244) ══════════════════════════════════════════
-- An episode's first watch: media_watch_before makes its row, media_watch_cache fills it, trakt_outbox_watch queues the play.
insert into public.media_watches (id, user_id, kind, tv_series_id, season_number, episode_number, watched_at)
values ('cc000000-0000-0000-0000-000000000001', :'u1', 'episode', :'show1', 1, 1, '2026-12-01 20:15:00+00');
select pg_temp.ok((select watched_at = '2026-12-01 20:15:00+00' and repeat_count = 0 from public.user_tv_episodes where tv_series_id = :'show1' and season_number = 1 and episode_number = 1)
  and pg_temp.trakt_ops('ep:9001:1:1') = 'history_add', 'an episode watch fills the cache columns and queues its play (media_watch_cache, trakt_outbox_watch)');
-- Re-dated to another minute: the old play is removed by itself, the new one added; the cache follows.
update public.media_watches set watched_at = '2026-12-01 21:40:00+00' where id = 'cc000000-0000-0000-0000-000000000001';
select pg_temp.ok((select watched_at = '2026-12-01 21:40:00+00' from public.user_tv_episodes where tv_series_id = :'show1' and season_number = 1 and episode_number = 1)
  and pg_temp.trakt_ops('ep:9001:1:1') = 'history_add history_add history_remove_play', 'a re-dated episode watch moves the cache and its play');

-- A film: a watch completes a wanted film, fills the cache, queues the play.
insert into public.user_movie_entries (id, user_id, movie_id, status) values ('bb100000-0000-0000-0000-000000000001', :'u1', :'film1', 'wishlist');
insert into public.media_watches (id, user_id, kind, movie_entry_id, watched_at)
values ('cc000000-0000-0000-0000-000000000002', :'u1', 'movie', 'bb100000-0000-0000-0000-000000000001', '2026-12-02 21:30:00+00');
select pg_temp.settle();
select pg_temp.ok((select status = 'completed' and watched_at = '2026-12-02 21:30:00+00' and repeat_count = 0 from public.user_movie_entries where id = 'bb100000-0000-0000-0000-000000000001')
  and pg_temp.trakt_ops('movie:8001') like '%history_add%', 'a film watch completes it, fills the cache and queues its play');

-- 244 · A cache-column write that changes only the seconds, with the same play count: no new date, and the cache
-- column says the watch's own minute again (before 244 it kept the seconds — before.sql).
update public.user_tv_episodes set watched_at = '2026-12-01 21:40:37+00' where tv_series_id = :'show1' and season_number = 1 and episode_number = 1;
update public.user_movie_entries set watched_at = '2026-12-02 21:30:42+00' where id = 'bb100000-0000-0000-0000-000000000001';
select pg_temp.settle();
select pg_temp.ok((select e.watched_at = '2026-12-01 21:40:00+00' and e.repeat_count = 0 from public.user_tv_episodes e where e.tv_series_id = :'show1' and e.season_number = 1 and e.episode_number = 1)
  and (select w.watched_at = '2026-12-01 21:40:00+00' from public.media_watches w where w.id = 'cc000000-0000-0000-0000-000000000001')
  and pg_temp.trakt_ops('ep:9001:1:1') = 'history_add history_add history_remove_play',
  '244: an episode''s cache column written with other seconds goes back to the watch''s minute; nothing is queued');
select pg_temp.ok((select m.watched_at = '2026-12-02 21:30:00+00' and m.repeat_count = 0 from public.user_movie_entries m where m.id = 'bb100000-0000-0000-0000-000000000001')
  and (select w.watched_at = '2026-12-02 21:30:00+00' from public.media_watches w where w.id = 'cc000000-0000-0000-0000-000000000002'),
  '244: a film''s cache column written with other seconds goes back to the watch''s minute');

-- More plays written through the cache columns: placeholders step back a minute each (the translation's insert).
update public.user_tv_episodes set repeat_count = 2 where tv_series_id = :'show1' and season_number = 1 and episode_number = 1;
update public.user_movie_entries set repeat_count = 1 where id = 'bb100000-0000-0000-0000-000000000001';
select pg_temp.settle();
select pg_temp.ok((select count(*) = 3 and max(watched_at) = '2026-12-01 21:40:00+00' and min(watched_at) = '2026-12-01 21:38:00+00' from public.media_watches where tv_series_id = :'show1' and season_number = 1 and episode_number = 1)
  and (select count(*) = 2 from public.media_watches where movie_entry_id = 'bb100000-0000-0000-0000-000000000001'),
  'a higher play count in the cache columns becomes watches, a minute apart');
-- Fewer plays and a new date in one write: the extras go, the latest watch takes the date (by its minute).
update public.user_tv_episodes set repeat_count = 0, watched_at = '2026-12-03 19:05:20+00' where tv_series_id = :'show1' and season_number = 1 and episode_number = 1;
update public.user_movie_entries set repeat_count = 0, watched_at = '2026-12-04 18:00:00+00' where id = 'bb100000-0000-0000-0000-000000000001';
select pg_temp.settle();
select pg_temp.ok((select count(*) = 1 and max(watched_at) = '2026-12-03 19:05:00+00' from public.media_watches where tv_series_id = :'show1' and season_number = 1 and episode_number = 1)
  and (select watched_at = '2026-12-03 19:05:00+00' and repeat_count = 0 from public.user_tv_episodes where tv_series_id = :'show1' and season_number = 1 and episode_number = 1)
  and (select count(*) = 1 and max(watched_at) = '2026-12-04 18:00:00+00' from public.media_watches where movie_entry_id = 'bb100000-0000-0000-0000-000000000001'),
  'a lower play count with a new date removes the extra watches and re-dates the latest, at its minute');

-- A sync write (Trakt's summary) through the cache columns never removes or re-dates a watch: the cache is put back.
select set_config('app.trakt_sync', 'on', true);
update public.user_tv_episodes set watched_at = '2026-11-01 10:00:00+00' where tv_series_id = :'show1' and season_number = 1 and episode_number = 1;
update public.user_movie_entries set watched_at = '2026-11-01 10:00:00+00' where id = 'bb100000-0000-0000-0000-000000000001';
select pg_temp.settle();
select pg_temp.ok((select watched_at = '2026-12-03 19:05:00+00' from public.user_tv_episodes where tv_series_id = :'show1' and season_number = 1 and episode_number = 1)
  and (select watched_at = '2026-12-04 18:00:00+00' from public.user_movie_entries where id = 'bb100000-0000-0000-0000-000000000001'),
  'a sync write of another date leaves the watches alone and the cache says what they say');
-- A sync write of one more play adds a placeholder (source backfill, no Trakt play yet).
update public.user_movie_entries set repeat_count = 1 where id = 'bb100000-0000-0000-0000-000000000001';
select pg_temp.settle();
select set_config('app.trakt_sync', '', true);
select pg_temp.ok((select count(*) = 1 from public.media_watches where movie_entry_id = 'bb100000-0000-0000-0000-000000000001' and source = 'backfill' and trakt_history_id is null),
  'a sync write of one more play adds a placeholder');

-- media_watch_placeholder_lock + media_watch_waits_for_trakt: while Trakt's whole history was not read, a placeholder
-- cannot be re-dated or removed by the app.
do $$
begin
  update public.media_watches set watched_at = '2026-10-10 10:10:00+00'
   where movie_entry_id = 'bb100000-0000-0000-0000-000000000001' and source = 'backfill';
  raise exception 'FAIL  a placeholder was re-dated while it waits for Trakt';
exception when sqlstate 'P0001' then
  if sqlerrm not like 'This watch waits for Trakt%' then raise; end if;
  raise notice 'ok  a placeholder waits for Trakt''s dates (media_watch_placeholder_lock)';
end $$;
select pg_temp.ok(public.media_watch_waits_for_trakt('00000000-0000-0000-0000-000000000001') and not public.media_watch_waits_for_trakt('00000000-0000-0000-0000-000000000003'),
  'media_watch_waits_for_trakt: connected and not read yet = waits; not connected = does not');
-- media_watch_placeholders_settle: the whole history was read — what it did not link becomes the app's own.
insert into public.trakt_sync_state (user_id) values ('00000000-0000-0000-0000-000000000001') on conflict (user_id) do nothing;
update public.trakt_sync_state set history_synced_at = null where user_id = '00000000-0000-0000-0000-000000000001';
update public.trakt_sync_state set history_synced_at = now() where user_id = '00000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 0 from public.media_watches where source = 'backfill')
  and not public.media_watch_waits_for_trakt('00000000-0000-0000-0000-000000000001'),
  'the placeholders are the app''s own once Trakt''s history was read (media_watch_placeholders_settle)');

-- Not watched through the cache column: every watch goes, and the episode's whole-episode remove is queued once.
update public.user_tv_episodes set watched_at = null where tv_series_id = :'show1' and season_number = 1 and episode_number = 1;
select pg_temp.settle();
select pg_temp.ok((select count(*) = 0 from public.media_watches where tv_series_id = :'show1' and season_number = 1 and episode_number = 1)
  and pg_temp.trakt_ops('ep:9001:1:1') ~ '\mhistory_remove\M', 'an episode unmarked through the cache column loses its watches (the translation, trakt_outbox_episode)');
-- A film back on the wishlist: no plays.
update public.user_movie_entries set status = 'wishlist' where id = 'bb100000-0000-0000-0000-000000000001';
select pg_temp.settle();
select pg_temp.ok((select count(*) = 0 from public.media_watches where movie_entry_id = 'bb100000-0000-0000-0000-000000000001'),
  'a film put back on the wishlist loses its watches (the translation)');

-- A watch removed: the cache says not watched (the row stays), its play is removed by itself.
insert into public.media_watches (id, user_id, kind, tv_series_id, season_number, episode_number, watched_at)
values ('cc000000-0000-0000-0000-000000000003', :'u1', 'episode', :'show1', 1, 2, '2026-12-05 20:00:00+00');
delete from public.media_watches where id = 'cc000000-0000-0000-0000-000000000003';
select pg_temp.ok((select watched_at is null and repeat_count = 0 from public.user_tv_episodes where tv_series_id = :'show1' and season_number = 1 and episode_number = 2)
  and pg_temp.trakt_ops('ep:9001:1:2') = 'history_add history_remove_play', 'a removed watch empties the cache and removes its own play');
insert into public.media_watches (id, user_id, kind, movie_entry_id, watched_at)
values ('cc000000-0000-0000-0000-000000000004', :'u1', 'movie', 'bb100000-0000-0000-0000-000000000001', '2026-12-06 20:00:00+00');
delete from public.media_watches where id = 'cc000000-0000-0000-0000-000000000004';
select pg_temp.settle();
select pg_temp.ok((select watched_at is null and status = 'wishlist' from public.user_movie_entries where id = 'bb100000-0000-0000-0000-000000000001'),
  'a film whose only watch is removed is wanted again');

-- A rewatch round ends with the watch that finishes it — for a show (its one watched episode seen again) and a film.
insert into public.media_watches (user_id, kind, tv_series_id, season_number, episode_number, watched_at)
values (:'u1', 'episode', :'show1', 1, 3, '2026-11-20 20:00:00+00');
update public.user_tv_entries set status = 'completed' where id = 'aa100000-0000-0000-0000-000000000001';
update public.user_tv_entries set status = 'watching', rewatch_round = 2, rewatch_started_at = '2026-12-10 00:00:00+00' where id = 'aa100000-0000-0000-0000-000000000001';
insert into public.media_watches (user_id, kind, tv_series_id, season_number, episode_number, watched_at)
values (:'u1', 'episode', :'show1', 1, 3, '2026-12-11 20:00:00+00');
select pg_temp.ok((select status = 'completed' and rewatch_round is null from public.user_tv_entries where id = 'aa100000-0000-0000-0000-000000000001'),
  'the watch that finishes a show''s rewatch round completes it (media_watch_cache)');
insert into public.media_watches (user_id, kind, movie_entry_id, watched_at) values (:'u1', 'movie', 'bb100000-0000-0000-0000-000000000001', '2026-11-21 20:00:00+00');
select pg_temp.settle();
update public.user_movie_entries set status = 'watching', rewatch_round = 2, rewatch_started_at = '2026-12-10 00:00:00+00' where id = 'bb100000-0000-0000-0000-000000000001';
insert into public.media_watches (user_id, kind, movie_entry_id, watched_at) values (:'u1', 'movie', 'bb100000-0000-0000-0000-000000000001', '2026-12-12 20:00:00+00');
select pg_temp.settle();
select pg_temp.ok((select status = 'completed' and rewatch_round is null and repeat_count = 1 from public.user_movie_entries where id = 'bb100000-0000-0000-0000-000000000001'),
  'the watch that finishes a film''s rewatch round completes it (media_watch_cache)');

-- ════ Google Tasks (074, 075, 079, 140, 145, 148) ═══════════════════════════════════════════════════════════════════
-- enqueue_google_tasks_outbox: each kind of change of a task that is kept on Google.
insert into public.tasks (id, user_id, title, google_sync_enabled) values ('dd000000-0000-0000-0000-000000000001', :'u1', 'A made-up task', true);
select pg_temp.ok(pg_temp.google_ops('dd000000-0000-0000-0000-000000000001') = 'create', 'a new task kept on Google is queued as a create');
delete from public.google_tasks_outbox where task_id = 'dd000000-0000-0000-0000-000000000001';
-- Google's answer, written by the sync (the service role names the account): apply_google_task_snapshot.
select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'service_role', true);
select public.apply_google_task_snapshot('dd000000-0000-0000-0000-000000000001', 'g-made-up-1', now(), 'etag-1', '0001', null, null, false, false,
  '{"title":"A made-up task, renamed on Google"}'::jsonb, false, '00000000-0000-0000-0000-000000000001');
select pg_temp.ok((select google_task_id = 'g-made-up-1' and title = 'A made-up task, renamed on Google' from public.tasks where id = 'dd000000-0000-0000-0000-000000000001')
  and pg_temp.google_ops('dd000000-0000-0000-0000-000000000001') = '', 'apply_google_task_snapshot writes Google''s copy without queueing it back');
-- In the app each sync call is its own transaction, and its "this is Google's write" flag ends with it.
select set_config('request.jwt.claim.sub', :'u1', true), set_config('request.jwt.claim.role', '', true), set_config('app.google_sync_write', '', true);
select pg_temp.earlier('dd000000-0000-0000-0000-000000000001');
update public.tasks set title = 'A made-up task, edited here' where id = 'dd000000-0000-0000-0000-000000000001';
select pg_temp.earlier('dd000000-0000-0000-0000-000000000001');
update public.tasks set status = 'cancelled' where id = 'dd000000-0000-0000-0000-000000000001';
select pg_temp.earlier('dd000000-0000-0000-0000-000000000001');
update public.tasks set status = 'open' where id = 'dd000000-0000-0000-0000-000000000001';
update public.tasks set google_sync_enabled = false where id = 'dd000000-0000-0000-0000-000000000001';
update public.tasks set google_sync_enabled = true where id = 'dd000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.google_ops('dd000000-0000-0000-0000-000000000001') = 'create:true create:true delete delete update',
  'an edit, a cancel, a reopen, leaving Google and coming back are each queued: ' || pg_temp.google_ops('dd000000-0000-0000-0000-000000000001'));

-- claim_google_tasks_outbox: the oldest row of each task, once.
select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'service_role', true);
select pg_temp.ok((select count(*) = 1 from public.claim_google_tasks_outbox(false, '00000000-0000-0000-0000-000000000001')),
  'claim_google_tasks_outbox hands out one queued row of a task at a time');
select pg_temp.ok((select count(*) = 0 from public.claim_google_tasks_outbox(false, '00000000-0000-0000-0000-000000000001')),
  'claim_google_tasks_outbox does not hand a claimed row out twice');
-- clear_google_task_id_if_matches: only the id it was told to expect.
select pg_temp.ok(not public.clear_google_task_id_if_matches('dd000000-0000-0000-0000-000000000001', 'g-another', '00000000-0000-0000-0000-000000000001')
  and public.clear_google_task_id_if_matches('dd000000-0000-0000-0000-000000000001', 'g-made-up-1', '00000000-0000-0000-0000-000000000001'),
  'clear_google_task_id_if_matches answers no for another id and yes for the one it expects');
select pg_temp.ok((select google_task_id is null from public.tasks where id = 'dd000000-0000-0000-0000-000000000001'),
  'clear_google_task_id_if_matches cleared the id');
-- upsert_task_from_google: a new task, the same one again, one Google deleted, and a call that names no account.
delete from public.google_tasks_outbox where user_id = '00000000-0000-0000-0000-000000000001';
select public.upsert_task_from_google('g-made-up-2', 'Made on Google', null, null, 'needsAction', now(), null, null, null, 'e1', '0002', null, false, false, '00000000-0000-0000-0000-000000000001', '[]'::jsonb);
select public.upsert_task_from_google('g-made-up-2', 'Made on Google, renamed', 'A made-up note', '2026-12-24', 'completed', now(), null, null, now(), 'e2', '0002', null, false, false, '00000000-0000-0000-0000-000000000001', null);
select pg_temp.ok((select count(*) = 1 and min(title) = 'Made on Google, renamed' and min(status) = 'done' and bool_and(google_sync_enabled) from public.tasks where google_task_id = 'g-made-up-2')
  and public.upsert_task_from_google('g-made-up-3', 'Deleted on Google', null, null, 'needsAction', now(), null, null, null, null, null, null, false, true, '00000000-0000-0000-0000-000000000001', null) is null
  and (select count(*) = 0 from public.google_tasks_outbox where user_id = '00000000-0000-0000-0000-000000000001'),
  'upsert_task_from_google makes a task once, updates it after, makes none for one Google deleted, and queues nothing back');
do $$
begin
  perform public.upsert_task_from_google('g-made-up-4', 'No account', null, null, 'needsAction', now());
  raise exception 'FAIL  upsert_task_from_google ran with no account';
exception when sqlstate 'P0001' then
  if sqlerrm not like 'upsert_task_from_google: no user%' then raise; end if;
  raise notice 'ok  upsert_task_from_google refuses a call that names no account';
end $$;
-- Its last step — another pull made the row first, so the insert makes none and the row is read again — reached here
-- by a trigger that drops this one insert.
create function pg_temp.skip_insert() returns trigger language plpgsql as $$ begin return null; end $$;
create trigger aaa_scenario_skip before insert on public.tasks for each row when (new.google_task_id = 'g-made-up-5') execute function pg_temp.skip_insert();
select pg_temp.ok(public.upsert_task_from_google('g-made-up-5', 'Made twice', null, null, 'needsAction', now(), null, null, null, null, null, null, false, false, '00000000-0000-0000-0000-000000000001', null) is null,
  'upsert_task_from_google reads the row again when its insert made none');
drop trigger aaa_scenario_skip on public.tasks;
-- set_task_parent_from_google: Google's parent, when nothing waits to be sent.
insert into public.tasks (id, user_id, title) values ('dd000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'A made-up parent');
select public.set_task_parent_from_google((select id from public.tasks where google_task_id = 'g-made-up-2'), 'dd000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001');
select pg_temp.ok((select parent_task_id = 'dd000000-0000-0000-0000-000000000002' from public.tasks where google_task_id = 'g-made-up-2'),
  'set_task_parent_from_google sets the parent Google names');
-- detach_tasks_from_deleted_google_list: the list is gone on Google, its tasks stay as plain ones.
insert into public.google_task_lists (id, user_id, google_id, title) values ('ee000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'gl-made-up', 'A made-up list');
update public.tasks set google_tasklist_id = 'ee000000-0000-0000-0000-000000000001' where google_task_id = 'g-made-up-2';
select public.detach_tasks_from_deleted_google_list('ee000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001');
select pg_temp.ok((select count(*) = 1 from public.tasks where title = 'Made on Google, renamed' and google_task_id is null and google_tasklist_id is null and not google_sync_enabled),
  'detach_tasks_from_deleted_google_list leaves the tasks as plain ones');
select set_config('request.jwt.claim.sub', :'u1', true), set_config('request.jwt.claim.role', '', true), set_config('app.google_sync_write', '', true);
-- A task that is on Google, deleted here: its copy there is queued for removal.
update public.tasks set google_task_id = 'g-made-up-6' where id = 'dd000000-0000-0000-0000-000000000001';
delete from public.google_tasks_outbox where task_id = 'dd000000-0000-0000-0000-000000000001';
delete from public.tasks where id = 'dd000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 from public.google_tasks_outbox where task_id = 'dd000000-0000-0000-0000-000000000001'
                     and operation = 'delete' and payload ->> 'google_task_id' = 'g-made-up-6'),
  'a task on Google deleted here queues the removal of its copy there');

-- repeat_google_connected: only for the caller's own account, and only when Google is connected.
select pg_temp.ok(not public.repeat_google_connected(:'u1') and not public.repeat_google_connected(null) and not public.repeat_google_connected(:'u3'),
  'repeat_google_connected: not connected, no account, or another account = false');
insert into public.user_calendar_tokens (user_id, refresh_token) values (:'u1', 'made-up');
select pg_temp.ok(public.repeat_google_connected(:'u1'), 'repeat_google_connected: the caller''s own connected account = true');

-- ════ A task and its slot, a project step and its slot (077, 155) ═══════════════════════════════════════════════════
insert into public.tasks (id, user_id, title) values ('dd000000-0000-0000-0000-000000000003', :'u1', 'A made-up plan');
insert into public.time_blocks (id, user_id, date, title, start_time, duration_minutes, task_id)
values ('ff000000-0000-0000-0000-000000000001', :'u1', '2026-12-28', 'A made-up plan', '10:00', 30, 'dd000000-0000-0000-0000-000000000003');
update public.tasks set title = 'A made-up plan, renamed' where id = 'dd000000-0000-0000-0000-000000000003';
select pg_temp.ok((select title = 'A made-up plan, renamed' from public.time_blocks where id = 'ff000000-0000-0000-0000-000000000001'),
  'a renamed task renames its slot (sync_time_block_title_from_task)');

update public.link_rules set enabled = true where rule_name = 'project_item_delete_cleans_block';
insert into public.projects (id, user_id, name) values ('ab000000-0000-0000-0000-000000000001', :'u1', 'A made-up project');
insert into public.project_phases (id, user_id, project_id, name) values ('ab100000-0000-0000-0000-000000000001', :'u1', 'ab000000-0000-0000-0000-000000000001', 'A made-up phase');
insert into public.project_items (id, user_id, project_id, phase_id, title) values ('ab200000-0000-0000-0000-000000000001', :'u1', 'ab000000-0000-0000-0000-000000000001', 'ab100000-0000-0000-0000-000000000001', 'A made-up step');
insert into public.tasks (id, user_id, title) values ('dd000000-0000-0000-0000-000000000004', :'u1', 'A made-up step');
insert into public.time_blocks (id, user_id, date, title, start_time, duration_minutes, task_id, source_type, source_id)
values ('ff000000-0000-0000-0000-000000000002', :'u1', '2026-12-29', 'A made-up step', '11:00', 30, 'dd000000-0000-0000-0000-000000000004', 'project_item', 'ab200000-0000-0000-0000-000000000001');
delete from public.project_items where id = 'ab200000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 0 from public.time_blocks where id = 'ff000000-0000-0000-0000-000000000002')
  and (select status = 'cancelled' from public.tasks where id = 'dd000000-0000-0000-0000-000000000004'),
  'a deleted project step takes its slot along and cancels its open task (cleanup_block_on_project_item_delete)');

-- ════ merge_games (131) ═════════════════════════════════════════════════════════════════════════════════════════════
insert into public.games (id, user_id, title, library, genres, modes) values
  ('ac000000-0000-0000-0000-000000000001', :'u1', 'A made-up game', 'retro', '{Platform}', '{Single}'),
  ('ac000000-0000-0000-0000-000000000002', :'u1', 'A made-up game (copy)', 'retro', '{Platform,Puzzle}', '{Co-op}');
update public.games set ss_jeu_id = '4711', igdb_id = 4711 where id = 'ac000000-0000-0000-0000-000000000002';
insert into public.game_platforms (id, user_id, game_id, system, is_primary_variant) values
  ('ac100000-0000-0000-0000-000000000001', :'u1', 'ac000000-0000-0000-0000-000000000001', 'snes', true),
  ('ac100000-0000-0000-0000-000000000002', :'u1', 'ac000000-0000-0000-0000-000000000002', 'gba', true);
insert into public.game_scrape_records (game_id, user_id, jeu_id) values ('ac000000-0000-0000-0000-000000000002', :'u1', '4711');
select pg_temp.ok(public.merge_games('ac000000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-000000000002')
    @> '{"moved_platforms": 1, "took_screenscraper": true, "moved_scrape_record": true, "took_igdb": true}'::jsonb,
  'merge_games answers what it moved');
select pg_temp.ok((select count(*) = 0 from public.games where id = 'ac000000-0000-0000-0000-000000000002')
  and (select count(*) = 2 and count(*) filter (where is_primary_variant) = 1 from public.game_platforms where game_id = 'ac000000-0000-0000-0000-000000000001')
  and (select ss_jeu_id = '4711' and genres = '{Platform,Puzzle}' and modes = '{Single,Co-op}' from public.games where id = 'ac000000-0000-0000-0000-000000000001')
  and (select count(*) = 1 from public.game_scrape_records where game_id = 'ac000000-0000-0000-0000-000000000001'),
  'merge_games moves the copy''s platforms, scrape record and facts to the kept game and removes the copy');

-- ════ repeat_days_run (156, 220) — it swallows an account's failure, so its count of failures is the check ═══════════
insert into public.schedule_blocks (id, user_id, title, days_of_week, start_time, end_time)
values ('ad000000-0000-0000-0000-000000000001', :'u1', 'A made-up repeat', '{0,1,2,3,4,5,6}', '08:00', '08:15');
-- An account outside the owner lock has a repeat too: the run leaves it out.
insert into public.schedule_blocks (id, user_id, title, days_of_week, start_time, end_time)
values ('ad000000-0000-0000-0000-000000000003', :'u3', 'A made-up repeat', '{0,1,2,3,4,5,6}', '08:00', '08:15');
select set_config('request.jwt.claim.sub', '', true);
select pg_temp.ok((r ->> 'failed')::int = 0 and (r ->> 'users')::int = 1 and (r ->> 'created')::int >= 1,
  'repeat_days_run goes through the allowed accounts only, with no failure: ' || r::text)
  from public.repeat_days_run((now() at time zone 'Europe/Oslo')::date) r;
select set_config('request.jwt.claim.sub', :'u1', true);

-- ════ The audit log (037, 140): every branch of log_audit ═══════════════════════════════════════════════════════════
insert into public.wish_items (id, user_id, title) values ('ae000000-0000-0000-0000-000000000001', :'u1', 'A made-up wish');
update public.wish_items set title = 'A made-up wish, renamed' where id = 'ae000000-0000-0000-0000-000000000001';
update public.wish_items set updated_at = now() where id = 'ae000000-0000-0000-0000-000000000001';
-- The 30-day sweep runs on about one write in fifty: a seed whose first draw is below 0.02 makes it this one.
insert into public.audit_logs (user_id, table_name, operation, row_id, actor, tx_id, created_at) values (:'u1', 'wish_items', 'INSERT', 'old', 'web', 1, now() - interval '31 days');
do $$
declare
  s integer := 0;
begin
  loop
    perform setseed(s / 1000.0);
    exit when random() < 0.02;
    s := s + 1;
    if s > 999 then raise exception 'FAIL  no seed draws below 0.02 first'; end if;
  end loop;
  perform setseed(s / 1000.0);
end $$;
delete from public.wish_items where id = 'ae000000-0000-0000-0000-000000000001';
select pg_temp.ok((select string_agg(operation, ' ' order by created_at, seq) = 'INSERT UPDATE DELETE' from public.audit_logs where table_name = 'wish_items' and row_id = 'ae000000-0000-0000-0000-000000000001')
  and (select new_data = '{"title": "A made-up wish, renamed"}'::jsonb and actor = 'web' from public.audit_logs where table_name = 'wish_items' and row_id = 'ae000000-0000-0000-0000-000000000001' and operation = 'UPDATE')
  and (select count(*) = 0 from public.audit_logs where row_id = 'old'),
  'log_audit writes an insert, only what an edit changed, a delete — no row for a touch — and sweeps rows older than 30 days');

-- ════ item_conversions_keep (155), and an account that is deleted ═══════════════════════════════════════════════════
insert into public.item_conversions (id, user_id) values ('af000000-0000-0000-0000-000000000001', :'u1');
do $$
begin
  delete from public.item_conversions where id = 'af000000-0000-0000-0000-000000000001';
  raise exception 'FAIL  a conversion record was deleted';
exception when sqlstate 'IT020' then
  raise notice 'ok  a conversion record cannot be deleted (item_conversions_keep)';
end $$;
-- Deleting an account takes its rows along: the keep trigger lets them go, and nothing is audited or queued for it.
insert into public.item_conversions (id, user_id) values ('af000000-0000-0000-0000-000000000003', :'u3');
insert into public.wish_items (id, user_id, title) values ('ae000000-0000-0000-0000-000000000003', :'u3', 'A made-up wish');
delete from auth.users where id = :'u3';
select pg_temp.ok((select count(*) = 0 from public.item_conversions where user_id = :'u3')
  and (select count(*) = 0 from public.audit_logs where user_id = :'u3'),
  'a deleted account takes its conversion records and its audit trail along (item_conversions_keep, log_audit)');
