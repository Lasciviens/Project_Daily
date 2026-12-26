-- 249 · A short version of a session (owner, 26.12.2026: "Do rest as well", after "Go for 1 and 3" on 25.12.2026).
--
-- On a day with little time the app writes one more routine into Hevy, "Lower B · short": the same weights, fewer sets.
-- One such routine is reused for every short session, so its id says nothing about which session was done — what was
-- sent, and when, does. This file keeps that, and makes the database read such a workout as its real routine:
--
--   training_short_sends      which routine the short one in Hevy was made from, and since when (one row per send).
--   hevy_workouts.is_short    a workout done from the short routine. A BEFORE trigger gives it the id of the routine the
--                             short one was made from at its start, so 213's matching (141), the calendar, the counts and
--                             the volume see Lower B done, and no screen learns a second routine.
--   hevy_routines.is_short    the short routine itself: the app leaves it out of every list of routines.
--
-- Late and repeated writes: a workout stored days later takes the newest send at or before its start, and one stored
-- again keeps what was decided the first time (Hevy still names the short routine in it on every read).
--
-- Security (AGENTS.md → the warning). What each input could do if an attacker wrote it, and why it can't:
--   · training_short_sends — the service role alone writes it (hevy-api, after Hevy took the routine). The browser reads
--     its own rows: ids and times, no more. It decides which routine hevy-api writes over in Hevy with the owner's key,
--     so the browser must never write it.
--   · hevy_workouts.is_short — the browser may INSERT its own rows (182: Check workouts with Hevy's Undo puts back what it
--     deleted), never UPDATE. The trigger keeps an inserted "short" only where that routine was sent as a short one.
--     Every lookup is of the row's own user_id. What is left: a workout the browser deletes and puts back as "short" for
--     such a routine stays one through the next syncs. It changes the owner's own history here, nothing in Hevy.
--   · hevy_routines.is_short — the browser may write its own hevy_routines (024). The trigger works the value out again
--     on every write, so what a caller puts there is never kept.
--   · Both trigger functions run as the caller (SECURITY INVOKER): the service role and 213's look-again read every
--     row, the browser its own.
--
-- No trg_audit on training_short_sends: only the server appends to it, nobody edits it, and there is nothing to undo.
-- Re-runnable: IF NOT EXISTS, CREATE OR REPLACE, DROP TRIGGER IF EXISTS, the pg_policies guard; it changes no row. No
-- BEGIN/COMMIT: the deploy runs it as one transaction.

-- ── 1. What was sent ────────────────────────────────────────────────────────
create table if not exists public.training_short_sends (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- The routine in Hevy that holds the short session, and the one it was made from: Hevy's own ids. No foreign key: a
  -- routine deleted in Hevy goes here with the next Sync, and the workouts done from it stay.
  short_routine_id  text not null check (short_routine_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  source_routine_id text not null check (source_routine_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  -- When Hevy was asked to hold it: a workout that starts later was done from it.
  sent_at           timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  constraint training_short_sends_not_itself check (short_routine_id <> source_routine_id)
);
alter table public.training_short_sends enable row level security;

do $$ begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'training_short_sends' and policyname = 'Users read own short sends'
  ) then
    create policy "Users read own short sends" on public.training_short_sends
      for select using ((select auth.uid()) = user_id);
  end if;
end $$;

create index if not exists training_short_sends_routine_idx
  on public.training_short_sends (user_id, short_routine_id, sent_at desc);

revoke all on public.training_short_sends from anon, authenticated;
grant select on public.training_short_sends to authenticated;
grant select, insert, update, delete on public.training_short_sends to service_role;

comment on table public.training_short_sends is
  'Each time a short version of a session was put into Hevy (hevy-api, send_short): the one short routine there, the '
  'routine it was made from, and since when. Written by the service role only; the browser reads its own rows (249).';

-- ── 2. The workout: its real routine, and that it was a short one ───────────
alter table public.hevy_workouts
  add column if not exists is_short boolean not null default false;
comment on column public.hevy_workouts.is_short is
  'Done from the short version of its routine (249): it counts as a done session and in the volume, and the progress '
  'engine leaves it out. routine_id is then the real routine''s. Set by trg_hevy_workout_short, never by a writer.';

create or replace function public.hevy_workout_short()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_at     timestamptz := coalesce(new.start_time, new.hevy_created_at);
  v_named  text := new.routine_id;
  v_source text;
begin
  -- Decided once: every later read of this workout from Hevy names the short routine again.
  if tg_op = 'UPDATE' then
    if old.is_short and old.user_id = new.user_id then
      new.routine_id := old.routine_id;
      new.is_short := true;
      return new;
    end if;
    -- Stored before its send was known: an upsert (INSERT … ON CONFLICT) has already been given the real routine by
    -- this trigger's INSERT side, so the row as it stood is what still names the short one.
    if exists (select 1 from public.training_short_sends s where s.user_id = new.user_id and s.short_routine_id = old.routine_id) then
      v_named := old.routine_id;
    end if;
  end if;

  if v_named is not null then
    -- The newest send at or before its start. None that early (a start moved back in Hevy, a phone's slow clock): the
    -- first one after it, because this routine never held anything but a short session.
    select s.source_routine_id into v_source
      from public.training_short_sends s
     where s.user_id = new.user_id and s.short_routine_id = v_named
     order by (s.sent_at <= v_at) desc,
              case when s.sent_at <= v_at then s.sent_at end desc nulls last,
              s.sent_at, s.id
     limit 1;
    if v_source is not null then
      new.routine_id := v_source;
      new.is_short := true;
      return new;
    end if;
  end if;

  -- A row that says "short" by itself is one put back after a delete (its routine is the real one by then): kept only
  -- where that routine was ever sent as a short one.
  if new.is_short and not exists (
    select 1 from public.training_short_sends s where s.user_id = new.user_id and s.source_routine_id = new.routine_id
  ) then
    new.is_short := false;
  end if;
  return new;
end;
$$;
revoke all on function public.hevy_workout_short() from public, anon, authenticated;

-- Before 141/213's trg_hevy_workout_completes_plan (AFTER), which then matches the real routine.
drop trigger if exists trg_hevy_workout_short on public.hevy_workouts;
create trigger trg_hevy_workout_short
  before insert or update of routine_id, is_short on public.hevy_workouts
  for each row execute function public.hevy_workout_short();

-- ── 3. The short routine: known as one, whoever stores it ───────────────────
alter table public.hevy_routines
  add column if not exists is_short boolean not null default false;
comment on column public.hevy_routines.is_short is
  'The routine in Hevy that holds the short version of a session (249): the app leaves it out of its lists of routines. '
  'Worked out from training_short_sends on every write (trg_hevy_routine_short), so Sync and Import all keep it.';

create or replace function public.hevy_routine_short()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.is_short := exists (
    select 1 from public.training_short_sends s where s.user_id = new.user_id and s.short_routine_id = new.id
  );
  return new;
end;
$$;
revoke all on function public.hevy_routine_short() from public, anon, authenticated;

drop trigger if exists trg_hevy_routine_short on public.hevy_routines;
create trigger trg_hevy_routine_short
  before insert or update on public.hevy_routines
  for each row execute function public.hevy_routine_short();

select public.owner_lock_apply('public.training_short_sends');

-- ── 4. Assertions ───────────────────────────────────────────────────────────
do $$
begin
  if has_table_privilege('authenticated', 'public.training_short_sends', 'insert, update, delete, truncate')
     or has_table_privilege('anon', 'public.training_short_sends', 'select, insert, update, delete, truncate')
     or not has_table_privilege('authenticated', 'public.training_short_sends', 'select') then
    raise exception 'Migration 249 assertion failed: the browser reads training_short_sends and nothing more';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.training_short_sends'::regclass)
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'training_short_sends' and policyname = 'app_owner_lock') then
    raise exception 'Migration 249 assertion failed: training_short_sends is not behind the owner lock';
  end if;
  if has_table_privilege('authenticated', 'public.hevy_workouts', 'update')
     or has_column_privilege('authenticated', 'public.hevy_workouts', 'is_short', 'update') then
    raise exception 'Migration 249 assertion failed: the browser can change a stored workout';
  end if;
end $$;
