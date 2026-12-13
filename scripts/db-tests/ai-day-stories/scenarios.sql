-- Migration 226 (your day's story): who may read and write ai_day_stories, what each CHECK refuses, one story per day,
-- the ledger link, the notice kind day_story_ready and its producer, and the two timers (what they send, and when the
-- check stays quiet). Setup and catalogue checks run as the superuser, stories are written as `service_role` (the
-- claude function) and read as `authenticated`. test.uid picks the account: 1 = the owner, 2 = a second allowed
-- account, 3 = signed in but not let in by the owner lock, 'none' = none.
-- :expected_key is what Node computes for HMAC-SHA256('claude-schedule-v1', 'test-cron-secret').
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
create or replace function public.t_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlstate;
end $$;
grant execute on function public.t_ok(boolean, text), public.t_err(text) to anon, authenticated, service_role;

-- ─── 1. What 226 made ────────────────────────────────────────────────────────
select public.t_ok((select c.relrowsecurity from pg_class c where c.oid = 'public.ai_day_stories'::regclass)
                   and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ai_day_stories' and policyname = 'app_owner_lock'),
  '226: row level security and the owner lock are on ai_day_stories');
select public.t_ok((select count(*) = 1 and bool_and(cmd = 'SELECT' and roles = '{authenticated}') from pg_policies
                     where schemaname = 'public' and tablename = 'ai_day_stories' and policyname <> 'app_owner_lock'),
  '226: ai_day_stories has one policy, and it only reads');
select public.t_ok(not has_table_privilege('authenticated', 'public.ai_day_stories', 'select')
                   and not has_table_privilege('authenticated', 'public.ai_day_stories', 'insert, update, delete, truncate, references, trigger')
                   and not has_any_column_privilege('authenticated', 'public.ai_day_stories', 'insert, update, references'),
  '226: the browser has no table-wide right on ai_day_stories and writes no column');
select public.t_ok((select array_agg(a.attname::text order by a.attname) from pg_attribute a
                     where a.attrelid = 'public.ai_day_stories'::regclass and a.attnum > 0 and not a.attisdropped
                       and has_column_privilege('authenticated', a.attrelid, a.attnum, 'select'))
                   = array['call_id', 'content', 'created_at', 'day', 'facts', 'failure', 'id', 'made_by', 'previous_content', 'previous_ready_at',
                           'pushed_at', 'ready_at', 'status', 'user_id'],
  '226: the browser reads exactly the plan''s column list: never batch_id, claimed_at or push_due');
select public.t_ok((select bool_and(not has_table_privilege('anon', 'public.ai_day_stories', p)) from unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p)
                   and not has_any_column_privilege('anon', 'public.ai_day_stories', 'select, insert, update, references'),
  '226: a signed-out caller has no right on ai_day_stories');
select public.t_ok(has_table_privilege('service_role', 'public.ai_day_stories', 'select') and has_table_privilege('service_role', 'public.ai_day_stories', 'insert')
                   and has_table_privilege('service_role', 'public.ai_day_stories', 'update') and has_table_privilege('service_role', 'public.ai_day_stories', 'delete'),
  '226: the service role reads and writes ai_day_stories');
select public.t_ok(not exists (select 1 from pg_trigger where tgrelid = 'public.ai_day_stories'::regclass and not tgisinternal),
  '226: no trigger on ai_day_stories (server-written bookkeeping: no audit, Undo never reaches it)');
select public.t_ok((select a.atthasdef from pg_attribute a where a.attrelid = 'public.ai_day_stories'::regclass and a.attname = 'user_id') = false,
  '226: user_id has no default (the function sets it from the account it verified)');
select public.t_ok(exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'ai_day_stories' and indexname = 'idx_ai_day_stories_queued' and indexdef like '%WHERE (status = ''queued''::text)%')
                   and exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'ai_day_stories' and indexname = 'idx_ai_day_stories_push' and indexdef like '%WHERE (push_due AND (pushed_at IS NULL))%')
                   and exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'ai_day_stories' and indexdef like '%UNIQUE%(user_id, day)%'),
  '226: the queued and push-owed partial indexes, and the unique (user_id, day) index');

-- ─── 2. The service role writes; every CHECK, with good and bad values ───────
select set_config('test.uid', 'none', false);
set role service_role;
insert into public.ai_day_stories (id, user_id, day, made_by, facts)
  values ('d5000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000001', '2026-12-12', 'schedule', '{"day":"2026-12-12"}');
select public.t_ok((select status = 'queued' and batch_id is null and content is null and previous_content is null and pushed_at is null
                           and claimed_at is null and not push_due
                     from public.ai_day_stories where id = 'd5000000-0000-4000-8000-000000000001'),
  '226: a new story is queued, with nothing yet');
select public.t_ok(public.t_err($q$insert into public.ai_day_stories (user_id, day, made_by) values ('00000000-0000-0000-0000-000000000001', '2026-12-12', 'schedule')$q$) = '23505'
                   and public.t_err($q$insert into public.ai_day_stories (user_id, day, made_by) values ('00000000-0000-0000-0000-000000000001', '2026-12-12', 'app')$q$) = '23505',
  '226: a second story of the same day is refused (23505), by the timer or the app: one row a day');
select public.t_ok(public.t_err($q$insert into public.ai_day_stories (id, user_id, day, made_by) values ('d5000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000002', '2026-12-12', 'app')$q$) is null,
  '226: another account''s story of the same day is its own row');
select public.t_ok(public.t_err($q$insert into public.ai_day_stories (user_id, day, made_by) values ('00000000-0000-0000-0000-000000000001', '2019-12-31', 'app')$q$) = '23514',
  '226: a day before 2020 is refused (23514)');
select public.t_ok(public.t_err($q$insert into public.ai_day_stories (user_id, day, made_by) values ('00000000-0000-0000-0000-000000000001', '2026-12-01', 'robot')$q$) = '23514'
                   and public.t_err($q$insert into public.ai_day_stories (user_id, day, made_by, status) values ('00000000-0000-0000-0000-000000000001', '2026-12-01', 'app', 'done')$q$) = '23514',
  '226: an unknown maker or status is refused');
select public.t_ok(public.t_err($q$insert into public.ai_day_stories (user_id, day, made_by, status) values ('00000000-0000-0000-0000-000000000001', '2026-12-01', 'app', 'ready')$q$) = '23514',
  '226: a ready story with no text is refused');
select public.t_ok(public.t_err($q$insert into public.ai_day_stories (user_id, day, made_by, status, failure) values ('00000000-0000-0000-0000-000000000001', '2026-12-01', 'schedule', 'skipped', 'Too little recorded for a story')$q$) is null,
  '226: a skipped day keeps its reason');
select public.t_ok(public.t_err($q$update public.ai_day_stories set content = '   ' where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23514'
                   and public.t_err($q$update public.ai_day_stories set content = E'\n\t \n' where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23514'
                   and public.t_err($q$update public.ai_day_stories set content = '' where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23514'
                   and public.t_err($q$update public.ai_day_stories set content = repeat('x', 4001) where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23514'
                   and public.t_err($q$update public.ai_day_stories set content = repeat(' ', 3999) || 'x' where id = 'd5000000-0000-4000-8000-000000000001'$q$) is null
                   and public.t_err($q$update public.ai_day_stories set content = repeat(' ', 4000) || 'x' where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23514',
  '226: a story of only spaces or line breaks, empty, or over 4000 characters (spaces count) is refused');
select public.t_ok(public.t_err($q$update public.ai_day_stories set previous_content = ' ' where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23514'
                   and public.t_err($q$update public.ai_day_stories set previous_content = repeat('x', 4001) where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23514'
                   and public.t_err($q$update public.ai_day_stories set failure = E' \n ' where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23514'
                   and public.t_err($q$update public.ai_day_stories set failure = repeat('x', 301) where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23514',
  '226: an earlier version or a reason that is blank or too long is refused');
select public.t_ok(public.t_err($q$update public.ai_day_stories set facts = '[]'::jsonb where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23514'
                   and public.t_err($q$update public.ai_day_stories set facts = jsonb_build_object('sent_text', repeat('y', 70000)) where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23514',
  '226: facts that are not an object, or over 64 KB, are refused');
select public.t_ok(public.t_err($q$update public.ai_day_stories set batch_id = 'msgbatch_01/../x' where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23514'
                   and public.t_err($q$update public.ai_day_stories set batch_id = 'msgbatch 01' where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23514'
                   and public.t_err($q$update public.ai_day_stories set batch_id = '' where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23514'
                   and public.t_err($q$update public.ai_day_stories set batch_id = repeat('a', 101) where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23514',
  '226: a batch id with a slash, a space or no character, or over 100, is refused');
select public.t_ok(public.t_err($q$update public.ai_day_stories set batch_id = 'msgbatch_01AbC-xyz', claimed_at = now() where id = 'd5000000-0000-4000-8000-000000000001'$q$) is null,
  '226: a batch id of the characters Anthropic uses is accepted');
select public.t_ok(public.t_err($q$update public.ai_day_stories set status = 'ready', content = 'Woke at 07:10.' || E'\n\n' || 'Worked at the office.', ready_at = now(), claimed_at = null where id = 'd5000000-0000-4000-8000-000000000001'$q$) is null,
  '226: a story becomes ready with its text (paragraphs kept)');
select public.t_ok(public.t_err($q$update public.ai_day_stories set previous_content = content, previous_ready_at = ready_at, content = 'Woke at 07:10 after a short night.', made_by = 'app', ready_at = now() where id = 'd5000000-0000-4000-8000-000000000001'$q$) is null,
  '226: a rewrite is written');
select public.t_ok((select previous_content = 'Woke at 07:10.' || E'\n\n' || 'Worked at the office.' and content = 'Woke at 07:10 after a short night.'
                           and previous_ready_at is not null and made_by = 'app' from public.ai_day_stories where id = 'd5000000-0000-4000-8000-000000000001'),
  '226: a rewrite keeps the earlier text in previous_content, and made_by names the current version''s maker');
reset role;

-- The ledger link: a row of ai_calls, and what happens when that row goes.
insert into public.ai_calls (id, user_id) values ('d5c00000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000001');
update public.ai_day_stories set call_id = 'd5c00000-0000-4000-8000-000000000001' where id = 'd5000000-0000-4000-8000-000000000001';
select public.t_ok(public.t_err($q$update public.ai_day_stories set call_id = 'cccccccc-0000-4000-8000-00000000dead' where id = 'd5000000-0000-4000-8000-000000000001'$q$) = '23503',
  '226: a story cannot point at a ledger row that does not exist');
delete from public.ai_calls where id = 'd5c00000-0000-4000-8000-000000000001';
select public.t_ok((select call_id is null and content is not null from public.ai_day_stories where id = 'd5000000-0000-4000-8000-000000000001'),
  '226: a deleted ledger row leaves the story, with no cost link');
update public.ai_day_stories set batch_id = 'msgbatch_secret', claimed_at = now(), push_due = true where id = 'd5000000-0000-4000-8000-000000000001';

-- ─── 3. The owner's browser, a second account, a locked-out account, no one ──
select set_config('test.uid', '', false);
set role authenticated;
select public.t_ok((select count(*) = 2 from (select id, user_id, day, made_by, status, failure, content, previous_content, previous_ready_at, facts, call_id,
                                                     created_at, ready_at, pushed_at from public.ai_day_stories) r),
  '226: the owner reads their own stories, by the listed columns');
select public.t_ok(public.t_err('select batch_id from public.ai_day_stories') = '42501' and public.t_err('select claimed_at from public.ai_day_stories') = '42501'
                   and public.t_err('select push_due from public.ai_day_stories') = '42501' and public.t_err('select * from public.ai_day_stories') = '42501',
  '226: the owner''s browser cannot read batch_id, claimed_at or push_due, not even through select *');
select public.t_ok(public.t_err($q$insert into public.ai_day_stories (user_id, day, made_by) values ('00000000-0000-0000-0000-000000000001', '2026-12-05', 'app')$q$) = '42501'
                   and public.t_err($q$update public.ai_day_stories set content = 'forged' where true$q$) = '42501'
                   and public.t_err($q$update public.ai_day_stories set previous_content = 'forged' where true$q$) = '42501'
                   and public.t_err($q$update public.ai_day_stories set batch_id = 'msgbatch_forged' where true$q$) = '42501'
                   and public.t_err($q$update public.ai_day_stories set push_due = true where true$q$) = '42501'
                   and public.t_err($q$delete from public.ai_day_stories where true$q$) = '42501',
  '226: the owner''s browser cannot add, change (not content, not the earlier text, not batch_id, not push_due) or delete a story');
select public.t_ok(public.t_err($q$select public.notify_day_story('00000000-0000-0000-0000-000000000001', 'd5000000-0000-4000-8000-000000000001')$q$) = '42501'
                   and public.t_err($q$select public.notify_row('00000000-0000-0000-0000-000000000001', 'day_story_ready', null, null, null, date '2026-12-12', 'day_story_ready:2026-12-12')$q$) = '42501',
  '226: the owner''s browser cannot call the producer or write a notice');
reset role;
select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
select public.t_ok((select count(*) from (select id from public.ai_day_stories) r) = 1
                   and not exists (select 1 from (select user_id from public.ai_day_stories) r where r.user_id <> '00000000-0000-0000-0000-000000000002'),
  '226: a second account sees only its own story, none of the owner''s');
reset role;
select set_config('test.uid', '00000000-0000-0000-0000-000000000003', false);
set role authenticated;
select public.t_ok((select count(*) from (select id from public.ai_day_stories) r) = 0, '226: an account the owner lock keeps out sees nothing');
reset role;
select set_config('test.uid', 'none', false);
set role anon;
select public.t_ok(public.t_err('select id from public.ai_day_stories') = '42501'
                   and public.t_err($q$select public.notify_day_story('00000000-0000-0000-0000-000000000001', 'd5000000-0000-4000-8000-000000000001')$q$) = '42501',
  '226: a signed-out caller is refused, and cannot call the producer');
reset role;

-- ─── 4. The notice kind and its producer ─────────────────────────────────────
select public.t_ok(public.notification_default_channel('day_story_ready') = 'in_app'
                   and public.notification_channel('00000000-0000-0000-0000-000000000001', 'day_story_ready') = 'in_app',
  '226: day_story_ready is In app by default (owner, 13.12.2026: "In the app only (Recommended)")');
select public.t_ok(public.notification_default_channel('weekly_report_ready') = 'push_now' and public.notification_default_channel('icloud_held') = 'push_now'
                   and public.notification_default_channel('icloud_import_changed') = 'in_app' and public.notification_default_channel('follow_new_title') = 'push_weekly',
  '226: the other kinds keep their defaults');
select set_config('test.uid', 'none', false);
set role service_role;
insert into public.ai_day_stories (id, user_id, day, made_by, status) values
  ('d5000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000001', '2026-12-10', 'schedule', 'queued'),
  ('d5000000-0000-4000-8000-000000000004', '00000000-0000-0000-0000-000000000001', '2026-12-09', 'schedule', 'failed'),
  ('d5000000-0000-4000-8000-000000000005', '00000000-0000-0000-0000-000000000001', '2026-12-08', 'schedule', 'skipped');
update public.ai_day_stories set status = 'ready', content = 'Ran in the morning.', ready_at = now() where id = 'd5000000-0000-4000-8000-000000000002';
select public.t_ok(public.notify_day_story('00000000-0000-0000-0000-000000000001', 'd5000000-0000-4000-8000-000000000003') is null
                   and public.notify_day_story('00000000-0000-0000-0000-000000000001', 'd5000000-0000-4000-8000-000000000004') is null
                   and public.notify_day_story('00000000-0000-0000-0000-000000000001', 'd5000000-0000-4000-8000-000000000005') is null
                   and not exists (select 1 from public.notifications where kind = 'day_story_ready'),
  '226: a queued, failed or skipped story makes no notice (a failure never nags)');
select public.t_ok(public.notify_day_story('00000000-0000-0000-0000-000000000001', 'd5000000-0000-4000-8000-000000000002') is null
                   and public.notify_day_story('00000000-0000-0000-0000-000000000002', 'd5000000-0000-4000-8000-000000000001') is null
                   and public.notify_day_story('00000000-0000-0000-0000-000000000001', 'cccccccc-0000-4000-8000-00000000dead') is null
                   and public.notify_day_story('00000000-0000-0000-0000-000000000001', null) is null
                   and not exists (select 1 from public.notifications where kind = 'day_story_ready'),
  '226: another account''s story id, a user that is not the story''s, an unknown or no id: no notice for anyone');
select public.t_ok(public.notify_day_story('00000000-0000-0000-0000-000000000001', 'd5000000-0000-4000-8000-000000000001') is not null,
  '226: a ready story makes its notice');
select public.t_ok((select count(*) = 1 and bool_and(kind = 'day_story_ready' and user_id = '00000000-0000-0000-0000-000000000001' and link_kind is null and link_id is null
                                                     and service is null and due_on = date '2026-12-12' and dedupe_key = 'day_story_ready:2026-12-12' and read_at is null)
                     from public.notifications where kind = 'day_story_ready'),
  '226: the notice carries codes only: the kind, the story''s day as due_on, no link, no service, one dedupe key per day');
select public.t_ok(public.notify_day_story('00000000-0000-0000-0000-000000000001', 'd5000000-0000-4000-8000-000000000001') is null
                   and (select count(*) = 1 from public.notifications where kind = 'day_story_ready'),
  '226: asked again for the same day: no second notice');
update public.ai_day_stories set previous_content = content, content = 'A third version.', ready_at = now() where id = 'd5000000-0000-4000-8000-000000000001';
select public.t_ok(public.notify_day_story('00000000-0000-0000-0000-000000000001', 'd5000000-0000-4000-8000-000000000001') is null
                   and (select count(*) = 1 from public.notifications where kind = 'day_story_ready'),
  '226: a rewrite of the same day makes no second notice');
update public.ai_day_stories set status = 'ready', content = 'Rested.', ready_at = now() where id = 'd5000000-0000-4000-8000-000000000003';
select public.t_ok(public.notify_day_story('00000000-0000-0000-0000-000000000001', 'd5000000-0000-4000-8000-000000000003') is not null,
  '226: another day''s ready story makes a notice');
select public.t_ok((select count(*) = 2 and count(distinct due_on) = 2 from public.notifications where kind = 'day_story_ready'),
  '226: each day has its own notice');
select public.t_ok(public.t_err($q$select public.notify_row('00000000-0000-0000-0000-000000000001', 'day_story_ready', 'ai_report', 'd5000000-0000-4000-8000-000000000001', null, date '2026-12-01', 'day_story_ready:x1')$q$) = '23514'
                   and public.t_err($q$select public.notify_row('00000000-0000-0000-0000-000000000001', 'day_story_ready', null, null, null, null, 'day_story_ready:x2')$q$) = '23514'
                   and public.t_err($q$select public.notify_row('00000000-0000-0000-0000-000000000001', 'day_story_ready', null, null, 'anthropic', date '2026-12-01', 'day_story_ready:x3')$q$) = '23514',
  '226: the shape refuses a day_story_ready notice with a link, without a day, or with a service');
select public.t_ok(public.t_err($q$select public.notify_row('00000000-0000-0000-0000-000000000001', 'icloud_held', null, null, null, null, 'icloud_held:app:21:2026-12-12')$q$) is null
                   and public.t_err($q$select public.notify_row('00000000-0000-0000-0000-000000000001', 'sign_in_failed', null, null, 'tmdb', null, 'sign_in_failed:tmdb:t')$q$) is null
                   and public.t_err($q$select public.notify_row('00000000-0000-0000-0000-000000000001', 'phishing', null, null, null, date '2026-12-01', 'phishing:1')$q$) = '23514',
  '226: the earlier kinds still pass (221''s lists carried forward); an unknown kind is refused');

-- The channel decides: In app is never claimed for a push; the owner's switch in Settings makes it one.
select public.t_ok(not exists (select 1 from public.notifications_claim('00000000-0000-0000-0000-000000000001', 'push_now', now()) c where c.kind = 'day_story_ready')
                   and not exists (select 1 from public.notifications_claim('00000000-0000-0000-0000-000000000001', 'push_morning', now()) c where c.kind = 'day_story_ready')
                   and (select bool_and(pushed_at is null) from public.notifications where kind = 'day_story_ready'),
  '226: by default no push claims the notice: it waits in the bell');
reset role;
select public.t_ok(public.t_err($q$insert into public.notification_prefs (user_id, kind, channel) values ('00000000-0000-0000-0000-000000000001', 'phishing', 'push_now')$q$) = '23514',
  '226: a setting for an unknown kind is refused');
insert into public.notification_prefs (user_id, kind, channel) values ('00000000-0000-0000-0000-000000000001', 'day_story_ready', 'push_now');
set role service_role;
select public.t_ok((select count(*) = 2 from public.notifications_claim('00000000-0000-0000-0000-000000000001', 'push_now', now()) c where c.kind = 'day_story_ready'),
  '226: switched to Now in Settings, the next push claims the notices (the setting row is accepted for the new kind)');
reset role;
select set_config('test.uid', '', false);
set role authenticated;
select public.t_ok((select count(*) = 2 from public.notifications where kind = 'day_story_ready')
                   and public.t_err($q$update public.notifications set read_at = now() where kind = 'day_story_ready'$q$) is null,
  '226: the owner reads the notices in the bell and archives them (read_at)');
reset role;
select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
select public.t_ok((select count(*) = 0 from public.notifications where kind = 'day_story_ready'), '226: another account sees none of the owner''s notices');
reset role;

-- ─── 5. The two timers ───────────────────────────────────────────────────────
select public.t_ok((select count(*) = 2 from cron.job where jobname in ('lascis-ai-day-story', 'lascis-ai-report-check'))
                   and (select count(*) = 1 from cron.job where jobname = 'lascis-ai-day-story')
                   and (select count(*) = 1 from cron.job where jobname = 'lascis-ai-report-check'),
  '226: both timers are scheduled, once each');
select public.t_ok((select schedule = '20 2-8 * * *' from cron.job where jobname = 'lascis-ai-day-story')
                   and (select schedule = '*/15 * * * *' from cron.job where jobname = 'lascis-ai-report-check'),
  '226: the story timer runs at :20 from 02:20 to 08:20 UTC (04:20–09:20 Oslo in winter, 04:20–10:20 in summer), the check every 15 minutes');
select public.t_ok((select command like '%functions/v1/claude%' and command like '%''story_make''%' and command like '%PUSH_CRON_SECRET%'
                           and command like '%vault.decrypted_secrets%' and command like '%extensions.hmac(''claude-schedule-v1'', decrypted_secret, ''sha256'')%'
                           and command not like '%test-cron-secret%' and command not like '%x-cron-secret%' and command not like '%''day''%'
                      from cron.job where jobname = 'lascis-ai-day-story'),
  '226: the story timer calls the claude function for story_make with the HMAC credential read from Vault inside the job, and names no day');
create or replace function public.t_run_timer(p_name text) returns void language plpgsql as $$
declare c text;
begin
  select command into c from cron.job where jobname = p_name;
  execute c;
end $$;
delete from net.sent;
select public.t_run_timer('lascis-ai-day-story');
select public.t_ok((select count(*) = 1 and bool_and(url = 'https://hsaedwwqpcjizeozjbch.supabase.co/functions/v1/claude' and body = '{"action": "story_make"}'::jsonb
                           and headers ->> 'x-claude-schedule-key' = :'expected_key' and headers ->> 'Content-Type' = 'application/json'
                           and not (headers::text like '%test-cron-secret%')) from net.sent),
  '226: the story timer sends HMAC-SHA256(claude-schedule-v1, the secret) as hex — the value Node computes — and only the action');
delete from net.sent;
update vault.decrypted_secrets set name = 'PUSH_CRON_SECRET_off' where name = 'PUSH_CRON_SECRET';
select public.t_run_timer('lascis-ai-day-story');
select public.t_ok((select count(*) = 1 and bool_and(headers ->> 'x-claude-schedule-key' = '') from net.sent),
  '226: with no PUSH_CRON_SECRET in Vault the header is empty, which the function refuses');
update vault.decrypted_secrets set name = 'PUSH_CRON_SECRET' where name = 'PUSH_CRON_SECRET_off';
delete from net.sent;

-- The check timer: quiet with nothing to do; each reason to run calls once with the same credential.
delete from public.ai_reports;
delete from public.ai_suggest_runs;
delete from public.ai_eval_runs;
delete from public.ai_day_stories;
select public.t_run_timer('lascis-ai-report-check');
select public.t_ok((select count(*) = 0 from net.sent), '226: with nothing queued and no push owed the check timer calls nothing');
insert into public.ai_day_stories (id, user_id, day, made_by) values ('d5000000-0000-4000-8000-000000000010', '00000000-0000-0000-0000-000000000001', '2026-12-12', 'schedule');
select public.t_run_timer('lascis-ai-report-check');
select public.t_ok((select count(*) = 1 and bool_and(body = '{"action": "report_check"}'::jsonb and headers ->> 'x-claude-schedule-key' = :'expected_key') from net.sent),
  '226: a queued day story makes the check timer call once, with the credential');
delete from net.sent;
update public.ai_day_stories set created_at = now() - interval '28 hours' where id = 'd5000000-0000-4000-8000-000000000010';
select public.t_run_timer('lascis-ai-report-check');
select public.t_ok((select count(*) = 0 from net.sent), '226: a story queued more than 27 hours ago no longer wakes the check (the function gives up at 26)');
update public.ai_day_stories set status = 'ready', content = 'x', push_due = true where id = 'd5000000-0000-4000-8000-000000000010';
select public.t_run_timer('lascis-ai-report-check');
select public.t_ok((select count(*) = 1 from net.sent), '226: a finished story whose notice is owed keeps the check timer calling (written from 07:00)');
delete from net.sent;
update public.ai_day_stories set pushed_at = now() where id = 'd5000000-0000-4000-8000-000000000010';
select public.t_run_timer('lascis-ai-report-check');
select public.t_ok((select count(*) = 0 from net.sent), '226: once the notice is stamped sent, the check timer is quiet again');
-- 204's reasons still wake it.
insert into public.ai_reports (user_id, week_start, status) values ('00000000-0000-0000-0000-000000000001', '2026-12-07', 'queued');
select public.t_run_timer('lascis-ai-report-check');
update public.ai_reports set status = 'ready', push_due = true;
select public.t_run_timer('lascis-ai-report-check');
delete from public.ai_reports;
insert into public.ai_suggest_runs (status) values ('queued');
select public.t_run_timer('lascis-ai-report-check');
delete from public.ai_suggest_runs;
insert into public.ai_eval_runs (status) values ('queued');
select public.t_run_timer('lascis-ai-report-check');
update public.ai_eval_runs set created_at = now() - interval '28 hours';
select public.t_run_timer('lascis-ai-report-check');
select public.t_ok((select count(*) = 4 from net.sent), '226: a queued weekly report, an owed report push, a queued suggestion batch and a queued self-test still wake it; a stale self-test does not');
delete from net.sent;

-- ─── 6. Deleting an account takes its stories ────────────────────────────────
insert into public.ai_day_stories (user_id, day, made_by) values ('00000000-0000-0000-0000-000000000003', '2026-12-12', 'schedule');
delete from auth.users where id = '00000000-0000-0000-0000-000000000003';
select public.t_ok(not exists (select 1 from public.ai_day_stories where user_id = '00000000-0000-0000-0000-000000000003'),
  '226: deleting an account deletes its stories');
