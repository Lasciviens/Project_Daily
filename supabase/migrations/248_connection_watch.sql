-- 248 · A connection that has quietly stopped says so. The owner, 24.12.2026: "Continue to make the connections, apis and
-- integrations better and bullet proof"; asked how the app should tell: "In the app plus one push to my phone"; and "Skip
-- Strava". Everything else here — which connections, how long each may be silent, the morning push, the quiet week — is
-- the lead's and the builder's reading (docs/features/notifications.md → "A connection that stopped").
--
-- 1. connection_watch(user, now) — the one model: for each watched connection, is it set up, when did it last work, since
--    when is it silent, how many days may it be, has it stopped, does an open sign-in notice already say why. The daily
--    check, the settling and the cards in Settings → Subscriptions all read this one function, so they can never disagree.
-- 2. "Worked" = went through whole. A sync that runs but always fails, one calendar that can't be read, or one change that
--    never gets out is a stop too: trakt_sync_state and icloud_import_calendars get last_ok_at, kept by a trigger when a
--    run is stamped with no problem (their own stamps move on a run with problems too; no sync changes), and a change
--    that waits in a queue after a failed try counts from the day it was queued.
-- 3. connections_status() — the browser's read of it: the caller's own rows, only what is set up, no more than a code, a
--    time, a number of days and yes or no.
-- 4. The notice kind connection_stopped (242's lists plus one): the connection's code in `service`, the Oslo day it has
--    been silent since in `due_on`. Morning by default: it leads the morning push, never at night.
-- 5. connections_check() — once a day, before the morning push: one notice per stopped connection, one push per silence.
--    A stop that begins within a week of the last pushed one is told in the app at once and pushed when that week is over,
--    if it still lasts. connections_settle() — every 15 minutes while such a notice is unread: archives it once it is no
--    longer true. Each account is checked on its own: one account's error is written down and stops no other's check.
-- 6. connection_checks — when the daily check last finished, one row per account. Why a table: nothing the app stores
--    says that the check itself ran (pg_cron's own log depends on Supabase's rights and clean-up, and can't be tested
--    here), and a watch nobody watches is the quiet stop all over again.
--
-- Security (AGENTS.md → the warning; what an attacker controlling each input could do):
-- · Who can call what: the browser only connections_status(), which takes no argument — it answers for auth.uid(), an app
--   user, and nobody else. connection_watch, connections_check and connections_settle (and their one-account halves) are
--   the server's (pg_cron, the service role): a call from the browser is refused.
-- · connections_status() is SECURITY DEFINER because the sign-in tables are closed to the browser. What leaves it: no
--   token, no account name, no error text, no address — nothing that came from an outside service.
-- · Some traces are rows the browser may write (health_metrics, the shop's items and its price history through its Undo,
--   google_tasks_outbox, the films, the AI switches, a notice's read_at). Every such time is INPUT: one that is not a real
--   moment (±infinity) or lies in the future is not a trace at all, so it can neither break the check nor hide a stop for
--   good (guardian, 24.12.2026: a health row stamped -infinity stopped the check for every account, one stamped 2099 hid
--   a real stop). What is left to a stolen session: a row stamped with a real, recent time makes a connection look alive
--   for its limit of days, one stamped long ago makes a notice too many — in the owner's own bell, and one push.
-- · One account's failure is caught on its own, with a line in Developer → Errors (its SQLSTATE, never data); that
--   account's connection_checks stays old, so its page says after two days that the check has not run.
-- · The notice holds a code from a fixed list and a day. Its words are the registry's (notificationKinds.ts).
-- · connection_checks has no grant and no policy for the browser, and the owner lock.
-- Audit: connection_checks is the server's bookkeeping, written once a day: no audit trigger.
-- Safe to re-run. Changes no existing row but its own new columns. No BEGIN/COMMIT: the deploy runs it as one transaction.

-- ── 1. When the daily check last finished ────────────────────────────────────

create table if not exists public.connection_checks (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  checked_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table public.connection_checks enable row level security;
revoke all on public.connection_checks from anon, authenticated;
grant select, insert, update, delete on public.connection_checks to service_role;
select public.owner_lock_apply('public.connection_checks');
comment on table public.connection_checks is
  '248: when connections_check() last finished, one row per account. Server only: the browser reads it as the daily_check row of connections_status().';
-- From today on: a check that never runs after this deploy is noticed too.
insert into public.connection_checks (user_id) select a.user_id from public.app_allowed_users a on conflict (user_id) do nothing;

-- ── 2. The last run without a problem ────────────────────────────────────────

-- trakt-api stamps last_sync_at also on a run whose watch dates, notes or queue failed (it names them in last_error), and
-- icloud-calendar stamps last_read_at also on a failed read. The trigger keeps the last one that had no problem.
alter table public.trakt_sync_state add column if not exists last_ok_at timestamptz;
alter table public.icloud_import_calendars add column if not exists last_ok_at timestamptz;
comment on column public.trakt_sync_state.last_ok_at is '248: last_sync_at of the last run stamped without a last_error (trigger sync_last_ok). connection_watch reads it.';
comment on column public.icloud_import_calendars.last_ok_at is '248: last_read_at of the last read stamped without a last_error (trigger sync_last_ok). connection_watch reads it.';

create or replace function public.sync_last_ok()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.last_error is not null then return new; end if;
  if tg_table_name = 'trakt_sync_state' then
    if tg_op = 'INSERT' or new.last_sync_at is distinct from old.last_sync_at then new.last_ok_at := new.last_sync_at; end if;
  elsif tg_op = 'INSERT' or new.last_read_at is distinct from old.last_read_at then
    new.last_ok_at := new.last_read_at;
  end if;
  return new;
end
$$;
revoke all on function public.sync_last_ok() from public, anon, authenticated;
drop trigger if exists trg_trakt_sync_state_last_ok on public.trakt_sync_state;
create trigger trg_trakt_sync_state_last_ok before insert or update of last_sync_at on public.trakt_sync_state
  for each row execute function public.sync_last_ok();
drop trigger if exists trg_icloud_import_calendars_last_ok on public.icloud_import_calendars;
create trigger trg_icloud_import_calendars_last_ok before insert or update of last_read_at on public.icloud_import_calendars
  for each row execute function public.sync_last_ok();

-- Before the first such stamp: today's trace, once. A sync that has been failing for weeks starts its clock today — its
-- real last good run is not on record.
update public.trakt_sync_state set last_ok_at = last_sync_at where last_ok_at is null and last_sync_at is not null;
-- Row by row: 220's guard refuses ANY write to an iPhone calendar whose account has no calendar home any more (Disconnect
-- keeps the picked calendars) or a different one. Such a row can't be read either, so it goes without a stamp — and never
-- stops the deploy (guardian, 24.12.2026).
do $$
declare
  v_id uuid;
begin
  for v_id in select i.id from public.icloud_import_calendars i where i.last_ok_at is null and i.last_read_at is not null loop
    begin
      update public.icloud_import_calendars set last_ok_at = last_read_at where id = v_id;
    exception when others then
      raise notice '248: an iPhone calendar the guard refuses keeps no last good read (%)', sqlstate;
    end;
  end loop;
end $$;

-- ── 3. The one model ─────────────────────────────────────────────────────────

-- One row per watched connection. The code is also the notice's `service` (google is Google Tasks, anthropic the Diary's
-- day notes, tmdb the daily film and TV watch), so a sign-in notice of the same service is found by it.
--   set_up          its sign-in is stored (or its device has called) and its job has something to do
--   last_worked_at  the last time all of it went through, from what the sync itself stored; null = none on record
--   silent_since    last_worked_at, or the moment it was connected or switched on again when that is later
--   stopped         silent for longer than silent_days. Never without a last good run: "has not worked yet" is not
--                   "has stopped", and a trace that is simply missing must never raise an alarm.
--   sign_in_open    a notice of its service made since then already says the sign-in was refused: unread, or archived by
--                   hand within the last day (the next run writes a new one if it is still refused). An older one, made
--                   unread again, says nothing about this silence.
create or replace function public.connection_watch(p_user uuid, p_now timestamptz default now())
returns table (connection text, set_up boolean, last_worked_at timestamptz, silent_since timestamptz, silent_days integer,
               stopped boolean, sign_in_open boolean)
language sql
stable
security invoker
set search_path = ''
as $$
  -- How long each may be silent, in days: the one place. A sync that runs many times a day gets one; a nightly job three
  -- (two missed nights and the one not due yet); a device of the owner's as long as leaving it alone is normal.
  with recursive watched (connection, silent_days) as (values
    ('google', 1), ('icloud', 1), ('trakt', 1),
    ('anthropic', 3), ('tmdb', 3), ('shop_prices', 3),
    ('apple_health', 3), ('odin', 14), ('kobo', 30),
    ('daily_check', 2)
  ),
  -- Apple Health: the metrics' names, each found by one step in the index (never a read of the whole table).
  metric (name) as (
    (select h.metric_name from public.health_metrics h where h.user_id = p_user order by h.metric_name limit 1)
    union all
    select (select h.metric_name from public.health_metrics h where h.user_id = p_user and h.metric_name > m.name order by h.metric_name limit 1)
      from metric m where m.name is not null
  ),
  -- A row here = set up. `since`: when its sign-in was last given or its job switched on (the clock starts again).
  -- A time the browser may have written counts only when it is a real moment, not one ahead of now.
  trace (connection, since, worked) as (
    -- In these first three, a change or a calendar that is stuck moves the day back only while the rest still works: once
    -- nothing has worked for a day, the day is the last good run's own. Otherwise one stuck change, already told, would
    -- hide that later the whole sync stopped (guardian, 24.12.2026).
    -- Google Tasks (every 20 minutes): the last run without a problem in a list, but not after a change was queued that
    -- has been tried and is still not at Google.
    select 'google', t.updated_at, case when s.last_success_at < p_now - interval '24 hours' then s.last_success_at
             when s.last_success_at is not null then least(s.last_success_at,
             (select min(o.created_at) from public.google_tasks_outbox o
               where o.user_id = p_user and o.attempts > 0 and isfinite(o.created_at))) end
      from public.user_calendar_tokens t left join public.google_tasks_sync_state s on s.user_id = t.user_id
     where t.user_id = p_user
    union all
    -- Apple Calendar (every 5 minutes while connected, 208): the newest clean read of any calendar — the app's own, or
    -- an iPhone calendar the owner picked —, but not after the last clean read of one that now fails (and is still
    -- read), nor after an event was queued that is still not in iCloud although it was tried or is due. A delete held
    -- for the owner's answer, and an iPhone event waiting for the owner's Send, are not the connection's.
    select 'icloud', c.connected_at, case when g.good < p_now - interval '24 hours' then g.good
             when g.good is not null then least(g.good,
             (select min(s.synced_at) from public.icloud_sync_state s
               where s.user_id = p_user and s.last_error is not null and s.sync_token is not null and c.area_calendars -> s.area ->> 'url' is not null),
             (select min(i.last_ok_at) from public.icloud_import_calendars i where i.user_id = p_user and i.picked and i.last_error is not null),
             (select min(o.created_at) from public.icloud_outbox o
               where o.user_id = p_user and o.held_at is null and (o.attempts > 0 or (o.import_fields is null and o.next_try_at <= p_now)))) end
      from public.icloud_credentials c
      cross join lateral (select greatest(
             (select max(s.synced_at) from public.icloud_sync_state s where s.user_id = p_user),
             (select max(i.last_ok_at) from public.icloud_import_calendars i where i.user_id = p_user and i.picked)) as good) g
     where c.user_id = p_user
    union all
    -- Trakt (twice an hour; before the first import the timer has nothing to do): the last run without a problem, but not
    -- after a change was queued that has been tried and is still not at Trakt. Not a removed play that waits up to a week
    -- for Trakt's own id, nor a note (a free account's note limit refuses those for good; the card says it).
    select 'trakt', t.connected_at, case when s.last_ok_at < p_now - interval '24 hours' then s.last_ok_at
             when s.last_ok_at is not null then least(s.last_ok_at,
             (select min(o.created_at) from public.trakt_outbox o
               where o.user_id = p_user and o.attempts > 0 and o.op not in ('history_remove_play', 'note_set', 'note_remove'))) end
      from public.trakt_tokens t join public.trakt_sync_state s on s.user_id = t.user_id
     where t.user_id = p_user and s.imported_at is not null
    union all
    -- The Diary's day notes (every morning; Developer → AI switches them off): the night's own rows. A day with too
    -- little to tell is a night that worked; notes the owner had written again count by the text they replaced.
    select 'anthropic', greatest(
             (select a.updated_at from public.ai_settings a where a.user_id = p_user and isfinite(a.updated_at) and a.updated_at <= p_now + interval '1 hour'),
             (select j.updated_at from public.ai_job_settings j
               where j.user_id = p_user and j.job = 'day_story' and isfinite(j.updated_at) and j.updated_at <= p_now + interval '1 hour')), n.at
      from (select max(greatest(case when d.made_by = 'schedule' and (d.status = 'skipped' or d.content is not null) then d.ready_at end,
                                d.previous_ready_at)) as at
              from public.ai_day_stories d where d.user_id = p_user) n
     where n.at is not null
       and coalesce((select a.ai_enabled from public.ai_settings a where a.user_id = p_user), true)
       and coalesce((select j.enabled from public.ai_job_settings j where j.user_id = p_user and j.job = 'day_story'), true)
    union all
    -- The daily film and TV watch: every film is read every day, a show only when TMDB says it changed — so an account
    -- with no film has quiet days that mean nothing, and is not watched. Its clock starts with the oldest film it has: a
    -- first film after a time with shows only waits for its first morning.
    select 'tmdb', least(
             (select min(e.created_at) from public.user_movie_entries e where e.user_id = p_user and isfinite(e.created_at) and e.created_at <= p_now + interval '1 hour'),
             (select min(b.created_at) from public.media_bookmarks b where b.user_id = p_user and isfinite(b.created_at) and b.created_at <= p_now + interval '1 hour')),
           (select max(m.checked_at) from public.media_title_state m where m.user_id = p_user)
     where exists (select 1 from public.media_watch_targets(p_user) x where x.media_type = 'movie')
    union all
    -- Shop prices (once a day): the newest price read of a link the daily check still follows (shop-price's dueItems)
    -- and has read before. A shop the app may not read is not followed. No such link: nothing to watch.
    select 'shop_prices', null, p.at
      from (select max(w.last_ok_at) as at
              from public.shop_items i join public.shop_price_watch w on w.item_id = i.id and w.url = i.url
             where i.user_id = p_user and i.list = 'wishlist' and i.kind = 'item' and w.status <> 'not_allowed'
               and isfinite(w.last_ok_at) and w.last_ok_at <= p_now + interval '1 hour'
               and (i.status = 'wishlist'
                    or (i.status = 'bought' and i.disposal is null and i.return_by >= (p_now at time zone 'Europe/Oslo')::date))
               and (i.status <> 'wishlist' or i.option_for is null
                    or exists (select 1 from public.shop_items o where o.id = i.option_for and o.user_id = p_user and o.status = 'wishlist'))) p
     where p.at is not null
    union all
    -- Apple Health (Health Auto Export posts from the iPhone): when the newest day of any metric last arrived. Never a
    -- night typed in by hand, nor a row whose day or arrival can't be true.
    select 'apple_health', null, h.at
      from (select max(d.synced_at) as at
              from metric m cross join lateral (
                     select r.synced_at from public.health_metrics r
                      where r.user_id = p_user and r.metric_name = m.name and r.source_family = 'apple' and r.source <> 'manual'
                        and isfinite(r.synced_at) and r.synced_at <= p_now + interval '1 hour'
                        and r.date = (select l.date from public.health_metrics l
                                       where l.user_id = p_user and l.metric_name = m.name and l.source_family = 'apple' and l.source <> 'manual'
                                         and isfinite(l.synced_at) and l.synced_at <= p_now + interval '1 hour'
                                         and l.date <= (p_now at time zone 'Europe/Oslo')::date + 1
                                       order by l.date desc limit 1)) d) h
     where h.at is not null
    union all
    -- The Odin 3: when a run that went well last reached the server (the server's clock, not the device's).
    select 'odin', null, o.at
      from (select max(r.created_at) as at from public.esde_sync_runs r where r.user_id = p_user and r.status = 'ok') o
     where o.at is not null
    union all
    -- The Kobo: the plugin's last sync, else the last time it read the catalogue.
    select 'kobo', null, coalesce(k.last_sync_at, k.last_feed_at)
      from public.kobo_feed_state k
     where k.user_id = p_user and coalesce(k.last_sync_at, k.last_feed_at) is not null
    union all
    -- The daily check itself (connections_check writes it as it ends).
    select 'daily_check', null, c.checked_at from public.connection_checks c where c.user_id = p_user
  ),
  -- The last guard, for every trace alike: a time that is no real moment, or ahead of now, is no trace.
  safe as (
    select t.connection,
           case when isfinite(t.worked) and t.worked <= p_now + interval '1 hour' then t.worked end as worked,
           case when isfinite(t.since) and t.since <= p_now + interval '1 hour' then t.since end as since
      from trace t
  ),
  seen as (
    select w.connection, w.silent_days, t.connection is not null as set_up, t.worked,
           case when t.worked is not null then greatest(t.worked, t.since) end as silent
      from watched w left join safe t on t.connection = w.connection
  )
  -- Hours, not days: "3 days" is 72 hours on the night the clocks change too.
  select x.connection, x.set_up, x.worked, x.silent, x.silent_days,
         coalesce(x.silent < p_now - make_interval(hours => 24 * x.silent_days), false),
         exists (select 1 from public.notifications n
                  where n.user_id = p_user and n.service = x.connection and n.kind in ('sign_in_failed', 'claude_key_rejected')
                    and n.created_at > x.silent
                    and (n.read_at is null or n.read_at between p_now - interval '24 hours' and p_now + interval '1 hour'))
    from seen x
$$;
revoke all on function public.connection_watch(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.connection_watch(uuid, timestamptz) to service_role;
comment on function public.connection_watch(uuid, timestamptz) is
  '248: for one account, each watched connection: set up, last worked, silent since, how many days it may be silent, stopped, and whether its open sign-in notice already says why. The daily check, the settling and connections_status() read this one. Server only.';

-- The cards' read (Settings → Subscriptions): the caller's own connections that are set up.
create or replace function public.connections_status()
returns table (connection text, last_worked_at timestamptz, silent_days integer, stopped boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select w.connection, w.last_worked_at, w.silent_days, w.stopped
    from public.connection_watch((select auth.uid()), now()) w
   where (select auth.uid()) is not null and (select public.is_app_user()) and w.set_up
$$;
revoke all on function public.connections_status() from public, anon;
grant execute on function public.connections_status() to authenticated;
comment on function public.connections_status() is
  '248: the caller''s own watched connections (connection_watch), only those set up: a code, when it last worked, its limit, stopped. No token, account name or error text.';

-- ── 4. The notice kind ───────────────────────────────────────────────────────

-- 242's lists, carried forward so this file holds every list the registry is compared with, plus connection_stopped.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'shop_bought_draft', 'follow_new_title', 'follow_trailer', 'sign_in_expiring', 'sign_in_failed',
  'claude_key_expiring', 'claude_key_rejected', 'release_reminder', 'supplement_due', 'weekly_report_ready',
  'weekly_report_failed', 'ai_rolled_back', 'wish_period_start', 'morning_summary', 'weekly_digest',
  'season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival',
  'icloud_series_new', 'icloud_held', 'icloud_import_changed', 'day_story_ready', 'digital_release',
  'connection_stopped'));
-- Unchanged from 242.
alter table public.notifications drop constraint if exists notifications_link_kind_check;
alter table public.notifications add constraint notifications_link_kind_check check (link_kind in (
  'shop_item', 'media_follow_event', 'media_release_reminder', 'supplement_schedule', 'ai_report', 'wish_item',
  'media_title_event', 'icloud_import_series', 'icloud_import_calendar'));
-- The four connections without a sign-in of their own join 218's list of services. notify_service_problem() and
-- notify_service_settle() keep theirs: these four have no sign-in to fail.
alter table public.notifications drop constraint if exists notifications_service_check;
alter table public.notifications add constraint notifications_service_check check (service in (
  'psn', 'trakt', 'strava', 'google', 'icloud', 'anthropic', 'tmdb', 'apple_health', 'kobo', 'odin', 'shop_prices'));

alter table public.notifications drop constraint if exists notifications_shape;
-- coalesce: a CHECK passes on null, so a missing link or service must read as false, never as unknown.
alter table public.notifications add constraint notifications_shape check (coalesce(case kind
  when 'shop_bought_draft'    then link_kind = 'shop_item' and service is null and due_on is null
  when 'follow_new_title'     then link_kind = 'media_follow_event' and service is null and due_on is null
  when 'follow_trailer'       then link_kind = 'media_follow_event' and service is null and due_on is null
  when 'sign_in_expiring'     then link_kind is null and service = 'psn' and due_on is not null
  when 'sign_in_failed'       then link_kind is null and service in ('psn', 'trakt', 'strava', 'google', 'icloud', 'tmdb') and due_on is null
  when 'claude_key_expiring'  then link_kind is null and service = 'anthropic' and due_on is not null
  when 'claude_key_rejected'  then link_kind is null and service = 'anthropic' and due_on is null
  when 'release_reminder'     then link_kind = 'media_release_reminder' and service is null and due_on is not null
  when 'supplement_due'       then link_kind = 'supplement_schedule' and service is null and due_on is not null
  when 'weekly_report_ready'  then link_kind = 'ai_report' and service is null and due_on is not null
  when 'weekly_report_failed' then link_kind = 'ai_report' and service is null and due_on is not null
  when 'ai_rolled_back'       then link_kind is null and service is null and due_on is null
  when 'wish_period_start'    then link_kind = 'wish_item' and service is null and due_on is not null
  when 'morning_summary'      then link_kind is null and service is null and due_on is not null
  when 'weekly_digest'        then link_kind is null and service is null and due_on is not null
  when 'season_announced'     then link_kind = 'media_title_event' and service is null
  when 'season_premiere'      then link_kind = 'media_title_event' and service is null and due_on is not null
  when 'title_trailer'        then link_kind = 'media_title_event' and service is null and due_on is null
  when 'cinema_date'          then link_kind = 'media_title_event' and service is null and due_on is not null
  when 'streaming_arrival'    then link_kind = 'media_title_event' and service is null and due_on is null
  when 'icloud_series_new'    then link_kind in ('icloud_import_series', 'icloud_import_calendar') and service is null and due_on is null
  when 'icloud_held'          then (link_kind is null or link_kind = 'icloud_import_calendar') and service is null and due_on is null
  when 'icloud_import_changed' then (link_kind in ('icloud_import_calendar', 'icloud_import_series')
                                     or (link_kind is null and link_id is null and dedupe_key like 'icloud_import_changed:app_deletes:%'))
                                    and service is null and due_on is null
  when 'day_story_ready'      then link_kind is null and link_id is null and service is null and due_on is not null
  when 'digital_release'      then link_kind = 'media_title_event' and service is null and due_on is not null
  when 'connection_stopped'   then link_kind is null and link_id is null and due_on is not null and service in (
                                     'google', 'icloud', 'trakt', 'anthropic', 'tmdb', 'apple_health', 'kobo', 'odin', 'shop_prices')
  else false end, false));

alter table public.notification_prefs drop constraint if exists notification_prefs_kind_check;
alter table public.notification_prefs add constraint notification_prefs_kind_check check (kind in (
  'shop_bought_draft', 'follow_new_title', 'follow_trailer', 'sign_in_expiring', 'sign_in_failed',
  'claude_key_expiring', 'claude_key_rejected', 'release_reminder', 'supplement_due', 'weekly_report_ready',
  'weekly_report_failed', 'ai_rolled_back', 'wish_period_start',
  'season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival',
  'icloud_series_new', 'icloud_held', 'icloud_import_changed', 'day_story_ready', 'digital_release',
  'connection_stopped'));

-- The code registry's defaults (src/features/notifications/notificationKinds.ts; the verify-db scripts compare them).
-- connection_stopped: Morning (the lead's reading of "In the app plus one push to my phone", owner, 24.12.2026).
create or replace function public.notification_default_channel(p_kind text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_kind
    when 'shop_bought_draft'    then 'in_app'
    when 'follow_new_title'     then 'push_weekly'
    when 'follow_trailer'       then 'in_app'
    when 'sign_in_expiring'     then 'push_morning'
    when 'sign_in_failed'       then 'push_now'
    when 'claude_key_expiring'  then 'push_morning'
    when 'claude_key_rejected'  then 'push_now'
    when 'release_reminder'     then 'push_now'
    when 'supplement_due'       then 'push_now'
    when 'weekly_report_ready'  then 'push_now'
    when 'weekly_report_failed' then 'push_now'
    when 'ai_rolled_back'       then 'push_now'
    when 'wish_period_start'    then 'push_morning'
    when 'morning_summary'      then 'push_now'
    when 'weekly_digest'        then 'push_now'
    when 'season_announced'     then 'push_now'
    when 'season_premiere'      then 'push_now'
    when 'title_trailer'        then 'in_app'
    when 'cinema_date'          then 'push_now'
    when 'streaming_arrival'    then 'in_app'
    when 'icloud_series_new'    then 'push_now'
    when 'icloud_held'          then 'push_now'
    when 'icloud_import_changed' then 'in_app'
    when 'day_story_ready'      then 'in_app'
    when 'digital_release'      then 'push_now'
    when 'connection_stopped'   then 'push_morning'
    else 'in_app' end
$$;
revoke all on function public.notification_default_channel(text) from public, anon;
grant execute on function public.notification_default_channel(text) to authenticated, service_role;

-- ── 5. The daily check and the settling ──────────────────────────────────────

-- One account: archives each unread connection_stopped notice that is no longer true — the connection worked (or was
-- connected, or switched on) after the day it names, or is disconnected or switched off. A sign-in notice holds a NEW stop
-- back (connections_check_for) but takes none away: once it is settled, the stop it hid would never be said again.
create or replace function public.connections_settle_for(p_user uuid, p_now timestamptz)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_n integer;
begin
  update public.notifications n set read_at = p_now
   where n.user_id = p_user and n.kind = 'connection_stopped' and n.read_at is null
     and not exists (select 1 from public.connection_watch(p_user, p_now) w
                      where w.connection = n.service and w.stopped and isfinite(w.silent_since)
                        and (w.silent_since at time zone 'Europe/Oslo')::date = n.due_on);
  get diagnostics v_n = row_count;
  return v_n;
end
$$;
revoke all on function public.connections_settle_for(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.connections_settle_for(uuid, timestamptz) to service_role;

-- Every account with such a notice, each on its own. A failure here is only a warning in the database's log: the daily
-- check meets the same one and writes it down.
create or replace function public.connections_settle(p_now timestamptz default now())
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r   record;
  v_n integer := 0;
begin
  for r in select distinct n.user_id from public.notifications n where n.kind = 'connection_stopped' and n.read_at is null loop
    begin
      v_n := v_n + public.connections_settle_for(r.user_id, p_now);
    exception when others then
      raise warning 'connections_settle: an account could not be settled (%)', sqlstate;
    end;
  end loop;
  return v_n;
end
$$;
revoke all on function public.connections_settle(timestamptz) from public, anon, authenticated;
grant execute on function public.connections_settle(timestamptz) to service_role;

-- One account: one notice per silence. Its dedupe key is the connection and the Oslo day it has been silent since, so the
-- same silence is said once, also after the owner archived it by hand. A push for a connection that already had one within
-- the last week waits: the stop is told in the app at once by a notice with ':quiet' on its key (stamped as pushed, so no
-- push-send run takes it), and when the week is over and it still lasts, the notice proper takes its place and is pushed.
-- One the owner archived meanwhile was seen; one whose kind goes In app only has nothing to wait for.
create or replace function public.connections_check_for(p_user uuid, p_now timestamptz)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r       record;
  v_key   text;
  v_quiet record;
  v_id    uuid;
  v_n     integer := 0;
begin
  perform public.connections_settle_for(p_user, p_now);
  for r in
    select w.connection, (w.silent_since at time zone 'Europe/Oslo')::date as since
      from public.connection_watch(p_user, p_now) w
     -- The check does not judge itself: the Subscriptions page does, from the same row.
     where w.stopped and not w.sign_in_open and isfinite(w.silent_since) and w.connection <> 'daily_check'
     order by w.connection
  loop
    v_key := 'connection_stopped:' || r.connection || ':' || to_char(r.since, 'YYYY-MM-DD');
    continue when exists (select 1 from public.notifications n where n.user_id = p_user and n.dedupe_key = v_key);
    select n.id, n.read_at into v_quiet from public.notifications n where n.user_id = p_user and n.dedupe_key = v_key || ':quiet';
    if exists (select 1 from public.notifications n
                where n.user_id = p_user and n.kind = 'connection_stopped' and n.service = r.connection
                  and n.dedupe_key not like '%:quiet' and n.created_at > p_now - interval '168 hours') then
      if v_quiet.id is null then
        v_id := public.notify_row(p_user, 'connection_stopped', null, null, r.connection, r.since, v_key || ':quiet');
        update public.notifications n set pushed_at = p_now where n.id = v_id and n.user_id = p_user;
        v_n := v_n + 1;
      end if;
      continue;
    end if;
    continue when v_quiet.id is not null
      and (v_quiet.read_at is not null or public.notification_channel(p_user, 'connection_stopped') = 'in_app');
    update public.notifications n set read_at = p_now where n.id = v_quiet.id and n.user_id = p_user;
    if public.notify_row(p_user, 'connection_stopped', null, null, r.connection, r.since, v_key) is not null then v_n := v_n + 1; end if;
  end loop;
  insert into public.connection_checks (user_id, checked_at) values (p_user, p_now)
  on conflict (user_id) do update set checked_at = excluded.checked_at;
  return v_n;
end
$$;
revoke all on function public.connections_check_for(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.connections_check_for(uuid, timestamptz) to service_role;

-- Every account, each on its own: an error in one undoes that account's part only, is written down (Developer → Errors:
-- the SQLSTATE, never data) and leaves its connection_checks as it was, so its Subscriptions page says so after two days.
create or replace function public.connections_check(p_now timestamptz default now())
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r   record;
  v_n integer := 0;
begin
  for r in select a.user_id from public.app_allowed_users a order by a.user_id loop
    begin
      v_n := v_n + public.connections_check_for(r.user_id, p_now);
    exception when others then
      raise warning 'connections_check: an account could not be checked (%)', sqlstate;
      insert into public.app_error_logs (user_id, message, context)
      values (r.user_id, 'The daily connection check failed (' || sqlstate || ')', jsonb_build_object('source', 'connections_check', 'sqlstate', sqlstate));
    end;
  end loop;
  return v_n;
end
$$;
revoke all on function public.connections_check(timestamptz) from public, anon, authenticated;
grant execute on function public.connections_check(timestamptz) to service_role;

-- 05:50 UTC: after the night's shop prices (05:23) and before the morning push (07:00). pg_cron runs in UTC; no secret (a
-- database function, no outside call).
select cron.unschedule('lascis-connections-check')
 where exists (select 1 from cron.job where jobname = 'lascis-connections-check');
select cron.schedule('lascis-connections-check', '50 5 * * *', $cron$
  select public.connections_check(now());
$cron$);

-- Every 15 minutes, and nothing at all while no such notice is unread.
select cron.unschedule('lascis-connections-settle')
 where exists (select 1 from cron.job where jobname = 'lascis-connections-settle');
select cron.schedule('lascis-connections-settle', '*/15 * * * *', $cron$
  select public.connections_settle(now())
   where exists (select 1 from public.notifications n where n.kind = 'connection_stopped' and n.read_at is null);
$cron$);

-- ── Assertions ───────────────────────────────────────────────────────────────

do $$
declare
  f text;
begin
  foreach f in array array['public.connection_watch(uuid, timestamptz)', 'public.connections_check(timestamptz)', 'public.connections_check_for(uuid, timestamptz)',
                          'public.connections_settle(timestamptz)', 'public.connections_settle_for(uuid, timestamptz)'] loop
    if has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute') then
      raise exception 'Migration 248 assertion failed: the browser can call %', f;
    end if;
  end loop;
  if has_function_privilege('anon', 'public.connections_status()', 'execute')
     or not has_function_privilege('authenticated', 'public.connections_status()', 'execute') then
    raise exception 'Migration 248 assertion failed: connections_status() is the signed-in app''s';
  end if;
  if has_table_privilege('authenticated', 'public.connection_checks', 'select, insert, update, delete, truncate, references, trigger')
     or has_table_privilege('anon', 'public.connection_checks', 'select, insert, update, delete, truncate, references, trigger')
     or not (select c.relrowsecurity from pg_class c where c.oid = 'public.connection_checks'::regclass)
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'connection_checks' and policyname = 'app_owner_lock') then
    raise exception 'Migration 248 assertion failed: connection_checks is open to the browser';
  end if;
  if (select count(*) from pg_trigger t where t.tgname in ('trg_trakt_sync_state_last_ok', 'trg_icloud_import_calendars_last_ok') and not t.tgisinternal) <> 2 then
    raise exception 'Migration 248 assertion failed: the last good run is not kept';
  end if;
  if public.notification_default_channel('connection_stopped') <> 'push_morning' then
    raise exception 'Migration 248 assertion failed: the default channel of connection_stopped';
  end if;
end $$;
