// Runs migration 256's scenarios (a task that comes back some time after it was done; earlier items while a title is typed)
// on a throwaway Postgres built from EVERY migration (scripts/db-tests/every-migration.mjs on definer-path/base.sql): its
// trigger stands on the table every page, Google Tasks and Apple Calendar write, so it is tested on the real rules. 256 runs
// twice, then after-done/scenarios.sql (each statement its own transaction, as the app's writes are), then the day it comes
// back compared with the browser's copy (src/features/todo/afterDoneDay.ts) and the same tick twice at the same moment.
// Static first: one transaction, nothing dropped, the save is 220's word for word but for the lines that say 256.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-after-done.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { migrationRunner } from './db-tests/every-migration.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const migDir = join(root, 'supabase/migrations')
const MIG = '256_repeat_after_done.sql'
const read = f => readFileSync(join(migDir, f), 'utf8')
const fnOf = (text, head) => { const at = text.indexOf(head); return at < 0 ? '' : text.slice(at, text.indexOf('\n$$;', at)) }

{
  const text = read(MIG), sql = text.replace(/--.*$/gm, '')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/drop (table|column|function|policy)|truncate/i.test(sql)) problems.push('a dropped table, column, function or policy (it only adds)')
  if (/\bnet\.http_|vault\./i.test(sql)) problems.push('a call outside the database')
  if (/grant [^;]*\banon\b/i.test(sql)) problems.push('a grant to anon')
  const definers = [...sql.matchAll(/create or replace function public\.(\w+)\((?:(?!\$\$)[\s\S])*?security definer/gi)].map(m => m[1])
  if (definers.join() !== 'tasks_after_done_owner,tasks_google_list_owner') problems.push(`SECURITY DEFINER on ${definers} (only the two owner checks may read past row security)`)
  // The newest item save, copied: every line of 220's is still there, and every new one belongs to the field.
  const save = 'create or replace function public.app_save_item(p_item jsonb)'
  const now = fnOf(text, save).split('\n'), was = fnOf(read('220_icloud_import.sql'), save).split('\n')
  const gone = was.filter(l => !now.includes(l)), added = now.filter(l => !was.includes(l))
  const same = l => l.replace(/, 'afterDone', true\);$/, ');').replace(/, labels,$/, ', labels)').replace(/coalesce\(v_labels, '\{\}'\),$/, "coalesce(v_labels, '{}'))")
  if (!was[1] || gone.some(l => !added.some(a => same(a) === l))) problems.push(`app_save_item lost a line of 220's: ${gone.find(l => !added.some(a => same(a) === l))}`)
  const once = 'create or replace function public.app_save_item_once('
  const lost = fnOf(read('251_save_item_once.sql'), once).split('\n').filter(l => !fnOf(text, once).includes(l.trim()))
  if (lost.length) problems.push(`app_save_item_once lost a line of 251's: ${lost[0]}`)
  // A later copy of what 256 replaces keeps its lines.
  for (const f of readdirSync(migDir).filter(f => /^\d+_.*\.sql$/.test(f) && parseInt(f, 10) > 256)) {
    const later = read(f)
    if (later.includes(save) && !(later.includes("'repeatAfter'") && later.includes("'afterDone', true"))) problems.push(`${f} replaces app_save_item without 256's repeatAfter`)
    if (later.includes(once) && !later.includes("p_item -> 'details'")) problems.push(`${f} replaces app_save_item_once without 256's details`)
  }
  if (problems.length) { console.error(`verify-db-after-done: migration 256 has ${problems.join('; ')}`); process.exit(1) }
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-after-done: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

createRequire(import.meta.url)('sucrase/register')
const { backOnDay } = createRequire(import.meta.url)('../src/features/todo/afterDoneDay.ts')

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 })
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL|FAIL/.test(l)).slice(0, 6).join('\n')}`); throw e } }

let code = 0
let passed = 0
const name = `ad_${process.pid}_${Date.now() % 100000}`
const scratch = mkdtempSync(join(tmpdir(), 'after-done-'))
psql(url, ['-c', `create database ${name}`])
try {
  const a = withDb(url, name)
  step('base', () => psql(a, ['-f', join(root, 'scripts/db-tests/definer-path/base.sql')]))
  const applyMigrations = migrationRunner({ migDir, scratch, psql, step })
  applyMigrations(a, 0, 256)
  const shape = () => psql(a, ['-At', '-c', `select string_agg(x, E'\\n' order by x) from (
    select 'column ' || table_name || '.' || column_name || ' ' || data_type as x from information_schema.columns where table_schema = 'public'
    union all select 'trigger ' || pg_get_triggerdef(oid) from pg_trigger where not tgisinternal
    union all select 'constraint ' || conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace
    union all select 'index ' || indexdef from pg_indexes where schemaname = 'public'
    union all select 'function ' || pg_get_functiondef(oid) || coalesce(proacl::text, '') from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f') s`])
  const once = shape()
  step('256 second run', () => psql(a, ['--single-transaction', '-f', join(migDir, MIG)]))
  if (shape() !== once) step('256 twice', () => { throw new Error('ERROR a second run changed the catalogue') })
  applyMigrations(a, 257, Infinity)

  step('scenarios', () => {
    const run = spawnSync('psql', [a, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(root, 'scripts/db-tests/after-done/scenarios.sql')], { encoding: 'utf8', maxBuffer: 1 << 28 })
    passed = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
    if (run.status !== 0 || passed < 125) throw Object.assign(new Error('scenarios failed'), { stderr: run.stderr || `ERROR only ${passed} scenarios` })
  })

  // Every day of three years, one leap year among them, on a spread of intervals: the browser says the day the database makes.
  step('the day it comes back, browser and database', () => {
    const rows = psql(a, ['-At', '-F', ' ', '-c', `select d::date, n, u, public.after_done_day(d::date, n, u) from generate_series(date '2026-01-01', date '2028-12-31', interval '1 day') d,
      unnest(array[1, 2, 4, 11, 13, 99]) n, unnest(array['day', 'week', 'month']) u`]).trim().split('\n').map(l => l.split(' '))
    const off = rows.find(([d, n, u, back]) => backOnDay(d, { every: Number(n), unit: u }) !== back)
    if (rows.length !== 1096 * 18 || off) throw new Error(`ERROR ${off ? `${off.join(' ')}, the browser says ${backOnDay(off[0], { every: Number(off[1]), unit: off[2] })}` : `${rows.length} days`}`)
    passed++
  })

  // The same tick from two places at the same moment: the first holds its transaction open for a second.
  const call = sql => promisify(execFile)('psql', [a, '-v', 'ON_ERROR_STOP=1', '-qAt', '-c', sql], { encoding: 'utf8' }).then(r => r.stdout.trim())
  const owner = '00000000-0000-0000-0000-000000000001', id = '00000000-0000-4000-8000-00000000ee01'
  psql(a, ['-c', `insert into public.tasks (id, user_id, title, after_done_every, after_done_unit) values ('${id}', '${owner}', 'Ticked twice', 1, 'week')`])
  const tick = `set local role authenticated; update public.tasks set status = 'done' where id = '${id}'`
  const claim = `select set_config('request.jwt.claim.sub', '${owner}', true)`
  const first = call(`begin; ${claim}; ${tick}; select pg_sleep(1); commit;`)
  await new Promise(r => setTimeout(r, 300))
  await call(`begin; ${claim}; ${tick}; commit;`)
  await first
  const count = await call(`select count(*) from public.tasks where after_done_of = '${id}'`)
  if (count === '1') passed++
  else step('two ticks at the same moment', () => { throw new Error(`ERROR ${count} next ones`) })
} catch {
  code = 1
} finally {
  if (!process.env.KEEP_DB) try { psql(url, ['-c', `drop database if exists ${name}`]) } catch { /* best effort */ }
  rmSync(scratch, { recursive: true, force: true })
}
if (code) process.exit(code)
console.log(`verify-db-after-done: static checks passed; 256 ran twice after every migration and ${passed} scenarios passed`)
