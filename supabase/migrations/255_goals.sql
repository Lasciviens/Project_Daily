-- ═══════════════════════════════════════════════════════════════════════════
-- 255 — Goals: a year's targets that count themselves (owner, 26.12.2026:
-- "Moooore functions / Lwts goo!!"; from the lead's list the owner picked
-- "Goals for 2027", in the lead's words "Set goals like 12 books, 150
-- workouts or 78 kg. They count themselves from your data, and Home shows
-- whether you are on track.").
--
--   goals              one row per goal of a year: its kind and its target. An
--                      own goal has a title and a tally the owner taps up.
--                      A weight goal has no target here: the goal weight is
--                      Health's own (day_targets.goal_weight_kg, 113), and
--                      goals_progress reads it from there.
--   goals_progress(y)  the year's goals with what the owner's data says of
--                      each: one read for the page and for Home.
--   goal_count(id, ±1) one more or one less of an own goal, from what is
--                      stored now (never from a number a screen still shows).
--   goals_save_order   the order of the list, in one save.
--
-- Every figure is counted as the page that owns it counts it, on the days of
-- the phone's own time zone (x-time-zone, 183; Oslo without one), as the pages
-- count in the browser:
--   books      Books' finishedInYear: finish date in the year, never a news issue
--   reading    Books' "Year in books": the seconds of the year's page events
--   workouts   Hevy workouts by the day they were done (start_time, else made)
--   films      Media's Stats: titles with a watch in the year, each once
--   episodes   Media's Stats: episodes with a watch in the year, each once
--   games      Games' Analytics "This year": Completed, finished in the year up
--              to today, without the platforms left out of the stats (133)
--   steps      Health: the mean of the year's days without today
--   sleep      Health: the mean of the year's nights, last night too
--   distance   Health's "km total": walked and run, today too
--   weight     Health's one bodyweight series: the year's first and latest day
-- goal_day_sums, goal_sleep_nights, goal_weights and goal_platform_key are SQL
-- copies of the app's rules (healthAggregate.ts, bodyweight.ts,
-- testGameModel.ts): scripts/verify-db-goals.mjs runs both on the same made-up
-- rows and fails when one of them moves.
--
-- What a caller controlling each input could do, and why it can't:
--   * whose rows — no account is passed in. Everything is SECURITY INVOKER: row
--     level security and the owner lock apply, and the caller's own id is asked
--     for as well. anon and the service role can't call the functions.
--   * p_year     — a whole number, 2020–2100, only ever a pair of dates.
--   * p_goal, p_ids — uuids of the caller's own goals; another account's match
--     nothing. p_by is 1 or -1; at most 200 ids.
--   * a goal's fields — checked here for every writer (kinds, bounds, a title
--     of at most 80 characters that is not only spaces, shown as plain text).
--     No link to another table, so there is no foreign row to point at.
--   * health rows — jsonb from the export: numbers only by their jsonb type,
--     and a time that can't be read is no time, never an error.
--   * the zone header — time_zone_ok (183), else Oslo.
-- No dynamic SQL, no outside call, nothing that is written for a read.
--
-- Audit: trg_audit (the owner's own words and targets; undoable through the
-- single id key). Additive: no stored row and no other table changes.
-- Re-runnable: IF NOT EXISTS, the pg_policies guard, DROP … IF EXISTS before a
-- trigger, CREATE OR REPLACE.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.goals (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year        integer not null check (year between 2020 and 2100),
  kind        text not null check (kind in ('books', 'reading', 'workouts', 'films', 'episodes', 'games', 'steps', 'sleep', 'distance', 'weight', 'own')),
  target      numeric(9,2),
  title       text,
  tally       integer not null default 0,
  sort_order  integer not null default 0 check (sort_order between 0 and 100000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- The target: whole numbers, but hours of sleep; a weight's is Health's (goalRules.ts has the same bounds).
  constraint goals_target check (coalesce(case kind
    when 'weight'   then target is null
    when 'sleep'    then target between 1 and 16
    when 'steps'    then target between 100 and 100000 and target = trunc(target)
    when 'reading'  then target between 1 and 5000 and target = trunc(target)
    else target between 1 and 100000 and target = trunc(target) end, false)),
  constraint goals_title check (case when kind = 'own' then title is not null and char_length(title) <= 80 and title ~ '\S' else title is null end),
  constraint goals_tally check (tally between 0 and 1000000 and (kind = 'own' or tally = 0))
);
alter table public.goals enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'goals' and policyname = 'Users manage own goals') then
    create policy "Users manage own goals" on public.goals for all
      using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
  end if;
end $$;

-- A year's list; and one goal per kind and year, any number of own goals.
create index if not exists goals_user_year_idx on public.goals (user_id, year, sort_order);
create unique index if not exists goals_one_per_kind_idx on public.goals (user_id, year, kind) where kind <> 'own';

-- `authenticated` too: Supabase's default grants also hold TRUNCATE, which row security and the audit don't see.
revoke all on public.goals from anon, authenticated;
grant select, insert, update, delete on public.goals to authenticated;
grant select, insert, update, delete on public.goals to service_role;

drop trigger if exists trg_audit on public.goals;
create trigger trg_audit
  after insert or update or delete on public.goals
  for each row execute function public.log_audit();
drop trigger if exists trg_goals_updated_at on public.goals;
create trigger trg_goals_updated_at
  before update on public.goals
  for each row execute function public.update_updated_at();

select public.owner_lock_apply('public.goals');

-- At most 20 own goals a year, whoever writes (the lock: two at the same moment count each other).
create or replace function public.goals_own_limit()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.kind <> 'own' then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('goals:' || new.user_id::text || ':' || new.year::text, 0));
  if (select count(*) from public.goals g where g.user_id = new.user_id and g.year = new.year and g.kind = 'own' and g.id <> new.id) >= 20 then
    raise exception 'A year holds 20 goals of your own' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function public.goals_own_limit() from public, anon, authenticated, service_role;
drop trigger if exists trg_goals_own_limit on public.goals;
create trigger trg_goals_own_limit
  before insert or update of kind, year, user_id on public.goals
  for each row execute function public.goals_own_limit();

-- ── The caller's data, counted as the app counts it ─────────────────────────

-- A summed Apple Health metric's days (healthAggregate.ts, collapseIntraStreamMinuteDuplicates + computeDailySeries):
-- an hour with 7 or more different minutes is minute by minute (the largest of each minute, added up); any other hour
-- was sent again as it grew: its closed row (on the hour), else its largest.
create or replace function public.goal_day_sums(p_metric text, p_from date, p_to date)
returns table (day date, total numeric)
language sql
stable
security invoker
set search_path = ''
as $$
  with points as (
    select h.id, h.date, h.recorded_at, (h.value ->> 'qty')::numeric as qty,
           date_trunc('hour', h.recorded_at at time zone 'UTC') as hour, date_trunc('minute', h.recorded_at at time zone 'UTC') as minute,
           date_trunc('second', h.recorded_at at time zone 'UTC') = date_trunc('hour', h.recorded_at at time zone 'UTC') as closed
    from public.health_metrics h
    where h.user_id = (select auth.uid()) and h.metric_name = p_metric and h.date between p_from and p_to
      and jsonb_typeof(h.value -> 'qty') = 'number'
  ),
  placed as (
    select p.date, p.qty, p.hour,
           row_number() over (partition by p.minute order by p.qty desc, p.recorded_at, p.id) = 1 as best_of_minute,
           row_number() over (partition by p.hour order by p.closed desc, p.qty desc, p.recorded_at, p.id) = 1 as best_of_hour
    from points p
  ),
  counted as (select l.*, count(*) filter (where l.best_of_minute) over (partition by l.hour) >= 7 as by_minute from placed l)
  select c.date, sum(c.qty) from counted c where case when c.by_minute then c.best_of_minute else c.best_of_hour end group by c.date
$$;

-- "2026-07-17 02:00:51 +0200" as an instant; null for anything that is no such time.
create or replace function public.goal_instant(p_text text)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_text is null or p_text !~ '^\s*\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?\s*(Z|[+-]\d{2}:?\d{2})\s*$' then return null; end if;
  return p_text::timestamptz;
exception when others then
  return null;
end
$$;

-- The rows a night's sleep is read from: each under its night, only the manual ones where a night has any; `whole` when
-- the night has a session with its total.
create or replace function public.goal_sleep_rows(p_from date, p_to date)
returns table (night text, id uuid, recorded_at timestamptz, value jsonb, whole boolean)
language sql
stable
security invoker
set search_path = ''
as $$
  with rows_of as (
    select h.id, h.recorded_at, h.value, h.source = 'manual' as manual,
           case when jsonb_typeof(h.value -> 'sleepEnd') = 'string' and h.value ->> 'sleepEnd' ~ '^\d{4}-\d{2}-\d{2}'
                 and btrim(h.value ->> 'sleepEnd', E' \t\r\n') ~ '[+-]\d{2}:?\d{2}$'
                then left(h.value ->> 'sleepEnd', 10) else to_char(h.date, 'YYYY-MM-DD') end as night
    from public.health_metrics h
    where h.user_id = (select auth.uid()) and h.metric_name = 'sleep_analysis' and h.date between p_from - 1 and p_to
  ),
  marked as (
    select r.*, bool_or(r.manual) over (partition by r.night) as has_manual from rows_of r
    where r.night between to_char(p_from, 'YYYY-MM-DD') and to_char(p_to, 'YYYY-MM-DD')
  )
  select m.night, m.id, m.recorded_at, m.value,
         coalesce(bool_or(jsonb_typeof(m.value -> 'totalSleep') = 'number') over (partition by m.night), false)
  from marked m where m.manual or not m.has_manual
$$;

-- Hours asleep per night (healthAggregate.ts, THE SLEEP CONTRACT; the claude function and phone-gateway hold the same):
-- a night belongs to the day you woke up; a manual entry replaces the Watch's night; whole sessions are added up, but
-- one that lies 90 % or all but 15 minutes inside a fuller one is the same sleep sent again; without a session, the
-- stages. The night is text: a day the export garbled is never read as a date.
create or replace function public.goal_sleep_nights(p_from date, p_to date)
returns table (night text, hours numeric)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  r         record;
  v_night   text;
  v_sum     numeric := 0;
  v_starts  double precision[] := '{}';
  v_ends    double precision[] := '{}';
  v_again   boolean;
begin
  -- Nights without a whole session: their stages (Awake is no sleep, but a night with only Awake is a night of 0).
  return query
    with nights as (select * from public.goal_sleep_rows(p_from, p_to)),
    stages as (
      select n.night, jsonb_typeof(n.value -> 'value') = 'string' and jsonb_typeof(n.value -> 'qty') = 'number' as counts,
             n.value ->> 'value' as stage, n.value ->> 'qty' as qty
      from nights n where not n.whole
    ),
    sums as (
      select s.night, coalesce(sum(s.qty::numeric) filter (where s.stage in ('Core', 'REM', 'Deep', 'Asleep')), 0) as asleep,
             coalesce(sum(s.qty::numeric) filter (where s.stage = 'Awake'), 0) as awake
      from stages s where s.counts group by s.night
    )
    select s.night, s.asleep from sums s where s.asleep > 0 or s.awake > 0;

  -- Nights with sessions, the fullest report first.
  for r in
    with nights as (select * from public.goal_sleep_rows(p_from, p_to)),
    sessions as (
      select n.night, (n.value ->> 'totalSleep')::numeric as total, n.recorded_at, n.id,
             extract(epoch from public.goal_instant(n.value ->> 'sleepStart'))::double precision as starts,
             extract(epoch from public.goal_instant(n.value ->> 'sleepEnd'))::double precision as ends,
             row_number() over (partition by n.night, coalesce(n.value ->> 'sleepStart', n.recorded_at::text), coalesce(n.value ->> 'sleepEnd', ''),
               (n.value ->> 'totalSleep')::numeric order by n.recorded_at, n.id) as copy
      from nights n where n.whole and jsonb_typeof(n.value -> 'totalSleep') = 'number'
    )
    select s.night, s.total, s.starts, s.ends, coalesce(s.ends > s.starts, false) as timed
    from sessions s where s.copy = 1
    order by s.night, s.total desc, s.ends - s.starts desc nulls last, s.recorded_at, s.id
  loop
    if v_night is distinct from r.night then
      if v_night is not null then night := v_night; hours := v_sum; return next; end if;
      v_night := r.night; v_sum := 0; v_starts := '{}'; v_ends := '{}';
    end if;
    if r.timed then
      select coalesce(bool_or(o.overlap > 0 and (o.overlap / (r.ends - r.starts) >= 0.9 or (r.ends - r.starts) - o.overlap < 900)), false) into v_again
      from (select least(r.ends, k.ends) - greatest(r.starts, k.starts) as overlap from unnest(v_starts, v_ends) as k(starts, ends)) o;
      if v_again then continue; end if;
      v_starts := v_starts || r.starts; v_ends := v_ends || r.ends;
    end if;
    v_sum := v_sum + r.total;
  end loop;
  if v_night is not null then night := v_night; hours := v_sum; return next; end if;
end
$$;

-- The one bodyweight a day has (bodyweight.ts, mergeBodyweight): the scale through Apple Health, else its photo report,
-- else a weight typed into Hevy (its table, or the copy Hevy writes into Apple Health); a source's last of the day.
create or replace function public.goal_weights(p_from date, p_to date, p_zone text)
returns table (day date, kg numeric)
language sql
stable
security invoker
set search_path = ''
as $$
  with readings as (
    select h.date as day, h.recorded_at as at, 1 as after, h.id, (h.value ->> 'qty')::numeric as kg,
           case when (select count(*) > 0 and bool_and(p.part ~* '\yhevy\y')
                      from (select btrim(x.part, E' \t\r\n\u00a0') as part from unnest(string_to_array(h.source, '|')) as x(part)) p where p.part <> '')
                then 3 else 1 end as place
    from public.health_metrics h
    where h.user_id = (select auth.uid()) and h.metric_name = 'weight_body_mass' and h.date between p_from and p_to
      and jsonb_typeof(h.value -> 'qty') = 'number'
    union all
    select (b.measured_at at time zone p_zone)::date, b.measured_at, 0, b.id, b.weight_kg, 2
    from public.body_composition_reports b
    where b.user_id = (select auth.uid()) and b.measured_at >= p_from::timestamp at time zone p_zone
      and b.measured_at < (p_to + 1)::timestamp at time zone p_zone
    union all
    select m.date, m.updated_at, 0, m.id, m.weight_kg, 3
    from public.hevy_body_measurements m
    where m.user_id = (select auth.uid()) and m.date between p_from and p_to
  ),
  per_source as (
    select distinct on (r.day, r.place) r.day, r.place, r.kg from readings r
    where r.kg between 25 and 300 order by r.day, r.place, r.at desc, r.after desc, r.id desc
  )
  select distinct on (s.day) s.day, s.kg from per_source s order by s.day, s.place
$$;

-- The platform a retro game is filed under (testGameModel.ts, resolveSystemKey): the spelling without spaces and signs,
-- and the other names of the platforms the app knows.
create or replace function public.goal_platform_key(p_system text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce('{"":"unknown","all":"sys-all","others":"sys-others","unknown":"sys-unknown","steam":"sys-steam",
    "ps1":"psx","playstation":"psx","playstation1":"psx","psone":"psx","playstation2":"ps2","playstation3":"ps3","playstationportable":"psp",
    "vita":"psvita","playstationvita":"psvita","gamecube":"gc","ngc":"gc","nintendogamecube":"gc","nintendowii":"wii","nintendowiiu":"wiiu",
    "nintendoswitch":"switch","3ds":"n3ds","nintendo3ds":"n3ds","ds":"nds","nintendods":"nds","nintendo64":"n64","supernintendo":"snes",
    "supernintendona":"snesna","nintendoentertainmentsystem":"nes","gameboyadvance":"gba","gameboycolor":"gbc","gameboy":"gb",
    "segagenesis":"genesis","segamegadrive":"megadrive","segasaturn":"saturn","segadreamcast":"dreamcast","arcade":"fbneo",
    "arcadefinalburnneo":"fbneo","arcademame":"mame","android":"androidgames","emulatorsesde":"emulators"}'::jsonb ->> s.spelling, s.spelling)
  from (select regexp_replace(lower(coalesce(p_system, '')), '[^a-z0-9]', '', 'g') as spelling) s
$$;

-- ── A year's goals with their figures ───────────────────────────────────────
--   value        what the goal stands at: a count, hours, km, the mean of an average, the latest weight, an own goal's
--                tally; null when the source has nothing to say (no steps, no night, no weigh-in this year)
--   days         for an average: how many days or nights it is the mean of
--   start_value, start_day, latest_day   a weight's first weigh-in of the year, and the day of the latest
-- Only what a goal asks for is counted. The running year ends today; before a year begins there is nothing yet.
create or replace function public.goals_progress(p_year integer)
returns table (id uuid, year integer, kind text, title text, target numeric, tally integer, sort_order integer, created_at timestamptz,
               value numeric, days integer, start_value numeric, start_day date, latest_day date)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_user  uuid := (select auth.uid());
  v_zone  text := coalesce(public.app_request_time_zone(), 'Europe/Oslo');
  v_today date := (now() at time zone v_zone)::date;
  v_from  date;
  v_to    date;
  v_start timestamptz;
  v_end   timestamptz;
  g       record;
begin
  if p_year is null or p_year < 2020 or p_year > 2100 then
    raise exception 'goals_progress: a year from 2020 to 2100' using errcode = '22023';
  end if;
  v_from  := make_date(p_year, 1, 1);
  v_to    := least(make_date(p_year, 12, 31), v_today);
  v_start := v_from::timestamp at time zone v_zone;
  v_end   := make_date(p_year + 1, 1, 1)::timestamp at time zone v_zone;

  for g in select o.* from public.goals o where o.user_id = v_user and o.year = p_year order by o.sort_order, o.created_at, o.id
  loop
    id := g.id; year := g.year; kind := g.kind; title := g.title; target := g.target; tally := g.tally; sort_order := g.sort_order; created_at := g.created_at;
    value := null; days := null; start_value := null; start_day := null; latest_day := null;
    case g.kind
      when 'own' then
        value := g.tally;
      when 'books' then
        select count(*) into value from public.books b
        where b.user_id = v_user and b.kind <> 'news' and b.finished_at >= v_start and b.finished_at < v_end;
      when 'reading' then
        select coalesce(sum(e.duration_seconds), 0)::numeric / 3600 into value from public.reading_page_events e
        where e.user_id = v_user and e.started_at >= v_start and e.started_at < v_end;
      when 'workouts' then
        select count(*) into value from public.hevy_workouts w
        where w.user_id = v_user and ((w.start_time >= v_start and w.start_time < v_end)
          or (w.start_time is null and w.hevy_created_at >= v_start and w.hevy_created_at < v_end));
      when 'films' then
        -- A film with no watch rows counts by the one date its entry holds (yearReview.ts).
        select (select count(distinct w.movie_entry_id) from public.media_watches w
                where w.user_id = v_user and w.kind = 'movie' and w.watched_at >= v_start and w.watched_at < v_end)
             + (select count(*) from public.user_movie_entries e
                where e.user_id = v_user and e.watched_at >= v_start and e.watched_at < v_end and e.status in ('completed', 'watching', 'dropped')
                  and not exists (select 1 from public.media_watches w where w.movie_entry_id = e.id))
          into value;
      when 'episodes' then
        select count(*) into value from public.user_tv_episodes p
        where p.user_id = v_user and p.watched_at is not null
          and exists (select 1 from public.user_tv_entries t where t.user_id = v_user and t.tv_series_id = p.tv_series_id)
          and (exists (select 1 from public.media_watches w where w.episode_id = p.id and w.watched_at >= v_start and w.watched_at < v_end)
            or (p.watched_at >= v_start and p.watched_at < v_end and not exists (select 1 from public.media_watches w where w.episode_id = p.id)));
      when 'games' then
        select count(*) into value from public.games a
        where a.user_id = v_user and a.play_status = 'completed' and a.finished_at >= v_start
          and a.finished_at < (v_to + 1)::timestamp at time zone v_zone
          and case a.library when 'steam' then 'steam' when 'playstation' then 'playstation' else public.goal_platform_key(
                (select v.system from public.game_platforms v where v.game_id = a.id order by v.is_primary_variant desc, v.id limit 1)) end
              <> all (public.goal_left_out_platforms());
      when 'steps' then
        if v_to >= v_from then
          -- Today is still going on: it stays out of the mean, but on 1 January it is all there is.
          select avg(s.total), count(*) into value, days from public.goal_day_sums('step_count', v_from, v_to) s
          where s.day <> v_today or v_from = v_to;
        end if;
      when 'distance' then
        if v_to >= v_from then
          select sum(s.total) into value from public.goal_day_sums('walking_running_distance', v_from, v_to) s;
        end if;
      when 'sleep' then
        if v_to >= v_from then
          select avg(s.hours), count(*) into value, days from public.goal_sleep_nights(v_from, v_to) s;
        end if;
      when 'weight' then
        select t.goal_weight_kg into target from public.day_targets t where t.user_id = v_user;
        if v_to >= v_from then
          select (array_agg(w.kg order by w.day))[1], min(w.day), (array_agg(w.kg order by w.day desc))[1], max(w.day)
            into start_value, start_day, value, latest_day
          from public.goal_weights(v_from, v_to, v_zone) w;
        end if;
    end case;
    return next;
  end loop;
end
$$;

-- The platforms the owner left out of the Games stats (133; gamesPrefs.ts, normalizeGamesPrefs).
create or replace function public.goal_left_out_platforms()
returns text[]
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(array_agg(btrim(k.name)), '{}') from public.games_prefs p
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(p.prefs -> 'excluded_platforms') = 'array' then p.prefs -> 'excluded_platforms'
         when jsonb_typeof(p.prefs -> 'excludedPlatforms') = 'array' then p.prefs -> 'excludedPlatforms' else '[]'::jsonb end) as j(key)
  cross join lateral (select case when jsonb_typeof(j.key) = 'string' then j.key #>> '{}' end as name) k
  where p.user_id = (select auth.uid()) and btrim(k.name) not in ('', 'all')
$$;

-- ── Two writes a screen can't do by itself ──────────────────────────────────

create or replace function public.goal_count(p_goal uuid, p_by integer)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_tally integer;
begin
  if p_by is null or p_by not in (1, -1) then
    raise exception 'goal_count: one more or one less' using errcode = '22023';
  end if;
  update public.goals g set tally = least(greatest(g.tally + p_by, 0), 1000000)
  where g.id = p_goal and g.user_id = (select auth.uid()) and g.kind = 'own'
  returning g.tally into v_tally;
  return v_tally;
end
$$;

create or replace function public.goals_save_order(p_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_ids is null or cardinality(p_ids) > 200 then
    raise exception 'goals_save_order: at most 200 goals' using errcode = '22023';
  end if;
  update public.goals g set sort_order = o.place
  from (select i.id, min(i.place)::integer as place from unnest(p_ids) with ordinality as i(id, place) group by i.id) o
  where g.id = o.id and g.user_id = (select auth.uid()) and g.sort_order is distinct from o.place;
end
$$;

revoke all on function public.goal_day_sums(text, date, date) from public, anon, service_role;
grant execute on function public.goal_day_sums(text, date, date) to authenticated;
revoke all on function public.goal_instant(text) from public, anon, service_role;
grant execute on function public.goal_instant(text) to authenticated;
revoke all on function public.goal_sleep_rows(date, date) from public, anon, service_role;
grant execute on function public.goal_sleep_rows(date, date) to authenticated;
revoke all on function public.goal_sleep_nights(date, date) from public, anon, service_role;
grant execute on function public.goal_sleep_nights(date, date) to authenticated;
revoke all on function public.goal_weights(date, date, text) from public, anon, service_role;
grant execute on function public.goal_weights(date, date, text) to authenticated;
revoke all on function public.goal_platform_key(text) from public, anon, service_role;
grant execute on function public.goal_platform_key(text) to authenticated;
revoke all on function public.goal_left_out_platforms() from public, anon, service_role;
grant execute on function public.goal_left_out_platforms() to authenticated;
revoke all on function public.goals_progress(integer) from public, anon, service_role;
grant execute on function public.goals_progress(integer) to authenticated;
revoke all on function public.goal_count(uuid, integer) from public, anon, service_role;
grant execute on function public.goal_count(uuid, integer) to authenticated;
revoke all on function public.goals_save_order(uuid[]) from public, anon, service_role;
grant execute on function public.goals_save_order(uuid[]) to authenticated;

comment on table public.goals is
  'A year''s goals (255): a kind and a target; own goals have a title and a tally. The figures come from goals_progress, never from here.';
comment on function public.goals_progress(integer) is
  'The caller''s goals of a year with their figures (255), each counted as the page that owns it counts it (scripts/verify-db-goals.mjs).';
