-- 242 · Digital release notices. The owner, 22.12.2026: "Also do a check for api and integrations if there some sort of
-- updates or New features we can use add them and update the files". The check's list had this option, whose
-- description the lead wrote and the owner picked: "Digital release notices — TMDB's release dates per country: tell me
-- when a film I'm waiting for becomes available to rent or buy digitally in Norway, not only when it reaches a
-- streaming service." (docs/features/media-alerts.md, docs/integrations/tmdb.md → "Digital release notices").
--
-- 1. media_title_state gets two days and a mark: no_digital_date (the earliest Norwegian digital release TMDB lists for
--    the film — release type 4 —, as the daily `media-watch` sends it), no_digital_out (the digital date already counted
--    as out: told, or passed without a notice) and no_digital_seen (the film's digital date has been compared once).
--    Written only by media_watch_apply, as the rest of the snapshot.
-- 2. A sixth title event and notice kind, digital_release (a film, with its day, and `ahead`: written before its day,
--    or once it had come): its notice has the day as due_on and opens the same panel as the other film notices. The
--    notice lists are 226's, carried forward, plus the kind; notification_extra (221's) says "ahead" or "out" from the
--    event, so a notice's words never change after it was written.
-- 3. media_watch_apply (218's, every rule of it kept) takes one more key, no_digital_date, and tells:
--    · ahead — the date appears or moves, to a day after today (cinema_date's pattern: at most one per title and Oslo
--      day, never a day that was news within 7 days);
--    · when it has come — once: a date of today or before that is later than the one already counted as out, and that
--      came at most 30 days ago.
--    One unread notice per film: a new digital release notice archives the film's earlier ones (the "ahead" one when
--    its day comes, the old date's when the date moves), and a date that moves archives the notices it makes false
--    even when no new one is made. Archived = read (217); nothing is deleted.
--    Silent baselines: the first snapshot of a title (218's rule: a date already passed is counted as out without a
--    notice, so a film from years ago is never announced), and — the lead's decision, 22.12.2026 — the first time a
--    film already followed before this migration is compared (no_digital_seen false): its date is stored, a date
--    already passed is counted as out, nothing is told. So the first run after the deploy tells nothing.
--    Only for a film the owner has not watched yet: bookmarked, or in the library and neither Completed nor Dropped
--    ("a film I'm waiting for"). No model is called anywhere: fixed logic on TMDB's dates.
--
-- Security (AGENTS.md → the warning; what an attacker controlling the input could do): no_digital_date is input like
-- every other key of p_items — media_watch_day takes only a real day from 1900 to 2100 ("YYYY-MM-DD"), anything else
-- refuses the whole call (22023). It becomes a date column and a notice's due_on, shown as DD.MM.YYYY: never a URL, a
-- path or the target of a write. The event's name and poster still come from the account's own library or bookmark.
-- The browser's rights are unchanged (it reads the state and the events, sets an event's seen_at, calls neither
-- function); no new table, no SECURITY DEFINER, no new link column.
-- Audit: no new table (media_title_state and media_title_events stay server-written bookkeeping: no audit trigger).

-- ── 1. The snapshot's two days and its mark ──────────────────────────────────

alter table public.media_title_state
  add column if not exists no_digital_date date check (no_digital_date between date '1900-01-01' and date '2100-12-31');
alter table public.media_title_state
  add column if not exists no_digital_out date check (no_digital_out between date '1900-01-01' and date '2100-12-31');
-- False on every row made before this migration, and on one a `media-watch` deployed before it writes afterwards (its
-- items carry no no_digital_date key): the first item that does carry the key is that film's silent baseline.
alter table public.media_title_state add column if not exists no_digital_seen boolean not null default false;
comment on column public.media_title_state.no_digital_seen is
  '242: the film''s Norwegian digital date has been compared at least once. False = followed before the digital date was read: its first comparison is a silent baseline (stored, a passed date counted as out, nothing told).';
comment on column public.media_title_state.no_digital_date is
  '242: the earliest Norwegian digital release (TMDB release type 4) the daily check last saw for the film; null = none known.';
comment on column public.media_title_state.no_digital_out is
  '242: the digital date already counted as out (told, or passed without a notice: the baseline, a date older than 30 days, a watched film). A later date that has come is told once.';

-- ── 2. The event and the notice kind ─────────────────────────────────────────

-- A digital release event says which it is: written ahead of its day (true), or once the day had come (false). Fixed
-- when the event is written, so its notice's words never change with the reader's day. Null for every other kind.
alter table public.media_title_events add column if not exists ahead boolean;
alter table public.media_title_events drop constraint if exists media_title_events_ahead_check;
alter table public.media_title_events add constraint media_title_events_ahead_check check (ahead is null or kind = 'digital_release');
alter table public.media_title_events drop constraint if exists media_title_events_kind_check;
alter table public.media_title_events add constraint media_title_events_kind_check check (kind in (
  'season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival', 'digital_release'));
alter table public.media_title_events drop constraint if exists media_title_events_shape;
-- Each kind has one shape (coalesce: a CHECK passes on null, so a missing part must read as false). 218's five, plus one.
alter table public.media_title_events add constraint media_title_events_shape check (coalesce(case kind
  when 'season_announced'  then media_type = 'tv' and season is not null and provider is null and video_key is null
  when 'season_premiere'   then media_type = 'tv' and season is not null and air_date is not null and provider is null and video_key is null
  when 'title_trailer'     then video_key is not null and season is null and air_date is null and provider is null
  when 'cinema_date'       then media_type = 'movie' and air_date is not null and season is null and provider is null and video_key is null
  when 'streaming_arrival' then provider is not null and season is null and air_date is null and video_key is null
  when 'digital_release'   then media_type = 'movie' and air_date is not null and ahead is not null and season is null and provider is null and video_key is null
  else false end, false));
comment on table public.media_title_events is
  '218, 242: news about a library or bookmarked title (a season announced, a season''s start day, a trailer, a Norwegian cinema date, a streaming service in Norway, a film''s digital release in Norway) — the link rows of their notices. Written only by media_watch_apply (service role); the browser reads its own and sets seen_at.';

-- The notice lists (226's, carried forward so this file holds every list the registry is compared with), plus
-- digital_release.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'shop_bought_draft', 'follow_new_title', 'follow_trailer', 'sign_in_expiring', 'sign_in_failed',
  'claude_key_expiring', 'claude_key_rejected', 'release_reminder', 'supplement_due', 'weekly_report_ready',
  'weekly_report_failed', 'ai_rolled_back', 'wish_period_start', 'morning_summary', 'weekly_digest',
  'season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival',
  'icloud_series_new', 'icloud_held', 'icloud_import_changed', 'day_story_ready', 'digital_release'));
-- Unchanged from 226: carried forward so this file holds every list the registry is compared with.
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
  when 'day_story_ready'      then link_kind is null and link_id is null and service is null and due_on is not null
  when 'digital_release'      then link_kind = 'media_title_event' and service is null and due_on is not null
  else false end, false));

alter table public.notification_prefs drop constraint if exists notification_prefs_kind_check;
alter table public.notification_prefs add constraint notification_prefs_kind_check check (kind in (
  'shop_bought_draft', 'follow_new_title', 'follow_trailer', 'sign_in_expiring', 'sign_in_failed',
  'claude_key_expiring', 'claude_key_rejected', 'release_reminder', 'supplement_due', 'weekly_report_ready',
  'weekly_report_failed', 'ai_rolled_back', 'wish_period_start',
  'season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival',
  'icloud_series_new', 'icloud_held', 'icloud_import_changed', 'day_story_ready', 'digital_release'));

-- The code registry's defaults (src/features/notifications/notificationKinds.ts; verify-db-notification-center,
-- verify-db-icloud-import-notices and verify-db-digital-release compare them). digital_release: In app — a builder's
-- decision (22.12.2026), not the owner's: what the owner got before the kind existed (no push), and the default of its
-- neighbour streaming_arrival; Settings → Notifications changes it.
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
    when 'digital_release'      then 'in_app'
    else 'in_app' end
$$;
revoke all on function public.notification_default_channel(text) from public, anon;
grant execute on function public.notification_default_channel(text) to authenticated, service_role;

-- A notice's short extra (221's, every case kept), plus a digital release's moment as a fixed code — "ahead" (written
-- before its day) or "out" (written once it had come) — from the event the server wrote: the registry builds the words
-- from it, never from the reader's day.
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
  end
$$;
revoke all on function public.notification_extra(uuid, text, uuid, text) from public, anon;
grant execute on function public.notification_extra(uuid, text, uuid, text) to authenticated, service_role;

-- An event becomes a notice (218's trigger, unchanged but for the day): a digital release's day is the notice's due_on,
-- as a season's and a cinema date's are. Only an event the server wrote becomes a notice (212's allow-list of roles).
create or replace function public.media_title_events_notify()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user not in ('service_role', 'postgres', 'supabase_admin') then return null; end if;
  perform public.notify_row(new.user_id, new.kind, 'media_title_event', new.id, null,
                            case when new.kind in ('season_announced', 'season_premiere', 'cinema_date', 'digital_release') then new.air_date end,
                            new.kind || ':' || new.id::text);
  return null;
end
$$;
revoke all on function public.media_title_events_notify() from public, anon, authenticated;

-- ── 3. The daily check's answer, with the digital date ───────────────────────

-- 218's media_watch_apply, every rule kept (the baseline, a null field is never a change, the five kinds, the
-- reminders, "not found"), plus one key and one kind:
-- · digital_release   a film's Norwegian digital date (no_digital_date), for a film the owner has not watched yet
--                     (bookmarked, or in the library and neither Completed nor Dropped):
--                     ahead — the date appears or moves, to a day after today (at most one per title and Oslo day, none
--                     for a day that was news within 7 days); and once it has come — a date of today or before, later
--                     than the one already counted as out (no_digital_out) and at most 30 days old. A date that has
--                     come is counted as out whether or not it was told, so it is never told later. A new notice
--                     archives the film's earlier ones, and a moved date archives the ones it makes false.
--                     Silent: the first snapshot of a title (a date already passed is counted as out), and the first
--                     comparison of a film followed before 242 (no_digital_seen; the lead's decision, 22.12.2026).
-- No reminder follows a digital date (122's reminder is one per title and follows the cinema date).
create or replace function public.media_watch_apply(p_user uuid, p_items jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_today    date := (now() at time zone 'Europe/Oslo')::date;
  v_titles   integer := 0;
  v_events   integer := 0;
  v_item     jsonb;
  v_type     text;
  v_tmdb     integer;
  v_status   text;
  v_count    integer;
  v_nseason  integer;
  v_nep      integer;
  v_nday     date;
  v_cinema   date;
  v_keys     text[];
  v_provs    text[];
  v_title    text;
  v_poster   text;
  v_old      public.media_title_state%rowtype;
  v_new      boolean;
  v_premiere integer;
  v_high_old integer;
  v_high_new integer;
  v_fresh    text[];
  v_prem_day date;
  v_x        text;
  v_gone     boolean;
  v_cin_news boolean;
  v_digital  date;
  v_out      date;
  v_waits    boolean;
  v_has_dig  boolean;
  v_dig_news boolean;
begin
  if p_user is null or not exists (select 1 from public.app_allowed_users a where a.user_id = p_user) then
    raise exception 'media_watch_apply: not an app account' using errcode = '22023';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 200 then
    raise exception 'media_watch_apply: p_items is not a list of up to 200 items' using errcode = '22023';
  end if;

  for v_item in select x from jsonb_array_elements(p_items) x loop
    -- ── The item, checked (an allow-list of keys, then each value) ──
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'media_watch_apply: an item is not an object' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_object_keys(v_item) k where k not in ('media_type', 'tmdb_id', 'tv_status', 'season_count',
                 'next_season', 'next_episode', 'next_air_date', 'no_cinema_date', 'no_digital_date', 'trailer_keys', 'providers', 'gone')) then
      raise exception 'media_watch_apply: an item has a key outside the list' using errcode = '22023';
    end if;
    v_type := case when jsonb_typeof(v_item -> 'media_type') = 'string' then v_item ->> 'media_type' end;
    if v_type is null or v_type not in ('movie', 'tv') then
      raise exception 'media_watch_apply: media_type is not movie or tv' using errcode = '22023';
    end if;
    v_tmdb := public.media_watch_int(v_item, 'tmdb_id', 1, 2147483647);
    if v_tmdb is null then
      raise exception 'media_watch_apply: tmdb_id is missing' using errcode = '22023';
    end if;
    -- "Not found" on TMDB: the item says only that (true; false or null is a snapshot).
    if v_item ? 'gone' and jsonb_typeof(v_item -> 'gone') not in ('boolean', 'null') then
      raise exception 'media_watch_apply: gone is not true or false' using errcode = '22023';
    end if;
    v_gone := coalesce((v_item -> 'gone') = 'true'::jsonb, false);
    if v_gone and exists (select 1 from jsonb_each(v_item) k
                           where k.key not in ('media_type', 'tmdb_id', 'gone') and jsonb_typeof(k.value) <> 'null') then
      raise exception 'media_watch_apply: a gone item carries a snapshot' using errcode = '22023';
    end if;
    v_status := null;
    if v_item ? 'tv_status' and jsonb_typeof(v_item -> 'tv_status') <> 'null' then
      v_status := case when jsonb_typeof(v_item -> 'tv_status') = 'string' then v_item ->> 'tv_status' end;
      if v_status is null or v_status not in ('Returning Series', 'Planned', 'In Production', 'Ended', 'Canceled', 'Pilot') then
        raise exception 'media_watch_apply: tv_status is not a TMDB show status' using errcode = '22023';
      end if;
    end if;
    v_count   := public.media_watch_int(v_item, 'season_count', 0, 500);
    v_nseason := public.media_watch_int(v_item, 'next_season', 0, 500);
    v_nep     := public.media_watch_int(v_item, 'next_episode', 0, 10000);
    v_nday    := public.media_watch_day(v_item, 'next_air_date');
    v_cinema  := public.media_watch_day(v_item, 'no_cinema_date');
    v_digital := public.media_watch_day(v_item, 'no_digital_date');
    -- The item carries the key at all (a `media-watch` deployed before 242 sends none): only then is the film's
    -- digital date compared, and its first comparison marked.
    v_has_dig := v_type = 'movie' and v_item ? 'no_digital_date';
    v_keys    := public.media_watch_list(v_item, 'trailer_keys', 'key');
    v_provs   := public.media_watch_list(v_item, 'providers', 'provider');
    -- A film has no seasons; a show has no cinema date.
    if v_type = 'movie' and (v_status is not null or v_count is not null or v_nseason is not null or v_nep is not null or v_nday is not null) then
      raise exception 'media_watch_apply: a film item has a show''s fields' using errcode = '22023';
    end if;
    if v_type = 'tv' and v_cinema is not null then
      raise exception 'media_watch_apply: a show item has a cinema date' using errcode = '22023';
    end if;
    if v_type = 'tv' and v_digital is not null then
      raise exception 'media_watch_apply: a show item has a digital date' using errcode = '22023';
    end if;

    -- ── The title must be the account's own (media_watch_targets' rule: its library, any status, or a bookmark): its
    --    name and poster come from there, cleaned ──
    select public.media_watch_title(x.title),
           case when x.poster_path ~ '^/[A-Za-z0-9_-]{1,100}\.(jpg|jpeg|png|webp)$' then x.poster_path end
      into v_title, v_poster
      from (
        select m.title, m.poster_path, 1 as pick
          from public.user_movie_entries e join public.movies m on m.id = e.movie_id
         where v_type = 'movie' and e.user_id = p_user and m.tmdb_id = v_tmdb
        union all
        select t.title, t.poster_path, 1
          from public.user_tv_entries e join public.tv_series t on t.id = e.tv_series_id
         where v_type = 'tv' and e.user_id = p_user and t.tmdb_id = v_tmdb
        union all
        select b.title, b.poster_path, 2
          from public.media_bookmarks b
         where v_type = 'movie' and b.user_id = p_user and b.tmdb_id = v_tmdb
      ) x
     order by x.pick
     limit 1;
    continue when not found;
    v_titles := v_titles + 1;

    -- ── "Not found": the mark only ──
    if v_gone then
      insert into public.media_title_state as s (user_id, media_type, tmdb_id, title, poster_path, checked_at, gone_at)
      values (p_user, v_type, v_tmdb, v_title, v_poster, null, now())
      on conflict (user_id, media_type, tmdb_id) do update set gone_at = now();
      continue;
    end if;

    -- ── The first snapshot is the baseline ──
    insert into public.media_title_state as s (user_id, media_type, tmdb_id, title, poster_path, tv_status, season_count,
                                               next_season, next_episode, next_air_date, no_cinema_date, no_digital_date,
                                               no_digital_out, no_digital_seen, trailer_keys, providers)
    -- A digital date that has already come is counted as out here: the baseline tells nothing.
    values (p_user, v_type, v_tmdb, v_title, v_poster, v_status, v_count, v_nseason, v_nep, v_nday, v_cinema, v_digital,
            case when v_digital <= v_today then v_digital end, v_has_dig, v_keys, v_provs)
    on conflict (user_id, media_type, tmdb_id) do nothing
    returning true into v_new;

    v_premiere := null;
    v_cin_news := false;
    v_out := null;
    v_prem_day := case when v_type = 'tv' and v_nep = 1 and v_nseason is not null and v_nday >= v_today then v_nday end;
    if v_new is null then
      select * into v_old from public.media_title_state s
       where s.user_id = p_user and s.media_type = v_type and s.tmdb_id = v_tmdb
         for update;
    end if;
    -- A row a "not found" made before any snapshot: this one is its baseline.
    if v_new is null and v_old.checked_at is null then
      update public.media_title_state s set
        title = v_title, poster_path = v_poster, tv_status = v_status, season_count = v_count, next_season = v_nseason,
        next_episode = v_nep, next_air_date = v_nday, no_cinema_date = v_cinema, no_digital_date = v_digital,
        no_digital_out = case when v_digital <= v_today then v_digital end, no_digital_seen = v_has_dig,
        trailer_keys = v_keys, providers = v_provs,
        checked_at = now(), gone_at = null, updated_at = now()
       where s.user_id = p_user and s.media_type = v_type and s.tmdb_id = v_tmdb;
      v_new := true;
    end if;
    if v_new is null then

      if v_type = 'tv' then
        -- A season's start day, new or moved.
        if v_prem_day is not null
           and (v_old.next_season is distinct from v_nseason or v_old.next_episode is distinct from 1
                or v_old.next_air_date is distinct from v_nday)
           and not public.media_watch_news_today(p_user, 'tv', v_tmdb, 'season_premiere')
           and not public.media_watch_known_day(p_user, 'tv', v_tmdb, 'season_premiere', v_nday, v_nseason) then
          insert into public.media_title_events (user_id, media_type, tmdb_id, kind, title, poster_path, season, air_date)
          values (p_user, 'tv', v_tmdb, 'season_premiere', v_title, v_poster, v_nseason, v_nday);
          v_events := v_events + 1;
          v_premiere := v_nseason;
        end if;
        -- A new season (greatest() skips nulls: an unknown number is no change).
        v_high_old := greatest(v_old.season_count, v_old.next_season);
        v_high_new := greatest(v_count, v_nseason);
        if v_high_old is not null and v_high_new is not null and v_high_new > v_high_old
           and v_premiere is distinct from v_high_new then
          insert into public.media_title_events (user_id, media_type, tmdb_id, kind, title, poster_path, season, air_date)
          values (p_user, 'tv', v_tmdb, 'season_announced', v_title, v_poster, v_high_new,
                  case when v_nseason = v_high_new and v_nday >= v_today then v_nday end);
          v_events := v_events + 1;
        end if;
      end if;

      -- A film's Norwegian cinema date, announced or moved.
      if v_type = 'movie' and v_cinema is not null and v_cinema >= v_today and v_cinema is distinct from v_old.no_cinema_date
         and not public.media_watch_news_today(p_user, 'movie', v_tmdb, 'cinema_date')
         and not public.media_watch_known_day(p_user, 'movie', v_tmdb, 'cinema_date', v_cinema, null) then
        insert into public.media_title_events (user_id, media_type, tmdb_id, kind, title, poster_path, air_date)
        values (p_user, 'movie', v_tmdb, 'cinema_date', v_title, v_poster, v_cinema);
        v_events := v_events + 1;
        v_cin_news := true;
      end if;

      -- A film's digital release in Norway (242).
      -- · A film followed before its digital date was read (no_digital_seen false): this comparison is its silent
      --   baseline (the lead's decision, 22.12.2026) — the date is stored, one already passed is counted as out,
      --   nothing is told. A date still ahead is told when its day comes.
      -- · Otherwise, for a film the owner has not watched yet (bookmarked, or in the library and neither Completed nor
      --   Dropped):
      --   ahead — the date appears or moves, to a day after today: cinema_date's pattern (once per title and Oslo day,
      --   never a day that was news within 7 days);
      --   it has come (today or before) — told once: only a date later than the one already counted as out
      --   (no_digital_out), and only when it came at most 30 days ago. The date is counted as out whether or not it
      --   was told (an older date, a watched film), so the same date is never told later and a date that flips back is
      --   not told again.
      -- · One unread notice per film (archived = read, 217; nothing is deleted): a new one archives the film's earlier
      --   ones — the "ahead" one when its day comes, the old date's when the date moves —, and a date that moves
      --   archives the notices it makes false even when no new one is made: an "ahead" one of another day, and an
      --   "out" one when the new date is still to come.
      if v_has_dig and not v_old.no_digital_seen then
        if v_digital <= v_today then v_out := v_digital; end if;
      elsif v_type = 'movie' and v_digital is not null then
        if v_digital is distinct from v_old.no_digital_date then
          update public.notifications n set read_at = now()
           where n.user_id = p_user and n.kind = 'digital_release' and n.link_kind = 'media_title_event' and n.read_at is null
             and exists (select 1 from public.media_title_events e
                          where e.id = n.link_id and e.user_id = p_user and e.media_type = 'movie' and e.tmdb_id = v_tmdb
                            and e.kind = 'digital_release' and e.air_date <> v_digital and (e.ahead or v_digital > v_today));
        end if;
        v_waits := exists (select 1 from public.media_bookmarks b where b.user_id = p_user and b.tmdb_id = v_tmdb)
                or exists (select 1 from public.user_movie_entries e join public.movies m on m.id = e.movie_id
                            where e.user_id = p_user and m.tmdb_id = v_tmdb and e.status not in ('completed', 'dropped'));
        v_dig_news := false;
        if v_digital > v_today then
          v_dig_news := v_waits and v_digital is distinct from v_old.no_digital_date
             and not public.media_watch_news_today(p_user, 'movie', v_tmdb, 'digital_release')
             and not public.media_watch_known_day(p_user, 'movie', v_tmdb, 'digital_release', v_digital, null);
        elsif v_old.no_digital_out is null or v_digital > v_old.no_digital_out then
          v_dig_news := v_waits and v_digital >= v_today - 30;
          v_out := v_digital;
        end if;
        if v_dig_news then
          update public.notifications n set read_at = now()
           where n.user_id = p_user and n.kind = 'digital_release' and n.link_kind = 'media_title_event' and n.read_at is null
             and exists (select 1 from public.media_title_events e
                          where e.id = n.link_id and e.user_id = p_user and e.media_type = 'movie' and e.tmdb_id = v_tmdb
                            and e.kind = 'digital_release');
          insert into public.media_title_events (user_id, media_type, tmdb_id, kind, title, poster_path, air_date, ahead)
          values (p_user, 'movie', v_tmdb, 'digital_release', v_title, v_poster, v_digital, v_digital > v_today);
          v_events := v_events + 1;
        end if;
      end if;

      -- A new trailer: one per title and run.
      if v_keys is not null and v_old.trailer_keys is not null then
        select k into v_x from unnest(v_keys) with ordinality as a(k, o) where not (k = any (v_old.trailer_keys)) order by o limit 1;
        if v_x is not null then
          insert into public.media_title_events (user_id, media_type, tmdb_id, kind, title, poster_path, video_key)
          values (p_user, v_type, v_tmdb, 'title_trailer', v_title, v_poster, v_x);
          v_events := v_events + 1;
        end if;
        v_x := null;
      end if;

      -- A streaming service in Norway not listed before (a list never known before is its baseline).
      if v_provs is not null and v_old.providers is not null then
        select coalesce(array_agg(p order by o), '{}') into v_fresh
          from (select p, o from unnest(v_provs) with ordinality as a(p, o) where not (p = any (v_old.providers)) order by o limit 3) f;
        foreach v_x in array v_fresh loop
          insert into public.media_title_events (user_id, media_type, tmdb_id, kind, title, poster_path, provider)
          values (p_user, v_type, v_tmdb, 'streaming_arrival', v_title, v_poster, v_x);
          v_events := v_events + 1;
        end loop;
        v_x := null;
      end if;

      -- The snapshot: a null field keeps the stored value; trailer keys gather (newest first, at most 50), so a key that
      -- drops out of TMDB's list and comes back is not news; the services are TMDB's list as it is now.
      update public.media_title_state s set
        title = v_title, poster_path = v_poster,
        tv_status = coalesce(v_status, s.tv_status), season_count = coalesce(v_count, s.season_count),
        next_season = coalesce(v_nseason, s.next_season), next_episode = coalesce(v_nep, s.next_episode),
        next_air_date = coalesce(v_nday, s.next_air_date), no_cinema_date = coalesce(v_cinema, s.no_cinema_date),
        no_digital_date = coalesce(v_digital, s.no_digital_date), no_digital_out = coalesce(v_out, s.no_digital_out),
        no_digital_seen = s.no_digital_seen or v_has_dig,
        trailer_keys = case when v_keys is null then s.trailer_keys else coalesce((
          select array_agg(k order by grp, o) from (
            select k, grp, o, row_number() over (order by grp, o) as n from (
              select k, 0 as grp, o from unnest(v_keys) with ordinality as a(k, o)
              union all
              select k, 1, o from unnest(coalesce(s.trailer_keys, '{}')) with ordinality as b(k, o) where not (k = any (v_keys))
            ) u
          ) w where w.n <= 50), '{}') end,
        providers = coalesce(v_provs, s.providers),
        checked_at = now(), gone_at = null, updated_at = now()
       where s.user_id = p_user and s.media_type = v_type and s.tmdb_id = v_tmdb;
    end if;

    -- ── Reminders follow the dates (122) ──
    if v_prem_day is not null then
      if v_premiere is not null then
        insert into public.media_release_reminders as r (user_id, media_type, tmdb_id, title, poster_path, release_date, offsets, sent_offsets)
        values (p_user, 'tv', v_tmdb, v_title, v_poster, v_prem_day, '{0}', '{}')
        on conflict (user_id, media_type, tmdb_id) do update
          set release_date = excluded.release_date, sent_offsets = '{}'
          where r.release_date is distinct from excluded.release_date;
      else
        update public.media_release_reminders r set release_date = v_prem_day,
               sent_offsets = case when public.media_watch_known_day(p_user, 'tv', v_tmdb, 'season_premiere', v_prem_day, v_nseason)
                                   then r.sent_offsets else '{}' end
         where r.user_id = p_user and r.media_type = 'tv' and r.tmdb_id = v_tmdb and r.release_date is distinct from v_prem_day;
      end if;
    end if;
    -- A cinema date that is news gives a film without a reminder one (owner: "Alert when the Norwegian cinema date is
    -- announced or moves, plus a reminder a set number of days before it"), with 122's default marks (a week before
    -- and on the day) and the account's own name and poster.
    if v_cin_news then
      insert into public.media_release_reminders as r (user_id, media_type, tmdb_id, title, poster_path, release_date, offsets, sent_offsets)
      values (p_user, 'movie', v_tmdb, v_title, v_poster, v_cinema, '{7,0}', '{}')
      on conflict (user_id, media_type, tmdb_id) do nothing;
    end if;
    if v_type = 'movie' and v_cinema is not null and v_cinema >= v_today then
      update public.media_release_reminders r set release_date = v_cinema,
             sent_offsets = case when public.media_watch_known_day(p_user, 'movie', v_tmdb, 'cinema_date', v_cinema, null)
                                 then r.sent_offsets else '{}' end
       where r.user_id = p_user and r.media_type = 'movie' and r.tmdb_id = v_tmdb and r.release_date is distinct from v_cinema;
    end if;
  end loop;

  -- TMDB answered (a stored snapshot or a "not found"): its unread "needs a working key" notice is archived.
  if v_titles > 0 then
    update public.notifications n set read_at = now()
     where n.user_id = p_user and n.kind = 'sign_in_failed' and n.service = 'tmdb' and n.read_at is null;
  end if;

  return jsonb_build_object('titles', v_titles, 'events', v_events);
end
$$;
revoke all on function public.media_watch_apply(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.media_watch_apply(uuid, jsonb) to service_role;

-- ── Assertions ───────────────────────────────────────────────────────────────

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'media_title_state'
                  and column_name = 'no_digital_date')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'media_title_state'
                     and column_name = 'no_digital_out') then
    raise exception 'Migration 242 assertion failed: media_title_state lacks the digital days';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'media_title_state'
                  and column_name = 'no_digital_seen' and is_nullable = 'NO')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'media_title_events'
                     and column_name = 'ahead') then
    raise exception 'Migration 242 assertion failed: the baseline mark or the event''s moment is missing';
  end if;
  if not exists (select 1 from pg_constraint where conname = 'notifications_shape'
                  and pg_get_constraintdef(oid) like '%digital_release%')
     or not exists (select 1 from pg_constraint where conname = 'media_title_events_shape'
                     and pg_get_constraintdef(oid) like '%digital_release%') then
    raise exception 'Migration 242 assertion failed: a shape lacks digital_release';
  end if;
  if public.notification_default_channel('digital_release') <> 'in_app' then
    raise exception 'Migration 242 assertion failed: the default channel of digital_release';
  end if;
  if has_function_privilege('authenticated', 'public.media_watch_apply(uuid, jsonb)', 'execute')
     or has_function_privilege('anon', 'public.media_watch_apply(uuid, jsonb)', 'execute') then
    raise exception 'Migration 242 assertion failed: the browser can call media_watch_apply';
  end if;
end $$;
