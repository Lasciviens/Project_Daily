-- 223 · Push devices and two dose-notice fixes (owner, 09.12.2026: "Do a full check of notification center. It does not
-- work properly. One example as attached it sendes duplicate notification. Other is when I open the notification centre
-- it does not show unseen ones.. Some how they disappears."; on which devices get pushes: "Push only to mobile."; a list
-- of the devices in Settings, with Remove, was the lead's proposal, which the owner accepted on 09.12.2026: "Yes
-- (Recommended)"; on missed dose notices: "Collapse them to one. And allow to uncollapse. Than arhvive next day").
-- docs/features/notifications.md → "Devices".
--
-- The likely cause of the duplicates (not confirmed on the live data): the owner's screenshot shows three identical
-- pushes, all stamped "now" — they arrived together, not as hourly repeats. push-send posts each message to every row
-- push_live_subscriptions returns; rows were unique only by (user_id, endpoint), the app saved its current endpoint on
-- every start and nothing removed the same install's older endpoints, and a row stayed live while its login existed —
-- so one phone could hold several live rows.
--
-- A. One subscription per install. push_subscriptions.device_id: a uuid the app makes once per install (localStorage).
--    The app saves through push_subscription_save, which keeps one row per install: the install's older rows go; so do
--    older rows saved by the same login before the install had an id (a login belongs to one browser), and rows saved
--    before 223 of the same kind of device ("iPhone", whatever their login or system version) unless removed — every
--    real install saves itself again on its next start. The browser's own subscription data is checked where it enters:
--    the endpoint is one of the browser push services push-send accepts (exactly the host, no port), the keys are
--    base64url of a bounded length, the user agent is kept as printable text and cut.
-- B. Push only to mobile. device_kind ('mobile' | 'desktop') is the server's reading of the stored user agent, written
--    by the trigger on every write (no writer sets it). Mobile is read as phones and tablets (the lead's reading of the
--    owner's "mobile", 09.12.2026): iPhone, iPod, iPad and every Android device; an iPad that asks for the desktop site
--    reports a Mac's user agent, so a Mac user agent with a touch screen (touch_screen, the browser's
--    navigator.maxTouchPoints > 1) is an iPad. Every computer is desktop. push_live_subscriptions returns mobile rows
--    only: a desktop row stays stored and gets no push. The app asks push_device_kind for its own kind, so a computer
--    shows that pushes go to mobile devices only instead of a switch that would never bring one.
-- C. The devices list (Settings → Notifications). push_devices(p_device_id) answers the caller's own rows with safe
--    fields only — id, kind, a short name built here from fixed words (never the user agent's text), when it was added
--    and last opened, whether it is this install and whether its login still holds — never the endpoint or the keys.
--    A removal from the list sets removed_at (push_devices_remove): the row gets no push and leaves the list, and the
--    toast's Undo clears it (push_devices_restore) — so the keys never travel to the browser for an Undo. A removed
--    install that opens the app again is told so by the save ('removed') and stops its own browser subscription; only
--    turning notifications on there again brings it back. The stamp trigger keeps a row's login session and
--    last-opened time when a write changes removed_at and nothing else (the device removing a row is another one); any
--    other write by a browser login is stamped with that login, so a row rewritten and flipped in one write follows the
--    writer's login and dies with it (guardian, 09.12.2026). push_subscription_forget: this install's rows go (turning
--    off, signing out).
-- D. A repeat reminder that really went out as a push re-opens its notice. notify_row() does nothing on an existing
--    dedupe key, so a repeat reminder for a dose whose notice the owner already opened came as a push while the bell
--    showed nothing unread. notify_supplement_reopen (push-send calls it after a dose push at least one device took)
--    makes that notice unread again (read_at and acted_at cleared) when the kind goes Now, the dose is still open — not
--    taken, not skipped — and it is the dose's own Oslo day. notify_supplement_due itself never re-opens; a dose taken
--    or skipped between push-send's claim and its call gets its notice archived and answers 'settled' (no push).
-- E. The next-day archive. notifications_tidy, a new daily job at 07:30 UTC — after the morning push — archives (read_at,
--    never a delete) the unread dose notices of a past Oslo day, so a Morning one goes the morning its push carried it.
--    Only dose notices: every other kind stays unread until opened. One still waiting for its push stays (a Weekly one
--    until Monday's digest carried it — a lead decision, 09.12.2026).
-- F. The browser loses its table rights on push_subscriptions (owner, 09.12.2026, asked "Remove it in this PR?" about
--    the browser's direct permission on the push table: "Yes, remove it (Recommended)"). Before, anon and authenticated
--    held select, insert, update and delete (Supabase's default of 068's time), so the browser and Ask AI's ask_database
--    (it runs as the caller) could read every row's endpoint and keys, and a direct write skipped every check above.
--    Now five functions are the browser's only way in: push_devices reads, and push_subscription_save,
--    push_subscription_forget, push_devices_remove and push_devices_restore write — each SECURITY DEFINER with
--    search_path '', refusing a call with no account (28000) or outside the owner lock (42501 — push_devices answers
--    nothing) and naming the caller's user_id in every statement. SECURITY DEFINER because the table is closed to the
--    browser (and push_devices reads auth.sessions). The service role keeps its rights (push-send reads and prunes).
--    A website still on the old build fails quietly: its start-up save and its sign-out delete ignore the refusal;
--    turning notifications on shows the refusal until it updates.
-- I. The tidy keeps push_subscriptions small (a lead decision, 09.12.2026): a row removed more than 30 days ago loses its
--    keys but keeps its address and install id (they answer a returning install "removed"; the tidy never deletes a
--    removed row — forgetting the install, or turning notifications on there, does); a row whose login has ended and
--    whose device has not opened the app for 30 days goes (never a live one). A removal's Undo works for an hour and
--    never on a row whose keys are gone.
--
-- Security (what an attacker controlling each input could do): a stolen browser session can no longer touch the table
-- (F); through the five functions it can save, list, remove, restore or forget only its own account's rows (auth.uid(),
-- the owner lock, user_id in every statement), and every save passes the checks of A. A row it saves is stamped with its
-- own login, so revoking that login ends the row's pushes. device_kind decides delivery, not access: a forged "mobile" user agent
-- only makes the owner's own pushes go to a subscription the attacker could already register; the push still needs
-- push-send's VAPID key. A forged user agent in a save can at most clear the owner's own pre-223 rows of that kind of
-- device (A), which each real install saves again on its next start — no more than its own Remove could do. The
-- endpoint is checked against the browser push services here and again in push-send before any POST. The list never returns the endpoint, the keys or the user agent; its name is fixed words. No new table; no
-- audit trigger on push_subscriptions (068: churny device bookkeeping, not the owner's typing). Not in app_undo_links:
-- nothing here names an outside copy. Ask AI's ask_database runs as the caller and is refused the table (42501, F); it
-- can read the device list through push_devices (safe fields only); its read-only transaction refuses the four
-- writers; the live list, the tidy and the dose functions are not granted to it.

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

-- What kind of device a stored user agent names (B). Pure: the trigger, the backfill and the app (which shows a computer
-- that pushes go to mobile devices only) call it.
create or replace function public.push_device_kind(p_user_agent text, p_touch boolean)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_user_agent ~ '(iPhone|iPod|iPad|Android)' then 'mobile'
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
  -- A removal from Settings' list, or its Undo, is made by another device: the row keeps its own login and time — only
  -- when the write changes removed_at and nothing else. A write that also rewrites the row (its address, its keys) is
  -- stamped below like any save, so the row follows the writer's login (guardian, 09.12.2026).
  if tg_op = 'UPDATE' then
    if new.removed_at is distinct from old.removed_at
       and (to_jsonb(new) - array['removed_at', 'session_id', 'last_seen_at', 'device_kind'])
         = (to_jsonb(old) - array['removed_at', 'session_id', 'last_seen_at', 'device_kind']) then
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

-- F. The browser's table rights go (the owner's answer, 09.12.2026: "Yes, remove it (Recommended)"); the service role
-- keeps what push-send uses. The five functions below are the browser's only way in.
revoke all on table public.push_subscriptions from anon, authenticated;
grant select, insert, update, delete on table public.push_subscriptions to service_role;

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

-- push-send's read (140): now mobile devices only, and never a row removed from the list (B, C). Same result columns.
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
     -- A last line: a row without its keys (a long-removed one the tidy cleared) never reaches a push.
     and s.p256dh <> '' and s.auth <> ''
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
security definer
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
  if not public.is_app_user() then
    raise exception 'push_subscription_save: not an app user' using errcode = '42501';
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
  -- One save per install at a time (p_device_id is never null here): two saves at once (the app's start and the switch)
  -- must not both keep a row. Each statement after the lock sees what the other one committed.
  perform pg_advisory_xact_lock(hashtext(v_user::text || ':' || p_device_id::text));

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

  -- One row per install: this install's older endpoints go, and so do the rows saved before the install had an id
  -- (before 223) that this login saved (a login session is one browser's) or that name the same kind of device
  -- ("iPhone", "Mac · Chrome"), whatever their login or system version: every real install saves itself again on its
  -- next start. Never a removed row without an install id — it carries its removal.
  delete from public.push_subscriptions s
   where s.user_id = v_user and s.endpoint <> p_endpoint
     and (s.device_id = p_device_id
          or (s.device_id is null and s.removed_at is null
              and ((v_session is not null and s.session_id = v_session)
                   or public.push_device_name(s.user_agent, s.touch_screen) = public.push_device_name(v_ua, coalesce(p_touch, false)))));
  return 'saved';
end
$$;
revoke all on function public.push_subscription_save(uuid, text, text, text, text, boolean, boolean) from public, anon;
grant execute on function public.push_subscription_save(uuid, text, text, text, text, boolean, boolean) to authenticated;

-- This install's rows go (notifications turned off here, signing out, or a removal this install was told about).
create or replace function public.push_subscription_forget(p_device_id uuid, p_endpoint text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_n    integer;
begin
  if v_user is null then
    raise exception 'push_subscription_forget: not signed in' using errcode = '28000';
  end if;
  if not public.is_app_user() then
    raise exception 'push_subscription_forget: not an app user' using errcode = '42501';
  end if;
  delete from public.push_subscriptions s
   where s.user_id = v_user and (s.endpoint = p_endpoint or s.device_id = p_device_id);
  get diagnostics v_n = row_count;
  return v_n;
end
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
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_ids  uuid[];
begin
  if v_user is null then
    raise exception 'push_devices_remove: not signed in' using errcode = '28000';
  end if;
  if not public.is_app_user() then
    raise exception 'push_devices_remove: not an app user' using errcode = '42501';
  end if;
  with gone as (
    update public.push_subscriptions s set removed_at = now()
     where s.user_id = v_user and s.id = any (coalesce(p_ids, '{}')) and s.removed_at is null
    returning s.id)
  select coalesce(array_agg(gone.id), '{}') into v_ids from gone;
  return v_ids;
end
$$;
revoke all on function public.push_devices_remove(uuid[]) from public, anon;
grant execute on function public.push_devices_remove(uuid[]) to authenticated;

-- The removal's Undo; answers how many came back (none: the install forgot itself meanwhile).
create or replace function public.push_devices_restore(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_n    integer;
begin
  if v_user is null then
    raise exception 'push_devices_restore: not signed in' using errcode = '28000';
  end if;
  if not public.is_app_user() then
    raise exception 'push_devices_restore: not an app user' using errcode = '42501';
  end if;
  update public.push_subscriptions s set removed_at = null
   where s.user_id = v_user and s.id = any (coalesce(p_ids, '{}')) and s.removed_at is not null
     -- The toast's Undo, not a revival: within the hour, and never a row whose keys the tidy cleared.
     and s.removed_at > now() - interval '1 hour' and s.p256dh <> '' and s.auth <> '';
  get diagnostics v_n = row_count;
  return v_n;
end
$$;
revoke all on function public.push_devices_restore(uuid[]) from public, anon;
grant execute on function public.push_devices_restore(uuid[]) to authenticated;

comment on table public.push_subscriptions is
  '068/140/223: one Web Push subscription per install (device_id). device_kind is the trigger''s reading of the user agent; only mobile rows get pushes (owner, 09.12.2026: "Push only to mobile."). removed_at: removed from Settings'' list (no push; Undo clears it). The browser has no table rights (owner, 09.12.2026): it saves, forgets, removes and restores through four checked functions and lists through push_devices (never the endpoint or keys).';

-- ── D. A dose's notice: settled when the dose already is; re-opened by a repeat push ──

-- Is the dose still open: not taken (its diary line, eaten) and not skipped — the settle triggers' own match (217).
create or replace function public.supplement_dose_open(p_user uuid, p_schedule uuid, p_date date, p_time time)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select not exists (select 1 from public.food_log_entries f
                      where f.user_id = p_user and f.supplement_schedule_id = p_schedule and f.date = p_date
                        and f.status = 'eaten' and to_char(f.dose_time, 'HH24MI') = to_char(p_time, 'HH24MI'))
     and not exists (select 1 from public.supplement_dose_state d
                      where d.user_id = p_user and d.schedule_id = p_schedule and d.dose_date = p_date
                        and d.skipped_at is not null and to_char(d.dose_time, 'HH24MI') = to_char(p_time, 'HH24MI'))
$$;
revoke all on function public.supplement_dose_open(uuid, uuid, date, time) from public, anon, authenticated;
grant execute on function public.supplement_dose_open(uuid, uuid, date, time) to service_role;

-- 217's producer. One change: a dose taken or skipped between push-send's claim and this call (its settle trigger ran
-- before the notice existed) gets its notice archived here and answers 'settled', so push-send pushes nothing for it
-- (it pushes only on 'push_now'). It never re-opens a notice (that is notify_supplement_reopen's, after a push went out).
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
  if not public.supplement_dose_open(p_user, p_schedule, p_date, p_time) then
    update public.notifications n set read_at = p_now
     where n.user_id = p_user and n.dedupe_key = v_key and n.read_at is null;
    return 'settled';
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

-- A repeat reminder that really went out as a push re-opens its notice: push-send calls this after a dose push at least
-- one device took. notify_row() does nothing on an existing dedupe key, so before this the push came while the bell
-- showed nothing unread. Only when the kind goes Now (the only channel whose reminder is a push), the dose is still open
-- and it is the dose's own Oslo day. Answers whether it re-opened.
create or replace function public.notify_supplement_reopen(p_user uuid, p_schedule uuid, p_date date, p_time time,
                                                           p_now timestamptz default now())
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_n integer;
begin
  if p_date is null or p_time is null
     or p_date <> (p_now at time zone 'Europe/Oslo')::date
     or public.notification_channel(p_user, 'supplement_due') <> 'push_now'
     or not public.supplement_dose_open(p_user, p_schedule, p_date, p_time) then
    return false;
  end if;
  update public.notifications n set read_at = null, acted_at = null
   where n.user_id = p_user and n.kind = 'supplement_due'
     and n.dedupe_key = 'supplement_due:' || p_schedule::text || ':' || to_char(p_date, 'YYYY-MM-DD') || ':' || to_char(p_time, 'HH24MI')
     and (n.read_at is not null or n.acted_at is not null);
  get diagnostics v_n = row_count;
  return v_n > 0;
end
$$;
revoke all on function public.notify_supplement_reopen(uuid, uuid, date, time, timestamptz) from public, anon, authenticated;
grant execute on function public.notify_supplement_reopen(uuid, uuid, date, time, timestamptz) to service_role;

-- ── E/I. After the morning push: the next-day archive and the devices' tidy ──

-- Runs every day at 07:30 UTC, after the morning push (068's 07:00 UTC job). Returns how many dose notices it archived.
-- E: a dose notice of a past Oslo day still unread is archived (read, never deleted — owner, 09.12.2026: "Than arhvive
--    next day"). Only supplement_due: every other kind the morning push names stays unread until it is opened. A notice
--    its Morning push has carried (pushed_at), a Now one (its reminder pushed it) and an In app one go; one still
--    waiting for its push stays — a Morning one whose push failed goes the next day, a Weekly one after Monday's digest
--    carried it (a lead decision, 09.12.2026: the digest must not lose it).
-- I: push_subscriptions stays small. A row removed from the list more than 30 days ago keeps its address and install id
--    (they answer a returning install "removed") but loses its keys; a row whose login has ended (140's rule) and whose
--    device has not opened the app for 30 days goes. The tidy never deletes a removed row (forgetting the install, or
--    turning notifications on there, does); a live row never. (A lead decision, 09.12.2026.)
create or replace function public.notifications_tidy(p_now timestamptz default now())
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_today date := (p_now at time zone 'Europe/Oslo')::date;
  v_n     integer;
begin
  update public.notifications n set read_at = p_now
   where n.kind = 'supplement_due' and n.read_at is null and n.due_on < v_today
     and (n.pushed_at is not null
          or public.notification_channel(n.user_id, n.kind) not in ('push_morning', 'push_weekly')
          or n.created_at <= p_now - public.notification_push_window(public.notification_channel(n.user_id, n.kind)));
  get diagnostics v_n = row_count;

  update public.push_subscriptions s set p256dh = '', auth = ''
   where s.removed_at < p_now - interval '30 days' and (s.p256dh <> '' or s.auth <> '');
  delete from public.push_subscriptions s
   where s.removed_at is null and s.last_seen_at < p_now - interval '30 days'
     and not public.push_session_live(s.user_id, s.session_id, s.last_seen_at);
  return v_n;
end
$$;
revoke all on function public.notifications_tidy(timestamptz) from public, anon, authenticated;
grant execute on function public.notifications_tidy(timestamptz) to service_role;

-- 07:30 UTC: half an hour after the morning push (07:00 UTC), so a Morning dose notice it carried is archived the same
-- morning. pg_cron runs in UTC; no secret (a database function, no outside call).
select cron.unschedule('lascis-notifications-tidy')
 where exists (select 1 from cron.job where jobname = 'lascis-notifications-tidy');
select cron.schedule('lascis-notifications-tidy', '30 7 * * *', $cron$
  select public.notifications_tidy(now());
$cron$);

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
  if has_table_privilege('authenticated', 'public.push_subscriptions', 'select, insert, update, delete')
     or has_table_privilege('anon', 'public.push_subscriptions', 'select, insert, update, delete') then
    raise exception 'Migration 223 assertion failed: the browser still has rights on push_subscriptions';
  end if;
end $$;
