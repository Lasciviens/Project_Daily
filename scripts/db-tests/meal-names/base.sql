-- What migration 229 (meal names, placements) needs beyond scripts/db-tests/one-item/base.sql
-- (scripts/verify-db-meal-names.mjs loads that file first): 194's ai_calls as small as it can be (226's story points at
-- it), and 226's ai_day_stories with its row level security and grants, copied from the real 226 by the verify script's
-- static check (the text below must stay 226's own).
create table if not exists public.ai_calls (id uuid primary key default gen_random_uuid());

-- ── 226 · ai_day_stories (verbatim) ──
create table if not exists public.ai_day_stories (
  id          uuid primary key default gen_random_uuid(),
  -- No default: the function sets it from the account it verified (as 196).
  user_id     uuid not null references auth.users(id) on delete cascade,
  -- The Oslo day the story tells.
  day         date not null check (day >= date '2020-01-01'),
  -- Who made the current version: the night's timer, or the app's Write / Write again.
  made_by     text not null check (made_by in ('schedule', 'app')),
  status      text not null default 'queued' check (status in ('queued', 'ready', 'failed', 'skipped')),
  -- Why it failed or was skipped, in one plain sentence.
  failure     text check (failure is null or (char_length(failure) <= 300 and failure ~ '\S')),
  -- The story, in English. Data to show, never an instruction.
  content     text check (content is null or (char_length(content) <= 4000 and content ~ '\S')),
  -- The text a rewrite replaced, and when that one was finished.
  previous_content  text check (previous_content is null or (char_length(previous_content) <= 4000 and previous_content ~ '\S')),
  previous_ready_at timestamptz,
  -- What the model was given, worked out by code, with the exact text it read (sent_text).
  facts       jsonb not null default '{}'::jsonb check (jsonb_typeof(facts) = 'object' and octet_length(facts::text) <= 65536),
  -- Anthropic's batch: server-only (see the header).
  batch_id    text check (batch_id is null or batch_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  call_id     uuid references public.ai_calls(id) on delete set null,
  -- The check that is working on this story right now (server-only).
  claimed_at  timestamptz,
  -- A push is owed (server-only).
  push_due    boolean not null default false,
  created_at  timestamptz not null default now(),
  ready_at    timestamptz,
  pushed_at   timestamptz,
  constraint ai_day_stories_once unique (user_id, day),
  constraint ai_day_stories_ready_has_text check (status <> 'ready' or content is not null)
);
alter table public.ai_day_stories enable row level security;
do $$ begin
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'ai_day_stories' and policyname = 'Users read own ai_day_stories'
  ) then
    -- The only policy: reading. With no insert, update or delete policy, row level security refuses those too.
    create policy "Users read own ai_day_stories" on public.ai_day_stories
      for select to authenticated using ((select auth.uid()) = user_id);
  end if;
end $$;
revoke all on public.ai_day_stories from anon, authenticated;
-- The browser reads these columns and no others: never batch_id, claimed_at or push_due.
grant select (id, user_id, day, made_by, status, failure, content, previous_content, previous_ready_at, facts, call_id, created_at, ready_at, pushed_at)
  on public.ai_day_stories to authenticated;
grant select, insert, update, delete on public.ai_day_stories to service_role;

select public.owner_lock_apply('public.ai_day_stories');
