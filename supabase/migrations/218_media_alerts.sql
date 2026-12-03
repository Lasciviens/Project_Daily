-- 218 · Media alerts (owner, 03.12.2026: "TV series and movies on my app do not notify me when there is a new trailer,
-- tickets out for sale etc.. Tv series that are completed are just completed but when there is a new season coming I
-- would never know.. The app should find it somehow and notify me!"; docs/features/media-alerts.md).
--
-- 1. media_title_state: the last TMDB snapshot per account and title (a show's status, its season count, the next
--    episode and its day, a film's Norwegian cinema date, the trailer keys and the streaming services in Norway).
--    Written only by media_watch_apply (the daily `media-watch` function, the service role); the browser reads its own.
-- 2. media_title_events: what changed, one row per piece of news — the notices' link rows, as 119's media_follow_events.
--    Written only by media_watch_apply; the browser reads its own and may set seen_at, nothing else. Five kinds:
--    season_announced, season_premiere, title_trailer, cinema_date, streaming_arrival. A trigger makes each one a notice
--    (link kind media_title_event); a removed event archives its notice (217's rule); seen_at and the notice's read_at
--    follow each other (212's one "read" for film news).
-- 3. media_bookmarks: a mark on a film that is not out yet, so the weekly report lists it under "Coming up" and the
--    daily check watches it (owner: "a small thing like a bookmark on the movies that are upcoming or not released yet
--    so it adds to batch api weekly report"). Not Wishlist: its own table, the browser's under row level security.
-- 4. Two service-role functions: media_watch_targets (every library title, Dropped included — owner: "Every show and
--    film in your library: Watching, Completed, Wishlist/Upcoming, Paused. Dropped ones are included." — plus bookmarked
--    films) and media_watch_apply (compares a batch of snapshots with the stored one, writes events, notices and state
--    in one transaction). The first snapshot of a title is a baseline and makes no notice; a null field is never a
--    change; dedupe keys are built here.
-- 5. Release reminders (122) follow the dates: a season premiere (a new one or a moved one) puts the show's reminder on
--    its start day — made with "on the day" when there is none —, and an existing film reminder follows the Norwegian
--    cinema date. A title gets no new reminder for anything else (owner: no reminder unless he made one).
-- 6. A daily pg_cron job calls `media-watch` with the cron secret from Vault (212's pattern).
--
-- Security (AGENTS.md → the warning; what an attacker controlling each input could do):
-- · p_items is input even though our function sends it (TMDB's answers pass through it): every item is an object with
--   allow-listed keys; the type and TMDB id, the status, the numbers, the days, the trailer keys and the service names are
--   each an allow-list, a range or a pattern; anything else refuses the whole call (22023). Nothing in it becomes a URL,
--   a path or the target of a write with outside credentials: a trailer key and a service name are shown as text, and the
--   screen builds a trailer's address on its fixed host from a checked key.
-- · The title and poster of an event come from the account's own library or bookmark (browser-written, so cleaned here:
--   control characters out, at most 300 characters; a poster only with TMDB's path shape), never from p_items. An item
--   for a title not in the account's library or bookmarks is skipped.
-- · The browser can't call either function, write the state or the events (no grant, no policy), or change an event but
--   its seen_at. The notice trigger acts only on the server's inserts (an allow-list of roles, 212's rule).
-- · Both functions are SECURITY INVOKER (the service role's rights); every query names p_user. Ask AI has no tool that
--   reaches these tables.
-- Audit: media_bookmarks is the owner's (audited, a single id, so Activity's Undo works). media_title_state and
-- media_title_events are server-written bookkeeping (as 211's notifications): no audit trigger.

-- ── 1. The snapshot ──────────────────────────────────────────────────────────

-- A list of trailer keys or streaming services as stored and as a batch sends it: at most 50, each with its pattern
-- (a key: YouTube's or Vimeo's id shape; a service: a name of letters — Latin-1 letters too, so æ, ø and å stay —,
-- digits and a few signs, 1 to 60 characters). The table checks use it as the last-line guard.
create or replace function public.media_watch_list_ok(p_list text[], p_kind text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_list is null or (
    cardinality(p_list) <= 50
    and array_position(p_list, null) is null
    and not exists (
      select 1 from unnest(p_list) x
       where case p_kind
               when 'key' then x !~ '^[A-Za-z0-9_-]{4,32}$'
               when 'provider' then x !~ '^[0-9A-Za-zÀ-ÖØ-öø-ÿ]([0-9A-Za-zÀ-ÖØ-öø-ÿ .:+&''!()-]{0,58}[0-9A-Za-zÀ-ÖØ-öø-ÿ+!)])?$'
               else true end))
$$;
revoke all on function public.media_watch_list_ok(text[], text) from public, anon;
grant execute on function public.media_watch_list_ok(text[], text) to authenticated, service_role;

create table if not exists public.media_title_state (
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  media_type     text not null check (media_type in ('movie', 'tv')),
  tmdb_id        integer not null check (tmdb_id > 0),
  title          text not null check (char_length(title) <= 300 and title ~ '\S'),
  poster_path    text check (poster_path ~ '^/[A-Za-z0-9_-]{1,100}\.(jpg|jpeg|png|webp)$'),
  tv_status      text check (tv_status in ('Returning Series', 'Planned', 'In Production', 'Ended', 'Canceled', 'Pilot')),
  season_count   integer check (season_count between 0 and 500),
  next_season    integer check (next_season between 0 and 500),
  next_episode   integer check (next_episode between 0 and 10000),
  next_air_date  date check (next_air_date between date '1900-01-01' and date '2100-12-31'),
  no_cinema_date date check (no_cinema_date between date '1900-01-01' and date '2100-12-31'),
  -- null = never known (that field's first value is its baseline); '{}' = TMDB lists none.
  trailer_keys   text[] check (public.media_watch_list_ok(trailer_keys, 'key')),
  providers      text[] check (public.media_watch_list_ok(providers, 'provider')),
  -- When a snapshot was last applied; null = never (a title TMDB answered "not found" for before its first snapshot).
  checked_at     timestamptz default now(),
  -- When TMDB last answered "not found" (404) for it; a snapshot clears it. The daily check skips it for 30 days.
  gone_at        timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  primary key (user_id, media_type, tmdb_id)
);
alter table public.media_title_state enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'media_title_state' and policyname = 'media_title_state_read_own') then
    create policy media_title_state_read_own on public.media_title_state for select to authenticated
      using ((select auth.uid()) = user_id);
  end if;
end $$;
create index if not exists media_title_state_checked on public.media_title_state (user_id, checked_at);
revoke all on public.media_title_state from anon, authenticated;
grant select on public.media_title_state to authenticated;
grant select, insert, update, delete on public.media_title_state to service_role;
comment on table public.media_title_state is
  '218: the last TMDB snapshot per account and title (show status, seasons, next episode, Norwegian cinema date, trailer keys, streaming services in Norway). Written only by media_watch_apply (service role); the browser reads its own. A null field is unknown, never a change.';

-- ── 2. What changed ──────────────────────────────────────────────────────────

create table if not exists public.media_title_events (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  media_type  text not null check (media_type in ('movie', 'tv')),
  tmdb_id     integer not null check (tmdb_id > 0),
  kind        text not null check (kind in ('season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival')),
  title       text not null check (char_length(title) <= 300 and title ~ '\S'),
  poster_path text check (poster_path ~ '^/[A-Za-z0-9_-]{1,100}\.(jpg|jpeg|png|webp)$'),
  season      integer check (season between 0 and 500),
  air_date    date check (air_date between date '1900-01-01' and date '2100-12-31'),
  provider    text check (provider is null or public.media_watch_list_ok(array[provider], 'provider')),
  video_key   text check (video_key is null or public.media_watch_list_ok(array[video_key], 'key')),
  created_at  timestamptz not null default now(),
  seen_at     timestamptz,
  -- Each kind has one shape (coalesce: a CHECK passes on null, so a missing part must read as false).
  constraint media_title_events_shape check (coalesce(case kind
    when 'season_announced'  then media_type = 'tv' and season is not null and provider is null and video_key is null
    when 'season_premiere'   then media_type = 'tv' and season is not null and air_date is not null and provider is null and video_key is null
    when 'title_trailer'     then video_key is not null and season is null and air_date is null and provider is null
    when 'cinema_date'       then media_type = 'movie' and air_date is not null and season is null and provider is null and video_key is null
    when 'streaming_arrival' then provider is not null and season is null and air_date is null and video_key is null
    else false end, false))
);
alter table public.media_title_events enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'media_title_events' and policyname = 'media_title_events_read_own') then
    create policy media_title_events_read_own on public.media_title_events for select to authenticated
      using ((select auth.uid()) = user_id);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'media_title_events' and policyname = 'media_title_events_seen_own') then
    create policy media_title_events_seen_own on public.media_title_events for update to authenticated
      using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
  end if;
end $$;
create index if not exists media_title_events_user on public.media_title_events (user_id, created_at desc);
create index if not exists media_title_events_title on public.media_title_events (user_id, media_type, tmdb_id);
revoke all on public.media_title_events from anon, authenticated;
grant select on public.media_title_events to authenticated;
grant update (seen_at) on public.media_title_events to authenticated;
grant select, insert, update, delete on public.media_title_events to service_role;
comment on table public.media_title_events is
  '218: news about a library or bookmarked title (a season announced, a season''s start day, a trailer, a Norwegian cinema date, a streaming service in Norway) — the link rows of their notices. Written only by media_watch_apply (service role); the browser reads its own and sets seen_at.';

-- ── 3. The bookmark ──────────────────────────────────────────────────────────

create table if not exists public.media_bookmarks (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tmdb_id     integer not null check (tmdb_id > 0),
  title       text not null check (char_length(title) <= 300 and title ~ '\S'),
  poster_path text check (poster_path ~ '^/[A-Za-z0-9_-]{1,100}\.(jpg|jpeg|png|webp)$'),
  created_at  timestamptz not null default now(),
  constraint media_bookmarks_once unique (user_id, tmdb_id)
);
alter table public.media_bookmarks enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'media_bookmarks' and policyname = 'media_bookmarks_own') then
    create policy media_bookmarks_own on public.media_bookmarks for all to authenticated
      using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
  end if;
end $$;
create index if not exists media_bookmarks_user on public.media_bookmarks (user_id, created_at desc);
revoke all on public.media_bookmarks from anon, authenticated;
grant select, insert, update, delete on public.media_bookmarks to authenticated;
grant select, insert, update, delete on public.media_bookmarks to service_role;
comment on table public.media_bookmarks is
  '218: films the owner bookmarked (not out yet): the daily check watches them and the weekly report lists them under Coming up. Films only; not Wishlist.';
drop trigger if exists trg_audit on public.media_bookmarks;
create trigger trg_audit after insert or update or delete on public.media_bookmarks
  for each row execute function public.log_audit();

-- ── 4. The notices: five kinds, their shapes and defaults ────────────────────

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'shop_bought_draft', 'follow_new_title', 'follow_trailer', 'sign_in_expiring', 'sign_in_failed',
  'claude_key_expiring', 'claude_key_rejected', 'release_reminder', 'supplement_due', 'weekly_report_ready',
  'weekly_report_failed', 'ai_rolled_back', 'wish_period_start', 'morning_summary', 'weekly_digest',
  'season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival'));
alter table public.notifications drop constraint if exists notifications_link_kind_check;
alter table public.notifications add constraint notifications_link_kind_check check (link_kind in (
  'shop_item', 'media_follow_event', 'media_release_reminder', 'supplement_schedule', 'ai_report', 'wish_item',
  'media_title_event'));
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
  else false end, false));

-- TMDB joins the services a sign-in can fail for (nothing silently fails): media-watch calls
-- notify_service_problem(user, 'tmdb') when TMDB refuses or lacks the server's read token; the next media_watch_apply
-- that stores anything settles it. 214's two functions again, with 'tmdb' in each allow-list.
alter table public.notifications drop constraint if exists notifications_service_check;
alter table public.notifications add constraint notifications_service_check check (service in (
  'psn', 'trakt', 'strava', 'google', 'icloud', 'anthropic', 'tmdb'));

create or replace function public.notify_service_problem(p_user uuid, p_service text)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_kind text;
begin
  if p_service not in ('psn', 'trakt', 'strava', 'google', 'icloud', 'anthropic', 'tmdb') then
    raise exception 'notify_service_problem: unknown service' using errcode = '22023';
  end if;
  v_kind := case p_service when 'anthropic' then 'claude_key_rejected' else 'sign_in_failed' end;
  if exists (select 1 from public.notifications n
              where n.user_id = p_user and n.kind = v_kind and n.service = p_service and n.read_at is null) then
    return null;
  end if;
  return public.notify_row(p_user, v_kind, null, null, p_service, null,
    v_kind || ':' || p_service || ':' || to_char((now() at time zone 'Europe/Oslo')::date, 'YYYY-MM-DD'));
end
$$;
revoke all on function public.notify_service_problem(uuid, text) from public, anon, authenticated;
grant execute on function public.notify_service_problem(uuid, text) to service_role;

create or replace function public.notify_service_settle(p_user uuid, p_service text)
returns integer
language sql
security invoker
set search_path = ''
as $$
  with settled as (
    update public.notifications n set read_at = now()
     where n.user_id = p_user and n.read_at is null
       and p_service in ('psn', 'trakt', 'strava', 'google', 'icloud', 'anthropic', 'tmdb') and n.service = p_service
       and n.kind = case p_service when 'anthropic' then 'claude_key_rejected' else 'sign_in_failed' end
    returning 1)
  select count(*)::integer from settled
$$;
revoke all on function public.notify_service_settle(uuid, text) from public, anon, authenticated;
grant execute on function public.notify_service_settle(uuid, text) to service_role;

alter table public.notification_prefs drop constraint if exists notification_prefs_kind_check;
alter table public.notification_prefs add constraint notification_prefs_kind_check check (kind in (
  'shop_bought_draft', 'follow_new_title', 'follow_trailer', 'sign_in_expiring', 'sign_in_failed',
  'claude_key_expiring', 'claude_key_rejected', 'release_reminder', 'supplement_due', 'weekly_report_ready',
  'weekly_report_failed', 'ai_rolled_back', 'wish_period_start',
  'season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival'));

-- The code registry's defaults (src/features/notifications/notificationKinds.ts; verify-db-media-alerts compares them).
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
    else 'in_app' end
$$;
revoke all on function public.notification_default_channel(text) from public, anon;
grant execute on function public.notification_default_channel(text) to authenticated, service_role;

-- The thing's name (its own table, its own user's row; null when it is gone): 217's, plus a title event's title.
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
  end
$$;
revoke all on function public.notification_subject(uuid, text, uuid) from public, anon;
grant execute on function public.notification_subject(uuid, text, uuid) to authenticated, service_role;

-- A notice's short extra (217's), plus a season's number ("Season 3") and a streaming service's name — both from the
-- event the server wrote, both checked by its table.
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
  end
$$;
revoke all on function public.notification_extra(uuid, text, uuid, text) from public, anon;
grant execute on function public.notification_extra(uuid, text, uuid, text) to authenticated, service_role;

-- 217's feed, the same signature and columns (create or replace), with a title event's TMDB id, media type and poster.
create or replace function public.notification_feed(p_limit integer default 30, p_before timestamptz default null,
                                                    p_unread_only boolean default false, p_kinds text[] default null,
                                                    p_archived boolean default false, p_before_id uuid default null,
                                                    p_ids uuid[] default null)
returns table (id uuid, kind text, link_kind text, link_id uuid, service text, due_on date, created_at timestamptz,
               read_at timestamptz, acted_at timestamptz, subject text, subject_tmdb integer, subject_media text,
               subject_poster text, subject_extra text)
language sql
stable
security invoker
set search_path = ''
as $$
  select n.id, n.kind, n.link_kind, n.link_id, n.service, n.due_on, n.created_at, n.read_at, n.acted_at,
         public.notification_label(n.user_id, n.kind, n.link_kind, n.link_id, n.dedupe_key),
         m.tmdb_id, m.media_type,
         case when m.poster_path ~ '^/[A-Za-z0-9_-]{1,100}\.(jpg|jpeg|png|webp)$' then m.poster_path end,
         public.notification_extra(n.user_id, n.kind, n.link_id, n.dedupe_key)
    from public.notifications n
    left join lateral (
      select e.tmdb_id, 'movie'::text as media_type, e.poster_path
        from public.media_follow_events e
       where n.link_kind = 'media_follow_event' and e.id = n.link_id and e.user_id = n.user_id
      union all
      select r.tmdb_id, r.media_type, r.poster_path
        from public.media_release_reminders r
       where n.link_kind = 'media_release_reminder' and r.id = n.link_id and r.user_id = n.user_id
      union all
      select t.tmdb_id, t.media_type, t.poster_path
        from public.media_title_events t
       where n.link_kind = 'media_title_event' and t.id = n.link_id and t.user_id = n.user_id
      limit 1
    ) m on true
   where n.user_id = (select auth.uid())
     and (p_before is null
          or (p_before_id is null and n.created_at < p_before)
          or (p_before_id is not null and (n.created_at, n.id) < (p_before, p_before_id)))
     and (not coalesce(p_unread_only, false) or n.read_at is null)
     and (not coalesce(p_archived, false) or n.read_at is not null)
     and (p_kinds is null or n.kind = any (p_kinds))
     and (p_ids is null or n.id = any (p_ids))
   order by n.created_at desc, n.id desc
   limit least(greatest(coalesce(p_limit, 30), 1), 200)
$$;
revoke all on function public.notification_feed(integer, timestamptz, boolean, text[], boolean, uuid, uuid[]) from public, anon;
grant execute on function public.notification_feed(integer, timestamptz, boolean, text[], boolean, uuid, uuid[]) to authenticated, service_role;

-- push-send's claim (217's), now also with the title's TMDB id and media type, so a push about a title opens its popup
-- (noticeRoute builds /media?tmdb=…&type=… from the two typed values and checks them again). A change of result
-- columns: dropped and made again, same rights.
drop function if exists public.notifications_claim(uuid, text, timestamptz);
create or replace function public.notifications_claim(p_user uuid, p_channel text, p_now timestamptz)
returns table (id uuid, kind text, link_kind text, link_id uuid, service text, due_on date, created_at timestamptz,
               subject text, extra text, subject_tmdb integer, subject_media text)
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_channel not in ('push_now', 'push_morning', 'push_weekly') then
    raise exception 'notifications_claim: unknown channel' using errcode = '22023';
  end if;
  return query
  with due as (
    select n.id from public.notifications n
     where n.user_id = p_user and n.read_at is null and n.pushed_at is null
       and n.created_at > p_now - public.notification_push_window(p_channel) and n.created_at <= p_now
       and public.notification_channel(n.user_id, n.kind) = p_channel
     order by n.created_at
     limit 50
     for update skip locked
  ), stamped as (
    update public.notifications n set pushed_at = p_now
      from due where n.id = due.id and n.user_id = p_user
    returning n.id, n.kind, n.link_kind, n.link_id, n.service, n.due_on, n.created_at, n.user_id, n.dedupe_key
  )
  select s.id, s.kind, s.link_kind, s.link_id, s.service, s.due_on, s.created_at,
         public.notification_label(s.user_id, s.kind, s.link_kind, s.link_id, s.dedupe_key),
         public.notification_extra(s.user_id, s.kind, s.link_id, s.dedupe_key),
         t.tmdb_id, t.media_type
    from stamped s
    left join public.media_title_events t on s.link_kind = 'media_title_event' and t.id = s.link_id and t.user_id = s.user_id
   order by s.created_at;
end
$$;
revoke all on function public.notifications_claim(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.notifications_claim(uuid, text, timestamptz) to service_role;

-- ── 2b. An event becomes a notice; a removed one archives it; one "read" ─────

-- Only an event the server wrote becomes a notice (212's allow-list of the server's roles; the browser has no insert
-- right on the table either). SECURITY INVOKER, so current_user is the writer; notify_row is the service role's.
create or replace function public.media_title_events_notify()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user not in ('service_role', 'postgres', 'supabase_admin') then return null; end if;
  perform public.notify_row(new.user_id, new.kind, 'media_title_event', new.id, null,
                            case when new.kind in ('season_announced', 'season_premiere', 'cinema_date') then new.air_date end,
                            new.kind || ':' || new.id::text);
  return null;
end
$$;
revoke all on function public.media_title_events_notify() from public, anon, authenticated;
drop trigger if exists trg_media_title_events_notify on public.media_title_events;
create trigger trg_media_title_events_notify
  after insert on public.media_title_events
  for each row execute function public.media_title_events_notify();

-- A removed event archives its notice (217: nothing is deleted behind the owner's back). SECURITY INVOKER: only the
-- server (or an account's own deletion) removes events.
create or replace function public.media_title_events_unnotify()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.notifications n set read_at = now()
   where n.user_id = old.user_id and n.link_kind = 'media_title_event' and n.link_id = old.id and n.read_at is null;
  return null;
end
$$;
revoke all on function public.media_title_events_unnotify() from public, anon, authenticated;
drop trigger if exists trg_media_title_events_unnotify on public.media_title_events;
create trigger trg_media_title_events_unnotify
  after delete on public.media_title_events
  for each row execute function public.media_title_events_unnotify();

-- One "read" (212's rule for film news): an event marked seen archives its notice. SECURITY INVOKER: the browser may set
-- read_at on its own notices; the query names the event's own user.
create or replace function public.media_title_events_seen()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.seen_at is not null and old.seen_at is null then
    update public.notifications n set read_at = new.seen_at
     where n.user_id = new.user_id and n.link_kind = 'media_title_event' and n.link_id = new.id and n.read_at is null;
  end if;
  return null;
end
$$;
revoke all on function public.media_title_events_seen() from public, anon, authenticated;
drop trigger if exists trg_media_title_events_seen on public.media_title_events;
create trigger trg_media_title_events_seen
  after update of seen_at on public.media_title_events
  for each row execute function public.media_title_events_seen();

-- …and a notice read (or opened) marks its event seen; made unread again, the event is new again. SECURITY INVOKER: the
-- browser may set seen_at on its own events (column grant + policy); it touches only the one event the notice links to,
-- and only the notice's own user's.
create or replace function public.notifications_title_seen()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.link_kind is distinct from 'media_title_event' or new.link_id is null then return null; end if;
  if new.read_at is not null and old.read_at is null then
    update public.media_title_events e set seen_at = new.read_at
     where e.id = new.link_id and e.user_id = new.user_id and e.seen_at is null;
  elsif new.read_at is null and old.read_at is not null then
    update public.media_title_events e set seen_at = null
     where e.id = new.link_id and e.user_id = new.user_id and e.seen_at is not null;
  end if;
  return null;
end
$$;
revoke all on function public.notifications_title_seen() from public, anon, authenticated;
drop trigger if exists trg_notifications_title_seen on public.notifications;
create trigger trg_notifications_title_seen
  after update of read_at on public.notifications
  for each row execute function public.notifications_title_seen();

-- ── 4. What the daily check watches, and what it found ───────────────────────

-- A name as stored with a title event: zero-width and bidi format characters (U+200B–U+200F, U+202A–U+202E,
-- U+2066–U+2069, U+FEFF) go, control characters become spaces, at most 300 characters, never blank.
create or replace function public.media_watch_title(p_title text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(nullif(left(btrim(regexp_replace(
           regexp_replace(coalesce(p_title, ''), '[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]', '', 'g'),
           '[[:cntrl:]]+', ' ', 'g')), 300), ''), 'Untitled')
$$;
revoke all on function public.media_watch_title(text) from public, anon, authenticated;
grant execute on function public.media_watch_title(text) to service_role;

-- Every title the account's daily check watches: each film and show in the library whatever its status (Dropped
-- included), and each bookmarked film — but a title TMDB answered "not found" for within the last 30 days. The name and
-- poster are the library's (else the bookmark's), cleaned.
create or replace function public.media_watch_targets(p_user uuid)
returns table (media_type text, tmdb_id integer, title text, poster_path text)
language sql
stable
security invoker
set search_path = ''
as $$
  select distinct on (x.media_type, x.tmdb_id)
         x.media_type, x.tmdb_id, public.media_watch_title(x.title),
         case when x.poster_path ~ '^/[A-Za-z0-9_-]{1,100}\.(jpg|jpeg|png|webp)$' then x.poster_path end
    from (
      select 'movie'::text as media_type, m.tmdb_id, m.title, m.poster_path, 1 as pick
        from public.user_movie_entries e join public.movies m on m.id = e.movie_id
       where e.user_id = p_user
      union all
      select 'tv'::text, t.tmdb_id, t.title, t.poster_path, 1
        from public.user_tv_entries e join public.tv_series t on t.id = e.tv_series_id
       where e.user_id = p_user
      union all
      select 'movie'::text, b.tmdb_id, b.title, b.poster_path, 2
        from public.media_bookmarks b
       where b.user_id = p_user
    ) x
   where p_user is not null and x.tmdb_id > 0
     -- A title TMDB answered "not found" for within 30 days waits (media_watch_apply's `gone`).
     and not exists (select 1 from public.media_title_state g
                      where g.user_id = p_user and g.media_type = x.media_type and g.tmdb_id = x.tmdb_id
                        and g.gone_at > now() - interval '30 days')
   order by x.media_type, x.tmdb_id, x.pick
$$;
revoke all on function public.media_watch_targets(uuid) from public, anon, authenticated;
grant execute on function public.media_watch_targets(uuid) to service_role;

-- One whole number of an item, or null when the item leaves it out or sends null; anything else refuses the call.
create or replace function public.media_watch_int(p_item jsonb, p_key text, p_min integer, p_max integer)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
declare
  v jsonb := p_item -> p_key;
begin
  if v is null or jsonb_typeof(v) = 'null' then return null; end if;
  if jsonb_typeof(v) <> 'number' or v::text !~ '^-?[0-9]{1,10}$' or v::text::bigint not between p_min and p_max then
    raise exception 'media_watch_apply: % is not a whole number from % to %', p_key, p_min, p_max using errcode = '22023';
  end if;
  return v::text::integer;
end
$$;
revoke all on function public.media_watch_int(jsonb, text, integer, integer) from public, anon, authenticated;
grant execute on function public.media_watch_int(jsonb, text, integer, integer) to service_role;

-- One day of an item ("YYYY-MM-DD", a real day from 1900 to 2100), or null; anything else refuses the call.
create or replace function public.media_watch_day(p_item jsonb, p_key text)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  v jsonb := p_item -> p_key;
  d date;
begin
  if v is null or jsonb_typeof(v) = 'null' then return null; end if;
  if jsonb_typeof(v) <> 'string' or (v #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'media_watch_apply: % is not a day', p_key using errcode = '22023';
  end if;
  begin
    d := to_date(v #>> '{}', 'YYYY-MM-DD');
    if to_char(d, 'YYYY-MM-DD') <> (v #>> '{}') then raise exception 'not a day'; end if;
  exception when others then
    raise exception 'media_watch_apply: % is not a day', p_key using errcode = '22023';
  end;
  if d not between date '1900-01-01' and date '2100-12-31' then
    raise exception 'media_watch_apply: % is out of range', p_key using errcode = '22023';
  end if;
  return d;
end
$$;
revoke all on function public.media_watch_day(jsonb, text) from public, anon, authenticated;
grant execute on function public.media_watch_day(jsonb, text) to service_role;

-- One list of an item (trailer keys or streaming services: an array of strings, each with its pattern, at most 50,
-- duplicates once, first order kept), or null when left out; anything else refuses the call.
create or replace function public.media_watch_list(p_item jsonb, p_key text, p_kind text)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v   jsonb := p_item -> p_key;
  out text[];
begin
  if v is null or jsonb_typeof(v) = 'null' then return null; end if;
  if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) > 50
     or exists (select 1 from jsonb_array_elements(v) x where jsonb_typeof(x) <> 'string') then
    raise exception 'media_watch_apply: % is not a list of up to 50 texts', p_key using errcode = '22023';
  end if;
  select coalesce(array_agg(x order by first_at), '{}') into out
    from (select x, min(o) as first_at from jsonb_array_elements_text(v) with ordinality as a(x, o) group by x) d;
  if not public.media_watch_list_ok(out, p_kind) then
    raise exception 'media_watch_apply: % has a value of the wrong shape', p_key using errcode = '22023';
  end if;
  return out;
end
$$;
revoke all on function public.media_watch_list(jsonb, text, text) from public, anon, authenticated;
grant execute on function public.media_watch_list(jsonb, text, text) to service_role;

-- Was this day already news for the title (a season's start day or a cinema date) — an event of the kind with the same
-- day (and season) made before this transaction, within the last 7 days? A date TMDB flips back and forth (A → B → A)
-- is then news once per day it names, and a reminder's marks are not started again for it.
create or replace function public.media_watch_known_day(p_user uuid, p_type text, p_tmdb integer, p_kind text,
                                                        p_day date, p_season integer)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.media_title_events e
     where e.user_id = p_user and e.media_type = p_type and e.tmdb_id = p_tmdb and e.kind = p_kind
       and e.air_date = p_day and e.season is not distinct from p_season
       and e.created_at < now() and e.created_at > now() - interval '7 days')
$$;
revoke all on function public.media_watch_known_day(uuid, text, integer, text, date, integer) from public, anon, authenticated;
grant execute on function public.media_watch_known_day(uuid, text, integer, text, date, integer) to service_role;

-- Did the title already have news of this kind today (Oslo), before this transaction? At most one a day.
create or replace function public.media_watch_news_today(p_user uuid, p_type text, p_tmdb integer, p_kind text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.media_title_events e
     where e.user_id = p_user and e.media_type = p_type and e.tmdb_id = p_tmdb and e.kind = p_kind
       and e.created_at < now() and e.created_at > now() - interval '2 days'
       and (e.created_at at time zone 'Europe/Oslo')::date = (now() at time zone 'Europe/Oslo')::date)
$$;
revoke all on function public.media_watch_news_today(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.media_watch_news_today(uuid, text, integer, text) to service_role;

-- The daily check's answer for one account: a batch of TMDB snapshots (at most 200) compared with the stored ones.
-- Per title (each locked while it is compared, so two runs never both see the same change):
-- · the first snapshot is the baseline: stored, no news (an existing reminder still follows its date, below);
-- · a null field is unknown: never a change, and the stored value stays;
-- · season_announced  a show's highest season number (its season count or its next episode's season) grew — unless
--                     the same snapshot gives that season's start day, which says it all (season_premiere);
-- · season_premiere   the next episode is a season's first, with a day from today on, and the season or the day is new;
-- · title_trailer     a trailer key not seen before (one notice per title and run: the first new key in the batch's order);
-- · cinema_date       a film's Norwegian cinema date appears or moves, to a day from today on;
--   (season_premiere and cinema_date: at most one per title and Oslo day, and none for a day that was already news
--   within 7 days — a date TMDB flips back and forth is not news every day; the snapshot still follows it);
-- · streaming_arrival a service in Norway not listed before (each one, at most 3 per title and run); a list never known
--                     before (null) is its baseline.
-- Reminders (122): a season's start day puts the show's reminder on it (made "on the day" when the premiere is news
-- and there is none); a film's reminder follows its Norwegian cinema date (made with a week before and on the day when
-- the date is news and there is none). A moved reminder starts its marks again —
-- unless its new day was already news within 7 days (a flip back: its marks stay).
-- An item {media_type, tmdb_id, gone: true} (TMDB answered "not found") only sets gone_at — no notice, nothing else
-- (a title never snapshotted gets a row with no snapshot: its first real one is still its baseline); a snapshot clears it.
-- Days are Oslo's. Answers {titles, events}: titles stored (snapshots and "gone" marks) and events written.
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
                 'next_season', 'next_episode', 'next_air_date', 'no_cinema_date', 'trailer_keys', 'providers', 'gone')) then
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
    v_keys    := public.media_watch_list(v_item, 'trailer_keys', 'key');
    v_provs   := public.media_watch_list(v_item, 'providers', 'provider');
    -- A film has no seasons; a show has no cinema date.
    if v_type = 'movie' and (v_status is not null or v_count is not null or v_nseason is not null or v_nep is not null or v_nday is not null) then
      raise exception 'media_watch_apply: a film item has a show''s fields' using errcode = '22023';
    end if;
    if v_type = 'tv' and v_cinema is not null then
      raise exception 'media_watch_apply: a show item has a cinema date' using errcode = '22023';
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
                                               next_season, next_episode, next_air_date, no_cinema_date, trailer_keys, providers)
    values (p_user, v_type, v_tmdb, v_title, v_poster, v_status, v_count, v_nseason, v_nep, v_nday, v_cinema, v_keys, v_provs)
    on conflict (user_id, media_type, tmdb_id) do nothing
    returning true into v_new;

    v_premiere := null;
    v_cin_news := false;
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
        next_episode = v_nep, next_air_date = v_nday, no_cinema_date = v_cinema, trailer_keys = v_keys, providers = v_provs,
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

-- ── 6. The daily timer (pg_cron, UTC; the secret from Vault inside the job, 212's pattern) ──

-- 09:00 UTC (10:00 or 11:00 in Oslo): a Now notice it makes is pushed by day, never at night.
select cron.unschedule('lascis-media-watch')
 where exists (select 1 from cron.job where jobname = 'lascis-media-watch');
select cron.schedule('lascis-media-watch', '0 9 * * *', $cron$
  select net.http_post(
    url := 'https://hsaedwwqpcjizeozjbch.supabase.co/functions/v1/media-watch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'PUSH_CRON_SECRET'), '')
    ),
    body := jsonb_build_object('trigger', 'daily')
  );
$cron$);

-- ── The owner lock ───────────────────────────────────────────────────────────

select public.owner_lock_apply('public.media_title_state');
select public.owner_lock_apply('public.media_title_events');
select public.owner_lock_apply('public.media_bookmarks');

do $$
begin
  if to_regclass('public.media_title_state') is null or to_regclass('public.media_title_events') is null
     or to_regclass('public.media_bookmarks') is null then
    raise exception 'Migration 218 assertion failed: a media alerts table is missing';
  end if;
  if not exists (select 1 from pg_constraint where conname = 'notifications_shape'
                  and pg_get_constraintdef(oid) like '%streaming_arrival%') then
    raise exception 'Migration 218 assertion failed: the notifications shape lacks the media kinds';
  end if;
  if to_regprocedure('public.notification_feed(integer, timestamptz, boolean, text[], boolean, uuid, uuid[])') is null then
    raise exception 'Migration 218 assertion failed: notification_feed should keep its seven-argument signature';
  end if;
end $$;
