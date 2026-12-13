-- 226 · Your day's story: a nightly AI-written diary page (Phase 3; the plan's §4, docs/features/ai.md → "Day story").
--
-- The owner's words this answers:
-- · 12.12.2026: "Every night as batch. But give it some detail. I didnt like the work batch did last times. So more
--   detailed stuff for it this time. As a other phase!!"
-- · 13.12.2026, announce: "In the app only (Recommended)" — the new kind's default channel is In app; Settings →
--   Notifications can switch it.
--
-- Each morning the `claude` function works out yesterday (Oslo) with code, queues ONE request at the batch price and,
-- when Anthropic has answered and the answer passed its checks, saves the written story. This file adds:
--
-- 1. ai_day_stories — one row per account and day: who made the current version (the night's timer or the app's
--    Write / Write again), `queued` → `ready`, `failed` or `skipped` (too little recorded), the English text, the text
--    it replaced (`previous_content`, so a rewrite loses nothing and needs no Undo), the facts the model was given
--    (`facts.sent_text`, shown as "Text sent"), the ledger row of its cost (`call_id`) and when it was made, finished
--    and announced.
--    · Written ONLY by the service role (the claude function). The browser reads its own rows by a list of columns and
--      does nothing else: no insert, update or delete policy and no such grant.
--    · `batch_id` is a link to an outside service (Anthropic's batch): the function asks Anthropic about whatever batch
--      id it reads here, so it is never writable by the browser and not even READABLE by it (AGENTS.md, the boxed
--      warning). `claimed_at` and `push_due` are the check's own bookkeeping: server-only too.
--    · unique (user_id, day): a second timer run, the second tick of the hour, a repeated tap or two overlapping runs
--      find the day's row and stop; a failed scheduled day is not tried again by the timer (no loop).
--    · Every CHECK is the last line behind the function's own: a day from 2020, short texts with a character that is
--      not a space, a batch id of the characters Anthropic's ids have, a ready story with its text, facts an object of
--      at most 64 KB.
--    · No audit trigger: the rows are server-written bookkeeping, never edited by the owner (as 196's ai_reports), and
--      Activity's Undo must never reach them. Deleting the account deletes the stories; deleting a ledger row leaves the
--      story with no cost link.
--    · Ask AI's ask_database refuses every ai_ table (supabase/claude-src/chat-tools.ts); the database wall alone
--      (ai_run_read_query, 189) would allow the owner's own rows.
-- 2. Timers (pg_cron, UTC), both calling `claude` with 196's credential: x-claude-schedule-key =
--    HMAC-SHA256('claude-schedule-v1', PUSH_CRON_SECRET) as hex, computed inside the job from Vault (the secret itself
--    never travels; no secret in Vault → an empty header, which the function refuses).
--    · lascis-ai-day-story  '20 2-8 * * *': 02:20–08:20 UTC, i.e. 03:20–09:20 Oslo in winter and 04:20–10:20 in
--      summer. The function acts only when the Oslo hour is 04–10 and only for yesterday (Oslo), worked out by code: a
--      schedule request never names a day. A run before the phone has synced the day writes nothing.
--    · lascis-ai-report-check is scheduled again: 204's lines word for word, plus one more reason to run — a day story
--      is queued (for at most 27 hours: the function gives up at 26) or its push is owed.
-- 3. The notice kind `day_story_ready` ("Your day's story is ready", leading to that day's Diary): no link, no
--    service, the story's day as due_on; one per day (its dedupe key). Default channel In app (the owner's choice,
--    13.12.2026). The four lists change together (221's lists plus this kind): notifications_kind_check,
--    notifications_shape, notification_prefs_kind_check and notification_default_channel. 221's link-kind check is
--    carried forward unchanged, so this file holds every list the verify scripts compare with the registry
--    (src/features/notifications/notificationKinds.ts). It names no thing, so notification_subject is unchanged.
-- 4. notify_day_story(p_user, p_story): the producer `claude` calls for the owner's scheduled story once it is ready
--    and the push window is open, then asks push-send for { trigger: 'notifications' }. SECURITY INVOKER, service role
--    only, codes and ids only: it reads the row's status and day for that id AND that user, and writes nothing for a
--    story that is not ready or not the user's. No text of the story ever enters a notice.
--
-- Security (AGENTS.md → the warning; what an attacker controlling each input could do):
-- · A stolen browser session can read its own stories (the owner's own diary words, rewritten) and nothing else: it
--   can't write a row, can't read batch_id / claimed_at / push_due, can't call the producer. The assertion block at the
--   end refuses the deploy if any of that slipped.
-- · A leaked schedule header opens only `claude`'s schedule actions; the day is never taken from the request.
-- · The story's text is data to show as plain text, never a link and never read back by code.
--
-- Safe to re-run. Changes no existing row. No BEGIN/COMMIT: the deploy runs it as one transaction.

-- ─── 1. The stories ──────────────────────────────────────────────────────────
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

-- What the check timer's `where exists` and the check itself read. The unique key's index serves the Diary's read of
-- (user_id, day), newest first too (a backward scan), so no second index on it.
create index if not exists idx_ai_day_stories_queued on public.ai_day_stories (user_id, created_at) where status = 'queued';
create index if not exists idx_ai_day_stories_push on public.ai_day_stories (user_id, created_at) where push_due and pushed_at is null;

comment on table public.ai_day_stories is
  'Your day''s story: one row per account and Oslo day. Written only by the service role (the claude function); the owner reads the listed columns. batch_id, claimed_at and push_due are server-only.';
comment on column public.ai_day_stories.batch_id is 'Anthropic''s batch id: a link to an outside service. Server-only: the browser can neither write nor read it.';
comment on column public.ai_day_stories.facts is 'What the model was given, worked out by code, with the exact text it read (sent_text). Shown as Text sent.';
comment on column public.ai_day_stories.previous_content is 'The text a rewrite replaced (shown as Earlier version), so a rewrite loses nothing.';
comment on column public.ai_day_stories.push_due is 'A notice is owed for this finished story (the owner''s scheduled story only). Server-only. Written from 07:00 Oslo time, once.';
comment on column public.ai_day_stories.call_id is 'The ledger row of this story''s cost (ai_calls, mode batch).';

-- ─── 2. The timers ───────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('cron.job') is null then
    raise notice 'pg_cron is not installed here: lascis-ai-day-story and lascis-ai-report-check not scheduled';
    return;
  end if;
  if exists (select 1 from cron.job where jobname = 'lascis-ai-day-story') then
    perform cron.unschedule('lascis-ai-day-story');
  end if;
  perform cron.schedule('lascis-ai-day-story', '20 2-8 * * *', $cron$
    select net.http_post(
      url := 'https://hsaedwwqpcjizeozjbch.supabase.co/functions/v1/claude',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-claude-schedule-key', coalesce((select encode(extensions.hmac('claude-schedule-v1', decrypted_secret, 'sha256'), 'hex') from vault.decrypted_secrets where name = 'PUSH_CRON_SECRET'), '')
      ),
      body := jsonb_build_object('action', 'story_make')
    );
  $cron$);
  if exists (select 1 from cron.job where jobname = 'lascis-ai-report-check') then
    perform cron.unschedule('lascis-ai-report-check');
  end if;
  perform cron.schedule('lascis-ai-report-check', '*/15 * * * *', $cron$
    select net.http_post(
      url := 'https://hsaedwwqpcjizeozjbch.supabase.co/functions/v1/claude',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-claude-schedule-key', coalesce((select encode(extensions.hmac('claude-schedule-v1', decrypted_secret, 'sha256'), 'hex') from vault.decrypted_secrets where name = 'PUSH_CRON_SECRET'), '')
      ),
      body := jsonb_build_object('action', 'report_check')
    )
    where exists (select 1 from public.ai_reports r where r.status = 'queued')
       or exists (select 1 from public.ai_reports r where r.push_due and r.pushed_at is null)
       or exists (select 1 from public.ai_suggest_runs r where r.status = 'queued' and r.created_at > now() - interval '27 hours')
       or exists (select 1 from public.ai_eval_runs r where r.status = 'queued' and r.created_at > now() - interval '27 hours')
       or exists (select 1 from public.ai_day_stories r where (r.status = 'queued' and r.created_at > now() - interval '27 hours') or (r.push_due and r.pushed_at is null));
  $cron$);
end $$;

-- ─── 3. The notice kind day_story_ready (221's lists, plus one) ──────────────
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'shop_bought_draft', 'follow_new_title', 'follow_trailer', 'sign_in_expiring', 'sign_in_failed',
  'claude_key_expiring', 'claude_key_rejected', 'release_reminder', 'supplement_due', 'weekly_report_ready',
  'weekly_report_failed', 'ai_rolled_back', 'wish_period_start', 'morning_summary', 'weekly_digest',
  'season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival',
  'icloud_series_new', 'icloud_held', 'icloud_import_changed', 'day_story_ready'));
-- Unchanged from 221: carried forward so this file holds every list the registry is compared with.
alter table public.notifications drop constraint if exists notifications_link_kind_check;
alter table public.notifications add constraint notifications_link_kind_check check (link_kind in (
  'shop_item', 'media_follow_event', 'media_release_reminder', 'supplement_schedule', 'ai_report', 'wish_item',
  'media_title_event', 'icloud_import_series', 'icloud_import_calendar'));
alter table public.notifications drop constraint if exists notifications_shape;
-- coalesce: a CHECK passes on null, so a missing link or service must read as false, never as unknown.
alter table public.notifications add constraint notifications_shape check (coalesce(case kind
  when 'shop_bought_draft'    then link_kind = 'shop_item' and service is null and due_on is null
  when 'follow_new_title'     then link_kind = 'media_follow_event' and service is null and due_on is null
  when 'follow_trailer'       then link_kind = 'media_follow_event' and service is null and due_on is null
  when 'sign_in_expiring'     then link_kind is null and service = 'psn' and due_on is not null
  when 'sign_in_failed'       then link_kind is null and service in ('psn', 'trakt', 'strava', 'google', 'icloud', 'tmdb') and due_on is null
  when 'claude_key_expiring'  then link_kind is null and service = 'anthropic' and due_on is not null
  when 'claude_key_rejected'  then link_kind is null and service = 'anthropic' and due_on is null
  when 'release_reminder'     then link_kind = 'media_release_reminder' and service is null and due_on is not null
  when 'supplement_due'       then link_kind = 'supplement_schedule' and service is null and due_on is not null
  when 'weekly_report_ready'  then link_kind = 'ai_report' and service is null and due_on is not null
  when 'weekly_report_failed' then link_kind = 'ai_report' and service is null and due_on is not null
  when 'ai_rolled_back'       then link_kind is null and service is null and due_on is null
  when 'wish_period_start'    then link_kind = 'wish_item' and service is null and due_on is not null
  when 'morning_summary'      then link_kind is null and service is null and due_on is not null
  when 'weekly_digest'        then link_kind is null and service is null and due_on is not null
  when 'season_announced'     then link_kind = 'media_title_event' and service is null
  when 'season_premiere'      then link_kind = 'media_title_event' and service is null and due_on is not null
  when 'title_trailer'        then link_kind = 'media_title_event' and service is null and due_on is null
  when 'cinema_date'          then link_kind = 'media_title_event' and service is null and due_on is not null
  when 'streaming_arrival'    then link_kind = 'media_title_event' and service is null and due_on is null
  when 'icloud_series_new'    then link_kind in ('icloud_import_series', 'icloud_import_calendar') and service is null and due_on is null
  when 'icloud_held'          then (link_kind is null or link_kind = 'icloud_import_calendar') and service is null and due_on is null
  when 'icloud_import_changed' then (link_kind in ('icloud_import_calendar', 'icloud_import_series')
                                     or (link_kind is null and link_id is null and dedupe_key like 'icloud_import_changed:app_deletes:%'))
                                    and service is null and due_on is null
  when 'day_story_ready'      then link_kind is null and link_id is null and service is null and due_on is not null
  else false end, false));

alter table public.notification_prefs drop constraint if exists notification_prefs_kind_check;
alter table public.notification_prefs add constraint notification_prefs_kind_check check (kind in (
  'shop_bought_draft', 'follow_new_title', 'follow_trailer', 'sign_in_expiring', 'sign_in_failed',
  'claude_key_expiring', 'claude_key_rejected', 'release_reminder', 'supplement_due', 'weekly_report_ready',
  'weekly_report_failed', 'ai_rolled_back', 'wish_period_start',
  'season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival',
  'icloud_series_new', 'icloud_held', 'icloud_import_changed', 'day_story_ready'));

-- The code registry's defaults (src/features/notifications/notificationKinds.ts; verify-db-notification-center and
-- verify-db-icloud-import-notices compare them). day_story_ready: In app (owner, 13.12.2026: "In the app only
-- (Recommended)").
create or replace function public.notification_default_channel(p_kind text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_kind
    when 'shop_bought_draft'    then 'in_app'
    when 'follow_new_title'     then 'push_weekly'
    when 'follow_trailer'       then 'in_app'
    when 'sign_in_expiring'     then 'push_morning'
    when 'sign_in_failed'       then 'push_now'
    when 'claude_key_expiring'  then 'push_morning'
    when 'claude_key_rejected'  then 'push_now'
    when 'release_reminder'     then 'push_now'
    when 'supplement_due'       then 'push_now'
    when 'weekly_report_ready'  then 'push_now'
    when 'weekly_report_failed' then 'push_now'
    when 'ai_rolled_back'       then 'push_now'
    when 'wish_period_start'    then 'push_morning'
    when 'morning_summary'      then 'push_now'
    when 'weekly_digest'        then 'push_now'
    when 'season_announced'     then 'push_now'
    when 'season_premiere'      then 'push_now'
    when 'title_trailer'        then 'in_app'
    when 'cinema_date'          then 'push_now'
    when 'streaming_arrival'    then 'in_app'
    when 'icloud_series_new'    then 'push_now'
    when 'icloud_held'          then 'push_now'
    when 'icloud_import_changed' then 'in_app'
    when 'day_story_ready'      then 'in_app'
    else 'in_app' end
$$;
revoke all on function public.notification_default_channel(text) from public, anon;
grant execute on function public.notification_default_channel(text) to authenticated, service_role;

-- ─── 4. The producer ─────────────────────────────────────────────────────────
-- `claude` calls this for the owner's scheduled story once it is ready and the push window is open (217's
-- notify_weekly_report shape). Codes and ids only: the story's day from the row of that id AND that user; nothing for a
-- story that is not ready, not the user's, or not there. One notice per day: a later rewrite of the same day makes none.
create or replace function public.notify_day_story(p_user uuid, p_story uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_day date;
begin
  select s.day into v_day from public.ai_day_stories s
   where s.id = p_story and s.user_id = p_user and s.status = 'ready';
  if v_day is null then return null; end if;
  return public.notify_row(p_user, 'day_story_ready', null, null, null, v_day, 'day_story_ready:' || to_char(v_day, 'YYYY-MM-DD'));
end
$$;
revoke all on function public.notify_day_story(uuid, uuid) from public, anon, authenticated;
grant execute on function public.notify_day_story(uuid, uuid) to service_role;

select public.owner_lock_apply('public.ai_day_stories');

-- The deploy stops here, and keeps nothing, if the browser could write a story, read a server-only column or call the
-- producer, or if a signed-out caller reached any of it.
do $$
begin
  if has_table_privilege('authenticated', 'public.ai_day_stories', 'insert, update, delete, truncate, references, trigger')
     or has_any_column_privilege('authenticated', 'public.ai_day_stories', 'insert, update, references') then
    raise exception 'Migration 226 assertion failed: the browser can write ai_day_stories';
  end if;
  if has_column_privilege('authenticated', 'public.ai_day_stories', 'batch_id', 'select')
     or has_column_privilege('authenticated', 'public.ai_day_stories', 'claimed_at', 'select')
     or has_column_privilege('authenticated', 'public.ai_day_stories', 'push_due', 'select')
     or has_table_privilege('authenticated', 'public.ai_day_stories', 'select') then
    raise exception 'Migration 226 assertion failed: the browser can read a server-only column of ai_day_stories';
  end if;
  if has_table_privilege('anon', 'public.ai_day_stories', 'select, insert, update, delete, truncate, references, trigger')
     or has_any_column_privilege('anon', 'public.ai_day_stories', 'select, insert, update, references') then
    raise exception 'Migration 226 assertion failed: a signed-out caller reaches ai_day_stories';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ai_day_stories'
              and policyname <> 'app_owner_lock' and cmd <> 'SELECT') then
    raise exception 'Migration 226 assertion failed: ai_day_stories has a policy that lets someone write';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.ai_day_stories'::regclass)
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ai_day_stories' and policyname = 'app_owner_lock') then
    raise exception 'Migration 226 assertion failed: ai_day_stories has no row level security or no owner lock';
  end if;
  if has_function_privilege('authenticated', 'public.notify_day_story(uuid, uuid)', 'execute')
     or has_function_privilege('anon', 'public.notify_day_story(uuid, uuid)', 'execute') then
    raise exception 'Migration 226 assertion failed: the browser can call notify_day_story';
  end if;
end $$;
