// Runs the scenarios of migrations 252 (one word search: search_norm, search_fit) and 257 ("Search everything": app_search,
// search_cut) on a throwaway Postgres built from EVERY migration (scripts/db-tests/every-migration.mjs on
// definer-path/base.sql): the search reads fourteen features' tables, so it is tested on the real ones. Both run twice, then
// app-search/scenarios.sql in one transaction that is rolled back.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-app-search.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrationRunner } from './db-tests/every-migration.mjs'

const require = createRequire(import.meta.url)
require('sucrase/register')
const { searchWords } = require('../src/features/media/librarySearch.ts')
const { GROUP_LABEL } = require('../src/features/search/searchRules.ts')

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const migDir = join(root, 'supabase/migrations')
const FILES = ['252_search_words.sql', '257_app_search.sql'].map(f => join(migDir, f))
const fail = msg => { console.error(`verify-db-app-search: ${msg}`); process.exit(1) }

// Static: functions only, run as the caller, closed to everyone first, nothing written, no outside call; the kinds are the app's.
{
  const problems = []
  for (const file of FILES) {
    const sql = readFileSync(file, 'utf8').replace(/--.*$/gm, '')
    const name = file.split('/').pop()
    if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push(`${name}: a top-level BEGIN/COMMIT (the deploy runs it as one transaction)`)
    if (/\b(insert into|update public|delete from|create table|create trigger|create policy|alter table|drop )/i.test(sql)) problems.push(`${name}: something stored or changed (a search is kept nowhere)`)
    if (/security definer|\bnet\.http_|\bvault\.|\braise\b/i.test(sql)) problems.push(`${name}: a definer, an outside call, or a line in the log`)
    for (const [, fn, args] of sql.matchAll(/create or replace function (public\.\w+)\(([^)]*)\)/g)) {
      const types = args.split(',').map(a => a.trim().split(' ')[1]).join(', ')
      if (!sql.includes(`revoke all on function ${fn}(${types}) from public, anon`)) problems.push(`${fn}: not closed to everyone first`)
    }
  }
  const sql = readFileSync(FILES[1], 'utf8')
  const kinds = [...sql.matchAll(/select \d+, '(\w+)'/g)].map(m => m[1])
  if (kinds.join() !== Object.keys(GROUP_LABEL).join()) problems.push(`the kinds differ: SQL ${kinds.join()}, app ${Object.keys(GROUP_LABEL).join()}`)
  const worded = [...sql.matchAll(/^ {4}when '(\w+)' then \(select jsonb_build_object/gm)].map(m => m[1])
  if (worded.join() !== kinds.join()) problems.push(`a kind without its facts: ${kinds.filter(k => !worded.includes(k)).join()}`)
  if (problems.length) fail(problems.join('; '))
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-app-search: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 })
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL|FAIL/.test(l)).slice(0, 6).join('\n')}`); throw e } }
// What a second run could change: the functions and who may call them.
const CATALOGUE = "select string_agg(pg_get_functiondef(p.oid) || coalesce(p.proacl::text, ''), E'\\n' order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('search_norm', 'search_fit', 'search_cut', 'app_search')"

let code = 0
let passed = 0
const name = `as_${process.pid}_${Date.now() % 100000}`
const scratch = mkdtempSync(join(tmpdir(), 'app-search-'))
psql(url, ['-c', `create database ${name}`])
try {
  const a = withDb(url, name)
  step('base', () => psql(a, ['-f', join(root, 'scripts/db-tests/definer-path/base.sql')]))
  migrationRunner({ migDir, scratch, psql, step })(a, 0, Infinity)
  const once = psql(a, ['-At', '-c', CATALOGUE])
  for (const f of FILES) step(`${f.split('/').pop()} second run`, () => psql(a, ['--single-transaction', '-f', f]))
  if (once !== psql(a, ['-At', '-c', CATALOGUE])) { code = 1; console.error('verify-db-app-search: a second run changed the functions') }
  // The browser's own words of a search (librarySearch.ts) are the database's: names without the / a / an, which it leaves out.
  const NAMES = ['Blåbær & fløte', 'Amélie', 'Spider-Man: No Way Home', 'Don’t Look Up', 'Straße', '2001: Space Odyssey', 'IĞDIR ışık', 'Þór', 'WALL·E', 'Se7en', '¿Qué?', 'Œuvre', '50% off']
  for (const n of NAMES) {
    const db = psql(a, ['-At', '-v', `n=${n}`, '-c', `select public.search_norm($n$${n}$n$)`]).trim()
    if (db === searchWords(n).join(' ')) passed++
    else { code = 1; console.error(`FAIL  "${n}" is "${db}" in the database and "${searchWords(n).join(' ')}" in the browser`) }
  }
  step('scenarios', () => {
    const run = spawnSync('psql', [a, '-v', 'ON_ERROR_STOP=1', '-q'], { encoding: 'utf8', maxBuffer: 1 << 28, input: `begin;\n\\i ${join(root, 'scripts/db-tests/app-search/scenarios.sql')}\nrollback;\n` })
    passed += (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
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
if (passed < 80) fail(`only ${passed} scenarios reported ok`)
console.log(`verify-db-app-search: static checks passed; 252 and 257 ran twice after every migration and ${passed} scenarios passed`)
