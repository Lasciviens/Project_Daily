-- 228 · Review fixes for the pushes and the iPhone calendar import (a deep review, 14.12.2026, after the owner's
-- 09.12.2026 report: "it sendes duplicate notification" and "Some how they disappears."). docs/features/notifications.md
-- and docs/features/icloud-import.md.
--
-- A. A morning push no device took is no longer kept as delivered. push-send records the day's morning_summary before
--    it sends (the record is the day's guard: a second run sends no second push); when there are devices and every one
--    refused the push, it now takes the record back through notify_delivery_undo, so a later run that day may send it.
--    The record of a push that never went never happened, as 211's Undo of a tick takes back the notice it made: the one
--    delete of a notice besides that Undo, and only of a morning_summary of the call's own Oslo day, written by
--    notify_delivery (read and pushed at once).
-- B. A whole failed import run is kept per account: icloud_credentials.import_run_problem ("Last read failed
--    DD.MM.YYYY HH:MM — why", the app's own words). Before, it was written over every picked calendar's own last_error
--    that was empty or already a run's line — so a run where every picked calendar already had its own problem said
--    nothing, and a refused Apple password or iCloud's "wait" reached only the Subscriptions card. The edge function
--    writes it, importList answers it as runProblem, and the next run that gets as far as the calendars clears it.
-- C. A dose already taken or skipped gets no new notice: notify_supplement_due (223) wrote the notice first and archived
--    it after, so a "not taken yet" notice appeared — archived — for a dose the owner had taken. It now asks
--    supplement_dose_open first: when the dose isn't open it only archives a notice that already exists, never makes one,
--    and answers 'settled' as before.
--
-- Security (what an attacker controlling each input could do):
-- · notify_delivery_undo(p_user, p_notice, p_now): the service role's only (revoked from public, anon, authenticated),
--   called by push-send with the cron's own user and the id notify_delivery just answered. It deletes at most one row:
--   that id, of that user, of kind morning_summary, of the Oslo day of p_now. A forged id can name no other kind, no
--   other day and no other account's row; the browser cannot call it. SECURITY INVOKER (the service role bypasses row
--   security; nothing more is needed). notification_deliveries goes with it (on delete cascade).
-- · import_run_problem: a token table's column (171: service role only, no browser policy, revoked from anon and
--   authenticated), written only by the icloud-calendar function from its own fixed texts. The check refuses what a text
--   that slipped through could carry onto the card: an address (http, icloud.com, .ics), a control, format or bidi
--   character, more than 500 characters. The card shows it as plain text (importCardRules' cardText cleans it again).
-- · notify_supplement_due: unchanged rights (service role only); it now writes less (no notice for a closed dose).
-- Re-runnable: create or replace; add column / constraint if not exists.

-- ── A. Take back the morning push's record when no device took it ────────────

create or replace function public.notify_delivery_undo(p_user uuid, p_notice uuid, p_now timestamptz default now())
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_n integer;
begin
  delete from public.notifications n
   where n.user_id = p_user and n.id = p_notice and n.kind = 'morning_summary'
     and n.due_on = (p_now at time zone 'Europe/Oslo')::date;
  get diagnostics v_n = row_count;
  return v_n > 0;
end
$$;
revoke all on function public.notify_delivery_undo(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.notify_delivery_undo(uuid, uuid, timestamptz) to service_role;

-- ── B. A whole import run's failure, per account ─────────────────────────────

alter table public.icloud_credentials add column if not exists import_run_problem text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'icloud_credentials_import_run_problem_check') then
    alter table public.icloud_credentials add constraint icloud_credentials_import_run_problem_check check (
      import_run_problem is null or (
        char_length(import_run_problem) between 1 and 500 and import_run_problem ~ '\S'
        and import_run_problem !~* '(https?:|icloud\.com|\.ics)'
        and import_run_problem !~ '[[:cntrl:]­​-‏ -‮⁠-⁩﻿]'));
  end if;
end $$;
comment on column public.icloud_credentials.import_run_problem is
  '228: the last whole iPhone calendar import run that failed ("Last read failed DD.MM.YYYY HH:MM — why", the app''s own words; never an address). Written and cleared only by the icloud-calendar function; importList answers it as runProblem.';

-- ── C. No notice for a dose already taken or skipped ─────────────────────────

-- 223's producer, with the open check first. A closed dose: an existing notice is archived (its settle trigger ran
-- before the notice existed), none is made; 'settled' either way, so push-send pushes nothing for it.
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
  v_key := 'supplement_due:' || p_schedule::text || ':' || to_char(p_date, 'YYYY-MM-DD') || ':' || to_char(p_time, 'HH24MI');
  if not public.supplement_dose_open(p_user, p_schedule, p_date, p_time) then
    update public.notifications n set read_at = p_now
     where n.user_id = p_user and n.dedupe_key = v_key and n.read_at is null;
    return 'settled';
  end if;
  v_channel := public.notification_channel(p_user, 'supplement_due');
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
