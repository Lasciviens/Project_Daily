// Runs migration 254's scenarios (deadline warnings, important dates and their notices) on a throwaway Postgres built from
// EVERY migration (scripts/db-tests/every-migration.mjs on definer-path/base.sql): the warnings read tables of six older
// migrations and write through 212's notify_row, so they are tested on the real ones. 254 runs twice, then
// dates-deadlines/scenarios.sql in one transaction that is rolled back; then the app's own copies of the day rules
// (dateRules.ts, subscriptionRules.nextRenewalDay) are compared with the database's over a few thousand days.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-dates-deadlines.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrationRunner } from './db-tests/every-migration.mjs'

const require = createRequire(import.meta.url)
require('sucrase/register/ts')
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const migDir = join(root, 'supabase/migrations')
const read = f => readFileSync(join(root, f), 'utf8')
const mig254 = join(migDir, '254_dates_and_deadlines.sql')
const fail = msg => { console.error(`verify-db-dates-deadlines: ${msg}`); process.exit(1) }

// Static: one transaction, nothing dropped or deleted, no function with more rights than its caller, the notices' writers
// the server's alone, every list carried forward whole.
{
  const raw = readFileSync(mig254, 'utf8')
  const sql = raw.replace(/--.*$/gm, '')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/drop (table|column|function|policy)|truncate (table )?public|delete from/i.test(sql)) problems.push('a drop or a delete (a notice is archived, never deleted)')
  if (/security definer/i.test(sql)) problems.push('a SECURITY DEFINER function (none is needed)')
  if (/net\.http_|vault\./i.test(sql)) problems.push('a call outside the database')
  if (/alter table public\.notifications add column/i.test(sql)) problems.push('a new column on notifications (no free text, no URL)')
  for (const f of sql.matchAll(/create or replace function (public\.\w+)\(([^)]*)\)/g)) {
    const body = sql.slice(f.index, sql.indexOf('$$;', f.index))
    const args = f[2].replace(/\bp_\w+\s+/g, '').replace(/\s+default\s+[^,]+/g, '').replace(/\s+/g, ' ').trim()
    if (!/set search_path = ''/.test(body)) problems.push(`${f[1]} without search_path ''`)
    if (!sql.includes(`revoke all on function ${f[1]}(${args}) from public, anon`)) problems.push(`no revoke for ${f[1]}(${args})`)
    if (/^public\.(deadline|\w+_settle)/.test(f[1]) && !sql.includes(`revoke all on function ${f[1]}(${args}) from public, anon, authenticated;`)) problems.push(`${f[1]} is not closed to the browser`)
  }
  // Each function and list it makes again keeps every line of the one before it.
  const lines = (s, from, to) => { const i = s.indexOf(from); return i < 0 ? [] : s.slice(i, s.indexOf(to, i)).split('\n').map(l => l.trim()).filter(l => l && l !== 'end') }
  const prev = f => read(`supabase/migrations/${f}`).replace(/--.*$/gm, '')
  for (const [file, from, to] of [
    ['248_connection_watch.sql', 'notifications_shape check', 'else false'], ['248_connection_watch.sql', 'function public.notification_default_channel', "else 'in_app'"],
    ['221_icloud_import_notices.sql', 'function public.notification_subject', '$$;'], ['242_digital_release.sql', 'function public.notification_extra', '$$;'],
  ]) {
    const now = new Set(lines(sql, from, to)), before = lines(prev(file), from, to)
    const lost = before.filter(l => !now.has(l))
    if (before.length < 5 || lost.length) problems.push(`${from} lost lines of ${file}: ${JSON.stringify(lost)}`)
  }
  for (const list of ['notifications_kind_check', 'notifications_link_kind_check', 'notification_prefs_kind_check']) {
    const of = s => [...(s.match(new RegExp(`${list} check \\((?:kind|link_kind) in \\(([^)]*)\\)`))?.[1] ?? '').matchAll(/'(\w+)'/g)].map(m => m[1])
    const lost = of(prev('248_connection_watch.sql')).filter(k => !of(sql).includes(k))
    if (!of(sql).length || lost.length) problems.push(`${list} lost ${lost}`)
  }
  // A day someone else may write is checked before any arithmetic; the services' names are the Subscriptions page's.
  for (const col of ['i.return_by', 'w.due']) if (!sql.includes(`case when isfinite(${col}) then ${col} - v_today end`)) problems.push(`${col} is used before isfinite`)
  const known = [...(read('src/features/settings/subscriptionRules.ts').match(/KNOWN_SERVICES[^=]*= \[([\s\S]*?)\n\]/)?.[1] ?? '').matchAll(/key: '(\w+)', label: '([^']+)'/g)].map(m => `${m[1]}=${m[2]}`).sort()
  const named = [...(sql.match(/case lower\(btrim\(s\.service\)\)([\s\S]*?)else btrim/)?.[1] ?? '').matchAll(/when '(\w+)' then '([^']+)'/g)].map(m => `${m[1]}=${m[2]}`).sort()
  if (!known.length || known.join() !== named.join()) problems.push(`the services' names differ from the page's: ${named} vs ${known}`)
  // After the nightly notices, before the morning push (07:00 UTC) and the push timer's next quarter.
  if (!/cron\.schedule\('lascis-deadlines-daily', '42 5 \* \* \*'/.test(sql)) problems.push('the job is not at 05:42 UTC')
  if (problems.length) fail(`migration 254 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-dates-deadlines: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 })
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL|FAIL/.test(l)).slice(0, 6).join('\n')}`); throw e } }

let code = 0
let passed = 0
let compared = 0
const name = `dd_${process.pid}_${Date.now() % 100000}`
const scratch = mkdtempSync(join(tmpdir(), 'dates-deadlines-'))
psql(url, ['-c', `create database ${name}`])
try {
  const a = withDb(url, name)
  step('base', () => psql(a, ['-f', join(root, 'scripts/db-tests/definer-path/base.sql')]))
  const applyMigrations = migrationRunner({ migDir, scratch, psql, step })
  applyMigrations(a, 0, 254)
  const shape = () => psql(a, ['-At', '-c', `select (select count(*) from information_schema.columns where table_schema = 'public') || ' ' || (select count(*) from pg_trigger where not tgisinternal)
    || ' ' || (select count(*) from pg_policies) || ' ' || (select count(*) from pg_constraint) || ' ' || (select count(*) from pg_indexes) || ' ' || (select count(*) from cron.job)`])
  const once = shape()
  step('254 second run', () => psql(a, ['--single-transaction', '-f', mig254]))
  if (shape() !== once) step('254 twice', () => { throw new Error('ERROR a second run added something') })
  applyMigrations(a, 255, Infinity)
  step('scenarios', () => {
    const run = spawnSync('psql', [a, '-v', 'ON_ERROR_STOP=1', '-q'], { encoding: 'utf8', maxBuffer: 1 << 28, input: `begin;\n\\i ${join(root, 'scripts/db-tests/dates-deadlines/scenarios.sql')}\nrollback;\n` })
    passed = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
    if (run.status !== 0 || !passed) throw Object.assign(new Error('scenarios failed'), { stderr: run.stderr })
  })
  // The app's copies of the day rules say the same days.
  step('the app and the database', () => {
    const { nextDay } = require('../src/features/dates/dateRules')
    const { nextRenewalDay } = require('../src/features/settings/subscriptionRules')
    const days = "generate_series(date '2027-12-20', date '2028-03-05', interval '1 day') f"
    const rows = q => psql(a, ['-At', '-F', '|', '-c', q]).trim().split('\n').map(l => l.split('|'))
    for (const [m, d, from, next] of rows(`select x.m, x.d, f::date, public.important_date_next(x.m, x.d, f::date) from (values (2, 29), (2, 28), (3, 1), (12, 31), (1, 1)) x (m, d), ${days}`)) {
      const app = nextDay({ month: Number(m), day: Number(d) }, from)
      if (app !== next) throw new Error(`ERROR ${d}.${m} from ${from}: the app says ${app}, the database ${next}`)
      compared++
    }
    for (const [day, cycle, from, next] of rows(`select s.d, c.c, f::date, public.subscription_next_renewal(s.d, c.c, f::date)
      from (values (date '2027-08-31'), (date '2024-02-29'), (date '2027-12-24'), (date '2028-02-01'), (date '2026-01-01')) s (d), (values ('weekly'), ('monthly'), ('yearly'), ('once')) c (c), ${days}`)) {
      const app = nextRenewalDay(day, cycle, from) ?? ''
      if (app !== next) throw new Error(`ERROR ${cycle} from ${day} at ${from}: the app says ${app}, the database ${next}`)
      compared++
    }
  })
} catch {
  code = 1
} finally {
  if (!process.env.KEEP_DB) try { psql(url, ['-c', `drop database if exists ${name}`]) } catch { /* best effort */ }
  rmSync(scratch, { recursive: true, force: true })
}
if (code) process.exit(code)
console.log(`verify-db-dates-deadlines: static checks passed; 254 ran twice after every migration, ${passed} scenarios passed, ${compared} days the same in the app and the database`)
