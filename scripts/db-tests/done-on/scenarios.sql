-- Migration 219 (Dev Request "daily fixes", owner, 07.12.2026) on the item chain with 216 and 129's real stamp, after
-- 219 ran twice (scripts/verify-db-done-on.mjs). Setup and checks run as the superuser; app writes as `authenticated`
-- (test.uid unset = the owner); a service-role write (a Google Tasks pull) with test.uid 'none'.
--   S  Skip this day on a missed day: skipped, no slot, changed; Undo puts it back to Missed; a day still to come is
--      156's split as before.
--   D  Done on: an edited completed_at on a done task is kept; a future one is refused for every writer (with five
--      minutes of clock slack); an old row is never blocked by an unrelated write; a re-dated movie tick moves no watch.
-- Made-up titles only.
create or replace function public.do_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
grant execute on function public.do_ok(boolean, text) to authenticated, service_role;
create table public.do_keep (k text primary key, v jsonb);
grant all on public.do_keep to authenticated, service_role;
create or replace function public.do_v(p_k text) returns jsonb language sql as $$ select v from public.do_keep where k = p_k $$;
grant execute on function public.do_v(text) to authenticated, service_role;
-- The error a write meets, or 'written'.
create or replace function public.do_try(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'written';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end $$;
grant execute on function public.do_try(text) to authenticated, service_role;
-- What the checks read, as the superuser sees it.
create or replace function public.do_task(p uuid) returns public.tasks language sql security definer set search_path = '' as $$
  select * from public.tasks where id = p
$$;
grant execute on function public.do_task(uuid) to authenticated, service_role;
create or replace function public.do_day(p_plan uuid, p_date date) returns public.tasks language sql security definer set search_path = '' as $$
  select * from public.tasks where schedule_block_id = p_plan and occurrence_date = p_date
$$;
grant execute on function public.do_day(uuid, date) to authenticated, service_role;
create or replace function public.do_slots(p_plan uuid, p_date date) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.time_blocks where schedule_block_id = p_plan and occurrence_date = p_date
$$;
grant execute on function public.do_slots(uuid, date) to authenticated, service_role;

-- ── Setup: "Job Power", every day from 01.11.2026 at 17:00–18:00 (no Google) ──
insert into public.schedule_blocks (id, user_id, title, days_of_week, start_time, end_time, category, effective_from, except_dates,
                                    repeat_kind, google_target, domain, priority, busy) values
  ('c2000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000001', 'Job Power', '{0,1,2,3,4,5,6}', '17:00', '18:00',
   'other', '2026-11-01', '{}', 'weekly', 'none', 'work', 'medium', true);
-- The job on 18.11 makes the day; on 19.11 it closes 18.11 as missed (its own day, 23:59:59 Oslo) and makes 19.11.
select public.repeat_days_for_user('00000000-0000-0000-0000-000000000001', '2026-11-18');
select public.repeat_days_for_user('00000000-0000-0000-0000-000000000001', '2026-11-19');
select public.do_ok((public.do_day('c2000000-0000-4000-8000-000000000001', '2026-11-18')).closed_reason = 'missed'
  and (public.do_day('c2000000-0000-4000-8000-000000000001', '2026-11-18')).completed_at = '2026-11-18 23:59:59+01'
  and public.do_slots('c2000000-0000-4000-8000-000000000001', '2026-11-18') = 0,
  'setup: 18.11 passed unticked — closed as missed on its day, no slot');

-- ═══ S. Skip this day on a missed day ════════════════════════════════════════
set role authenticated;
do $$
declare p uuid := 'c2000000-0000-4000-8000-000000000001'; v uuid := (public.do_day(p, '2026-11-18')).id; r jsonb;
begin
  r := public.app_repeat_day(p, '2026-11-18', 'skip', '2026-11-19');
  perform public.do_ok((r ->> 'changed')::boolean and (r ->> 'taskId')::uuid = v and r ->> 'blockId' is null
      and r ->> 'previousStatus' = 'cancelled' and r ->> 'previousReason' = 'missed',
    'S1 skip on a missed day answers changed (never "Already skipped"), the same task, no slot');
  perform public.do_ok((public.do_task(v)).status = 'cancelled' and (public.do_task(v)).closed_reason is null
      and (public.do_task(v)).completed_at = '2026-11-18 23:59:59+01' and public.do_slots(p, '2026-11-18') = 0
      and not exists (select 1 from public.schedule_blocks s where s.id = p and '2026-11-18'::date = any (s.except_dates)),
    'S1 …the day reads Skipped (the missed marker gone), still closed on its own day, no slot, the day still in the repeat');
  r := public.app_repeat_day(p, '2026-11-18', 'skip', '2026-11-19');
  perform public.do_ok(not (r ->> 'changed')::boolean, 'S2 a second skip: changed false (already skipped)');
  r := public.app_repeat_day(p, '2026-11-18', 'undo', '2026-11-19');
  perform public.do_ok((r ->> 'changed')::boolean and (r ->> 'missed')::boolean
      and (public.do_task(v)).status = 'cancelled' and (public.do_task(v)).closed_reason = 'missed'
      and (public.do_task(v)).completed_at = '2026-11-18 23:59:59+01' and public.do_slots(p, '2026-11-18') = 0,
    'S3 Undo of that skip puts the day back to Missed, on its own day — never open on a past day');
  r := public.app_repeat_day(p, '2026-11-18', 'undo', '2026-11-19');
  perform public.do_ok(not (r ->> 'changed')::boolean and (public.do_task(v)).closed_reason = 'missed', 'S3 …undo again: nothing changes');
  -- The late tick stays (the owner may have gone and forgotten): done today; its Undo makes it missed again.
  r := public.app_repeat_day(p, '2026-11-18', 'done', '2026-11-19');
  perform public.do_ok((r ->> 'changed')::boolean and (public.do_task(v)).status = 'done' and (public.do_task(v)).closed_reason is null
      and (public.do_task(v)).completed_at > now() - interval '1 minute',
    'S4 a late tick of a missed day: done, stamped at the tick ("Today, change later")');
  r := public.app_repeat_day(p, '2026-11-18', 'undo', '2026-11-19');
  perform public.do_ok((r ->> 'changed')::boolean and (r ->> 'missed')::boolean and (public.do_task(v)).closed_reason = 'missed'
      and (public.do_task(v)).completed_at = '2026-11-18 23:59:59+01',
    'S4 …its Undo: Missed again on its day');
end $$;
reset role;

-- A past day the job never made (no task yet): skip makes its task, with no slot, cancelled on its day.
set role authenticated;
do $$
declare p uuid := 'c2000000-0000-4000-8000-000000000001'; r jsonb; v uuid;
begin
  r := public.app_repeat_day(p, '2026-11-10', 'skip', '2026-11-19');
  v := (r ->> 'taskId')::uuid;
  perform public.do_ok((r ->> 'changed')::boolean and (r ->> 'created')::boolean and r ->> 'blockId' is null
      and (public.do_task(v)).status = 'cancelled' and (public.do_task(v)).closed_reason is null
      and (public.do_task(v)).occurrence_date = '2026-11-10' and (public.do_task(v)).due_date = '2026-11-10'
      and (public.do_task(v)).completed_at = '2026-11-10 23:59:59+01' and public.do_slots(p, '2026-11-10') = 0,
    'S5 skip on a past day with no task: its task is made (no slot) and skipped on its own day');
  r := public.app_repeat_day(p, '2026-11-10', 'undo', '2026-11-19');
  perform public.do_ok((r ->> 'missed')::boolean and (public.do_task(v)).closed_reason = 'missed', 'S5 …its Undo: Missed');
end $$;
reset role;

-- A day still to come: 156's split, as before (a slot of its own, off the series); Undo opens it.
set role authenticated;
do $$
declare p uuid := 'c2000000-0000-4000-8000-000000000001'; v uuid := (public.do_day(p, '2026-11-19')).id; r jsonb;
begin
  r := public.app_repeat_day(p, '2026-11-19', 'skip', '2026-11-19');
  perform public.do_ok((r ->> 'changed')::boolean and (r ->> 'taskId')::uuid = v and r ->> 'blockId' is not null
      and public.do_slots(p, '2026-11-19') = 1 and (public.do_task(v)).status = 'cancelled',
    'S6 skip on today: 142''s split as before — its own slot, the same task, cancelled');
  r := public.app_repeat_day(p, '2026-11-19', 'undo', '2026-11-19');
  perform public.do_ok((r ->> 'changed')::boolean and not (r ->> 'missed')::boolean and (public.do_task(v)).status = 'open',
    'S6 …Undo skip opens it (not a past day)');
end $$;
reset role;

-- ═══ D. Done on ═════════════════════════════════════════════════════════════
set role authenticated;
insert into public.tasks (id, title, status, priority, domain, section, due_date)
values ('c2000000-0000-4000-8000-0000000000d1', 'Watch the forgotten film', 'open', 'medium', 'personal', 'backlog', '2026-11-25');
update public.tasks set status = 'done' where id = 'c2000000-0000-4000-8000-0000000000d1';
select public.do_ok((public.do_task('c2000000-0000-4000-8000-0000000000d1')).completed_at > now() - interval '1 minute',
  'D1 ticked: done today (the tick stays "today")');
update public.tasks set completed_at = '2026-11-29 21:15+01' where id = 'c2000000-0000-4000-8000-0000000000d1';
select public.do_ok((public.do_task('c2000000-0000-4000-8000-0000000000d1')).completed_at = '2026-11-29 21:15+01'
    and (public.do_task('c2000000-0000-4000-8000-0000000000d1')).status = 'done',
  'D1 Done on: an edited completed_at on a done task is kept (129''s stamp keeps what the writer sends)');
update public.tasks set title = 'Watch the forgotten film!' where id = 'c2000000-0000-4000-8000-0000000000d1';
select public.do_ok((public.do_task('c2000000-0000-4000-8000-0000000000d1')).completed_at = '2026-11-29 21:15+01',
  'D1 …and a later write of the task keeps it');
select public.do_ok(public.do_try($q$update public.tasks set completed_at = now() + interval '1 day' where id = 'c2000000-0000-4000-8000-0000000000d1'$q$) like '23514 %'
    and (public.do_task('c2000000-0000-4000-8000-0000000000d1')).completed_at = '2026-11-29 21:15+01',
  'D2 a close time tomorrow is refused (23514), the old one kept');
select public.do_ok(public.do_try($q$insert into public.tasks (title, status, priority, domain, section, completed_at) values ('Done ahead', 'done', 'medium', 'personal', 'backlog', now() + interval '2 hours')$q$) like '23514 %',
  'D2 …an insert closed in the future too');
select public.do_ok(public.do_try($q$update public.tasks set status = 'open' where id = 'c2000000-0000-4000-8000-0000000000d1'$q$) = 'written'
    and public.do_try($q$update public.tasks set status = 'done', completed_at = now() + interval '3 days' where id = 'c2000000-0000-4000-8000-0000000000d1'$q$) like '23514 %',
  'D2 …and a tick that sends a future time (an Undo''s retick)');
update public.tasks set status = 'done', completed_at = '2026-11-29 21:15+01' where id = 'c2000000-0000-4000-8000-0000000000d1';
select public.do_ok((public.do_task('c2000000-0000-4000-8000-0000000000d1')).completed_at = '2026-11-29 21:15+01',
  'D2 a retick at a past time (Undo''s) keeps that time');
select public.do_ok(public.do_try($q$update public.tasks set completed_at = now() + interval '1 minute' where id = 'c2000000-0000-4000-8000-0000000000d1'$q$) = 'written',
  'D3 a minute ahead passes (a device''s clock a little ahead of the database''s)');
reset role;
-- Every writer: the service role (a Google Tasks pull, the assistant) and the superuser meet the same guard.
set test.uid = 'none';
select public.do_ok(public.do_try($q$update public.tasks set completed_at = now() + interval '1 day' where id = 'c2000000-0000-4000-8000-0000000000d1'$q$) like '23514 %',
  'D4 the service role is refused too');
set test.uid = '';
select public.do_ok(public.do_try($q$update public.tasks set completed_at = now() + interval '1 day' where id = 'c2000000-0000-4000-8000-0000000000d1'$q$) like '23514 %',
  'D4 …and plain SQL');
-- An old row with a future close (written before 219, here with the triggers off) is never blocked by an unrelated write.
set session_replication_role = replica;
insert into public.tasks (id, user_id, title, status, priority, domain, section, completed_at)
values ('c2000000-0000-4000-8000-0000000000d2', '00000000-0000-0000-0000-000000000001', 'Old row', 'done', 'medium', 'personal', 'backlog', now() + interval '10 days');
set session_replication_role = origin;
set role authenticated;
select public.do_ok(public.do_try($q$update public.tasks set title = 'Old row, renamed' where id = 'c2000000-0000-4000-8000-0000000000d2'$q$) = 'written',
  'D5 an old row''s unrelated write goes through (only a write that sets the close time is checked)');
reset role;

-- ═══ D6. A re-dated movie tick moves no watch (216; owner: a watch sent to Trakt keeps its date) ═══
update public.trakt_sync_state set history_synced_at = now() where user_id = '00000000-0000-0000-0000-000000000001';
insert into public.movies (id, tmdb_id, title) values ('c0000000-0000-0000-0000-000000000001', 9201, 'Hunger Games');
insert into public.user_movie_entries (id, user_id, title, movie_id, status) values
  ('c1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Hunger Games', 'c0000000-0000-0000-0000-000000000001', 'wishlist');
set role authenticated;
do $$
declare r jsonb; v uuid;
begin
  r := public.app_save_item(jsonb_build_object('title', 'Watch Hunger Games', 'domain', 'personal', 'priority', 'medium', 'date', '2026-11-28',
         'time', '19:00', 'durationMinutes', 60, 'google', 'none', 'today', '2026-11-25'),
       jsonb_build_object('kind', 'movie', 'id', 'c1000000-0000-0000-0000-000000000001'));
  insert into public.do_keep values ('hg', r);
end $$;
update public.tasks set status = 'done' where id = (public.do_v('hg') ->> 'taskId')::uuid;
reset role;
insert into public.do_keep select 'hgWatch', to_jsonb(w) from public.media_watches w where w.movie_entry_id = 'c1000000-0000-0000-0000-000000000001';
insert into public.do_keep select 'hgOutbox', to_jsonb(count(*)) from public.trakt_outbox where item_key = 'movie:9201';
select public.do_ok((select count(*) from public.media_watches where movie_entry_id = 'c1000000-0000-0000-0000-000000000001') = 1
    and (public.do_v('hgOutbox') #>> '{}')::int >= 1,
  'D6 setup: the tick wrote its one watch, dated at the tick, and queued it for Trakt');
set role authenticated;
update public.tasks set completed_at = now() - interval '9 days' where id = (public.do_v('hg') ->> 'taskId')::uuid;
reset role;
select public.do_ok((select count(*) from public.media_watches where movie_entry_id = 'c1000000-0000-0000-0000-000000000001') = 1
    and (select to_jsonb(w) from public.media_watches w where w.movie_entry_id = 'c1000000-0000-0000-0000-000000000001') = public.do_v('hgWatch')
    and (select count(*) from public.trakt_outbox where item_key = 'movie:9201') = (public.do_v('hgOutbox') #>> '{}')::int
    and (select after ->> 'watched_at' from public.task_link_effects where task_id = (public.do_v('hg') ->> 'taskId')::uuid and effect = 'movie_watched')
        = public.do_v('hgWatch') ->> 'watched_at'
    and (select status from public.user_movie_entries where id = 'c1000000-0000-0000-0000-000000000001') = 'completed',
  'D6 Done on moved the task 9 days back: the watch, its Trakt queue and the ledger are untouched (no re-dating of watches)');

-- ═══ D7. A close another trigger derives from a device time ahead is clamped, never refused (guardian, 07.12.2026) ═══
-- Kobo's reading events and a game's last play accept device times up to a day ahead (kobo-sync's parseEvent, 211's
-- game_play_closes_plan); refusing the derived close would roll back the sync's own write. The plan is dated on the
-- Oslo day of the device time, so the 211 day rule closes it.
insert into public.books (id, user_id, title) values ('c3000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'A made-up novel');
insert into public.games (id, user_id, title) values ('c3000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'A made-up game');
set role authenticated;
do $$
declare v_day text := ((now() + interval '2 hours') at time zone 'Europe/Oslo')::date::text;
begin
  insert into public.do_keep values ('book', public.app_save_item(jsonb_build_object('title', 'Read the novel', 'domain', 'personal', 'priority', 'medium',
    'date', v_day, 'time', '19:00', 'durationMinutes', 60, 'google', 'none', 'today', v_day), jsonb_build_object('kind', 'book', 'id', 'c3000000-0000-0000-0000-000000000001')));
  insert into public.do_keep values ('game', public.app_save_item(jsonb_build_object('title', 'Play the game', 'domain', 'personal', 'priority', 'medium',
    'date', v_day, 'time', '19:00', 'durationMinutes', 60, 'google', 'none', 'today', v_day), jsonb_build_object('kind', 'game', 'id', 'c3000000-0000-0000-0000-000000000002')));
end $$;
reset role;
select public.do_ok((public.do_task((public.do_v('book') ->> 'taskId')::uuid)).status = 'open'
    and (public.do_task((public.do_v('game') ->> 'taskId')::uuid)).status = 'open',
  'D7 setup: a plan of the book and one of the game, open');
-- The sync's write (the service role), a device clock two hours ahead.
set test.uid = 'none';
select public.do_ok(public.do_try($q$insert into public.reading_page_events (user_id, book_id, page, started_at)
    values ('00000000-0000-0000-0000-000000000001', 'c3000000-0000-0000-0000-000000000001', 12, now() + interval '2 hours')$q$) = 'written',
  'D7 a Kobo reading two hours ahead is written (the sync never fails on it)');
-- (A check in its own statement: the one that wrote can't see its own row.)
select public.do_ok((select count(*) from public.reading_page_events where book_id = 'c3000000-0000-0000-0000-000000000001') = 1,
  'D7 …the reading event is there');
select public.do_ok((public.do_task((public.do_v('book') ->> 'taskId')::uuid)).status = 'done'
    and (public.do_task((public.do_v('book') ->> 'taskId')::uuid)).completed_at <= now(),
  'D7 …and closes the book''s plan at a time no later than now (clamped, not refused)');
select public.do_ok(public.do_try($q$update public.games set last_played_at = now() + interval '2 hours'
    where id = 'c3000000-0000-0000-0000-000000000002'$q$) = 'written',
  'D7 a game''s last play two hours ahead is written');
select public.do_ok((select last_played_at > now() from public.games where id = 'c3000000-0000-0000-0000-000000000002'),
  'D7 …the game keeps its last play as the device sent it');
select public.do_ok((public.do_task((public.do_v('game') ->> 'taskId')::uuid)).status = 'done'
    and (public.do_task((public.do_v('game') ->> 'taskId')::uuid)).completed_at <= now(),
  'D7 …and closes the game''s plan at a time no later than now');
-- The same writer setting a task's close directly is still refused.
select public.do_ok(public.do_try($q$update public.tasks set completed_at = now() + interval '2 hours'
    where id = 'c2000000-0000-4000-8000-0000000000d1'$q$) like '23514 %',
  'D7 a direct write of a future close is still refused (only a derived close is clamped)');
set test.uid = '';
