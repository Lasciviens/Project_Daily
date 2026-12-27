// Runs migration 251's scenarios (a new item saved once per key — a quick add kept on a device without a connection may
// be sent twice) on a throwaway Postgres: the live item chain as verify-db-icloud-import builds it, up to and with 220,
// then 251 twice (the catalogue must be the same after the re-run), then 252 and 256 (the newest app_save_item and
// app_save_item_once), then
// scripts/db-tests/save-item-once/scenarios.sql and, here, two sends at the same moment.
// Static checks first: one transaction, the owner lock, no audit trigger, the grants, the caller's own rights with an
// empty search path, and keys kept longer than a device keeps a tap (shared/outbox/rules.ts).
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-save-item-once.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const MIG = '251_save_item_once.sql'
const NEWEST_SAVE = '256_repeat_after_done.sql'
const fail = msg => { console.error(`verify-db-save-item-once: ${msg}`); process.exit(1) }

{
  const sql = readFileSync(mig(MIG), 'utf8').replace(/--.*$/gm, '')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/\bnet\.http_|vault\./i.test(sql)) problems.push('a call outside the database')
  if (!sql.includes("owner_lock_apply('public.item_save_keys')")) problems.push('no owner lock')
  if (/create trigger/i.test(sql)) problems.push('a trigger (an audited key would show in Activity, and Undo would let the item come back)')
  if (/grant [^;]*on public\.item_save_keys to [^;]*\banon\b/i.test(sql)) problems.push('a grant to anon')
  if (!/security invoker\s+set search_path = ''/.test(sql)) problems.push("app_save_item_once not run as its caller with search_path ''")
  const days = Number(sql.match(/interval '(\d+) days'/)?.[1])
  const kept = Number(readFileSync(join(root, 'src/shared/outbox/rules.ts'), 'utf8').match(/KEEP_MS = (\d+) \* 24 \* 60 \* 60_000/)?.[1])
  if (!(days > kept)) problems.push(`keys kept ${days} days, a device's taps ${kept}: a key must outlive its tap`)
  // The scenarios stand on the newest app_save_item(jsonb): a later copy moves this chain on.
  const later = readdirSync(join(root, 'supabase/migrations')).filter(f => /^\d+_.*\.sql$/.test(f) && f > NEWEST_SAVE
    && /create or replace function public\.app_save_item\(p_item jsonb\)/.test(readFileSync(mig(f), 'utf8')))
  if (later.length) problems.push(`scenarios that miss the newest app_save_item (${later.join(', ')}): add it to the chain here`)
  if (problems.length) fail(`migration 251 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-save-item-once: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const section = (file, re, what) => {
  const m = readFileSync(mig(file), 'utf8').match(re)
  if (!m) throw new Error(`verify-db-save-item-once: no ${what} in ${file}`)
  return m[1] ?? m[0]
}
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL/.test(l)).slice(0, 8).join('\n')}`); throw e } }

const skips = `${section('112_training_skips.sql', /CREATE TABLE IF NOT EXISTS public\.training_skips[\s\S]*?\n\);/, 'training_skips')}
alter table public.training_skips enable row level security;
create policy own on public.training_skips for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.training_skips to authenticated;`
const ruleSection = section('160_supplement_schedules.sql', /-- <repeat-rule>\n([\s\S]*?)-- <\/repeat-rule>/, '<repeat-rule> section')
const googleTasks = [
  section('071_google_tasks_integration.sql', /CREATE OR REPLACE FUNCTION public\.google_task_status_bucket\(p_status TEXT\)[\s\S]*?\n\$\$;/, 'google_task_status_bucket'),
  section('071_google_tasks_integration.sql', /CREATE OR REPLACE FUNCTION public\.stamp_google_local_edit\(\)[\s\S]*?\n\$\$;/, 'stamp_google_local_edit'),
  section('140_security_fixes.sql', /CREATE OR REPLACE FUNCTION public\.enqueue_google_tasks_outbox\(\)[\s\S]*?\n\$function\$;/, 'enqueue_google_tasks_outbox'),
  `create or replace function public.effective_user_id(p_user_id uuid) returns uuid language sql stable as $$
  select case when auth.role() = 'service_role' then p_user_id else auth.uid() end
$$;`,
].join('\n')
const bookkeeping160 = section('160_supplement_schedules.sql', /create or replace function public\.app_undo_bookkeeping\(p_table text\)[\s\S]*?\n\$\$;/, 'app_undo_bookkeeping')

// What a re-run could change: columns, policies, constraints, indexes and grants of the table, the function and its grants.
const CATALOGUE = `select string_agg(x, E'\\n' order by x) from (
  select 'column ' || column_name || ' ' || data_type || ' ' || coalesce(column_default, '') || ' ' || is_nullable x from information_schema.columns where table_name = 'item_save_keys'
  union all select 'policy ' || policyname || ' ' || cmd || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '') from pg_policies where tablename = 'item_save_keys'
  union all select 'constraint ' || conname || ' ' || pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.item_save_keys'::regclass
  union all select 'index ' || indexrelid::regclass::text from pg_index where indrelid = 'public.item_save_keys'::regclass
  union all select 'grant ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_name = 'item_save_keys'
  union all select 'function ' || pg_get_functiondef(oid) || coalesce(proacl::text, '') from pg_proc where proname = 'app_save_item_once'
) s`

let failed = false
let passed = 0
const name = `sio_${process.pid}_${Date.now() % 100000}`
psql(url, ['-c', `create database ${name}`])
try {
  const a = withDb(url, name)
  step('base', () => { psql(a, ['-f', join(root, 'scripts/db-tests/one-item/base.sql')]); psql(a, ['-f', join(root, 'scripts/db-tests/repeat-days/base.sql')]) })
  step('skips', () => psql(a, ['-c', skips]))
  step('google tasks', () => psql(a, ['-c', googleTasks]))
  const run = files => { for (const f of files) step(f, () => psql(a, ['-1', '-f', mig(f)])) }
  run(['141_training_task_links.sql', '142_training_session_one_model.sql', '135_calendar_outbox.sql', '144_delete_with_undo.sql',
    '147_schedule_block_calendar_series.sql', '148_google_today_and_series_start.sql', '150_undo_save.sql', '151_undo_save_fixes.sql',
    '155_one_item.sql', '156_repeat_days_as_tasks.sql'])
  step('160 rule', () => psql(a, ['-c', ruleSection]))
  step('160 bookkeeping', () => psql(a, ['-c', bookkeeping160]))
  step('162 column', () => psql(a, ['-c', 'alter table public.tasks add column if not exists project_id uuid']))
  run(['163_football.sql', '165_football_category.sql', '166_training_moves_recheck.sql', '167_training_week_rules.sql',
    '168_football_favourite.sql', '169_training_and_stock_fixes.sql', '171_icloud_credentials.sql', '172_calendar_prefs.sql',
    '173_icloud_events.sql', '174_icloud_events_safety.sql', '175_icloud_switch.sql', '176_icloud_readback.sql', '177_icloud_every_event.sql',
    '178_icloud_games_area.sql'])
  step('before 179', () => psql(a, ['-c', 'alter table public.hevy_workouts add column if not exists description text']))
  run(['179_icloud_workouts.sql', '180_task_labels.sql', '183_item_time_zones.sql', '186_item_places.sql', '193_item_calendar_fields.sql', '208_google_calendar_off.sql'])
  step('task-links seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/task-links/seed.sql')]))
  run(['210_task_links.sql'])
  step('linked-plans seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/linked-plans/seed.sql')]))
  run(['211_linked_plans.sql', '215_item_details.sql'])
  step('icloud-import seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/icloud-import/seed.sql')]))
  run(['220_icloud_import.sql', MIG])
  const once = psql(a, ['-At', '-c', CATALOGUE])
  run([MIG])
  if (once !== psql(a, ['-At', '-c', CATALOGUE])) { failed = true; console.error('verify-db-save-item-once: 251 run again changed the catalogue') }
  run(['252_search_words.sql', NEWEST_SAVE])

  // Each passing scenario prints a NOTICE ("ok  …") on stderr; a failing one raises.
  const s = spawnSync('psql', [a, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(root, 'scripts/db-tests/save-item-once/scenarios.sql')], { encoding: 'utf8' })
  passed = (s.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
  if (s.status !== 0) { failed = true; console.error(s.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE/.test(l)).join('\n') || s.stderr) }

  // Two sends at the same moment: the first holds its transaction open for a second, then commits — or gives up.
  const call = (sql) => promisify(execFile)('psql', [a, '-v', 'ON_ERROR_STOP=1', '-qAt', '-c', sql], { encoding: 'utf8' }).then(r => r.stdout.trim())
  const save = (key, title) => `select public.app_save_item_once('${key}', public.t_item('{"title":"${title}"}')) ->> 'taskId'`
  for (const [end, key, title, what] of [
    ['commit', '00000000-0000-4000-8000-0000000000d1', 'At once', 'two sends at the same moment: one item, the same answer'],
    ['rollback', '00000000-0000-4000-8000-0000000000d2', 'Given up', 'the first of two sends fails: the second makes the item'],
  ]) {
    const first = call(`begin; set local role authenticated; ${save(key, title)}; select pg_sleep(1.2); ${end};`)
    await new Promise(r => setTimeout(r, 400))
    const at = Date.now()
    const second = await call(`set role authenticated; ${save(key, title)};`)
    const waited = Date.now() - at
    const one = await first
    const count = await call(`select public.t_count('${title}')`)
    if (count === '1' && waited > 400 && second && (second === one) === (end === 'commit')) passed++
    else { failed = true; console.error(`FAIL  ${what} (${count} items, answers ${one} / ${second}, waited ${waited} ms)`) }
  }
} catch (e) {
  failed = true
  if (e.stderr) console.error(e.stderr.toString())
  else console.error(e.message)
} finally {
  try { psql(url, ['-c', `drop database if exists ${name}`]) } catch { /* best effort */ }
}
if (failed) process.exit(1)
if (passed < 35) fail(`only ${passed} scenarios reported ok`)
console.log(`verify-db-save-item-once: static checks passed; on the live item chain (135–256) 251 ran twice (catalogue unchanged) and ${passed} scenarios passed`)
