-- What migration 218 (media alerts) meets beyond the notification center's setup (scripts/db-tests/notifications/seed.sql,
-- the real 091/101/119, 211's notifications section, the real 212, 214, notification-center/seed.sql and the real 217,
-- run by verify-db-media-alerts.mjs before this file): the library as far as the daily check reads it — 002's
-- catalogue (movies, tv_series: browser-insertable, so a name or poster there is input) and the account's entries
-- (user_movie_entries, user_tv_entries, every status) — and 122's release reminders with the columns, the one-per-title
-- rule and the triggers the live table has. The service role bypasses row level security, as on Supabase.
alter role service_role bypassrls;

create table if not exists public.movies (
  id          uuid primary key default gen_random_uuid(),
  tmdb_id     integer unique not null,
  title       text not null,
  poster_path text
);
create table if not exists public.tv_series (
  id          uuid primary key default gen_random_uuid(),
  tmdb_id     integer unique not null,
  title       text not null,
  poster_path text
);
create table if not exists public.user_movie_entries (
  id       uuid primary key default gen_random_uuid(),
  user_id  uuid not null references auth.users(id) on delete cascade,
  movie_id uuid not null references public.movies(id) on delete cascade,
  status   text not null check (status in ('watching', 'wishlist', 'completed', 'dropped', 'upcoming', 'paused')),
  unique (user_id, movie_id)
);
-- one-item/base.sql made a stand-in user_tv_entries (with its policy, grants and audit trigger): given 002's columns here.
alter table public.user_tv_entries alter column title drop not null;
alter table public.user_tv_entries add column if not exists tv_series_id uuid references public.tv_series(id) on delete cascade;
alter table public.user_tv_entries add column if not exists status text check (status in ('watching', 'wishlist', 'completed', 'dropped', 'paused'));
alter table public.movies enable row level security;
alter table public.tv_series enable row level security;
create policy read_all on public.movies for select to authenticated using (true);
create policy add_any on public.movies for insert to authenticated with check (true);
create policy read_all on public.tv_series for select to authenticated using (true);
create policy add_any on public.tv_series for insert to authenticated with check (true);
grant select, insert on public.movies, public.tv_series to authenticated;
grant select, insert, update, delete on public.movies, public.tv_series to service_role;
do $$
declare t text;
begin
  foreach t in array array['user_movie_entries'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy own on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t);
  end loop;
end $$;

-- 122 as live: one reminder per account and title, its timestamps and triggers (notification-center/seed.sql made the
-- columns its producer reads).
alter table public.media_release_reminders add column if not exists created_at timestamptz not null default now();
alter table public.media_release_reminders add column if not exists updated_at timestamptz not null default now();
alter table public.media_release_reminders add constraint media_release_reminders_user_id_media_type_tmdb_id_key unique (user_id, media_type, tmdb_id);
alter table public.media_release_reminders add constraint media_release_reminders_offsets_check check (offsets <@ array[30, 7, 1, 0]);
create trigger trg_media_release_reminders_updated_at before update on public.media_release_reminders
  for each row execute function public.update_updated_at();
create trigger trg_audit after insert or update or delete on public.media_release_reminders
  for each row execute function public.log_audit();
-- The functions read the owner lock's list with the service role's rights (as the edge functions' isAppUser does).
grant select on public.app_allowed_users to service_role;
grant select, insert, update, delete on public.user_tv_entries to service_role;
