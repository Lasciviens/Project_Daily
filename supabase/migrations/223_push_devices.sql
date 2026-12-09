-- 223 · Push devices and two dose-notice fixes (owner, 09.12.2026: "Do a full check of notification center. It does not
-- work properly. One example as attached it sendes duplicate notification. Other is when I open the notification centre
-- it does not show unseen ones.. Some how they disappears."; on which devices get pushes: "Push only to mobile."; on a
-- list of devices in Settings: "Yes"; on missed dose notices: "Collapse them to one. And allow to uncollapse. Than
-- arhvive next day"). docs/features/notifications.md → "Devices".
--
-- Why the same push arrived three times: push-send posts each message to every row push_live_subscriptions returns;
-- rows were unique only by (user_id, endpoint), the app saved its current endpoint on every start and nothing removed
-- the same install's older endpoints, and a row stayed live while its login session existed.
--
-- A. One subscription per install. push_subscriptions.device_id: a uuid the app makes once per install (localStorage).
--    The app saves through push_subscription_save (SECURITY INVOKER: row security and the owner lock apply), which keeps
--    one row per install: the install's older rows go, and so do older rows saved by the same login session before
--    the install had an id (a login session belongs to one browser). The browser's own subscription data is checked
--    where it enters: the endpoint is one of the browser push services push-send accepts (exactly the host, no port),
--    the keys are base64url of a bounded length, the user agent is kept as printable text and cut.
-- B. Push only to mobile. device_kind ('mobile' | 'desktop') is the server's reading of the stored user agent, written
--    by the trigger on every write (no writer sets it): iPhone, iPod, iPad and an Android phone are mobile; an iPad that
--    asks for the desktop site reports a Mac's user agent, so a Mac user agent with a touch screen (touch_screen, the
--    browser's navigator.maxTouchPoints > 1) is an iPad; everything else is desktop. push_live_subscriptions returns
--    mobile rows only: a desktop row stays stored and gets no push.
-- C. The devices list (Settings → Notifications). push_devices(p_device_id) answers the caller's own rows with safe
--    fields only — id, kind, a short name built here from fixed words (never the user agent's text), when it was added
--    and last opened, whether it is this install and whether its login still holds — never the endpoint or the keys.
--    SECURITY DEFINER only because the login check reads auth.sessions; it checks the caller (auth.uid() and
--    is_app_user()) and reads only the caller's rows. A removal from the list sets removed_at (push_devices_remove):
--    the row gets no push and leaves the list, and the toast's Undo clears it (push_devices_restore) — so the keys never
--    travel to the browser for an Undo. A removed install that opens the app again is told so by the save
--    ('removed') and stops its own browser subscription; only turning notifications on there again brings it back.
--    The stamp trigger keeps a row's login session and last-opened time when only removed_at changes (the browser
--    removing a row is another device). push_subscription_forget: this install's rows go (turning off, signing out).
-- D. A repeat dose reminder re-opens its notice. notify_row() does nothing on an existing dedupe key, so a repeat
--    reminder for a dose whose notice the owner already opened came as a push while the bell showed nothing unread.
--    notify_supplement_due now makes that notice unread again (read_at and acted_at cleared) while the dose is still
--    open — not taken, not skipped, on its own Oslo day.
-- E. The next-day archive. The nightly job (212/217's notifications_daily) archives (read_at, never a delete) the unread
--    dose notices of a past Oslo day; one still waiting for its Morning or Weekly push stays until that push carried it.
--
-- Security (what an attacker controlling each input could do): a stolen browser session could already write its own
-- push_subscriptions rows (068's owner policy); through the new RPCs it can save, remove, restore or forget only its own
-- rows (auth.uid(), row security, the owner lock). device_kind decides delivery, not access: a forged "mobile" user agent
-- only makes the owner's own pushes go to a subscription the attacker could already register; the push still needs
-- push-send's VAPID key. The endpoint is checked against the browser push services here and again in push-send before
-- any POST. The list never returns the endpoint, the keys or the user agent; its name is fixed words. No new table; no
-- audit trigger on push_subscriptions (068: churny device bookkeeping, not the owner's typing). Not in app_undo_links:
-- nothing here names an outside copy. Ask AI has no tool that writes these rows.

do $$
begin
  if to_regclass('public.push_subscriptions') is null or to_regprocedure('public.push_subscriptions_stamp()') is null then
    raise exception 'Migration 223: push_subscriptions (068) and its stamp (140) are missing';
  end if;
end $$;

-- ── A/B. The columns ─────────────────────────────────────────────────────────

alter table public.push_subscriptions add column if not exists device_id    uuid;
alter table public.push_subscriptions add column if not exists touch_screen boolean not null default false;
alter table public.push_subscriptions add column if not exists device_kind  text;
alter table public.push_subscriptions add column if not exists removed_at   timestamptz;

create index if not exists push_subscriptions_user_device on public.push_subscriptions (user_id, device_id);

-- What kind of device a stored user agent names (B). Pure: the trigger and the backfill call it.
create or replace function public.push_device_kind(p_user_agent text, p_touch boolean)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_user_agent ~ '(iPhone|iPod|iPad)' then 'mobile'
    when p_user_agent ~ 'Android' and p_user_agent ~ 'Mobile' then 'mobile'
    -- iPadOS asks for the desktop site with a Mac's user agent; a Mac has no touch screen.
    when p_user_agent ~ 'Macintosh' and coalesce(p_touch, false) then 'mobile'
    else 'desktop'
  end
$$;
revoke all on function public.push_device_kind(text, boolean) from public, anon;
grant execute on function public.push_device_kind(text, boolean) to authenticated, service_role;

-- The short name the list shows (C): fixed words only, never the user agent's own text.
create or replace function public.push_device_name(p_user_agent text, p_touch boolean)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_user_agent ~ 'iPhone' then 'iPhone'
    when p_user_agent ~ 'iPad' or (p_user_agent ~ 'Macintosh' and coalesce(p_touch, false)) then 'iPad'
    when p_user_agent ~ 'iPod' then 'iPod'
    else
      case
        when p_user_agent ~ 'Android' and p_user_agent ~ 'Mobile' then 'Android phone'
        when p_user_agent ~ 'Android' then 'Android tablet'
        when p_user_agent ~ 'CrOS' then 'Chromebook'
        when p_user_agent ~ 'Macintosh' then 'Mac'
        when p_user_agent ~ 'Windows' then 'Windows PC'
        when p_user_agent ~ 'Linux' then 'Linux'
        else 'Unknown device'
      end
      || coalesce(' · ' || case
        when p_user_agent ~ 'Edg(A|iOS)?/' then 'Edge'
        when p_user_agent ~ 'OPR/' then 'Opera'
        when p_user_agent ~ 'SamsungBrowser/' then 'Samsung Internet'
        when p_user_agent ~ 'Firefox/' then 'Firefox'
        when p_user_agent ~ 'Chrome/' then 'Chrome'
        when p_user_agent ~ 'Safari/' then 'Safari'
      end, '')
  end
$$;
revoke all on function public.push_device_name(text, boolean) from public, anon, authenticated;
grant execute on function public.push_device_name(text, boolean) to service_role;

-- 140's stamp, plus the kind on every write (B) and the removal's exception (C).
create or replace function public.push_subscriptions_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.device_kind := public.push_device_kind(new.user_agent, new.touch_screen);
  -- A removal from Settings' list, or its Undo, is made by another device: the row keeps its own login and time.
  if tg_op = 'UPDATE' then
    if new.removed_at is distinct from old.removed_at then
      new.session_id := old.session_id;
      new.last_seen_at := old.last_seen_at;
      return new;
    end if;
  end if;
  -- Only a browser save carries a login session; anything else keeps the row's.
  if coalesce((select auth.jwt()) ->> 'role', '') = 'authenticated' then
    new.session_id := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
    new.last_seen_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists trg_push_subscriptions_stamp on public.push_subscriptions;
create trigger trg_push_subscriptions_stamp before insert or update on public.push_subscriptions
  for each row execute function public.push_subscriptions_stamp();

-- The rows stored so far get their kind (the trigger reads the stored user agent; no login is stamped here).
update public.push_subscriptions s set device_kind = public.push_device_kind(s.user_agent, s.touch_screen)
 where s.device_kind is distinct from public.push_device_kind(s.user_agent, s.touch_screen);
alter table public.push_subscriptions alter column device_kind set default 'desktop';
alter table public.push_subscriptions alter column device_kind set not null;
alter table public.push_subscriptions drop constraint if exists push_subscriptions_device_kind_check;
alter table public.push_subscriptions add constraint push_subscriptions_device_kind_check
  check (device_kind in ('mobile', 'desktop'));

-- ── Which rows still have their login (140's rule, shared by the push and the list) ──

-- The login still exists (and has not passed its not_after), or — for a row saved before 140 — the app opened on that
-- device within 60 days. Service role only; the two readers below are its callers.
create or replace function public.push_session_live(p_user uuid, p_session uuid, p_last_seen timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_session is not null then exists (
      select 1 from auth.sessions a
       where a.id = p_session and a.user_id = p_user and (a.not_after is null or a.not_after > now()))
    else coalesce(p_last_seen > now() - interval '60 days', false)
  end
$$;
revoke all on function public.push_session_live(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.push_session_live(uuid, uuid, timestamptz) to service_role;

-- push-send's read (140): now phones only, and never a row removed from the list (B, C). Same result columns.
create or replace function public.push_live_subscriptions(p_user uuid)
returns table (id uuid, endpoint text, p256dh text, auth text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.endpoint, s.p256dh, s.auth
    from public.push_subscriptions s
   where s.user_id = p_user
     and s.device_kind = 'mobile'
     and s.removed_at is null
     and public.push_session_live(s.user_id, s.session_id, s.last_seen_at)
$$;
revoke all on function public.push_live_subscriptions(uuid) from public, anon, authenticated;
grant execute on function public.push_live_subscriptions(uuid) to service_role;

-- ── A. The save ──────────────────────────────────────────────────────────────

-- This install's subscription, one row per install. p_turn_on: the owner turned notifications on here (a removal from
-- the list is over); without it (the app's start) a removed install is answered 'removed' and nothing is written.
-- Answers 'saved' or 'removed'.
create or replace function public.push_subscription_save(p_device_id uuid, p_endpoint text, p_p256dh text, p_auth text,
                                                         p_user_agent text default null, p_touch boolean default false,
                                                         p_turn_on boolean default false)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_session uuid := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
  v_ua      text;
begin
  if v_user is null then
    raise exception 'push_subscription_save: not signed in' using errcode = '28000';
  end if;
  if p_device_id is null then
    raise exception 'push_subscription_save: no device id' using errcode = '22023';
  end if;
  -- push-send's list of browser push services (isPushService), exactly: https, the host, then the path — no port, no
  -- user part. Anything else would never get a push.
  if p_endpoint is null or char_length(p_endpoint) > 1024 or p_endpoint !~ ('^https://('
       || '([a-z0-9-]+\.)+push\.apple\.com|fcm\.googleapis\.com|android\.googleapis\.com'
       || '|([a-z0-9-]+\.)+push\.services\.mozilla\.com|([a-z0-9-]+\.)+notify\.windows\.com'
       || ')/[!-~]*$') then
    raise exception 'push_subscription_save: not a browser push service' using errcode = '22023';
  end if;
  if p_p256dh is null or p_p256dh !~ '^[A-Za-z0-9_-]{40,200}={0,2}$'
     or p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{16,64}={0,2}$' then
    raise exception 'push_subscription_save: the subscription keys are not base64url' using errcode = '22023';
  end if;
  -- The browser's own words: printable, at most 512 characters. Only the kind and the list's fixed name are read from it.
  v_ua := nullif(left(regexp_replace(coalesce(p_user_agent, ''), '[[:cntrl:]]', '', 'g'), 512), '');

  if coalesce(p_turn_on, false) then
    delete from public.push_subscriptions s
     where s.user_id = v_user and s.removed_at is not null and (s.endpoint = p_endpoint or s.device_id = p_device_id);
  elsif exists (select 1 from public.push_subscriptions s
                 where s.user_id = v_user and s.removed_at is not null
                   and (s.endpoint = p_endpoint or s.device_id = p_device_id)) then
    return 'removed';
  end if;

  insert into public.push_subscriptions as s (user_id, device_id, endpoint, p256dh, auth, user_agent, touch_screen)
  values (v_user, p_device_id, p_endpoint, p_p256dh, p_auth, v_ua, coalesce(p_touch, false))
  on conflict (user_id, endpoint) do update
    set device_id = excluded.device_id, p256dh = excluded.p256dh, auth = excluded.auth,
        user_agent = excluded.user_agent, touch_screen = excluded.touch_screen;

  -- One row per install: this install's older endpoints go, and so do the older rows this login saved before the
  -- install had an id (a login session is one browser's).
  delete from public.push_subscriptions s
   where s.user_id = v_user and s.endpoint <> p_endpoint
     and (s.device_id = p_device_id or (s.device_id is null and v_session is not null and s.session_id = v_session));
  return 'saved';
end
$$;
revoke all on function public.push_subscription_save(uuid, text, text, text, text, boolean, boolean) from public, anon;
grant execute on function public.push_subscription_save(uuid, text, text, text, text, boolean, boolean) to authenticated;

-- This install's rows go (notifications turned off here, signing out, or a removal this install was told about).
create or replace function public.push_subscription_forget(p_device_id uuid, p_endpoint text)
returns integer
language sql
security invoker
set search_path = ''
as $$
  with gone as (
    delete from public.push_subscriptions s
     where s.user_id = (select auth.uid()) and (s.endpoint = p_endpoint or s.device_id = p_device_id)
    returning 1)
  select count(*)::integer from gone
$$;
revoke all on function public.push_subscription_forget(uuid, text) from public, anon;
grant execute on function public.push_subscription_forget(uuid, text) to authenticated;

-- ── C. The list, the removal and its Undo ────────────────────────────────────

create or replace function public.push_devices(p_device_id uuid default null)
returns table (id uuid, device_kind text, device_name text, created_at timestamptz, last_seen_at timestamptz,
               this_device boolean, signed_in boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.device_kind, public.push_device_name(s.user_agent, s.touch_screen), s.created_at, s.last_seen_at,
         coalesce(s.device_id = p_device_id, false),
         public.push_session_live(s.user_id, s.session_id, s.last_seen_at)
    from public.push_subscriptions s
   where s.user_id = (select auth.uid()) and (select public.is_app_user()) and s.removed_at is null
   order by coalesce(s.device_id = p_device_id, false) desc, s.last_seen_at desc, s.id
$$;
revoke all on function public.push_devices(uuid) from public, anon;
grant execute on function public.push_devices(uuid) to authenticated;

-- Removed from the list: no push, not listed; answers the ids it removed (none: they were gone already).
create or replace function public.push_devices_remove(p_ids uuid[])
returns uuid[]
language sql
security invoker
set search_path = ''
as $$
  with gone as (
    update public.push_subscriptions s set removed_at = now()
     where s.user_id = (select auth.uid()) and s.id = any (coalesce(p_ids, '{}')) and s.removed_at is null
    returning s.id)
  select coalesce(array_agg(gone.id), '{}') from gone
$$;
revoke all on function public.push_devices_remove(uuid[]) from public, anon;
grant execute on function public.push_devices_remove(uuid[]) to authenticated;

-- The removal's Undo; answers how many came back (none: the install forgot itself meanwhile).
create or replace function public.push_devices_restore(p_ids uuid[])
returns integer
language sql
security invoker
set search_path = ''
as $$
  with back as (
    update public.push_subscriptions s set removed_at = null
     where s.user_id = (select auth.uid()) and s.id = any (coalesce(p_ids, '{}')) and s.removed_at is not null
    returning 1)
  select count(*)::integer from back
$$;
revoke all on function public.push_devices_restore(uuid[]) from public, anon;
grant execute on function public.push_devices_restore(uuid[]) to authenticated;

comment on table public.push_subscriptions is
  '068/140/223: one Web Push subscription per install (device_id). device_kind is the trigger''s reading of the user agent; only mobile rows get pushes (owner, 09.12.2026: "Push only to mobile."). removed_at: removed from Settings'' list (no push; Undo clears it). The browser saves through push_subscription_save and lists through push_devices (never the endpoint or keys).';

-- ── D. A repeat dose reminder re-opens its notice ────────────────────────────

-- 217's producer; the one change is the re-open after notify_row (D).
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
  v_id      uuid;
begin
  if p_date is null or p_time is null
     or not exists (select 1 from public.supplement_schedules s where s.id = p_schedule and s.user_id = p_user) then
    return null;
  end if;
  v_channel := public.notification_channel(p_user, 'supplement_due');
  v_key := 'supplement_due:' || p_schedule::text || ':' || to_char(p_date, 'YYYY-MM-DD') || ':' || to_char(p_time, 'HH24MI');
  -- Called on its own: a condition's parts may be evaluated in any order, and this write must always happen.
  v_id := public.notify_row(p_user, 'supplement_due', 'supplement_schedule', p_schedule, null, p_date, v_key);
  -- A repeat reminder finds its notice there: while the dose is still open (not taken, not skipped — the settle
  -- triggers' own match — and on its Oslo day), the notice the owner already opened is unread again, so the push and
  -- the bell agree.
  if v_id is null
     and p_date >= (p_now at time zone 'Europe/Oslo')::date
     and not exists (select 1 from public.food_log_entries f
                      where f.user_id = p_user and f.supplement_schedule_id = p_schedule and f.date = p_date
                        and f.status = 'eaten' and to_char(f.dose_time, 'HH24MI') = to_char(p_time, 'HH24MI'))
     and not exists (select 1 from public.supplement_dose_state d
                      where d.user_id = p_user and d.schedule_id = p_schedule and d.dose_date = p_date
                        and d.skipped_at is not null and to_char(d.dose_time, 'HH24MI') = to_char(p_time, 'HH24MI')) then
    update public.notifications n set read_at = null, acted_at = null
     where n.user_id = p_user and n.dedupe_key = v_key and (n.read_at is not null or n.acted_at is not null);
  end if;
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

-- ── E. The next-day archive ──────────────────────────────────────────────────

-- 217's nightly job, unchanged but for its last step (E). Returns how many notices it made (the archive is not counted).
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
  -- 223: a missed dose's notice is archived the next day (owner, 09.12.2026: "Than arhvive next day") — read, never
  -- deleted. One its Morning or Weekly push has not carried yet (and still may: inside that push's window) waits for it.
  update public.notifications n set read_at = p_now
   where n.kind = 'supplement_due' and n.read_at is null and n.due_on < v_today
     and (n.pushed_at is not null
          or public.notification_channel(n.user_id, n.kind) not in ('push_morning', 'push_weekly')
          or n.created_at <= p_now - public.notification_push_window(public.notification_channel(n.user_id, n.kind)));
  return v_n;
end
$$;
revoke all on function public.notifications_daily(timestamptz) from public, anon, authenticated;
grant execute on function public.notifications_daily(timestamptz) to service_role;

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'push_subscriptions'
                  and column_name = 'device_kind' and is_nullable = 'NO') then
    raise exception 'Migration 223 assertion failed: push_subscriptions.device_kind is missing or nullable';
  end if;
  if has_function_privilege('authenticated', 'public.push_live_subscriptions(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.push_session_live(uuid, uuid, timestamptz)', 'execute') then
    raise exception 'Migration 223 assertion failed: the browser can read the live subscriptions';
  end if;
end $$;
