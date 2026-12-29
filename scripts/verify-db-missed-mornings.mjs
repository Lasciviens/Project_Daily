// Runs migration 258's scenarios (a morning the database missed is made up for; the timed jobs' log is kept short) on a
// throwaway Postgres built from EVERY migration (scripts/db-tests/every-migration.mjs on definer-path/base.sql): the
// catch-up runs three features' nightly jobs, so it is tested on the real ones. 258 runs twice, then
// scripts/db-tests/missed-mornings/scenarios.sql in one transaction that is rolled back.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-missed-mornings.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrationRunner } from './db-tests/every-migration.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const migDir = join(root, 'supabase/migrations')
const FILE = join(migDir, '258_missed_mornings.sql')
const fail = msg => { console.error(`verify-db-missed-mornings: ${msg}`); process.exit(1) }

{
  const sql = readFileSync(FILE, 'utf8').replace(/--.*$/gm, '')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  // The same call as the morning's own job (068): only the condition is new.
  const call = s => s.match(/'(?:lascis-morning-push|lascis-morning-catch-up)', '[^']+', \$cron\$\s*(select net\.http_post\([\s\S]*?\n {2}\))/)?.[1]
  const own = call(readFileSync(join(migDir, '068_push_subscriptions.sql'), 'utf8').replace(/--.*$/gm, ''))
  if (!own || call(sql) !== own) problems.push('a call that is not the morning job\'s own')
  // One morning push a day is push-send's own rule: without it a second call would send a second push.
  const push = readFileSync(join(root, 'supabase/functions/push-send/index.ts'), 'utf8')
  if (!/if \(record === 'already'\) \{/.test(push)) problems.push('no guard in push-send against a second morning push')
  if (!/interval '14 days'/.test(sql)) problems.push('another age than 14 days for the log')
  if (problems.length) fail(`migration 258 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-missed-mornings: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 })
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL|FAIL/.test(l)).slice(0, 8).join('\n')}`); throw e } }
// pg_cron's log and pg_net's sender are stand-ins here: the log as pg_cron 1.6 makes it, a call as a row.
const STAND_INS = `create table if not exists cron.job_run_details (jobid bigint, runid bigserial primary key, job_pid integer, database text,
  username text, command text, status text, return_message text, start_time timestamptz, end_time timestamptz);`

let code = 0
let passed = 0
const name = `mm_${process.pid}_${Date.now() % 100000}`
const scratch = mkdtempSync(join(tmpdir(), 'missed-mornings-'))
psql(url, ['-c', `create database ${name}`])
try {
  const a = withDb(url, name)
  step('base', () => psql(a, ['-f', join(root, 'scripts/db-tests/definer-path/base.sql')]))
  step('stand-ins', () => psql(a, ['-c', STAND_INS]))
  migrationRunner({ migDir, scratch, psql, step })(a, 0, Infinity)
  const jobs = () => psql(a, ['-At', '-c', "select string_agg(jobname || ' ' || schedule || md5(command), ',' order by jobname) from cron.job"])
  const once = jobs()
  step('258 second run', () => psql(a, ['--single-transaction', '-f', FILE]))
  if (once !== jobs()) step('258 twice', () => { throw new Error('ERROR a second run changed the jobs') })
  step('scenarios', () => {
    const run = spawnSync('psql', [a, '-v', 'ON_ERROR_STOP=1', '-q'], { encoding: 'utf8', maxBuffer: 1 << 28, input: `begin;\n\\i ${join(root, 'scripts/db-tests/missed-mornings/scenarios.sql')}\nrollback;\n` })
    passed = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
    if (process.env.SHOW) console.log(run.stderr)
    if (run.status !== 0 || !passed) throw Object.assign(new Error('scenarios failed'), { stderr: run.stderr })
  })
} catch {
  code = 1
} finally {
  if (!process.env.KEEP_DB) try { psql(url, ['-c', `drop database if exists ${name}`]) } catch { /* best effort */ }
  rmSync(scratch, { recursive: true, force: true })
}
if (code) process.exit(code)
if (passed < 22) fail(`only ${passed} scenarios reported ok`)
console.log(`verify-db-missed-mornings: static checks passed; 258 ran twice after every migration and ${passed} scenarios passed`)
