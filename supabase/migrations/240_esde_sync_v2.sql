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
-- 2. esde_play_baseline — per ES-DE variant, the play time and launch count the SYNC last reported, and when.
--    Service role only: the browser can neither read nor write it. It exists because game_platforms' own figures are
--    not evidence: 089's policy lets the owner edit them and Activity's Undo writes old values back, both as
--    `authenticated`, so a delta taken from OLD would invent a session or count one increase twice. The baseline only
--    moves with the sync's own writes.
--    · Made by the sync's insert of a variant (figures as sent, a missing one as 0) and seeded below for every ES-DE
--      variant that exists today (the RP6 sync's figures, null as 0, its synced_at), so the Odin's first sync
--      records the play since the last RP6 sync. A variant without a baseline (one Undo put back) records nothing on
--      its next sync; that sync makes its baseline.
--    · No audit trigger: server bookkeeping the owner never sees or edits; Activity's Undo must not reach it.
-- 3. game_play_sessions — one row per increase over the baseline that a sync delivered (the seconds and launches
--    added, ended at the variant's last-played time, never later than now). Written ONLY by the trigger below, and
--    only for a write by the service role (the esde-sync function): an allow-list of one role, never a deny-list, so a
--    browser edit of the figures, an Activity Undo or a SQL-editor fix records nothing and moves no baseline.
--    · A decrease records nothing (the baseline follows it down); an identical re-sent batch records nothing (both
--      deltas 0), so a retried batch can never count a session twice; a figure the sync did not send keeps its
--      baseline.
--    · A session's seconds are capped at the time since the baseline was taken plus an hour of slack (nobody plays
--      more than the clock allows). A jump bigger than the table's own bounds (over 240 hours or 100,000 launches: a
--      restored or copied gamelist, not a session) records nothing, so a CHECK can never abort the sync's update.
--    · The session points at its variant only (platform_id, on delete set null): deleting or merging a game keeps
--      the play history (131's merge moves the variants, so their sessions follow). After a delete the session keeps
--      its seconds with no variant, and Delete's Undo (144's app_restore_rows, as the owner) writes the link back:
--      the browser may UPDATE its own rows, and trg_game_play_sessions_guard lets it change nothing but platform_id,
--      and only to a variant of the session's own account (the 204 guard and 210 owner-check pattern). Every other
--      role but the service role is held to the same rule. No browser INSERT or DELETE.
--    · The baseline is not brought back by that Undo (the browser cannot read or write it): after a variant is
--      deleted and put back, its next sync records no session for that one interval and starts a new baseline.
--    · No audit trigger: machine-written; the owner never edits a row's figures, and Activity's Undo must not reach
--      them.
-- 4. esde_sync_runs — one row per device run reported to the server (esde-sync's report_run): when, sleep or manual,
--    ok or failed, counts, a short error, a health report (a JSON object; the function allows 16 KB, the table's
--    check is a looser last line at 32 KB of stored size) and the script's version. The function refuses more than
--    100 runs a day and keeps at most 2,000 and 180 days.
--    · No audit trigger: a machine log, never edited by the owner. The browser reads its own rows; only the service
--      role writes.
--
-- The 094/100 RPCs and columns of the retired esde-media-sync / esde-content-sync functions stay: dropping them needs
-- the owner's approval (the PR lists them under "To do later").
--
-- Security (AGENTS.md → the warning; what an attacker controlling each input could do):
-- · The device (or a stolen device secret) reaches these tables only through esde-sync, as the service role, scoped
--   to HEVY_USER_ID: by raising its own variants' figures it can add sessions no longer than the clock since the last
--   sync allows, ending no later than now; and it can add run rows (validated field by field in the function, at most
--   100 a day, bounded again here). No table here holds a link, a URL or anything code reads back to act on.
-- · A stolen browser session reads its own sessions and runs only; it cannot insert or delete either, cannot read the
--   baseline, and can change a session only by pointing it at another of its own variants (or none). Its edits of
--   the play figures make no session and move no baseline, so they cannot make the next sync record a fake session
--   either. The assertion block at the end refuses the deploy if that slipped.
--
-- Safe to re-run. Changes no existing row (the seed only adds missing baselines). No BEGIN/COMMIT: the deploy runs
-- it as one transaction.

-- ─── 1. Favorites ────────────────────────────────────────────────────────────
alter table public.game_platforms add column if not exists esde_favorite boolean;
alter table public.games add column if not exists esde_favorite boolean;
comment on column public.game_platforms.esde_favorite is
  'ES-DE''s <favorite> for this variant as the device last reported it; null = never reported.';
comment on column public.games.esde_favorite is
  'Roll-up of the variants'' esde_favorite (esde-sync): true if any is true, false if every reported one is false, null if none reported.';

-- ─── 2. The sync's own baseline ──────────────────────────────────────────────
create table if not exists public.esde_play_baseline (
  platform_id      uuid primary key references public.game_platforms(id) on delete cascade,
  user_id          uuid not null default auth.uid() references auth.users(id) on delete cascade,
  playtime_seconds integer not null default 0 check (playtime_seconds >= 0),
  playcount        integer not null default 0 check (playcount >= 0),
  synced_at        timestamptz not null default now()
);
alter table public.esde_play_baseline enable row level security;
-- Service role only, like a token table: no browser policy, no browser grant.
revoke all on public.esde_play_baseline from anon, authenticated;
grant select, insert, update, delete on public.esde_play_baseline to service_role;

comment on table public.esde_play_baseline is
  'Per ES-DE variant: the play figures the sync last reported and when. Service role only; the session trigger reads deltas from it, never from game_platforms (which the owner can edit).';

-- The RP6 sync's figures as the starting point (null as 0), at the time it wrote them.
insert into public.esde_play_baseline (platform_id, user_id, playtime_seconds, playcount, synced_at)
select gp.id, gp.user_id, greatest(coalesce(gp.esde_playtime_seconds, 0), 0), greatest(coalesce(gp.esde_playcount, 0), 0),
       coalesce(gp.synced_at, gp.updated_at, gp.created_at, now())
from public.game_platforms gp
where gp.esde_path is not null
on conflict (platform_id) do nothing;

-- ─── 3. Play sessions ────────────────────────────────────────────────────────
create table if not exists public.game_play_sessions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  platform_id uuid references public.game_platforms(id) on delete set null,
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
do $$ begin
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'game_play_sessions' and policyname = 'Users relink own game play sessions'
  ) then
    -- Delete's Undo writes the emptied link back as the owner; the guard below limits the write to that link.
    create policy "Users relink own game play sessions" on public.game_play_sessions
      for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
  end if;
end $$;
revoke all on public.game_play_sessions from anon, authenticated;
-- UPDATE on the whole row, not only platform_id: app_restore_rows writes every column of a link's row (each back to
-- the value it holds), so a column grant would make Undo skip the table. The guard keeps every other column fixed.
grant select, update on public.game_play_sessions to authenticated;
grant select, insert, update, delete on public.game_play_sessions to service_role;

create index if not exists idx_game_play_sessions_user_ended on public.game_play_sessions (user_id, ended_at desc);
create index if not exists idx_game_play_sessions_platform on public.game_play_sessions (platform_id);

comment on table public.game_play_sessions is
  'One row per increase of a variant''s ES-DE play figures over the sync''s baseline. Written only by trg_game_platforms_play_session for the service role; the owner reads.';

-- Whether a session may point at this variant: it is the session's own account's (a foreign key admits any account's
-- id). SECURITY INVOKER: the browser sees only its own variants anyway.
create or replace function public.game_play_session_link_ok(p_user uuid, p_platform uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select p_user is not null and p_platform is not null
     and exists (select 1 from public.game_platforms p where p.id = p_platform and p.user_id = p_user)
$$;
revoke all on function public.game_play_session_link_ok(uuid, uuid) from public, anon;
grant execute on function public.game_play_session_link_ok(uuid, uuid) to authenticated, service_role;

-- BEFORE UPDATE: for every role but the service role (the browser's Undo, a foreign key's SET NULL, the SQL editor)
-- only platform_id may change, and only to the session's own account's variant or to none. Both refusals are 42501,
-- which app_restore_rows reports as "not brought back" instead of failing the whole Undo.
create or replace function public.game_play_sessions_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user::text = 'service_role' then return new; end if;
  if (to_jsonb(new) - 'platform_id') is distinct from (to_jsonb(old) - 'platform_id') then
    raise exception 'A play session''s time, figures and account cannot be changed; only its link to a variant'
      using errcode = '42501';
  end if;
  if new.platform_id is not null and new.platform_id is distinct from old.platform_id
     and not public.game_play_session_link_ok(new.user_id, new.platform_id) then
    raise exception 'That variant is not yours, or it is not there any more' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function public.game_play_sessions_guard() from public, anon, authenticated;
drop trigger if exists trg_game_play_sessions_guard on public.game_play_sessions;
create trigger trg_game_play_sessions_guard
  before update on public.game_play_sessions
  for each row execute function public.game_play_sessions_guard();

-- ─── 4. The triggers on game_platforms ───────────────────────────────────────
-- Both SECURITY INVOKER, so current_user is the writer: they act for the service role's writes (esde-sync) alone.

-- A variant the sync creates starts its baseline at the figures it was created with.
create or replace function public.game_platforms_play_baseline()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user::text <> 'service_role' or new.esde_path is null then return null; end if;
  insert into public.esde_play_baseline (platform_id, user_id, playtime_seconds, playcount, synced_at)
  values (new.id, new.user_id, greatest(coalesce(new.esde_playtime_seconds, 0), 0), greatest(coalesce(new.esde_playcount, 0), 0), now())
  on conflict (platform_id) do nothing;
  return null;
end
$$;
revoke all on function public.game_platforms_play_baseline() from public, anon, authenticated;
drop trigger if exists trg_game_platforms_play_baseline on public.game_platforms;
create trigger trg_game_platforms_play_baseline
  after insert on public.game_platforms
  for each row execute function public.game_platforms_play_baseline();

-- A sync's update records the increase over the baseline, then moves the baseline to what the sync sent.
create or replace function public.game_platforms_play_session()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_base     public.esde_play_baseline%rowtype;
  v_time     bigint;
  v_count    bigint;
  v_seconds  bigint;
  v_launches bigint;
  v_room     bigint;
begin
  if current_user::text <> 'service_role' or new.esde_path is null then return null; end if;
  select * into v_base from public.esde_play_baseline b where b.platform_id = new.id for update;
  if not found then
    -- A variant with no baseline (one Undo put back): what came before is unknown. Start one, record nothing.
    insert into public.esde_play_baseline (platform_id, user_id, playtime_seconds, playcount, synced_at)
    values (new.id, new.user_id, greatest(coalesce(new.esde_playtime_seconds, 0), 0), greatest(coalesce(new.esde_playcount, 0), 0), now())
    on conflict (platform_id) do nothing;
    return null;
  end if;
  -- A figure counts only when this service-role update changed it. One the sync did not send
  -- still holds the stored value, which the browser can write (089's policy, Activity's Undo):
  -- that keeps its baseline. OLD is read only for this comparison, never for a delta.
  v_time  := case when new.esde_playtime_seconds is distinct from old.esde_playtime_seconds
                  then greatest(coalesce(new.esde_playtime_seconds, v_base.playtime_seconds), 0)
                  else v_base.playtime_seconds end;
  v_count := case when new.esde_playcount is distinct from old.esde_playcount
                  then greatest(coalesce(new.esde_playcount, v_base.playcount), 0)
                  else v_base.playcount end;
  v_seconds  := greatest(v_time - v_base.playtime_seconds, 0);
  v_launches := greatest(v_count - v_base.playcount, 0);
  -- No more play than the clock allows since the baseline was taken, plus an hour of slack.
  v_room := greatest(floor(extract(epoch from (now() - v_base.synced_at)))::bigint, 0) + 3600;
  v_seconds := least(v_seconds, v_room);
  update public.esde_play_baseline set playtime_seconds = v_time, playcount = v_count, synced_at = now()
   where platform_id = new.id;
  -- Bigger than one sync can mean (a restored or copied gamelist): not a session, and never a failed sync.
  if (v_seconds > 0 or v_launches > 0) and v_seconds <= 864000 and v_launches <= 100000 then
    insert into public.game_play_sessions (user_id, platform_id, source, ended_at, seconds, launches)
    values (new.user_id, new.id, 'esde', least(coalesce(new.esde_last_played, now()), now()), v_seconds, v_launches);
  end if;
  return null;
end
$$;
revoke all on function public.game_platforms_play_session() from public, anon, authenticated;
drop trigger if exists trg_game_platforms_play_session on public.game_platforms;
create trigger trg_game_platforms_play_session
  after update of esde_playcount, esde_playtime_seconds on public.game_platforms
  for each row execute function public.game_platforms_play_session();

-- ─── 5. Sync runs ────────────────────────────────────────────────────────────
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
  -- A loose last line: esde-sync's own check (16 KB of JSON text) is the exact one.
  health                 jsonb not null default '{}'::jsonb check (jsonb_typeof(health) = 'object' and pg_column_size(health) <= 32768),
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
-- report_run's daily cap counts this account's runs by the server's own clock.
create index if not exists idx_esde_sync_runs_user_created on public.esde_sync_runs (user_id, created_at desc);

comment on table public.esde_sync_runs is
  'One row per handheld sync run reported by the device (esde-sync report_run). Written only by the service role; at most 100 a day, kept 180 days and 2,000 runs.';

select public.owner_lock_apply('public.esde_play_baseline');
select public.owner_lock_apply('public.game_play_sessions');
select public.owner_lock_apply('public.esde_sync_runs');

-- The deploy stops here, and keeps nothing, if the browser could insert or delete in any of the three tables, update
-- anything but a guarded session, or read the baseline; a signed-out caller reached them; or a table lost row level
-- security or the owner lock.
do $$
declare
  t text;
begin
  foreach t in array array['public.esde_play_baseline', 'public.game_play_sessions', 'public.esde_sync_runs'] loop
    if has_table_privilege('authenticated', t, 'insert, delete, truncate, references, trigger')
       or has_any_column_privilege('authenticated', t, 'insert, references') then
      raise exception 'Migration 240 assertion failed: the browser can insert into or delete from %', t;
    end if;
    if t <> 'public.game_play_sessions' and (has_table_privilege('authenticated', t, 'update')
       or has_any_column_privilege('authenticated', t, 'update')) then
      raise exception 'Migration 240 assertion failed: the browser can update %', t;
    end if;
    if has_table_privilege('anon', t, 'select, insert, update, delete, truncate, references, trigger')
       or has_any_column_privilege('anon', t, 'select, insert, update, references') then
      raise exception 'Migration 240 assertion failed: a signed-out caller reaches %', t;
    end if;
    if exists (select 1 from pg_policies p where p.schemaname || '.' || p.tablename = t and p.policyname <> 'app_owner_lock'
                and p.cmd <> 'SELECT' and not (t = 'public.game_play_sessions' and p.cmd = 'UPDATE')) then
      raise exception 'Migration 240 assertion failed: % has a policy that lets someone write', t;
    end if;
    if not (select c.relrowsecurity from pg_class c where c.oid = t::regclass)
       or not exists (select 1 from pg_policies p where p.schemaname || '.' || p.tablename = t and p.policyname = 'app_owner_lock') then
      raise exception 'Migration 240 assertion failed: % has no row level security or no owner lock', t;
    end if;
  end loop;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.game_play_sessions'::regclass
                  and tgname = 'trg_game_play_sessions_guard' and tgenabled <> 'D') then
    raise exception 'Migration 240 assertion failed: the browser may update game_play_sessions without its guard';
  end if;
  if has_table_privilege('authenticated', 'public.esde_play_baseline', 'select')
     or has_any_column_privilege('authenticated', 'public.esde_play_baseline', 'select')
     or exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = 'esde_play_baseline' and p.policyname <> 'app_owner_lock') then
    raise exception 'Migration 240 assertion failed: the browser can read esde_play_baseline';
  end if;
end $$;
