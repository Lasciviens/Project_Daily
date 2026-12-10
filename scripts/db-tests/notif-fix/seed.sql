-- What migration 223 (push devices; the dose notice's re-open and next-day archive) meets beyond the notification chain
-- (one-item/base.sql, notifications/seed.sql, the real 091/101/119, 211's notifications section, the real 212, 214, 217
-- and notification-center/seed.sql — run by verify-db-notif-fix.mjs before this file; the REAL 140's section C after it):
-- 068's push_subscriptions as the live database has it (row level security, the owner policy, Supabase's default table
-- rights of that time: everything to anon, authenticated and service_role, then 139's owner lock), auth.sessions as far
-- as 140 reads it, and auth.jwt() — test.uid picks the caller as in base.sql, test.session its login session.
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select case when current_setting('test.uid', true) = 'none' then jsonb_build_object('role', 'service_role')
              else jsonb_build_object('role', 'authenticated', 'sub', auth.uid()::text,
                                      'session_id', nullif(current_setting('test.session', true), '')) end
$$;
grant execute on function auth.jwt() to authenticated, service_role;
create table if not exists auth.sessions (
  id        uuid primary key,
  user_id   uuid not null references auth.users(id) on delete cascade,
  not_after timestamptz
);

create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint   text not null,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  unique (user_id, endpoint)
);
alter table public.push_subscriptions enable row level security;
create policy "Users manage own push subscriptions" on public.push_subscriptions for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
grant select, insert, update, delete on public.push_subscriptions to anon, authenticated, service_role;
select public.owner_lock_apply('public.push_subscriptions');
