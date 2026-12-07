// Runs migration 219's scenarios (Dev Request "daily fixes", owner, 07.12.2026): a done task's Done on date (the item
// screen re-dates tasks.completed_at — never in the future, for every writer; a re-dated tick moves no watch) and Skip
// this day on a missed day of a repeat (skipped with no slot; its Undo puts it back to Missed). Built on the live item
// chain as verify-db-media-tick builds it (135–193, 210, 211, the real 149 / 161 / 184, 216 twice), then 129's real
// close-time stamp (the base has a stand-in), then 219 twice, 211's and 216's own scenarios (linked-plans minus Y1,
// media-tick minus DT2), then
// scripts/db-tests/done-on/scenarios.sql.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-done-on.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const mig219 = mig('219_done_on_and_missed_skip.sql')
const fail = msg => { console.error(`verify-db-done-on: ${msg}`); process.exit(1) }

// Static: one transaction, nothing outside the database, no new table / column / grant beyond app_repeat_day's own,
// 129's stamp carried over (a later copy that lost a branch would re-date every close), 156's actions kept.
{
  const raw = readFileSync(mig219, 'utf8')
  const sql = raw.replace(/--.*$/gm, '')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/\bnet\.http_|vault\.|googleapis|icloud_enqueue|trakt_enqueue/i.test(sql)) problems.push('a call outside the database')
  if (/create table|drop table|drop column|add column/i.test(sql)) problems.push('a table or column created or dropped')
  if (/security definer/i.test(sql)) problems.push('a SECURITY DEFINER function (app_repeat_day stays INVOKER: row security applies)')
  const grants = [...sql.matchAll(/grant execute on function ([\w.]+\([^)]*\)) to (\w+)/g)].map(m => `${m[1]} → ${m[2]}`)
  if (grants.join() !== 'public.app_repeat_day(uuid, date, text, date) → authenticated') problems.push(`unexpected grants: ${grants.join('; ')}`)
  if (!/revoke all on function public\.app_repeat_day\(uuid, date, text, date\) from public, anon;/.test(sql)) problems.push('app_repeat_day must stay revoked from public and anon')
  // 129's body, kept word for word around the guard.
  const m129 = readFileSync(mig('129_tasks_closed_at.sql'), 'utf8').replace(/--.*$/gm, '')
  const norm = s => s.replace(/\s+/g, ' ').trim().toLowerCase()
  const was = norm(m129.slice(m129.search(/IF NEW\.status IN \('done', 'cancelled'\) THEN/), m129.search(/ELSE\s+NEW\.completed_at := NULL;/)))
  const is = norm(sql.slice(sql.search(/if new\.status in \('done', 'cancelled'\) then/), sql.search(/if new\.completed_at > now\(\) \+ interval '5 minutes'/)))
  if (!was || was !== is) problems.push('129\'s close-time stamp changed beyond the guard')
  if (!/if new\.completed_at > now\(\) \+ interval '5 minutes'\s+and \(tg_op = 'INSERT' or new\.completed_at is distinct from old\.completed_at\) then\s+if pg_trigger_depth\(\) > 1 then\s+new\.completed_at := now\(\);\s+else\s+raise exception/.test(sql)) problems.push('the future guard must check only a write that sets the close time, clamp a close another trigger derived (pg_trigger_depth() > 1) and refuse a direct one')
  // 156's done / remove / restore / split, carried over.
  const m156 = readFileSync(mig('156_repeat_days_as_tasks.sql'), 'utf8')
  const part = (s, a, b) => { const i = s.indexOf(a); return i < 0 ? null : s.slice(i, s.indexOf(b, i)).replace(/\s+/g, ' ') }
  for (const [a, b] of [["  if p_action = 'remove' then", "  if p_action = 'restore' then"], ["  if p_action = 'restore' then", "  if p_action = 'undo' then"],
    ["  if p_action = 'done' then\n    select d.task_id", '$$;']]) {
    if (part(raw, a, b) === null || part(raw, a, b) !== part(m156.slice(m156.indexOf('create or replace function public.app_repeat_day(')), a, b)) problems.push(`156's "${a.trim()}" part changed`)
  }
  if (problems.length) fail(`migration 219 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-done-on: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const section = (file, re, what) => {
  const m = readFileSync(mig(file), 'utf8').match(re)
  if (!m) throw new Error(`verify-db-done-on: no ${what} in ${file}`)
  return m[1] ?? m[0]
}
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL/.test(l)).slice(0, 6).join('\n')}`); throw e } }

// The live chain (verify-db-media-tick's), up to and with 216.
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
// 129's real stamp and trigger (the base has a stand-in that only fires on a status change), without its backfill.
const stamp129 = `drop trigger if exists trg_tasks_closed_at on public.tasks;
${section('129_tasks_closed_at.sql', /CREATE OR REPLACE FUNCTION public\.stamp_task_closed_at\(\)[\s\S]*?FOR EACH ROW EXECUTE FUNCTION public\.stamp_task_closed_at\(\);/, '129\'s stamp')}`

let code = 0
const name = `don_${process.pid}_${Date.now() % 100000}`
let passed = 0
let passed216 = 0
let passed211 = 0
const scratch = mkdtempSync(join(tmpdir(), 'done-on-'))
psql(url, ['-c', `create database ${name}`])
try {
  const a = withDb(url, name)
  step('base', () => { psql(a, ['-f', join(root, 'scripts/db-tests/one-item/base.sql')]); psql(a, ['-f', join(root, 'scripts/db-tests/repeat-days/base.sql')]) })
  step('skips', () => psql(a, ['-c', skips]))
  step('google tasks', () => psql(a, ['-c', googleTasks]))
  for (const f of ['141_training_task_links.sql', '142_training_session_one_model.sql', '135_calendar_outbox.sql', '144_delete_with_undo.sql',
    '147_schedule_block_calendar_series.sql', '148_google_today_and_series_start.sql', '150_undo_save.sql', '151_undo_save_fixes.sql',
    '155_one_item.sql', '156_repeat_days_as_tasks.sql']) step(f, () => psql(a, ['-f', mig(f)]))
  step('160 rule', () => psql(a, ['-c', ruleSection]))
  step('160 bookkeeping', () => psql(a, ['-c', bookkeeping160]))
  step('162 column', () => psql(a, ['-c', 'alter table public.tasks add column if not exists project_id uuid']))
  for (const f of ['163_football.sql', '165_football_category.sql', '166_training_moves_recheck.sql', '167_training_week_rules.sql',
    '168_football_favourite.sql', '169_training_and_stock_fixes.sql', '171_icloud_credentials.sql', '172_calendar_prefs.sql',
    '173_icloud_events.sql', '174_icloud_events_safety.sql', '175_icloud_switch.sql', '176_icloud_readback.sql', '177_icloud_every_event.sql',
    '178_icloud_games_area.sql']) step(f, () => psql(a, ['-f', mig(f)]))
  step('before 179', () => psql(a, ['-c', 'alter table public.hevy_workouts add column if not exists description text']))
  for (const f of ['179_icloud_workouts.sql', '180_task_labels.sql', '183_item_time_zones.sql', '186_item_places.sql',
    '193_item_calendar_fields.sql']) step(f, () => psql(a, ['-f', mig(f)]))
  step('task-links seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/task-links/seed.sql')]))
  step('210', () => psql(a, ['-f', mig('210_task_links.sql')]))
  step('211 seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/linked-plans/seed.sql')]))
  step('snapshot before 211', () => psql(a, ['-c', 'create table public.t_before211 as select id, status, title from public.tasks']))
  step('211', () => psql(a, ['-f', mig('211_linked_plans.sql')]))
  step('216 seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/media-tick/seed.sql')]))
  for (const f of ['184_trakt_sync_writer_check.sql', '149_media_watches.sql', '161_rewatch_from_watching.sql', '211_linked_plans.sql',
    '216_media_plan_watched.sql']) step(f, () => psql(a, ['-f', mig(f)]))
  step('129 stamp', () => psql(a, ['-c', stamp129]))
  step('219 first run', () => psql(a, ['-f', mig219]))
  step('219 second run', () => psql(a, ['-f', mig219]))
  const runScenarios = file => {
    const run = spawnSync('psql', [a, '-v', 'ON_ERROR_STOP=1', '-q', '-f', file], { encoding: 'utf8' })
    if (run.status !== 0) throw Object.assign(new Error('scenarios failed'), { stderr: run.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE/.test(l)).join('\n') })
    return (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
  }
  // 211's own scenarios after 219 (a book's reading, a game's play, a watch close their plans), all but Y1 — which 216
  // reverses, as verify-db-media-tick leaves it out.
  const lp = readFileSync(join(root, 'scripts/db-tests/linked-plans/scenarios.sql'), 'utf8')
  const y1From = lp.indexOf("select t_set(t_id('movie'), 'done');")
  const y1To = lp.indexOf("select t_set(t_id('movie'), 'open');")
  if (y1From < 0 || y1To < y1From) throw new Error('verify-db-done-on: linked-plans/scenarios.sql no longer has its Y1 where this runner leaves it out')
  const lpFile = join(scratch, 'linked-plans-after-219.sql')
  writeFileSync(lpFile, lp.slice(0, y1From) + lp.slice(lp.indexOf('\n', y1To) + 1))
  step('211 scenarios after 219', () => { passed211 = runScenarios(lpFile) })
  // 216's own scenarios after 219 (every derived close — watches, the Google pull, Undo — still writes; none is
  // refused), all but DT2: a direct write of a close three days ahead, which 219 refuses now (done-on's D2).
  const mt = readFileSync(join(root, 'scripts/db-tests/media-tick/scenarios.sql'), 'utf8')
  const dt2 = mt.match(/update public\.tasks set status = 'done', completed_at = now\(\) \+ interval '3 days' where id = mt_id\('dune'\);\n[\s\S]*?'DT2 [^\n]*\n/)
  if (!dt2) throw new Error('verify-db-done-on: media-tick/scenarios.sql no longer has its DT2 (a close ahead of now) where this runner leaves it out')
  const mtFile = join(scratch, 'media-tick-after-219.sql')
  writeFileSync(mtFile, mt.replace(dt2[0], ''))
  step('216 scenarios after 219', () => { passed216 = runScenarios(mtFile) })
  step('scenarios', () => { passed = runScenarios(join(root, 'scripts/db-tests/done-on/scenarios.sql')) })
} catch (e) {
  code = 1
  if (e.stderr) console.error(e.stderr.toString())
} finally {
  rmSync(scratch, { recursive: true, force: true })
  if (!process.env.KEEP_DB) try { psql(url, ['-c', `drop database if exists ${name}`]) } catch { /* best effort */ }
}
if (code) process.exit(code)
console.log(`verify-db-done-on: static checks passed; on the live item chain with 216 and 129's real stamp, 219 ran twice: ${passed} scenarios passed; 211's own ${passed211} and 216's own ${passed216} (all but DT2, a direct future close 219 refuses) still pass after 219`)
