-- What migration 226 (your day's story) meets beyond the iPhone calendar notices' setup (run by
-- verify-db-ai-day-stories.mjs before this file: one-item/base.sql, notifications/seed.sql, the real 091/101/119, 211's
-- notifications section, the real 212, 214, notification-center/seed.sql, the real 217, media-alerts/seed.sql, the
-- real 218, icloud-import-notices/seed.sql and the real 221): pgcrypto in an `extensions` schema (Supabase keeps its
-- hmac there; the timers derive their credential with it), the AI ledger's ai_calls as far as a story's call_id points
-- at it (194's real table is checked by verify-db-ai-ledger), and the three tables the check timer's `where exists`
-- reads beside ai_day_stories, as far as it reads them (196's ai_reports — the center's stand-in plus its push
-- columns —, 199's ai_suggest_runs, 204's ai_eval_runs). The service role bypasses row level security, as on Supabase.
-- notifications/seed.sql already put PUSH_CRON_SECRET = 'test-cron-secret' in the Vault stand-in.
alter role service_role bypassrls;
grant usage on schema public to anon;

create schema if not exists extensions;
create extension if not exists pgcrypto schema extensions;

create table if not exists public.ai_calls (
  id      uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade
);
alter table public.ai_reports add column if not exists push_due boolean not null default false;
alter table public.ai_reports add column if not exists pushed_at timestamptz;
create table if not exists public.ai_suggest_runs (
  id         uuid primary key default gen_random_uuid(),
  status     text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.ai_eval_runs (
  id         uuid primary key default gen_random_uuid(),
  status     text not null,
  created_at timestamptz not null default now()
);
