-- 244 · No SECURITY DEFINER function is left with a plain `search_path = public`; the cache translation of a watch
--       reads its date by the minute.
--
-- The owner's words this answers (23.12.2026): "Do the cleanups as well" and "Go". The item is from PR #693's
-- security review (22.12.2026), on that PR's "To do later" list: "About 158 older `search_path = public` lines in
-- earlier migrations (a wider cleanup)." The rule it is measured against (AGENTS.md → Security): "SECURITY DEFINER:
-- `search_path = ''`, every query scoped to the row's own user, no grant to `authenticated` unless the caller is
-- checked."
--
-- What the setting does. A SECURITY DEFINER function runs with its owner's rights. With `search_path = public` an
-- unqualified table or type name in it is looked up in the caller's temporary schema first (Postgres searches pg_temp
-- first unless the path names it), then in public — so a caller who can make a temporary table could put its own in
-- front of the real one. Nothing reaches that through the app today (the browser can create neither a temporary table
-- nor anything in public through PostgREST).
--
-- What 244 covers, exactly: the SECURITY DEFINER functions in public that these migration files define. After it none
-- of them has a plain `search_path = public`. Left for later, and not touched here: 49 SECURITY INVOKER functions
-- that still have a plain `public` (they run with the caller's own rights, so the rule quoted above does not name
-- them) — 8 of those are called by a SECURITY DEFINER function and still look names up their own way when they are:
-- item_occurrence, link_rule_enabled, media_all_aired_watched, media_rewatch_finished, media_watch_plan_day,
-- repeat_day_task, repeat_days_follow_rule, repeat_days_for_user. And whatever only the live database has.
--
-- The inventory. Built from a database with every migration 001–243 applied in order (scripts/db-tests/definer-path/
-- base.sql + scripts/verify-db-definer-path.mjs; pg_proc is read, not the files): 109 SECURITY DEFINER functions in
-- public, 80 already with `search_path = ''`, 29 not. A second count from the files' newest definitions gives the same
-- 29 (scripts/verify-definer-path.cjs). The "about 158 lines" are mostly older copies that a later migration replaced.
-- What only the live database has — a function made by hand, or one that differs from these files — is not in it.
--
-- Two outcomes, and no function changed in a way that is not proven:
--
--   A. `search_path = ''` — 25 functions whose body already names every table, type and function with its schema.
--      ALTER FUNCTION only: the body is not touched. Proof, run on every PR by verify-db-definer-path on the database
--      built from the migrations: (1) a check of each body against the catalogue — no name of a table, type or function
--      that lives outside pg_catalog appears without its schema; (2) the same for every function that would run under
--      their search_path (a trigger function with none of its own that their writes fire — 241's 050 case — or one they
--      call); (3) scenarios that run them with `''`, and for every schema-qualified name in every one of these bodies a
--      copy of the function with that one name unqualified, which the scenarios must then fail on — so each statement
--      that names anything is shown to run; (4) the two LANGUAGE sql ones are re-created from their own definition
--      there, which Postgres itself validates under `''`.
--      The proof is of the body in these files. So `''` is set only where the function's body IS that body (md5 of
--      prosrc with whitespace collapsed, listed below); a function that differs on the database this runs on gets
--      outcome B instead, and one that is not there is skipped.
--
--   B. `search_path = public, pg_temp` — not yet `''`, and why. Naming pg_temp last puts temporary objects behind
--      public's instead of in front; every other name resolves exactly as before, so it cannot break the function.
--      That holds only for a function whose setting is exactly `public` today, so only such a function gets it: one
--      found with any other setting, or with none, is named in a warning and left as it is.
--      It relies on one thing, asserted below as a hard stop: neither anon nor authenticated may CREATE in public.
--        · training_move_past_week(uuid, date, time, time) (169) — tables and four helper functions named without a
--          schema, in five branches; qualifying them needs a scenario for each branch that this PR does not have.
--        · training_first_plan_backfill() (167) — tables named without a schema; a one-off backfill helper, callable by
--          the service role only.
--      Not changed: ai_run_read_query(text) (185/189) is `public, extensions, pg_temp` on purpose — it runs the
--      assistant's own SELECT, whose unqualified table names must resolve as PostgREST's do; pg_temp is already last.
--
-- C. media_watch_reconcile (149's function; the owner-critic review of PR #693: "149's cache translation still
--    compares by the second"). Since 241 a watch is kept at its whole minute, but the translation of a cache-column write
--    (user_tv_episodes / user_movie_entries .watched_at, .repeat_count) into watches still read the written date by
--    the second. A write that changed only the seconds, with the same play count, asked the latest watch to take that
--    date; 241's before trigger answered "the same minute is no new date" and kept the watch — and the cache column
--    kept the seconds, saying something no watch says (reproduced on the database at 243:
--    scripts/db-tests/definer-path/before.sql). Now the written date is read at its whole minute and compared with the
--    latest watch's minute (241's rule: date_trunc('minute', …, 'UTC') on both sides); when the plays and the minute
--    are the same, nothing is translated and the cache column gets the latest watch's own time back. Every other line
--    is 149's (verify-db-definer-path compares the two, and re-runs 149's and 161's own scenarios with it). It is
--    re-created with `search_path = ''` under proof A.
--    media_watch_cache is not changed: it compares the cache column with the latest watch to decide whether to
--    rewrite it, where a finer comparison is the safe one.
--
-- Security (AGENTS.md → the warning). No input is read: no table, column, grant, policy or trigger is added or
-- removed, no row is written, nothing is granted, nothing calls outside the database. Every function keeps its owner,
-- its rights, its volatility and its result type. media_watch_reconcile keeps every query scoped as 149 wrote it (the
-- row the trigger fired for, by id); its new write is the cache column of that same row, set to that row's own latest
-- watch, under the same transaction-local guard as 149's sync branch (app.media_watch_cache).
-- Re-runnable: ALTER FUNCTION … SET and CREATE OR REPLACE only; a second run changes nothing.

-- ── 0. What outcome B relies on ─────────────────────────────────────────────────────────────────────────────────────
do $$
begin
  if has_schema_privilege('anon', 'public', 'CREATE') or has_schema_privilege('authenticated', 'public', 'CREATE') then
    raise exception '244: anon or authenticated may CREATE in schema public. Nothing was changed. Take that right away (docs/deploy-checklist.md), then run the deploy again.'
      using errcode = '42501';
  end if;
end $$;

-- ── C. A cache-column write becomes watches: its date by the minute ─────────────────────────────────────────────────
-- <media-watch-reconcile>
CREATE OR REPLACE FUNCTION public.media_watch_reconcile() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_sync   boolean := public.trakt_sync_writing();
  v_source text := CASE WHEN public.trakt_sync_writing() THEN 'backfill' ELSE 'app' END;
  v_prev   text;
  e        public.user_tv_episodes%ROWTYPE;
  m        public.user_movie_entries%ROWTYPE;
  v_user   uuid;
  v_kind   text;
  v_at     timestamptz;    -- the date the writer left in the cache column, at its whole minute (241)
  v_target integer;
  v_n      integer;
  v_latest timestamptz;
  v_moved  boolean;
  v_unknown boolean;
  v_keep   uuid;
BEGIN
  IF TG_TABLE_NAME = 'user_tv_episodes' THEN
    SELECT * INTO e FROM public.user_tv_episodes WHERE id = NEW.id;
    IF e.id IS NULL THEN RETURN NULL; END IF;
    v_kind := 'episode'; v_user := e.user_id; v_at := date_trunc('minute', e.watched_at, 'UTC');
    SELECT count(*), max(watched_at) INTO v_n, v_latest FROM public.media_watches WHERE episode_id = e.id;
    IF e.watched_at IS NULL THEN
      -- Not watched: every watch goes (its whole-episode remove was queued by trakt_outbox_episode).
      IF v_n > 0 THEN
        v_prev := current_setting('app.media_watch_bulk', true);
        PERFORM set_config('app.media_watch_bulk', 'on', true);
        DELETE FROM public.media_watches WHERE episode_id = e.id;
        PERFORM set_config('app.media_watch_bulk', coalesce(v_prev, ''), true);
      END IF;
      RETURN NULL;
    END IF;
    v_target := 1 + greatest(coalesce(e.repeat_count, 0), 0);
  ELSE
    SELECT * INTO m FROM public.user_movie_entries WHERE id = NEW.id;
    IF m.id IS NULL THEN RETURN NULL; END IF;
    v_kind := 'movie'; v_user := m.user_id; v_at := date_trunc('minute', m.watched_at, 'UTC');
    SELECT count(*), max(watched_at) INTO v_n, v_latest FROM public.media_watches WHERE movie_entry_id = m.id;
    IF m.status IN ('wishlist', 'upcoming') THEN
      -- Want to watch = no plays (the movie-wide remove was queued by trakt_outbox_movie).
      IF v_n > 0 THEN
        v_prev := current_setting('app.media_watch_bulk', true);
        PERFORM set_config('app.media_watch_bulk', 'on', true);
        DELETE FROM public.media_watches WHERE movie_entry_id = m.id;
        PERFORM set_config('app.media_watch_bulk', coalesce(v_prev, ''), true);
      END IF;
      RETURN NULL;
    END IF;
    -- A movie play exists only once it was completed.
    IF v_n = 0 AND m.status <> 'completed' THEN RETURN NULL; END IF;
    v_target := 1 + greatest(coalesce(m.repeat_count, 0), 0);
  END IF;

  IF v_n = v_target AND date_trunc('minute', v_latest, 'UTC') IS NOT DISTINCT FROM v_at THEN
    -- 244 · The same plays at the same minute: no new date (241), nothing to translate. A write that left other
    -- seconds in the cache column gets the latest watch's own time back — the cache says what the watches say.
    IF (v_kind = 'episode' AND e.watched_at IS DISTINCT FROM v_latest) OR (v_kind = 'movie' AND m.watched_at IS DISTINCT FROM v_latest) THEN
      v_prev := current_setting('app.media_watch_cache', true);
      PERFORM set_config('app.media_watch_cache', 'on', true);
      IF v_kind = 'episode' THEN
        UPDATE public.user_tv_episodes SET watched_at = v_latest WHERE id = e.id;
      ELSE
        UPDATE public.user_movie_entries SET watched_at = v_latest WHERE id = m.id;
      END IF;
      PERFORM set_config('app.media_watch_cache', coalesce(v_prev, ''), true);
    END IF;
    RETURN NULL;
  END IF;
  v_unknown := v_at IS NULL OR v_at < timestamptz '1971-01-01 00:00:00+00';
  -- The written date moved: new watches go there; else extras step back from it.
  v_moved := v_n > 0 AND date_trunc('minute', v_latest, 'UTC') IS DISTINCT FROM v_at;

  IF v_n < v_target THEN
    FOR i IN 1 .. (v_target - v_n) LOOP
      INSERT INTO public.media_watches (user_id, kind, movie_entry_id, episode_id, tv_series_id, season_number, episode_number, watched_at, source)
      VALUES (
        v_user, v_kind,
        CASE WHEN v_kind = 'movie' THEN m.id END,
        CASE WHEN v_kind = 'episode' THEN e.id END,
        CASE WHEN v_kind = 'episode' THEN e.tv_series_id END,
        CASE WHEN v_kind = 'episode' THEN e.season_number END,
        CASE WHEN v_kind = 'episode' THEN e.episode_number END,
        CASE
          WHEN v_at IS NULL THEN NULL
          WHEN v_unknown THEN v_at + make_interval(secs => CASE WHEN v_moved OR v_n = 0 THEN i - 1 ELSE v_n + i - 1 END)
          ELSE v_at - make_interval(mins => CASE WHEN v_moved OR v_n = 0 THEN i - 1 ELSE v_n + i - 1 END)
        END,
        v_source);
    END LOOP;
    RETURN NULL;
  END IF;

  IF v_sync THEN
    -- Trakt's summary says fewer plays or another latest date: no watch is
    -- removed or moved here (trakt-api reads the title and removes by id).
    -- The cache keeps saying what the watches say meanwhile.
    v_prev := current_setting('app.media_watch_cache', true);
    PERFORM set_config('app.media_watch_cache', 'on', true);
    IF v_kind = 'episode' THEN
      UPDATE public.user_tv_episodes SET watched_at = v_latest, repeat_count = v_n - 1 WHERE id = e.id;
    ELSE
      UPDATE public.user_movie_entries SET watched_at = v_latest, repeat_count = greatest(v_n - 1, 0) WHERE id = m.id;
    END IF;
    PERFORM set_config('app.media_watch_cache', coalesce(v_prev, ''), true);
    RETURN NULL;
  END IF;

  -- The latest watch holds the date the writer saw (and may have changed);
  -- of several at that time, not a placeholder.
  SELECT id INTO v_keep FROM public.media_watches
   WHERE (v_kind = 'episode' AND episode_id = e.id) OR (v_kind = 'movie' AND movie_entry_id = m.id)
   ORDER BY watched_at DESC NULLS LAST, (source = 'backfill' AND trakt_history_id IS NULL), created_at DESC, id DESC
   LIMIT 1;
  IF v_n > v_target THEN
    -- Fewer plays: the most recently added of the other watches go, real
    -- watches before placeholders.
    DELETE FROM public.media_watches WHERE id IN (
      SELECT id FROM public.media_watches
       WHERE ((v_kind = 'episode' AND episode_id = e.id) OR (v_kind = 'movie' AND movie_entry_id = m.id)) AND id <> v_keep
       ORDER BY (source = 'backfill' AND trakt_history_id IS NULL), created_at DESC, watched_at DESC NULLS LAST, id DESC
       LIMIT v_n - v_target);
  END IF;
  IF date_trunc('minute', v_latest, 'UTC') IS DISTINCT FROM v_at THEN
    -- A new date: it is the latest watch's.
    UPDATE public.media_watches SET watched_at = v_at WHERE id = v_keep;
  END IF;
  RETURN NULL;
END;
$$;
-- </media-watch-reconcile>

-- ── A and B. The search_path of the other 27 ────────────────────────────────────────────────────────────────────────
-- One line per function: its full signature, and for outcome A the md5 of the body that was proven (prosrc with
-- whitespace collapsed; scripts/verify-db-definer-path.mjs checks each against the database built from the
-- migrations). scripts/verify-definer-path.cjs reads the two marked lists.
do $$
declare
  r     record;
  v_fn  oid;
  v_now text;
begin
  for r in
    select * from (values
      -- <definer-path:empty>
      ('public.apply_google_task_snapshot(uuid, text, timestamptz, text, text, text, jsonb, boolean, boolean, jsonb, boolean, uuid)', '829e90a848e14df31eb356d7bba4811e'),
      ('public.claim_google_tasks_outbox(boolean, uuid)', '8173910d6d281d528cdc052c2b7b5770'),
      ('public.cleanup_block_on_project_item_delete()', 'de600794d9150737730ac238e8dd0ccb'),
      ('public.clear_google_task_id_if_matches(uuid, text, uuid)', '93ebfe2974d857bb94842c6d56948422'),
      ('public.detach_tasks_from_deleted_google_list(uuid, uuid)', '842592a12b4a13e3995ce8407b01b0cc'),
      ('public.enqueue_google_tasks_outbox()', 'e451d987ba25631416f4e143fa4ec902'),
      ('public.item_conversions_keep()', 'eb9bbcd080483340915bbf4ba605d487'),
      ('public.log_audit()', '85a68706b777edb2adf81ec4b6c0cf42'),
      ('public.media_watch_cache()', '5c86dbf40ad1185edd233f5ed98f5b03'),
      ('public.media_watch_placeholder_lock()', '571b421b6dd97e55e0f76f2bf813adb8'),
      ('public.media_watch_placeholders_settle()', '616cd8b6e4aa96690ba9899c5b08b9ff'),
      ('public.media_watch_waits_for_trakt(uuid)', '4faed01d90f021129d76de66d94ed125'),
      ('public.merge_games(uuid, uuid)', '271a036e0c81cb2e8c79eefc60d4bb57'),
      ('public.repeat_days_run(date)', 'f9b8929889a5d6e26d879a1f08c04822'),
      ('public.repeat_google_connected(uuid)', '122065030dc99cc058ce253eca3ee990'),
      ('public.set_task_parent_from_google(uuid, uuid, uuid)', '06ff378313efc6e35d0a19456606c7b0'),
      ('public.sync_time_block_title_from_task()', '71babfcf46a6828b2f54ab39f747e1c1'),
      ('public.trakt_enqueue(uuid, text, text, jsonb)', '99f3831f6a0b4aa19bae56d91e876142'),
      ('public.trakt_outbox_episode()', '82ce618cc11a7c31435ab0b2c697572e'),
      ('public.trakt_outbox_favorite()', 'cb1eec583999489cf4b138325a432f12'),
      ('public.trakt_outbox_movie()', 'aa28c85ff3315260e631156a01f728c8'),
      ('public.trakt_outbox_note()', '14cd378fcbc61add491001d58d2f3844'),
      ('public.trakt_outbox_show()', 'a45bae18b61e35d3cc4cce2c90d0a850'),
      ('public.trakt_outbox_watch()', '1c6da5418e18c4bf4841b3bb16a7c61a'),
      ('public.upsert_task_from_google(text, text, text, date, text, timestamptz, uuid, uuid, timestamptz, text, text, text, boolean, boolean, uuid, jsonb)', '1ab00cbdc01fa68853a8cf7f14578ba5'),
      -- </definer-path:empty>
      -- <definer-path:pg-temp>
      ('public.training_first_plan_backfill()', null),
      ('public.training_move_past_week(uuid, date, time, time)', null)
      -- </definer-path:pg-temp>
    ) as l(fn, body)
  loop
    v_fn := to_regprocedure(r.fn);
    if v_fn is null then
      raise notice '244: % is not in this database, skipped', r.fn;
      continue;
    end if;
    select (select c from unnest(p.proconfig) c where c like 'search_path=%') into v_now from pg_proc p where p.oid = v_fn;
    -- Already '' (a second run, or set by hand): left as it is.
    if v_now = 'search_path=""' then continue; end if;
    if r.body is not null
       and (select md5(regexp_replace(p.prosrc, '\s+', ' ', 'g')) from pg_proc p where p.oid = v_fn) = r.body then
      execute format('alter function %s set search_path = ''''', r.fn);
    elsif v_now = 'search_path=public' then
      -- Exactly `public` today: pg_temp named last changes how no other name resolves.
      if r.body is not null then
        raise warning '244: % is not the body these migrations define, so it gets "public, pg_temp" and not ''''', r.fn;
      end if;
      execute format('alter function %s set search_path = public, pg_temp', r.fn);
    elsif v_now is distinct from 'search_path=public, pg_temp' then
      -- Any other setting, or none: another path would change how its names resolve. Left as it is.
      raise warning '244: % has % and not a plain "public", so it is left as it is', r.fn, coalesce(v_now, 'no search_path');
    end if;
  end loop;
end $$;
