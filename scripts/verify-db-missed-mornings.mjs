// Runs migration 258's scenarios (a morning the database missed is made up for; the timed jobs' log is kept short) on a
// throwaway Postgres built from EVERY migration (scripts/db-tests/every-migration.mjs on definer-path/base.sql): the
// catch-up runs three features' nightly jobs, so it is tested on the real ones. 258 runs twice, then
// scripts/db-tests/missed-mornings/scenarios.sql in one transaction that is rolled back. 260 (the jobs' minutes) runs twice
// too, and the jobs of every migration are counted per minute of a week: never more than three start together. 261 (the log
// small at once) runs on a log as long as the owner's was, and once while somebody else reads it.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-missed-mornings.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrationRunner } from './db-tests/every-migration.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const migDir = join(root, 'supabase/migrations')
const FILE = join(migDir, '258_missed_mornings.sql')
const APART = join(migDir, '260_jobs_apart.sql')
const SMALL = join(migDir, '261_job_log_small.sql')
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

/** Which jobs start in each minute of a week (Monday 00:00 first); a job for one day of the month counts on every day. */
function busiest(rows) {
  const has = (field, min, max) => {
    const on = new Set()
    for (const part of field.split(',')) {
      const [range, every] = part.split('/')
      const [from, to] = range === '*' ? [min, max] : range.split('-').map(Number)
      for (let v = from; v <= (to ?? (every ? max : from)); v += Number(every ?? 1)) on.add(v)
    }
    return on
  }
  const minutes = Array.from({ length: 7 * 1440 }, () => [])
  for (const [job, schedule] of rows) {
    const [m, h, , , dow] = schedule.trim().split(/\s+/)
    const ms = has(m, 0, 59), hs = has(h, 0, 23), ds = new Set([...has(dow, 0, 6)].map(d => (d + 6) % 7))
    for (const d of ds) for (const hour of hs) for (const min of ms) minutes[d * 1440 + hour * 60 + min].push(job)
  }
  return minutes.reduce((most, jobs) => (jobs.length > most.length ? jobs : most), [])
}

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
  step('260 second run', () => psql(a, ['--single-transaction', '-f', APART]))
  if (once !== jobs()) step('260 twice', () => { throw new Error('ERROR a second run changed the jobs') })
  // A job somebody switched off keeps its place: taken over, it would come back switched on.
  psql(a, ['-c', "update cron.job set schedule = '*/5 * * * *', active = false where jobname = 'lascis-icloud-calendar'"])
  step('260 with a job switched off', () => psql(a, ['--single-transaction', '-f', APART]))
  if (psql(a, ['-At', '-c', "select schedule || ' ' || active from cron.job where jobname = 'lascis-icloud-calendar'"]).trim() !== '*/5 * * * * false') step('260 switched off', () => { throw new Error('ERROR a job that was switched off runs again') })
  psql(a, ['-c', "update cron.job set schedule = '3-59/5 * * * *', active = true where jobname = 'lascis-icloud-calendar'"])
  const together = busiest(psql(a, ['-At', '-F', '|', '-c', 'select jobname, schedule from cron.job']).trim().split('\n').map(l => l.split('|')))
  if (together.length > 3) step('jobs per minute', () => { throw new Error(`ERROR ${together.length} jobs start in the same minute: ${together.join(', ')} (give a new one its own minute)`) })
  if (process.env.SHOW) console.log(`busiest minute: ${together.join(', ')}`)
  // The log as it was on 29.12.2026: 160 days, 62 664 rows (here every second one).
  const log = q => psql(a, ['-At', '-c', q]).trim()
  const fill = () => psql(a, ['-c', `truncate cron.job_run_details; insert into cron.job_run_details (jobid, runid, job_pid, database, username, command, status, return_message, start_time, end_time)
    select 1, g, 1, 'postgres', 'postgres', repeat('select net.http_post(url) ', 34), 'succeeded', '1 row', t, t + interval '1 second' from (select g, now() - interval '160 days' + g * interval '160 days' / 31332 as t from generate_series(1, 31332) g) x;
    insert into cron.job_run_details (jobid, runid, command, status, start_time) values (2, 40000, 'one that runs right now', 'running', now()); select setval(pg_get_serial_sequence('cron.job_run_details', 'runid'), 40001)`])
  const size = () => Number(log("select pg_total_relation_size('cron.job_run_details')")), newest = () => log("select md5(string_agg(t::text, ',' order by runid)) || count(*) from cron.job_run_details t where coalesce(end_time, start_time) >= now() - interval '6 days 23 hours'")
  fill(); const [was, days] = [size(), newest()]
  step('261 on a long log', () => psql(a, ['--single-transaction', '-f', SMALL]))
  if (size() > was / 15) step('261 size', () => { throw new Error(`ERROR the log is still ${size()} of ${was} bytes`) })
  if (newest() !== days || log('select count(*) from cron.job_run_details where start_time < now() - interval \'7 days 1 minute\'') !== '0') step('261 rows', () => { throw new Error('ERROR the last 7 days are not what they were') })
  if (log("select nextval(pg_get_serial_sequence('cron.job_run_details', 'runid')) > 40001") !== 't') step('261 numbers', () => { throw new Error('ERROR a run\'s number could come twice') })
  if (process.env.SHOW) console.log(`the log: ${Math.round(was / 1048576)} MB before, ${(size() / 1048576).toFixed(1)} MB after`)
  step('261 twice', () => { const before = newest(); psql(a, ['--single-transaction', '-f', SMALL]); if (newest() !== before) throw new Error('ERROR a second run changed the log') })
  // Somebody reads the log for longer than the deploy waits (lock_timeout): nothing is lost, the old rows go all the same.
  fill(); const week = newest()
  const reader = spawn('psql', [a, '-q', '-c', "begin; select count(*) from cron.job_run_details; select pg_sleep(3)"], { stdio: 'ignore' })
  for (let i = 0; i < 40 && log("select count(*) from pg_locks where relation = 'cron.job_run_details'::regclass and mode = 'AccessShareLock' and pid <> pg_backend_pid()") === '0'; i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
  step('261 while it is read', () => psql(a, ['-c', "set lock_timeout = '300ms'", '-f', SMALL]))
  if (newest() !== week || Number(log('select count(*) from cron.job_run_details')) > 1500) step('261 while it is read', () => { throw new Error('ERROR the log is not the last 7 days') })
  reader.kill()
  // A role that may empty the log but sees only its own rows: everybody else's must still be there.
  const role = `mm_role_${process.pid}`, block = readFileSync(SMALL, 'utf8').slice(readFileSync(SMALL, 'utf8').indexOf('do $$'))
  psql(a, ['-c', `truncate cron.job_run_details; insert into cron.job_run_details (jobid, runid, username, status, start_time, end_time) select 1, 50000 + g, case when g % 2 = 0 then '${role}' else 'someone else' end, 'succeeded', now() - g * interval '1 day', now() - g * interval '1 day' from generate_series(0, 19) g;
    create role ${role}; grant usage on schema cron to ${role}; grant select, insert, delete, truncate on cron.job_run_details to ${role}; grant execute on function public.cron_log_tidy() to ${role}; grant temporary on database "${a.split('/').pop()}" to ${role};
    alter table cron.job_run_details enable row level security; create policy own on cron.job_run_details using (username = '${role}')`])
  step('261 as a role that sees only its own rows', () => {
    try {
      psql(a, ['--single-transaction', '-c', `set local role ${role}`, '-c', block])
      if (log("select count(*) filter (where username = 'someone else') || '/' || count(*) filter (where username <> 'someone else') from cron.job_run_details") !== '10/4') throw new Error('ERROR rows of somebody else are gone: ' + log('select count(*) from cron.job_run_details'))
    } finally { psql(a, ['-c', `drop policy own on cron.job_run_details; alter table cron.job_run_details disable row level security; drop owned by ${role}; drop role ${role}`]) }
  })
  psql(a, ['-c', 'truncate cron.job_run_details'])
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
console.log(`verify-db-missed-mornings: static checks passed; 258, 260 and 261 ran twice after every migration and ${passed} scenarios passed`)
