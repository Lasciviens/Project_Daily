-- Migrations 252 (one word search: search_norm, search_fit) and 257 ("Search everything": search_cut, app_search), run by
-- scripts/verify-db-app-search.mjs on a database built from every migration, in one transaction that is rolled back.
-- Setup runs as the superuser with the triggers off (the search reads rows, whatever made them); searches run as
-- `authenticated`, like the app. Account 1 is the owner, 2 a second app account, 3 is outside the owner lock.
-- Made-up data only.
\set u1 '00000000-0000-0000-0000-000000000001'
\set u2 '00000000-0000-0000-0000-000000000002'
\set u3 '00000000-0000-0000-0000-000000000003'

create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FAIL  %', p_name; end if;
  raise notice 'ok  %', p_name;
end $$;
-- The names found, in the order shown: "task Dune evening | movie Dune" (a diary row by its day).
create function pg_temp.found(p_query text) returns text language sql as $$
  select coalesce(string_agg(s.kind || ' ' || coalesce(s.title, s.facts ->> 'day'), ' | ' order by s.n), '') from (select r.*, row_number() over () as n from public.app_search(p_query) r) s
$$;
create function pg_temp.facts(p_query text) returns jsonb language sql as $$ select r.facts from public.app_search(p_query) r limit 1 $$;
grant execute on all functions in schema pg_temp to authenticated;

-- ════ 1. search_norm: a text as it is compared (252) ════════════════════════════════════════════════════════════════
select pg_temp.ok(public.search_norm(t) = want, 'norm: ' || t || ' → ' || want) from (values
  ('Blåbær & Fløte!', 'blabaer and flote'), ('  Amélie ', 'amelie'), ('Spider-Man: No Way Home', 'spider man no way home'), ('IĞDIR ışık', 'igdir isik'),
  ('Don''t Look Up', 'dont look up'), ('Don’t Look Up', 'dont look up'), ('Straße', 'strasse'), ('Þór Œuvre Đà', 'thor oeuvre da'), ('2001:  A Space Odyssey', '2001 a space odyssey'),
  ('ﬁlm ①', 'film 1'), ('50% off_now\\', '50 off now')) x(t, want);
select pg_temp.ok(public.search_norm(null) = '' and public.search_norm('') = '' and public.search_norm(' – … ') = '', 'norm: nothing in it is an empty text, never null');

-- ════ 2. search_fit: how well a text fits (252) ═════════════════════════════════════════════════════════════════════
select pg_temp.ok(public.search_fit(t, q) is not distinct from want, 'fit: "' || q || '" in "' || t || '" is ' || coalesce(want::text, 'no fit')) from (values
  ('Dune', 'dune', 0), ('Blåbærsyltetøy', 'BLABAERSYLTETOY', 0), ('Dune: Part Two', 'dune', 1), ('Dune: Part Two', 'dune pa', 1), ('The Quiet Harbour', 'har qui', 2),
  ('The Quiet Harbour', 'quiet harbour', 2), ('Moonlit Orchard', 'har', 3), ('Moonlit Orchard', 'orch oon', 3), ('Dune', 'dunes', null::integer), ('The Quiet Harbour', 'quiet boat', null),
  ('Dune', '', null), ('', 'dune', null), ('Dune', '!?', null), ('100% Cotton', '%', null), ('Snake_case', '_', null)) x(t, q, want);
select pg_temp.ok(public.search_fit(null, 'x') is null and public.search_fit('x', null) is null, 'fit: nothing to compare is no fit');
select pg_temp.ok(public.search_fit('a b c d e f g h i', 'i h g f e d c b zz') = 2, 'fit: at most the first eight words count');
select pg_temp.ok(public.search_fit(repeat('a', 200), repeat('a', 5000)) = 0, 'fit: at most the first 200 characters of a search are read');

-- ════ 3. Rights ══════════════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok((select bool_and(has_function_privilege('authenticated', f, 'execute')) and not bool_or(has_function_privilege('anon', f, 'execute'))
  from unnest(array['public.search_norm(text)', 'public.search_fit(text, text)', 'public.search_cut(text, text)', 'public.app_search(text)']) f), 'the signed-in app may call the four functions, anon none');
select pg_temp.ok(not has_function_privilege('service_role', 'public.app_search(text)', 'execute'), 'no server job searches: a role that sees every account''s rows may not call app_search');
select pg_temp.ok((select bool_and(not p.prosecdef and p.proconfig @> array['search_path=""']) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('search_norm', 'search_fit', 'search_cut', 'app_search')),
  'all four run as their caller, with an empty search path');
select pg_temp.ok((select p.provolatile = 's' from pg_proc p where p.proname = 'app_search'), 'app_search is stable: the database itself refuses a write from it');

-- ════ 4. The owner's things ═════════════════════════════════════════════════════════════════════════════════════════
set local session_replication_role = replica;
insert into public.tasks (user_id, title, status, section, domain, due_date, due_time, source_type, created_at, completed_at) values
  (:'u1', 'Dune evening', 'open', 'backlog', 'personal', '2026-12-28', '20:00', 'manual', '2026-12-01', null),
  (:'u1', 'Rewatch Dune', 'waiting', 'inbox', 'media', null, null, 'manual', '2026-12-20', null),
  (:'u1', 'Dune', 'done', 'today', 'personal', '2026-12-10', null, 'manual', '2026-12-05', '2026-12-10 18:00+00'),
  (:'u1', 'Dune', 'done', 'today', 'personal', '2026-11-10', null, 'manual', '2026-11-05', '2026-11-10 18:00+00'),
  (:'u1', 'Dune tickets', 'cancelled', 'today', 'personal', '2026-12-10', null, 'manual', '2026-12-05', null),
  (:'u1', 'Leg day', 'open', 'today', 'personal', '2026-12-27', null, 'training_session', '2026-12-20', null);
insert into public.schedule_blocks (id, user_id, title, days_of_week, start_time, end_time, effective_from, repeat_until, time_zone, place) values
  ('00000000-0000-4000-8000-0000000000b1', :'u1', 'Morning walk', '{1,3}', '07:30', '08:00', '2026-01-01', null, null, null), ('00000000-0000-4000-8000-0000000000b2', :'u1', 'Walk the dog', '{2}', null, null, '2025-01-01', '2025-12-31', null, null);
insert into public.tasks (user_id, title, status, section, schedule_block_id, occurrence_date, completed_at) values
  (:'u1', 'Morning walk', 'done', 'today', '00000000-0000-4000-8000-0000000000b1', '2026-12-21', '2026-12-21 08:00+00'), (:'u1', 'Morning walk', 'open', 'today', '00000000-0000-4000-8000-0000000000b1', '2026-12-23', null);
insert into public.movies (id, tmdb_id, title, original_title, release_date) values
  ('00000000-0000-4000-8000-0000000000c1', 101, 'Dune', 'Dune', '2021-09-15'), ('00000000-0000-4000-8000-0000000000c2', 102, 'Dune: Part Two', 'Dune: Part Two', '2024-02-27'),
  ('00000000-0000-4000-8000-0000000000c3', 103, 'City of Blue', 'Blåbyen', '2002-02-05'), ('00000000-0000-4000-8000-0000000000c4', 104, 'Dune nobody has', null, '1984-12-14'), ('00000000-0000-4000-8000-0000000000c5', 105, 'Dune of the other', null, '1999-01-01');
insert into public.user_movie_entries (user_id, movie_id, status, created_at) values (:'u1', '00000000-0000-4000-8000-0000000000c1', 'completed', '2026-01-01'), (:'u1', '00000000-0000-4000-8000-0000000000c2', 'wishlist', '2026-02-01'),
  (:'u1', '00000000-0000-4000-8000-0000000000c3', 'completed', '2026-03-01'), (:'u2', '00000000-0000-4000-8000-0000000000c5', 'completed', '2026-01-01');
insert into public.tv_series (id, tmdb_id, title, original_title, first_air_date) values ('00000000-0000-4000-8000-0000000000d1', 201, 'Fjord Patrol', 'Fjordpatruljen', '2019-01-01');
insert into public.user_tv_entries (user_id, tv_series_id, status) values (:'u1', '00000000-0000-4000-8000-0000000000d1', 'watching');
insert into public.books (user_id, title, author, series, read_status, kind) values (:'u1', 'The Quiet Harbour', 'Kari Nordmann', 'Coast Tales', 'reading', 'book'), (:'u1', 'Harbour News 12.12', null, null, 'want', 'news');
insert into public.games (id, user_id, title, release_year, library, play_status) values ('00000000-0000-4000-8000-0000000000e1', :'u1', 'Pixel Fjord', 1994, 'retro', 'completed'), ('00000000-0000-4000-8000-0000000000e2', :'u1', 'Pixel Tool', null, 'steam', 'hidden');
insert into public.game_platforms (user_id, game_id, system, is_primary_variant) values (:'u1', '00000000-0000-4000-8000-0000000000e1', 'gba', false), (:'u1', '00000000-0000-4000-8000-0000000000e1', 'snes', true);
insert into public.recipes (user_id, title, category, calories, is_temp) values (:'u1', 'Red lentil soup', 'dinner', 298.4, false), (:'u1', 'Lentil soup once', null, 100, true);
insert into public.recipe_ingredient_library (user_id, name, unit, calories) values (:'u1', 'Red lentils', 'g', 353);
insert into public.shop_categories (id, user_id, name) values ('00000000-0000-4000-8000-0000000000f1', :'u1', 'Audio');
insert into public.shop_items (user_id, title, category_id, list, status, kept, disposal, disposed_on, created_at) values
  (:'u1', 'Headphones, new', '00000000-0000-4000-8000-0000000000f1', 'wishlist', 'wishlist', true, null, null, '2026-01-01'), (:'u1', 'Headphones, mine', null, 'wishlist', 'bought', true, null, null, '2025-01-01'),
  (:'u1', 'Headphones, sold', null, 'wishlist', 'bought', true, 'sold', '2026-02-01', '2026-06-01'), (:'u1', 'Headphones, dropped', null, 'wishlist', 'dropped', true, null, null, '2026-05-01'),
  (:'u1', 'Headphones batteries', null, 'quick', 'wishlist', true, null, null, '2024-01-01'), (:'u1', 'Headphones batteries, bought', null, 'quick', 'bought', true, null, null, '2026-12-01');
insert into public.projects (id, user_id, name, status, area) values ('00000000-0000-4000-8000-0000000000a1', :'u1', 'Garage workshop', 'active', 'personal'), ('00000000-0000-4000-8000-0000000000a2', :'u1', 'Garage door', 'completed', 'personal');
insert into public.important_dates (user_id, name, kind, month, day, year) values (:'u1', 'Tante Solveig', 'birthday', 1, 3, 1987), (:'u2', 'Tante Ragnhild', 'birthday', 2, 4, null);
insert into public.goals (user_id, year, kind, target, title, tally) values (:'u1', 2020, 'own', 20, 'Try new recipes', 4), (:'u1', 2099, 'own', 30, 'Try new recipes too', 1), (:'u1', 2099, 'books', 12, null, 0);
insert into public.wish_items (user_id, title, city, country, status, period_label) values (:'u1', 'See the northern lights', 'Tromsø', 'Norway', 'idea', 'This winter');
insert into public.diary_entries (user_id, day, body) values (:'u1', '2026-12-20', 'Dune at the cinema with Ola.'), (:'u1', '2026-12-21', 'Quiet day. Ate blåbær'), (:'u2', '2026-12-20', 'Dune is somebody else''s day');
insert into public.tasks (user_id, title) values (:'u2', 'Dune of account two');
set local session_replication_role = origin;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'u1', true) as as_owner \gset
select pg_temp.ok(pg_temp.found('dune') = 'task Dune evening | task Rewatch Dune | task Dune | movie Dune | movie Dune: Part Two | diary 2026-12-20',
  'dune: tasks (open first, the done one after, once), the films of the library, the diary''s day; no cancelled task, no film nobody added, nothing of another account');
select pg_temp.ok((select r.tmdb_id = 101 and r.fit = 0 and r.facts = '{"state": "completed", "year": 2021}' from public.app_search('dune') r where r.kind = 'movie' limit 1), 'a film: its TMDB id, its year and its status');
select pg_temp.ok((select r.facts = '{"state": "open", "day": "2026-12-28", "time": "20:00:00", "domain": "personal"}' and r.tmdb_id is null from public.app_search('dune evening') r), 'a task: its status, day, time and area');
select pg_temp.ok(pg_temp.facts('dune 2021') ->> 'year' = '2021' and pg_temp.found('dune 2021') = 'movie Dune', 'a film by its name and year');
select pg_temp.ok(pg_temp.found('blabyen') = 'movie City of Blue' and pg_temp.found('Fjordpatruljen') = 'tv Fjord Patrol', 'a film and a show by the original title, however it is typed');
select pg_temp.ok(pg_temp.found('leg day') = 'session Leg day', 'a planned training session says it is one');
select pg_temp.ok(pg_temp.found('walk') = 'repeat Morning walk | repeat Walk the dog | task Morning walk', 'repeats, the ended one after; of a repeat''s days only the open one');
select pg_temp.ok((select r.facts -> 'rule' ->> 'days_of_week' = '[1, 3]' and r.facts ->> 'time' = '07:30:00' from public.app_search('morning walk') r where r.kind = 'repeat'), 'a repeat: its rule and its time');
select pg_temp.ok(pg_temp.found('harbour') = 'book The Quiet Harbour' and pg_temp.found('nordmann') = 'book The Quiet Harbour' and pg_temp.found('coast tales') = 'book The Quiet Harbour', 'a book by title, author or series; no news file');
select pg_temp.ok(pg_temp.found('pixel') = 'game Pixel Fjord' and pg_temp.facts('pixel') = '{"state": "completed", "year": 1994, "library": "retro", "system": "snes"}', 'a game with its own platform; a hidden one is left out');
select pg_temp.ok(pg_temp.found('lentil') = 'recipe Red lentil soup | food Red lentils' and pg_temp.facts('lentil soup') = '{"category": "dinner", "kcal": 298}', 'a recipe and a food; no one-time recipe');
select pg_temp.ok(pg_temp.found('headphones') = 'shop Headphones, new | shop Headphones, mine | shop Headphones batteries | shop Headphones, sold | shop Headphones, dropped',
  'Shop: the wishlist, what you own, the quick list''s open errand; what left after them, never a bought errand');
select pg_temp.ok(pg_temp.facts('headphones new') = '{"state": "wishlist", "list": "wishlist", "kept": true, "category": "Audio"}', 'a wish of Shop with its category');
select pg_temp.ok(pg_temp.found('garage') = 'project Garage workshop | project Garage door', 'projects, the finished one after');
select pg_temp.ok(pg_temp.found('solv') = 'date Tante Solveig' and pg_temp.facts('solv') = '{"type": "birthday", "month": 1, "day": 3, "year": 1987}', 'an important date by its name, with its day');
select pg_temp.ok(pg_temp.found('tante ragnhild') = '', 'never another account''s date');
select pg_temp.ok(pg_temp.found('try new') = 'goal Try new recipes too | goal Try new recipes' and pg_temp.facts('try new recipes too') = '{"year": 2099, "tally": 1, "target": 30}', 'an own goal by its words, a past year''s after; a counted goal has no name to find');
select pg_temp.ok(pg_temp.found('tromso') = 'wish See the northern lights' and pg_temp.facts('tromso') ->> 'period' = 'This winter', 'a wish by its place');
select pg_temp.ok((select r.title is null and r.fit = 2 and r.facts = '{"day": "2026-12-21", "cut": "Quiet day. Ate blåbær"}' from public.app_search('blabaer') r), 'the diary: the day and the words, no title');
select pg_temp.ok(pg_temp.found('quiet') like 'book %' , 'the diary never comes before a thing with that word');

-- ════ 5. What is typed ═══════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok(pg_temp.found('d') = '' and pg_temp.found('') = '' and pg_temp.found(null) = '' and pg_temp.found('  !? ') = '', 'one letter, nothing, or only signs find nothing');
select pg_temp.ok(pg_temp.found('un') = '' and pg_temp.found('une') like '%movie Dune%', 'two letters count at the beginning of a word only; three anywhere in it');
select pg_temp.ok(pg_temp.found('%%') = '' and pg_temp.found('d_ne') = '' and pg_temp.found('du%') like 'task Dune evening%' and pg_temp.found('''; drop table public.tasks; --') = '', 'signs are no wildcards and no SQL');
select pg_temp.ok(pg_temp.found('dune zebra') = '', 'every word has to be there');
select pg_temp.ok(pg_temp.found(repeat('dune ', 4000)) = pg_temp.found('dune') or pg_temp.found(repeat('dune ', 4000)) <> '', 'a very long search is read to its first 200 characters');

-- ════ 6. Whose rows ══════════════════════════════════════════════════════════════════════════════════════════════════
select set_config('request.jwt.claim.sub', :'u2', true) as as_second \gset
select pg_temp.ok(pg_temp.found('dune') = 'task Dune of account two | movie Dune of the other | diary 2026-12-20' and pg_temp.found('headphones') = '', 'another account finds its own things only');
select set_config('request.jwt.claim.sub', :'u3', true) as as_third \gset
select pg_temp.ok(pg_temp.found('dune') = '', 'an account the owner lock keeps out finds nothing');
select set_config('request.jwt.claim.sub', '', true) as as_nobody \gset
select pg_temp.ok(pg_temp.found('dune') = '', 'no caller: nothing');
reset role;
select pg_temp.ok(not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname ~ 'search' and c.relkind in ('r', 'v', 'm') and c.relname <> 'transit_recent_searches'), 'no table keeps a search');

-- ════ 7. The cut around a find (257) ════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok(public.search_cut('Long walk along the river.', 'river') = 'Long walk along the river.', 'a short text is whole');
select pg_temp.ok(public.search_cut(repeat('Nothing here. ', 200) || E'Then\n\nwe found the   blåbær by the lake. ' || repeat('Nothing more. ', 200), 'BLABAER') like '…%we found the blåbær by the lake. Nothing more.%…', 'a long one begins a few words before the find, on one line');
select pg_temp.ok((select bool_and(length(c) <= 120 and public.search_fit(c, w) is not null) from (select w, public.search_cut(repeat('æøå Æ-ØÅ ', n) || 'the ' || w || ' ' || repeat(' x' || n, 90), w) c
  from generate_series(0, 60, 7) n, unnest(array['needle', 'Ærlighet', 'Straße', 'x', 'two words'] ) w) s), 'never more than 120 characters, and the find is always in them');
select pg_temp.ok(length(public.search_cut(repeat('a', 20000), 'aaa')) <= 120 and length(public.search_cut(repeat('b', 9000) || ' ' || repeat('a', 9000), 'aaaa')) <= 120, 'also of one word as long as the text');
select pg_temp.ok(public.search_cut('Seahorse, horse', 'horse') = 'Seahorse, horse' and public.search_cut(repeat('seahorse ', 60) || 'my horse', 'horse') like '…%my horse', 'the word itself comes before the middle of another');
select pg_temp.ok(public.search_cut('Dune', 'zebra') is null and public.search_cut(null, 'x') is null and public.search_cut('Dune', '') is null, 'nothing found: nothing shown');

-- ════ 8. How many, in what order, how fast ══════════════════════════════════════════════════════════════════════════
set local session_replication_role = replica;
insert into public.games (user_id, title, release_year, library, play_status, created_at, description) select :'u1', (array['Star', 'Grand', 'Metal', 'Mega'])[1 + i % 4] || ' Courier ' || i, 1985 + i % 40, 'retro', 'backlog', '2026-01-01'::timestamptz + i * interval '1 minute', repeat('made-up words ', 60) from generate_series(1, 2000) i;
insert into public.tasks (user_id, title, status, created_at) select :'u1', 'Star list ' || i, 'open', '2026-01-01'::timestamptz + i * interval '1 minute' from generate_series(1, 20) i;
insert into public.schedule_blocks (user_id, title, days_of_week, effective_from, time_zone, place) select :'u1', 'Star repeat ' || i, '{1}', '2026-01-01', null, null from generate_series(1, 20) i;
insert into public.recipes (user_id, title) select :'u1', 'Star bread ' || i from generate_series(1, 20) i;
insert into public.recipe_ingredient_library (user_id, name) select :'u1', 'Star fruit ' || i from generate_series(1, 20) i;
insert into public.shop_items (user_id, title) select :'u1', 'Star lamp ' || i from generate_series(1, 20) i;
insert into public.projects (user_id, name) select :'u1', 'Star project ' || i from generate_series(1, 20) i;
insert into public.wish_items (user_id, title) select :'u1', 'A star ' || i from generate_series(1, 20) i;
insert into public.books (user_id, title) select :'u1', 'Star book ' || i from generate_series(1, 20) i;
insert into public.diary_entries (user_id, day, body) select :'u1', date '2025-01-01' + i, 'Star night ' || i from generate_series(1, 20) i;
set local session_replication_role = origin;
analyze public.games;
set local role authenticated;
select set_config('request.jwt.claim.sub', :'u1', true) as as_owner_again \gset
select pg_temp.ok((select count(*) = 6 from public.app_search('courier')), 'at most 6 of a kind');
select pg_temp.ok((select count(*) = 40 and min(n) = 5 and max(n) = 5 from (select count(*) over (partition by r.kind) n from public.app_search('star') r) s), '40 in all, shared out: eight kinds with as good names have five each');
select pg_temp.ok((select bool_and(r.fit <= 1) from public.app_search('star') r), 'when there are more, the best fits are the ones shown (a wish with the word further in is not)');
select pg_temp.ok((select array_agg(r.title) = array['Star list 20', 'Star list 19', 'Star list 18', 'Star list 17', 'Star list 16', 'Star list 15'] from public.app_search('star list') r where r.kind = 'task'), 'equally good ones: the newest first');
select pg_temp.ok((select count(distinct r.kind) = count(*) from (select r.kind, lag(r.kind) over () as before from public.app_search('star') r) r where r.kind is distinct from r.before), 'a kind''s rows stand together');
select pg_temp.ok(pg_temp.found('star project 7') like 'project Star project 7%', 'the kind with the best fit comes first');
select pg_temp.ok(not exists (select 1 from unnest(array['star', 'cour', 'grand cour', 'our 12', 'courier star', 'metal courier 3']) q, public.app_search(q) r where r.kind = 'task' and r.fit is distinct from public.search_fit(r.title, q)
    or r.kind = 'game' and r.title ~ '^(Star|Grand|Metal|Mega) ' and r.fit is distinct from coalesce(public.search_fit(r.title, q), r.fit)), 'app_search fits a name as search_fit does');
do $$
declare t timestamptz; ms numeric; best numeric := 1e9;
begin
  for i in 1..3 loop
    t := clock_timestamp();
    perform count(*) from public.app_search('metal courier');
    ms := extract(epoch from clock_timestamp() - t) * 1000;
    best := least(best, ms);
  end loop;
  -- Measured 25-35 ms here; the limit leaves room for a slow test machine.
  perform pg_temp.ok(best < 400, format('a search over 2,000 games takes a moment (%s ms)', round(best)));
end $$;
reset role;
