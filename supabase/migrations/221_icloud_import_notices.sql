-- 221 · iPhone calendars in the app: the notices (owner, 07.12.2026, on repeating events: "Leave that to me. If app
-- detects a new repeating thing it should ask me first. comes to notifications. I accept or decline."; the plan's §3;
-- docs/features/notifications.md → "The kinds"). Built on 220 (the import's server-only tables) and on 218's lists.
--
-- 1. Two kinds, each with its shape, a default channel (Now: a push within 15 minutes — new kinds, nothing the owner got
--    before changes) and the thing's name:
--    · icloud_series_new  A repeating iPhone event waits for Accept or Decline. Linked to the series
--                         (icloud_import_series: "New repeating event: Gym", the rule in words as its extra), or to the
--                         calendar (icloud_import_calendar: "8 repeating events on Home wait for your answer", the count
--                         as its extra) — on a calendar's first import, and past 10 series notices on one Oslo day.
--    · icloud_held        More than 20 deletes at once were held back (176's rule, both ways): linked to the calendar for
--                         removals on the iPhone ("34 events deleted on the iPhone from Home held back"), unlinked for
--                         the app's deletes to Apple Calendar ("21 deletes to Apple Calendar held back"). The count is
--                         in the dedupe key the producer builds (as 217's ai_rolled_back keeps its job there).
--    · icloud_import_changed  The import let something go, by a fixed reason code in the dedupe key: calendar_gone (a
--                         picked calendar is gone from the iPhone: its items stay in the app, hidden; linked to the
--                         calendar) or rule_unsupported (an accepted repeat's rule changed on the iPhone into one the app
--                         can't follow: the repeat stays as it was; linked to the series), or app_deletes (the app
--                         deleted an iPhone event today — the first of each Oslo day says so, linked to nothing, so a
--                         stolen session deleting under the hour's 20 and the day's 60 is never silent; guardian review,
--                         07.12.2026). Default In app.
-- 2. The series notices are made by the database, never by a caller: an insert into icloud_import_series in `asked` or
--    `unsupported` makes one (a trigger; the import's code calls no producer for them). An answer (Accept or Decline,
--    from the notice, the sheet or Settings) archives the series' notice and, once none of its calendar waits, the
--    calendar's; a removed series or calendar archives its notices (217: nothing is deleted behind the owner's back).
-- 3. notify_icloud_held / notify_icloud_held_settle: the producer and the settle for held deletes; notify_icloud_import_changed
--    the producer for the two let-go cases (service role only, codes and ids: an allow-listed reason, the calendar's or
--    the series' uuid, checked as the account's own; a count).
-- 4. The thing's name and the extra come from 220's server-only tables (the browser has no right on them) through two
--    SECURITY DEFINER readers that answer only for the caller's own rows (or the service role's call): a series' cleaned
--    summary, a calendar's name, the rule in words (built here from the stored app rule, never the raw RRULE), the count
--    of waiting series. Never an href, a uid or an etag.
--
-- Security (AGENTS.md → the warning; what an attacker controlling each input could do):
-- · The browser still only reads its notices and sets read_at and acted_at. It can't call a producer, the settle or the
--   triggers' functions, and can't write 220's tables (REVOKEd there), so it can't make, re-point or archive these
--   notices. Accept / Decline go through the icloud-calendar function (a strict uuid and an allow-listed word).
-- · A row carries only codes and a checked uuid: the address is fixed per kind in the registry (noticeRoute); the one
--   row value it carries is the series' uuid (/settings?tab=subscriptions&series=<uuid>), checked again there.
-- · iCloud content (a series' summary, a calendar's name) is someone else's text: 220 cleans it, the readers cut it to
--   200 characters, the screen shows it as text and push-send passes it through noticePlain (no control, bidi or
--   line-break characters) before the lock screen. The rule in words is built here from allow-listed values only.
-- · Invitation spam can't flood the bell: at most 10 series notices per account and Oslo day; past that, one notice per
--   calendar and day whose count is read live.
-- · The two readers are SECURITY DEFINER (they read REVOKEd tables): search_path '', every query names p_user, and they
--   answer only when p_user is the caller (auth.uid()), or for a call with no user that is not the browser's role (the
--   service role's claim in push-send, a timer). Another account's id gets null.
-- · The triggers are SECURITY INVOKER and act only on the server's writes (212's allow-list of roles).
-- Audit: notifications are server-written bookkeeping (as 211): no audit trigger.

-- ── 1. The kinds, their shapes and defaults (218's lists, plus two) ──────────

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'shop_bought_draft', 'follow_new_title', 'follow_trailer', 'sign_in_expiring', 'sign_in_failed',
  'claude_key_expiring', 'claude_key_rejected', 'release_reminder', 'supplement_due', 'weekly_report_ready',
  'weekly_report_failed', 'ai_rolled_back', 'wish_period_start', 'morning_summary', 'weekly_digest',
  'season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival',
  'icloud_series_new', 'icloud_held', 'icloud_import_changed'));
alter table public.notifications drop constraint if exists notifications_link_kind_check;
alter table public.notifications add constraint notifications_link_kind_check check (link_kind in (
  'shop_item', 'media_follow_event', 'media_release_reminder', 'supplement_schedule', 'ai_report', 'wish_item',
  'media_title_event', 'icloud_import_series', 'icloud_import_calendar'));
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
  else false end, false));

alter table public.notification_prefs drop constraint if exists notification_prefs_kind_check;
alter table public.notification_prefs add constraint notification_prefs_kind_check check (kind in (
  'shop_bought_draft', 'follow_new_title', 'follow_trailer', 'sign_in_expiring', 'sign_in_failed',
  'claude_key_expiring', 'claude_key_rejected', 'release_reminder', 'supplement_due', 'weekly_report_ready',
  'weekly_report_failed', 'ai_rolled_back', 'wish_period_start',
  'season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival',
  'icloud_series_new', 'icloud_held', 'icloud_import_changed'));

-- The code registry's defaults (src/features/notifications/notificationKinds.ts; verify-db-notification-center and
-- verify-db-icloud-import-notices compare them).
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
    else 'in_app' end
$$;
revoke all on function public.notification_default_channel(text) from public, anon;
grant execute on function public.notification_default_channel(text) to authenticated, service_role;

-- ── 2. The rule in words ─────────────────────────────────────────────────────

-- A stored app rule (220's icloud_import_series.rule, P2's ImportRule: the schedule_blocks repeat columns —
-- repeat_kind, days_of_week, repeat_interval, repeat_unit, effective_from, repeat_until, repeat_count) in the words of
-- icloudImportRules.ts's importRuleInWords: recurrence.ts's repeatSummary ("Every week on Mon and Wed", "Every 2 months on
-- the 14th", a yearly one as "Every 12 months on the 14th", as the app says its own repeats — never a DD.MM day), then
-- the end ("· 10 times", "· until 31.12.2026"). A
-- hand-mirrored copy: verify-notifications checks importRuleInWords (or, before it is in the tree, repeatSummary) gives
-- the words the database scenarios expect from this one. Only allow-listed values reach the text.
create or replace function public.icloud_import_rule_words(p_rule jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_short  constant text[] := array['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  v_long   constant text[] := array['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  v_kind   text;
  v_days   integer[];
  v_names  text[];
  v_list   text;
  v_every  integer := 1;
  v_unit   text;
  v_from   text;
  v_anchor integer;
  v_month  text;
  v_n      integer;
  v_words  text;
  v_end    text := '';
begin
  if p_rule is null or jsonb_typeof(p_rule) <> 'object' then return null; end if;
  v_kind := coalesce(p_rule ->> 'repeat_kind', 'weekly');
  if v_kind not in ('weekly', 'monthly', 'interval', 'dates') then v_kind := 'weekly'; end if;
  -- The weekdays: whole numbers 0 (Sunday) to 6, each once (repeatSummary's validDays).
  if jsonb_typeof(p_rule -> 'days_of_week') = 'array' then
    select coalesce(array_agg(d order by d), '{}') into v_days
      from (select distinct (x #>> '{}')::integer as d from jsonb_array_elements(p_rule -> 'days_of_week') x
             where jsonb_typeof(x) = 'number' and (x #>> '{}') ~ '^[0-6]$') q;
  else
    v_days := '{}';
  end if;
  -- "Tue and Thu", "Mon, Wed and Fri" — Monday first.
  select coalesce(array_agg(v_short[d + 1] order by (d + 6) % 7), '{}') into v_names from unnest(v_days) d;
  v_list := case when cardinality(v_names) <= 1 then coalesce(v_names[1], '')
                 else array_to_string(v_names[1:cardinality(v_names) - 1], ', ') || ' and ' || v_names[cardinality(v_names)] end;
  if jsonb_typeof(p_rule -> 'repeat_interval') = 'number' and (p_rule ->> 'repeat_interval')::numeric >= 1 then
    v_every := least(floor((p_rule ->> 'repeat_interval')::numeric), 9999)::integer;
  end if;
  v_unit := p_rule ->> 'repeat_unit';
  -- The monthly part: the weekday nearest the start's date, or that date ("on the 14th").
  v_from := p_rule ->> 'effective_from';
  if v_from is null or v_from !~ '^\d{4}-\d{2}-\d{2}$' then
    v_month := ' on the start date';
  else
    v_anchor := substr(v_from, 9, 2)::integer;
    v_month := v_anchor::text || case when v_anchor % 100 between 11 and 13 then 'th'
                                      when v_anchor % 10 = 1 then 'st' when v_anchor % 10 = 2 then 'nd'
                                      when v_anchor % 10 = 3 then 'rd' else 'th' end;
    v_month := case when cardinality(v_days) > 0 then ', the ' || v_long[v_days[1] + 1] || ' nearest the ' || v_month
                    else ' on the ' || v_month || case when v_anchor > 28 then ' (or the last day)' else '' end end;
  end if;

  -- The end: a count (1–999) wins over a last day (importRuleInWords' order).
  if jsonb_typeof(p_rule -> 'repeat_count') = 'number' and (p_rule ->> 'repeat_count') ~ '^[1-9][0-9]{0,2}$' then
    v_end := ' · ' || (p_rule ->> 'repeat_count') || case when p_rule ->> 'repeat_count' = '1' then ' time' else ' times' end;
  elsif (p_rule ->> 'repeat_until') ~ '^\d{4}-\d{2}-\d{2}$' then
    v_end := ' · until ' || substr(p_rule ->> 'repeat_until', 9, 2) || '.' || substr(p_rule ->> 'repeat_until', 6, 2) || '.' || substr(p_rule ->> 'repeat_until', 1, 4);
  end if;

  if v_kind = 'weekly' then
    v_words := case when cardinality(v_days) = 7 then 'Every day'
                    when v_days = array[1, 2, 3, 4, 5] then 'Every weekday'
                    when cardinality(v_days) = 0 then 'No day picked'
                    else 'Every week on ' || v_list end;
  elsif v_kind = 'monthly' then
    v_words := 'Every month' || v_month;
  elsif v_kind = 'dates' then
    v_n := case when jsonb_typeof(p_rule -> 'repeat_dates') = 'array'
                then (select count(distinct x #>> '{}') from jsonb_array_elements(p_rule -> 'repeat_dates') x) else 0 end;
    v_words := case when v_n = 0 then 'No date picked' else 'On ' || v_n || ' picked ' || case when v_n = 1 then 'date' else 'dates' end end;
  elsif v_unit = 'day' then
    v_words := case when v_every = 1 then 'Every day' else 'Every ' || v_every || ' days' end;
  elsif v_unit = 'month' then
    v_words := case when v_every = 1 then 'Every month' else 'Every ' || v_every || ' months' end || v_month;
  else
    v_words := case when v_every = 1 then 'Every week' else 'Every ' || v_every || ' weeks' end
            || case when cardinality(v_days) = 0 then ', no day picked' else ' on ' || v_list end;
  end if;
  return v_words || v_end;
end
$$;
revoke all on function public.icloud_import_rule_words(jsonb) from public, anon, authenticated;
grant execute on function public.icloud_import_rule_words(jsonb) to service_role;

-- ── 3. The thing's name and the extra, from 220's server-only tables ─────────

-- A series' summary or a calendar's name (both cleaned by 220 when stored; cut again here). SECURITY DEFINER because
-- the browser has no right on those tables: it answers only for the caller's own rows (p_user = auth.uid()), or for a
-- call with no user outside the browser's role (push-send's claim with the service role, a timer).
create or replace function public.icloud_import_notice_name(p_user uuid, p_link_kind text, p_link_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case p_link_kind
    when 'icloud_import_series' then (
      select left(s.summary, 200) from public.icloud_import_series s where s.id = p_link_id and s.user_id = p_user)
    when 'icloud_import_calendar' then (
      select left(c.name, 200) from public.icloud_import_calendars c where c.id = p_link_id and c.user_id = p_user)
  end
  where p_user is not null
    and (p_user = (select auth.uid())
         or ((select auth.uid()) is null and current_setting('role', true) is distinct from 'authenticated'))
$$;
revoke all on function public.icloud_import_notice_name(uuid, text, uuid) from public, anon;
grant execute on function public.icloud_import_notice_name(uuid, text, uuid) to authenticated, service_role;

-- The extra of a series notice: the rule in words, or that the app can't follow it (the registry's
-- NOTICE_SERIES_UNSUPPORTED, word for word: the row then offers only Decline); of a calendar's: how many of its series
-- wait (asked or unsupported). Which one is the dedupe key's second part, built by the trigger below. The same caller
-- rule as the name.
create or replace function public.icloud_import_notice_extra(p_user uuid, p_link_id uuid, p_dedupe text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case split_part(p_dedupe, ':', 2)
    when 'series' then (
      select case when s.state = 'unsupported' then 'The app can’t follow this repeat yet'
                  else public.icloud_import_rule_words(s.rule) end
        from public.icloud_import_series s where s.id = p_link_id and s.user_id = p_user)
    when 'calendar' then (
      select count(*)::text from public.icloud_import_series s
       where s.user_id = p_user and s.calendar_id = p_link_id and s.state in ('asked', 'unsupported'))
  end
  where p_user is not null and p_link_id is not null
    and (p_user = (select auth.uid())
         or ((select auth.uid()) is null and current_setting('role', true) is distinct from 'authenticated'))
$$;
revoke all on function public.icloud_import_notice_extra(uuid, uuid, text) from public, anon;
grant execute on function public.icloud_import_notice_extra(uuid, uuid, text) to authenticated, service_role;

-- The thing's name (its own table, its own user's row; null when it is gone): 218's, plus a series and a calendar.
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
  end
$$;
revoke all on function public.notification_subject(uuid, text, uuid) from public, anon;
grant execute on function public.notification_subject(uuid, text, uuid) to authenticated, service_role;

-- A notice's short extra (218's), plus a series' rule in words or a calendar's waiting count, a held count (from the
-- dedupe key notify_icloud_held built: "in-34" or "out-21") and a let-go reason code (calendar_gone, rule_unsupported:
-- the registry builds the words from it).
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
    when 'icloud_series_new' then public.icloud_import_notice_extra(p_user, p_link_id, p_dedupe)
    when 'icloud_import_changed' then (
      select case when split_part(p_dedupe, ':', 2) in ('calendar_gone', 'rule_unsupported', 'app_deletes') then split_part(p_dedupe, ':', 2) end)
    when 'icloud_held' then (
      select case when split_part(p_dedupe, ':', 2) ~ '^(in|out)-[1-9][0-9]{0,4}$' then split_part(split_part(p_dedupe, ':', 2), '-', 2) end)
  end
$$;
revoke all on function public.notification_extra(uuid, text, uuid, text) from public, anon;
grant execute on function public.notification_extra(uuid, text, uuid, text) to authenticated, service_role;

-- ── 4. A new repeating event asks; an answer archives the question ───────────

-- An insert into icloud_import_series that waits for the owner (asked, or unsupported: the app can't follow it, only
-- Decline) makes its notice. On the calendar's first import (220 stores the calendar's sync token only once every object
-- was handled, so no token = the first read) one notice for the calendar, whose count is read live; after that one per
-- series, at most 10 per account and Oslo day, then one per calendar and day. Only the server's writes (212's allow-list
-- of roles); SECURITY INVOKER: notify_row is the service role's.
create or replace function public.icloud_import_series_notify()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Europe/Oslo')::date;
  v_first boolean;
  v_sent  integer;
begin
  if current_user not in ('service_role', 'postgres', 'supabase_admin') then return null; end if;
  select c.sync_token is null into v_first
    from public.icloud_import_calendars c where c.id = new.calendar_id and c.user_id = new.user_id;
  if v_first is null then return null; end if; -- no such calendar of this account
  if v_first then
    -- An unread one counts the new series by itself (its count is live); a read one from an earlier first read lets
    -- this series ask on its own below.
    if exists (select 1 from public.notifications n
                where n.user_id = new.user_id and n.kind = 'icloud_series_new' and n.link_kind = 'icloud_import_calendar'
                  and n.link_id = new.calendar_id and n.read_at is null) then
      return null;
    end if;
    if public.notify_row(new.user_id, 'icloud_series_new', 'icloud_import_calendar', new.calendar_id, null, null,
         'icloud_series_new:calendar:' || new.calendar_id::text || ':first') is not null then
      return null;
    end if;
  end if;
  select count(*) into v_sent from public.notifications n
   where n.user_id = new.user_id and n.kind = 'icloud_series_new' and n.link_kind = 'icloud_import_series'
     and n.created_at >= (v_today::timestamp at time zone 'Europe/Oslo');
  if v_sent < 10 then
    perform public.notify_row(new.user_id, 'icloud_series_new', 'icloud_import_series', new.id, null, null,
      'icloud_series_new:series:' || new.id::text);
  else
    perform public.notify_row(new.user_id, 'icloud_series_new', 'icloud_import_calendar', new.calendar_id, null, null,
      'icloud_series_new:calendar:' || new.calendar_id::text || ':' || to_char(v_today, 'YYYY-MM-DD'));
  end if;
  return null;
end
$$;
revoke all on function public.icloud_import_series_notify() from public, anon, authenticated;
drop trigger if exists trg_icloud_import_series_notify on public.icloud_import_series;
create trigger trg_icloud_import_series_notify after insert on public.icloud_import_series
  for each row when (new.state in ('asked', 'unsupported')) execute function public.icloud_import_series_notify();

-- An answer (accepted or declined) archives the series' notice as acted on; a removed series archives it (and a
-- let-go notice about it) as read. Once
-- none of the calendar's series waits, the calendar's question notices are archived too. Only the owner's own notices
-- of that series and calendar (scoped to the written row's user_id); SECURITY INVOKER: the server writes these tables.
create or replace function public.icloud_import_series_unnotify()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_acted boolean := tg_op = 'UPDATE';
begin
  if tg_op = 'UPDATE' and new.state in ('asked', 'unsupported') then return null; end if;
  update public.notifications n
     set read_at = coalesce(n.read_at, now()), acted_at = case when v_acted then coalesce(n.acted_at, now()) else n.acted_at end
   where n.user_id = old.user_id and n.link_kind = 'icloud_import_series' and n.link_id = old.id
     and (n.kind = 'icloud_series_new' or (tg_op = 'DELETE' and n.kind = 'icloud_import_changed'))
     and (n.read_at is null or (v_acted and n.acted_at is null));
  if not exists (select 1 from public.icloud_import_series s
                  where s.user_id = old.user_id and s.calendar_id = old.calendar_id and s.state in ('asked', 'unsupported')) then
    update public.notifications n set read_at = now()
     where n.user_id = old.user_id and n.kind = 'icloud_series_new' and n.link_kind = 'icloud_import_calendar'
       and n.link_id = old.calendar_id and n.read_at is null;
  end if;
  return null;
end
$$;
revoke all on function public.icloud_import_series_unnotify() from public, anon, authenticated;
drop trigger if exists trg_icloud_import_series_answered on public.icloud_import_series;
create trigger trg_icloud_import_series_answered after update of state on public.icloud_import_series
  for each row when (old.state is distinct from new.state) execute function public.icloud_import_series_unnotify();
drop trigger if exists trg_icloud_import_series_removed on public.icloud_import_series;
create trigger trg_icloud_import_series_removed after delete on public.icloud_import_series
  for each row execute function public.icloud_import_series_unnotify();

-- A removed calendar (an account's deletion; un-picking keeps the row, D8) archives the notices that name it.
create or replace function public.icloud_import_calendars_unnotify()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.notifications n set read_at = now()
   where n.user_id = old.user_id and n.link_kind = 'icloud_import_calendar' and n.link_id = old.id and n.read_at is null;
  return null;
end
$$;
revoke all on function public.icloud_import_calendars_unnotify() from public, anon, authenticated;
drop trigger if exists trg_icloud_import_calendars_removed on public.icloud_import_calendars;
create trigger trg_icloud_import_calendars_removed after delete on public.icloud_import_calendars
  for each row execute function public.icloud_import_calendars_unnotify();

-- ── 5. Held deletes: the producer and the settle ────────────────────────────

-- More than 20 deletes at once were held back: p_calendar = the calendar whose iPhone removals were held (the read
-- side), null = the app's deletes to Apple Calendar held (the write side, per account). One unread notice per direction
-- and calendar (its count is the first hold's; the card shows the live one); the count and the Oslo day are in the
-- dedupe key ("icloud_held:in-34:<calendar>:2026-12-07", "icloud_held:out-21:account:2026-12-07"). Service role only.
create or replace function public.notify_icloud_held(p_user uuid, p_calendar uuid, p_count integer, p_now timestamptz default now())
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_count is null or p_count < 1 or p_count > 99999 then
    raise exception 'notify_icloud_held: count out of range' using errcode = '22023';
  end if;
  if p_calendar is not null and not exists (select 1 from public.icloud_import_calendars c where c.id = p_calendar and c.user_id = p_user) then
    return null;
  end if;
  if exists (select 1 from public.notifications n
              where n.user_id = p_user and n.kind = 'icloud_held' and n.link_id is not distinct from p_calendar and n.read_at is null) then
    return null;
  end if;
  return public.notify_row(p_user, 'icloud_held', case when p_calendar is null then null else 'icloud_import_calendar' end, p_calendar,
    null, null,
    'icloud_held:' || case when p_calendar is null then 'out-' else 'in-' end || p_count::text || ':'
      || coalesce(p_calendar::text, 'account') || ':' || to_char((p_now at time zone 'Europe/Oslo')::date, 'YYYY-MM-DD'));
end
$$;
revoke all on function public.notify_icloud_held(uuid, uuid, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.notify_icloud_held(uuid, uuid, integer, timestamptz) to service_role;

-- Send or Keep (or the hold ending by itself) archives that direction's held notice as acted on.
create or replace function public.notify_icloud_held_settle(p_user uuid, p_calendar uuid)
returns integer
language sql
security invoker
set search_path = ''
as $$
  with settled as (
    update public.notifications n set read_at = coalesce(n.read_at, now()), acted_at = coalesce(n.acted_at, now())
     where n.user_id = p_user and n.kind = 'icloud_held' and n.link_id is not distinct from p_calendar and n.read_at is null
    returning 1)
  select count(*)::integer from settled
$$;
revoke all on function public.notify_icloud_held_settle(uuid, uuid) from public, anon, authenticated;
grant execute on function public.notify_icloud_held_settle(uuid, uuid) to service_role;

-- ── 6. Let go: a calendar gone, a repeat the app can't follow any more ───────

-- The import let something go (P3 calls this): 'calendar_gone' names the calendar (its items stay, hidden), and
-- 'rule_unsupported' the accepted series (the repeat stays as it was); 'app_deletes' names nothing — the app deleted an
-- iPhone event, said once per Oslo day (P3 calls it after every delete it sends; the dedupe key keeps one). The id must
-- be the account's own; the reason is an allow-list and goes into the dedupe key with the Oslo day (one per thing and
-- day), so the words are the registry's.
create or replace function public.notify_icloud_import_changed(p_user uuid, p_change text, p_calendar uuid, p_series uuid,
                                                               p_now timestamptz default now())
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_day text := to_char((p_now at time zone 'Europe/Oslo')::date, 'YYYY-MM-DD');
begin
  if p_change = 'calendar_gone' and p_calendar is not null and p_series is null then
    if not exists (select 1 from public.icloud_import_calendars c where c.id = p_calendar and c.user_id = p_user) then return null; end if;
    return public.notify_row(p_user, 'icloud_import_changed', 'icloud_import_calendar', p_calendar, null, null,
      'icloud_import_changed:calendar_gone:' || p_calendar::text || ':' || v_day);
  elsif p_change = 'app_deletes' and p_calendar is null and p_series is null then
    return public.notify_row(p_user, 'icloud_import_changed', null, null, null, null,
      'icloud_import_changed:app_deletes:account:' || v_day);
  elsif p_change = 'rule_unsupported' and p_series is not null then
    if not exists (select 1 from public.icloud_import_series s
                    where s.id = p_series and s.user_id = p_user and (p_calendar is null or s.calendar_id = p_calendar)) then
      return null;
    end if;
    return public.notify_row(p_user, 'icloud_import_changed', 'icloud_import_series', p_series, null, null,
      'icloud_import_changed:rule_unsupported:' || p_series::text || ':' || v_day);
  end if;
  raise exception 'notify_icloud_import_changed: unknown change or ids' using errcode = '22023';
end
$$;
revoke all on function public.notify_icloud_import_changed(uuid, text, uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.notify_icloud_import_changed(uuid, text, uuid, uuid, timestamptz) to service_role;
