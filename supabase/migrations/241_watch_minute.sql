-- 241 · A watch's time is a whole minute, as Trakt keeps it.
--
-- Why. Trakt sets the seconds of every watched_at to zero since 01.03.2026, stored and newly sent
-- (https://github.com/trakt/trakt-api/discussions/694): a play sent as 20:15:37 is kept as 20:15:00. The app kept a
-- watch to the second (149) and matched its watches to Trakt's plays by the second. A read-only count on the live
-- database on 22.12.2026 (run by the owner) confirmed what Trakt returns: of 2,976 watches linked to a Trakt play, the
-- 2,905 with a time are all on a whole minute (0 carry seconds), 71 have no time, and 0 watches are unlinked. Nothing
-- was stuck; this is for what happens next:
--   · a watch added here with seconds could not match its play "at the same second": the pull linked it only in date
--     order, not at all in the link-only mode, and its removal before a pull answered "gone already" (the play stayed
--     on Trakt and came back) — fixed in trakt-api's traktWatchPlan (it compares by the minute now);
--   · the pull then moved the watch to Trakt's minute, so 216's untick no longer found "the watch the tick wrote, still
--     at its date" (20:15:00 is not 20:15:37): the watch and its Trakt play stayed after the plan was reopened
--     (scripts/db-tests/watch-minute/before.sql shows it on 216 alone).
-- One rule from here on: a watch's time is a whole minute (UTC — every time zone in use is whole minutes from UTC, so
-- it is the same minute everywhere; said explicitly so the session's time zone can never matter).
--
-- A. media_watch_before (149's function, extended — the one before trigger, no second one beside it). Any writer's
--    watch is stored at its whole minute: the Media page, a done plan (216), the cache columns' translation (149's
--    reconcile), Undo, the Trakt pull. Unknown dates stay what they are (a movie's NULL, an episode's epoch). On an
--    update, a new date in the SAME minute is no new date: for every writer but the sync the row stays exactly as
--    stored — date, Trakt link and source — so nothing is queued for Trakt (before: a re-date inside one minute
--    removed the play on Trakt and added it again at the same minute). A new date in another minute drops the link as
--    before. The sync's own write always holds the minute.
--    Its search_path is '' from here on (149 gave it public; AGENTS.md → Security: a SECURITY DEFINER function runs
--    with search_path ''). Every name in it is schema-qualified, as in 149. One thing stood in the way and is fixed
--    at its root here: this function inserts an episode's first user_tv_episodes row, and 050's
--    sync_tv_entry_progress() — SECURITY DEFINER, no search_path of its own, its tables named unqualified — fires on
--    that insert and ran under THIS function's search_path (with '' it failed: relation "user_tv_episodes" does not
--    exist). So 050's function is re-created first with search_path '' and its two tables qualified — the same body,
--    nothing else — and revoked from every caller (a trigger function is never an RPC). Nothing else runs under
--    either: the other triggers on those writes have their own search_path (043/216's slot rule, the audit) or use no
--    name at all (update_updated_at), the triggers bound to status, rating, favorite, note or rewatch columns do not
--    fire for the progress pointer, and 149's reconcile is deferred to the end of the transaction with its own.
-- B. tasks_link_effects (216's function, every effect carried over). The tick dates its watch at the minute, and the
--    untick finds "the watch the tick wrote, still at its date" by the minute — also for a ledger row written before
--    this migration, which holds a second-precise date, and for a watch the pull has moved to Trakt's minute since.
--    A watch the owner re-dated (another minute) is left alone as before.
-- C. A watch closing its plan (211's close_linked_plans for a movie, 216's media_watch_closes_show_plans for an
--    episode) compared the watch's time with the moment the plan was made ("a record from before the plan was made
--    closes nothing"). A watch written on the Media page seconds after its plan is now stored at the start of that
--    minute — before the plan's creation second — so the rule reads the plan's creation by the minute too: a watch
--    dated in the minute the plan was made, or later, closes it. Books and games keep their exact clocks (the
--    helper's new comparison is the movie's only).
--
-- No row is changed here: re-dating a watch fires A and would drop its Trakt link, and the live count says no row
-- needs it. A watch written before this migration that still carries seconds is matched by its minute everywhere, and
-- the pull's link moves it to the minute.
--
-- Deploy order: migrations run before functions. The trakt-api from before this change matches by the second, which
-- a watch stored at :00 satisfies — it works with this migration as it is.
--
-- Security (AGENTS.md → the warning). What each input could steer:
--   · media_watches.watched_at (the browser's): a timestamp only; truncated for every writer here. It decides the date
--     of the play added on Trakt (as before) and, for a watch NOT yet linked, which play its removal names — one play
--     of that same item in that same minute that no watch left here accounts for (trakt-api's playToRemove). Trakt
--     keeps every play at :00, so a forged time of hh:mm:00 already reached exactly those plays: the set is unchanged.
--   · media_watches.trakt_history_id / source: still the sync's alone — every other writer's value is dropped on
--     insert and pinned to the stored one on update (unchanged), so a remove by id is never browser-chosen.
--   · tasks.completed_at (the browser's): the tick's time, capped at now and floored at 1971 as before, then its minute.
--   · task_link_effects (the ledger): written only by B's trigger, never the browser; the untick still deletes only
--     the watch the ledger names, of that user and that movie or episode. A forged re-date inside the minute changes
--     nothing; to another minute it makes the untick leave the watch, as before.
--   · tasks.created_at in C: only decides whether the user's own open plan of that same item is closed by the user's
--     own watch — a status the browser can set itself.
-- Every SECURITY DEFINER function here has search_path '' (B and C as before; A and 050's progress function from this
-- migration on), every query stays scoped to the row's own user exactly as it was (A still refuses a movie entry
-- that is someone else's), nothing is granted to a caller, nothing calls outside the database. No table, no column.
-- Re-runnable: CREATE OR REPLACE only.

-- ── A. Before a watch is written: its whole minute, its shape, its parent, its Trakt link ──
-- <media-watch-before>
-- 050's show-progress pointer (current_season / current_episode follow the watched episodes), word for word, with its
-- own search_path and its two tables qualified — so it no longer depends on the search_path of whoever wrote the row.
CREATE OR REPLACE FUNCTION public.sync_tv_entry_progress() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_entry_id uuid;
  v_season   int;
  v_episode  int;
BEGIN
  v_entry_id := COALESCE(NEW.tv_entry_id, OLD.tv_entry_id);

  SELECT season_number, episode_number
    INTO v_season, v_episode
    FROM public.user_tv_episodes
   WHERE tv_entry_id = v_entry_id AND watched_at IS NOT NULL
   ORDER BY season_number DESC, episode_number DESC
   LIMIT 1;

  UPDATE public.user_tv_entries
     SET current_season  = COALESCE(v_season, 1),
         current_episode = COALESCE(v_episode, 0),
         updated_at      = now()
   WHERE id = v_entry_id;

  RETURN COALESCE(NEW, OLD);
END;
$$;
REVOKE ALL ON FUNCTION public.sync_tv_entry_progress() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.media_watch_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_sync  boolean := public.trakt_sync_writing();
  v_entry uuid;
  v_ep    public.user_tv_episodes%ROWTYPE;
  v_owner uuid;
  v_prev  text;
BEGIN
  NEW.watched_at := date_trunc('minute', NEW.watched_at, 'UTC');
  IF TG_OP = 'UPDATE' THEN
    NEW.user_id := OLD.user_id; NEW.kind := OLD.kind; NEW.movie_entry_id := OLD.movie_entry_id;
    NEW.episode_id := OLD.episode_id; NEW.tv_series_id := OLD.tv_series_id;
    NEW.season_number := OLD.season_number; NEW.episode_number := OLD.episode_number;
    NEW.created_at := OLD.created_at;
    IF NOT v_sync THEN
      IF NEW.watched_at IS DISTINCT FROM date_trunc('minute', OLD.watched_at, 'UTC') THEN
        NEW.trakt_history_id := NULL; NEW.source := 'app';
      ELSE
        -- The same minute is the same time: the watch stays exactly as it is stored — its date (a row from before
        -- 241 may still carry seconds; only the sync's link moves it to the minute), its Trakt link and its source.
        NEW.watched_at := OLD.watched_at;
        NEW.trakt_history_id := OLD.trakt_history_id; NEW.source := OLD.source;
      END IF;
    ELSIF OLD.source = 'app' THEN
      NEW.source := 'app';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT v_sync THEN NEW.trakt_history_id := NULL; NEW.source := 'app'; END IF;

  IF NEW.kind = 'movie' THEN
    SELECT user_id INTO v_owner FROM public.user_movie_entries WHERE id = NEW.movie_entry_id;
    IF v_owner IS NOT NULL AND v_owner <> NEW.user_id THEN
      RAISE EXCEPTION 'media_watches: that movie entry belongs to someone else' USING errcode = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- Episode: the row named by episode_id (a row put back: Undo), else the one
  -- for show + season + episode (a new watch).
  IF NEW.episode_id IS NOT NULL THEN
    SELECT * INTO v_ep FROM public.user_tv_episodes WHERE id = NEW.episode_id AND user_id = NEW.user_id;
    -- Not (yet) there: an undo that puts the episode row back in a later
    -- step retries on this error (150); never a second row for the episode.
    IF v_ep.id IS NULL THEN
      RAISE EXCEPTION 'media_watches: its episode row is not there' USING errcode = '23503';
    END IF;
  ELSE
    IF NEW.tv_series_id IS NULL OR NEW.season_number IS NULL OR NEW.episode_number IS NULL THEN
      RAISE EXCEPTION 'media_watches: an episode watch needs tv_series_id, season_number and episode_number' USING errcode = '23502';
    END IF;
    SELECT * INTO v_ep FROM public.user_tv_episodes
     WHERE user_id = NEW.user_id AND tv_series_id = NEW.tv_series_id
       AND season_number = NEW.season_number AND episode_number = NEW.episode_number;
  END IF;
  IF v_ep.id IS NULL THEN
    -- The episode has no row yet (a first watch): create it under the
    -- show's library entry. The cache trigger fills its date and plays right
    -- after this insert.
    SELECT id INTO v_entry FROM public.user_tv_entries WHERE user_id = NEW.user_id AND tv_series_id = NEW.tv_series_id;
    IF v_entry IS NULL THEN
      RAISE EXCEPTION 'media_watches: the show is not in the library' USING errcode = '23503';
    END IF;
    v_prev := current_setting('app.media_watch_cache', true);
    PERFORM set_config('app.media_watch_cache', 'on', true);
    INSERT INTO public.user_tv_episodes (user_id, tv_entry_id, tv_series_id, season_number, episode_number, watched_at, repeat_count)
    VALUES (NEW.user_id, v_entry, NEW.tv_series_id, NEW.season_number, NEW.episode_number, NEW.watched_at, 0)
    RETURNING * INTO v_ep;
    PERFORM set_config('app.media_watch_cache', coalesce(v_prev, ''), true);
  END IF;
  NEW.episode_id := v_ep.id;
  NEW.tv_series_id := v_ep.tv_series_id;
  NEW.season_number := v_ep.season_number;
  NEW.episode_number := v_ep.episode_number;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.media_watch_before() FROM PUBLIC, anon, authenticated;
-- </media-watch-before>

comment on column public.media_watches.watched_at is
  '241: a whole minute (UTC), as Trakt keeps a play — media_watch_before truncates every writer''s value. NULL = a movie''s unknown date; the epoch = an episode''s. A row written before 241 may still carry seconds until the Trakt pull links it.';

-- ── B. The effects of a done plan (216's function; the movie and episode watch at the minute) ──

create or replace function public.tasks_link_effects()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_at      timestamptz;
  v_row     jsonb;
  e         public.task_link_effects;
  v_phase   public.project_phases;
  v_movie   public.user_movie_entries;
  v_show    public.user_tv_entries;
  v_tick    timestamptz;
  v_season  integer;
  v_episode integer;
  v_watch   uuid;
  v_watched timestamptz;
  v_status  text;
  v_back    text;
  v_restore boolean;
begin
  if new.user_id is null or not exists (select 1 from auth.users u where u.id = new.user_id) then return null; end if;

  -- ── Done: each effect once ──
  if new.status = 'done' and old.status is distinct from 'done' then
    v_at := coalesce(new.completed_at, now());

    -- A wishlist thing (not a quick-list errand, a general wish, or a thing already bought): bought, as a draft.
    if new.shop_item_id is not null then
      select to_jsonb(s) into v_row from public.shop_items s
       where s.id = new.shop_item_id and s.user_id = new.user_id
         and s.list = 'wishlist' and s.kind = 'item' and s.status = 'wishlist';
      if v_row is not null and not exists (select 1 from public.task_link_effects x where x.task_id = new.id and x.effect = 'shop_bought') then
        update public.shop_items set status = 'bought', bought_at = v_at
         where id = new.shop_item_id and user_id = new.user_id;
        insert into public.task_link_effects (task_id, effect, user_id, target_id, before, after)
        select new.id, 'shop_bought', new.user_id, s.id,
               jsonb_build_object('status', v_row -> 'status', 'bought_at', v_row -> 'bought_at'),
               public.shop_draft_facts(to_jsonb(s))
          from public.shop_items s where s.id = new.shop_item_id and s.user_id = new.user_id
        on conflict (task_id, effect) do nothing;
        perform public.notify(new.user_id, 'shop_bought_draft', 'shop_item', new.shop_item_id, 'shop_bought:' || new.id::text);
      end if;
    end if;

    -- A wish: fulfilled.
    if new.wish_item_id is not null then
      select to_jsonb(w) into v_row from public.wish_items w
       where w.id = new.wish_item_id and w.user_id = new.user_id and w.status in ('idea', 'planned');
      if v_row is not null and not exists (select 1 from public.task_link_effects x where x.task_id = new.id and x.effect = 'wish_done') then
        update public.wish_items set status = 'done' where id = new.wish_item_id and user_id = new.user_id;
        -- Its state as the effect left it, with its clock: a wish the owner marked done again by hand is the owner's.
        insert into public.task_link_effects (task_id, effect, user_id, target_id, before, after)
        select new.id, 'wish_done', new.user_id, w.id, jsonb_build_object('status', v_row -> 'status'),
               jsonb_build_object('status', w.status, 'updated_at', to_jsonb(w) -> 'updated_at')
          from public.wish_items w where w.id = new.wish_item_id and w.user_id = new.user_id
        on conflict (task_id, effect) do nothing;
      end if;
    end if;

    -- A project phase: done when this was its last open task.
    if new.project_phase_id is not null then
      select * into v_phase from public.project_phases p
       where p.id = new.project_phase_id and p.user_id = new.user_id and p.status <> 'done';
      if v_phase.id is not null
         and not exists (select 1 from public.tasks x where x.project_phase_id = new.project_phase_id and x.user_id = new.user_id
                           and x.id <> new.id and x.status not in ('done', 'cancelled'))
         and not exists (select 1 from public.task_link_effects x where x.task_id = new.id and x.effect = 'phase_done') then
        update public.project_phases set status = 'done' where id = v_phase.id and user_id = new.user_id;
        insert into public.task_link_effects (task_id, effect, user_id, target_id, before, after)
        select new.id, 'phase_done', new.user_id, p.id, jsonb_build_object('status', v_phase.status),
               jsonb_build_object('status', p.status, 'done_at', p.done_at)
          from public.project_phases p where p.id = v_phase.id
        on conflict (task_id, effect) do nothing;
      end if;
    end if;

    -- 216 · A movie: watched, dated at the tick (never in the future) — once, and not when a watch is its record already.
    if new.movie_entry_id is not null and pg_trigger_depth() = 1 and not public.trakt_sync_writing()
       and not exists (select 1 from public.task_link_effects x where x.task_id = new.id and x.effect = 'movie_watched') then
      v_at := date_trunc('minute', least(v_at, now()), 'UTC');
      select * into v_movie from public.user_movie_entries m
       where m.id = new.movie_entry_id and m.user_id = new.user_id
       for update;
      -- A close time before 1971 is no tick time (Trakt's "unknown date" is the epoch): no watch is pushed for it.
      if v_movie.id is not null and v_at >= timestamptz '1971-01-02 00:00:00+00'
         and not exists (select 1 from public.media_watches w
                          where w.movie_entry_id = v_movie.id and w.user_id = new.user_id and w.kind = 'movie'
                            and w.watched_at >= timestamptz '1971-01-01 00:00:00+00'
                            and (w.watched_at at time zone 'Europe/Oslo')::date = (v_at at time zone 'Europe/Oslo')::date) then
        insert into public.media_watches (user_id, kind, movie_entry_id, watched_at)
        values (new.user_id, 'movie', v_movie.id, v_at)
        returning id, watched_at into v_watch, v_watched;
        -- 149's cache made a Wishlist / Upcoming film Completed or ended its rewatch round; any other status is made
        -- Completed the way the Media page's Completed does.
        update public.user_movie_entries set status = 'completed'
         where id = v_movie.id and user_id = new.user_id and status <> 'completed';
        insert into public.task_link_effects (task_id, effect, user_id, target_id, before, after)
        select new.id, 'movie_watched', new.user_id, m.id,
               jsonb_build_object('status', v_movie.status, 'rewatch_round', v_movie.rewatch_round,
                                  'rewatch_started_at', v_movie.rewatch_started_at),
               jsonb_build_object('watch_id', v_watch, 'watched_at', v_watched, 'status', m.status)
          from public.user_movie_entries m where m.id = v_movie.id and m.user_id = new.user_id
        on conflict (task_id, effect) do nothing;
      end if;
    end if;

    -- 216 · One episode of a show — the plan's own, or for a plan of the whole show the show's next episode, decided now
    -- and recorded (owner: "Yes") — watched, dated at the tick: the movie's rules. Its own slot stays (plan_tick_task).
    if new.tv_entry_id is not null and pg_trigger_depth() = 1 and not public.trakt_sync_writing()
       and not exists (select 1 from public.task_link_effects x where x.task_id = new.id and x.effect = 'episode_watched') then
      v_tick := date_trunc('minute', least(coalesce(new.completed_at, now()), now()), 'UTC');
      select * into v_show from public.user_tv_entries s
       where s.id = new.tv_entry_id and s.user_id = new.user_id
       for update;
      v_season := new.link_season;
      v_episode := new.link_episode;
      if v_show.id is not null and v_season is null and v_episode is null then
        select n.season_number, n.episode_number into v_season, v_episode from public.show_next_episode(v_show.id, new.user_id) n;
      end if;
      if v_show.id is not null and v_show.tv_series_id is not null and v_tick >= timestamptz '1971-01-02 00:00:00+00'
         and v_season is not null and v_episode is not null
         and not exists (select 1 from public.media_watches w
                          where w.user_id = new.user_id and w.kind = 'episode' and w.tv_series_id = v_show.tv_series_id
                            -- A whole-show plan: any episode of the show watched that day is the evening's record.
                            and (new.link_season is null or (w.season_number = v_season and w.episode_number = v_episode))
                            and w.watched_at >= timestamptz '1971-01-01 00:00:00+00'
                            and (w.watched_at at time zone 'Europe/Oslo')::date = (v_tick at time zone 'Europe/Oslo')::date) then
        perform set_config('app.plan_tick', new.id::text || ':' || txid_current()::text, true);
        insert into public.media_watches (user_id, kind, tv_series_id, season_number, episode_number, watched_at)
        values (new.user_id, 'episode', v_show.tv_series_id, v_season, v_episode, v_tick)
        returning id, watched_at into v_watch, v_watched;
        perform set_config('app.plan_tick', '', true);
        -- The show moves on as the Trakt sync would set it (traktSyncPlan's statusFor), so the app and Trakt agree:
        -- Completed once every aired regular episode by the stored TMDB data has a watch (161's media_all_aired_watched),
        -- else Watching (a Wishlist, Upcoming or Paused show too); started_at set when empty, finished_at when Completed.
        -- Dropped, Completed and a rewatch round (149's cache ends it) are left as they are.
        update public.user_tv_entries s
           set status = t.target,
               started_at = coalesce(s.started_at, v_tick),
               finished_at = case when t.target = 'completed' then coalesce(s.finished_at, v_tick) else s.finished_at end
          from (select case when public.media_all_aired_watched(v_show.id) then 'completed' else 'watching' end as target) t
         where s.id = v_show.id and s.user_id = new.user_id
           and s.status in ('wishlist', 'upcoming', 'paused', 'watching') and s.rewatch_round is null
           and (s.status <> t.target or s.started_at is null or (t.target = 'completed' and s.finished_at is null));
        insert into public.task_link_effects (task_id, effect, user_id, target_id, before, after)
        select new.id, 'episode_watched', new.user_id, s.id,
               jsonb_build_object('status', v_show.status, 'rewatch_round', v_show.rewatch_round,
                                  'rewatch_started_at', v_show.rewatch_started_at,
                                  'started_at', to_jsonb(v_show.started_at), 'finished_at', to_jsonb(v_show.finished_at)),
               jsonb_build_object('watch_id', v_watch, 'watched_at', v_watched, 'status', s.status,
                                  'started_at', to_jsonb(s.started_at), 'finished_at', to_jsonb(s.finished_at),
                                  'season', v_season, 'episode', v_episode, 'next', new.link_season is null)
          from public.user_tv_entries s where s.id = v_show.id and s.user_id = new.user_id
        on conflict (task_id, effect) do nothing;
      end if;
    end if;
    return null;
  end if;

  -- ── Reopened or cancelled after done: undo each effect once, only what it set and still holds ──
  if old.status = 'done' and new.status is distinct from 'done' then
    for e in select * from public.task_link_effects x where x.task_id = new.id and x.user_id = new.user_id loop
      if e.effect = 'shop_bought' then
        update public.shop_items s
           set status = e.before ->> 'status', bought_at = (e.before ->> 'bought_at')::timestamptz
         where s.id = e.target_id and s.user_id = e.user_id
           and public.shop_draft_facts(to_jsonb(s)) = e.after;
        delete from public.notifications n
         where n.user_id = e.user_id and n.dedupe_key = 'shop_bought:' || new.id::text;
      elsif e.effect = 'wish_done' then
        update public.wish_items w set status = e.before ->> 'status'
         where w.id = e.target_id and w.user_id = e.user_id and w.status = e.after ->> 'status'
           and (to_jsonb(w) -> 'updated_at') is not distinct from (e.after -> 'updated_at');
      elsif e.effect = 'phase_done' then
        update public.project_phases p set status = e.before ->> 'status'
         where p.id = e.target_id and p.user_id = e.user_id and p.status = 'done'
           and p.done_at is not distinct from (e.after ->> 'done_at')::timestamptz;
      elsif e.effect = 'movie_watched' then
        -- 216 · Only the watch the tick wrote, still at its date (a Trakt link added by the sync since is fine).
        v_watch := null;
        select w.id into v_watch from public.media_watches w
         where w.id = (e.after ->> 'watch_id')::uuid and w.user_id = e.user_id and w.kind = 'movie'
           and w.movie_entry_id = e.target_id
           and date_trunc('minute', w.watched_at, 'UTC') is not distinct from date_trunc('minute', (e.after ->> 'watched_at')::timestamptz, 'UTC')
         for update;
        if v_watch is not null then
          select m.status into v_status from public.user_movie_entries m
           where m.id = e.target_id and m.user_id = e.user_id
           for update;
          v_back := e.before ->> 'status';
          v_restore := v_status is not distinct from (e.after ->> 'status') and v_back is distinct from v_status;
          -- Through Paused: 161's guard would read Completed → Watching as a new rewatch round.
          if v_restore and v_back in ('watching', 'paused', 'dropped') then
            update public.user_movie_entries set status = 'paused'
             where id = e.target_id and user_id = e.user_id and status <> 'paused';
          end if;
          delete from public.media_watches where id = v_watch and user_id = e.user_id;
          if v_restore and v_back in ('watching', 'paused', 'dropped') then
            update public.user_movie_entries
               set status = v_back,
                   rewatch_round = (e.before ->> 'rewatch_round')::integer,
                   rewatch_started_at = (e.before ->> 'rewatch_started_at')::timestamptz
             where id = e.target_id and user_id = e.user_id;
          elsif v_restore and v_back = 'upcoming' then
            -- 149's cache put a film with no watch left on Wishlist; it was Upcoming.
            update public.user_movie_entries set status = 'upcoming'
             where id = e.target_id and user_id = e.user_id and status = 'wishlist'
               and not exists (select 1 from public.media_watches w where w.movie_entry_id = e.target_id and w.user_id = e.user_id);
          end if;
        end if;
      elsif e.effect = 'episode_watched' then
        -- 216 · Only the episode watch the tick wrote, still at its date; a rewatch round it finished comes back.
        v_watch := null;
        select w.id into v_watch from public.media_watches w
         where w.id = (e.after ->> 'watch_id')::uuid and w.user_id = e.user_id and w.kind = 'episode'
           and w.season_number = (e.after ->> 'season')::integer and w.episode_number = (e.after ->> 'episode')::integer
           and w.tv_series_id = (select s.tv_series_id from public.user_tv_entries s where s.id = e.target_id and s.user_id = e.user_id)
           and date_trunc('minute', w.watched_at, 'UTC') is not distinct from date_trunc('minute', (e.after ->> 'watched_at')::timestamptz, 'UTC')
         for update;
        if v_watch is not null then
          -- The show exactly as the tick left it (status and dates, compared as times — never as text, which follows
          -- the session's time zone), or the owner's since.
          select (s.status is not distinct from (e.after ->> 'status')
                  and s.started_at is not distinct from (e.after ->> 'started_at')::timestamptz
                  and s.finished_at is not distinct from (e.after ->> 'finished_at')::timestamptz)
            into v_restore
            from public.user_tv_entries s where s.id = e.target_id and s.user_id = e.user_id
           for update;
          delete from public.media_watches where id = v_watch and user_id = e.user_id;
          if coalesce(v_restore, false)
             and (e.before ->> 'status' is distinct from e.after ->> 'status'
                  or (e.before ->> 'started_at')::timestamptz is distinct from (e.after ->> 'started_at')::timestamptz
                  or (e.before ->> 'finished_at')::timestamptz is distinct from (e.after ->> 'finished_at')::timestamptz) then
            -- Completed → Watching / Paused / Dropped through Paused, as the movie's: when the tick's watch was not the
            -- episode's only one every aired episode still has a watch, and 161's guard would read Completed → Watching
            -- as a new rewatch round.
            if e.after ->> 'status' = 'completed' and e.before ->> 'status' in ('watching', 'paused', 'dropped') then
              update public.user_tv_entries s set status = 'paused'
               where s.id = e.target_id and s.user_id = e.user_id and s.status <> 'paused';
            end if;
            update public.user_tv_entries s
               set status = e.before ->> 'status',
                   rewatch_round = (e.before ->> 'rewatch_round')::integer,
                   rewatch_started_at = (e.before ->> 'rewatch_started_at')::timestamptz,
                   started_at = case when e.before ? 'started_at' then (e.before ->> 'started_at')::timestamptz else s.started_at end,
                   finished_at = case when e.before ? 'finished_at' then (e.before ->> 'finished_at')::timestamptz else s.finished_at end
             where s.id = e.target_id and s.user_id = e.user_id;
          end if;
        end if;
      end if;
      delete from public.task_link_effects x where x.task_id = e.task_id and x.effect = e.effect;
    end loop;
  end if;
  return null;
end
$$;
revoke all on function public.tasks_link_effects() from public, anon, authenticated;

-- ── C. A watch closes its plan: "not from before the plan was made", by the minute ──

-- 211's helper. $7: the record is a watch (a movie) — its time is a whole minute, so the plan's creation is read by
-- the minute; a book's reading and a game's play keep their exact times.
create or replace function public.close_linked_plans(p_user uuid, p_col text, p_id uuid, p_day date, p_at timestamptz, p_on_or_after boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if p_col not in ('movie_entry_id', 'book_id', 'game_id') then
    raise exception 'close_linked_plans: unknown column' using errcode = '22023';
  end if;
  if p_user is null or p_id is null or p_day is null then return 0; end if;
  execute format(
    'update public.tasks t set status = ''done'', completed_at = $4
      where t.user_id = $1 and t.%I = $2 and t.status in (''open'', ''in_progress'', ''waiting'')
        and ($6 is null or $6 >= case when $7 then date_trunc(''minute'', t.created_at, ''UTC'') else t.created_at end)
        and case when public.task_plan_day(t.id) is null then (t.created_at at time zone ''Europe/Oslo'')::date <= $3
                 when $5 then public.task_plan_day(t.id) <= $3
                 else public.task_plan_day(t.id) = $3 end', p_col)
    using p_user, p_id, p_day, coalesce(p_at, now()), p_on_or_after, p_at, p_col = 'movie_entry_id';
  get diagnostics n = row_count;
  return n;
end
$$;
revoke all on function public.close_linked_plans(uuid, text, uuid, date, timestamptz, boolean) from public, anon, authenticated;

-- 216's rule for an episode (a plan of that exact episode with no slot, and the plan of the whole show).
create or replace function public.media_watch_closes_show_plans()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry uuid;
  v_day   date := public.media_watch_plan_day(new.watched_at);
  v_at    timestamptz := case when new.watched_at >= timestamptz '1971-01-01 00:00:00+00' then new.watched_at end;
begin
  if v_day is null or public.plan_tick_task() is not null then return null; end if;
  select e.id into v_entry from public.user_tv_entries e
   where e.user_id = new.user_id and e.tv_series_id = new.tv_series_id;
  if v_entry is null then return null; end if;
  update public.tasks t set status = 'done', completed_at = coalesce(v_at, now())
   where t.user_id = new.user_id and t.tv_entry_id = v_entry and t.status in ('open', 'in_progress', 'waiting')
     and ((t.link_season is null and t.link_episode is null)
          or (t.link_season = new.season_number and t.link_episode = new.episode_number
              and not exists (select 1 from public.time_blocks b where b.task_id = t.id and b.user_id = t.user_id)))
     and (v_at is null or v_at >= date_trunc('minute', t.created_at, 'UTC'))
     and case when public.task_plan_day(t.id) is null then (t.created_at at time zone 'Europe/Oslo')::date <= v_day
              else public.task_plan_day(t.id) <= v_day end;
  return null;
end
$$;
revoke all on function public.media_watch_closes_show_plans() from public, anon, authenticated;
