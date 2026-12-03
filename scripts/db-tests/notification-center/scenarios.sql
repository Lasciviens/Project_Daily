-- Migration 217 (the notification center: every push is a notification row first; read = archived; nothing deleted
-- behind the owner's back; the feed's Archive tab and posters) after it ran twice (scripts/verify-db-notification-center.mjs),
-- on 211–214 and the stand-ins of notifications/seed.sql and notification-center/seed.sql. Setup and the producers run
-- as the superuser (the service role's stand-in); app reads and writes run as `authenticated` (test.uid picks the
-- caller: unset = the owner, user 2 = another allowed account).
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
grant execute on function public.t_ok(boolean, text) to authenticated;
create or replace function public.t_refused(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'written';
exception when others then
  return sqlstate;
end $$;
grant execute on function public.t_refused(text) to authenticated;

-- Owner = …01, another account = …02. Days: "today" is 03.12.2026 in Oslo (p_now 06:00 UTC = 07:00 Oslo).
insert into public.supplement_schedules (id, user_id, title) values
  ('51000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Kreatin'),
  ('51000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', 'Not yours');
insert into public.media_release_reminders (id, user_id, media_type, tmdb_id, title, poster_path, release_date, offsets, sent_offsets) values
  ('52000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'movie', 101, 'Dune Part Three', '/dune3_AB-c.jpg', date '2026-12-10', '{7,0}', '{}'),
  ('52000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'tv', 202, 'A Show', 'https://evil.example/p.jpg', date '2026-12-08', '{30,7,1}', '{}'),
  ('52000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'movie', 303, 'Far Away', null, date '2027-01-20', '{7,0}', '{}'),
  ('52000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000002', 'movie', 404, 'Not yours', null, date '2026-12-10', '{7,0}', '{}');
insert into public.ai_reports (id, user_id, week_start, status) values
  ('53000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', date '2026-11-23', 'ready'),
  ('53000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', date '2026-11-16', 'failed'),
  ('53000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', date '2026-11-09', 'queued'),
  ('53000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000002', date '2026-11-23', 'ready');
insert into public.wish_items (id, user_id, title, period_start, status) values
  ('54000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Lisbon in spring', date '2026-12-03', 'idea'),
  ('54000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'Done already', date '2026-12-03', 'done'),
  ('54000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'Later', date '2026-12-04', 'planned');

-- ── The migration ────────────────────────────────────────────────────────────
select public.t_ok(to_regprocedure('public.notification_feed(integer, timestamptz, boolean, text[], boolean)') is not null
  and to_regprocedure('public.notification_feed(integer, timestamptz, boolean, text[])') is null,
  'two runs leave the feed with one signature (five arguments; the four-argument one is gone)');
select public.t_ok((select array_agg(public.notification_default_channel(k) order by k) from unnest(array['ai_rolled_back', 'release_reminder',
  'supplement_due', 'weekly_report_failed', 'weekly_report_ready', 'wish_period_start']) k)
  = array['push_now', 'push_now', 'push_now', 'push_now', 'push_now', 'push_morning'],
  'each new kind goes where the owner''s push went before: Now, and the wish line in the morning push');
select public.t_ok(not has_function_privilege('authenticated', p, 'execute'),
  format('the browser cannot call %s', p))
  from unnest(array['public.notifications_release_due(uuid, timestamptz)', 'public.notify_supplement_due(uuid, uuid, date, time, timestamptz)',
    'public.notify_weekly_report(uuid, uuid)', 'public.notify_ai_rolled_back(uuid, text, timestamptz)', 'public.notifications_daily(timestamptz)',
    'public.notifications_claim(uuid, text, timestamptz)']) p;

-- ── Each new kind has one shape ──────────────────────────────────────────────
select public.t_ok(public.t_refused($q$select public.notify_row('00000000-0000-0000-0000-000000000001', 'release_reminder', 'media_release_reminder', '52000000-0000-0000-0000-000000000001', null, null, 'release_reminder:x')$q$) = '23514',
  'a release reminder without its day is refused');
select public.t_ok(public.t_refused($q$select public.notify_row('00000000-0000-0000-0000-000000000001', 'supplement_due', 'supplement_schedule', '51000000-0000-0000-0000-000000000001', 'psn', date '2026-12-03', 'supplement_due:x')$q$) = '23514',
  'a dose notice with a service is refused');
select public.t_ok(public.t_refused($q$select public.notify_row('00000000-0000-0000-0000-000000000001', 'ai_rolled_back', 'ai_report', '53000000-0000-0000-0000-000000000001', null, null, 'ai_rolled_back:x')$q$) = '23514',
  'a rollback notice that links to a thing is refused');
select public.t_ok(public.t_refused($q$select public.notify_row('00000000-0000-0000-0000-000000000001', 'weekly_report_ready', 'shop_item', '53000000-0000-0000-0000-000000000001', null, date '2026-11-23', 'weekly_report_ready:x')$q$) = '23514',
  'a report notice linked as something else is refused');
select public.t_ok(public.t_refused($q$select public.notify_row('00000000-0000-0000-0000-000000000001', 'wish_period_start', 'url', '54000000-0000-0000-0000-000000000001', null, date '2026-12-03', 'wish_period_start:x')$q$) = '23514',
  'an unknown link kind is refused');

-- ── Release reminders (122 → 217) ────────────────────────────────────────────
select public.t_ok(public.notifications_release_due('00000000-0000-0000-0000-000000000001', timestamptz '2026-12-03 06:00+00') = 2,
  'the morning run: two of the owner''s reminders are due (7 days; 5 days with 30 and 7 passed), the far one is not');
select public.t_ok((select sent_offsets from public.media_release_reminders where id = '52000000-0000-0000-0000-000000000001') = '{7}'
  and (select sent_offsets from public.media_release_reminders where id = '52000000-0000-0000-0000-000000000002') = '{7,30}'
  and (select sent_offsets from public.media_release_reminders where id = '52000000-0000-0000-0000-000000000003') = '{}'
  and (select sent_offsets from public.media_release_reminders where id = '52000000-0000-0000-0000-000000000004') = '{}',
  'every passed mark is written down (never a burst later); the far one and the other account''s are untouched');
select public.t_ok((select count(*) from public.notifications where kind = 'release_reminder' and link_id = '52000000-0000-0000-0000-000000000002'
  and dedupe_key = 'release_reminder:52000000-0000-0000-0000-000000000002:2026-12-08:7' and due_on = date '2026-12-08') = 1,
  'one notice for the missed marks, named by the nearest one (7), with the release day');
select public.t_ok(public.notifications_release_due('00000000-0000-0000-0000-000000000001', timestamptz '2026-12-03 06:30+00') = 0,
  'a second run the same morning adds nothing');
-- (A producer's writes are seen by the next statement, not by the same one: each check reads after its call.)
select public.t_ok(public.notifications_release_due('00000000-0000-0000-0000-000000000001', timestamptz '2026-12-10 06:00+00') = 1, 'on the release day one reminder is due');
select public.t_ok((select count(*) from public.notifications where kind = 'release_reminder' and link_id = '52000000-0000-0000-0000-000000000001') = 2,
  '…its 0 mark, a second notice');

-- ── Dose reminders (160 → 217) ───────────────────────────────────────────────
select public.t_ok(public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001', date '2026-12-03', time '08:00', timestamptz '2026-12-03 07:15+00') = 'push_now',
  'a claimed dose becomes a notice and answers its channel (Now)');
select public.t_ok((select pushed_at from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000001:2026-12-03:0800') = timestamptz '2026-12-03 07:15+00'
  and (select due_on from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000001:2026-12-03:0800') = date '2026-12-03',
  'Now: the notice is stamped as pushed by the reminder''s own push (the notifications timer never sends it again)');
select public.t_ok(not public.notifications_push_due('push_now', now())
  or not exists (select 1 from public.notifications where kind = 'supplement_due' and pushed_at is null),
  'the dose notice is not waiting for the Now timer');
select public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001', date '2026-12-03', time '08:00', timestamptz '2026-12-03 07:45+00');
select public.t_ok((select count(*) from public.notifications where kind = 'supplement_due' and link_id = '51000000-0000-0000-0000-000000000001') = 1,
  'a repeat reminder of the same dose finds its notice (no second row)');
select public.t_ok(public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000002', date '2026-12-03', time '08:00') is null,
  'another account''s schedule answers nothing');
select public.t_ok(not exists (select 1 from public.notifications where link_id = '51000000-0000-0000-0000-000000000002'), '…and makes no notice');
insert into public.notification_prefs (user_id, kind, channel) values ('00000000-0000-0000-0000-000000000001', 'supplement_due', 'in_app');
select public.t_ok(public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001', date '2026-12-03', time '20:00') = 'in_app',
  'In app chosen: the channel says so (push-send sends nothing for it)');
select public.t_ok(exists (select 1 from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000001:2026-12-03:2000' and pushed_at is null),
  '…a notice, with no push stamp');
delete from public.notification_prefs where kind = 'supplement_due';
set role authenticated;
insert into public.food_log_entries (user_id, date, status, supplement_schedule_id, dose_time)
values ('00000000-0000-0000-0000-000000000001', date '2026-12-03', 'eaten', '51000000-0000-0000-0000-000000000001', time '08:00');
reset role;
select public.t_ok((select read_at from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000001:2026-12-03:0800') is not null
  and (select read_at from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000001:2026-12-03:2000') is null,
  'taking the 08:00 dose (its diary line, written in the app) archives its notice only');
set role authenticated;
insert into public.supplement_dose_state (user_id, schedule_id, dose_date, dose_time, skipped_at)
values ('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001', date '2026-12-03', time '20:00', now());
reset role;
select public.t_ok((select read_at from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000001:2026-12-03:2000') is not null,
  'skipping the 20:00 dose archives its notice');

-- ── The weekly report and a learning rollback (`claude`, 217) ────────────────
select public.t_ok(public.notify_weekly_report('00000000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000002') is not null, 'a failed report makes a notice');
select public.t_ok((select kind || ' ' || due_on from public.notifications where link_id = '53000000-0000-0000-0000-000000000002') = 'weekly_report_failed 2026-11-16',
  '…the failure notice, its week as the day (the kind is read from the report, never from the caller)');
select public.t_ok(public.notify_weekly_report('00000000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000003') is null
  and public.notify_weekly_report('00000000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000004') is null,
  'a queued report, or another account''s, makes nothing');
update public.ai_reports set status = 'ready' where id = '53000000-0000-0000-0000-000000000002';
select public.t_ok(public.notify_weekly_report('00000000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000002') is not null, 'the same report made again and ready: a notice');
select public.t_ok((select read_at from public.notifications where kind = 'weekly_report_failed' and link_id = '53000000-0000-0000-0000-000000000002') is not null
  and exists (select 1 from public.notifications where kind = 'weekly_report_ready' and link_id = '53000000-0000-0000-0000-000000000002' and read_at is null),
  '…the ready notice, and its failure notice archived');
select public.t_ok(public.notify_weekly_report('00000000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000002') is null,
  'asked twice: one notice');
select public.t_ok(public.notify_ai_rolled_back('00000000-0000-0000-0000-000000000001', 'quick_guess', timestamptz '2026-12-03 20:00+00') is not null
  and public.notify_ai_rolled_back('00000000-0000-0000-0000-000000000001', 'quick_guess', timestamptz '2026-12-03 21:00+00') is null,
  'a rollback: one notice per job and Oslo day');
select public.t_ok(public.t_refused($q$select public.notify_ai_rolled_back('00000000-0000-0000-0000-000000000001', 'x'';drop', now())$q$) = '22023'
  and public.t_refused($q$select public.notify_ai_rolled_back('00000000-0000-0000-0000-000000000001', 'Quick:Guess', now())$q$) = '22023',
  'a job outside the code pattern is refused');

-- ── A wish's period starting (the nightly job, 217) ──────────────────────────
select public.notifications_daily(timestamptz '2026-12-03 04:40+00');
select public.t_ok((select count(*) from public.notifications where kind = 'wish_period_start') = 1
  and exists (select 1 from public.notifications where kind = 'wish_period_start' and link_id = '54000000-0000-0000-0000-000000000001' and due_on = date '2026-12-03'),
  'the nightly job: one notice for a wish (an idea) whose period starts today; none for a done one or tomorrow''s');
select public.notifications_daily(timestamptz '2026-12-03 05:40+00');
select public.t_ok((select count(*) from public.notifications where kind = 'wish_period_start') = 1, 'a second run adds nothing');

-- ── The morning push carries the wish (Morning), the Now timer the rest ───────
select public.t_ok((select array_agg(c.kind order by c.kind) from public.notifications_claim('00000000-0000-0000-0000-000000000001', 'push_morning', now()) c)
  = array['wish_period_start'], 'the morning run claims the wish notice');
select public.t_ok((select string_agg(c.kind || '=' || coalesce(c.subject, '-'), ',' order by c.kind, c.subject) from public.notifications_claim('00000000-0000-0000-0000-000000000001', 'push_now', now()) c)
  = 'ai_rolled_back=quick guess,release_reminder=A Show,release_reminder=Dune Part Three,release_reminder=Dune Part Three,weekly_report_ready=-',
  'the Now claim: the releases (their names; Dune twice: a week before and the day), the ready report and the rollback (its job as words); not the archived failure, not a dose the reminder pushed');

-- ── The feed: Unread or Archive, posters, media type ─────────────────────────
set role authenticated;
select public.t_ok((select count(*) from public.notification_feed(200, null, true, null, false)) = (select count(*) from public.notifications where user_id = '00000000-0000-0000-0000-000000000001' and read_at is null)
  and (select bool_and(read_at is null) from public.notification_feed(200, null, true)),
  'Unread: the owner''s unread notices (an older call without p_archived still works)');
select public.t_ok((select count(*) from public.notification_feed(200, null, false, null, true)) = 3
  and (select bool_and(read_at is not null) from public.notification_feed(200, null, false, null, true)),
  'Archive: only the read ones (the taken and the skipped dose, the old failure)');
select public.t_ok((select subject_poster || ' ' || subject_media || ' ' || subject_tmdb from public.notification_feed(200, null, false, array['release_reminder'], false) where link_id = '52000000-0000-0000-0000-000000000001' limit 1)
  = '/dune3_AB-c.jpg movie 101', 'a release: its poster path, a film, its TMDB id');
select public.t_ok((select subject_poster is null and subject_media = 'tv' and subject_tmdb = 202 from public.notification_feed(200, null, false, array['release_reminder'], false) where link_id = '52000000-0000-0000-0000-000000000002' limit 1),
  'a poster that is not a TMDB path (a URL) is left out; a show says tv');
select public.t_ok((select subject from public.notification_feed(200, null, false, array['ai_rolled_back'], false)) = 'quick guess'
  and (select subject from public.notification_feed(200, null, false, array['supplement_due'], true) limit 1) = 'Kreatin'
  and (select subject from public.notification_feed(200, null, false, array['wish_period_start'], false)) = 'Lisbon in spring',
  'names: the rollback''s job, the dose''s supplement, the wish');
set test.uid = '00000000-0000-0000-0000-000000000002';
select public.t_ok((select count(*) from public.notification_feed(200, null, false, null, false)) = 0, 'another account sees none of the owner''s notices');
reset test.uid;
select public.t_ok(public.t_refused($q$update public.notifications set kind = 'sign_in_failed' where kind = 'wish_period_start'$q$) = '42501'
  and public.t_refused($q$select public.notify_weekly_report('00000000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000001')$q$) = '42501',
  'the browser can''t change a notice''s kind or call a producer');
update public.notifications set read_at = now() where kind = 'wish_period_start';
select public.t_ok((select count(*) from public.notification_feed(200, null, false, array['wish_period_start'], true)) = 1,
  'archiving (read) moves it to the Archive tab');
update public.notifications set read_at = null where kind = 'wish_period_start';
select public.t_ok((select count(*) from public.notification_feed(200, null, true, array['wish_period_start'], false)) = 1,
  'Unread again: back in the Unread tab');
reset role;

-- ── Nothing is deleted behind the owner's back ───────────────────────────────
insert into public.media_follows (id, user_id, kind, tmdb_id, name) values
  ('55000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'director', 525, 'A director');
insert into public.media_follow_events (id, user_id, follow_id, kind, tmdb_id, title, poster_path)
values ('56000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', '55000000-0000-0000-0000-000000000001', 'new_title', 77, 'A film', '/film_77.jpg');
select public.t_ok(exists (select 1 from public.notifications where link_id = '56000000-0000-0000-0000-000000000001' and read_at is null),
  'a follow event the server wrote is a notice');
delete from public.media_follow_events where id = '56000000-0000-0000-0000-000000000001';
select public.t_ok(exists (select 1 from public.notifications where link_id = '56000000-0000-0000-0000-000000000001' and read_at is not null),
  'its event removed: the notice stays, archived (before 217 it was deleted)');

-- ── The morning push and Monday's digest are notices themselves ──────────────
select public.t_ok(public.notify_delivery('00000000-0000-0000-0000-000000000001', 'morning_summary', timestamptz '2026-12-03 06:00+00') is not null,
  'the morning push records itself: a morning summary for the day');
select public.t_ok((select due_on = date '2026-12-03' and pushed_at = timestamptz '2026-12-03 06:00+00' and read_at is null and dedupe_key = 'morning_summary:2026-12-03'
  from public.notifications where kind = 'morning_summary'),
  '…its day is the row''s day (no text), stamped pushed (no timer sends it again), unread');
select public.t_ok(public.notify_delivery('00000000-0000-0000-0000-000000000001', 'morning_summary', timestamptz '2026-12-03 06:30+00') is null,
  'a second morning run the same day adds nothing');
select public.notify_delivery('00000000-0000-0000-0000-000000000001', 'morning_summary', timestamptz '2026-12-04 06:00+00');
select public.t_ok((select read_at from public.notifications where dedupe_key = 'morning_summary:2026-12-03') = timestamptz '2026-12-04 06:00+00'
  and (select read_at from public.notifications where dedupe_key = 'morning_summary:2026-12-04') is null,
  'the next morning''s summary archives the last one');
select public.t_ok(public.notify_delivery('00000000-0000-0000-0000-000000000001', 'weekly_digest', timestamptz '2026-12-07 07:00+00') is not null
  and public.t_refused($q$select public.notify_delivery('00000000-0000-0000-0000-000000000001', 'sign_in_failed', now())$q$) = '22023',
  'Monday''s digest records itself too; another kind is refused');
select public.t_ok(public.t_refused($q$insert into public.notification_prefs (user_id, kind, channel) values ('00000000-0000-0000-0000-000000000001', 'morning_summary', 'in_app')$q$) = '23514'
  and public.t_refused($q$insert into public.notification_prefs (user_id, kind, channel) values ('00000000-0000-0000-0000-000000000001', 'weekly_digest', 'push_weekly')$q$) = '23514',
  'the pushes themselves have no channel to choose: no pref row for them');
select public.t_ok(not has_function_privilege('authenticated', 'public.notify_delivery(uuid, text, timestamptz)', 'execute'), 'the browser cannot call notify_delivery');
select public.t_ok(not exists (select 1 from public.notifications_claim('00000000-0000-0000-0000-000000000001', 'push_now', now()) c where c.kind in ('morning_summary', 'weekly_digest')),
  'the Now timer never sends the morning summary or the digest again');
