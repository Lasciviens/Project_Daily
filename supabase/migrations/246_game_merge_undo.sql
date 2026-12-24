-- 246: every merge of two game copies can be undone (owner, 24.12.2026: "Undone yes").
--
-- 131's merge_games(keep, drop) updates the kept game, moves the other copy's variants and deletes the other copy.
-- Nothing recorded what the kept game had before, and what goes with the removed copy (its ScreenScraper record and
-- scrape history) is read-only to the browser and not audited — so Activity's "Undo this save" (150/151, the caller's
-- own rights) could never put a merge back whole. This migration adds the merge's own journal and its undo:
--
-- 1. game_merge_journal — one row per merge, written only inside merge_games, in the merge's own transaction:
--    which game was kept, which was removed, an optional run id (the Duplicates list's "Merge all" gives every merge
--    of one press the same id), and `snapshot`: exactly what the undo needs —
--      kept.before / kept.after   the columns the merge changed on the kept game, as they were and as they became;
--      removed                    the removed game's whole row;
--      variants                   the moved variants: id, and "primary" before and after;
--      record                     the removed copy's ScreenScraper record: moved to the kept game, or its row;
--      decisions                  the removed copy's scrape history rows;
--      tasks                      the ids of the tasks that planned the removed copy (their link is emptied by the
--                                 foreign key, 210);
--      closed_tasks               the open plans of the KEPT game that the merge's own UPDATE closed: 211's
--                                 trg_game_play_closes_plan reads the merged play figures as play. Each with the
--                                 status and completed_at it had, and the completed_at the close gave it.
--    The snapshot is emptied once the merge is undone. A merge can be undone for 30 days: an older row is refused
--    by the undo and deleted when the account merges again.
--    No foreign key to games on purpose: app_delete_rows (144) follows every foreign key as the caller, and the
--    caller may not read `snapshot`, so deleting a game would fail. Not audited: a machine-written journal, like
--    scrape_decisions since 104 — an audited copy would also be offered to Activity's Undo.
-- 2. merge_games(keep_id, drop_id, run_id default null) — 131's rules, unchanged, plus the journal row. The
--    2-argument function is dropped and made again with the third argument (a default: a call with two still works).
--    Its answer gains `journal_id`.
-- 3. undo_game_merge(p_journal) — puts one merge back: the removed game with its own id and every value it had, its
--    variants back on it (primary as before), the kept game's changed columns as before, the ScreenScraper record,
--    the scrape history and the tasks' links. It REFUSES (an answer with a reason, nothing written) when:
--      gone             no such merge of this account (never made, another account's, or older than 30 days —
--                       the lookup itself is bounded, so the 30 days hold without waiting for the next merge);
--      already_undone   it was undone before;
--      kept_gone        the kept game no longer exists;
--      removed_exists   a game with the removed copy's id exists again;
--      kept_changed     a column the merge changed on the kept game no longer holds the merge's value (an edit, a
--                       later merge, new play from the handheld) — `fields` names them; undo would overwrite it.
--                       `synced_at` is a clock: it is not compared, and is put back only if still the merge's;
--      variants_changed a moved variant is gone, on another game, or its "primary" flag changed;
--      record_changed   the moved ScreenScraper record was replaced (the game was scraped again).
--    `updated_at` is the trigger's (002): the rows the undo updates get a new one.
--    Plans: a plan the merge closed is reopened (its status and completed_at as before) while it is still done with
--    exactly the completed_at the merge's close gave it — one the owner closed, reopened or changed since stays as
--    it is. And the undo's own UPDATE of the kept game never ticks a plan: one it closes is put back at once.
--
-- What a caller controlling each input could do, and why it can't:
--   * keep_id / drop_id - as before (131): both rows must be the caller's own retro games; everything is scoped to
--                         auth.uid(). The journal is built from the server's own rows at that moment, never from
--                         anything the caller sends.
--   * run_id            - a typed uuid stored on the caller's own journal rows; it only groups them in the list.
--                         Naming another account's run joins nothing: every read is scoped to the caller.
--   * p_journal         - a typed uuid looked up with user_id = auth.uid(); another account's id answers `gone`, the
--                         same as an id that never existed.
--   * the snapshot      - the undo re-inserts rows into scrape_decisions and game_scrape_records, which
--                         screenscraper-sync later trusts (104: a forged journal row could delete storage objects).
--                         So the browser can never write game_merge_journal: no insert/update/delete grant, no write
--                         policy, and only the light columns are readable (never `snapshot`). The undo also takes
--                         only rows that carry the removed game's id and the caller's id, writes the kept game only
--                         through a fixed column list (a snapshot key outside it stops the undo), and never builds
--                         a statement from text (no dynamic SQL).
--   * anon              - cannot call either function; an unsigned caller is refused (42501).
-- Additive apart from the function's signature. Changes no stored row. Safe to run again. No BEGIN/COMMIT: the
-- deploy runs it as one transaction.

-- ─── 1. The journal ──────────────────────────────────────────────────────────
create table if not exists public.game_merge_journal (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  run_id        uuid,
  kept_id       uuid not null,
  removed_id    uuid not null,
  removed_title text not null check (char_length(removed_title) <= 2000),
  created_at    timestamptz not null default now(),
  undone_at     timestamptz,
  snapshot      jsonb
);
alter table public.game_merge_journal enable row level security;

do $$ begin
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'game_merge_journal' and policyname = 'Users read own game merges'
  ) then
    create policy "Users read own game merges" on public.game_merge_journal
      for select using ((select auth.uid()) = user_id);
  end if;
end $$;

revoke all on public.game_merge_journal from anon, authenticated;
-- The list of what can be undone; never the snapshot.
grant select (id, user_id, run_id, kept_id, removed_id, removed_title, created_at, undone_at) on public.game_merge_journal to authenticated;
-- The repo's rule for every table (verify-table-grants). Only merge_games and undo_game_merge write it.
grant select, insert, update, delete on public.game_merge_journal to service_role;

create index if not exists idx_game_merge_journal_user_created on public.game_merge_journal (user_id, created_at desc);

comment on table public.game_merge_journal is
  'One row per merge_games call: what undo_game_merge needs to put it back. Written only by those two functions; the owner reads the light columns. Kept 30 days.';

-- ─── 2. merge_games, with its journal row ────────────────────────────────────
-- ⚠ The merge rules are 131's, word for word, and the SAME as src/features/games/test-game/tgMergeModel.ts
-- (scripts/verify-tg-merge.cjs; scripts/verify-db-game-merge-undo.mjs compares the preview with this function's
-- result). Change a rule in one → change it in the other.
drop function if exists public.merge_games(uuid, uuid);

create or replace function public.merge_games(keep_id uuid, drop_id uuid, run_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid          uuid := auth.uid();
  k            public.games%rowtype;
  d            public.games%rowtype;
  k_after      public.games%rowtype;
  sep          constant text := E'\n\n— From the merged copy —\n';
  keep_primary boolean;
  moved        integer;
  take_ss      boolean;
  take_igdb    boolean;
  record_moved boolean := false;
  g_union      text[];
  m_union      text[];
  v_variants   jsonb;
  v_record     jsonb;
  v_decisions  jsonb;
  v_tasks      jsonb;
  v_open       jsonb;
  v_closed     jsonb;
  v_before     jsonb;
  v_after      jsonb;
  v_journal    uuid;
begin
  if uid is null then
    raise exception 'merge_games: not signed in' using errcode = '42501';
  end if;
  if keep_id is null or drop_id is null or keep_id = drop_id then
    raise exception 'merge_games: pick two different games' using errcode = '22023';
  end if;

  -- Lock both rows in a fixed order so two merges can never deadlock.
  perform 1 from public.games where id in (keep_id, drop_id) and user_id = uid order by id for update;
  select * into k from public.games where id = keep_id and user_id = uid;
  if not found then raise exception 'merge_games: the kept game was not found' using errcode = 'P0002'; end if;
  select * into d from public.games where id = drop_id and user_id = uid;
  if not found then raise exception 'merge_games: the other game was not found' using errcode = 'P0002'; end if;
  if k.library <> 'retro' or d.library <> 'retro' then
    raise exception 'merge_games: only retro games can be merged (a Steam or PlayStation sync would add the removed copy back)'
      using errcode = '22023';
  end if;

  -- ── What the undo needs, read before anything moves ──────────────────────
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'primary_before', p.is_primary_variant) order by p.id), '[]'::jsonb)
    into v_variants from public.game_platforms p where p.game_id = drop_id and p.user_id = uid;
  select to_jsonb(r) into v_record from public.game_scrape_records r where r.game_id = drop_id and r.user_id = uid;
  select coalesce(jsonb_agg(to_jsonb(s) order by s.created_at, s.id), '[]'::jsonb)
    into v_decisions from public.scrape_decisions s where s.game_id = drop_id and s.user_id = uid;
  select coalesce(jsonb_agg(t.id order by t.id), '[]'::jsonb)
    into v_tasks from public.tasks t where t.game_id = drop_id and t.user_id = uid;

  -- The kept game's open plans, as they are before its row changes.
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'status', t.status, 'completed_at', t.completed_at) order by t.id), '[]'::jsonb)
    into v_open from public.tasks t
   where t.game_id = keep_id and t.user_id = uid and t.status in ('open', 'in_progress', 'waiting');

  -- ── Platform variants ────────────────────────────────────────────────────
  keep_primary := exists (select 1 from public.game_platforms where game_id = keep_id and user_id = uid and is_primary_variant);
  if keep_primary then
    -- Before the move, or 089's one-primary-per-game index refuses it.
    update public.game_platforms set is_primary_variant = false
     where game_id = drop_id and user_id = uid and is_primary_variant;
  end if;
  update public.game_platforms set game_id = keep_id where game_id = drop_id and user_id = uid;
  get diagnostics moved = row_count;

  -- ── Matches ──────────────────────────────────────────────────────────────
  take_ss := nullif(btrim(k.ss_jeu_id), '') is null and nullif(btrim(d.ss_jeu_id), '') is not null;
  take_igdb := k.igdb_id is null and d.igdb_id is not null;
  if take_ss and not exists (select 1 from public.game_scrape_records where game_id = keep_id) then
    update public.game_scrape_records set game_id = keep_id where game_id = drop_id and user_id = uid;
    record_moved := found;
  end if;

  -- ── Lists: case-insensitive union, kept spelling/order first ─────────────
  select array_agg(v order by ord) into g_union from (
    select distinct on (lower(btrim(x))) btrim(x) as v, ord
      from unnest(coalesce(k.genres, '{}') || coalesce(d.genres, '{}')) with ordinality as u(x, ord)
     where x is not null and btrim(x) <> ''
     order by lower(btrim(x)), ord
  ) s;
  select array_agg(v order by ord) into m_union from (
    select distinct on (lower(btrim(x))) btrim(x) as v, ord
      from unnest(coalesce(k.modes, '{}') || coalesce(d.modes, '{}')) with ordinality as u(x, ord)
     where x is not null and btrim(x) <> ''
     order by lower(btrim(x)), ord
  ) s;

  -- ── The kept row ─────────────────────────────────────────────────────────
  -- Every column set here is in undo_game_merge's list too (the scenarios compare the rows byte for byte).
  update public.games set
    description       = case when nullif(btrim(k.description), '') is null and nullif(btrim(d.description), '') is not null then d.description else k.description end,
    storyline         = case when nullif(btrim(k.storyline), '') is null and nullif(btrim(d.storyline), '') is not null then d.storyline else k.storyline end,
    developer         = case when nullif(btrim(k.developer), '') is null and nullif(btrim(d.developer), '') is not null then d.developer else k.developer end,
    publisher         = case when nullif(btrim(k.publisher), '') is null and nullif(btrim(d.publisher), '') is not null then d.publisher else k.publisher end,
    series_name       = case when nullif(btrim(k.series_name), '') is null and nullif(btrim(d.series_name), '') is not null then d.series_name else k.series_name end,
    players           = case when nullif(btrim(k.players), '') is null and nullif(btrim(d.players), '') is not null then d.players else k.players end,
    age_rating        = case when nullif(btrim(k.age_rating), '') is null and nullif(btrim(d.age_rating), '') is not null then d.age_rating else k.age_rating end,
    primary_cover_url = case when nullif(btrim(k.primary_cover_url), '') is null and nullif(btrim(d.primary_cover_url), '') is not null then d.primary_cover_url else k.primary_cover_url end,
    screenshot_url    = case when nullif(btrim(k.screenshot_url), '') is null and nullif(btrim(d.screenshot_url), '') is not null then d.screenshot_url else k.screenshot_url end,
    fanart_url        = case when nullif(btrim(k.fanart_url), '') is null and nullif(btrim(d.fanart_url), '') is not null then d.fanart_url else k.fanart_url end,
    coop_notes        = case when nullif(btrim(k.coop_notes), '') is null and nullif(btrim(d.coop_notes), '') is not null then d.coop_notes else k.coop_notes end,
    tier              = case when nullif(btrim(k.tier), '') is null and nullif(btrim(d.tier), '') is not null then d.tier else k.tier end,
    provider_kind     = case when nullif(btrim(k.provider_kind), '') is null and nullif(btrim(d.provider_kind), '') is not null then d.provider_kind else k.provider_kind end,
    release_year      = coalesce(k.release_year, d.release_year),
    -- The provider reference is a pair: never one half from each copy.
    external_source   = case when nullif(btrim(k.external_source), '') is null and nullif(btrim(d.external_source), '') is not null then d.external_source else k.external_source end,
    external_ref      = case when nullif(btrim(k.external_source), '') is null and nullif(btrim(d.external_source), '') is not null then d.external_ref else k.external_ref end,
    genres            = coalesce(g_union, k.genres),
    modes             = coalesce(m_union, k.modes),
    media             = case when (k.media is null or k.media = '{}'::jsonb) and d.media is not null and d.media <> '{}'::jsonb then d.media else k.media end,

    ss_jeu_id         = case when take_ss then d.ss_jeu_id else k.ss_jeu_id end,
    ss_scraped_at     = case when take_ss then d.ss_scraped_at else k.ss_scraped_at end,
    -- The small ScreenScraper pointer (104) belongs to the match it describes.
    provider_data     = case when take_ss then d.provider_data else k.provider_data end,
    igdb_id            = case when take_igdb then d.igdb_id else k.igdb_id end,
    igdb_slug          = case when take_igdb then d.igdb_slug else k.igdb_slug end,
    igdb_url           = case when take_igdb then d.igdb_url else k.igdb_url end,
    igdb_match         = case when take_igdb then d.igdb_match else k.igdb_match end,
    igdb_matched_at    = case when take_igdb then d.igdb_matched_at else k.igdb_matched_at end,
    igdb_fetched_at    = case when take_igdb then d.igdb_fetched_at else k.igdb_fetched_at end,
    igdb_rating        = case when take_igdb then d.igdb_rating else k.igdb_rating end,
    igdb_rating_count  = case when take_igdb then d.igdb_rating_count else k.igdb_rating_count end,
    igdb_critic_rating = case when take_igdb then d.igdb_critic_rating else k.igdb_critic_rating end,
    igdb_critic_count  = case when take_igdb then d.igdb_critic_count else k.igdb_critic_count end,
    igdb_total_rating  = case when take_igdb then d.igdb_total_rating else k.igdb_total_rating end,
    igdb_total_count   = case when take_igdb then d.igdb_total_count else k.igdb_total_count end,
    ttb_main_seconds   = case when take_igdb then d.ttb_main_seconds else k.ttb_main_seconds end,
    ttb_extra_seconds  = case when take_igdb then d.ttb_extra_seconds else k.ttb_extra_seconds end,
    ttb_full_seconds   = case when take_igdb then d.ttb_full_seconds else k.ttb_full_seconds end,
    ttb_count          = case when take_igdb then d.ttb_count else k.ttb_count end,
    igdb_data          = case when take_igdb then d.igdb_data else k.igdb_data end,

    rating            = coalesce(k.rating, d.rating),
    play_status       = case when k.play_status = 'backlog' and d.play_status in ('playing', 'completed', 'dropped', 'wishlist') then d.play_status else k.play_status end,
    play_notes        = case when nullif(btrim(d.play_notes), '') is null then k.play_notes
                             when nullif(btrim(k.play_notes), '') is null then d.play_notes
                             else k.play_notes || sep || d.play_notes end,
    game_log          = case when nullif(btrim(d.game_log), '') is null then k.game_log
                             when nullif(btrim(k.game_log), '') is null then d.game_log
                             else k.game_log || sep || d.game_log end,
    is_coop           = k.is_coop or d.is_coop,
    is_iconic         = k.is_iconic or d.is_iconic,

    esde_playcount        = case when k.esde_playcount is null and d.esde_playcount is null then null else coalesce(k.esde_playcount, 0) + coalesce(d.esde_playcount, 0) end,
    esde_playtime_seconds = case when k.esde_playtime_seconds is null and d.esde_playtime_seconds is null then null else coalesce(k.esde_playtime_seconds, 0) + coalesce(d.esde_playtime_seconds, 0) end,
    play_count            = case when k.play_count is null and d.play_count is null then null else coalesce(k.play_count, 0) + coalesce(d.play_count, 0) end,
    play_seconds          = case when k.play_seconds is null and d.play_seconds is null then null else coalesce(k.play_seconds, 0) + coalesce(d.play_seconds, 0) end,
    -- greatest()/least() skip NULLs, which is the "the other one, if only one" rule.
    esde_last_played  = greatest(k.esde_last_played, d.esde_last_played),
    last_played_at    = greatest(k.last_played_at, d.last_played_at),
    started_at        = least(k.started_at, d.started_at),
    first_played_at   = least(k.first_played_at, d.first_played_at),
    finished_at       = greatest(k.finished_at, d.finished_at),
    synced_at         = greatest(k.synced_at, d.synced_at),
    created_at        = least(k.created_at, d.created_at),
    play_order        = least(k.play_order, d.play_order)
  where id = keep_id and user_id = uid;

  -- The plans that UPDATE closed (211: summed play time or a later last play reads as play), for the undo.
  select coalesce(jsonb_agg(o.item || jsonb_build_object('closed_at', t.completed_at) order by t.id), '[]'::jsonb)
    into v_closed
    from jsonb_array_elements(v_open) o(item) join public.tasks t on t.id = (o.item ->> 'id')::uuid
   where t.user_id = uid and t.status = 'done';

  -- ── The removed copy (cascades scrape_decisions and an unmoved record) ───
  delete from public.games where id = drop_id and user_id = uid;

  -- ── The journal: what changed on the kept row, and what went ─────────────
  select * into k_after from public.games where id = keep_id and user_id = uid;
  select coalesce(jsonb_object_agg(b.key, b.value), '{}'::jsonb), coalesce(jsonb_object_agg(b.key, a.value), '{}'::jsonb)
    into v_before, v_after
    from jsonb_each(to_jsonb(k)) b join jsonb_each(to_jsonb(k_after)) a on a.key = b.key
   where b.key <> 'updated_at' and b.value is distinct from a.value;
  select coalesce(jsonb_agg(v.item || jsonb_build_object('primary_after', p.is_primary_variant) order by p.id), '[]'::jsonb)
    into v_variants
    from jsonb_array_elements(v_variants) v(item) join public.game_platforms p on p.id = (v.item ->> 'id')::uuid;

  -- Kept 30 days: an older merge can no longer be undone.
  delete from public.game_merge_journal j where j.user_id = uid and j.created_at < now() - interval '30 days';
  insert into public.game_merge_journal (user_id, run_id, kept_id, removed_id, removed_title, snapshot)
  values (uid, run_id, keep_id, drop_id, left(d.title, 2000), jsonb_build_object(
    'kept', jsonb_build_object('before', v_before, 'after', v_after),
    'removed', to_jsonb(d),
    'variants', v_variants,
    'record', jsonb_build_object('moved', record_moved, 'row', case when record_moved then null else v_record end,
                                 'fetched_at', case when record_moved then v_record -> 'fetched_at' end),
    'decisions', v_decisions,
    'tasks', v_tasks,
    'closed_tasks', v_closed))
  returning id into v_journal;

  return jsonb_build_object(
    'kept', keep_id,
    'removed', drop_id,
    'moved_platforms', moved,
    'took_screenscraper', take_ss,
    'moved_scrape_record', record_moved,
    'took_igdb', take_igdb,
    'journal_id', v_journal
  );
end;
$$;

revoke all on function public.merge_games(uuid, uuid, uuid) from public, anon;
grant execute on function public.merge_games(uuid, uuid, uuid) to authenticated;

comment on function public.merge_games(uuid, uuid, uuid) is
  'Merges two retro copies of one game: variants move to keep_id, empty fields are filled, play stats combined, drop_id deleted; writes game_merge_journal so undo_game_merge can put it back. Same rules as tgMergeModel.ts.';

-- ─── 3. undo_game_merge ──────────────────────────────────────────────────────
create or replace function public.undo_game_merge(p_journal uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid       uuid := auth.uid();
  j         public.game_merge_journal%rowtype;
  k         public.games%rowtype;
  r         public.games%rowtype;
  gone      public.games%rowtype;
  v_now     jsonb;
  v_then    jsonb;
  v_before  jsonb;
  v_after   jsonb;
  v_fields  text[];
  v_record  jsonb;
  v_item    jsonb;
  v_task    uuid;
  v_moved   integer := 0;
  v_tasks   integer := 0;
  v_plans   integer := 0;
  v_open    jsonb;
  -- Every column merge_games sets on the kept row; nothing else is ever written back.
  c_cols    constant text[] := array[
    'description', 'storyline', 'developer', 'publisher', 'series_name', 'players', 'age_rating', 'primary_cover_url',
    'screenshot_url', 'fanart_url', 'coop_notes', 'tier', 'provider_kind', 'release_year', 'external_source',
    'external_ref', 'genres', 'modes', 'media', 'ss_jeu_id', 'ss_scraped_at', 'provider_data', 'igdb_id', 'igdb_slug',
    'igdb_url', 'igdb_match', 'igdb_matched_at', 'igdb_fetched_at', 'igdb_rating', 'igdb_rating_count',
    'igdb_critic_rating', 'igdb_critic_count', 'igdb_total_rating', 'igdb_total_count', 'ttb_main_seconds',
    'ttb_extra_seconds', 'ttb_full_seconds', 'ttb_count', 'igdb_data', 'rating', 'play_status', 'play_notes',
    'game_log', 'is_coop', 'is_iconic', 'esde_playcount', 'esde_playtime_seconds', 'play_count', 'play_seconds',
    'esde_last_played', 'last_played_at', 'started_at', 'first_played_at', 'finished_at', 'synced_at', 'created_at',
    'play_order'];
begin
  if uid is null then
    raise exception 'undo_game_merge: not signed in' using errcode = '42501';
  end if;
  -- Thirty days, held here: an older merge is gone whether or not a later merge has deleted its row yet.
  select * into j from public.game_merge_journal
   where id = p_journal and user_id = uid and created_at >= now() - interval '30 days' for update;
  if not found then return jsonb_build_object('status', 'refused', 'reason', 'gone'); end if;
  if j.undone_at is not null or j.snapshot is null then
    return jsonb_build_object('status', 'refused', 'reason', 'already_undone', 'kept', j.kept_id, 'removed', j.removed_id);
  end if;

  select * into k from public.games where id = j.kept_id and user_id = uid for update;
  if not found then
    return jsonb_build_object('status', 'refused', 'reason', 'kept_gone', 'kept', j.kept_id, 'removed', j.removed_id);
  end if;
  -- The id is the table's key: taken by any account's row, the removed copy cannot come back under it.
  if exists (select 1 from public.games where id = j.removed_id) then
    return jsonb_build_object('status', 'refused', 'reason', 'removed_exists', 'kept', j.kept_id, 'removed', j.removed_id);
  end if;

  v_before := coalesce(j.snapshot -> 'kept' -> 'before', '{}'::jsonb);
  v_after  := coalesce(j.snapshot -> 'kept' -> 'after', '{}'::jsonb);
  -- The last-line guard: a snapshot naming a column outside the merge's own list is not one merge_games wrote.
  if exists (select 1 from jsonb_object_keys(v_before) x(key) where x.key <> all (c_cols))
     or (select count(*) from jsonb_object_keys(v_before)) <> (select count(*) from jsonb_object_keys(v_after))
     or exists (select 1 from jsonb_object_keys(v_after) x(key) where not v_before ? x.key) then
    raise exception 'undo_game_merge: the journal row is not one a merge wrote' using errcode = '22023';
  end if;

  -- The kept game still holds what the merge wrote? Both sides go through the row type, so a time reads the same
  -- whatever time zone the two calls ran in. `synced_at` is a clock the sync moves: not compared.
  v_now := to_jsonb(k);
  v_then := to_jsonb(jsonb_populate_record(k, v_after));
  select coalesce(array_agg(a.key order by a.key), '{}') into v_fields
    from jsonb_object_keys(v_after) a(key)
   where a.key <> 'synced_at' and (v_now -> a.key) is distinct from (v_then -> a.key);
  if cardinality(v_fields) > 0 then
    return jsonb_build_object('status', 'refused', 'reason', 'kept_changed', 'fields', to_jsonb(v_fields), 'kept', j.kept_id, 'removed', j.removed_id);
  end if;
  if (v_after ? 'synced_at') and (v_now -> 'synced_at') is distinct from (v_then -> 'synced_at') then
    v_before := v_before - 'synced_at';
  end if;

  -- Every moved variant is still on the kept game, with the flag the merge left.
  if exists (
    select 1 from jsonb_array_elements(coalesce(j.snapshot -> 'variants', '[]'::jsonb)) v(item)
     where not exists (select 1 from public.game_platforms p
                        where p.id = (v.item ->> 'id')::uuid and p.user_id = uid and p.game_id = j.kept_id
                          and p.is_primary_variant = (v.item ->> 'primary_after')::boolean)
  ) then
    return jsonb_build_object('status', 'refused', 'reason', 'variants_changed', 'kept', j.kept_id, 'removed', j.removed_id);
  end if;

  v_record := coalesce(j.snapshot -> 'record', '{}'::jsonb);
  if coalesce((v_record ->> 'moved')::boolean, false) and not exists (
    select 1 from public.game_scrape_records s
     where s.game_id = j.kept_id and s.user_id = uid and s.fetched_at = (v_record ->> 'fetched_at')::timestamptz
  ) then
    return jsonb_build_object('status', 'refused', 'reason', 'record_changed', 'kept', j.kept_id, 'removed', j.removed_id);
  end if;

  -- ── Put it back ──────────────────────────────────────────────────────────
  -- The removed game, as it was. Only a row that is this account's and carries the journal's id.
  gone := jsonb_populate_record(null::public.games, j.snapshot -> 'removed');
  if gone.id is distinct from j.removed_id or gone.user_id is distinct from uid or gone.library is distinct from 'retro' then
    raise exception 'undo_game_merge: the journal row is not one a merge wrote' using errcode = '22023';
  end if;
  insert into public.games select (gone).*;

  for v_item in select item from jsonb_array_elements(coalesce(j.snapshot -> 'variants', '[]'::jsonb)) v(item) order by (item ->> 'primary_before')::boolean loop
    update public.game_platforms p
       set game_id = j.removed_id, is_primary_variant = (v_item ->> 'primary_before')::boolean
     where p.id = (v_item ->> 'id')::uuid and p.user_id = uid and p.game_id = j.kept_id;
    v_moved := v_moved + 1;
  end loop;

  -- The kept game's open plans before its row changes: this UPDATE is not play, and must not tick one (below).
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'status', t.status, 'completed_at', t.completed_at) order by t.id), '[]'::jsonb)
    into v_open from public.tasks t
   where t.game_id = j.kept_id and t.user_id = uid and t.status in ('open', 'in_progress', 'waiting');

  -- The kept game's changed columns, as they were (a column the merge left alone keeps today's value).
  r := jsonb_populate_record(k, v_before);
  update public.games set
    description = r.description, storyline = r.storyline, developer = r.developer, publisher = r.publisher,
    series_name = r.series_name, players = r.players, age_rating = r.age_rating, primary_cover_url = r.primary_cover_url,
    screenshot_url = r.screenshot_url, fanart_url = r.fanart_url, coop_notes = r.coop_notes, tier = r.tier,
    provider_kind = r.provider_kind, release_year = r.release_year, external_source = r.external_source,
    external_ref = r.external_ref, genres = r.genres, modes = r.modes, media = r.media, ss_jeu_id = r.ss_jeu_id,
    ss_scraped_at = r.ss_scraped_at, provider_data = r.provider_data, igdb_id = r.igdb_id, igdb_slug = r.igdb_slug,
    igdb_url = r.igdb_url, igdb_match = r.igdb_match, igdb_matched_at = r.igdb_matched_at,
    igdb_fetched_at = r.igdb_fetched_at, igdb_rating = r.igdb_rating, igdb_rating_count = r.igdb_rating_count,
    igdb_critic_rating = r.igdb_critic_rating, igdb_critic_count = r.igdb_critic_count,
    igdb_total_rating = r.igdb_total_rating, igdb_total_count = r.igdb_total_count,
    ttb_main_seconds = r.ttb_main_seconds, ttb_extra_seconds = r.ttb_extra_seconds,
    ttb_full_seconds = r.ttb_full_seconds, ttb_count = r.ttb_count, igdb_data = r.igdb_data, rating = r.rating,
    play_status = r.play_status, play_notes = r.play_notes, game_log = r.game_log, is_coop = r.is_coop,
    is_iconic = r.is_iconic, esde_playcount = r.esde_playcount, esde_playtime_seconds = r.esde_playtime_seconds,
    play_count = r.play_count, play_seconds = r.play_seconds, esde_last_played = r.esde_last_played,
    last_played_at = r.last_played_at, started_at = r.started_at, first_played_at = r.first_played_at,
    finished_at = r.finished_at, synced_at = r.synced_at, created_at = r.created_at, play_order = r.play_order
  where id = j.kept_id and user_id = uid;

  -- Plans. First any this undo's own UPDATE just closed (211's trigger, on a last-played time going back): as they
  -- were. Then the ones the merge closed: reopened while still done with exactly the merge's completed_at, and only
  -- to a status a plan can be open in. A second open plan of one game (210's index) leaves a task as it is.
  for v_item in
    select o.item from jsonb_array_elements(v_open) o(item) join public.tasks t on t.id = (o.item ->> 'id')::uuid
     where t.user_id = uid and t.status = 'done'
  loop
    update public.tasks t set status = v_item ->> 'status', completed_at = (v_item ->> 'completed_at')::timestamptz
     where t.id = (v_item ->> 'id')::uuid and t.user_id = uid;
  end loop;
  for v_item in select c.item from jsonb_array_elements(coalesce(j.snapshot -> 'closed_tasks', '[]'::jsonb)) c(item) loop
    continue when (v_item ->> 'status') is null or (v_item ->> 'status') not in ('open', 'in_progress', 'waiting');
    begin
      update public.tasks t set status = v_item ->> 'status', completed_at = (v_item ->> 'completed_at')::timestamptz
       where t.id = (v_item ->> 'id')::uuid and t.user_id = uid and t.game_id = j.kept_id and t.status = 'done'
         and t.completed_at is not distinct from (v_item ->> 'closed_at')::timestamptz;
      if found then v_plans := v_plans + 1; end if;
    exception when check_violation or unique_violation then
      null;
    end;
  end loop;

  -- The ScreenScraper record: moved back, or made again from its copy.
  if coalesce((v_record ->> 'moved')::boolean, false) then
    update public.game_scrape_records s set game_id = j.removed_id where s.game_id = j.kept_id and s.user_id = uid;
  elsif jsonb_typeof(v_record -> 'row') = 'object' then
    insert into public.game_scrape_records
    select x.* from jsonb_populate_record(null::public.game_scrape_records, v_record -> 'row') x
     where x.game_id = j.removed_id and x.user_id = uid;
  end if;

  -- The scrape history of the removed copy.
  insert into public.scrape_decisions
  select x.* from jsonb_populate_recordset(null::public.scrape_decisions, coalesce(j.snapshot -> 'decisions', '[]'::jsonb)) x
   where x.game_id = j.removed_id and x.user_id = uid
  on conflict (id) do nothing;

  -- The tasks that planned the removed copy: their link, while it is still empty. A task that got another link
  -- since (one link a task, 210) keeps it.
  for v_task in select (x.value #>> '{}')::uuid from jsonb_array_elements(coalesce(j.snapshot -> 'tasks', '[]'::jsonb)) x(value) loop
    begin
      update public.tasks t set game_id = j.removed_id where t.id = v_task and t.user_id = uid and t.game_id is null;
      if found then v_tasks := v_tasks + 1; end if;
    exception when check_violation or unique_violation then
      null;
    end;
  end loop;

  update public.game_merge_journal set undone_at = now(), snapshot = null where id = j.id;

  return jsonb_build_object('status', 'restored', 'kept', j.kept_id, 'removed', j.removed_id,
                            'moved_platforms', v_moved, 'relinked_tasks', v_tasks, 'reopened_plans', v_plans);
end;
$$;

revoke all on function public.undo_game_merge(uuid) from public, anon;
grant execute on function public.undo_game_merge(uuid) to authenticated;

comment on function public.undo_game_merge(uuid) is
  'Puts one merge_games call back from game_merge_journal, or answers why not (status refused + reason). Never overwrites a change made since the merge.';

select public.owner_lock_apply('public.game_merge_journal');
