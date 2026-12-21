-- 240 · ES-DE sync v2: favorites, a play-session log and a run log for the handheld sync (the Odin 3).
--
-- The owner's words this answers (21.12.2026):
-- · "favorite sync ok", "last synced ok", "continue playing ok but just if it is played 30m+".
-- · "Syncs automatically when device goes to sleep (be careful about the settings we just did). Also, a check whether
--   its successfull or not. If not we need a backup!"
-- The board's screens for these come in a later PR; this file only stores the facts the sync reports.
--
-- This file adds:
--
-- 1. game_platforms.esde_favorite and games.esde_favorite (boolean, nullable, additive). The variant's value is what
--    ES-DE's <favorite> said; null = never reported. The game's value is the roll-up the esde-sync function writes:
--    true if any variant is true, false if every reported variant is false, null if none reported.
-- 2. game_play_sessions — one row per increase of a variant's ES-DE play figures that a sync delivered (the seconds
--    and launches added since the last sync, ended at the variant's last-played time). Written ONLY by the trigger
--    below, and only for a write by the service role (the esde-sync function): an allow-list of one role, never a
--    deny-list, so a browser edit of the figures, an Activity Undo or a SQL-editor fix records nothing.
--    · A decrease records nothing (greatest(…, 0)); an identical re-sent batch records nothing (both deltas 0), so
--      a retried batch can never count a session twice; the first report of a variant (old play time AND old play
--      count both null) records nothing — what happened before it is unknown.
--    · A jump bigger than the table's own bounds (over 240 hours or 100,000 launches between two syncs: a restored
--      or copied gamelist, not a session) records nothing either, so a CHECK can never abort the sync's update.
--    · No audit trigger: machine-written and append-only; the owner never edits a row, and Activity's Undo must not
--      reach them. The browser reads its own rows and nothing else (no write grant, no write policy).
--    · Deleting a game or a variant deletes its sessions (on delete cascade). Undo of such a delete names the table
--      as not put back: the browser has no insert on it, by design.
-- 3. esde_sync_runs — one row per device run reported to the server (esde-sync's report_run): when, sleep or manual,
--    ok or failed, counts, a short error, a health report (a JSON object ≤ 16 KB) and the script's version. The
--    function deletes a run older than 180 days when it stores a new one.
--    · No audit trigger: a machine log, never edited by the owner. The browser reads its own rows; only the service
--      role writes.
--
-- The 094/100 RPCs and columns of the retired esde-media-sync / esde-content-sync functions stay: dropping them needs
-- the owner's approval (the PR lists them under "To do later").
--
-- Security (AGENTS.md → the warning; what an attacker controlling each input could do):
-- · The device (or a stolen device secret) reaches these tables only through esde-sync, as the service role, scoped
--   to HEVY_USER_ID: it can add sessions to its own variants by raising their figures (bounded per row by the CHECKs)
--   and add run rows (validated field by field in the function, bounded again here). Neither table holds a link,
--   a URL or anything code reads back to act on.
-- · A stolen browser session reads its own rows only; it can write neither table, and its own edits of the play
--   figures make no session. The assertion block at the end refuses the deploy if that slipped.
--
-- Safe to re-run. Changes no existing row. No BEGIN/COMMIT: the deploy runs it as one transaction.

-- ─── 1. Favorites ────────────────────────────────────────────────────────────
alter table public.game_platforms add column if not exists esde_favorite boolean;
alter table public.games add column if not exists esde_favorite boolean;
comment on column public.game_platforms.esde_favorite is
  'ES-DE''s <favorite> for this variant as the device last reported it; null = never reported.';
comment on column public.games.esde_favorite is
  'Roll-up of the variants'' esde_favorite (esde-sync): true if any is true, false if every reported one is false, null if none reported.';

-- ─── 2. Play sessions ────────────────────────────────────────────────────────
create table if not exists public.game_play_sessions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  game_id     uuid not null references public.games(id) on delete cascade,
  platform_id uuid not null references public.game_platforms(id) on delete cascade,
  source      text not null default 'esde' check (source in ('esde')),
  ended_at    timestamptz not null,
  seconds     integer not null check (seconds between 0 and 864000),
  launches    integer not null check (launches between 0 and 100000),
  created_at  timestamptz not null default now()
);
alter table public.game_play_sessions enable row level security;
do $$ begin
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'game_play_sessions' and policyname = 'Users read own game play sessions'
  ) then
    -- The only policy: reading. With no insert, update or delete policy, row level security refuses those too.
    create policy "Users read own game play sessions" on public.game_play_sessions
      for select to authenticated using ((select auth.uid()) = user_id);
  end if;
end $$;
revoke all on public.game_play_sessions from anon, authenticated;
grant select on public.game_play_sessions to authenticated;
grant select, insert, update, delete on public.game_play_sessions to service_role;

create index if not exists idx_game_play_sessions_user_ended on public.game_play_sessions (user_id, ended_at desc);
create index if not exists idx_game_play_sessions_game on public.game_play_sessions (game_id);

comment on table public.game_play_sessions is
  'One row per increase of a variant''s ES-DE play figures seen by a sync. Written only by trg_game_platforms_play_session for the service role; the owner reads.';

-- SECURITY INVOKER, so current_user is the writer: only the service role's update (esde-sync) records a session.
create or replace function public.game_platforms_play_session()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_seconds  bigint;
  v_launches bigint;
begin
  if current_user::text <> 'service_role' then return null; end if;
  -- The first report of this variant: what came before it is unknown.
  if old.esde_playtime_seconds is null and old.esde_playcount is null then return null; end if;
  -- greatest() skips a null, so a value the device stopped sending counts as no increase.
  v_seconds  := greatest(new.esde_playtime_seconds::bigint - coalesce(old.esde_playtime_seconds, 0), 0);
  v_launches := greatest(new.esde_playcount::bigint - coalesce(old.esde_playcount, 0), 0);
  if v_seconds = 0 and v_launches = 0 then return null; end if;
  -- Bigger than one sync can mean (a restored or copied gamelist): not a session, and never a failed sync.
  if v_seconds > 864000 or v_launches > 100000 then return null; end if;
  insert into public.game_play_sessions (user_id, game_id, platform_id, source, ended_at, seconds, launches)
  values (new.user_id, new.game_id, new.id, 'esde', coalesce(new.esde_last_played, now()), v_seconds, v_launches);
  return null;
end
$$;
revoke all on function public.game_platforms_play_session() from public, anon, authenticated;
drop trigger if exists trg_game_platforms_play_session on public.game_platforms;
create trigger trg_game_platforms_play_session
  after update of esde_playcount, esde_playtime_seconds on public.game_platforms
  for each row execute function public.game_platforms_play_session();

-- ─── 3. Sync runs ────────────────────────────────────────────────────────────
create table if not exists public.esde_sync_runs (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null default auth.uid() references auth.users(id) on delete cascade,
  started_at             timestamptz not null,
  finished_at            timestamptz not null,
  trigger                text not null check (trigger in ('sleep', 'manual')),
  status                 text not null check (status in ('ok', 'failed')),
  games_on_card          integer not null default 0 check (games_on_card between 0 and 1000000),
  created                integer not null default 0 check (created between 0 and 1000000),
  updated                integer not null default 0 check (updated between 0 and 1000000),
  queue_games            integer not null default 0 check (queue_games between 0 and 1000000),
  failures_since_last_ok integer not null default 0 check (failures_since_last_ok between 0 and 1000000),
  error                  text check (error is null or (char_length(error) <= 500 and error ~ '\S')),
  health                 jsonb not null default '{}'::jsonb check (jsonb_typeof(health) = 'object' and pg_column_size(health) <= 16384),
  script_version         text not null check (char_length(script_version) <= 32 and script_version ~ '\S'),
  created_at             timestamptz not null default now()
);
alter table public.esde_sync_runs enable row level security;
do $$ begin
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'esde_sync_runs' and policyname = 'Users read own esde sync runs'
  ) then
    create policy "Users read own esde sync runs" on public.esde_sync_runs
      for select to authenticated using ((select auth.uid()) = user_id);
  end if;
end $$;
revoke all on public.esde_sync_runs from anon, authenticated;
grant select on public.esde_sync_runs to authenticated;
-- The repo's rule for every table (verify-table-grants): the service role gets all four. esde-sync only inserts,
-- reads and deletes old runs.
grant select, insert, update, delete on public.esde_sync_runs to service_role;

create index if not exists idx_esde_sync_runs_user_finished on public.esde_sync_runs (user_id, finished_at desc);

comment on table public.esde_sync_runs is
  'One row per handheld sync run reported by the device (esde-sync report_run). Written only by the service role; kept 180 days.';

select public.owner_lock_apply('public.game_play_sessions');
select public.owner_lock_apply('public.esde_sync_runs');

-- The deploy stops here, and keeps nothing, if the browser could write either table or a signed-out caller reached
-- them, or if a table lost row level security or the owner lock.
do $$
declare
  t text;
begin
  foreach t in array array['public.game_play_sessions', 'public.esde_sync_runs'] loop
    if has_table_privilege('authenticated', t, 'insert, update, delete, truncate, references, trigger')
       or has_any_column_privilege('authenticated', t, 'insert, update, references') then
      raise exception 'Migration 240 assertion failed: the browser can write %', t;
    end if;
    if has_table_privilege('anon', t, 'select, insert, update, delete, truncate, references, trigger')
       or has_any_column_privilege('anon', t, 'select, insert, update, references') then
      raise exception 'Migration 240 assertion failed: a signed-out caller reaches %', t;
    end if;
    if exists (select 1 from pg_policies p where p.schemaname || '.' || p.tablename = t
                and p.policyname <> 'app_owner_lock' and p.cmd <> 'SELECT') then
      raise exception 'Migration 240 assertion failed: % has a policy that lets someone write', t;
    end if;
    if not (select c.relrowsecurity from pg_class c where c.oid = t::regclass)
       or not exists (select 1 from pg_policies p where p.schemaname || '.' || p.tablename = t and p.policyname = 'app_owner_lock') then
      raise exception 'Migration 240 assertion failed: % has no row level security or no owner lock', t;
    end if;
  end loop;
end $$;
