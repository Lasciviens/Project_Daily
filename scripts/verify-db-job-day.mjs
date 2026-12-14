// Runs migration 225's scenarios (the job day's question on tick — owner, 12.12.2026: "when I comple Job Power task(i
// dont know how you identify that task as my job?) it should ask me if I was home or office and 3d option is on leave
// (when choosed ask why -optional)"; "So just this one spesfic task should be like this not other work tasks. And lastly
// mark it skipped"): schedule_blocks.is_job (one per account for every writer, only a Work repeat, app_set_job),
// On leave and its reason in 222's details check, and a trip logging the job's day (app_work_trip). Built as
// verify-db-worklog builds it — the live item chain (135–193), task-links/seed.sql, 210, linked-plans/seed.sql, 211,
// 215, 222 — then 222's own scenarios with no job marked, then 225 twice, 222's scenarios' rule checks again and
// scripts/db-tests/job-day/scenarios.sql.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-job-day.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const mig210 = mig('210_task_links.sql')
const mig211 = mig('211_linked_plans.sql')
const mig215 = mig('215_item_details.sql')
const mig222 = mig('222_work_log.sql')
const mig225 = mig('225_job_day.sql')
const mig227 = mig('227_job_day_answer.sql')
const fail = msg => { console.error(`verify-db-job-day: ${msg}`); process.exit(1) }
const norm = s => s.replace(/\s+/g, ' ').trim()

// Static: one transaction, nothing outside the database, invoker rights, 222's rule and trip kept whole, the browser's
// copy of the new keys.
{
  const sql = readFileSync(mig225, 'utf8').replace(/--.*$/gm, '')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/\bnet\.http_|vault\.|googleapis|icloud_enqueue|google_tasks_outbox|item_occurrence/i.test(sql)) problems.push('a call or a queue outside the database, or 142\'s split')
  if (/create table|drop (table|column|function)/i.test(sql)) problems.push('a table made, or a drop')
  if ((sql.match(/alter table/gi) || []).length !== 1 || !/alter table public\.schedule_blocks add column if not exists is_job boolean not null default false;/.test(sql)) problems.push('a table change other than is_job')
  if (/security definer/i.test(sql)) problems.push('a SECURITY DEFINER function (225 acts with the caller\'s rights)')
  if (/create or replace function public\.app_save_item/.test(sql)) problems.push('a change of the item save')
  for (const f of sql.matchAll(/create or replace function (public\.\w+)\(([^)]*)\)/g)) {
    const args = f[2].split(',').map(a => a.trim().split(/\s+/).pop()).filter(Boolean).join(', ')
    if (!sql.includes(`revoke all on function ${f[1]}(${args})`)) problems.push(`no revoke for ${f[1]}(${args})`)
    if (f[1] !== 'public.schedule_blocks_one_job' && !sql.includes(`grant execute on function ${f[1]}(${args})`)) problems.push(`no grant for ${f[1]}(${args})`)
    const body = sql.slice(f.index, sql.indexOf('$$;', f.index))
    if (!/set search_path = ''/.test(body)) problems.push(`${f[1]} without search_path ''`)
  }
  // 222's rule, every line of it, is in 225's copy (only widened: where's list, Work's keys, the reason).
  const rule = s => s.slice(s.indexOf('create or replace function public.task_details_ok(p jsonb)'), s.indexOf('revoke all on function public.task_details_ok'))
  const widened = /^(and not \(\(p \? 'where'|when 'work' then|when '' then k in|and \(not p \? 'where' or)/
  const was = rule(readFileSync(mig222, 'utf8').replace(/--.*$/gm, '')).split('\n').map(norm).filter(l => l && !widened.test(l) && !/^and not exists \($/.test(l))
  const is = norm(rule(sql))
  for (const line of was) if (!is.includes(line)) problems.push(`222's rule lost "${line}"`)
  // 222's trip, line for line, except the job's lines.
  const trip = s => s.slice(s.indexOf('create or replace function public.app_work_trip('), s.indexOf('revoke all on function public.app_work_trip('))
  const tripNow = trip(sql).split('\n').map(norm)
  const jobLines = /v_job|^if v_task is null then$|^where b\.user_id = v_user and b\.category = 'work'$/
  for (const line of trip(readFileSync(mig222, 'utf8').replace(/--.*$/gm, '')).split('\n').map(norm)) {
    if (line && !jobLines.test(line) && !tripNow.includes(line)) problems.push(`222's app_work_trip lost "${line}"`)
  }
  if (!/b\.category = 'work' and \(v_job is null or b\.id = v_job\)/.test(sql) || !/if v_task is null and v_job is null then/.test(sql)) problems.push('the trip doesn\'t keep to the job when one is marked')
  // The browser's copy (items/categoryDetails.ts): the same Where list and the reason's limit.
  const ts = readFileSync(join(root, 'src/features/items/categoryDetails.ts'), 'utf8')
  const where = [...new Set([...sql.matchAll(/'"(home|office|leave)"'::jsonb/g)].map(m => m[1]))].sort().join(',')
  const tsWhere = [...(ts.match(/export const WORK_WHERE = \[([^\]]+)\]/)?.[1] ?? '').matchAll(/'([a-z]+)'/g)].map(m => m[1])
  const tsPlaces = [...(ts.match(/export const WORK_PLACES = \[([^\]]+)\]/)?.[1] ?? '').matchAll(/'([a-z]+)'/g)].map(m => m[1])
  const tsAll = [...new Set([...tsPlaces, ...tsWhere])].sort().join(',')
  if (where !== 'home,leave,office' || where !== tsAll) problems.push(`the Where lists differ: database ${where}, browser ${tsAll}`)
  if (!/task_details_text_ok\(p -> 'why', 100\)/.test(sql) || !/why: 100/.test(ts.match(/export const DETAIL_LIMITS = \{([^}]+)\}/)?.[1] ?? '')) problems.push('the reason\'s limit differs (100 in 225 and DETAIL_LIMITS.why)')
  if (!/\(p -> 'where'\) is not distinct from '"leave"'::jsonb and public\.task_details_text_ok\(p -> 'why'/.test(sql)) problems.push('a reason is taken without On leave')
  if (problems.length) fail(`migration 225 has ${problems.join('; ')}`)
}

// 227: one transaction, invoker rights, search_path '', a revoke and (but the trigger's) a grant for each function.
{
  const sql = readFileSync(mig227, 'utf8').replace(/--.*$/gm, '')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT')
  if (/security definer/i.test(sql)) problems.push('a SECURITY DEFINER function')
  if (/create table|alter table|drop (table|column|function)|\bnet\.http_|vault\./i.test(sql)) problems.push('a table change, a drop or an outside call')
  for (const f of sql.matchAll(/create or replace function (public\.\w+)\(([^)]*)\)/g)) {
    const args = f[2].split(',').map(x => x.trim().split(/\s+/)[1]).filter(Boolean).join(', ')
    if (!sql.includes(`revoke all on function ${f[1]}(${args})`)) problems.push(`no revoke for ${f[1]}(${args})`)
    if (f[1] !== 'public.task_leave_clears' && !sql.includes(`grant execute on function ${f[1]}(${args})`)) problems.push(`no grant for ${f[1]}(${args})`)
    if (!/set search_path = ''/.test(sql.slice(f.index, sql.indexOf('$$;', f.index)))) problems.push(`${f[1]} without search_path ''`)
  }
  if (problems.length) fail(`migration 227 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-job-day: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

// 129's real stamp and trigger (the base has a stand-in that only fires on a status change), as verify-db-done-on adds it.
const stamp129Of = () => `drop trigger if exists trg_tasks_closed_at on public.tasks;
${section('129_tasks_closed_at.sql', /CREATE OR REPLACE FUNCTION public\.stamp_task_closed_at\(\)[\s\S]*?FOR EACH ROW EXECUTE FUNCTION public\.stamp_task_closed_at\(\);/, '129\'s stamp')}`

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const section = (file, re, what) => {
  const m = readFileSync(mig(file), 'utf8').match(re)
  if (!m) throw new Error(`verify-db-job-day: no ${what} in ${file}`)
  return m[1] ?? m[0]
}
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL/.test(l)).slice(0, 6).join('\n')}`); throw e } }

// The live chain (verify-db-item-calendar-fields'), up to and with 193.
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

let code = 0
const name = `jd_${process.pid}_${Date.now() % 100000}`
let passed = 0
let passed222 = 0
let passed227 = 0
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
  step('seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/task-links/seed.sql')]))
  step('210', () => psql(a, ['-f', mig210]))
  step('211 seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/linked-plans/seed.sql')]))
  step('211', () => psql(a, ['-f', mig211]))
  step('215', () => psql(a, ['-f', mig215]))
  step('snapshot before 222', () => psql(a, ['-c', 'create table public.w_before222 as select id from public.tasks']))
  step('222 first run', () => psql(a, ['-f', mig222]))
  step('222 second run', () => psql(a, ['-f', mig222]))
  const scenarios = file => {
    const run = spawnSync('psql', [a, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(root, file)], { encoding: 'utf8' })
    if (run.status !== 0) throw Object.assign(new Error('scenarios failed'), { stderr: run.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE/.test(l)).join('\n') })
    return (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
  }
  // 222's own scenarios first: with no job marked they hold as before 225 (and they leave the owner's Job Power).
  step('222 scenarios', () => { passed222 = scenarios('scripts/db-tests/worklog/scenarios.sql') })
  step('225 first run', () => psql(a, ['-f', mig225]))
  step('225 second run', () => psql(a, ['-f', mig225]))
  step('225 scenarios', () => { passed = scenarios('scripts/db-tests/job-day/scenarios.sql') })
  // 227 on the live day rules: 129's real close stamp and 219's app_repeat_day (a past day's skip makes no slot).
  step('129 stamp', () => psql(a, ['-c', stamp129Of()]))
  step('219', () => psql(a, ['-f', mig('219_done_on_and_missed_skip.sql')]))
  // A day reopened before 227 with its On leave left on it (the bug): 227's cleanup takes it off.
  step('stale leave', () => psql(a, ['-c', "update public.tasks set details = '{\"where\":\"leave\",\"why\":\"Old\",\"in\":\"08:01\"}' where schedule_block_id = 'a2220000-0000-4000-8000-0000000000b1' and occurrence_date = (now() at time zone 'Europe/Oslo')::date - 7 and not (status = 'cancelled' and closed_reason is distinct from 'missed')"]))
  step('227 first run', () => psql(a, ['-f', mig227]))
  step('227 second run', () => psql(a, ['-f', mig227]))
  step('227 scenarios', () => { passed227 = scenarios('scripts/db-tests/job-day/answer.sql') })
} catch (e) {
  code = 1
  if (e.stderr) console.error(e.stderr.toString())
} finally {
  if (!process.env.KEEP_DB) try { psql(url, ['-c', `drop database if exists ${name}`]) } catch { /* best effort */ }
}
if (code) process.exit(code)
if (passed222 < 40 || passed < 35 || passed227 < 20) { console.error(`verify-db-job-day: only ${passed222} + ${passed} + ${passed227} scenarios reported ok`); process.exit(1) }
console.log(`verify-db-job-day: static checks passed; on the live item chain with 210, 211, 215 and 222, 222's ${passed222} scenarios held with no job, 225 ran twice and ${passed} scenarios passed; with 129's stamp and 219, 227 ran twice and ${passed227} scenarios passed`)
