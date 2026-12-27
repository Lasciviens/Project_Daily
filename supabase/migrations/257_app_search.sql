-- ═══════════════════════════════════════════════════════════════════════════
-- 257 — "Search everything" (owner, 26.12.2026, picked from the lead's list;
-- the lead's words there: "The search at the top finds only tasks and pages
-- today. It would also find films, shows, books, games, recipes, shop things,
-- projects, wishes and your diary, and open them with one tap.").
--
-- app_search(words) finds the owner's things by name with 252's one word
-- search and answers them in the order they are shown: at most 6 of a kind
-- and 40 in all, the best fit first, then the newest; what is over (a done
-- task, a sold thing) after what is not. Each row is its kind, its id (a film
-- or a show also its TMDB id: that is what its popup opens by), its title and
-- a few facts the app words itself (src/features/search/searchRules.ts).
--
--   · A name is the title; a film's original title and year, a book's author
--     and series, a game's year and a wish's place count when the title alone
--     hasn't the words.
--   · A word in the middle of another one (fit 3) counts from three letters on:
--     two letters are in the middle of nearly everything.
--   · Left out: cancelled tasks and a repeat's days that are done (the repeat
--     itself is found; each of its days is a task since 156), one-time
--     recipes, the Kobo's news files, hidden games, a quick list's bought or
--     dropped errands (groceries are used up). Of done tasks with one name
--     only the newest.
--   · The diary is the owner's own words (diary_entries): never the whole text,
--     only the day and at most 120 characters around the find (search_cut),
--     and never ahead of a thing with that name.
--
-- It runs as the caller, so row security and the owner lock decide what it
-- reads, and it writes nothing: a search is stored nowhere, no log, no "recent
-- searches". The films and shows are the ones in the caller's own library: the
-- title tables (movies, tv_series) are shared, so they are reached only from
-- the caller's entries. For the signed-in app only.
-- Re-runnable: CREATE OR REPLACE.
-- ═══════════════════════════════════════════════════════════════════════════

-- The part of a long text around what a search found in it: one line, at most 120 characters, beginning a few words before the
-- find so a short row still shows it; "…" where text is left out. Null when the text hasn't the first word at all.
create or replace function public.search_cut(p_text text, p_query text)
returns text
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  t    text := btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g'));
  n    text := ' ' || public.search_norm(t);
  q    text := public.search_norm(left(p_query, 200));
  w    text;                -- what is looked for, with a space before it when it begins a word somewhere
  lo   integer := 1;
  hi   integer := length(t);
  mid  integer;
  a    integer;             -- where the cut begins
  gap  integer;
  cut  text;
begin
  if q = '' or t = '' then return null; end if;
  -- The whole search where it stands so, else its first word; at the beginning of a word when it is there.
  select x into w from unnest(array[' ' || q, q, ' ' || split_part(q, ' ', 1), split_part(q, ' ', 1)]) with ordinality as o(x, i)
    where strpos(n, x) > 0 order by i limit 1;
  if w is null then return null; end if;
  -- The shortest beginning of the text that holds it ends where the find ends (the compared text has other lengths: æ is ae).
  while lo < hi loop
    mid := (lo + hi) / 2;
    if strpos(' ' || public.search_norm(left(t, mid)), w) > 0 then hi := mid; else lo := mid + 1; end if;
  end loop;
  -- About 20 characters before the find, from the beginning of a word.
  a := greatest(1, hi - length(btrim(w)) - 20);
  if a > 1 then
    gap := strpos(substr(t, a, 20), ' ');
    a := a + gap;
  end if;
  cut := substr(t, a, 118);
  if a + 118 <= length(t) then cut := regexp_replace(cut, '\s+\S*$', '') || '…'; end if;
  return case when a > 1 then '…' else '' end || cut;
end $$;
revoke all on function public.search_cut(text, text) from public, anon;
grant execute on function public.search_cut(text, text) to authenticated, service_role;
comment on function public.search_cut(text, text) is
  'At most 120 characters of a text around what a search finds in it (257); null when it isn''t there.';

create or replace function public.app_search(p_query text)
returns table (kind text, id uuid, tmdb_id integer, title text, fit integer, facts jsonb)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select n.q, array_agg('%' || w || '%') as somewhere, array_agg('% ' || w || '%') as begins, max(length(w)) as longest
    from (select public.search_norm(left(p_query, 200)) as q) n, unnest((string_to_array(n.q, ' '))[1:8]) w
    where length(n.q) >= 2 group by n.q
  ),
  -- Every kind by its name. `also`: other words it is found by; `over`: it comes after the ones still going on;
  -- `once`: of these only the newest.
  things (sort, kind, id, tmdb_id, title, also, over, once, at) as (
    select 1, 'task', t.id, null::integer, t.title, null::text, t.status = 'done',
           case when t.status = 'done' then lower(btrim(t.title)) end, coalesce(t.completed_at, t.created_at)
      from public.tasks t where t.status <> 'cancelled' and (t.schedule_block_id is null or t.status <> 'done')
    union all
    select 2, 'repeat', b.id, null, b.title, null, coalesce(b.repeat_until < current_date, false), null, b.created_at from public.schedule_blocks b
    union all
    select 3, 'movie', e.id, m.tmdb_id, m.title, concat_ws(' ', nullif(m.original_title, m.title), extract(year from m.release_date)), false, null, e.created_at
      from public.user_movie_entries e join public.movies m on m.id = e.movie_id
    union all
    select 4, 'tv', e.id, s.tmdb_id, s.title, concat_ws(' ', nullif(s.original_title, s.title), extract(year from s.first_air_date)), false, null, e.created_at
      from public.user_tv_entries e join public.tv_series s on s.id = e.tv_series_id
    union all
    select 5, 'book', b.id, null, b.title, concat_ws(' ', b.author, b.series), false, null, b.created_at from public.books b where b.kind <> 'news'
    union all
    select 6, 'game', g.id, null, g.title, g.release_year::text, false, null, g.created_at from public.games g where g.play_status <> 'hidden'
    union all
    select 7, 'recipe', r.id, null, r.title, null, false, null, r.created_at from public.recipes r where not r.is_temp
    union all
    select 8, 'food', f.id, null, f.name, null, false, null, f.created_at from public.recipe_ingredient_library f
    union all
    select 9, 'shop', i.id, null, i.title, null, i.disposal is not null or i.status in ('dropped', 'fulfilled'), null, i.created_at
      from public.shop_items i where i.list <> 'quick' or i.status = 'wishlist'
    union all
    select 10, 'project', p.id, null, p.name, null, p.status in ('completed', 'archived'), null, p.created_at from public.projects p
    union all
    select 11, 'wish', w.id, null, w.title, concat_ws(' ', w.city, w.country), w.status in ('done', 'dropped'), null, w.created_at from public.wish_items w
    union all
    select 12, 'date', d.id, null, d.name, null, false, null, d.created_at from public.important_dates d
    union all
    -- A goal of the owner's own words; the others are named by what they count.
    select 13, 'goal', g.id, null, g.title, null, g.year < extract(year from now() at time zone 'Europe/Oslo'), null, make_date(g.year, 1, 1)::timestamptz
      from public.goals g where g.kind = 'own'
    union all
    select 14, 'diary', d.id, null, null, d.body, false, null, d.day::timestamptz from public.diary_entries d
  ),
  -- search_fit's own four steps, on names made comparable once (a call of it for each of thousands of rows took a second;
  -- the scenarios compare the two): the words of the title and of `also` together, the title alone for "it is the name".
  found as (
    select t.*, q.longest,
           greatest(case when starts_with(c.name, q.q) then case when q.q in (c.name, public.search_norm(t.title)) then 0 else 1 end
                         when ' ' || c.name like all (q.begins) then 2 else 3 end,
                    case when t.kind = 'diary' then 2 end) as fit
    from q cross join things t cross join lateral (select public.search_norm(concat_ws(' ', t.title, t.also)) as name offset 0) c
    where c.name like all (q.somewhere)
  ),
  ranked as (
    select f.*, row_number() over (partition by f.sort order by f.fit = 3, f.over, f.fit, f.at desc nulls last, f.title, f.id) as n
    from (select x.*, row_number() over (partition by x.sort, coalesce(x.once, x.id::text) order by x.at desc nulls last, x.id) as copy
          from found x where x.fit < 3 or x.longest >= 3) f
    where f.copy = 1
  ),
  shown as (
    select r.*, min(r.fit) over (partition by r.sort) as best
    from (select * from ranked where n <= 6 order by fit, n, sort limit 40) r
  )
  select case when s.kind = 'task' and x.facts ? 'training' then 'session' else s.kind end, s.id, s.tmdb_id, s.title, s.fit, x.facts
  from shown s
  cross join lateral (select jsonb_strip_nulls(case s.kind
    when 'task' then (select jsonb_build_object('state', t.status, 'day', coalesce(t.due_date, t.occurrence_date), 'time', t.due_time, 'done_at', t.completed_at, 'domain', t.domain,
                        'training', case when t.hevy_routine_id is not null or t.source_type = 'training_session' then true end) from public.tasks t where t.id = s.id)
    when 'repeat' then (select jsonb_build_object('time', b.start_time, 'rule', jsonb_build_object('days_of_week', b.days_of_week, 'repeat_kind', b.repeat_kind, 'repeat_interval', b.repeat_interval,
                          'repeat_unit', b.repeat_unit, 'repeat_dates', b.repeat_dates, 'effective_from', b.effective_from, 'repeat_until', b.repeat_until)) from public.schedule_blocks b where b.id = s.id)
    when 'movie' then (select jsonb_build_object('state', e.status, 'year', extract(year from m.release_date)) from public.user_movie_entries e join public.movies m on m.id = e.movie_id where e.id = s.id)
    when 'tv' then (select jsonb_build_object('state', e.status, 'year', extract(year from v.first_air_date)) from public.user_tv_entries e join public.tv_series v on v.id = e.tv_series_id where e.id = s.id)
    when 'book' then (select jsonb_build_object('state', b.read_status, 'author', b.author) from public.books b where b.id = s.id)
    when 'game' then (select jsonb_build_object('state', g.play_status, 'year', g.release_year, 'library', g.library,
                        'system', (select p.system from public.game_platforms p where p.game_id = g.id order by p.is_primary_variant desc, p.created_at, p.id limit 1)) from public.games g where g.id = s.id)
    when 'recipe' then (select jsonb_build_object('category', r.category, 'kcal', round(r.calories)) from public.recipes r where r.id = s.id)
    when 'food' then (select jsonb_build_object('unit', f.unit, 'kcal', round(f.calories)) from public.recipe_ingredient_library f where f.id = s.id)
    when 'shop' then (select jsonb_build_object('state', i.status, 'list', i.list, 'kept', i.kept, 'disposal', i.disposal, 'category', c.name)
                      from public.shop_items i left join public.shop_categories c on c.id = i.category_id where i.id = s.id)
    when 'project' then (select jsonb_build_object('state', p.status, 'area', p.area) from public.projects p where p.id = s.id)
    when 'wish' then (select jsonb_build_object('state', w.status, 'city', w.city, 'country', w.country, 'period', w.period_label, 'from', w.period_start, 'to', w.period_end)
                      from public.wish_items w where w.id = s.id)
    when 'date' then (select jsonb_build_object('type', d.kind, 'month', d.month, 'day', d.day, 'year', d.year) from public.important_dates d where d.id = s.id)
    when 'goal' then (select jsonb_build_object('year', g.year, 'tally', g.tally, 'target', trim_scale(g.target)) from public.goals g where g.id = s.id)
    when 'diary' then (select jsonb_build_object('day', d.day, 'cut', public.search_cut(d.body, p_query)) from public.diary_entries d where d.id = s.id)
  end) as facts) x
  order by s.best, s.sort, s.n
$$;
revoke all on function public.app_search(text) from public, anon, service_role;
grant execute on function public.app_search(text) to authenticated;
comment on function public.app_search(text) is
  '"Search everything" (257): the caller''s own things whose name has the words, at most 6 of a kind and 40 in all, in the order shown. Reads as the caller, stores nothing.';
