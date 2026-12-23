// Runs migration 245's scenarios (health_metric_points: a metric's raw points whole, in one answer) on a throwaway
// Postgres: scripts/db-tests/one-item/base.sql (auth with a switchable caller, the owner lock), the real health_metrics
// (036, 041, 046's policy, 062's column) with the owner lock, the real 245 twice, made-up points, then
// scripts/db-tests/health-points/scenarios.sql: another account's rows never come back, anon and the service role
// can't call it, the bounds refuse. After that the function's answer, unpacked by the app's own code
// (health/api/metricPoints.ts), is compared field for field with the paged read's rows, and its plan with the index.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-health-points.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks.
import assert from 'node:assert'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
require('sucrase/register')
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const { unpackMetricPoints } = require(join(root, 'src/features/health/api/metricPoints.ts'))
const mig = f => join(root, 'supabase/migrations', f)
const mig245 = mig('245_health_metric_points.sql')

{
  const sql = readFileSync(mig245, 'utf8').replace(/--.*$/gm, '')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT')
  if (/\bexecute\s+(format|'|\w+\s*\|\|)/i.test(sql)) problems.push('dynamic SQL')
  if (/security definer/i.test(sql)) problems.push('SECURITY DEFINER')
  if (/\b(insert into|update public|delete from|create table|alter table)\b/i.test(sql)) problems.push('a write or a table change')
  if (!/revoke all on function public\.health_metric_points\(text\[\], date, date\) from public, anon, service_role;/.test(sql)) problems.push('no revoke')
  if (problems.length) { console.error(`verify-db-health-points: migration 245 has ${problems.join('; ')}`); process.exit(1) }
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-health-points: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const db = `t245_${process.pid}`
const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 512 * 1024 * 1024 })
const policy = readFileSync(mig('046_rls_initplan_optimization.sql'), 'utf8')
  .match(/DROP POLICY IF EXISTS "Users manage own health metrics"[\s\S]*?;\s*CREATE POLICY "Users manage own health metrics"[\s\S]*?;/)?.[0]
const family = readFileSync(mig('062_health_source_and_sleep_segments.sql'), 'utf8').match(/ALTER TABLE public\.health_metrics[\s\S]*?;/)?.[0]
if (!policy || !family) { console.error("verify-db-health-points: 046's policy or 062's column not found"); process.exit(1) }

psql(url, ['-c', `create database ${db}`])
let failed = null
try {
  const target = withDb(url, db)
  psql(target, ['-f', join(root, 'scripts/db-tests/one-item/base.sql')])
  psql(target, ['-f', mig('036_health_export.sql'), '-f', mig('041_health_metrics_point_grain.sql'), '-c', policy, '-c', family, '-c', "select public.owner_lock_apply('public.health_metrics')"])
  psql(target, ['-f', mig245, '-f', mig245, '-f', join(root, 'scripts/db-tests/health-points/seed.sql')])
  const run = spawnSync('psql', [target, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(root, 'scripts/db-tests/health-points/scenarios.sql')], { encoding: 'utf8' })
  const scenarios = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
  if (run.status !== 0) throw new Error(run.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE/.test(l)).join('\n') || run.stderr)

  // The rows: the function's answer unpacked = the paged read's rows (its columns, filters and order, as JSON the way
  // PostgREST writes it), grouped by metric as the app groups them.
  const asOwner = sql => psql(target, ['-At', '-c', 'set role authenticated', '-c', "set timezone = 'UTC'", '-c', sql]).trim()
  let compared = 0
  for (const [metrics, from, to] of [
    [['step_count'], '2026-03-02', '2026-06-29'], [['step_count', 'active_energy', 'odd', 'ties', 'never_seen'], '2026-05-30', '2026-06-06'],
    [['odd'], '2026-06-01', '2026-06-03'], [['ties'], '2026-06-05', '2026-06-05'], [['step_count'], '2020-01-01', '2020-02-01'],
    // Over both clock changes' kind of night: 29.03.2026.
    [['active_energy', 'step_count'], '2026-03-28', '2026-03-30'],
  ]) {
    const names = `'{${metrics.join(',')}}'`
    const rows = JSON.parse(asOwner(`select coalesce(json_agg(t), '[]') from (select id, metric_name, date, recorded_at, unit, source, value from public.health_metrics
      where metric_name = any (${names}) and date >= '${from}' and date <= '${to}' order by recorded_at, id) t`))
    const paged = Object.fromEntries(metrics.map(m => [m, rows.filter(r => r.metric_name === m)]))
    const whole = unpackMetricPoints(JSON.parse(asOwner(`select public.health_metric_points(${names}, '${from}', '${to}')`)), metrics, from)
    assert.deepStrictEqual(whole, paged, `${metrics} ${from}–${to}: the one answer differs from the paged read`)
    assert.deepStrictEqual(Object.keys(whole), metrics)
    compared += rows.length
  }
  assert.ok(compared > 9000, `only ${compared} rows compared`)

  // Its plan: every read of the table goes through (user_id, metric_name, date DESC, recorded_at).
  const plan = spawnSync('psql', [target, '-qAt', '-c', "load 'auto_explain'", '-c', 'set auto_explain.log_min_duration = 0', '-c', 'set auto_explain.log_nested_statements = on',
    '-c', 'set client_min_messages = log', '-c', 'set role authenticated', '-c', "select length(public.health_metric_points('{step_count}', '2026-05-01', '2026-06-30')::text)"], { encoding: 'utf8' }).stderr
  const indexed = plan.match(/health_metrics_user_id_metric_date_idx[^\n]*\n\s*Index Cond: \(\(user_id [^\n]*metric_name [^\n]*date >= [^\n]*date <= /g) ?? []
  assert.ok(indexed.length === 2 && !/Seq Scan on health_metrics/.test(plan), `the plan doesn't use the index:\n${plan}`)

  console.log(`verify-db-health-points: 245 (applied twice), ${scenarios} scenarios passed, ${compared} rows equal to the paged read's, the index used`)
} catch (e) {
  failed = e
  console.error(`verify-db-health-points: ${e.message?.slice(0, 4000)}`)
} finally {
  try { psql(url, ['-c', `drop database if exists ${db}`]) } catch { /* best effort */ }
}
if (failed) process.exit(1)
