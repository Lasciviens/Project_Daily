-- 252 — One word search for the whole app: "Search everything" (257) and the earlier items offered while a title is typed
-- (256) find a title the same way the media library does in the browser (src/features/media/librarySearch.ts): words in
-- any order and by their beginning; capitals, accents, æ / ø / ı and punctuation don't matter.
--
-- Two pure functions, no table, nothing stored. They run as the caller and read nothing, so they give no one anything:
-- the search functions that use them read with the caller's own rights (row security).
-- Re-runnable: CREATE OR REPLACE.

-- A text as it is compared: small letters without accents, words apart by one space ("Blåbær & fløte!" → "blabaer and flote").
create or replace function public.search_norm(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select btrim(regexp_replace(
    replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
      regexp_replace(normalize(lower(coalesce(p_text, '')), NFKD), '[\u0300-\u036f''’]', '', 'g'),
      'æ', 'ae'), 'œ', 'oe'), 'ø', 'o'), 'ß', 'ss'), 'ı', 'i'), 'đ', 'd'), 'ð', 'd'), 'ł', 'l'), 'þ', 'th'), '&', ' and '),
    '[^[:alnum:]]+', ' ', 'g'))
$$;
revoke all on function public.search_norm(text) from public, anon;
grant execute on function public.search_norm(text) to authenticated, service_role;
comment on function public.search_norm(text) is
  'A text as the app''s search compares it (252): small letters, no accents, words apart by one space. librarySearch.ts is its browser twin.';

-- How well a text fits a typed query: 0 it is the text, 1 the text begins with it, 2 each word begins a word of it, 3 each word
-- is somewhere in it; null: it doesn't fit, or there is nothing to look for. At most the first 8 words count.
create or replace function public.search_fit(p_text text, p_query text)
returns integer
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when q.q = '' or t.t = '' then null
    when t.t = q.q then 0
    when left(t.t, length(q.q)) = q.q then 1
    when (select bool_and(strpos(' ' || t.t, ' ' || w) > 0) from unnest(q.w) w) then 2
    when (select bool_and(strpos(t.t, w) > 0) from unnest(q.w) w) then 3
  end
  from (select public.search_norm(p_text) as t) t,
       (select n.n as q, (string_to_array(n.n, ' '))[1:8] as w from (select public.search_norm(left(p_query, 200)) as n) n) q
$$;
revoke all on function public.search_fit(text, text) from public, anon;
grant execute on function public.search_fit(text, text) to authenticated, service_role;
comment on function public.search_fit(text, text) is
  'How well a text fits a typed search (252): 0 the same, 1 begins with it, 2 every word begins a word, 3 every word somewhere, null not at all.';
