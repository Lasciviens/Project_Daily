-- What migration 217 (the notification center: every push is a notification row first) meets beyond the notifications
-- setup (scripts/db-tests/notifications/seed.sql and the real 211–214, run by verify-db-notification-center.mjs before
-- this file): the tables its producers and the feed read, as far as they read them, with row level security and the
-- browser's rights as in the live database — 122's release reminders, 160's supplement schedules, dose state and the
-- diary's dose lines (with a schedule's amount and unit), 196's weekly reports and 069's wishes (with their periods).
create table if not exists public.media_release_reminders (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  media_type   text not null check (media_type in ('movie', 'tv')),
  tmdb_id      integer not null,
  title        text not null,
  poster_path  text,
  release_date date not null,
  offsets      integer[] not null default '{7,0}',
  sent_offsets integer[] not null default '{}'
);
create table if not exists public.supplement_schedules (
  id      uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title       text not null,
  dose_amount numeric not null default 1,
  dose_unit   text not null default 'g'
);
create table if not exists public.supplement_dose_state (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  schedule_id uuid not null references public.supplement_schedules(id) on delete cascade,
  dose_date   date not null,
  dose_time   time not null,
  skipped_at  timestamptz,
  constraint supplement_dose_state_one unique (schedule_id, dose_date, dose_time)
);
create table if not exists public.food_log_entries (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date                   date not null,
  status                 text not null default 'eaten',
  supplement_schedule_id uuid references public.supplement_schedules(id) on delete set null,
  dose_time              time
);
create table if not exists public.ai_reports (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  week_start date not null,
  status     text not null default 'queued' check (status in ('queued', 'ready', 'failed'))
);
create table if not exists public.wish_items (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title        text not null,
  period_start date,
  period_end   date,
  period_label text,
  status       text not null default 'idea' check (status in ('idea', 'planned', 'done', 'dropped')),
  created_at   timestamptz not null default now()
);
do $$
declare t text;
begin
  foreach t in array array['media_release_reminders', 'supplement_schedules', 'supplement_dose_state', 'food_log_entries', 'wish_items'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy own on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t);
  end loop;
end $$;
-- 196: the browser reads its own reports, the server writes them.
alter table public.ai_reports enable row level security;
create policy own_read on public.ai_reports for select to authenticated using (user_id = (select auth.uid()));
grant select on public.ai_reports to authenticated;
grant select, insert, update, delete on public.ai_reports to service_role;
