-- ═══════════════════════════════════════════════════════════════════════════
-- 220 — iPhone calendars in the app (owner, 07.12.2026: "what i want is take everything from apple calendar, it
-- should be editible"; on repeating events: "If app detects a new repeating thing it should ask me first. comes to
-- notifications. I accept or decline."). The plan and the owner's answers D1–D12 are in
-- docs/features/icloud-import.md (Phase 4 of calendar-plan.md); the requests to iCloud are icloud-calendar's
-- (`importAccount`, `drainImport`), the notices are 221's.
--
-- Every value here is input (the warning in AGENTS.md: the 30.10.2026 mistake). An iPhone event's address can't be
-- built from the item's id (the iPhone picked its file name), so it lives ONLY in server-only tables, is checked
-- where it enters (an exact compare with the calendar home the server discovered — never a prefix test) and is
-- checked again by the function before every use. No href, UID or ETag is ever readable or writable by the browser
-- or the assistant: the browser sees only app_icloud_import_marks() (no address in it) and the function's answers.
--
--   A. A span (D9, owner: "why not import whats the issue?"): time_blocks.end_date — an all-day item's last day
--      (included), at most 366 days on; a timed item runs past 24 hours (its length, up to 366 days; end_date is
--      then the last day it covers, kept by time_block_span). Only an iPhone calendar's event (source_type
--      'calendar') spans days; every other item keeps 080's 1–1440 minutes. Moving an all-day span's start keeps
--      its length. The item save takes `endDate` and a length over 24 hours for such an item (193's body + the
--      span lines).
--   B. The server-only tables: icloud_import_calendars (the home's calendars, picked by id; shared and read-only
--      marks, D10), icloud_import_events (one row per calendar object: which item it is; its address, UID, ETag and
--      the object as last read, kept 30 days after a delete for Undo), icloud_import_days (a series' day split off
--      by an iPhone override) and icloud_import_series (each repeating object seen: asked, accepted, declined or
--      unsupported). REVOKE from anon and authenticated, RLS with no browser policy, the owner lock; not audited
--      (sync bookkeeping, as 176). A guard trigger refuses an address that isn't exactly the home + one allowed
--      segment (a calendar) or the calendar + one allowed `.ics` file name (an event, a series).
--   C. The queue (icloud_outbox): import_fields — what the app changed on an iPhone event (title, time, notes,
--      place, alerts, url, show_as, travel, zone, except, delete, restore); invitees_ok_at — the owner's "Send"
--      for an event with invitees (D11: set only by app_icloud_import_confirm, for the change waiting then; any
--      later change needs a new one); held_at / held_released — deletes held by the 20-an-hour guard and released.
--      A row whose Send names its stored change is never parked by the drain's 7-day wait (trg_icloud_import_send_due).
--   D. The queue triggers (193's and 175's bodies + one line each): an iPhone event's change goes to the import
--      queue with its fields — never to an area calendar ("Lasci · …"), never under app.icloud_readback. A delete
--      queues 'delete'; Undo of a delete (only through app_restore_rows or app_undo_steps, read from the call stack)
--      queues 'restore' while the object is kept; a tick, a category, labels are the app's own (D7) and queue nothing.
--   E. Guards for every writer: an event of a read-only calendar (shared or not) can't be changed or deleted (IT021); a
--      repeat's time, zone and rule are the iPhone's (IT022); an iPhone event never becomes a Google Task (IT023);
--      its slot never goes while its item stays (IT024).
--   F. apply_icloud_import: one change read from iCloud (a one-off new / changed / deleted / moved between
--      calendars; a repeating object seen; Accept / Decline / Ask again; an accepted series changed), checked
--      where it enters, scoped to the account and the calendar, applied field by field — the newer side wins, a
--      delete beats an edit (D3) — and never queued back. An event already over at import (its end instant, not
--      its day) arrives done (D1); an
--      event deleted on the iPhone deletes a future item (audited: Activity shows it, with its title and day — D3)
--      and lets a past one go (it stays, as the record it is).
--   G. What the browser may call: app_icloud_import_marks() (which items are iPhone events, their calendar's name,
--      colour, read-only / shared / hidden marks, invitee count and the queue row waiting for a Send — never an
--      address) and app_icloud_import_confirm() (the D11 Send / Don't send for exactly the change shown: p_seen).
--      Everything else is the
--      service role's.
--   H. D5: an iPhone event's day that passed unticked closes as missed (156's rule), in the hourly job and the
--      app's call; deleted objects' copies go after 30 days.
--   I. D8: un-ticking a calendar only hides its items (marks' `hidden`); nothing is deleted or changed. The timer
--      runs for an account that only imports.
-- Re-runnable: IF NOT EXISTS, DROP … IF EXISTS, CREATE OR REPLACE, the duplicate_object guard. No BEGIN/COMMIT.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── A. A span over several days (D9) ────────────────────────────────────────
alter table public.time_blocks add column if not exists end_date date;
comment on column public.time_blocks.end_date is
  'An iPhone calendar''s event over several days (220, D9): an all-day item''s last day (included); a timed item''s '
  'last day, kept from its length by time_block_span. Null: one day (a timed item may still cross midnight once).';

-- A timed item's last day comes from its length; an all-day span keeps its length when its start moves; an all-day
-- item's length (unused) stays within a day.
create or replace function public.time_block_span()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.start_time is not null then
    new.end_date := case when new.duration_minutes > 1440 then
      new.date + ((extract(hour from new.start_time)::integer * 60 + extract(minute from new.start_time)::integer
                   + new.duration_minutes - 1) / 1440) end;
  else
    if tg_op = 'UPDATE' and old.end_date is not null and new.end_date is not distinct from old.end_date
       and new.date is distinct from old.date and new.date is not null and old.date is not null then
      new.end_date := old.end_date + (new.date - old.date);
    end if;
    if new.duration_minutes > 1440 then new.duration_minutes := 1440; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.time_block_span() from public, anon, authenticated;
drop trigger if exists trg_time_block_span on public.time_blocks;
create trigger trg_time_block_span
  before insert or update of date, start_time, duration_minutes, end_date on public.time_blocks
  for each row execute function public.time_block_span();

-- 080's bound, widened only for a timed span; the span only for an iPhone calendar's event.
alter table public.time_blocks drop constraint if exists time_blocks_duration_minutes_range;
alter table public.time_blocks add constraint time_blocks_duration_minutes_range check (coalesce(
  duration_minutes between 1 and 1440
  or (start_time is not null and end_date is not null and duration_minutes between 1441 and 527040), false));
alter table public.time_blocks drop constraint if exists time_blocks_span_ok;
-- coalesce: a CHECK passes on null, so a missing source or day must read as false, never as unknown.
alter table public.time_blocks add constraint time_blocks_span_ok check (coalesce(
  end_date is null
  or (source_type = 'calendar' and end_date > date and end_date <= date + 366
      and (start_time is null
           or (duration_minutes > 1440
               and end_date = date + ((extract(hour from start_time)::integer * 60 + extract(minute from start_time)::integer
                                       + duration_minutes - 1) / 1440)))), false));

-- ── B. The server-only tables ────────────────────────────────────────────────
create table if not exists public.icloud_import_calendars (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  href          text not null,
  name          text not null,
  color         text,
  category      text not null default 'other',
  picked        boolean not null default false,
  shared        boolean not null default false,
  read_only     boolean not null default false,
  shared_by     text,
  sync_token    text,
  first_token   text,
  window_to     date,
  last_read_at  timestamptz,
  skipped       jsonb not null default '{}'::jsonb,
  held_removals integer,
  last_error    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (user_id, href),
  constraint icloud_import_calendars_href_shape check (
    char_length(href) <= 600 and href ~ '^https://(p[0-9]{1,4}-)?caldav\.icloud\.com/[A-Za-z0-9._~@%+/-]+/$'
    and href !~ '/\.\.?/' and href !~* '%(2f|5c|00)'),
  constraint icloud_import_calendars_name_ok check (char_length(name) <= 100 and name ~ '\S' and name !~ '[[:cntrl:]]'),
  constraint icloud_import_calendars_color_ok check (color is null or color ~ '^#[0-9A-F]{6}$'),
  constraint icloud_import_calendars_category_ok check (category in ('daily', 'training', 'media', 'games', 'work', 'projects', 'football', 'other')),
  constraint icloud_import_calendars_shared_by_ok check (shared_by is null or (char_length(shared_by) <= 100 and shared_by ~ '\S' and shared_by !~ '[[:cntrl:]]')),
  constraint icloud_import_calendars_token_ok check (sync_token is null or (char_length(sync_token) <= 2048 and sync_token ~ '^[\x21-\x7E]+$')),
  constraint icloud_import_calendars_first_token_ok check (first_token is null or (char_length(first_token) <= 2048 and first_token ~ '^[\x21-\x7E]+$')),
  constraint icloud_import_calendars_skipped_ok check (jsonb_typeof(skipped) = 'object' and octet_length(skipped::text) <= 2000),
  constraint icloud_import_calendars_held_ok check (held_removals is null or held_removals between 1 and 99999),
  constraint icloud_import_calendars_error_ok check (last_error is null or (char_length(last_error) <= 500 and last_error !~* '(https?:|icloud\.com|\.ics)'))
);
-- Read-only is any calendar the account can't write (a share, or one it only subscribes to): not tied to `shared`
-- (guardian review, 07.12.2026).
alter table public.icloud_import_calendars drop constraint if exists icloud_import_calendars_read_only_shared;
alter table public.icloud_import_calendars enable row level security;
revoke all on public.icloud_import_calendars from anon, authenticated;
grant select, insert, update, delete on public.icloud_import_calendars to service_role;
create index if not exists icloud_import_calendars_picked on public.icloud_import_calendars (user_id, picked);
comment on table public.icloud_import_calendars is
  'The iPhone calendars of an account''s iCloud home (220): picked ones are read into the app (D8: un-picked = '
  'hidden and not read; nothing deleted). The browser picks by id through icloud-calendar; the address never leaves '
  'the server. Service role only.';
comment on column public.icloud_import_calendars.sync_token is
  'The calendar''s sync token (RFC 6578), written by icloud-calendar only once the first import read every slice: null = '
  'the first import is not done (221 makes one notice per calendar then).';
comment on column public.icloud_import_calendars.first_token is
  'The token taken BEFORE the first import''s first slice (so nothing changed meanwhile is missed); moved to sync_token '
  'when the last slice is read, then null.';
comment on column public.icloud_import_calendars.held_removals is
  'More than 20 linked events removed from this calendar on the iPhone in one read (176''s rule): none applied, the token '
  'kept, this many held until the owner''s Send (apply them) or Keep (the items stay, let go); null = none held.';
comment on column public.icloud_import_calendars.window_to is
  'The first day not read yet ahead (exclusive): the first import''s progress through its monthly slices, then the '
  'window''s end, moved daily to today + 365 by a calendar-query of the days that came in.';

create table if not exists public.icloud_import_events (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  calendar_id   uuid not null references public.icloud_import_calendars(id) on delete cascade,
  href          text not null,
  uid           text not null,
  etag          text,
  entity        text not null,
  entity_id     uuid not null,
  task_id       uuid,
  invited       boolean not null default false,
  invitees      integer not null default 0,
  last_modified timestamptz,
  state         text not null default 'linked',
  deleted_at    timestamptz,
  deleted_by    text,
  last_ics      text,
  refresh       boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (user_id, entity, entity_id),
  constraint icloud_import_events_entity_ok check (entity in ('slot', 'plan')),
  constraint icloud_import_events_href_shape check (
    char_length(href) <= 900 and href ~ '^https://(p[0-9]{1,4}-)?caldav\.icloud\.com/[A-Za-z0-9._~@%+/-]+\.ics$'
    and href !~ '/\.\.?/' and href !~* '%(2f|5c|00)'),
  constraint icloud_import_events_uid_ok check (uid ~ '^[\x21-\x7E]{1,255}$'),
  constraint icloud_import_events_etag_ok check (etag is null or etag ~ '^(W/)?"[\x21\x23-\x7E]{1,200}"$'),
  constraint icloud_import_events_state_ok check (state in ('linked', 'deleted', 'released')),
  constraint icloud_import_events_deleted_ok check ((state = 'linked') = (deleted_at is null)
    and (deleted_by is null or deleted_by in ('iphone', 'app')) and ((state = 'linked') = (deleted_by is null))),
  constraint icloud_import_events_invitees_ok check (invitees between 0 and 1000 and invited = (invitees > 0)),
  constraint icloud_import_events_ics_ok check (last_ics is null or octet_length(last_ics) <= 262144),
  constraint icloud_import_events_task_ok check (entity = 'slot' or task_id is null)
);
alter table public.icloud_import_events enable row level security;
revoke all on public.icloud_import_events from anon, authenticated;
grant select, insert, update, delete on public.icloud_import_events to service_role;
create unique index if not exists icloud_import_events_one_href on public.icloud_import_events (user_id, href) where state = 'linked';
create unique index if not exists icloud_import_events_one_uid on public.icloud_import_events (user_id, calendar_id, uid) where state = 'linked';
create index if not exists icloud_import_events_task on public.icloud_import_events (user_id, task_id) where task_id is not null;
create index if not exists icloud_import_events_calendar on public.icloud_import_events (user_id, calendar_id, state);
comment on table public.icloud_import_events is
  'One iPhone calendar object read into the app (220): the item it is (a slot = one-off, a plan = an accepted series), '
  'its address, UID and ETag (server only, checked again before every use), and the object as last read (kept 30 days '
  'after a delete, for Undo). linked | deleted (with its item, either side) | released (the item stays, the event '
  'no longer follows). Service role only.';

create table if not exists public.icloud_import_days (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  event_id      uuid not null references public.icloud_import_events(id) on delete cascade,
  recurrence_id date not null,
  slot_id       uuid not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (event_id, recurrence_id)
);
alter table public.icloud_import_days enable row level security;
revoke all on public.icloud_import_days from anon, authenticated;
grant select, insert, update, delete on public.icloud_import_days to service_role;
create index if not exists icloud_import_days_slot on public.icloud_import_days (user_id, slot_id);
comment on table public.icloud_import_days is
  'A day of an accepted series that is an iPhone override (RECURRENCE-ID, 220): the slot the app split off for it. Service role only.';

create table if not exists public.icloud_import_series (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  calendar_id   uuid not null references public.icloud_import_calendars(id) on delete cascade,
  uid           text not null,
  href          text not null,
  summary       text not null,
  rule          jsonb,
  unsupported   text,
  state         text not null default 'asked',
  plan_id       uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (user_id, calendar_id, uid),
  constraint icloud_import_series_href_shape check (
    char_length(href) <= 900 and href ~ '^https://(p[0-9]{1,4}-)?caldav\.icloud\.com/[A-Za-z0-9._~@%+/-]+\.ics$'
    and href !~ '/\.\.?/' and href !~* '%(2f|5c|00)'),
  constraint icloud_import_series_uid_ok check (uid ~ '^[\x21-\x7E]{1,255}$'),
  constraint icloud_import_series_summary_ok check (char_length(summary) <= 200 and summary ~ '\S' and summary !~ '[[:cntrl:]]'),
  constraint icloud_import_series_state_ok check (state in ('asked', 'accepted', 'declined', 'unsupported')),
  constraint icloud_import_series_unsupported_ok check (unsupported is null or unsupported in (
    'not-a-rule', 'several-rules', 'rdate', 'exrule', 'frequency', 'by-time', 'setpos', 'by-month-or-year', 'nth-weekday',
    'several-month-days', 'day-after-28', 'combination', 'interval', 'count', 'start-not-in-rule', 'week-start', 'several-days', 'other')),
  constraint icloud_import_series_rule_or_reason check ((rule is null) <> (unsupported is null)),
  constraint icloud_import_series_asked_has_rule check (state not in ('asked', 'accepted') or rule is not null)
);
alter table public.icloud_import_series enable row level security;
revoke all on public.icloud_import_series from anon, authenticated;
grant select, insert, update, delete on public.icloud_import_series to service_role;
create index if not exists icloud_import_series_state on public.icloud_import_series (user_id, state);
comment on table public.icloud_import_series is
  'Each repeating iPhone object seen (220): never imported by itself — asked (a notice, 221), accepted (its plan_id), '
  'declined (never asked again for this calendar and UID) or unsupported (a repeat the app can''t follow yet: only '
  'Decline). rule = the app''s repeat it maps to (icloud_import_rule_ok). Service role only.';

do $$
declare t text;
begin
  foreach t in array array['icloud_import_calendars', 'icloud_import_events', 'icloud_import_days', 'icloud_import_series'] loop
    execute format('drop trigger if exists trg_%1$s_updated_at on public.%1$I', t);
    execute format('create trigger trg_%1$s_updated_at before update on public.%1$I for each row execute function public.update_updated_at()', t);
  end loop;
end $$;

-- A mapped repeat: P2's ImportRule (icloudImportRules.ts → mapImportRrule), the schedule_blocks repeat columns it
-- becomes (146, 193): {repeat_kind, days_of_week, repeat_interval, repeat_unit, effective_from, repeat_until,
-- repeat_count}; a key whose value is null reads as left out. Weekly: one or more weekdays. Monthly: the same date (no
-- weekday), its day ≤ 28. Interval: every 2–99 days (no weekday), weeks (weekdays) or months (no weekday, day ≤ 28).
-- repeat_until on or after the start; repeat_count 1–999; never both.
create or replace function public.icloud_import_rule_ok(p jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  r       jsonb;
  v_kind  text;
  v_days  integer[];
  v_n     integer;
  v_unit  text;
  v_start date;
  v_until date;
  v_count integer;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return false; end if;
  r := jsonb_strip_nulls(p);
  if exists (select 1 from jsonb_object_keys(r) k
              where k not in ('repeat_kind', 'days_of_week', 'repeat_interval', 'repeat_unit', 'effective_from', 'repeat_until', 'repeat_count')) then
    return false;
  end if;
  if jsonb_typeof(r -> 'days_of_week') is distinct from 'array'
     or exists (select 1 from jsonb_array_elements(r -> 'days_of_week') e where jsonb_typeof(e) <> 'number' or e::text !~ '^[0-6]$')
     or coalesce(r ->> 'effective_from', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     or (r ? 'repeat_until' and coalesce(r ->> 'repeat_until', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
     or (r ? 'repeat_count' and (jsonb_typeof(r -> 'repeat_count') <> 'number' or (r ->> 'repeat_count') !~ '^[0-9]{1,3}$'))
     or (r ? 'repeat_interval' and (jsonb_typeof(r -> 'repeat_interval') <> 'number' or (r ->> 'repeat_interval') !~ '^[0-9]{1,2}$'))
     or (r ? 'repeat_unit' and jsonb_typeof(r -> 'repeat_unit') <> 'string')
     or (r ? 'repeat_until' and r ? 'repeat_count') then
    return false;
  end if;
  v_kind := r ->> 'repeat_kind';
  v_days := array(select e::text::integer from jsonb_array_elements(r -> 'days_of_week') e);
  if cardinality(v_days) <> (select count(distinct x) from unnest(v_days) x) then return false; end if;
  v_n := (r ->> 'repeat_interval')::integer;
  v_unit := r ->> 'repeat_unit';
  v_start := (r ->> 'effective_from')::date;
  v_until := (r ->> 'repeat_until')::date;
  v_count := (r ->> 'repeat_count')::integer;
  if v_count is not null and v_count not between 1 and 999 then return false; end if;
  if v_until is not null and v_until < v_start then return false; end if;
  return case v_kind
    when 'weekly' then cardinality(v_days) >= 1 and v_n is null and v_unit is null
    when 'monthly' then cardinality(v_days) = 0 and v_n is null and v_unit is null and extract(day from v_start) <= 28
    when 'interval' then v_n between 2 and 99 and case v_unit
      when 'day' then cardinality(v_days) = 0
      when 'week' then cardinality(v_days) >= 1
      when 'month' then cardinality(v_days) = 0 and extract(day from v_start) <= 28
      else false end
    else false
  end;
exception when others then
  return false;
end;
$$;
revoke all on function public.icloud_import_rule_ok(jsonb) from public, anon;
grant execute on function public.icloud_import_rule_ok(jsonb) to authenticated, service_role;

alter table public.icloud_import_series drop constraint if exists icloud_import_series_rule_ok;
alter table public.icloud_import_series add constraint icloud_import_series_rule_ok check (rule is null or public.icloud_import_rule_ok(rule));

-- A calendar's address is exactly the account's calendar home (discovered by the server, 171) + one segment + '/';
-- its name and colour are cleaned where they enter; at most 10 picked.
create or replace function public.icloud_import_calendar_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_home text;
  v_seg  text;
begin
  select c.calendar_home_url into v_home from public.icloud_credentials c where c.user_id = new.user_id;
  if v_home is null or v_home !~ '^https://(p[0-9]{1,4}-)?caldav\.icloud\.com/[A-Za-z0-9._~@%+/-]+/$' then
    raise exception 'An iPhone calendar needs the account''s calendar home' using errcode = '22023';
  end if;
  v_seg := case when left(new.href, length(v_home)) = v_home then substr(new.href, length(v_home) + 1) end;
  v_seg := case when right(v_seg, 1) = '/' then left(v_seg, -1) end;
  if v_seg is null or v_seg !~ '^[A-Za-z0-9._~@%+-]{1,200}$' or v_seg in ('.', '..') or v_seg ~* '%(2f|5c|00|2e)'
     or new.href is distinct from v_home || v_seg || '/' then
    raise exception 'That is not a calendar of this iCloud home' using errcode = '22023';
  end if;
  new.name := left(btrim(regexp_replace(regexp_replace(coalesce(new.name, ''), '[[:cntrl:]]', '', 'g'),
                                        '[​-‏‪-‮⁠-⁩﻿]', '', 'g')), 100);
  if new.name !~ '\S' then new.name := 'Calendar'; end if;
  new.shared_by := nullif(left(btrim(regexp_replace(regexp_replace(coalesce(new.shared_by, ''), '[[:cntrl:]]', '', 'g'),
                                                    '[​-‏‪-‮⁠-⁩﻿]', '', 'g')), 100), '');
  new.color := case when new.color ~ '^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$' then upper(left(new.color, 7)) end;
  if new.picked and (tg_op = 'INSERT' or not old.picked)
     and (select count(*) from public.icloud_import_calendars x where x.user_id = new.user_id and x.picked and x.id <> new.id) >= 10 then
    raise exception 'At most 10 iPhone calendars come into the app' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.icloud_import_calendar_guard() from public, anon, authenticated;
drop trigger if exists trg_icloud_import_calendar_guard on public.icloud_import_calendars;
create trigger trg_icloud_import_calendar_guard
  before insert or update on public.icloud_import_calendars
  for each row execute function public.icloud_import_calendar_guard();

-- An event's (or a series') address is exactly its calendar's + one `.ics` file name, in the same account.
create or replace function public.icloud_import_object_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cal text;
  v_seg text;
begin
  select c.href into v_cal from public.icloud_import_calendars c where c.id = new.calendar_id and c.user_id = new.user_id;
  v_seg := case when v_cal is not null and left(new.href, length(v_cal)) = v_cal then substr(new.href, length(v_cal) + 1) end;
  if v_seg is null or v_seg !~ '^[A-Za-z0-9._~@%+-]{1,200}\.ics$' or v_seg ~* '%(2f|5c|00)'
     or new.href is distinct from v_cal || v_seg then
    raise exception 'That is not an event of this iPhone calendar' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.icloud_import_object_guard() from public, anon, authenticated;
drop trigger if exists trg_icloud_import_events_guard on public.icloud_import_events;
create trigger trg_icloud_import_events_guard
  before insert or update of href, calendar_id, user_id on public.icloud_import_events
  for each row execute function public.icloud_import_object_guard();
drop trigger if exists trg_icloud_import_series_guard on public.icloud_import_series;
create trigger trg_icloud_import_series_guard
  before insert or update of href, calendar_id, user_id on public.icloud_import_series
  for each row execute function public.icloud_import_object_guard();

-- A split day belongs to a series of the same account.
create or replace function public.icloud_import_day_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.icloud_import_events e where e.id = new.event_id and e.user_id = new.user_id and e.entity = 'plan') then
    raise exception 'That day is not of a series of this account' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.icloud_import_day_guard() from public, anon, authenticated;
drop trigger if exists trg_icloud_import_day_guard on public.icloud_import_days;
create trigger trg_icloud_import_day_guard
  before insert or update on public.icloud_import_days
  for each row execute function public.icloud_import_day_guard();

-- ── C. The queue learns what changed on an iPhone event ──────────────────────
alter table public.icloud_outbox add column if not exists import_fields text[];
alter table public.icloud_outbox add column if not exists invitees_ok_at timestamptz;
alter table public.icloud_outbox add column if not exists held_at timestamptz;
alter table public.icloud_outbox add column if not exists held_released boolean not null default false;
alter table public.icloud_outbox drop constraint if exists icloud_outbox_import_fields_ok;
alter table public.icloud_outbox add constraint icloud_outbox_import_fields_ok check (
  import_fields is null
  or (cardinality(import_fields) between 1 and 12 and array_position(import_fields, null) is null
      and import_fields <@ array['title', 'time', 'notes', 'place', 'alerts', 'url', 'show_as', 'travel', 'zone',
                                 'except', 'delete', 'restore']::text[]
      and entity in ('slot', 'plan') and area is null));
comment on column public.icloud_outbox.import_fields is
  'An iPhone calendar''s event (220): the fields the app changed (or delete / restore) — only these are patched into '
  'the object; null = the area writer''s row. Written only by the queue triggers.';
comment on column public.icloud_outbox.invitees_ok_at is
  'The owner''s Send for an event with invitees (220, D11): the requested_at it confirmed (app_icloud_import_confirm). '
  'The drain writes such an event only while it equals requested_at — a later change needs a new Send.';
comment on column public.icloud_outbox.held_at is
  'A delete of an iPhone event held by the 20-an-hour guard (220): sent only after Send (a fresh sign-in), dropped by Keep.';
comment on column public.icloud_outbox.held_released is
  'A held delete the owner released with Send (220): it no longer counts against the hour''s 20.';

-- One field set into the queue (merged with what waits). Never a row while the account is being deleted.
create or replace function public.icloud_import_enqueue(p_user uuid, p_entity text, p_id uuid, p_fields text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user is null or p_id is null or p_fields is null or cardinality(p_fields) = 0 then return; end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then return; end if;
  insert into public.icloud_outbox (user_id, entity, entity_id, area, import_fields)
  values (p_user, p_entity, p_id, null, (select array_agg(distinct x order by x) from unnest(p_fields) x))
  on conflict (user_id, entity, entity_id) do update
    set requested_at = now(),
        import_fields = (select array_agg(distinct x order by x)
                           from unnest(coalesce(public.icloud_outbox.import_fields, '{}'::text[]) || excluded.import_fields) x),
        area = null, attempts = 0, next_try_at = now(), last_error = null;
end;
$$;
revoke all on function public.icloud_import_enqueue(uuid, text, uuid, text[]) from public, anon, authenticated;

-- Which iPhone event a slot, a task or a plan is (linked only): a one-off's own row, else the series of a day.
create or replace function public.icloud_import_of_slot(p_user uuid, p_slot uuid, p_plan uuid)
returns public.icloud_import_events
language sql
stable
security definer
set search_path = ''
as $$
  select e.* from public.icloud_import_events e
   where e.user_id = p_user and e.state = 'linked'
     and ((e.entity = 'slot' and e.entity_id = p_slot) or (p_plan is not null and e.entity = 'plan' and e.entity_id = p_plan))
   order by (e.entity = 'slot') desc
   limit 1
$$;
create or replace function public.icloud_import_of_task(p_user uuid, p_task uuid, p_plan uuid)
returns public.icloud_import_events
language sql
stable
security definer
set search_path = ''
as $$
  select e.* from public.icloud_import_events e
   where e.user_id = p_user and e.state = 'linked'
     and ((e.entity = 'slot' and e.task_id = p_task) or (p_plan is not null and e.entity = 'plan' and e.entity_id = p_plan))
   order by (e.entity = 'slot') desc
   limit 1
$$;
create or replace function public.icloud_import_read_only(p_calendar uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select c.read_only from public.icloud_import_calendars c where c.id = p_calendar), false)
$$;
revoke all on function public.icloud_import_of_slot(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.icloud_import_of_task(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.icloud_import_read_only(uuid) from public, anon, authenticated;

-- Is this insert Undo putting a deleted row back? Only app_restore_rows (a delete's Undo) and app_undo_steps
-- (Activity's Undo) — read from the call stack, which no caller can set (a raw insert reusing an old id restores
-- nothing).
create or replace function public.icloud_import_restoring()
returns boolean
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_ctx text;
begin
  get diagnostics v_ctx = pg_context;
  return v_ctx ~ '\nPL/pgSQL function (public\.)?(app_restore_rows|app_undo_steps)\(jsonb,jsonb\) line [0-9]+ at EXECUTE';
end;
$$;
revoke all on function public.icloud_import_restoring() from public, anon, authenticated;

-- An insert of an iPhone event's row (never a new item: those come only from apply_icloud_import): Undo's restore
-- while the object is kept, or a delete still waiting taken back. Anything else queues nothing — and never an area copy.
create or replace function public.icloud_import_put_back(p_user uuid, p_entity text, p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.icloud_import_events%rowtype;
  v_left text[];
begin
  select * into m from public.icloud_import_events e where e.user_id = p_user and e.entity = p_entity and e.entity_id = p_id;
  if not found then return false; end if;
  if m.state = 'linked' then
    select array_remove(o.import_fields, 'delete') into v_left from public.icloud_outbox o
     where o.user_id = p_user and o.entity = p_entity and o.entity_id = p_id and o.import_fields @> array['delete'];
    if found then
      if cardinality(v_left) = 0 then
        delete from public.icloud_outbox o where o.user_id = p_user and o.entity = p_entity and o.entity_id = p_id;
      else
        update public.icloud_outbox o set import_fields = v_left, held_at = null
         where o.user_id = p_user and o.entity = p_entity and o.entity_id = p_id;
      end if;
    end if;
  elsif m.state = 'deleted' and m.deleted_at > now() - interval '30 days' and m.last_ics is not null
        and public.icloud_import_restoring() then
    insert into public.icloud_outbox (user_id, entity, entity_id, area, import_fields)
    values (p_user, p_entity, p_id, null, array['restore'])
    on conflict (user_id, entity, entity_id) do update
      set requested_at = now(), import_fields = array['restore'], area = null, attempts = 0, next_try_at = now(),
          last_error = null, held_at = null, invitees_ok_at = null;
  end if;
  return true;
end;
$$;
revoke all on function public.icloud_import_put_back(uuid, text, uuid) from public, anon, authenticated;

-- ── D. The queue triggers ────────────────────────────────────────────────────
-- A slot's change. true = it is an iPhone event's (handled here; the area writer never sees it).
create or replace function public.icloud_import_slot_changed(p_op text, o public.time_blocks, n public.time_blocks)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.time_blocks := coalesce(n, o);
  m public.icloud_import_events;
begin
  if p_op = 'INSERT' then
    -- A day of a series split off in the app: its first change (an UPDATE) says what to send.
    if r.schedule_block_id is not null and (public.icloud_import_of_slot(r.user_id, null, r.schedule_block_id)).id is not null then
      return true;
    end if;
    return public.icloud_import_put_back(r.user_id, 'slot', r.id);
  end if;
  m := public.icloud_import_of_slot(r.user_id, r.id, r.schedule_block_id);
  if m.id is null then
    -- A day of a series whose override the app keeps (its slot's link to the series gone with the series).
    if p_op = 'DELETE' and exists (select 1 from public.icloud_import_days d join public.icloud_import_events e on e.id = d.event_id
                                    where d.user_id = r.user_id and d.slot_id = r.id and e.state = 'linked') then
      perform public.icloud_import_enqueue(r.user_id, 'slot', r.id, array['delete']);
      return true;
    end if;
    -- A row of an event no longer linked (deleted or let go): never an area copy.
    return exists (select 1 from public.icloud_import_events e where e.user_id = r.user_id and e.entity = 'slot' and e.entity_id = r.id);
  end if;
  if p_op = 'DELETE' then
    -- A one-off's own slot, or a day of a series that is an override.
    if m.entity = 'slot' or exists (select 1 from public.icloud_import_days d where d.event_id = m.id and d.slot_id = r.id) then
      perform public.icloud_import_enqueue(r.user_id, 'slot', r.id, array['delete']);
    end if;
    return true;
  end if;
  perform public.icloud_import_enqueue(r.user_id, 'slot', r.id, array_remove(array[
    case when n.title is distinct from o.title then 'title' end,
    case when (n.date, n.start_time, n.duration_minutes, n.end_date) is distinct from (o.date, o.start_time, o.duration_minutes, o.end_date) then 'time' end,
    case when (n.busy, n.show_as) is distinct from (o.busy, o.show_as) then 'show_as' end,
    case when n.place is distinct from o.place then 'place' end,
    case when n.alerts is distinct from o.alerts then 'alerts' end,
    case when n.url is distinct from o.url then 'url' end,
    case when n.travel_minutes is distinct from o.travel_minutes then 'travel' end,
    case when n.time_zone is distinct from o.time_zone then 'zone' end]::text[], null));
  return true;
end;
$$;
revoke all on function public.icloud_import_slot_changed(text, public.time_blocks, public.time_blocks) from public, anon, authenticated;

-- A plan's change (an accepted series). Its time, zone and rule are the iPhone's (guarded below).
create or replace function public.icloud_import_plan_changed(p_op text, o public.schedule_blocks, n public.schedule_blocks)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.schedule_blocks := coalesce(n, o);
begin
  if p_op = 'INSERT' then
    return public.icloud_import_put_back(r.user_id, 'plan', r.id);
  end if;
  if not exists (select 1 from public.icloud_import_events e where e.user_id = r.user_id and e.entity = 'plan' and e.entity_id = r.id) then
    return false;
  end if;
  if not exists (select 1 from public.icloud_import_events e where e.user_id = r.user_id and e.entity = 'plan' and e.entity_id = r.id
                  and e.state = 'linked') then
    return true;
  end if;
  if p_op = 'DELETE' then
    perform public.icloud_import_enqueue(r.user_id, 'plan', r.id, array['delete']);
    return true;
  end if;
  perform public.icloud_import_enqueue(r.user_id, 'plan', r.id, array_remove(array[
    case when n.title is distinct from o.title then 'title' end,
    case when n.notes is distinct from o.notes then 'notes' end,
    case when (n.busy, n.show_as) is distinct from (o.busy, o.show_as) then 'show_as' end,
    case when n.place is distinct from o.place then 'place' end,
    case when n.alerts is distinct from o.alerts then 'alerts' end,
    case when n.url is distinct from o.url then 'url' end,
    case when n.travel_minutes is distinct from o.travel_minutes then 'travel' end,
    case when n.except_dates is distinct from o.except_dates then 'except' end]::text[], null));
  return true;
end;
$$;
revoke all on function public.icloud_import_plan_changed(text, public.schedule_blocks, public.schedule_blocks) from public, anon, authenticated;

-- A task's change: its title and notes are the event's (the tick, labels, priority … stay in the app, D7).
create or replace function public.icloud_import_task_changed(o public.tasks, n public.tasks)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.icloud_import_events;
  b record;
  v_fields text[];
begin
  m := public.icloud_import_of_task(n.user_id, n.id, n.schedule_block_id);
  if m.id is null then
    return exists (select 1 from public.icloud_import_events e where e.user_id = n.user_id and e.entity = 'slot' and e.task_id = n.id);
  end if;
  v_fields := array_remove(array[
    case when n.title is distinct from o.title then 'title' end,
    case when n.description is distinct from o.description then 'notes' end]::text[], null);
  -- A day of a series with no slot of its own is the series' day: nothing of it is the event's.
  for b in select tb.id from public.time_blocks tb where tb.task_id = n.id and tb.user_id = n.user_id loop
    perform public.icloud_import_enqueue(n.user_id, 'slot', b.id, v_fields);
  end loop;
  return true;
end;
$$;
revoke all on function public.icloud_import_task_changed(public.tasks, public.tasks) from public, anon, authenticated;

-- 193's icloud_time_block_changed + one line: an iPhone event's slot goes to the import queue.
create or replace function public.icloud_time_block_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('app.icloud_readback', true), '') = 'on' then return null; end if;
  if public.icloud_import_slot_changed(tg_op, old, new) then return null; end if;
  if tg_op = 'DELETE' then
    if old.icloud_area is not null then perform public.icloud_enqueue(old.user_id, 'slot', old.id, old.icloud_area); end if;
    return null;
  end if;
  -- A Google Calendar copy made for a slot that still has its Apple copy: the Apple copy may go now.
  if tg_op = 'UPDATE' and new.icloud_area is not null
     and old.google_calendar_event_id is null and new.google_calendar_event_id is not null then
    perform public.icloud_enqueue(new.user_id, 'slot', new.id, null);
    return null;
  end if;
  -- The function's own write of icloud_area, or any column the event doesn't show: nothing to send.
  if tg_op = 'UPDATE' and (new.date, new.start_time, new.duration_minutes, new.title, new.busy, new.category,
                           new.source_type, new.task_id, new.notes, new.time_zone, new.place, new.alerts, new.show_as, new.url, new.travel_minutes, new.user_id)
        is not distinct from (old.date, old.start_time, old.duration_minutes, old.title, old.busy, old.category,
                              old.source_type, old.task_id, old.notes, old.time_zone, old.place, old.alerts, old.show_as, old.url, old.travel_minutes, old.user_id) then
    return null;
  end if;
  if new.icloud_area is not null or public.icloud_writes_on(new.user_id) then
    perform public.icloud_enqueue(new.user_id, 'slot', new.id, null);
  end if;
  return null;
end;
$$;

-- 193's icloud_schedule_block_changed + one line: an accepted series goes to the import queue.
create or replace function public.icloud_schedule_block_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('app.icloud_readback', true), '') = 'on' then return null; end if;
  if public.icloud_import_plan_changed(tg_op, old, new) then return null; end if;
  if tg_op = 'DELETE' then
    if old.icloud_area is not null then perform public.icloud_enqueue(old.user_id, 'plan', old.id, old.icloud_area); end if;
    return null;
  end if;
  -- A Google Calendar series made for a plan that still has its Apple series: the Apple one may go now.
  if tg_op = 'UPDATE' and new.icloud_area is not null
     and old.google_calendar_event_id is null and new.google_calendar_event_id is not null then
    perform public.icloud_enqueue(new.user_id, 'plan', new.id, null);
    return null;
  end if;
  if tg_op = 'UPDATE' and (new.title, new.start_time, new.end_time, new.busy, new.days_of_week, new.repeat_kind,
                           new.repeat_interval, new.repeat_unit, new.repeat_dates, new.effective_from, new.except_dates,
                           new.category, new.domain, new.google_target, new.notes, new.google_calendar_time_zone, new.time_zone, new.place, new.alerts, new.show_as, new.url, new.travel_minutes,
                           new.repeat_until, new.repeat_count, new.user_id)
        is not distinct from (old.title, old.start_time, old.end_time, old.busy, old.days_of_week, old.repeat_kind,
                              old.repeat_interval, old.repeat_unit, old.repeat_dates, old.effective_from, old.except_dates,
                              old.category, old.domain, old.google_target, old.notes, old.google_calendar_time_zone, old.time_zone, old.place, old.alerts, old.show_as, old.url, old.travel_minutes,
                              old.repeat_until, old.repeat_count, old.user_id) then
    return null;
  end if;
  if new.icloud_area is not null or public.icloud_writes_on(new.user_id) then
    perform public.icloud_enqueue(new.user_id, 'plan', new.id, null);
  end if;
  return null;
end;
$$;

-- 175's icloud_task_changed + one line: an iPhone event's task goes to the import queue (its title and notes).
create or replace function public.icloud_task_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  b record;
begin
  if coalesce(current_setting('app.icloud_readback', true), '') = 'on' then return null; end if;
  if public.icloud_import_task_changed(old, new) then return null; end if;
  if new.schedule_block_id is not null
     and (new.google_task_id, new.google_sync_enabled) is distinct from (old.google_task_id, old.google_sync_enabled) then
    perform public.icloud_enqueue(sb.user_id, 'plan', sb.id, null)
      from public.schedule_blocks sb
     where sb.id = new.schedule_block_id and sb.user_id = new.user_id and sb.icloud_area is not null;
  end if;
  if (new.status, new.title, new.google_target, new.domain, new.source_type, new.project_id, new.hevy_routine_id, new.description,
      new.google_task_id, new.google_sync_enabled)
       is not distinct from (old.status, old.title, old.google_target, old.domain, old.source_type, old.project_id, old.hevy_routine_id, old.description,
                             old.google_task_id, old.google_sync_enabled) then
    return null;
  end if;
  -- Only the task owner's own slots (a definer function skips row security).
  for b in select tb.id, tb.user_id, tb.icloud_area from public.time_blocks tb where tb.task_id = new.id and tb.user_id = new.user_id loop
    if b.icloud_area is not null or public.icloud_writes_on(b.user_id) then
      perform public.icloud_enqueue(b.user_id, 'slot', b.id, null);
    end if;
  end loop;
  return null;
end;
$$;

-- ── E. Guards, for every writer (the sheet, a direct write, the assistant, a sync, Undo) ─────
-- Not while a change read from iCloud is applied (app.icloud_readback): the iPhone is the source then.
create or replace function public.icloud_import_slot_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.time_blocks := case when tg_op = 'DELETE' then old else new end;
  m public.icloud_import_events;
begin
  if coalesce(current_setting('app.icloud_readback', true), '') = 'on' then return r; end if;
  m := public.icloud_import_of_slot(old.user_id, old.id, old.schedule_block_id);
  if m.id is null then return r; end if;
  if public.icloud_import_read_only(m.calendar_id)
     and (tg_op = 'DELETE' or (new.title, new.date, new.start_time, new.duration_minutes, new.end_date, new.busy, new.show_as,
                               new.place, new.alerts, new.url, new.travel_minutes, new.time_zone)
                              is distinct from (old.title, old.date, old.start_time, old.duration_minutes, old.end_date, old.busy, old.show_as,
                                                old.place, old.alerts, old.url, old.travel_minutes, old.time_zone)) then
    raise exception 'This calendar is read-only: change it on the iPhone' using errcode = 'IT021';
  end if;
  if tg_op = 'DELETE' and m.entity = 'slot' and old.task_id is not null
     and exists (select 1 from public.tasks t where t.id = old.task_id) then
    raise exception 'An iPhone event keeps its day: delete the item instead' using errcode = 'IT024';
  end if;
  return r;
end;
$$;
revoke all on function public.icloud_import_slot_guard() from public, anon, authenticated;
drop trigger if exists trg_icloud_import_slot_guard on public.time_blocks;
create trigger trg_icloud_import_slot_guard
  before update or delete on public.time_blocks
  for each row execute function public.icloud_import_slot_guard();

create or replace function public.icloud_import_task_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.icloud_import_events;
begin
  if coalesce(current_setting('app.icloud_readback', true), '') = 'on' then return new; end if;
  m := public.icloud_import_of_task(old.user_id, old.id, old.schedule_block_id);
  if m.id is null then return new; end if;
  if (new.google_sync_enabled and not coalesce(old.google_sync_enabled, false))
     or (new.google_target is distinct from old.google_target and new.google_target is distinct from 'calendar') then
    raise exception 'An iPhone event stays in Apple Calendar (never a Google Task)' using errcode = 'IT023';
  end if;
  if public.icloud_import_read_only(m.calendar_id) and m.entity = 'slot'
     and (new.title, new.description) is distinct from (old.title, old.description) then
    raise exception 'This calendar is read-only: change it on the iPhone' using errcode = 'IT021';
  end if;
  return new;
end;
$$;
revoke all on function public.icloud_import_task_guard() from public, anon, authenticated;
drop trigger if exists trg_icloud_import_task_guard on public.tasks;
create trigger trg_icloud_import_task_guard
  before update on public.tasks
  for each row execute function public.icloud_import_task_guard();

create or replace function public.icloud_import_plan_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.schedule_blocks := case when tg_op = 'DELETE' then old else new end;
  m public.icloud_import_events;
begin
  if coalesce(current_setting('app.icloud_readback', true), '') = 'on' then return r; end if;
  select * into m from public.icloud_import_events e
   where e.user_id = old.user_id and e.entity = 'plan' and e.entity_id = old.id and e.state = 'linked';
  if not found then return r; end if;
  if public.icloud_import_read_only(m.calendar_id)
     and (tg_op = 'DELETE' or (new.title, new.notes, new.busy, new.show_as, new.place, new.alerts, new.url, new.travel_minutes, new.except_dates)
                              is distinct from (old.title, old.notes, old.busy, old.show_as, old.place, old.alerts, old.url, old.travel_minutes, old.except_dates)) then
    raise exception 'This calendar is read-only: change it on the iPhone' using errcode = 'IT021';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if (new.start_time, new.end_time, new.time_zone, new.days_of_week, new.repeat_kind, new.repeat_interval, new.repeat_unit,
      new.repeat_dates, new.effective_from, new.repeat_until, new.repeat_count)
     is distinct from (old.start_time, old.end_time, old.time_zone, old.days_of_week, old.repeat_kind, old.repeat_interval, old.repeat_unit,
                       old.repeat_dates, old.effective_from, old.repeat_until, old.repeat_count) then
    raise exception 'Change the time and the repeat of all days on the iPhone' using errcode = 'IT022';
  end if;
  if new.google_target is distinct from old.google_target and new.google_target is distinct from 'calendar' then
    raise exception 'An iPhone event stays in Apple Calendar (never a Google Task)' using errcode = 'IT023';
  end if;
  return new;
end;
$$;
revoke all on function public.icloud_import_plan_guard() from public, anon, authenticated;
drop trigger if exists trg_icloud_import_plan_guard on public.schedule_blocks;
create trigger trg_icloud_import_plan_guard
  before update or delete on public.schedule_blocks
  for each row execute function public.icloud_import_plan_guard();

-- ── F. One change read from iCloud ───────────────────────────────────────────
-- An event's fields, checked where they enter: a value that isn't what it says is left out (an alert, a link, a
-- place the app can't keep stays only on the iPhone — the write-back patches, it never rebuilds); a day or a time
-- that isn't one stops the change ('ok' false). Text loses control and direction characters (a title goes into a
-- push), and is cut to its length.
create or replace function public.icloud_import_fields(p jsonb, p_today date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_all    boolean;
  v_date   date;
  v_time   time;
  v_min    integer;
  v_end    date;
  v_zone   text;
  v_title  text;
  v_notes  text;
  v_show   text;
  v_place  jsonb;
  v_url    text;
  v_alerts integer[];
  v_travel integer;
  v_mod    timestamptz;
  v_inv    integer;
  v_ics    text;
begin
  if p is null or jsonb_typeof(p) <> 'object' or p_today is null then
    return jsonb_build_object('ok', false, 'why', 'shape');
  end if;
  begin
    v_all := coalesce((p ->> 'allDay')::boolean, false);
    v_date := (p ->> 'date')::date;
    v_time := case when v_all then null else nullif(p ->> 'time', '')::time end;
    v_min := case when v_all then null else nullif(p ->> 'minutes', '')::integer end;
    v_end := case when v_all then nullif(p ->> 'endDate', '')::date end;
    v_mod := nullif(p ->> 'lastModified', '')::timestamptz;
    v_inv := coalesce(nullif(p ->> 'invitees', '')::integer, 0);
  exception when others then
    return jsonb_build_object('ok', false, 'why', 'value');
  end;
  if v_date is null or abs(v_date - p_today) > 366 then return jsonb_build_object('ok', false, 'why', 'day'); end if;
  if not v_all and v_time is null then return jsonb_build_object('ok', false, 'why', 'time'); end if;
  v_time := date_trunc('minute', v_time);
  if not v_all then
    v_min := greatest(coalesce(v_min, 1), 1);
    if v_min > 527040 then return jsonb_build_object('ok', false, 'why', 'length'); end if;
    v_zone := btrim(coalesce(p ->> 'timeZone', ''));
    if not public.time_zone_ok(v_zone) then return jsonb_build_object('ok', false, 'why', 'zone'); end if;
  else
    if v_end = v_date then v_end := null; end if;
    if v_end is not null and (v_end < v_date or v_end > v_date + 366) then return jsonb_build_object('ok', false, 'why', 'length'); end if;
  end if;
  v_title := left(btrim(regexp_replace(regexp_replace(coalesce(p ->> 'title', ''), '[[:cntrl:]]', ' ', 'g'),
                                       '[​-‏‪-‮⁠-⁩﻿]', '', 'g')), 500);
  if v_title !~ '\S' then v_title := 'New Event'; end if;
  v_notes := nullif(btrim(left(regexp_replace(regexp_replace(coalesce(p ->> 'notes', ''), '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g'),
                                              '[​-‏‪-‮⁠-⁩﻿]', '', 'g'), 10000)), '');
  v_show := case when p ->> 'showAs' in ('busy', 'free') then p ->> 'showAs' when v_all then 'free' else 'busy' end;
  if jsonb_typeof(p -> 'place') = 'object' and p -> 'place' <> '{}'::jsonb and public.place_ok(p -> 'place') then v_place := p -> 'place'; end if;
  if jsonb_typeof(p -> 'url') = 'string' and public.item_url_ok(p ->> 'url') then v_url := p ->> 'url'; end if;
  if jsonb_typeof(p -> 'alerts') = 'array'
     and not exists (select 1 from jsonb_array_elements(p -> 'alerts') e where jsonb_typeof(e) <> 'number' or e::text !~ '^[0-9]{1,5}$') then
    v_alerts := array(select x.e::text::integer from jsonb_array_elements(p -> 'alerts') with ordinality as x(e, n) order by x.n);
    if not public.item_alerts_ok(v_alerts) then v_alerts := null; end if;
  end if;
  if jsonb_typeof(p -> 'travel') = 'number' and (p ->> 'travel') ~ '^[0-9]{1,3}$'
     and (p ->> 'travel')::integer in (0, 5, 15, 30, 60, 90, 120) then v_travel := (p ->> 'travel')::integer; end if;
  if jsonb_typeof(p -> 'ics') = 'string' and octet_length(p ->> 'ics') <= 262144 then v_ics := p ->> 'ics'; end if;
  return jsonb_build_object('ok', true, 'title', v_title, 'notes', v_notes, 'allDay', v_all, 'date', v_date, 'time', v_time,
    'minutes', v_min, 'endDate', v_end, 'timeZone', case when v_all then null else v_zone end, 'showAs', v_show, 'place', v_place,
    'url', v_url, 'alerts', to_jsonb(v_alerts), 'travel', v_travel,
    -- A stamp in the future counts as now (D3).
    'lastModified', least(coalesce(v_mod, now()), now()), 'invitees', least(greatest(v_inv, 0), 1000), 'ics', v_ics);
end;
$$;
revoke all on function public.icloud_import_fields(jsonb, date) from public, anon, authenticated;

-- The app's own change of this field waits to be sent and is newer than the iPhone's: the app's wins (D3).
create or replace function public.icloud_import_app_wins(p_fields text[], p_at timestamptz, p_field text, p_mod timestamptz)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_fields @> array[p_field] and p_at >= p_mod, false)
$$;
revoke all on function public.icloud_import_app_wins(text[], timestamptz, text, timestamptz) from public, anon, authenticated;

-- The last day a slot covers: an all-day span's end day; a timed item's last minute's day (it may cross midnight).
create or replace function public.icloud_import_last_day(b public.time_blocks)
returns date
language sql
immutable
set search_path = ''
as $$
  select case when b.start_time is null then coalesce(b.end_date, b.date)
              else b.date + ((extract(hour from b.start_time)::integer * 60 + extract(minute from b.start_time)::integer
                              + b.duration_minutes - 1) / 1440) end
$$;
revoke all on function public.icloud_import_last_day(public.time_blocks) from public, anon, authenticated;

-- A one-off iPhone event becomes an item (D5: a task and its slot), in its calendar's category (D6), never a Google
-- Task. One already over when it is imported arrives done at its end (D1: it happened — never overdue, never missed).
-- "Over" is its end instant against now(), never its day (owner-critic, 07.12.2026: an hour that ended this morning
-- is done, not open until the day rules call it missed): a timed event ends at its start in its own zone + its
-- minutes; an all-day one at the midnight after its last Oslo day. completed_at is that end — for an all-day one the
-- last second of its last day, so "closed on a day" (tasks.completed_at) counts that day.
create or replace function public.icloud_import_make_item(p_user uuid, p_category text, f jsonb, p_today date,
                                                          out task_id uuid, out slot_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_all    boolean := (f ->> 'allDay')::boolean;
  v_date   date := (f ->> 'date')::date;
  v_time   time := (f ->> 'time')::time;
  v_min    integer := (f ->> 'minutes')::integer;
  v_end    date := (f ->> 'endDate')::date;
  v_end_at timestamptz;
  v_done   timestamptz;
begin
  v_end_at := case when v_all then (coalesce(v_end, v_date) + 1)::timestamp at time zone 'Europe/Oslo'
                   else ((v_date + v_time) at time zone (f ->> 'timeZone')) + make_interval(mins => v_min) end;
  if v_end_at <= now() then
    v_done := case when v_all then v_end_at - interval '1 second' else v_end_at end;
  end if;
  insert into public.tasks (user_id, title, description, domain, section, status, priority, due_date, due_time,
                           source_type, google_target, google_sync_enabled, completed_at)
  values (p_user, f ->> 'title', f ->> 'notes',
          case p_category when 'work' then 'work' when 'media' then 'media' else 'personal' end,
          public.item_section_for_day(v_date, p_today), case when v_done is null then 'open' else 'done' end, 'medium',
          v_date, v_time, 'calendar', 'calendar', false, v_done)
  returning id into task_id;
  insert into public.time_blocks (user_id, date, end_date, title, start_time, duration_minutes, busy, color, category, task_id,
                                  source_type, time_zone, place, alerts, show_as, url, travel_minutes)
  values (p_user, v_date, case when v_all then v_end end, f ->> 'title', v_time, case when v_all then 60 else v_min end, not v_all,
          'accent', p_category, task_id, 'calendar', f ->> 'timeZone',
          case when jsonb_typeof(f -> 'place') = 'object' then f -> 'place' end,
          case when jsonb_typeof(f -> 'alerts') = 'array' then array(select x.e::text::integer from jsonb_array_elements(f -> 'alerts') with ordinality as x(e, n) order by x.n) end,
          f ->> 'showAs', f ->> 'url', (f ->> 'travel')::integer)
  returning id into slot_id;
end;
$$;
revoke all on function public.icloud_import_make_item(uuid, text, jsonb, date) from public, anon, authenticated;

-- An accepted series' EXDATEs and overrides, from today on (a past day is a record), at most 31 a change: a day
-- taken out on the iPhone leaves the repeat (a day the app split off goes with its item: a delete beats an edit);
-- a day moved there becomes its own item (142's split, reusing 156's task) at the override's day, time and title.
create or replace function public.icloud_import_series_days(p_user uuid, p_event uuid, p_plan uuid, p_change jsonb, p_today date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  p        public.schedule_blocks%rowtype;
  d        jsonb;
  v_orig   date;
  v_ddate  date;
  v_dtime  time;
  v_dmin   integer;
  v_dtitle text;
  v_block  uuid;
  v_task   uuid;
  v_pf     text[];
  v_pat    timestamptz;
  v_mod    timestamptz := least(coalesce((p_change ->> 'lastModified')::timestamptz, now()), now());
  v_n      integer := 0;
  v_out    jsonb := '[]'::jsonb;
begin
  select * into p from public.schedule_blocks s where s.id = p_plan and s.user_id = p_user for update;
  if not found then return 0; end if;
  -- Taken out: the EXDATEs and the cancelled overrides.
  for d in select x.value from jsonb_array_elements(case when jsonb_typeof(p_change -> 'exdates') = 'array' then p_change -> 'exdates' else '[]'::jsonb end) x
           union all
           select x.value -> 'recurrenceId' from jsonb_array_elements(case when jsonb_typeof(p_change -> 'days') = 'array' then p_change -> 'days' else '[]'::jsonb end) x
            where jsonb_typeof(x.value) = 'object' and coalesce((x.value ->> 'cancelled') = 'true', false) loop
    exit when v_n >= 31;
    begin
      v_orig := (d #>> '{}')::date;
    exception when others then
      continue;
    end;
    continue when v_orig is null or v_orig < p_today or v_orig > p_today + 400;
    select b.id, b.task_id into v_block, v_task from public.time_blocks b
     where b.schedule_block_id = p_plan and b.occurrence_date = v_orig and b.user_id = p_user;
    if v_block is not null then
      if v_task is not null then delete from public.tasks where id = v_task and user_id = p_user;
      else delete from public.time_blocks where id = v_block and user_id = p_user; end if;
      v_n := v_n + 1;
    elsif not (v_orig = any (coalesce((select s.except_dates from public.schedule_blocks s where s.id = p_plan), '{}'::date[])))
          and public.repeat_occurs_on(p, v_orig) then
      update public.schedule_blocks set except_dates = array_append(except_dates, v_orig) where id = p_plan;
      v_n := v_n + 1;
    end if;
  end loop;
  -- Moved there: the day becomes its own item, mapped to its override.
  for d in select x.value from jsonb_array_elements(case when jsonb_typeof(p_change -> 'days') = 'array' then p_change -> 'days' else '[]'::jsonb end) x
            where jsonb_typeof(x.value) = 'object' and not coalesce((x.value ->> 'cancelled') = 'true', false) loop
    exit when v_n >= 31;
    begin
      v_orig := nullif(d ->> 'recurrenceId', '')::date;
      v_ddate := coalesce(nullif(d ->> 'date', '')::date, v_orig);
      v_dtime := case when coalesce((d ->> 'allDay')::boolean, false) then null else date_trunc('minute', nullif(d ->> 'time', '')::time) end;
      v_dmin := least(1440, greatest(1, coalesce(nullif(d ->> 'minutes', '')::integer, 60)));
    exception when others then
      continue;
    end;
    v_dtitle := nullif(left(btrim(regexp_replace(regexp_replace(coalesce(d ->> 'title', ''), '[[:cntrl:]]', ' ', 'g'),
                                                 '[​-‏‪-‮⁠-⁩﻿]', '', 'g')), 500), '');
    continue when v_orig is null or v_orig < p_today or v_orig > p_today + 400 or abs(v_ddate - v_orig) > 366;
    select b.id into v_block from public.time_blocks b where b.schedule_block_id = p_plan and b.occurrence_date = v_orig and b.user_id = p_user;
    -- A day the app took out (not split off) is the app's; only a real day of the rule counts.
    continue when v_block is null and (v_orig = any (coalesce((select s.except_dates from public.schedule_blocks s where s.id = p_plan), '{}'::date[]))
                                       or not public.repeat_occurs_on(p, v_orig));
    select o.block_id, o.task_id into v_block, v_task from public.item_occurrence(p_plan, v_orig, p_today, p_user) o;
    select x.import_fields, x.changed_at into v_pf, v_pat from public.icloud_outbox x
     where x.user_id = p_user and x.entity = 'slot' and x.entity_id = v_block;
    if not public.icloud_import_app_wins(v_pf, v_pat, 'time', v_mod) then
      update public.time_blocks
         set date = v_ddate, start_time = v_dtime,
             duration_minutes = case when v_dtime is null then duration_minutes else v_dmin end, busy = v_dtime is not null
       where id = v_block and user_id = p_user;
    end if;
    if v_dtitle is not null and not public.icloud_import_app_wins(v_pf, v_pat, 'title', v_mod) then
      update public.tasks set title = v_dtitle where id = v_task and user_id = p_user and title is distinct from v_dtitle;
      update public.time_blocks set title = v_dtitle where id = v_block and user_id = p_user and title is distinct from v_dtitle;
    end if;
    insert into public.icloud_import_days (user_id, event_id, recurrence_id, slot_id)
    values (p_user, p_event, v_orig, v_block)
    on conflict (event_id, recurrence_id) do update set slot_id = excluded.slot_id;
    v_n := v_n + 1;
  end loop;
  if v_n > 0 then perform public.repeat_days_follow_rule(p_plan, p_today, false); end if;
  return v_n;
end;
$$;
revoke all on function public.icloud_import_series_days(uuid, uuid, uuid, jsonb, date) from public, anon, authenticated;

-- p_change.op:
--   upsert  a one-off event: {calendarId, href, uid (a new one), title, notes, allDay, date, time, minutes, endDate,
--           timeZone, showAs, place, url, alerts, travel, invitees, lastModified, ics}; p_event = its row (null: new)
--   deleted the object is gone from the iPhone (p_event)
--   move    the same UID moved to another picked calendar: {calendarId, href} (p_event)
--   series  a repeating object seen: {calendarId, href, uid, summary, rule (P2's ImportRule) | unsupported (an
--           IMPORT_UNSUPPORTED key)}
--   answer  the owner's answer for a series row (p_event = icloud_import_series.id): {answer: accept | decline | ask}
--           — accept with the object as just read: the fields above, {rule, exdates, days}
--   plan    an accepted series changed: the fields above, {rule (null: the app can't follow it), exdates, days}
-- p_etag: iCloud's version as read. Answers {result, …}: new | changed | same | recreated | pending_delete | deleted |
-- released (with why 'rule_unsupported' and seriesId when an accepted repeat's rule became one the app can't follow) |
-- moved | known | accepted | declined | asked | not_asked | not_picked | not_ours | own | ignored (with why).
create or replace function public.apply_icloud_import(p_user uuid, p_event uuid, p_change jsonb, p_etag text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_op     text := p_change ->> 'op';
  v_today  date := (now() at time zone 'Europe/Oslo')::date;
  v_etag   text := case when p_etag ~ '^(W/)?"[\x21\x23-\x7E]{1,200}"$' then p_etag end;
  v_uuid   constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  f        jsonb;
  c        public.icloud_import_calendars%rowtype;
  m        public.icloud_import_events%rowtype;
  s        public.icloud_import_series%rowtype;
  b        public.time_blocks%rowtype;
  t        public.tasks%rowtype;
  p        public.schedule_blocks%rowtype;
  v_uid    text;
  v_href   text;
  v_cal    uuid;
  v_task   uuid;
  v_slot   uuid;
  v_plan   uuid;
  v_pf     text[];
  v_pat    timestamptz;
  v_mod    timestamptz;
  v_set    text[] := '{}';
  v_rule   jsonb;
  v_unsup  text;
  v_end    date;
  v_ins    boolean;
  v_days   integer;
  v_time   time;
begin
  if p_user is null or p_change is null or jsonb_typeof(p_change) <> 'object'
     or v_op is null or v_op not in ('upsert', 'deleted', 'move', 'series', 'answer', 'plan') then
    return jsonb_build_object('result', 'ignored', 'why', 'shape');
  end if;
  -- Only an account that may use the app (139) and still exists.
  if not exists (select 1 from auth.users u where u.id = p_user)
     or (to_regclass('public.app_allowed_users') is not null
         and not exists (select 1 from public.app_allowed_users a where a.user_id = p_user)) then
    return jsonb_build_object('result', 'ignored', 'why', 'account');
  end if;
  -- What this applies came FROM the iPhone: the queue triggers don't send it back, the guards stand aside.
  perform set_config('app.icloud_readback', 'on', true);

  -- ── A repeating object seen: asked once, never imported by itself ──
  if v_op = 'series' then
    v_cal := case when (p_change ->> 'calendarId') ~ v_uuid then (p_change ->> 'calendarId')::uuid end;
    select * into c from public.icloud_import_calendars x where x.id = v_cal and x.user_id = p_user;
    if not found or not c.picked then return jsonb_build_object('result', 'not_picked'); end if;
    v_uid := p_change ->> 'uid';
    if v_uid is null or v_uid !~ '^[\x21-\x7E]{1,255}$' then return jsonb_build_object('result', 'ignored', 'why', 'uid'); end if;
    if v_uid ~* '^lasci-.*@lasciviens\.github\.io$' then return jsonb_build_object('result', 'own'); end if;
    if exists (select 1 from public.icloud_import_events e where e.user_id = p_user and e.calendar_id = c.id and e.uid = v_uid
                and e.state = 'linked' and e.entity = 'plan') then
      return jsonb_build_object('result', 'accepted');
    end if;
    v_rule := case when public.icloud_import_rule_ok(p_change -> 'rule') then p_change -> 'rule' end;
    v_unsup := case when v_rule is null then coalesce(case when p_change ->> 'unsupported' in (
      'not-a-rule', 'several-rules', 'rdate', 'exrule', 'frequency', 'by-time', 'setpos', 'by-month-or-year', 'nth-weekday',
      'several-month-days', 'day-after-28', 'combination', 'interval', 'count', 'start-not-in-rule', 'week-start', 'several-days', 'other') then p_change ->> 'unsupported' end, 'other') end;
    insert into public.icloud_import_series (user_id, calendar_id, uid, href, summary, rule, unsupported, state)
    values (p_user, c.id, v_uid, p_change ->> 'href',
            coalesce(nullif(left(btrim(regexp_replace(regexp_replace(coalesce(p_change ->> 'summary', ''), '[[:cntrl:]]', ' ', 'g'),
                                                     '[​-‏‪-‮⁠-⁩﻿]', '', 'g')), 200), ''), 'New Event'),
            v_rule, v_unsup, case when v_rule is null then 'unsupported' else 'asked' end)
    on conflict (user_id, calendar_id, uid) do update
      set href = excluded.href, summary = excluded.summary, rule = excluded.rule, unsupported = excluded.unsupported,
          state = case when public.icloud_import_series.state in ('declined', 'accepted') then public.icloud_import_series.state
                       else excluded.state end
    returning id, state, (xmax = 0) into s.id, s.state, v_ins;
    return jsonb_build_object('result', case when v_ins then 'new' else 'known' end, 'seriesId', s.id, 'state', s.state);
  end if;

  -- ── The owner's answer for a repeating object ──
  if v_op = 'answer' then
    select * into s from public.icloud_import_series x where x.id = p_event and x.user_id = p_user for update;
    if not found then return jsonb_build_object('result', 'not_ours'); end if;
    if p_change ->> 'answer' = 'decline' then
      if s.state = 'accepted' then return jsonb_build_object('result', 'not_asked', 'seriesId', s.id); end if;
      update public.icloud_import_series set state = 'declined' where id = s.id;
      return jsonb_build_object('result', 'declined', 'seriesId', s.id);
    elsif p_change ->> 'answer' = 'ask' then
      if s.state = 'accepted' then return jsonb_build_object('result', 'not_asked', 'seriesId', s.id); end if;
      update public.icloud_import_series set state = case when rule is null then 'unsupported' else 'asked' end where id = s.id
      returning state into s.state;
      return jsonb_build_object('result', 'asked', 'seriesId', s.id, 'state', s.state);
    elsif p_change ->> 'answer' is distinct from 'accept' then
      return jsonb_build_object('result', 'ignored', 'why', 'answer');
    end if;
    if s.state <> 'asked' then return jsonb_build_object('result', 'not_asked', 'seriesId', s.id, 'state', s.state); end if;
    select * into c from public.icloud_import_calendars x where x.id = s.calendar_id and x.user_id = p_user;
    if not found or not c.picked then return jsonb_build_object('result', 'not_picked'); end if;
    v_rule := case when public.icloud_import_rule_ok(p_change -> 'rule') then p_change -> 'rule' else s.rule end;
    f := public.icloud_import_fields(p_change, v_today);
    if not (f ->> 'ok')::boolean then return jsonb_build_object('result', 'ignored', 'why', f ->> 'why'); end if;
    -- A repeat's day is one day (schedule_blocks): a series over several days can't be followed yet.
    if (f ->> 'minutes')::integer > 1440 or (f ->> 'endDate') is not null then
      update public.icloud_import_series set rule = null, unsupported = 'several-days', state = 'unsupported' where id = s.id;
      return jsonb_build_object('result', 'ignored', 'why', 'several-days', 'seriesId', s.id);
    end if;
    v_time := (f ->> 'time')::time;
    insert into public.schedule_blocks (user_id, title, notes, domain, priority, days_of_week, repeat_kind, repeat_interval,
                                        repeat_unit, repeat_dates, effective_from, start_time, end_time, busy, color, category,
                                        google_target, time_zone, place, alerts, show_as, url, travel_minutes, repeat_until,
                                        repeat_count, except_dates)
    values (p_user, f ->> 'title', f ->> 'notes',
            case c.category when 'work' then 'work' when 'media' then 'media' else 'personal' end, 'medium',
            array(select e::text::integer from jsonb_array_elements(v_rule -> 'days_of_week') e order by 1),
            v_rule ->> 'repeat_kind', (v_rule ->> 'repeat_interval')::integer, v_rule ->> 'repeat_unit', null, (v_rule ->> 'effective_from')::date,
            v_time, case when v_time is null then null else (v_time + make_interval(mins => (f ->> 'minutes')::integer))::time end,
            v_time is not null, 'blue', c.category, 'calendar', f ->> 'timeZone',
            case when jsonb_typeof(f -> 'place') = 'object' then f -> 'place' end,
            case when jsonb_typeof(f -> 'alerts') = 'array' then array(select x.e::text::integer from jsonb_array_elements(f -> 'alerts') with ordinality as x(e, n) order by x.n) end,
            f ->> 'showAs', f ->> 'url', (f ->> 'travel')::integer,
            (v_rule ->> 'repeat_until')::date, (v_rule ->> 'repeat_count')::integer,
            array(select distinct x::date from jsonb_array_elements_text(case when jsonb_typeof(p_change -> 'exdates') = 'array'
                    then p_change -> 'exdates' else '[]'::jsonb end) x
                  where x ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and x::date >= v_today and x::date <= v_today + 400 order by 1 limit 366))
    returning id into v_plan;
    insert into public.icloud_import_events (user_id, calendar_id, href, uid, etag, entity, entity_id, invited, invitees,
                                             last_modified, last_ics)
    values (p_user, c.id, s.href, s.uid, v_etag, 'plan', v_plan, (f ->> 'invitees')::integer > 0, (f ->> 'invitees')::integer,
            (f ->> 'lastModified')::timestamptz, f ->> 'ics')
    returning * into m;
    update public.icloud_import_series set state = 'accepted', rule = v_rule, unsupported = null, plan_id = v_plan where id = s.id;
    -- Today's day is a task now when the repeat has today (156), as any repeat's save makes it.
    select * into p from public.schedule_blocks x where x.id = v_plan;
    if public.repeat_occurs_on(p, v_today) then
      perform public.repeat_day_task(v_plan, v_today, v_today, p_user, false);
    end if;
    v_days := public.icloud_import_series_days(p_user, m.id, v_plan, jsonb_build_object('days', p_change -> 'days',
                                               'lastModified', f ->> 'lastModified'), v_today);
    return jsonb_build_object('result', 'accepted', 'seriesId', s.id, 'eventId', m.id, 'planId', v_plan, 'days', v_days);
  end if;

  -- ── A one-off event, new ──
  if v_op = 'upsert' and p_event is null then
    v_cal := case when (p_change ->> 'calendarId') ~ v_uuid then (p_change ->> 'calendarId')::uuid end;
    select * into c from public.icloud_import_calendars x where x.id = v_cal and x.user_id = p_user;
    if not found or not c.picked then return jsonb_build_object('result', 'not_picked'); end if;
    v_uid := p_change ->> 'uid';
    if v_uid is null or v_uid !~ '^[\x21-\x7E]{1,255}$' then return jsonb_build_object('result', 'ignored', 'why', 'uid'); end if;
    -- The app's own event moved into a picked calendar on the iPhone: its item exists already.
    if v_uid ~* '^lasci-.*@lasciviens\.github\.io$' then return jsonb_build_object('result', 'own'); end if;
    select * into m from public.icloud_import_events e
     where e.user_id = p_user and e.calendar_id = c.id and e.uid = v_uid and e.state = 'linked' for update;
    if found then
      p_event := m.id;
    else
      f := public.icloud_import_fields(p_change, v_today);
      if not (f ->> 'ok')::boolean then return jsonb_build_object('result', 'ignored', 'why', f ->> 'why'); end if;
      select x.task_id, x.slot_id into v_task, v_slot from public.icloud_import_make_item(p_user, c.category, f, v_today) x;
      insert into public.icloud_import_events (user_id, calendar_id, href, uid, etag, entity, entity_id, task_id, invited, invitees,
                                               last_modified, last_ics)
      values (p_user, c.id, p_change ->> 'href', v_uid, v_etag, 'slot', v_slot, v_task, (f ->> 'invitees')::integer > 0,
              (f ->> 'invitees')::integer, (f ->> 'lastModified')::timestamptz, f ->> 'ics')
      returning * into m;
      return jsonb_build_object('result', 'new', 'eventId', m.id, 'entityId', v_slot, 'taskId', v_task);
    end if;
  end if;

  -- ── Everything else names its row: this account's, still linked ──
  select * into m from public.icloud_import_events e where e.id = p_event and e.user_id = p_user and e.state = 'linked' for update;
  if not found then return jsonb_build_object('result', 'not_ours'); end if;
  select * into c from public.icloud_import_calendars x where x.id = m.calendar_id and x.user_id = p_user;
  -- D8: an un-picked calendar is not read (a deletion there would never be seen either).
  if not c.picked and v_op <> 'deleted' then return jsonb_build_object('result', 'not_picked'); end if;

  if v_op = 'move' then
    v_cal := case when (p_change ->> 'calendarId') ~ v_uuid then (p_change ->> 'calendarId')::uuid end;
    select * into c from public.icloud_import_calendars x where x.id = v_cal and x.user_id = p_user;
    if not found or not c.picked then return jsonb_build_object('result', 'not_picked'); end if;
    update public.icloud_import_events set calendar_id = c.id, href = p_change ->> 'href', etag = coalesce(v_etag, etag)
     where id = m.id;
    return jsonb_build_object('result', 'moved', 'eventId', m.id);
  end if;

  if v_op = 'deleted' then
    if m.entity = 'slot' then
      select * into b from public.time_blocks x where x.id = m.entity_id and x.user_id = p_user;
      -- A past event is a record: the item stays, it no longer follows the event.
      if found and public.icloud_import_last_day(b) < v_today then
        update public.icloud_import_events set state = 'released', deleted_at = now(), deleted_by = 'iphone' where id = m.id;
        delete from public.icloud_outbox o where o.user_id = p_user and o.entity = 'slot' and o.entity_id = m.entity_id;
        return jsonb_build_object('result', 'released', 'eventId', m.id);
      end if;
      -- A delete beats an edit: the item goes (audited — Activity shows it, with its title and day).
      delete from public.icloud_outbox o where o.user_id = p_user and o.entity = 'slot' and o.entity_id = m.entity_id;
      if m.task_id is not null then delete from public.tasks x where x.id = m.task_id and x.user_id = p_user; end if;
      delete from public.time_blocks x where x.id = m.entity_id and x.user_id = p_user;
    else
      -- A deleted series: its days from today on go with it (split off or not); its past days stay, as records.
      delete from public.icloud_outbox o where o.user_id = p_user and o.entity = 'plan' and o.entity_id = m.entity_id;
      delete from public.tasks x
       where x.user_id = p_user and x.schedule_block_id = m.entity_id
         and coalesce((select min(y.date) from public.time_blocks y where y.task_id = x.id), x.due_date, x.occurrence_date) >= v_today;
      delete from public.time_blocks x where x.user_id = p_user and x.schedule_block_id = m.entity_id and x.date >= v_today;
      delete from public.schedule_blocks x where x.id = m.entity_id and x.user_id = p_user;
      update public.icloud_import_series set plan_id = null where user_id = p_user and plan_id = m.entity_id;
    end if;
    update public.icloud_import_events set state = 'deleted', deleted_at = now(), deleted_by = 'iphone', refresh = false where id = m.id;
    return jsonb_build_object('result', 'deleted', 'eventId', m.id);
  end if;

  if v_uid is null and p_change ? 'uid' then v_uid := p_change ->> 'uid'; end if;
  if v_uid is not null and v_uid is distinct from m.uid then return jsonb_build_object('result', 'ignored', 'why', 'uid'); end if;
  f := public.icloud_import_fields(p_change, v_today);
  -- A change that isn't what it says is ignored whole (its version not kept either: the next read tries again).
  if not (f ->> 'ok')::boolean then return jsonb_build_object('result', 'ignored', 'why', f ->> 'why'); end if;
  v_mod := (f ->> 'lastModified')::timestamptz;
  update public.icloud_import_events
     set etag = coalesce(v_etag, etag), last_ics = coalesce(f ->> 'ics', last_ics), refresh = false,
         invitees = coalesce((f ->> 'invitees')::integer, invitees), invited = coalesce((f ->> 'invitees')::integer, invitees) > 0,
         last_modified = coalesce(v_mod, last_modified)
   where id = m.id;

  -- ── An accepted series changed ──
  if v_op = 'plan' then
    if m.entity <> 'plan' then return jsonb_build_object('result', 'ignored', 'why', 'entity'); end if;
    select * into p from public.schedule_blocks x where x.id = m.entity_id and x.user_id = p_user for update;
    if not found then
      if exists (select 1 from public.icloud_outbox o where o.user_id = p_user and o.entity = 'plan' and o.entity_id = m.entity_id
                  and o.import_fields @> array['delete']) then
        return jsonb_build_object('result', 'pending_delete', 'eventId', m.id);
      end if;
      update public.icloud_import_events set state = 'released', deleted_at = now(), deleted_by = 'iphone' where id = m.id;
      return jsonb_build_object('result', 'released', 'eventId', m.id);
    end if;
    v_rule := case when public.icloud_import_rule_ok(p_change -> 'rule') then p_change -> 'rule' end;
    -- A rule the app can't follow (changed on the iPhone): the plan lets go and stays, only in this app.
    if v_rule is null or (f ->> 'minutes')::integer > 1440 or (f ->> 'endDate') is not null then
      update public.icloud_import_events set state = 'released', deleted_at = now(), deleted_by = 'iphone' where id = m.id;
      update public.icloud_import_series set state = 'unsupported', rule = null,
             unsupported = case when v_rule is not null then 'several-days'
                                else coalesce(case when p_change ->> 'unsupported' in (
                                  'not-a-rule', 'several-rules', 'rdate', 'exrule', 'frequency', 'by-time', 'setpos', 'by-month-or-year', 'nth-weekday',
                                  'several-month-days', 'day-after-28', 'combination', 'interval', 'count', 'start-not-in-rule', 'week-start', 'several-days', 'other')
                                  then p_change ->> 'unsupported' end, 'other') end
       where user_id = p_user and calendar_id = m.calendar_id and uid = m.uid
      returning id into s.id;
      -- why: the caller sends the let-go notice (221's notify_icloud_import_changed 'rule_unsupported') for this series.
      return jsonb_build_object('result', 'released', 'eventId', m.id, 'why', 'rule_unsupported', 'seriesId', s.id);
    end if;
    select o.import_fields, o.changed_at into v_pf, v_pat from public.icloud_outbox o
     where o.user_id = p_user and o.entity = 'plan' and o.entity_id = p.id;
    if (f ->> 'title') is distinct from p.title and not public.icloud_import_app_wins(v_pf, v_pat, 'title', v_mod) then
      update public.schedule_blocks set title = f ->> 'title' where id = p.id; v_set := v_set || 'title'::text;
    end if;
    if (f ->> 'notes') is distinct from p.notes and not public.icloud_import_app_wins(v_pf, v_pat, 'notes', v_mod) then
      update public.schedule_blocks set notes = f ->> 'notes' where id = p.id; v_set := v_set || 'notes'::text;
    end if;
    if (case when jsonb_typeof(f -> 'place') = 'object' then f -> 'place' end) is distinct from p.place
       and not public.icloud_import_app_wins(v_pf, v_pat, 'place', v_mod) then
      update public.schedule_blocks set place = case when jsonb_typeof(f -> 'place') = 'object' then f -> 'place' end where id = p.id;
      v_set := v_set || 'place'::text;
    end if;
    if (f ->> 'url') is distinct from p.url and not public.icloud_import_app_wins(v_pf, v_pat, 'url', v_mod) then
      update public.schedule_blocks set url = f ->> 'url' where id = p.id; v_set := v_set || 'url'::text;
    end if;
    if to_jsonb(p.alerts) is distinct from (case when jsonb_typeof(f -> 'alerts') = 'array' then f -> 'alerts' end)
       and not public.icloud_import_app_wins(v_pf, v_pat, 'alerts', v_mod) then
      update public.schedule_blocks
         set alerts = case when jsonb_typeof(f -> 'alerts') = 'array' then array(select x.e::text::integer from jsonb_array_elements(f -> 'alerts') with ordinality as x(e, n) order by x.n) end
       where id = p.id;
      v_set := v_set || 'alerts'::text;
    end if;
    if (f ->> 'travel')::integer is distinct from p.travel_minutes and not public.icloud_import_app_wins(v_pf, v_pat, 'travel', v_mod) then
      update public.schedule_blocks set travel_minutes = (f ->> 'travel')::integer where id = p.id; v_set := v_set || 'travel'::text;
    end if;
    if (f ->> 'showAs') is distinct from p.show_as and not public.icloud_import_app_wins(v_pf, v_pat, 'show_as', v_mod) then
      update public.schedule_blocks set show_as = f ->> 'showAs' where id = p.id; v_set := v_set || 'show_as'::text;
    end if;
    -- The time, zone and rule are the iPhone's alone (the app never writes them: IT022).
    v_time := (f ->> 'time')::time;
    if (p.start_time, p.end_time, p.time_zone, p.repeat_kind, p.days_of_week, p.repeat_interval, p.repeat_unit, p.effective_from,
        p.repeat_count, case when p.repeat_count is null then p.repeat_until end)
       is distinct from (v_time, case when v_time is null then null else (v_time + make_interval(mins => (f ->> 'minutes')::integer))::time end,
                         f ->> 'timeZone', v_rule ->> 'repeat_kind',
                         array(select e::text::integer from jsonb_array_elements(v_rule -> 'days_of_week') e order by 1),
                         (v_rule ->> 'repeat_interval')::integer, v_rule ->> 'repeat_unit', (v_rule ->> 'effective_from')::date,
                         (v_rule ->> 'repeat_count')::integer, (v_rule ->> 'repeat_until')::date) then
      update public.schedule_blocks
         set start_time = v_time,
             end_time = case when v_time is null then null else (v_time + make_interval(mins => (f ->> 'minutes')::integer))::time end,
             busy = v_time is not null, time_zone = f ->> 'timeZone',
             repeat_kind = v_rule ->> 'repeat_kind', days_of_week = array(select e::text::integer from jsonb_array_elements(v_rule -> 'days_of_week') e order by 1),
             repeat_interval = (v_rule ->> 'repeat_interval')::integer, repeat_unit = v_rule ->> 'repeat_unit', repeat_dates = null,
             effective_from = (v_rule ->> 'effective_from')::date, repeat_count = (v_rule ->> 'repeat_count')::integer,
             repeat_until = (v_rule ->> 'repeat_until')::date
       where id = p.id;
      update public.icloud_import_series set rule = v_rule where user_id = p_user and calendar_id = m.calendar_id and uid = m.uid;
      perform public.repeat_days_follow_rule(p.id, v_today, false);
      v_set := v_set || 'rule'::text;
    end if;
    v_days := public.icloud_import_series_days(p_user, m.id, p.id, p_change || jsonb_build_object('lastModified', v_mod), v_today);
    if v_days > 0 then v_set := v_set || 'days'::text; end if;
    return jsonb_build_object('result', case when cardinality(v_set) = 0 then 'same' else 'changed' end, 'eventId', m.id,
                              'fields', to_jsonb(v_set));
  end if;

  -- ── A one-off event changed ──
  if m.entity <> 'slot' then return jsonb_build_object('result', 'ignored', 'why', 'entity'); end if;
  select * into b from public.time_blocks x where x.id = m.entity_id and x.user_id = p_user for update;
  if not found then
    -- Deleted in the app and not sent yet: a delete beats an edit.
    if exists (select 1 from public.icloud_outbox o where o.user_id = p_user and o.entity = 'slot' and o.entity_id = m.entity_id
                and o.import_fields @> array['delete']) then
      return jsonb_build_object('result', 'pending_delete', 'eventId', m.id);
    end if;
    -- Its item is gone without a delete waiting (Keep of a held delete, a Don't send): the event comes back as an item.
    select x.task_id, x.slot_id into v_task, v_slot from public.icloud_import_make_item(p_user, c.category, f, v_today) x;
    update public.icloud_import_events set entity_id = v_slot, task_id = v_task where id = m.id;
    return jsonb_build_object('result', 'recreated', 'eventId', m.id, 'entityId', v_slot, 'taskId', v_task);
  end if;
  if b.task_id is not null then
    select * into t from public.tasks x where x.id = b.task_id and x.user_id = p_user for update;
  end if;
  select o.import_fields, o.changed_at into v_pf, v_pat from public.icloud_outbox o
   where o.user_id = p_user and o.entity = 'slot' and o.entity_id = b.id;
  if (f ->> 'title') is distinct from coalesce(t.title, b.title) and not public.icloud_import_app_wins(v_pf, v_pat, 'title', v_mod) then
    if t.id is not null then update public.tasks set title = f ->> 'title' where id = t.id; end if;
    update public.time_blocks set title = f ->> 'title' where id = b.id and title is distinct from f ->> 'title';
    v_set := v_set || 'title'::text;
  end if;
  if t.id is not null and (f ->> 'notes') is distinct from t.description and not public.icloud_import_app_wins(v_pf, v_pat, 'notes', v_mod) then
    update public.tasks set description = f ->> 'notes' where id = t.id; v_set := v_set || 'notes'::text;
  end if;
  v_time := (f ->> 'time')::time;
  v_end := (f ->> 'endDate')::date;
  if ((b.date, b.start_time) is distinct from ((f ->> 'date')::date, v_time)
      or (v_time is not null and b.duration_minutes is distinct from (f ->> 'minutes')::integer)
      or (v_time is null and b.end_date is distinct from v_end))
     and not public.icloud_import_app_wins(v_pf, v_pat, 'time', v_mod) then
    update public.time_blocks
       set date = (f ->> 'date')::date, start_time = v_time,
           duration_minutes = case when v_time is null then least(duration_minutes, 1440) else (f ->> 'minutes')::integer end,
           busy = v_time is not null
     where id = b.id;
    -- The end day as read (after the move: time_block_span keeps a span's length when only the start moves).
    if v_time is null then
      update public.time_blocks set end_date = v_end where id = b.id and end_date is distinct from v_end;
    end if;
    v_set := v_set || 'time'::text;
  end if;
  if v_time is not null and (f ->> 'timeZone') is distinct from b.time_zone and not public.icloud_import_app_wins(v_pf, v_pat, 'zone', v_mod) then
    update public.time_blocks set time_zone = f ->> 'timeZone' where id = b.id; v_set := v_set || 'zone'::text;
  end if;
  if (case when jsonb_typeof(f -> 'place') = 'object' then f -> 'place' end) is distinct from b.place
     and not public.icloud_import_app_wins(v_pf, v_pat, 'place', v_mod) then
    update public.time_blocks set place = case when jsonb_typeof(f -> 'place') = 'object' then f -> 'place' end where id = b.id;
    v_set := v_set || 'place'::text;
  end if;
  if (f ->> 'url') is distinct from b.url and not public.icloud_import_app_wins(v_pf, v_pat, 'url', v_mod) then
    update public.time_blocks set url = f ->> 'url' where id = b.id; v_set := v_set || 'url'::text;
  end if;
  if to_jsonb(b.alerts) is distinct from (case when jsonb_typeof(f -> 'alerts') = 'array' then f -> 'alerts' end)
     and not public.icloud_import_app_wins(v_pf, v_pat, 'alerts', v_mod) then
    update public.time_blocks
       set alerts = case when jsonb_typeof(f -> 'alerts') = 'array' then array(select x.e::text::integer from jsonb_array_elements(f -> 'alerts') with ordinality as x(e, n) order by x.n) end
     where id = b.id;
    v_set := v_set || 'alerts'::text;
  end if;
  if (f ->> 'travel')::integer is distinct from b.travel_minutes and not public.icloud_import_app_wins(v_pf, v_pat, 'travel', v_mod) then
    update public.time_blocks set travel_minutes = (f ->> 'travel')::integer where id = b.id; v_set := v_set || 'travel'::text;
  end if;
  if (f ->> 'showAs') is distinct from b.show_as and not public.icloud_import_app_wins(v_pf, v_pat, 'show_as', v_mod) then
    update public.time_blocks set show_as = f ->> 'showAs' where id = b.id; v_set := v_set || 'show_as'::text;
  end if;
  return jsonb_build_object('result', case when cardinality(v_set) = 0 then 'same' else 'changed' end, 'eventId', m.id,
                            'fields', to_jsonb(v_set));
end;
$$;
revoke all on function public.apply_icloud_import(uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.apply_icloud_import(uuid, uuid, jsonb, text) to service_role;

-- ── G. What the browser may call ─────────────────────────────────────────────
-- Which rows are iPhone events (linked), for the marks on every list (useImportMarks): the calendar's name and colour,
-- read-only and shared (D10), hidden (D8: its calendar un-ticked — the browser leaves it out of its views; nothing is
-- deleted), the invitee count and whether the owner's Send waits (D11). Never an address, a UID or a version.
-- D11 names the change waiting (guardian review, 07.12.2026: Send must confirm exactly what was shown): for a mark
-- whose Send waits, the queue row waiting — its entity and id (for a series that may be one of its day slots, not the
-- plan) and its requested_at, which the Send hands back as p_seen. The oldest waits first; the next shows once it is
-- answered. Null when nothing waits.
drop function if exists public.app_icloud_import_marks();
create or replace function public.app_icloud_import_marks()
returns table (entity text, entity_id uuid, task_id uuid, calendar_name text, calendar_color text, read_only boolean,
               calendar_id uuid, shared boolean, hidden boolean, invitees integer, confirm_needed boolean,
               waiting_entity text, waiting_id uuid, waiting_requested_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select m.entity, m.entity_id, m.task_id, c.name, c.color, c.read_only, c.id, c.shared, not c.picked, m.invitees,
         w.entity is not null, w.entity, w.entity_id, w.requested_at
    from public.icloud_import_events m
    join public.icloud_import_calendars c on c.id = m.calendar_id and c.user_id = m.user_id
    left join lateral (
      select o.entity, o.entity_id, o.requested_at from public.icloud_outbox o
       where m.invitees > 0 and o.user_id = m.user_id and o.import_fields is not null
         and o.invitees_ok_at is distinct from o.requested_at
         and ((o.entity = m.entity and o.entity_id = m.entity_id)
              -- A day of a series: a slot of its plan, or a day the app split off (icloud_import_days).
              or (m.entity = 'plan' and o.entity = 'slot'
                  and (exists (select 1 from public.time_blocks b where b.id = o.entity_id and b.user_id = m.user_id
                                 and b.schedule_block_id = m.entity_id)
                       or exists (select 1 from public.icloud_import_days d where d.user_id = m.user_id
                                    and d.event_id = m.id and d.slot_id = o.entity_id))))
       order by o.requested_at, o.id
       limit 1
    ) w on true
   where m.user_id = (select auth.uid()) and (select public.is_app_user())
     and (m.state = 'linked'
          -- Undo of a deleted event, waiting to be put back: its item is in the app again, and an invited one needs its
          -- Send (guardian review, 07.12.2026) — asked at Undo time from this mark, never a silent 7-day wait.
          or (m.state = 'deleted' and exists (select 1 from public.icloud_outbox o
                                               where o.user_id = m.user_id and o.entity = m.entity and o.entity_id = m.entity_id
                                                 and o.import_fields @> array['restore'])))
   order by m.entity, m.entity_id
$$;
revoke all on function public.app_icloud_import_marks() from public, anon;
grant execute on function public.app_icloud_import_marks() to authenticated;

-- D11 (owner: "11- why read only? bring them."; the lead's rule: every change or delete of an event with invitees
-- first asks "This event has N invitees. iCloud will send them an update in your name. Send?"): the owner's answer
-- for the change waiting now. Send = this change may go (only while nothing newer is queued: invitees_ok_at =
-- requested_at); Don't send = it is dropped, and the event is read again as the iPhone has it (refresh). Only the
-- caller's own queue row of an event with invitees; nothing else is ever written by this.
-- p_seen (guardian review, 07.12.2026): the waiting row's requested_at the owner was shown (the marks'
-- waiting_requested_at). When the row has moved on since — a newer change merged into it — the answer is 'changed' and
-- nothing is set: a Send (or Don't send) never covers a change the owner did not see. p_seen is required (guardian
-- review, 08.12.2026): a null is refused, so no call can answer for "whatever waits now".
drop function if exists public.app_icloud_import_confirm(text, uuid, boolean);
drop function if exists public.app_icloud_import_confirm(text, uuid, boolean, timestamptz);
create or replace function public.app_icloud_import_confirm(p_entity text, p_id uuid, p_send boolean, p_seen timestamptz)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  o      public.icloud_outbox%rowtype;
  m      public.icloud_import_events%rowtype;
  v_plan uuid;
begin
  if v_user is null or not coalesce(public.is_app_user(), false) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_entity is null or p_entity not in ('slot', 'plan') or p_id is null or p_send is null or p_seen is null then
    raise exception 'app_icloud_import_confirm: a slot or a plan, its id, Send or not, and the change shown' using errcode = '22023';
  end if;
  select * into o from public.icloud_outbox x
   where x.user_id = v_user and x.entity = p_entity and x.entity_id = p_id and x.import_fields is not null for update;
  if not found then return 'nothing'; end if;
  if p_seen is distinct from o.requested_at then return 'changed'; end if;
  select * into m from public.icloud_import_events e
   where e.user_id = v_user and e.entity = p_entity and e.entity_id = p_id
     and (e.state = 'linked' or (e.state = 'deleted' and o.import_fields @> array['restore']));
  if not found and p_entity = 'slot' then
    select b.schedule_block_id into v_plan from public.time_blocks b where b.id = p_id and b.user_id = v_user;
    if v_plan is null then
      select e.entity_id into v_plan from public.icloud_import_days d join public.icloud_import_events e on e.id = d.event_id
       where d.user_id = v_user and d.slot_id = p_id;
    end if;
    select * into m from public.icloud_import_events e
     where e.user_id = v_user and e.entity = 'plan' and e.entity_id = v_plan and e.state = 'linked';
  end if;
  if m.id is null or m.invitees = 0 then return 'not_needed'; end if;
  if p_send then
    update public.icloud_outbox set invitees_ok_at = requested_at, next_try_at = now(), last_error = null where id = o.id;
    return 'confirmed';
  end if;
  delete from public.icloud_outbox where id = o.id;
  -- Don't send: an edit is dropped and the event read again as the iPhone has it; an Undo that is not put back leaves the
  -- item in the app only, no longer following the deleted event.
  if m.state = 'deleted' then
    update public.icloud_import_events set state = 'released' where id = m.id;
  else
    update public.icloud_import_events set refresh = true where id = m.id;
  end if;
  return 'dropped';
end;
$$;
revoke all on function public.app_icloud_import_confirm(text, uuid, boolean, timestamptz) from public, anon;
grant execute on function public.app_icloud_import_confirm(text, uuid, boolean, timestamptz) to authenticated;

-- A Send is never buried (owner-critic, 07.12.2026: Undo of an invited event must not wait 7 days silently). The drain
-- parks a row waiting for D11's Send 7 days ahead (next_try_at, "Waiting for your Send"); when the Send lands while a
-- drain that read the row before it is still running, that drain's park would come after the Send and hold a confirmed
-- change for a week. A row whose Send names exactly its stored change (invitees_ok_at = requested_at) is never parked:
-- it stays due, so the next drain sends it. Only the park is undone — a failed try (attempts moves on) keeps its retry
-- time, and the drain still checks the Send itself before every write.
create or replace function public.icloud_import_send_due()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.import_fields is not null and new.held_at is null and new.invitees_ok_at is not null
     and new.invitees_ok_at = new.requested_at and new.attempts = old.attempts
     and (new.last_error = 'Waiting for your Send' or new.next_try_at > now() + interval '2 days') then
    new.next_try_at := now();
    new.last_error := null;
  end if;
  return new;
end;
$$;
revoke all on function public.icloud_import_send_due() from public, anon, authenticated;
drop trigger if exists trg_icloud_import_send_due on public.icloud_outbox;
create trigger trg_icloud_import_send_due
  before update on public.icloud_outbox
  for each row execute function public.icloud_import_send_due();

-- The guard on deletes the app sends (icloud-calendar holds the rest: held_at): 20 an hour and 60 an Oslo day
-- (guardian review, 07.12.2026: a stolen session must not delete 19 an hour for ever). Room left now. A row put back by
-- Undo is linked again and no longer counts.
create or replace function public.icloud_import_delete_room(p_user uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(0, least(
    20 - (select count(*)::integer from public.icloud_import_events e
           where e.user_id = p_user and e.deleted_by = 'app' and e.state = 'deleted'
             and e.deleted_at > now() - interval '1 hour'),
    60 - (select count(*)::integer from public.icloud_import_events e
           where e.user_id = p_user and e.deleted_by = 'app' and e.state = 'deleted'
             and e.deleted_at >= (((now() at time zone 'Europe/Oslo')::date)::timestamp at time zone 'Europe/Oslo'))))
$$;
revoke all on function public.icloud_import_delete_room(uuid) from public, anon, authenticated;
grant execute on function public.icloud_import_delete_room(uuid) to service_role;

-- Held deletes: Send (after a fresh sign-in, checked by icloud-calendar) lets them go past the hour's 20; Keep drops
-- them and the events come back into the app on the next read (refresh). Answers how many rows.
create or replace function public.icloud_import_release_held(p_user uuid, p_send boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer := 0;
begin
  if p_user is null or p_send is null then return 0; end if;
  if p_send then
    update public.icloud_outbox set held_at = null, held_released = true, next_try_at = now()
     where user_id = p_user and held_at is not null and import_fields is not null;
    get diagnostics n = row_count;
    return n;
  end if;
  update public.icloud_import_events e set refresh = true
    from public.icloud_outbox o
   where o.user_id = p_user and o.held_at is not null and o.import_fields is not null
     and e.user_id = p_user and e.entity = o.entity and e.entity_id = o.entity_id and e.state = 'linked';
  delete from public.icloud_outbox where user_id = p_user and held_at is not null and import_fields is not null;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.icloud_import_release_held(uuid, boolean) from public, anon, authenticated;
grant execute on function public.icloud_import_release_held(uuid, boolean) to service_role;

-- ── H. A day that passed (D5) ────────────────────────────────────────────────
-- An iPhone event's day that passed unticked closes as missed (156's rule: cancelled, closed_reason 'missed', at the
-- last second of its last day) — never carried over. A deleted object's copy goes after its 30 days of Undo. The
-- browser (through app_repeat_days_today) acts only on its own account, and never closes a day that hasn't passed in
-- Europe/Oslo. Answers how many it closed.
create or replace function public.icloud_import_day_rules(p_user uuid, p_today date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := coalesce((select auth.uid()), p_user);
  v_today date := least(coalesce(p_today, (now() at time zone 'Europe/Oslo')::date), (now() at time zone 'Europe/Oslo')::date);
  n       integer := 0;
begin
  if v_user is null then return 0; end if;
  with due as (
    select m.task_id, public.icloud_import_last_day(b) as last_day
      from public.icloud_import_events m
      join public.time_blocks b on b.id = m.entity_id and b.user_id = m.user_id
     where m.user_id = v_user and m.entity = 'slot' and m.state = 'linked' and m.task_id is not null
  ), closed as (
    update public.tasks t
       set status = 'cancelled', closed_reason = 'missed',
           completed_at = ((due.last_day + 1)::timestamp at time zone 'Europe/Oslo') - interval '1 second'
      from due
     where t.id = due.task_id and t.user_id = v_user and t.status in ('open', 'in_progress', 'waiting') and due.last_day < v_today
    returning t.id
  )
  select count(*)::integer into n from closed;
  update public.icloud_import_events set last_ics = null
   where user_id = v_user and state = 'deleted' and deleted_at < now() - interval '30 days' and last_ics is not null;
  return n;
end;
$$;
revoke all on function public.icloud_import_day_rules(uuid, date) from public, anon;
grant execute on function public.icloud_import_day_rules(uuid, date) to authenticated, service_role;

-- 167's repeat_days_run + two lines: an account with iPhone events is visited, and their days that passed close.
create or replace function public.repeat_days_run(p_today date default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today   date := coalesce(p_today, (now() at time zone 'Europe/Oslo')::date);
  u         uuid;
  r         jsonb;
  v_users   integer := 0;
  v_missed  integer := 0;
  v_created integer := 0;
  v_failed  integer := 0;
  v_skipped integer := 0;
  v_lock    boolean := to_regclass('public.app_allowed_users') is not null;
  v_allowed boolean;
begin
  for u in select x.user_id from (
             select s.user_id from public.schedule_blocks s
             union
             select t.user_id from public.tasks t
              where t.occurrence_date is not null and t.status in ('open', 'in_progress', 'waiting')
             union
             select t.user_id from public.tasks t
              where (t.hevy_routine_id is not null or t.source_type = 'training_session')
                and t.first_plan_date + 7 <= v_today
                and (t.status in ('open', 'in_progress', 'waiting') or (t.status = 'cancelled' and t.closed_reason = 'missed'))
             union
             select m.user_id from public.icloud_import_events m where m.state <> 'released'
           ) x
           where exists (select 1 from auth.users a where a.id = x.user_id)
           order by 1 loop
    -- The owner lock (139): only an account that may use the app.
    if v_lock then
      execute 'select exists (select 1 from public.app_allowed_users where user_id = $1)' into v_allowed using u;
      continue when not v_allowed;
    end if;
    begin
      r := public.repeat_days_for_user(u, v_today);
      v_missed := v_missed + public.icloud_import_day_rules(u, v_today);
      v_users := v_users + 1;
      v_missed := v_missed + coalesce((r ->> 'missed')::integer, 0);
      v_created := v_created + coalesce((r ->> 'created')::integer, 0);
      v_failed := v_failed + coalesce((r ->> 'failed')::integer, 0);
      v_skipped := v_skipped + coalesce((r ->> 'skipped')::integer, 0);
    exception when others then
      v_failed := v_failed + 1;
      raise warning 'repeat_days: an account''s run failed (%)', sqlstate;
    end;
  end loop;
  return jsonb_build_object('today', v_today, 'users', v_users, 'missed', v_missed, 'created', v_created,
                            'failed', v_failed, 'skipped', v_skipped);
end;
$$;
revoke all on function public.repeat_days_run(date) from public, anon, authenticated;

-- 156's app_repeat_days_today + one line: the app's call closes its iPhone events' days that passed too.
create or replace function public.app_repeat_days_today(p_today date default null)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user  uuid := auth.uid();
  v_oslo  date := (now() at time zone 'Europe/Oslo')::date;
  v_today date;
begin
  if v_user is null then raise exception 'app_repeat_days_today: not signed in' using errcode = '28000'; end if;
  v_today := case when p_today between v_oslo - 1 and v_oslo + 1 then p_today else v_oslo end;
  perform public.icloud_import_day_rules(v_user, v_today);
  return public.repeat_days_for_user(v_user, v_today) || jsonb_build_object('today', v_today);
end;
$$;
revoke all on function public.app_repeat_days_today(date) from public, anon;
grant execute on function public.app_repeat_days_today(date) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.repeat_days_run(date) to service_role';
  end if;
end $$;

-- ── A (the save). 193's app_save_item + the span lines (220): endDate and a length over 24 hours for an iPhone
-- calendar's event; every other item keeps 080's day at most (verify-db-icloud-import compares the bodies).
create or replace function public.app_save_item(p_item jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user      uuid := auth.uid();
  v_title     text := btrim(coalesce(p_item ->> 'title', ''));
  v_notes     text := nullif(btrim(coalesce(p_item ->> 'notes', '')), '');
  v_domain    text := coalesce(nullif(p_item ->> 'domain', ''), 'personal');
  v_priority  text := coalesce(nullif(p_item ->> 'priority', ''), 'medium');
  v_date      date := nullif(p_item ->> 'date', '')::date;
  v_time      time := nullif(p_item ->> 'time', '')::time;
  v_minutes   integer := nullif(p_item ->> 'durationMinutes', '')::integer;
  v_dl_date   date := nullif(p_item #>> '{deadline,date}', '')::date;
  v_dl_time   time := nullif(p_item #>> '{deadline,time}', '')::time;
  v_repeat    jsonb := case when jsonb_typeof(p_item -> 'repeat') = 'object' then p_item -> 'repeat' end;
  v_google    text := coalesce(nullif(p_item ->> 'google', ''), 'none');
  v_connected boolean := coalesce((p_item ->> 'googleConnected')::boolean, true);
  v_today     date := coalesce(nullif(p_item ->> 'today', '')::date, (now() at time zone 'Europe/Oslo')::date);
  v_section   text := nullif(p_item ->> 'section', '');
  v_scope     text := coalesce(nullif(p_item ->> 'scope', ''), 'item');
  v_task_id   uuid := nullif(p_item ->> 'taskId', '')::uuid;
  v_block_id  uuid := nullif(p_item ->> 'blockId', '')::uuid;
  v_plan_id   uuid := nullif(p_item ->> 'scheduleBlockId', '')::uuid;
  v_occ       date := nullif(p_item ->> 'occurrenceDate', '')::date;
  v_list_raw  text := nullif(p_item ->> 'googleTaskList', '');
  v_labels    text[] := case when jsonb_typeof(p_item -> 'labels') = 'array' then array(
                          select e #>> '{}' from jsonb_array_elements(p_item -> 'labels') e where jsonb_typeof(e) = 'string') end;
  -- 183: the sheet's zone; one the database doesn't know is left out (an edit keeps the item's, a new item takes
  -- the phone's or the home zone) — a phone reporting an old name never fails a save.
  v_zone      text := case when public.time_zone_ok(btrim(p_item ->> 'timeZone')) then btrim(p_item ->> 'timeZone') end;
  -- 186: the sheet's place — no 'place' key: keep the item's; null: none; an object: checked below.
  v_has_place boolean := p_item ? 'place';
  v_place     jsonb := case when jsonb_typeof(p_item -> 'place') = 'object' then p_item -> 'place' end;
  v_old_place jsonb;  -- a repeat turned into a one-off: the place it had
  -- 193: the item's calendar fields — a key left out: keep the item's; null: none of its own (alerts: the area's,
  -- showAs: by its length, travelMinutes: automatic, repeatEnd: never); a value: checked below.
  v_has_alerts boolean := p_item ? 'alerts';
  v_alerts     integer[];
  v_has_show   boolean := p_item ? 'showAs';
  v_show       text := nullif(p_item ->> 'showAs', '');
  v_has_url    boolean := p_item ? 'url';
  v_url        text := nullif(btrim(coalesce(p_item ->> 'url', '')), '');
  v_has_travel boolean := p_item ? 'travelMinutes';
  v_travel     integer;
  v_has_end    boolean := p_item ? 'repeatEnd';
  v_until      date;
  v_count      integer;
  v_old_alerts integer[];  -- the one-off a repeat was (or the repeat a one-off was): its fields
  v_old_show   text;
  v_old_url    text;
  v_old_travel integer;
  v_src_type  text := nullif(p_item #>> '{source,type}', '');
  v_src_raw   text := nullif(p_item #>> '{source,id}', '');
  -- The sheet's extras: the slot's (and a repeat's) look, a window's start,
  -- the slot's own origin (time_blocks' vocabulary, a TV episode's numbers).
  v_cat_in    text := nullif(p_item ->> 'category', '');
  v_color_in  text := nullif(p_item ->> 'color', '');
  v_has_start boolean := p_item ? 'startDate';
  v_start     date := nullif(p_item ->> 'startDate', '')::date;
  v_bsrc      jsonb := case when jsonb_typeof(p_item -> 'blockSource') = 'object' then p_item -> 'blockSource' end;
  v_bsrc_type text;
  v_bsrc_id   uuid;
  v_season    integer;
  v_episode   integer;
  v_uuid_re   constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_list      uuid;
  v_src_id    uuid;
  t           public.tasks%rowtype;
  b           public.time_blocks%rowtype;
  p           public.schedule_blocks%rowtype;
  v_created   boolean := false;
  v_sync_was  boolean := false;
  v_sync      boolean;
  v_want_blk  boolean;
  v_busy      boolean;
  v_drop      uuid;
  v_replaced_task uuid;
  v_replaced_plan uuid;
  v_replaced_event text;
  v_kind      text;
  v_days      integer[];
  v_interval  integer;
  v_unit      text;
  v_dates     date[];
  v_starts    date;
  v_end       time;
  v_category  text;
  v_task_src  text;
  v_is_occ    boolean := false;
  v_due_date  date;
  v_due_time  time;
  v_day_task  uuid;
  v_plan_target text;
  v_day_link  record;
  v_day_plan  uuid;
  v_keep_start boolean := false;
  -- 220: an iPhone calendar's event over several days (D9). endDate: an all-day item's last day (included); a key
  -- left out keeps the item's span (its start moved, its length kept). A timed item's span is its length.
  v_has_span  boolean := p_item ? 'endDate';
  v_span_end  date := nullif(p_item ->> 'endDate', '')::date;
begin
  v_created := v_task_id is null and v_block_id is null and v_plan_id is null;
  if v_user is null then
    raise exception 'app_save_item: not signed in' using errcode = '28000';
  end if;
  if v_title = '' then
    raise exception 'A title is needed' using errcode = 'IT001';
  end if;
  if v_domain not in ('personal', 'work', 'media') or v_priority not in ('low', 'medium', 'high')
     or v_google not in ('tasks', 'calendar', 'both', 'none') or v_scope not in ('item', 'day', 'all') then
    raise exception 'app_save_item: unknown domain, priority, Google target or scope' using errcode = '22023';
  end if;
  if v_list_raw ~ v_uuid_re then v_list := v_list_raw::uuid; end if;
  if v_src_raw ~ v_uuid_re then v_src_id := v_src_raw::uuid; end if;
  if v_bsrc is not null then
    v_bsrc_type := public.item_block_source(nullif(v_bsrc ->> 'type', ''));
    if (v_bsrc ->> 'id') ~ v_uuid_re then v_bsrc_id := (v_bsrc ->> 'id')::uuid; end if;
    v_season := nullif(v_bsrc ->> 'seasonNumber', '')::integer;
    v_episode := nullif(v_bsrc ->> 'episodeNumber', '')::integer;
  end if;
  if v_cat_in is not null and v_cat_in not in ('daily', 'training', 'media', 'games', 'work', 'projects', 'football', 'other') then v_cat_in := null; end if;
  if v_time is null then v_minutes := null; end if;
  if v_minutes is not null and (v_minutes < 1 or v_minutes > case when v_repeat is null or v_scope = 'day' then 527040 else 1440 end) then
    raise exception 'A length is 1 minute to 24 hours' using errcode = 'IT005';
  end if;
  if v_section is not null and v_section not in ('inbox', 'today', 'backlog') then v_section := null; end if;
  if v_has_place and jsonb_typeof(p_item -> 'place') not in ('object', 'null') then
    raise exception 'That place can''t be saved' using errcode = '22023';
  end if;
  if v_place is not null and (v_place = '{}'::jsonb or not public.place_ok(v_place)) then
    raise exception 'That place can''t be saved' using errcode = '22023';
  end if;
  -- 193: each calendar field checked where it enters, by the columns' own rules (item_alerts_ok, item_url_ok, the
  -- travel and Show As lists) — a value that fails stops the save with a message, never dropped without a word.
  if v_has_alerts and (jsonb_typeof(p_item -> 'alerts') not in ('array', 'null')
     or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_item -> 'alerts') = 'array' then p_item -> 'alerts' else '[]'::jsonb end) e
                 where jsonb_typeof(e) <> 'number' or e::text !~ '^[0-9]{1,5}$')) then
    raise exception 'Those alerts can''t be saved' using errcode = '22023';
  end if;
  if jsonb_typeof(p_item -> 'alerts') = 'array' then
    v_alerts := array(select x.e::text::integer from jsonb_array_elements(p_item -> 'alerts') with ordinality as x(e, n) order by x.n);
    if not public.item_alerts_ok(v_alerts) then
      raise exception 'Those alerts can''t be saved' using errcode = '22023';
    end if;
  end if;
  if v_has_show and (jsonb_typeof(p_item -> 'showAs') not in ('string', 'null') or v_show not in ('busy', 'free')) then
    raise exception 'Show As is Busy or Free' using errcode = '22023';
  end if;
  if v_has_url and (jsonb_typeof(p_item -> 'url') not in ('string', 'null') or (v_url is not null and not public.item_url_ok(v_url))) then
    raise exception 'That link can''t be saved: a web address starting with https:// (at most 2048 characters)' using errcode = '22023';
  end if;
  if v_has_travel and (jsonb_typeof(p_item -> 'travelMinutes') not in ('number', 'null')
     or (jsonb_typeof(p_item -> 'travelMinutes') = 'number'
         and ((p_item ->> 'travelMinutes') !~ '^[0-9]{1,3}$' or (p_item ->> 'travelMinutes')::integer not in (0, 5, 15, 30, 60, 90, 120)))) then
    raise exception 'That travel time can''t be saved' using errcode = '22023';
  end if;
  if jsonb_typeof(p_item -> 'travelMinutes') = 'number' then v_travel := (p_item ->> 'travelMinutes')::integer; end if;
  if v_has_end and jsonb_typeof(p_item -> 'repeatEnd') not in ('object', 'null') then
    raise exception 'End Repeat is never, a day or a number of times' using errcode = '22023';
  end if;
  if jsonb_typeof(p_item -> 'repeatEnd') = 'object' then
    if exists (select 1 from jsonb_object_keys(p_item -> 'repeatEnd') k where k not in ('until', 'count'))
       or ((p_item -> 'repeatEnd') ? 'until') = ((p_item -> 'repeatEnd') ? 'count')
       or ((p_item -> 'repeatEnd') ? 'until' and coalesce(p_item #>> '{repeatEnd,until}', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
       or ((p_item -> 'repeatEnd') ? 'count' and (jsonb_typeof(p_item #> '{repeatEnd,count}') <> 'number'
           or (p_item #>> '{repeatEnd,count}') !~ '^[0-9]{1,3}$' or (p_item #>> '{repeatEnd,count}')::integer not between 1 and 999)) then
      raise exception 'End Repeat is never, a day or 1 to 999 times' using errcode = '22023';
    end if;
    v_until := (p_item #>> '{repeatEnd,until}')::date;
    v_count := (p_item #>> '{repeatEnd,count}')::integer;
  end if;

  -- 156: a repeat sent with a day's task (its sheet opened from a list) is
  -- that day's repeat — All days of it, never a second repeat; its start stays.
  if v_repeat is not null and v_scope <> 'day' and v_plan_id is null and v_task_id is not null then
    select x.schedule_block_id into v_day_plan from public.tasks x
     where x.id = v_task_id and x.user_id = v_user and x.occurrence_date is not null
       and exists (select 1 from public.schedule_blocks s where s.id = x.schedule_block_id);
    if v_day_plan is not null then
      v_plan_id := v_day_plan;
      v_scope := 'all';
      v_task_id := null;
      v_block_id := null;
      v_keep_start := true;
    end if;
  end if;

  -- ── A repeating item's rule ────────────────────────────────────────────
  if v_repeat is not null and v_scope <> 'day' then
    v_kind := coalesce(nullif(v_repeat ->> 'kind', ''), 'weekly');
    v_days := coalesce(array(select distinct x::integer from jsonb_array_elements_text(coalesce(v_repeat -> 'daysOfWeek', '[]'::jsonb)) x order by 1), '{}');
    v_interval := nullif(v_repeat ->> 'interval', '')::integer;
    v_unit := nullif(v_repeat ->> 'unit', '');
    v_dates := coalesce(array(select distinct x::date from jsonb_array_elements_text(coalesce(v_repeat -> 'dates', '[]'::jsonb)) x order by 1), '{}');
    v_starts := coalesce(nullif(v_repeat ->> 'startsOn', '')::date, v_date, v_today);
    -- One shape per meaning (planModal.config.repeatRowFromForm).
    if v_kind = 'interval' and coalesce(v_interval, 1) = 1 then
      if v_unit = 'week' then v_kind := 'weekly';
      elsif v_unit = 'month' then v_kind := 'monthly';
      elsif v_unit = 'day' then v_kind := 'weekly'; v_days := array[0, 1, 2, 3, 4, 5, 6];
      end if;
    end if;
    if v_kind = 'weekly' then
      if cardinality(v_days) = 0 then raise exception 'Pick at least one day' using errcode = 'IT006'; end if;
      v_interval := null; v_unit := null; v_dates := null;
    elsif v_kind = 'monthly' then
      v_days := v_days[1:1]; v_interval := null; v_unit := null; v_dates := null;
    elsif v_kind = 'interval' then
      v_dates := null;
      if v_unit = 'day' then v_days := '{}';
      elsif v_unit = 'month' then v_days := v_days[1:1];
      end if;
    elsif v_kind = 'dates' then
      if cardinality(v_dates) = 0 then raise exception 'Pick at least one date' using errcode = 'IT006'; end if;
      v_days := '{}'; v_interval := null; v_unit := null;
      v_starts := least(v_starts, v_dates[1]);
    else
      raise exception 'app_save_item: unknown repeat kind' using errcode = '22023';
    end if;
    v_end := case when v_time is null then null else (v_time + make_interval(mins => coalesce(v_minutes, 15)))::time end;
    v_busy := v_time is not null and v_minutes is not null;

    if v_plan_id is not null then
      select * into p from public.schedule_blocks s where s.id = v_plan_id and s.user_id = v_user for update;
      if not found then raise exception 'This repeating item is not there any more' using errcode = 'IT004'; end if;
      if v_keep_start then v_starts := least(p.effective_from, coalesce(v_dates[1], p.effective_from)); end if;
      if (v_has_end and v_until < v_starts) or (not v_has_end and p.repeat_count is null and p.repeat_until < v_starts) then
        raise exception 'The repeat ends before it starts: pick a later End Repeat' using errcode = 'IT007';
      end if;
      update public.schedule_blocks set
        title = v_title, notes = v_notes, domain = v_domain, priority = v_priority,
        days_of_week = v_days, repeat_kind = v_kind, repeat_interval = v_interval, repeat_unit = v_unit, repeat_dates = v_dates,
        effective_from = v_starts, start_time = v_time, end_time = v_end, busy = v_busy,
        category = coalesce(v_cat_in, p.category), color = coalesce(v_color_in, p.color),
        time_zone = coalesce(v_zone, p.time_zone),
        place = case when v_has_place then v_place else p.place end,
        alerts = case when v_has_alerts then v_alerts else p.alerts end,
        show_as = case when v_has_show then v_show else p.show_as end,
        url = case when v_has_url then v_url else p.url end,
        travel_minutes = case when v_has_travel then v_travel else p.travel_minutes end,
        repeat_until = case when v_has_end then v_until else p.repeat_until end,
        repeat_count = case when v_has_end then v_count else p.repeat_count end,
        google_target = v_google, updated_at = now()
      where id = v_plan_id;
    else
      v_task_src := public.item_task_source(v_src_type);
      v_category := coalesce(v_cat_in, public.item_default_category(v_domain, v_task_src));
      -- A one-off item turned into a repeat: its slot's category stays.
      if v_task_id is not null and v_cat_in is null then
        select * into b from public.time_blocks x where x.task_id = v_task_id and x.user_id = v_user;
        if found then v_category := b.category; end if;
      end if;
      if v_until < v_starts then
        raise exception 'The repeat ends before it starts: pick a later End Repeat' using errcode = 'IT007';
      end if;
      -- 193: a one-off turned into a repeat keeps its calendar fields, as it keeps its place.
      if v_task_id is not null then
        select x.alerts, x.show_as, x.url, x.travel_minutes into v_old_alerts, v_old_show, v_old_url, v_old_travel
          from public.time_blocks x where x.task_id = v_task_id and x.user_id = v_user;
      end if;
      insert into public.schedule_blocks (user_id, title, notes, domain, priority, days_of_week, repeat_kind, repeat_interval,
                                          repeat_unit, repeat_dates, effective_from, start_time, end_time, busy, color, category,
                                          google_target, time_zone, place, alerts, show_as, url, travel_minutes,
                                          repeat_until, repeat_count)
      values (v_user, v_title, v_notes, v_domain, v_priority, v_days, v_kind, v_interval, v_unit, v_dates, v_starts,
              v_time, v_end, v_busy, coalesce(v_color_in, 'blue'), v_category, v_google, coalesce(v_zone, ''),
              case when v_has_place then v_place
                   else coalesce((select x.place from public.time_blocks x where x.task_id = v_task_id and x.user_id = v_user), '{}'::jsonb) end,
              case when v_has_alerts then v_alerts else v_old_alerts end, case when v_has_show then v_show else v_old_show end,
              case when v_has_url then v_url else v_old_url end, case when v_has_travel then v_travel else v_old_travel end,
              v_until, v_count)
      returning id into v_plan_id;
      if v_task_id is not null then
        -- The one-off it was: its slot goes with it (ON DELETE CASCADE), and the
        -- outboxes queue its Google Task and event for removal (the browser
        -- removes the event right away too: replacedEventId).
        select x.google_calendar_event_id into v_replaced_event from public.time_blocks x where x.task_id = v_task_id;
        delete from public.tasks where id = v_task_id and user_id = v_user;
        if found then v_replaced_task := v_task_id; else v_replaced_event := null; end if;
      end if;
    end if;
    -- 156: its untouched days from today on follow the rule, and today's task
    -- is made now when the repeat has today (the job would make it within the hour).
    v_day_task := public.repeat_days_follow_rule(v_plan_id, v_today, v_connected);
    -- Only a day still waiting for its Google Task is worth waiting for (a
    -- series moving to Google Tasks goes once it is there); one ticked or not
    -- on Google Tasks: nothing to wait for.
    select x.id into v_day_task from public.tasks x
     where x.id = v_day_task and x.status in ('open', 'in_progress', 'waiting') and x.google_sync_enabled;
    return jsonb_build_object('taskId', null, 'blockId', null, 'scheduleBlockId', v_plan_id, 'created', v_created,
                              'replacedTaskId', v_replaced_task, 'replacedEventId', v_replaced_event, 'occurrence', false,
                              'dayTaskId', v_day_task, 'calendarFields', true);
  end if;

  -- 156: a day's task opened as a plain item (Home's list, the Tasks tab) is
  -- still that day of its repeat: its edit is the day's ("This day" — 142's
  -- split, reusing the task), never a slot its repeat doesn't know about.
  if v_repeat is null and v_scope = 'item' and v_task_id is not null and v_block_id is null then
    select x.schedule_block_id, x.occurrence_date into v_day_link from public.tasks x
     where x.id = v_task_id and x.user_id = v_user and x.schedule_block_id is not null and x.occurrence_date is not null
       and not exists (select 1 from public.time_blocks y where y.task_id = x.id);
    if v_day_link.schedule_block_id is not null then
      v_plan_id := v_day_link.schedule_block_id;
      v_occ := v_day_link.occurrence_date;
      v_scope := 'day';
    end if;
  end if;

  -- ── One day of a repeating item ─────────────────────────────────────────
  if v_scope = 'day' then
    if v_plan_id is null or v_occ is null then
      raise exception 'app_save_item: a day of a repeat needs scheduleBlockId and occurrenceDate' using errcode = '22023';
    end if;
    select o.block_id, o.task_id into v_block_id, v_task_id
      from public.item_occurrence(v_plan_id, v_occ, v_today, v_user) o;
    v_is_occ := true;
    v_created := false;
    -- A day of a repeat on Google Tasks (156) keeps it; a day of any other
    -- repeat doesn't move there on its own (its series holds the day).
    select public.repeat_day_target(s) into v_plan_target from public.schedule_blocks s where s.id = v_plan_id;
    if v_google in ('tasks', 'both') and coalesce(v_plan_target, 'none') not in ('tasks', 'both') then v_google := 'calendar'; end if;
  end if;

  -- ── A one-off item (or that day) ────────────────────────────────────────
  if v_time is not null and v_date is null then
    raise exception 'A time needs a day' using errcode = 'IT003';
  end if;
  if v_google in ('calendar', 'both') and v_date is null then
    raise exception 'Google Calendar needs a day: pick one, or choose Google Tasks' using errcode = 'IT003';
  end if;

  -- A repeating item given "no repeat" becomes a one-off item: only when the
  -- save edits the rule itself (scope 'all', no task or slot of its own) —
  -- never by leaving the repeat out of a day's or an item's save. The rule
  -- goes (its series through the calendar outbox); days already split off stay.
  if v_repeat is null and v_plan_id is not null and v_scope = 'all' and not v_is_occ
     and v_task_id is null and v_block_id is null then
    select s.google_calendar_event_id, s.place, s.alerts, s.show_as, s.url, s.travel_minutes
      into v_replaced_event, v_old_place, v_old_alerts, v_old_show, v_old_url, v_old_travel
      from public.schedule_blocks s where s.id = v_plan_id and s.user_id = v_user;
    delete from public.schedule_blocks where id = v_plan_id and user_id = v_user;
    if found then v_replaced_plan := v_plan_id; else v_replaced_event := null; end if;
    v_plan_id := null;
  end if;

  if v_task_id is null and v_block_id is not null then
    -- An old standalone slot opened in the sheet: it gets its task now.
    select * into b from public.time_blocks x where x.id = v_block_id and x.user_id = v_user for update;
    if not found then raise exception 'This item is not there any more' using errcode = 'IT004'; end if;
    v_task_id := b.task_id;
    if v_src_type is null and b.source_type is not null then
      v_src_type := b.source_type; v_src_id := coalesce(v_src_id, b.source_id);
    end if;
  end if;

  -- A training session's day IS its deadline (142 moves the two together):
  -- it never has one of its own.
  if v_task_id is not null then
    select * into t from public.tasks x where x.id = v_task_id and x.user_id = v_user for update;
    if not found then raise exception 'This item is not there any more' using errcode = 'IT004'; end if;
  end if;
  v_task_src := case when v_src_type is not null then public.item_task_source(v_src_type) else coalesce(t.source_type, 'manual') end;
  if v_task_src = 'training_session' or t.hevy_routine_id is not null then
    v_dl_date := null; v_dl_time := null;
  end if;
  -- "+ Deadline" is the task's due; without one, the due is the item's own day and time.
  v_due_date := coalesce(v_dl_date, v_date);
  v_due_time := case when v_dl_date is not null then v_dl_time else v_time end;

  if v_task_id is null then
    v_sync := v_connected and v_google in ('tasks', 'both');
    insert into public.tasks (user_id, title, description, domain, section, status, priority, start_date, due_date, due_time,
                             source_type, source_id, google_target, google_sync_enabled, google_tasklist_id, labels)
    values (v_user, v_title, v_notes, v_domain, coalesce(v_section, public.item_section_for_day(v_date, v_today)), 'open',
            v_priority, v_start, v_due_date, v_due_time, v_task_src, v_src_id, v_google, v_sync, v_list, coalesce(v_labels, '{}'))
    returning * into t;
    v_task_id := t.id;
  else
    v_sync_was := t.google_sync_enabled;
    v_sync := case
      when v_google in ('tasks', 'both') then v_connected or t.google_sync_enabled
      when v_google = 'calendar' then t.google_sync_enabled
      else false
    end;
    update public.tasks set
      title = v_title, description = v_notes, domain = v_domain, priority = v_priority,
      section = coalesce(v_section,
                         case when v_date is not null then public.item_section_for_day(v_date, v_today)
                              when t.section in ('inbox', 'today', 'backlog') then t.section
                              else 'backlog' end),
      start_date = case when v_has_start then v_start else t.start_date end,
      due_date = v_due_date, due_time = v_due_time,
      google_target = v_google, google_sync_enabled = v_sync,
      google_tasklist_id = coalesce(v_list, t.google_tasklist_id),
      labels = coalesce(v_labels, t.labels),
      source_type = v_task_src,
      source_id = case when v_src_type is not null then v_src_id else t.source_id end
    where id = v_task_id
    returning * into t;
  end if;

  -- The slot: the item's day and time — wanted for a time, for a day on
  -- Google Calendar, and for a day whose deadline is elsewhere.
  v_want_blk := v_time is not null
    or (v_date is not null and (v_google in ('calendar', 'both') or v_dl_date is not null));
  v_busy := v_time is not null and v_minutes is not null;
  if v_block_id is not null then
    select * into b from public.time_blocks x where x.id = v_block_id and x.user_id = v_user for update;
    if not found then v_block_id := null; end if;
  end if;
  if v_block_id is null then
    select * into b from public.time_blocks x where x.task_id = v_task_id and x.user_id = v_user for update;
    if found then v_block_id := b.id; end if;
  end if;

  -- 220: over 24 hours or to a later day only for an iPhone calendar's event (time_blocks_span_ok); its end day after
  -- its start, within a year.
  if (coalesce(v_minutes, 0) > 1440 or (v_has_span and v_span_end is not null and v_time is null))
     and coalesce(b.source_type, '') <> 'calendar' then
    raise exception 'A length is 1 minute to 24 hours' using errcode = 'IT005';
  end if;
  if v_has_span and v_span_end is not null and v_time is null and (v_date is null or v_span_end <= v_date or v_span_end > v_date + 366) then
    raise exception 'The end day is after the start day, within a year' using errcode = 'IT005';
  end if;
  if v_want_blk then
    if v_block_id is not null then
      update public.time_blocks set
        date = v_date, start_time = v_time,
        duration_minutes = case when v_time is null then b.duration_minutes else coalesce(v_minutes, 15) end,
        busy = v_busy, title = v_title, task_id = v_task_id,
        time_zone = coalesce(v_zone, b.time_zone),
        place = case when v_has_place then v_place else b.place end,
        alerts = case when v_has_alerts then v_alerts else b.alerts end,
        show_as = case when v_has_show then v_show else b.show_as end,
        url = case when v_has_url then v_url else b.url end,
        travel_minutes = case when v_has_travel then v_travel else b.travel_minutes end,
        end_date = case when v_has_span and v_time is null then v_span_end else b.end_date end,
        category = coalesce(v_cat_in, b.category), color = coalesce(v_color_in, b.color),
        source_type = case when v_bsrc is not null then v_bsrc_type else b.source_type end,
        source_id = case when v_bsrc is not null then v_bsrc_id else b.source_id end,
        season_number = case when v_bsrc is not null then v_season else b.season_number end,
        episode_number = case when v_bsrc is not null then v_episode else b.episode_number end,
        updated_at = now()
      where id = v_block_id;
      -- 220: the end day sent as it was while the start moved — it stays (time_block_span moved it along).
      if v_has_span and v_time is null and v_span_end is not null and v_span_end is not distinct from b.end_date
         and v_date is distinct from b.date then
        update public.time_blocks set end_date = v_span_end where id = v_block_id;
      end if;
    else
      insert into public.time_blocks (user_id, date, title, start_time, duration_minutes, busy, color, category, task_id,
                                      source_type, source_id, season_number, episode_number, time_zone, place,
                                      alerts, show_as, url, travel_minutes)
      values (v_user, v_date, v_title, v_time, case when v_time is null then 60 else coalesce(v_minutes, 15) end, v_busy,
              coalesce(v_color_in, 'accent'), coalesce(v_cat_in, public.item_default_category(v_domain, t.source_type)), v_task_id,
              case when v_bsrc is not null then v_bsrc_type else public.item_block_source(coalesce(v_src_type, t.source_type)) end,
              case when v_bsrc is not null then v_bsrc_id else coalesce(v_src_id, t.source_id) end,
              v_season, v_episode, coalesce(v_zone, ''), case when v_has_place then v_place else coalesce(v_old_place, '{}'::jsonb) end,
              case when v_has_alerts then v_alerts else v_old_alerts end, case when v_has_show then v_show else v_old_show end,
              case when v_has_url then v_url else v_old_url end, case when v_has_travel then v_travel else v_old_travel end)
      returning id into v_block_id;
    end if;
  elsif v_block_id is not null then
    if b.google_calendar_event_id is not null then
      -- Its event goes first (the browser), then the slot.
      v_drop := v_block_id;
    else
      -- A day split off a repeat keeps its day out of the repeat (142).
      delete from public.time_blocks where id = v_block_id;
      v_block_id := null;
    end if;
  end if;

  return jsonb_build_object(
    'taskId', v_task_id, 'blockId', v_block_id, 'scheduleBlockId', case when v_is_occ then v_plan_id end,
    'created', v_created, 'occurrence', v_is_occ, 'occurrenceDate', case when v_is_occ then v_occ end,
    'blockToDrop', v_drop, 'replacedScheduleBlockId', v_replaced_plan, 'replacedEventId', v_replaced_event,
    'googleSyncWas', v_sync_was, 'googleSync', t.google_sync_enabled, 'labels', to_jsonb(t.labels), 'calendarFields', true);
end;
$$;
revoke all on function public.app_save_item(jsonb) from public, anon;
grant execute on function public.app_save_item(jsonb) to authenticated;

-- ── I. The timer: also for an account that only reads iPhone calendars ─────
-- 176's job and condition, plus a picked calendar of a connected account (D8: an un-picked one is not read).
do $$
begin
  if to_regclass('cron.job') is null then
    raise notice 'pg_cron is not installed here: lascis-icloud-calendar not scheduled';
    return;
  end if;
  if exists (select 1 from cron.job where jobname = 'lascis-icloud-calendar') then
    perform cron.unschedule('lascis-icloud-calendar');
  end if;
  perform cron.schedule('lascis-icloud-calendar', '*/5 * * * *', $cron$
    select net.http_post(
      url := 'https://hsaedwwqpcjizeozjbch.supabase.co/functions/v1/icloud-calendar',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-sync-secret', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'ICLOUD_SYNC_SECRET'), '')
      ),
      body := jsonb_build_object('action', 'cron')
    )
    where exists (select 1 from public.icloud_outbox o join public.icloud_credentials c on c.user_id = o.user_id where o.next_try_at <= now())
       or exists (select 1 from public.icloud_credentials c where public.icloud_writes_on(c.user_id))
       or exists (select 1 from public.schedule_blocks sb join public.icloud_credentials c on c.user_id = sb.user_id
                   where sb.icloud_area is not null and sb.icloud_horizon < current_date + 90)
       or exists (select 1 from public.icloud_import_calendars ic join public.icloud_credentials c on c.user_id = ic.user_id
                   where ic.picked);
  $cron$);
end $$;

-- ── The owner lock (139) and the walls ───────────────────────────────────────
select public.owner_lock_apply('public.icloud_import_calendars');
select public.owner_lock_apply('public.icloud_import_events');
select public.owner_lock_apply('public.icloud_import_days');
select public.owner_lock_apply('public.icloud_import_series');

do $$
declare
  t text;
  f text;
begin
  foreach t in array array['icloud_import_calendars', 'icloud_import_events', 'icloud_import_days', 'icloud_import_series'] loop
    if has_table_privilege('authenticated', 'public.' || t, 'select') or has_table_privilege('authenticated', 'public.' || t, 'insert')
       or has_table_privilege('authenticated', 'public.' || t, 'update') or has_table_privilege('anon', 'public.' || t, 'select') then
      raise exception 'Migration 220 assertion failed: the browser can reach %', t;
    end if;
    if exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t and p.policyname <> 'app_owner_lock') then
      raise exception 'Migration 220 assertion failed: % has a browser policy', t;
    end if;
  end loop;
  foreach f in array array['public.apply_icloud_import(uuid, uuid, jsonb, text)', 'public.icloud_import_release_held(uuid, boolean)',
                           'public.icloud_import_delete_room(uuid)', 'public.icloud_import_enqueue(uuid, text, uuid, text[])',
                           'public.icloud_import_make_item(uuid, text, jsonb, date)', 'public.icloud_import_put_back(uuid, text, uuid)',
                           'public.icloud_import_series_days(uuid, uuid, uuid, jsonb, date)', 'public.icloud_import_send_due()'] loop
    if has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute') then
      raise exception 'Migration 220 assertion failed: the browser can call %', f;
    end if;
  end loop;
  if has_function_privilege('anon', 'public.app_icloud_import_marks()', 'execute')
     or has_function_privilege('anon', 'public.app_icloud_import_confirm(text, uuid, boolean, timestamptz)', 'execute') then
    raise exception 'Migration 220 assertion failed: a signed-out caller can call the import RPCs';
  end if;
end $$;
