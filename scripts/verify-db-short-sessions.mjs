// Runs migration 249's scenarios (a short version of a session: the workout done from it is its real routine's session,
// and is marked short) on a throwaway Postgres built from EVERY migration (scripts/db-tests/every-migration.mjs on
// definer-path/base.sql): 249 stands between Hevy's writers and 141/166/213's matching, so it is tested on the real
// ones. 249 runs twice, then short-sessions/scenarios.sql in one transaction that is rolled back.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-short-sessions.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrationRunner } from './db-tests/every-migration.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const migDir = join(root, 'supabase/migrations')
const mig249 = join(migDir, '249_short_sessions.sql')

// Static: one transaction, nothing dropped but the two triggers it makes again, the sends the server's alone.
{
  const sql = readFileSync(mig249, 'utf8').replace(/--.*$/gm, '')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/drop (table|column|function|policy)|truncate (table )?public|delete from|^update /im.test(sql)) problems.push('a drop, a delete or a change of rows (it only adds)')
  if (/security definer/i.test(sql)) problems.push('a SECURITY DEFINER function (none is needed)')
  const made = [...sql.matchAll(/create or replace function (public\.\w+)\(\)/g)].map(m => m[1])
  if (made.join() !== 'public.hevy_workout_short,public.hevy_routine_short') problems.push(`other functions than the two: ${made}`)
  if ((sql.match(/set search_path = ''/g) || []).length !== made.length) problems.push("a function without search_path ''")
  for (const f of made) if (!sql.includes(`revoke all on function ${f}() from public, anon, authenticated;`)) problems.push(`no revoke for ${f}`)
  if (!/revoke all on public\.training_short_sends from anon, authenticated;/.test(sql) || !/grant select on public\.training_short_sends to authenticated;/.test(sql)
    || /grant[^;]*(insert|update|delete)[^;]*on public\.training_short_sends to[^;]*(authenticated|anon)/i.test(sql)) problems.push('the browser may do more than read training_short_sends')
  if (!/select public\.owner_lock_apply\('public\.training_short_sends'\);/.test(sql)) problems.push('no owner lock on training_short_sends')
  // Every lookup is of the row's own account.
  if ((sql.match(/from public\.training_short_sends s/g) || []).length !== (sql.match(/s\.user_id = new\.user_id/g) || []).length) problems.push('a lookup that is not of the row\'s own account')
  if (problems.length) { console.error(`verify-db-short-sessions: migration 249 has ${problems.join('; ')}`); process.exit(1) }
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-short-sessions: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 })
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL|FAIL/.test(l)).slice(0, 6).join('\n')}`); throw e } }

let code = 0
let passed = 0
const name = `ss_${process.pid}_${Date.now() % 100000}`
const scratch = mkdtempSync(join(tmpdir(), 'short-sessions-'))
psql(url, ['-c', `create database ${name}`])
try {
  const a = withDb(url, name)
  step('base', () => psql(a, ['-f', join(root, 'scripts/db-tests/definer-path/base.sql')]))
  const applyMigrations = migrationRunner({ migDir, scratch, psql, step })
  applyMigrations(a, 0, 249)
  const shape = () => psql(a, ['-At', '-c', `select (select count(*) from information_schema.columns where table_schema = 'public') || ' ' || (select count(*) from pg_trigger where not tgisinternal)
    || ' ' || (select count(*) from pg_policies) || ' ' || (select count(*) from pg_constraint) || ' ' || (select count(*) from pg_indexes)`])
  const once = shape()
  step('249 second run', () => psql(a, ['--single-transaction', '-f', mig249]))
  if (shape() !== once) step('249 twice', () => { throw new Error('ERROR a second run added something') })
  applyMigrations(a, 250, Infinity)
  step('scenarios', () => {
    const run = spawnSync('psql', [a, '-v', 'ON_ERROR_STOP=1', '-q'], { encoding: 'utf8', maxBuffer: 1 << 28, input: `begin;\n\\i ${join(root, 'scripts/db-tests/short-sessions/scenarios.sql')}\nrollback;\n` })
    passed = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
    if (run.status !== 0 || !passed) throw Object.assign(new Error('scenarios failed'), { stderr: run.stderr })
  })
} catch {
  code = 1
} finally {
  if (!process.env.KEEP_DB) try { psql(url, ['-c', `drop database if exists ${name}`]) } catch { /* best effort */ }
  rmSync(scratch, { recursive: true, force: true })
}
if (code) process.exit(code)
console.log(`verify-db-short-sessions: static checks passed; 249 ran twice after every migration and ${passed} scenarios passed`)
