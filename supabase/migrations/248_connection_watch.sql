-- 248 · A connection that has quietly stopped says so. The owner, 24.12.2026: "Continue to make the connections, apis and
-- integrations better and bullet proof"; asked how the app should tell: "In the app plus one push to my phone"; and "Skip
-- Strava". Everything else here — which connections, how long each may be silent, the morning push, the quiet week — is
-- the lead's and the builder's reading (docs/features/notifications.md → "A connection that stopped").
--
-- 1. connection_watch(user, now) — the one model: for each watched connection, is it set up, when did it last work, since
--    when is it silent, how many days may it be, has it stopped. The daily check, the settling and the cards in Settings →
--    Subscriptions all read this one function, so they can never disagree. It reads only what the syncs already store.
-- 2. connections_status() — the browser's read of it: the caller's own rows, only what is set up, no more than a code, a
--    time, a number of days and yes or no.
-- 3. The notice kind connection_stopped (242's lists plus one): the connection's code in `service`, the Oslo day it has
--    been silent since in `due_on`. Morning by default: one line in the morning push, never at night.
-- 4. connections_check() — once a day, before the morning push: one notice per stopped connection, none while a sign-in
--    notice of the same service is unread (that one says what to do), no second push within a week of the last notice
--    of that connection. connections_settle() — every 15 minutes while such a notice is unread: archives it once the
--    connection works again, is disconnected or switched off, or its sign-in notice came.
-- 5. connection_checks — when the daily check last finished, one row per account. Why a table: nothing the app stores
--    says that the check itself ran (pg_cron's own log depends on Supabase's rights and clean-up, and can't be tested
--    here), and a watch nobody watches is the quiet stop all over again.
--
-- Security (AGENTS.md → the warning; what an attacker controlling each input could do):
-- · Who can call what: the browser only connections_status(), which takes no argument — it answers for auth.uid(), an app
--   user, and nobody else. connection_watch, connections_check and connections_settle are the server's (pg_cron, the
--   service role): a call from the browser is refused.
-- · connections_status() is SECURITY DEFINER because the sign-in tables are closed to the browser. What leaves it: no
--   token, no account name, no error text, no address — nothing that came from an outside service.
-- · Some traces are tables the browser may write (health_metrics, the shop's items, the AI switches): a stolen session
--   could make a connection look alive, switched off or silent — at worst a notice too many or too few in the owner's own
--   bell. Nothing here writes to a service or uses a stored address.
-- · The notice holds a code from a fixed list and a day. Its words are the registry's (notificationKinds.ts).
-- · connection_checks has no grant and no policy for the browser, and the owner lock.
-- Audit: connection_checks is the server's bookkeeping, written once a day: no audit trigger.
-- Safe to re-run. Changes no existing row. No BEGIN/COMMIT: the deploy runs it as one transaction.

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

-- ── 2. The one model ─────────────────────────────────────────────────────────

-- One row per watched connection. The code is also the notice's `service` (google is Google Tasks, anthropic the Diary's
-- day notes, tmdb the daily film and TV watch), so a sign-in notice of the same service is found by it.
--   set_up          its sign-in is stored (or its device has called) and its job has something to do
--   last_worked_at  the last run that went through, as the sync itself stored it; null = none on record
--   silent_since    last_worked_at, or the moment it was connected again when that is later
--   stopped         silent for longer than silent_days. Never without a last good run: "has not worked yet" is not
--                   "has stopped", and a trace that is simply missing must never raise an alarm.
create or replace function public.connection_watch(p_user uuid, p_now timestamptz default now())
returns table (connection text, set_up boolean, last_worked_at timestamptz, silent_since timestamptz, silent_days integer, stopped boolean)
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
  -- A row here = set up. `since`: when its sign-in was last given (a reconnect starts the clock again).
  trace (connection, since, worked) as (
    -- Google Tasks (every 20 minutes): the last run without a problem in a list.
    select 'google', t.updated_at, s.last_success_at
      from public.user_calendar_tokens t left join public.google_tasks_sync_state s on s.user_id = t.user_id
     where t.user_id = p_user
    union all
    -- Apple Calendar (every 5 minutes while connected, 208): the newest clean read of any of its calendars — the app's own,
    -- or an iPhone calendar the owner picked. One calendar in trouble is on the card; this is about all of them.
    select 'icloud', c.connected_at, greatest(
             (select max(s.synced_at) from public.icloud_sync_state s where s.user_id = p_user),
             (select max(i.last_read_at) from public.icloud_import_calendars i where i.user_id = p_user and i.picked and i.last_error is null))
      from public.icloud_credentials c where c.user_id = p_user
    union all
    -- Trakt (twice an hour): before the first import the timer has nothing to do.
    select 'trakt', t.connected_at, s.last_sync_at
      from public.trakt_tokens t join public.trakt_sync_state s on s.user_id = t.user_id
     where t.user_id = p_user and s.imported_at is not null
    union all
    -- The Diary's day notes (every morning; Developer → AI switches them off): the night's own rows. A day with too
    -- little to tell is a night that worked; notes the owner had written again count by the text they replaced.
    select 'anthropic', null, n.at
      from (select max(greatest(case when d.made_by = 'schedule' and (d.status = 'skipped' or d.content is not null) then d.ready_at end,
                                d.previous_ready_at)) as at
              from public.ai_day_stories d where d.user_id = p_user) n
     where n.at is not null
       and coalesce((select a.ai_enabled from public.ai_settings a where a.user_id = p_user), true)
       and coalesce((select j.enabled from public.ai_job_settings j where j.user_id = p_user and j.job = 'day_story'), true)
    union all
    -- The daily film and TV watch: every film is read every day, a show only when TMDB says it changed — so an account
    -- with no film has quiet days that mean nothing, and is not watched.
    select 'tmdb', null, (select max(m.checked_at) from public.media_title_state m where m.user_id = p_user)
     where exists (select 1 from public.media_watch_targets(p_user) x where x.media_type = 'movie')
    union all
    -- Shop prices (once a day): the newest price read of a link the daily check still follows (shop-price's dueItems)
    -- and has read before. A shop the app may not read is not followed. No such link: nothing to watch.
    select 'shop_prices', null, p.at
      from (select max(w.last_ok_at) as at
              from public.shop_items i join public.shop_price_watch w on w.item_id = i.id and w.url = i.url
             where i.user_id = p_user and i.list = 'wishlist' and i.kind = 'item' and w.status <> 'not_allowed'
               and (i.status = 'wishlist'
                    or (i.status = 'bought' and i.disposal is null and i.return_by >= (p_now at time zone 'Europe/Oslo')::date))
               and (i.status <> 'wishlist' or i.option_for is null
                    or exists (select 1 from public.shop_items o where o.id = i.option_for and o.user_id = p_user and o.status = 'wishlist'))) p
     where p.at is not null
    union all
    -- Apple Health (Health Auto Export posts from the iPhone): when the newest day of any metric last arrived. Never a
    -- night typed in by hand.
    select 'apple_health', null, h.at
      from (select max(d.synced_at) as at
              from metric m cross join lateral (
                     select r.synced_at from public.health_metrics r
                      where r.user_id = p_user and r.metric_name = m.name and r.source_family = 'apple' and r.source <> 'manual'
                        and r.date = (select l.date from public.health_metrics l
                                       where l.user_id = p_user and l.metric_name = m.name and l.source_family = 'apple' and l.source <> 'manual'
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
  )
  -- Hours, not days: "3 days" is 72 hours on the night the clocks change too.
  select w.connection, t.connection is not null, t.worked,
         case when t.worked is not null then greatest(t.worked, t.since) end,
         w.silent_days,
         coalesce(greatest(t.worked, t.since) < p_now - make_interval(hours => 24 * w.silent_days), false) and t.worked is not null
    from watched w left join trace t on t.connection = w.connection
$$;
revoke all on function public.connection_watch(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.connection_watch(uuid, timestamptz) to service_role;
comment on function public.connection_watch(uuid, timestamptz) is
  '248: for one account, each watched connection: set up, last worked, silent since, how many days it may be silent, stopped. The daily check, the settling and connections_status() read this one. Server only.';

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

-- ── 3. The notice kind ───────────────────────────────────────────────────────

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

-- ── 4. The daily check and the settling ──────────────────────────────────────

-- Archives each unread connection_stopped notice that is no longer true: the connection worked (or was connected) after
-- the day it names, is disconnected or switched off, or its service now has an unread sign-in notice.
create or replace function public.connections_settle(p_now timestamptz default now())
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_n integer;
begin
  update public.notifications n set read_at = p_now
   where n.kind = 'connection_stopped' and n.read_at is null
     and (not exists (select 1 from public.connection_watch(n.user_id, p_now) w
                       where w.connection = n.service and w.stopped and (w.silent_since at time zone 'Europe/Oslo')::date = n.due_on)
          or exists (select 1 from public.notifications s
                      where s.user_id = n.user_id and s.service = n.service and s.read_at is null
                        and s.kind in ('sign_in_failed', 'claude_key_rejected')));
  get diagnostics v_n = row_count;
  return v_n;
end
$$;
revoke all on function public.connections_settle(timestamptz) from public, anon, authenticated;
grant execute on function public.connections_settle(timestamptz) to service_role;

-- One notice per stopped connection. Its dedupe key is the connection and the Oslo day it has been silent since: the same
-- silence is said once, also after the owner archived it by hand. A connection that worked for an hour and stopped again
-- is told in the app, but not pushed, while its last notice is less than a week old (stamped as pushed here).
create or replace function public.connections_check(p_now timestamptz default now())
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r       record;
  v_id    uuid;
  v_quiet boolean;
  v_n     integer := 0;
begin
  perform public.connections_settle(p_now);
  for r in
    select a.user_id, w.connection, (w.silent_since at time zone 'Europe/Oslo')::date as since
      from public.app_allowed_users a
      cross join lateral public.connection_watch(a.user_id, p_now) w
     -- The check does not judge itself: the Subscriptions page does, from the same row.
     where w.stopped and w.connection <> 'daily_check'
       and not exists (select 1 from public.notifications n
                        where n.user_id = a.user_id and n.service = w.connection and n.read_at is null
                          and n.kind in ('sign_in_failed', 'claude_key_rejected', 'connection_stopped'))
     order by a.user_id, w.connection
  loop
    v_quiet := exists (select 1 from public.notifications n
                        where n.user_id = r.user_id and n.kind = 'connection_stopped' and n.service = r.connection
                          and n.created_at > p_now - interval '168 hours');
    v_id := public.notify_row(r.user_id, 'connection_stopped', null, null, r.connection, r.since,
              'connection_stopped:' || r.connection || ':' || to_char(r.since, 'YYYY-MM-DD'));
    if v_id is not null then
      v_n := v_n + 1;
      if v_quiet then
        update public.notifications n set pushed_at = p_now where n.id = v_id and n.user_id = r.user_id;
      end if;
    end if;
  end loop;
  insert into public.connection_checks (user_id, checked_at)
  select a.user_id, p_now from public.app_allowed_users a
  on conflict (user_id) do update set checked_at = excluded.checked_at;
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
  foreach f in array array['public.connection_watch(uuid, timestamptz)', 'public.connections_check(timestamptz)', 'public.connections_settle(timestamptz)'] loop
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
  if public.notification_default_channel('connection_stopped') <> 'push_morning' then
    raise exception 'Migration 248 assertion failed: the default channel of connection_stopped';
  end if;
end $$;
