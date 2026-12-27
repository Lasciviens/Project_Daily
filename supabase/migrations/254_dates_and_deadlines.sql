-- 254 · Deadline warnings, important dates and the morning push's holiday line (picked by the owner on 26.12.2026 from the
-- lead's list of functions; docs/features/dates.md, docs/features/notifications.md → "Deadlines and important dates").
--
-- 1. important_dates: a birthday, an anniversary or another day that comes back every year — its name, its day and month,
--    the year only when known (then the age or the number of years shows), how many days before to say it, a note. A
--    29.02 is kept on 28.02 in the years without one (important_date_on).
-- 2. Four notice kinds, each with one shape, its thing linked by id, its day in due_on:
--    · subscription_renews   3 days before; a yearly one also 14 days before. Nothing moves a subscription's stored day on
--                            after it has passed, so the next one is worked out from its cycle (subscription_next_renewal)
--                            and the row stays as the owner typed it. None for one that is off, free or paid once.
--    · return_ends           3 days before the last day to return a thing, and on that day.
--    · warranty_ends         30 days before the complaint right or an extra warranty ends (which one is the key's last part).
--                            Both only for a thing still owned: bought, and not sold, returned or given away.
--    · important_date        on the chosen days before (0, 1, 3, 7, 14).
--    Morning by default for the deadlines, Now for an important date (a lead decision).
-- 3. deadlines_daily() — once a day, before the morning push: each warning once (its key holds the thing, the day and which
--    warning). A missed night gives the current warning only, never a burst, and a later warning about a thing archives the
--    earlier one still unread: the two would read the same. Each account is checked on its own, as 248's check.
-- 4. Three settle triggers: a day that moved, a subscription switched off, a thing sold, a date or a row deleted archive
--    their unread notices, which are no longer true. Nothing is ever deleted.
-- 5. notification_morning_lines.holidays — the morning push's line for a public holiday, a switch as its other lines. The
--    days are worked out in the code (norwayHolidays.ts), never stored.
--
-- Security (AGENTS.md → the warning; what someone controlling each input could do):
-- · Who writes a notice: only deadlines_daily (pg_cron, the service role). The browser may write all three tables it reads
--   from, but no write makes a notice; the triggers only set read_at on the row's own user's notices, as the browser may.
-- · A day is INPUT: service_subscriptions.renews_on and shop_items' days have no bounds, so 'infinity' or the year 9999 can
--   stand there. Every one is checked (isfinite, 2000–2100) before any arithmetic, inside a CASE, so the order is certain;
--   and one account's error stops no other's (its own begin … exception, a line in Developer → Errors with the SQLSTATE).
-- · A flood: a session that wrote a hundred thousand rows would make as many notices. At most 50 new ones of each kind a
--   run; what a run left out comes with the next.
-- · Words: a name, a plan and a currency are the browser's text. Names are cut here (subscription_notice_name), a currency
--   must be three letters and a price a real number (numeric knows NaN); push-send runs every word through noticePlain. An
--   important date's note is in no notice and no push. No notice carries a URL: the way to the thing is fixed per kind, its id a uuid column.
-- · important_dates: row security, the owner lock, bounded columns; a month, a day and a year that make a real day.
-- Audit: important_dates is the owner's (trg_audit).
-- Safe to re-run. Changes no existing row. No BEGIN/COMMIT: the deploy runs it as one transaction.

-- ── 1. Important dates ───────────────────────────────────────────────────────

create table if not exists public.important_dates (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null check (char_length(name) <= 80 and name ~ '\S'),
  kind        text not null default 'birthday' check (kind in ('birthday', 'anniversary', 'other')),
  month       smallint not null check (month between 1 and 12),
  day         smallint not null,
  year        smallint check (year between 1800 and 2100),
  remind_days smallint[] not null default '{0,7}',
  note        text check (char_length(note) <= 500),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- 29.02 is a day of its own: it stands without a year, and with a leap year only.
  constraint important_dates_real_day check (
    day between 1 and case when month = 2 then 29 when month in (4, 6, 9, 11) then 30 else 31 end
    and (year is null or month <> 2 or day <> 29 or (year % 4 = 0 and year % 100 <> 0) or year % 400 = 0)),
  constraint important_dates_remind check (
    remind_days <@ array[0, 1, 3, 7, 14]::smallint[] and cardinality(remind_days) <= 5 and array_position(remind_days, null) is null)
);
alter table public.important_dates enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'important_dates' and policyname = 'important_dates_own') then
    create policy important_dates_own on public.important_dates for all to authenticated
      using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
  end if;
end $$;
create index if not exists important_dates_user_day on public.important_dates (user_id, month, day);
revoke all on public.important_dates from anon, authenticated;
grant select, insert, update, delete on public.important_dates to authenticated;
grant select, insert, update, delete on public.important_dates to service_role;
comment on table public.important_dates is
  '254: birthdays, anniversaries and other days that come back every year (day and month; the year when known), with how many days before to remind. The next one is worked out (important_date_next), never stored.';
drop trigger if exists trg_important_dates_updated_at on public.important_dates;
create trigger trg_important_dates_updated_at before update on public.important_dates
  for each row execute function public.update_updated_at();
drop trigger if exists trg_audit on public.important_dates;
create trigger trg_audit after insert or update or delete on public.important_dates
  for each row execute function public.log_audit();
select public.owner_lock_apply('public.important_dates');

-- ── 2. The days ──────────────────────────────────────────────────────────────

-- The day a yearly date falls on in a year: itself, and a 29.02 on 28.02 where there is none (dateRules.dayInYear is the
-- app's copy; verify-db-dates-deadlines compares the two).
create or replace function public.important_date_on(p_year integer, p_month integer, p_day integer)
returns date
language sql
immutable
set search_path = ''
as $$
  select case when p_month = 2 and p_day = 29 and extract(day from make_date(p_year, 3, 1) - 1) = 28
              then make_date(p_year, 2, 28) else make_date(p_year, p_month, p_day) end
$$;
revoke all on function public.important_date_on(integer, integer, integer) from public, anon;
grant execute on function public.important_date_on(integer, integer, integer) to authenticated, service_role;

-- Its next one, on or after a day (dateRules.nextDay).
create or replace function public.important_date_next(p_month integer, p_day integer, p_from date)
returns date
language sql
immutable
set search_path = ''
as $$
  select case when public.important_date_on(extract(year from p_from)::integer, p_month, p_day) >= p_from
              then public.important_date_on(extract(year from p_from)::integer, p_month, p_day)
              else public.important_date_on(extract(year from p_from)::integer + 1, p_month, p_day) end
$$;
revoke all on function public.important_date_next(integer, integer, date) from public, anon;
grant execute on function public.important_date_next(integer, integer, date) to authenticated, service_role;

-- A subscription's renewal on or after a day: the stored one while it is ahead, else worked out from the cycle, counted
-- from the stored day each time (31.01 monthly is 28.02 and then 31.03). Null for one paid once or free, and for a day that
-- is no real one (subscriptionRules.nextRenewalDay is the app's copy).
create or replace function public.subscription_next_renewal(p_day date, p_cycle text, p_from date)
returns date
language sql
immutable
set search_path = ''
as $$
  select case
    when p_day is null or p_from is null or p_cycle is null or p_cycle not in ('weekly', 'monthly', 'yearly') then null
    when not isfinite(p_day) or not isfinite(p_from) then null
    when p_day not between date '2000-01-01' and date '2100-01-01' or p_from not between date '2000-01-01' and date '2100-01-01' then null
    when p_day >= p_from then p_day
    when p_cycle = 'weekly' then p_day + 7 * ((p_from - p_day + 6) / 7)
    else (select min(x.d) from (
            select (p_day + make_interval(months => (m.n / m.step + k) * m.step))::date as d
              from (select case p_cycle when 'yearly' then 12 else 1 end as step,
                           (extract(year from p_from)::integer - extract(year from p_day)::integer) * 12
                             + extract(month from p_from)::integer - extract(month from p_day)::integer as n) m,
                   generate_series(0, 1) k) x
           where x.d >= p_from) end
$$;
revoke all on function public.subscription_next_renewal(date, text, date) from public, anon;
grant execute on function public.subscription_next_renewal(date, text, date) to authenticated, service_role;

-- ── 3. The notice kinds ──────────────────────────────────────────────────────

-- 248's lists, carried forward so this file holds every list the registry is compared with, plus the four.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'shop_bought_draft', 'follow_new_title', 'follow_trailer', 'sign_in_expiring', 'sign_in_failed',
  'claude_key_expiring', 'claude_key_rejected', 'release_reminder', 'supplement_due', 'weekly_report_ready',
  'weekly_report_failed', 'ai_rolled_back', 'wish_period_start', 'morning_summary', 'weekly_digest',
  'season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival',
  'icloud_series_new', 'icloud_held', 'icloud_import_changed', 'day_story_ready', 'digital_release',
  'connection_stopped', 'subscription_renews', 'return_ends', 'warranty_ends', 'important_date'));
alter table public.notifications drop constraint if exists notifications_link_kind_check;
alter table public.notifications add constraint notifications_link_kind_check check (link_kind in (
  'shop_item', 'media_follow_event', 'media_release_reminder', 'supplement_schedule', 'ai_report', 'wish_item',
  'media_title_event', 'icloud_import_series', 'icloud_import_calendar',
  'service_subscription', 'important_date'));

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
  when 'subscription_renews'  then link_kind = 'service_subscription' and link_id is not null and service is null and due_on is not null
  when 'return_ends'          then link_kind = 'shop_item' and link_id is not null and service is null and due_on is not null
  when 'warranty_ends'        then link_kind = 'shop_item' and link_id is not null and service is null and due_on is not null
                                   and split_part(dedupe_key, ':', 4) in ('complaint', 'extra')
  when 'important_date'       then link_kind = 'important_date' and link_id is not null and service is null and due_on is not null
  else false end, false));

alter table public.notification_prefs drop constraint if exists notification_prefs_kind_check;
alter table public.notification_prefs add constraint notification_prefs_kind_check check (kind in (
  'shop_bought_draft', 'follow_new_title', 'follow_trailer', 'sign_in_expiring', 'sign_in_failed',
  'claude_key_expiring', 'claude_key_rejected', 'release_reminder', 'supplement_due', 'weekly_report_ready',
  'weekly_report_failed', 'ai_rolled_back', 'wish_period_start',
  'season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival',
  'icloud_series_new', 'icloud_held', 'icloud_import_changed', 'day_story_ready', 'digital_release',
  'connection_stopped', 'subscription_renews', 'return_ends', 'warranty_ends', 'important_date'));

-- The code registry's defaults (src/features/notifications/notificationKinds.ts; the verify-db scripts compare them).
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
    when 'subscription_renews'  then 'push_morning'
    when 'return_ends'          then 'push_morning'
    when 'warranty_ends'        then 'push_morning'
    when 'important_date'       then 'push_now'
    else 'in_app' end
$$;
revoke all on function public.notification_default_channel(text) from public, anon;
grant execute on function public.notification_default_channel(text) to authenticated, service_role;

-- A subscription as a notice names it: its own name, else its service as the Subscriptions page writes it
-- (subscriptionRules.KNOWN_SERVICES), a capital first, at most 120 characters (the columns have no bound).
create or replace function public.subscription_notice_name(p_user uuid, p_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select upper(left(x.t, 1)) || substr(x.t, 2)
    from (select left(coalesce(nullif(btrim(s.name), ''), case lower(btrim(s.service))
                   when 'google' then 'Google' when 'strava' then 'Strava' when 'playstation' then 'PlayStation'
                   when 'steam' then 'Steam' when 'hevy' then 'Hevy' when 'apple_health' then 'Apple Health'
                   when 'screenscraper' then 'ScreenScraper' when 'supabase' then 'Supabase' when 'anthropic' then 'Anthropic'
                   else btrim(s.service) end), 120) as t
            from public.service_subscriptions s where s.id = p_id and s.user_id = p_user) x
$$;
revoke all on function public.subscription_notice_name(uuid, uuid) from public, anon;
grant execute on function public.subscription_notice_name(uuid, uuid) to authenticated, service_role;

-- 221's names, plus a subscription's and an important date's.
create or replace function public.notification_subject(p_user uuid, p_link_kind text, p_link_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select case p_link_kind
    when 'shop_item' then (select s.title from public.shop_items s where s.id = p_link_id and s.user_id = p_user)
    when 'media_follow_event' then (select e.title from public.media_follow_events e where e.id = p_link_id and e.user_id = p_user)
    when 'media_release_reminder' then (select r.title from public.media_release_reminders r where r.id = p_link_id and r.user_id = p_user)
    when 'supplement_schedule' then (select s.title from public.supplement_schedules s where s.id = p_link_id and s.user_id = p_user)
    when 'wish_item' then (select w.title from public.wish_items w where w.id = p_link_id and w.user_id = p_user)
    when 'media_title_event' then (select e.title from public.media_title_events e where e.id = p_link_id and e.user_id = p_user)
    when 'icloud_import_series' then public.icloud_import_notice_name(p_user, p_link_kind, p_link_id)
    when 'icloud_import_calendar' then public.icloud_import_notice_name(p_user, p_link_kind, p_link_id)
    when 'service_subscription' then public.subscription_notice_name(p_user, p_link_id)
    when 'important_date' then (select d.name from public.important_dates d where d.id = p_link_id and d.user_id = p_user)
  end
$$;
revoke all on function public.notification_subject(uuid, text, uuid) from public, anon;
grant execute on function public.notification_subject(uuid, text, uuid) to authenticated, service_role;

-- 242's extras, plus the new kinds'.
create or replace function public.notification_extra(p_user uuid, p_kind text, p_link_id uuid, p_dedupe text)
returns text
language sql
stable
set search_path = ''
as $$
  select case p_kind
    when 'supplement_due' then (
      select nullif(concat_ws(' · ',
               case when split_part(p_dedupe, ':', 4) ~ '^([01][0-9]|2[0-3])[0-5][0-9]$'
                    then substr(split_part(p_dedupe, ':', 4), 1, 2) || ':' || substr(split_part(p_dedupe, ':', 4), 3, 2) end,
               (select trim(to_char(s.dose_amount, 'FM999990.##')) || ' ' || s.dose_unit
                  from public.supplement_schedules s where s.id = p_link_id and s.user_id = p_user)), ''))
    when 'wish_period_start' then (
      select case when count(*) = 0 then null
                  else count(*) || case when count(*) = 1 then ' thing' else ' things' end || ' on your list' end
        from public.wish_items w, public.wish_items f
       where f.id = p_link_id and f.user_id = p_user and w.user_id = p_user and w.period_start = f.period_start
         and w.status in ('idea', 'planned')
         and public.wish_period_key(w.period_label, w.period_start, w.period_end) = public.wish_period_key(f.period_label, f.period_start, f.period_end))
    when 'morning_summary' then (
      select d.lines[1] from public.notification_deliveries d join public.notifications n on n.id = d.notice_id
       where n.user_id = p_user and d.user_id = p_user and n.dedupe_key = p_dedupe)
    when 'weekly_digest' then (
      select d.lines[1] from public.notification_deliveries d join public.notifications n on n.id = d.notice_id
       where n.user_id = p_user and d.user_id = p_user and n.dedupe_key = p_dedupe)
    when 'season_announced' then (
      select 'Season ' || e.season from public.media_title_events e where e.id = p_link_id and e.user_id = p_user)
    when 'season_premiere' then (
      select 'Season ' || e.season from public.media_title_events e where e.id = p_link_id and e.user_id = p_user)
    when 'streaming_arrival' then (
      select e.provider from public.media_title_events e where e.id = p_link_id and e.user_id = p_user)
    when 'digital_release' then (
      select case when e.ahead then 'ahead' else 'out' end from public.media_title_events e where e.id = p_link_id and e.user_id = p_user)
    when 'icloud_series_new' then public.icloud_import_notice_extra(p_user, p_link_id, p_dedupe)
    when 'icloud_import_changed' then (
      select case when split_part(p_dedupe, ':', 2) in ('calendar_gone', 'rule_unsupported', 'app_deletes') then split_part(p_dedupe, ':', 2) end)
    when 'icloud_held' then (
      select case when split_part(p_dedupe, ':', 2) ~ '^(in|out)-[1-9][0-9]{0,4}$' then split_part(split_part(p_dedupe, ':', 2), '-', 2) end)
    -- 254: what renews ("Extra · 129 NOK"); which right ends; an important date's kind and its years ("birthday:40").
    when 'subscription_renews' then (
      select nullif(concat_ws(' · ', nullif(left(btrim(s.plan), 40), ''),
               case when s.price > 0 and s.price < 10000000000 and btrim(s.currency) ~ '^[A-Za-z]{3}$'
                    then trim_scale(s.price)::text || ' ' || upper(btrim(s.currency)) end), '')
        from public.service_subscriptions s where s.id = p_link_id and s.user_id = p_user)
    when 'warranty_ends' then (
      select case when split_part(p_dedupe, ':', 4) in ('complaint', 'extra') then split_part(p_dedupe, ':', 4) end)
    when 'important_date' then (
      select d.kind || case when d.year is not null and split_part(p_dedupe, ':', 3) ~ '^[0-9]{4}-' and left(split_part(p_dedupe, ':', 3), 4)::integer > d.year
                            then ':' || (left(split_part(p_dedupe, ':', 3), 4)::integer - d.year) else '' end
        from public.important_dates d where d.id = p_link_id and d.user_id = p_user)
  end
$$;
revoke all on function public.notification_extra(uuid, text, uuid, text) from public, anon;
grant execute on function public.notification_extra(uuid, text, uuid, text) to authenticated, service_role;

-- ── 4. The daily warnings ────────────────────────────────────────────────────

-- A warning's key: the thing, its day and which warning — so each comes once, also after the owner archived it.
create or replace function public.deadline_key(p_kind text, p_id uuid, p_due date, p_mark text)
returns text
language sql
immutable
set search_path = ''
as $$ select p_kind || ':' || p_id::text || ':' || to_char(p_due, 'YYYY-MM-DD') || ':' || p_mark $$;
revoke all on function public.deadline_key(text, uuid, date, text) from public, anon, authenticated;
grant execute on function public.deadline_key(text, uuid, date, text) to service_role;

-- One warning, and the earlier ones about the same thing archived: its "in 14 days" and "in 3 days" would both read "in 3
-- days" by then. A thing's complaint right and its extra warranty are two things: only the same one's.
create or replace function public.deadline_notice(p_user uuid, p_kind text, p_link_kind text, p_id uuid, p_due date, p_mark text)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  v_id := public.notify_row(p_user, p_kind, p_link_kind, p_id, null, p_due, public.deadline_key(p_kind, p_id, p_due, p_mark));
  if v_id is null then return 0; end if;
  update public.notifications n set read_at = now()
   where n.user_id = p_user and n.kind = p_kind and n.link_id = p_id and n.id <> v_id and n.read_at is null
     and (p_kind <> 'warranty_ends' or split_part(n.dedupe_key, ':', 4) = p_mark);
  return 1;
end
$$;
revoke all on function public.deadline_notice(uuid, text, text, uuid, date, text) from public, anon, authenticated;
grant execute on function public.deadline_notice(uuid, text, text, uuid, date, text) to service_role;

-- One account. Days are Oslo's. At most 50 new warnings of a kind a run, the nearest first; one already written doesn't
-- count against them.
create or replace function public.deadlines_daily_for(p_user uuid, p_now timestamptz)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_today date := (p_now at time zone 'Europe/Oslo')::date;
  v_n     integer := 0;
  r       record;
begin
  for r in
    select s.id, x.due, m.mark
      from public.service_subscriptions s
      cross join lateral (select public.subscription_next_renewal(s.renews_on, s.billing_cycle, v_today) as due) x
      cross join lateral (select case when x.due - v_today <= 3 then '3'
                                      when s.billing_cycle = 'yearly' and x.due - v_today <= 14 then '14' end as mark) m
     where s.user_id = p_user and s.active and m.mark is not null
       and not exists (select 1 from public.notifications n where n.user_id = p_user and n.dedupe_key = public.deadline_key('subscription_renews', s.id, x.due, m.mark))
     order by x.due, s.id
     limit 50
  loop
    v_n := v_n + public.deadline_notice(p_user, 'subscription_renews', 'service_subscription', r.id, r.due, r.mark);
  end loop;

  for r in
    select i.id, i.return_by as due, m.mark
      from public.shop_items i
      cross join lateral (select case when isfinite(i.return_by) then i.return_by - v_today end as days) x
      cross join lateral (select case when x.days = 0 then '0' when x.days between 1 and 3 then '3' end as mark) m
     where i.user_id = p_user and i.status = 'bought' and i.disposal is null and i.return_by is not null and m.mark is not null
       and not exists (select 1 from public.notifications n where n.user_id = p_user and n.dedupe_key = public.deadline_key('return_ends', i.id, i.return_by, m.mark))
     order by i.return_by, i.id
     limit 50
  loop
    v_n := v_n + public.deadline_notice(p_user, 'return_ends', 'shop_item', r.id, r.due, r.mark);
  end loop;

  for r in
    select i.id, w.due, w.mark
      from public.shop_items i
      cross join lateral (values (i.warranty_until, 'complaint'), (i.extra_warranty_until, 'extra')) w (due, mark)
      cross join lateral (select case when isfinite(w.due) then w.due - v_today end as days) x
     where i.user_id = p_user and i.status = 'bought' and i.disposal is null and x.days between 0 and 30
       and not exists (select 1 from public.notifications n where n.user_id = p_user and n.dedupe_key = public.deadline_key('warranty_ends', i.id, w.due, w.mark))
     order by w.due, i.id, w.mark
     limit 50
  loop
    v_n := v_n + public.deadline_notice(p_user, 'warranty_ends', 'shop_item', r.id, r.due, r.mark);
  end loop;

  -- The nearest chosen reminder that is due (7 days before, then on the day), as a release reminder's.
  for r in
    select d.id, x.due, m.mark
      from public.important_dates d
      cross join lateral (select public.important_date_next(d.month, d.day, v_today) as due) x
      cross join lateral (select min(o)::text as mark from unnest(d.remind_days) o where x.due - v_today <= o) m
     where d.user_id = p_user and m.mark is not null
       and not exists (select 1 from public.notifications n where n.user_id = p_user and n.dedupe_key = public.deadline_key('important_date', d.id, x.due, m.mark))
     order by x.due, d.id
     limit 50
  loop
    v_n := v_n + public.deadline_notice(p_user, 'important_date', 'important_date', r.id, r.due, r.mark);
  end loop;
  return v_n;
end
$$;
revoke all on function public.deadlines_daily_for(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.deadlines_daily_for(uuid, timestamptz) to service_role;

-- Every account, each on its own: an error in one undoes that account's part only and is written down (Developer → Errors:
-- the SQLSTATE, never data).
create or replace function public.deadlines_daily(p_now timestamptz default now())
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
      v_n := v_n + public.deadlines_daily_for(r.user_id, p_now);
    exception when others then
      raise warning 'deadlines_daily: an account could not be checked (%)', sqlstate;
      insert into public.app_error_logs (user_id, message, context)
      values (r.user_id, 'The daily deadline check failed (' || sqlstate || ')', jsonb_build_object('source', 'deadlines_daily', 'sqlstate', sqlstate));
    end;
  end loop;
  return v_n;
end
$$;
revoke all on function public.deadlines_daily(timestamptz) from public, anon, authenticated;
grant execute on function public.deadlines_daily(timestamptz) to service_role;

-- 05:42 UTC: after the nightly notices (05:40), before the morning push (07:00) and just before the notices' own timer
-- (every 15 minutes), which sends the Now ones. pg_cron runs in UTC; no secret (a database function, no outside call).
select cron.unschedule('lascis-deadlines-daily')
 where exists (select 1 from cron.job where jobname = 'lascis-deadlines-daily');
select cron.schedule('lascis-deadlines-daily', '42 5 * * *', $cron$
  select public.deadlines_daily(now());
$cron$);

-- ── 5. What is no longer true is archived ────────────────────────────────────

-- SECURITY INVOKER, all three: the browser may set read_at on its own notices, and every update names the row's own user.
create or replace function public.service_subscriptions_settle()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    update public.notifications n set read_at = now()
     where n.user_id = old.user_id and n.kind = 'subscription_renews' and n.link_id = old.id and n.read_at is null;
    return null;
  end if;
  if (new.renews_on, new.billing_cycle, new.active) is not distinct from (old.renews_on, old.billing_cycle, old.active) then return null; end if;
  update public.notifications n set read_at = now()
   where n.user_id = old.user_id and n.kind = 'subscription_renews' and n.link_id = old.id and n.read_at is null
     and (not new.active or public.subscription_next_renewal(new.renews_on, new.billing_cycle, n.due_on) is distinct from n.due_on);
  return null;
end
$$;
revoke all on function public.service_subscriptions_settle() from public, anon, authenticated;
drop trigger if exists trg_service_subscriptions_settle on public.service_subscriptions;
create trigger trg_service_subscriptions_settle after update or delete on public.service_subscriptions
  for each row execute function public.service_subscriptions_settle();

create or replace function public.shop_items_deadline_settle()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_owned boolean := false;
begin
  if tg_op = 'UPDATE' then
    if (new.status, new.disposal, new.return_by, new.warranty_until, new.extra_warranty_until)
       is not distinct from (old.status, old.disposal, old.return_by, old.warranty_until, old.extra_warranty_until) then return null; end if;
    v_owned := new.status = 'bought' and new.disposal is null;
  end if;
  if v_owned then
    update public.notifications n set read_at = now()
     where n.user_id = old.user_id and n.link_kind = 'shop_item' and n.link_id = old.id and n.read_at is null
       and ((n.kind = 'return_ends' and n.due_on is distinct from new.return_by)
         or (n.kind = 'warranty_ends' and n.due_on is distinct from
              case split_part(n.dedupe_key, ':', 4) when 'extra' then new.extra_warranty_until else new.warranty_until end));
  else
    update public.notifications n set read_at = now()
     where n.user_id = old.user_id and n.link_kind = 'shop_item' and n.link_id = old.id and n.read_at is null
       and n.kind in ('return_ends', 'warranty_ends');
  end if;
  return null;
end
$$;
revoke all on function public.shop_items_deadline_settle() from public, anon, authenticated;
drop trigger if exists trg_shop_items_deadline_settle on public.shop_items;
create trigger trg_shop_items_deadline_settle after update or delete on public.shop_items
  for each row execute function public.shop_items_deadline_settle();

create or replace function public.important_dates_settle()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    update public.notifications n set read_at = now()
     where n.user_id = old.user_id and n.kind = 'important_date' and n.link_id = old.id and n.read_at is null;
    return null;
  end if;
  update public.notifications n set read_at = now()
   where n.user_id = old.user_id and n.kind = 'important_date' and n.link_id = old.id and n.read_at is null
     and (cardinality(new.remind_days) = 0
          or public.important_date_on(extract(year from n.due_on)::integer, new.month, new.day) <> n.due_on);
  return null;
end
$$;
revoke all on function public.important_dates_settle() from public, anon, authenticated;
drop trigger if exists trg_important_dates_settle on public.important_dates;
create trigger trg_important_dates_settle after update or delete on public.important_dates
  for each row execute function public.important_dates_settle();

-- ── 6. The morning push's holiday line ───────────────────────────────────────

alter table public.notification_morning_lines add column if not exists holidays boolean not null default true;
comment on table public.notification_morning_lines is
  '217/254: which of the morning push''s own lines the owner wants (today''s tasks, the next training, supplements not taken, a public holiday today or tomorrow). No row = all of them.';

-- ── Assertions ───────────────────────────────────────────────────────────────

do $$
declare
  f text;
begin
  foreach f in array array['public.deadlines_daily(timestamptz)', 'public.deadlines_daily_for(uuid, timestamptz)',
                          'public.deadline_notice(uuid, text, text, uuid, date, text)', 'public.deadline_key(text, uuid, date, text)'] loop
    if has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute') then
      raise exception 'Migration 254 assertion failed: the browser can call %', f;
    end if;
  end loop;
  if has_table_privilege('anon', 'public.important_dates', 'select, insert, update, delete, truncate, references, trigger')
     or not (select c.relrowsecurity from pg_class c where c.oid = 'public.important_dates'::regclass)
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'important_dates' and policyname = 'app_owner_lock') then
    raise exception 'Migration 254 assertion failed: important_dates is not locked to its owner';
  end if;
  if public.notification_default_channel('return_ends') <> 'push_morning' or public.notification_default_channel('important_date') <> 'push_now' then
    raise exception 'Migration 254 assertion failed: the default channels';
  end if;
end $$;
