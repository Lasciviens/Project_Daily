-- 229 · Diary v2: meal names, and the owner's words placed on the Diary's rows (docs/features/ai.md → Day notes,
-- docs/features/food.md → Meal names).
--
-- The owner's words this answers (14.12.2026):
-- · "Where ai can be used is for example my dinner was: Dinner · Chicken breast, cooked (kyllingfilet), White rice,
--   boiled (ris, kokt), Lett Crème Fraîche 17 % fett — I did not eat creme fraiche directly right? but I put that into
--   the chicken breast mixed it and served it with rice. So ai should be still work nightly to see those datas and make
--   thme look prettier. As well as on my food section. Name the meals f.ex could be great."
-- · "so do not remove ai night job completely but make it more useful"
--
-- The nightly `day_story` job (226's batch) now answers meal names, a few notes and placements instead of a story. This
-- file adds:
--
-- 1. meal_names — one row per account, day and meal sitting: the name shown, whose it is (`ai` | `owner`), and the AI's
--    own last name (`ai_name`, so "use the AI's name" and Undo never need the browser to say what the AI wrote).
--    · `sitting` is the Diary's row key of a sitting (src/features/daily/mealSittings.ts): `food:<slot>:<HH:MM>`, or
--      `food:<slot>` for foods with no time; breakfast, lunch, dinner and snack only (a supplement line is a dose).
--    · The browser READS its own rows and writes only through meal_name_set (below): its typed name, or back to the AI's
--      name. It can never write `ai_name`, and can never label a name of its own as the AI's.
--    · The service role (the `claude` function) writes only through meal_names_put_ai (below): the AI's name goes to
--      `ai_name` always, and is the shown name only while the owner has given none — "the AI never overwrites it".
--    · No audit trigger: the browser has no write grant (Activity's Undo writes as the browser and could not put a row
--      back), and a rename has its own Undo (meal_name_set with the name before). Deleting the account deletes the rows.
--    · A text bound counts every character and needs one that is not a space; no control character (a line break, a
--      tab) and no mark that draws nothing (soft hyphen, Arabic letter mark, zero-width, text-direction, line or paragraph
--      separator, word joiner, invisible operators, byte-order mark) in a name: they can hide or reorder words.
-- 2. meal_name_set(p_day, p_sitting, p_name) → the name before ({ name, source } or null): the owner's rename. A
--    non-empty name is saved as typed (only the spaces around it trimmed), source `owner`; an empty one puts the AI's
--    name back (or removes the row when the AI gave none). SECURITY DEFINER with search_path '' and scoped to
--    auth.uid(): it refuses a caller the owner lock does not let in, a sitting or day of the wrong shape, and a name over
--    80 characters or with a control character. Undo is the same call with the name before.
-- 3. meal_names_put_ai(p_user, p_day, p_names) → how many were written: service role only, SECURITY INVOKER; every
--    entry checked again here (the function checked them first), at most 20; a bad entry is skipped, never fixed.
-- 4. ai_day_stories.placements — the owner's Diary words placed on the day's rows: a list of { row, text } (a Diary
--    row key and an exact piece of the owner's words; the function checks both against what it sent). Server-written
--    like the rest of the row; the browser may read it. The stories written before keep their text and get [] here.
--
-- Security (AGENTS.md → the warning; what an attacker controlling each input could do):
-- · A stolen browser session can rename its own meals (the owner's own words, shown as text) and read its own names;
--   it can't write another account's row (every statement names auth.uid()), can't write `ai_name`, can't make a name
--   look like the AI's, can't reach meal_names_put_ai. Nothing here is a link, an address or a target of any write.
-- · The model's names arrive only through the function's checks and again through this file's (shape, length, no
--   control character); a name is shown as plain text.
-- · `sitting` and `day` are matched by equality only; nothing acts on them.
--
-- Safe to re-run. Changes no existing row. No BEGIN/COMMIT: the deploy runs it as one transaction.

-- ─── 1. The names ────────────────────────────────────────────────────────────
create table if not exists public.meal_names (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day         date not null check (day >= date '2020-01-01'),
  sitting     text not null check (sitting ~ '^food:(breakfast|lunch|dinner|snack)(:([01][0-9]|2[0-3]):[0-5][0-9])?$'),
  -- The name shown: the owner's when source = 'owner', else the AI's (= ai_name).
  name        text not null check (char_length(name) <= 80 and name ~ '\S' and name !~ '[[:cntrl:]\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]'),
  source      text not null check (source in ('ai', 'owner')),
  -- The AI's last name for this sitting (kept under an owner's name, so it can be put back).
  ai_name     text check (ai_name is null or (char_length(ai_name) <= 80 and ai_name ~ '\S' and ai_name !~ '[[:cntrl:]\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint meal_names_once unique (user_id, day, sitting),
  constraint meal_names_ai_is_ai check (source <> 'ai' or (ai_name is not null and name = ai_name))
);
alter table public.meal_names enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'meal_names' and policyname = 'Users read own meal names') then
    -- The only policy: reading. Writes go through the two functions below.
    create policy "Users read own meal names" on public.meal_names for select to authenticated using ((select auth.uid()) = user_id);
  end if;
end $$;
-- The unique key's index (user_id, day, sitting) serves the app's read of a range of days.
revoke all on public.meal_names from anon, authenticated;
grant select on public.meal_names to authenticated;
grant select, insert, update, delete on public.meal_names to service_role;

drop trigger if exists trg_meal_names_updated_at on public.meal_names;
create trigger trg_meal_names_updated_at
  before update on public.meal_names
  for each row execute function public.update_updated_at();

comment on table public.meal_names is
  'A meal sitting''s name per account and day (the Diary''s row key food:<slot>[:HH:MM]): the AI''s (nightly day_story job) or the owner''s. The browser reads it and writes only through meal_name_set; the AI writes only through meal_names_put_ai and never over the owner''s name.';
comment on column public.meal_names.ai_name is 'The AI''s last name for the sitting, kept under an owner''s name so "use the AI''s name" can put it back.';

-- ─── 2. The owner's rename ───────────────────────────────────────────────────
create or replace function public.meal_name_set(p_day date, p_sitting text, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_name text := nullif(btrim(coalesce(p_name, ''), E' \t\n\r'), '');
  v_old  public.meal_names%rowtype;
  v_before jsonb;
begin
  if v_user is null or not public.is_app_user() then
    raise exception 'meal_name_set: not allowed' using errcode = '42501';
  end if;
  if p_day is null or p_day < date '2020-01-01' or p_day > current_date + 1 then
    raise exception 'meal_name_set: the day is out of range' using errcode = '22023';
  end if;
  if p_sitting is null or p_sitting !~ '^food:(breakfast|lunch|dinner|snack)(:([01][0-9]|2[0-3]):[0-5][0-9])?$' then
    raise exception 'meal_name_set: not a meal sitting' using errcode = '22023';
  end if;
  if v_name is not null and (char_length(v_name) > 80 or v_name ~ '[[:cntrl:]\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]') then
    raise exception 'meal_name_set: a name is one line of at most 80 characters' using errcode = '22023';
  end if;

  select * into v_old from public.meal_names
   where user_id = v_user and day = p_day and sitting = p_sitting
   for update;
  v_before := case when found then jsonb_build_object('name', v_old.name, 'source', v_old.source) else null end;

  if v_name is null then
    -- Back to the AI's name; with none, the row goes.
    if v_old.id is null then return null; end if;
    if v_old.ai_name is null then
      delete from public.meal_names where id = v_old.id and user_id = v_user;
    else
      update public.meal_names set name = v_old.ai_name, source = 'ai' where id = v_old.id and user_id = v_user;
    end if;
    return v_before;
  end if;

  insert into public.meal_names (user_id, day, sitting, name, source)
  values (v_user, p_day, p_sitting, v_name, 'owner')
  on conflict (user_id, day, sitting) do update set name = excluded.name, source = 'owner';
  return v_before;
end
$$;
revoke all on function public.meal_name_set(date, text, text) from public, anon;
grant execute on function public.meal_name_set(date, text, text) to authenticated;

-- ─── 3. The night's names ────────────────────────────────────────────────────
create or replace function public.meal_names_put_ai(p_user uuid, p_day date, p_names jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item jsonb;
  v_sitting text;
  v_name text;
  v_count integer := 0;
begin
  if p_user is null or p_day is null or p_day < date '2020-01-01' or jsonb_typeof(p_names) is distinct from 'array' then
    return 0;
  end if;
  for v_item in select e from jsonb_array_elements(p_names) with ordinality as t(e, n) order by n limit 20 loop
    if jsonb_typeof(v_item) <> 'object' then continue; end if;
    v_sitting := v_item ->> 'sitting';
    v_name := btrim(coalesce(v_item ->> 'name', ''));
    if v_sitting is null or v_sitting !~ '^food:(breakfast|lunch|dinner|snack)(:([01][0-9]|2[0-3]):[0-5][0-9])?$' then continue; end if;
    if v_name = '' or char_length(v_name) > 80 or v_name ~ '[[:cntrl:]\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]' then continue; end if;
    insert into public.meal_names as m (user_id, day, sitting, name, source, ai_name)
    values (p_user, p_day, v_sitting, v_name, 'ai', v_name)
    on conflict (user_id, day, sitting) do update
      set ai_name = excluded.ai_name,
          -- The owner's own name stays: only an AI name is replaced.
          name = case when m.source = 'ai' then excluded.ai_name else m.name end;
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;
revoke all on function public.meal_names_put_ai(uuid, date, jsonb) from public, anon, authenticated;
grant execute on function public.meal_names_put_ai(uuid, date, jsonb) to service_role;

select public.owner_lock_apply('public.meal_names');

-- ─── 4. The owner's words placed on the day's rows ───────────────────────────
alter table public.ai_day_stories add column if not exists placements jsonb not null default '[]'::jsonb;
alter table public.ai_day_stories drop constraint if exists ai_day_stories_placements_shape;
alter table public.ai_day_stories add constraint ai_day_stories_placements_shape
  check (jsonb_typeof(placements) = 'array' and jsonb_array_length(placements) <= 8 and octet_length(placements::text) <= 8192);
comment on column public.ai_day_stories.placements is
  'The owner''s Diary words placed on the day''s rows: [{ row, text }] — a Diary row key and an exact piece of the owner''s words (never changed). Server-written.';
-- The browser reads it beside 226's columns (a column-list grant: never batch_id, claimed_at or push_due).
grant select (placements) on public.ai_day_stories to authenticated;

-- The deploy stops here, and keeps nothing, if the browser could write a name or a story, read a server-only column of a
-- story, or reach the AI's writer, or if a signed-out caller reached any of it.
do $$
begin
  if has_table_privilege('authenticated', 'public.meal_names', 'insert') or has_table_privilege('authenticated', 'public.meal_names', 'update')
     or has_table_privilege('authenticated', 'public.meal_names', 'delete') or has_table_privilege('authenticated', 'public.meal_names', 'truncate')
     or has_any_column_privilege('authenticated', 'public.meal_names', 'insert') or has_any_column_privilege('authenticated', 'public.meal_names', 'update') then
    raise exception 'Migration 229 assertion failed: the browser can write meal_names directly';
  end if;
  if has_table_privilege('anon', 'public.meal_names', 'select') or has_any_column_privilege('anon', 'public.meal_names', 'select')
     or has_function_privilege('anon', 'public.meal_name_set(date, text, text)', 'execute') then
    raise exception 'Migration 229 assertion failed: a signed-out caller reaches meal_names';
  end if;
  if has_function_privilege('authenticated', 'public.meal_names_put_ai(uuid, date, jsonb)', 'execute')
     or has_function_privilege('anon', 'public.meal_names_put_ai(uuid, date, jsonb)', 'execute') then
    raise exception 'Migration 229 assertion failed: the browser can write the AI''s meal names';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.meal_names'::regclass)
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'meal_names' and policyname = 'app_owner_lock')
     or exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'meal_names' and policyname <> 'app_owner_lock' and cmd <> 'SELECT') then
    raise exception 'Migration 229 assertion failed: meal_names has no row level security, no owner lock, or a policy that lets someone write';
  end if;
  if has_any_column_privilege('authenticated', 'public.ai_day_stories', 'insert') or has_any_column_privilege('authenticated', 'public.ai_day_stories', 'update')
     or has_column_privilege('authenticated', 'public.ai_day_stories', 'batch_id', 'select')
     or has_column_privilege('authenticated', 'public.ai_day_stories', 'claimed_at', 'select')
     or has_column_privilege('authenticated', 'public.ai_day_stories', 'push_due', 'select') then
    raise exception 'Migration 229 assertion failed: the browser can write ai_day_stories or read a server-only column';
  end if;
end $$;
