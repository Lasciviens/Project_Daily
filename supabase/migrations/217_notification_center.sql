-- 217 · The notification center: every push is a notification row first (owner, 03.12.2026: "Every single push,
-- notification, alert every single one of them has to go through notifications on the app. … Every thing goes through
-- notfications in the app and then settings decide what to be on the morning push, weekly report or immediate push.
-- Still, everything lives on notification! So I would always see my past notifications. 2 tabs; 1 is unreaded, one is
-- archive."; docs/features/notifications.md → "The push inventory").
--
-- 1. Eight kinds for the pushes that went out without a row before, each with a fixed shape, a default channel equal to
--    what the owner got before (so nothing he gets changes by default), and its producer here — server-only, as 212:
--    · release_reminder     122's release reminders (push-send's morning run calls notifications_release_due first;
--                           it marks sent_offsets as push-send did). Default: Now (its own push, as before).
--    · supplement_due       160's dose reminders (push-send's supplements run calls notify_supplement_due for each dose
--                           it claimed). Default: Now — the reminder's own push with its dose link; the row is stamped
--                           pushed then, so the notifications timer never sends it twice. Taking or skipping the dose
--                           archives the notice (two settle triggers).
--    · weekly_report_ready  196's weekly report push from `claude` (notify_weekly_report). Default: Now.
--    · weekly_report_failed the same push when the report failed. Default: Now. A ready report archives its failure.
--    · ai_rolled_back       204's learning rollback push from `claude` (notify_ai_rolled_back; the job is an
--                           allow-listed code kept in the dedupe key, shown as its name). Default: Now.
--    · wish_period_start    the morning push's "… starts today" line (the nightly job): one per period starting today
--                           (its name, and how many wishes), as the old line was. Default: Morning (a line in the
--                           morning push, as before).
--    · morning_summary      the morning push itself (068), and
--    · weekly_digest        Monday's digest push itself (212): push-send records each as it sends it (notify_delivery:
--                           one per Oslo day, its day as due_on, written read and pushed — the owner saw the push, so no
--                           daily badge; it has no channel to choose: notification_prefs refuses both). What the push
--                           said is kept in notification_deliveries (below), so a past morning stays readable.
-- 1b. notification_deliveries: what a morning push or a digest said, exactly as sent (its title, its lines, the notices a
--    digest carried), keyed by its notice. Written only by notify_delivery (service role); the browser reads its own.
--    The words are the server's own, cleaned in push-send (printable only, cut) and checked again here (no control,
--    format or bidi character; bounded lengths). Shown as plain text, never as a link. No audit trigger: server-written
--    bookkeeping, as notifications.
-- 1c. notification_morning_lines: which of the morning push's own lines the owner wants (tasks, next training,
--    supplements; owner: "settings decide what to be on the morning push"). No row = every line, as before. Audited.
-- 2. The archive is the read notices: Unread = read_at null, Archive = read_at set. One state, not two: every way a
--    notice is dealt with (opened, Read all, a fresh sign-in, a taken dose, a seen film) already sets read_at, and a
--    second "archived" flag would leave read-but-not-archived notices the owner never asked for.
-- 3. Nothing is deleted behind the owner's back: a removed follow event now archives its notice (before: deleted it).
--    No retention job (owner: "always see my past notifications"). The one delete left is 211's Undo of a plan tick,
--    which takes back the notice that tick made (it never happened).
-- 4. notification_feed gets p_archived (the Archive tab) and p_before_id (pages by created_at and id together, so two
--    notices made in the same instant are never skipped), and returns the thing's media type, a TMDB poster path checked
--    against an allow-list pattern (a path, never a URL; the screen builds the address) and a short extra (a dose's time
--    and amount, a wish period's count, a summary's first line); p_ids reads chosen notices (the ones a digest carried). One signature, as 214: the four-argument function is dropped and made again
--    with the same rights; the website before this sends neither and is answered by the defaults. notifications_claim
--    is made again the same way with the extra (a change of its result columns).
--
-- Security (what an attacker controlling each input could do): the browser still only reads its rows and sets read_at
-- and acted_at. Every producer is the service role's (revoked from anon and authenticated) and takes codes and ids
-- only; each checks the id is the account's own row and builds the dedupe key itself. media_release_reminders,
-- wish_items, supplement_schedules and food_log_entries are tables the browser writes: a forged row there can at most
-- name a thing in the owner's own bell (shown as text) — never a link: the address is fixed per kind in the registry,
-- and the only row values it carries are a day and the report's uuid, both typed columns checked again in the code.
-- The poster path is checked here (^/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$) and again on the screen, which adds it to
-- TMDB's fixed image host. The settle triggers only read the owner's own notices (SECURITY INVOKER, scoped to the
-- written row's user_id). Two new tables (1b, 1c), each with row level security and the owner lock; no audit trigger
-- on notifications or notification_deliveries (database-written bookkeeping, as 211); notification_morning_lines is
-- the owner's and audited. notify_delivery checks the push's words again (plain, bounded); the screen shows them as text.

-- ── 1. The kinds, their shapes, where each goes by default ───────────────────

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'shop_bought_draft', 'follow_new_title', 'follow_trailer', 'sign_in_expiring', 'sign_in_failed',
  'claude_key_expiring', 'claude_key_rejected', 'release_reminder', 'supplement_due', 'weekly_report_ready',
  'weekly_report_failed', 'ai_rolled_back', 'wish_period_start', 'morning_summary', 'weekly_digest'));
alter table public.notifications drop constraint if exists notifications_link_kind_check;
alter table public.notifications add constraint notifications_link_kind_check check (link_kind in (
  'shop_item', 'media_follow_event', 'media_release_reminder', 'supplement_schedule', 'ai_report', 'wish_item'));
alter table public.notifications drop constraint if exists notifications_shape;
-- coalesce: a CHECK passes on null, so a missing link or service must read as false, never as unknown.
alter table public.notifications add constraint notifications_shape check (coalesce(case kind
  when 'shop_bought_draft'    then link_kind = 'shop_item' and service is null and due_on is null
  when 'follow_new_title'     then link_kind = 'media_follow_event' and service is null and due_on is null
  when 'follow_trailer'       then link_kind = 'media_follow_event' and service is null and due_on is null
  when 'sign_in_expiring'     then link_kind is null and service = 'psn' and due_on is not null
  when 'sign_in_failed'       then link_kind is null and service in ('psn', 'trakt', 'strava', 'google', 'icloud') and due_on is null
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
  else false end, false));

-- The morning summary and the weekly digest are the pushes themselves: no channel to choose, so no pref row.
alter table public.notification_prefs drop constraint if exists notification_prefs_kind_check;
alter table public.notification_prefs add constraint notification_prefs_kind_check check (kind in (
  'shop_bought_draft', 'follow_new_title', 'follow_trailer', 'sign_in_expiring', 'sign_in_failed',
  'claude_key_expiring', 'claude_key_rejected', 'release_reminder', 'supplement_due', 'weekly_report_ready',
  'weekly_report_failed', 'ai_rolled_back', 'wish_period_start'));

comment on table public.notifications is
  '211/212/217: server-written notices — every push the app sends is one first (217). A kind + the thing by link kind and id, or a service code and a day; never a URL or free text. Written only by notify_row() (notify(), the triggers, the nightly job, notify_service_problem(), 217''s producers); the browser reads them and sets read_at (read = archived) and acted_at; pushed_at is push-send''s. Never deleted on a timer.';

-- The code registry's defaults (src/features/notifications/notificationKinds.ts; verify-db-notifications compares them).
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
    else 'in_app' end
$$;
revoke all on function public.notification_default_channel(text) from public, anon;
grant execute on function public.notification_default_channel(text) to authenticated, service_role;

-- ── 1b. What a morning push or a digest said, and 1c. the morning push's lines ─

create table if not exists public.notification_deliveries (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  notice_id  uuid not null references public.notifications(id) on delete cascade,
  title      text not null check (char_length(title) between 1 and 120 and title ~ '\S'),
  lines      text[] not null default '{}' check (cardinality(lines) <= 12 and char_length(array_to_string(lines, '')) <= 3600),
  notice_ids uuid[] not null default '{}' check (cardinality(notice_ids) <= 50),
  created_at timestamptz not null default now(),
  constraint notification_deliveries_once unique (notice_id)
);
alter table public.notification_deliveries enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notification_deliveries' and policyname = 'notification_deliveries_read_own') then
    create policy notification_deliveries_read_own on public.notification_deliveries for select to authenticated
      using ((select auth.uid()) = user_id);
  end if;
end $$;
create index if not exists notification_deliveries_user on public.notification_deliveries (user_id, notice_id);
revoke all on public.notification_deliveries from anon, authenticated;
grant select on public.notification_deliveries to authenticated;
grant select, insert, update, delete on public.notification_deliveries to service_role;
comment on table public.notification_deliveries is
  '217: what a morning push or a weekly digest said, exactly as sent (title, lines, the notices a digest carried), keyed by its notice. Written only by notify_delivery (service role); the browser reads its own. Plain text, never a link.';

create table if not exists public.notification_morning_lines (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tasks       boolean not null default true,
  training    boolean not null default true,
  supplements boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint notification_morning_lines_once unique (user_id)
);
alter table public.notification_morning_lines enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notification_morning_lines' and policyname = 'notification_morning_lines_own') then
    create policy notification_morning_lines_own on public.notification_morning_lines for all to authenticated
      using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
  end if;
end $$;
revoke all on public.notification_morning_lines from anon, authenticated;
grant select, insert, update, delete on public.notification_morning_lines to authenticated;
grant select, insert, update, delete on public.notification_morning_lines to service_role;
comment on table public.notification_morning_lines is
  '217: which of the morning push''s own lines the owner wants (today''s tasks, the next training, supplements not taken). No row = all of them, as before.';
drop trigger if exists trg_notification_morning_lines_updated_at on public.notification_morning_lines;
create trigger trg_notification_morning_lines_updated_at before update on public.notification_morning_lines
  for each row execute function public.update_updated_at();
drop trigger if exists trg_audit on public.notification_morning_lines;
create trigger trg_audit after insert or update or delete on public.notification_morning_lines
  for each row execute function public.log_audit();

-- ── The thing's name ─────────────────────────────────────────────────────────

-- The thing's name (its own table, its own user's row; null when it is gone). A report has no name (its week is the
-- notice's day).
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
  end
$$;
revoke all on function public.notification_subject(uuid, text, uuid) from public, anon;
grant execute on function public.notification_subject(uuid, text, uuid) to authenticated, service_role;

-- A wish period's group (the old morning line's): its own name without a leading emoji, else its dates.
create or replace function public.wish_period_key(p_label text, p_start date, p_end date)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(nullif(lower(btrim(regexp_replace(coalesce(p_label, ''), '^[^[:alnum:]]+', ''))), ''),
                  'range:' || coalesce(to_char(p_start, 'YYYY-MM-DD'), '') || ':' || coalesce(to_char(p_end, 'YYYY-MM-DD'), 'open'))
$$;
revoke all on function public.wish_period_key(text, date, date) from public, anon;
grant execute on function public.wish_period_key(text, date, date) to authenticated, service_role;

-- What a notice names: the thing's name; a learning rollback's job (an allow-listed code the producer put in the dedupe
-- key, `ai_rolled_back:<job>:<day>`, spaces for underscores); a wish period's own name, else its dates.
create or replace function public.notification_label(p_user uuid, p_kind text, p_link_kind text, p_link_id uuid, p_dedupe text)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when p_kind = 'ai_rolled_back' and split_part(p_dedupe, ':', 2) ~ '^[a-z_]{1,40}$'
      then replace(split_part(p_dedupe, ':', 2), '_', ' ')
    when p_kind = 'ai_rolled_back' then null
    when p_kind = 'wish_period_start' then (
      select coalesce(nullif(btrim(regexp_replace(coalesce(w.period_label, ''), '^[^[:alnum:]]+', '')), ''),
                      'A new period (' || to_char(w.period_start, 'DD.MM.YYYY')
                        || coalesce(' – ' || to_char(w.period_end, 'DD.MM.YYYY'), '') || ')')
        from public.wish_items w where w.id = p_link_id and w.user_id = p_user)
    else public.notification_subject(p_user, p_link_kind, p_link_id) end
$$;
revoke all on function public.notification_label(uuid, text, text, uuid, text) from public, anon;
grant execute on function public.notification_label(uuid, text, text, uuid, text) to authenticated, service_role;

-- A notice's short extra, from server data and the dedupe key the producer built: a dose's time and amount ("08:00 ·
-- 5 g"), a wish period's count ("3 things on your list"; none when nothing of it is left on the list), a morning
-- summary's or a digest's first line as it was sent (its delivery record, the caller's own by row level security).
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
  end
$$;
revoke all on function public.notification_extra(uuid, text, uuid, text) from public, anon;
grant execute on function public.notification_extra(uuid, text, uuid, text) to authenticated, service_role;

-- ── 4. The feed: Unread or Archive, with a poster ────────────────────────────

-- The bell's, the page's and Shop's read: the caller's own notices, newest first, with the thing's name; `p_kinds`
-- (null: every kind) narrows them; `p_unread_only` is the Unread tab, `p_archived` the Archive tab (read ones). A film
-- or show also gives its TMDB id, its media type and its poster path when that path has the shape TMDB gives (never a
-- URL). SECURITY INVOKER: row level security decides what it reads (the name lookups too).
drop function if exists public.notification_feed(integer, timestamptz, boolean, text[]);
drop function if exists public.notification_feed(integer, timestamptz, boolean, text[], boolean, uuid);
drop function if exists public.notification_feed(integer, timestamptz, boolean, text[], boolean, uuid, uuid[]);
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

-- The archive's reads (newest read ones first) beside 212's unread index.
create index if not exists notifications_user_read on public.notifications (user_id, created_at desc) where read_at is not null;

-- push-send's claim, as 212's but for what it hands the push: the name (notification_label: a rollback's job, a wish
-- period's name) and the extra (a wish period's count). A change of result columns: dropped and made again, same rights.
drop function if exists public.notifications_claim(uuid, text, timestamptz);
create or replace function public.notifications_claim(p_user uuid, p_channel text, p_now timestamptz)
returns table (id uuid, kind text, link_kind text, link_id uuid, service text, due_on date, created_at timestamptz,
               subject text, extra text)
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
         public.notification_extra(s.user_id, s.kind, s.link_id, s.dedupe_key)
    from stamped s order by s.created_at;
end
$$;
revoke all on function public.notifications_claim(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.notifications_claim(uuid, text, timestamptz) to service_role;

-- ── 1. The producers (the service role's) ────────────────────────────────────

-- Release reminders (122): the morning run asks first, so the morning push and the Now push can carry them. One notice
-- per reminder and day it is due: the nearest chosen mark (30, 7, 1 or 0 days before) not sent yet, never a burst — the
-- rule of reminderRules.dueReminder, which push-send carried before. Every passed mark is written to sent_offsets.
-- Days are Oslo's. Returns how many reminders became notices.
create or replace function public.notifications_release_due(p_user uuid, p_now timestamptz default now())
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_today date := (p_now at time zone 'Europe/Oslo')::date;
  v_n     integer := 0;
  v_left  integer;
  v_marks integer[];
  r       record;
begin
  for r in
    select x.id, x.release_date, x.offsets, x.sent_offsets
      from public.media_release_reminders x
     where x.user_id = p_user and x.release_date between v_today and v_today + 31
     order by x.release_date, x.id
     limit 200
       for update
  loop
    v_left := r.release_date - v_today;
    select coalesce(array_agg(o order by o), '{}') into v_marks
      from unnest(r.offsets) o where v_left <= o and not (o = any (r.sent_offsets));
    continue when cardinality(v_marks) = 0;
    perform public.notify_row(p_user, 'release_reminder', 'media_release_reminder', r.id, null, r.release_date,
      'release_reminder:' || r.id::text || ':' || to_char(r.release_date, 'YYYY-MM-DD') || ':' || v_marks[1]);
    update public.media_release_reminders x
       set sent_offsets = (select array_agg(distinct o order by o) from unnest(x.sent_offsets || v_marks) o)
     where x.id = r.id and x.user_id = p_user;
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$$;
revoke all on function public.notifications_release_due(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.notifications_release_due(uuid, timestamptz) to service_role;

-- A dose reminder (160): push-send's supplements run calls this for each dose it claimed and pushes only the doses whose
-- channel is Now (the reminder's own push: its words, its dose link, renotify). One notice per dose (schedule, day,
-- time); a repeat reminder finds it there. Answers the channel, or null when the schedule is not the account's.
create or replace function public.notify_supplement_due(p_user uuid, p_schedule uuid, p_date date, p_time time,
                                                        p_now timestamptz default now())
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_channel text;
  v_key     text;
begin
  if p_date is null or p_time is null
     or not exists (select 1 from public.supplement_schedules s where s.id = p_schedule and s.user_id = p_user) then
    return null;
  end if;
  v_channel := public.notification_channel(p_user, 'supplement_due');
  v_key := 'supplement_due:' || p_schedule::text || ':' || to_char(p_date, 'YYYY-MM-DD') || ':' || to_char(p_time, 'HH24MI');
  perform public.notify_row(p_user, 'supplement_due', 'supplement_schedule', p_schedule, null, p_date, v_key);
  -- Now is the reminder's own push, sent by the caller at once: stamped here, so the notifications timer never sends it
  -- a second time. Morning or Weekly: left for those runs; In app: no push.
  if v_channel = 'push_now' then
    update public.notifications n set pushed_at = p_now where n.user_id = p_user and n.dedupe_key = v_key;
  end if;
  return v_channel;
end
$$;
revoke all on function public.notify_supplement_due(uuid, uuid, date, time, timestamptz) from public, anon, authenticated;
grant execute on function public.notify_supplement_due(uuid, uuid, date, time, timestamptz) to service_role;

-- A dose taken (its diary line) or skipped archives its notice. SECURITY INVOKER: the browser may set read_at on its own
-- notices, the phone's gateway is the service role; scoped to the written row's user.
create or replace function public.supplement_taken_settle()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.supplement_schedule_id is null or new.dose_time is null or new.status is distinct from 'eaten' then return null; end if;
  update public.notifications n set read_at = now()
   where n.user_id = new.user_id and n.kind = 'supplement_due' and n.read_at is null
     and n.dedupe_key = 'supplement_due:' || new.supplement_schedule_id::text || ':' || to_char(new.date, 'YYYY-MM-DD')
                        || ':' || to_char(new.dose_time, 'HH24MI');
  return null;
end
$$;
revoke all on function public.supplement_taken_settle() from public, anon, authenticated;
drop trigger if exists trg_food_log_supplement_settle on public.food_log_entries;
create trigger trg_food_log_supplement_settle
  after insert or update of status, supplement_schedule_id, dose_time on public.food_log_entries
  for each row execute function public.supplement_taken_settle();

create or replace function public.supplement_skipped_settle()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.skipped_at is null then return null; end if;
  update public.notifications n set read_at = now()
   where n.user_id = new.user_id and n.kind = 'supplement_due' and n.read_at is null
     and n.dedupe_key = 'supplement_due:' || new.schedule_id::text || ':' || to_char(new.dose_date, 'YYYY-MM-DD')
                        || ':' || to_char(new.dose_time, 'HH24MI');
  return null;
end
$$;
revoke all on function public.supplement_skipped_settle() from public, anon, authenticated;
drop trigger if exists trg_supplement_dose_skip_settle on public.supplement_dose_state;
create trigger trg_supplement_dose_skip_settle
  after insert or update of skipped_at on public.supplement_dose_state
  for each row execute function public.supplement_skipped_settle();

-- The weekly report (196): `claude` calls this when a scheduled report is done (ready or failed) and the push window is
-- open, instead of pushing. The kind follows the report's own status; a ready report archives its failure notice.
create or replace function public.notify_weekly_report(p_user uuid, p_report uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
  v_week   date;
  v_kind   text;
begin
  select a.status, a.week_start into v_status, v_week from public.ai_reports a where a.id = p_report and a.user_id = p_user;
  v_kind := case v_status when 'ready' then 'weekly_report_ready' when 'failed' then 'weekly_report_failed' end;
  if v_kind is null then return null; end if;
  if v_kind = 'weekly_report_ready' then
    update public.notifications n set read_at = now()
     where n.user_id = p_user and n.kind = 'weekly_report_failed' and n.link_id = p_report and n.read_at is null;
  end if;
  return public.notify_row(p_user, v_kind, 'ai_report', p_report, null, v_week, v_kind || ':' || p_report::text);
end
$$;
revoke all on function public.notify_weekly_report(uuid, uuid) from public, anon, authenticated;
grant execute on function public.notify_weekly_report(uuid, uuid) to service_role;

-- A learned change rolled back by itself (204): `claude` calls this instead of pushing. The job is an allow-listed code
-- (204's own pattern); one notice per job and Oslo day.
create or replace function public.notify_ai_rolled_back(p_user uuid, p_job text, p_now timestamptz default now())
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_job is null or p_job !~ '^[a-z_]{1,40}$' then
    raise exception 'notify_ai_rolled_back: unknown job' using errcode = '22023';
  end if;
  return public.notify_row(p_user, 'ai_rolled_back', null, null, null, null,
    'ai_rolled_back:' || p_job || ':' || to_char((p_now at time zone 'Europe/Oslo')::date, 'YYYY-MM-DD'));
end
$$;
revoke all on function public.notify_ai_rolled_back(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.notify_ai_rolled_back(uuid, text, timestamptz) to service_role;

-- The morning push and Monday's digest themselves (owner, 03.12.2026: "everything lives on notification! So I would always
-- see my past notifications"): push-send calls this as it sends the push, with what the push says. One notice per Oslo day
-- (the dedupe key holds the day), written read and pushed (the owner saw the push: no daily badge, and no timer sends
-- it again), and its words kept in notification_deliveries, checked again here. Answers the notice's id (null on a
-- second call the same day: the first one stays).
create or replace function public.notify_delivery(p_user uuid, p_kind text, p_title text, p_lines text[],
                                                  p_notices uuid[] default '{}', p_now timestamptz default now())
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_day date := (p_now at time zone 'Europe/Oslo')::date;
  v_bad text := '[[:cntrl:]\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]';
  v_id  uuid;
begin
  if p_kind is null or p_kind not in ('morning_summary', 'weekly_digest') then
    raise exception 'notify_delivery: unknown kind' using errcode = '22023';
  end if;
  if p_title is null or char_length(p_title) not between 1 and 120 or p_title ~ v_bad
     or p_lines is null or cardinality(p_lines) > 12
     or exists (select 1 from unnest(p_lines) l where l is null or char_length(l) not between 1 and 300 or l ~ v_bad)
     or cardinality(coalesce(p_notices, '{}')) > 50 then
    raise exception 'notify_delivery: the push''s words are not plain, bounded text' using errcode = '22023';
  end if;
  v_id := public.notify_row(p_user, p_kind, null, null, null, v_day, p_kind || ':' || to_char(v_day, 'YYYY-MM-DD'));
  if v_id is null then return null; end if;
  update public.notifications n set read_at = p_now, pushed_at = p_now where n.id = v_id and n.user_id = p_user;
  insert into public.notification_deliveries (user_id, notice_id, title, lines, notice_ids)
  values (p_user, v_id, p_title, p_lines,
          (select coalesce(array_agg(n.id order by n.created_at), '{}') from public.notifications n
            where n.user_id = p_user and n.id = any (coalesce(p_notices, '{}'))));
  return v_id;
end
$$;
revoke all on function public.notify_delivery(uuid, text, text, text[], uuid[], timestamptz) from public, anon, authenticated;
grant execute on function public.notify_delivery(uuid, text, text, text[], uuid[], timestamptz) to service_role;

-- The nightly job (212), now also a wish's period starting today (the morning push's line before: once, on the day
-- period_start lands, for a wish still an idea or planned). 212's two loops are unchanged.
create or replace function public.notifications_daily(p_now timestamptz default now())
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
    select t.user_id, (t.npsso_expires_at at time zone 'Europe/Oslo')::date as due
      from public.psn_tokens t
     where t.npsso_expires_at is not null
       and public.expiry_mark(((t.npsso_expires_at at time zone 'Europe/Oslo')::date - v_today)) is not null
  loop
    if public.notify_row(r.user_id, 'sign_in_expiring', null, null, 'psn', r.due,
         'sign_in_expiring:psn:' || to_char(r.due, 'YYYY-MM-DD') || ':' || public.expiry_mark(r.due - v_today)) is not null then
      v_n := v_n + 1;
    end if;
  end loop;
  for r in
    select x.user_id, x.ends_on as due
      from public.integration_expiry x
     where x.service = 'anthropic' and public.expiry_mark(x.ends_on - v_today) is not null
  loop
    if public.notify_row(r.user_id, 'claude_key_expiring', null, null, 'anthropic', r.due,
         'claude_key_expiring:' || to_char(r.due, 'YYYY-MM-DD') || ':' || public.expiry_mark(r.due - v_today)) is not null then
      v_n := v_n + 1;
    end if;
  end loop;
  -- One per period, as the old line ("This winter starts today — 3 things on your list"): wishes sharing a period's name
  -- (or, unnamed, its dates) are one notice, linked to the group's first wish; the dedupe key holds a hash of the group.
  for r in
    select w.user_id, (array_agg(w.id order by w.created_at, w.id))[1] as first_id, min(w.period_start) as start,
           public.wish_period_key(min(w.period_label), w.period_start, min(w.period_end)) as grp
      from public.wish_items w
     where w.period_start = v_today and w.status in ('idea', 'planned')
     group by w.user_id, w.period_start, public.wish_period_key(w.period_label, w.period_start, w.period_end)
  loop
    if public.notify_row(r.user_id, 'wish_period_start', 'wish_item', r.first_id, null, r.start,
         'wish_period_start:' || to_char(r.start, 'YYYY-MM-DD') || ':' || substr(md5(r.grp), 1, 16)) is not null then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end
$$;
revoke all on function public.notifications_daily(timestamptz) from public, anon, authenticated;
grant execute on function public.notifications_daily(timestamptz) to service_role;

-- ── 3. A removed follow event archives its notice (before: deleted it) ───────

-- SECURITY INVOKER (guardian, 03.12.2026): the writer may set read_at on its own notices (the browser has the column
-- grant and row security; the server bypasses it), so no extra rights are needed.
create or replace function public.media_follow_events_unnotify()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.notifications n set read_at = now()
   where n.user_id = old.user_id and n.link_kind = 'media_follow_event' and n.link_id = old.id and n.read_at is null;
  return null;
end
$$;
revoke all on function public.media_follow_events_unnotify() from public, anon, authenticated;

select public.owner_lock_apply('public.notification_deliveries');
select public.owner_lock_apply('public.notification_morning_lines');

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'notifications_shape'
                  and pg_get_constraintdef(oid) like '%wish_period_start%') then
    raise exception 'Migration 217 assertion failed: the notifications shape lacks the new kinds';
  end if;
  if to_regprocedure('public.notification_feed(integer, timestamptz, boolean, text[], boolean, uuid, uuid[])') is null
     or to_regprocedure('public.notification_feed(integer, timestamptz, boolean, text[])') is not null then
    raise exception 'Migration 217 assertion failed: notification_feed should have one signature (seven arguments)';
  end if;
end $$;
