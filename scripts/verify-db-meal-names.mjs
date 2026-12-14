// Runs migration 229's scenarios (Diary v2: meal_names — read by the owner, written only through the owner's rename
// meal_name_set and the night's meal_names_put_ai, which never writes over the owner's name — and
// ai_day_stories.placements) on a throwaway Postgres: scripts/db-tests/one-item/base.sql (auth with a switchable
// caller, the owner lock), this folder's base.sql (226's ai_day_stories, verbatim), then the real 229 twice (the
// catalogue must be the same after the re-run) and scripts/db-tests/meal-names/scenarios.sql.
// Static checks first: one transaction, the owner lock, the grants, the functions' search_path, 229's sitting pattern
// equal to mealSittings.ts's SITTING_KEY, and base.sql's copy of 226 still 226's own text.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-meal-names.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL (a laptop without Postgres)
// it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const migFile = mig('229_meal_names.sql')
const baseFile = join(root, 'scripts/db-tests/meal-names/base.sql')
const fail = msg => { console.error(`verify-db-meal-names: ${msg}`); process.exit(1) }

// ── Static ──────────────────────────────────────────────────────────────────
const raw = readFileSync(migFile, 'utf8')
const sql = raw.replace(/--.*$/gm, '')
{
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/\bnet\.http_|vault\./i.test(sql)) problems.push('a call outside the database')
  if (!sql.includes("owner_lock_apply('public.meal_names')")) problems.push('no owner lock')
  if (/grant [^;]*on (table )?public\.meal_names to [^;]*\b(anon|authenticated)\b/i.test(sql.replace(/grant select on public\.meal_names to authenticated;/, ''))) problems.push('a write grant on meal_names to the browser')
  if (/grant execute on function public\.meal_names_put_ai[^;]*\b(anon|authenticated)\b/i.test(sql)) problems.push('the AI\'s writer granted to the browser')
  const fns = [...sql.matchAll(/create or replace function public\.(\w+)\([^)]*\)[\s\S]*?\$\$;/g)]
  for (const f of fns) if (!/set search_path = ''/.test(f[0])) problems.push(`${f[1]} without search_path ''`)
  if (fns.length !== 2) problems.push(`${fns.length} functions, not the two this file makes`)
  if (/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(raw)) problems.push('an invisible character in the file (write them as \\u escapes)')
  if (problems.length) fail(`migration 229 has ${problems.join('; ')}`)
}
// The sitting key is one pattern: the app's (mealSittings.ts SITTING_KEY) and every copy in 229.
{
  const ts = readFileSync(join(root, 'src/features/daily/mealSittings.ts'), 'utf8')
  const app = ts.match(/export const SITTING_KEY = \/(.+)\/$/m)?.[1]
  const copies = [...raw.matchAll(/'(\^food:[^']+\$)'/g)].map(m => m[1])
  if (!app) fail('mealSittings.ts has no SITTING_KEY')
  if (copies.length !== 3 || copies.some(c => c !== app)) fail(`229's sitting patterns (${copies.join(' · ')}) differ from mealSittings.ts's SITTING_KEY (${app}) — change them together`)
}
// base.sql's ai_day_stories is 226's own text.
{
  const real = readFileSync(mig('226_ai_day_stories.sql'), 'utf8')
  const copy = readFileSync(baseFile, 'utf8')
  const start = real.indexOf('create table if not exists public.ai_day_stories')
  const end = real.indexOf("-- What the check timer's `where exists`")
  if (start < 0 || end < 0 || !copy.includes(real.slice(start, end))) fail('scripts/db-tests/meal-names/base.sql no longer holds 226\'s ai_day_stories word for word')
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-meal-names: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const db = `t229_${process.pid}`
const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
// What a re-run could change: policies, triggers, constraints, indexes, grants and the functions.
const CATALOGUE = `select string_agg(x, E'\\n' order by x) from (
  select 'policy ' || tablename || ' ' || policyname || ' ' || cmd || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '') x from pg_policies where tablename in ('meal_names', 'ai_day_stories')
  union all select 'trigger ' || tgname || ' ' || pg_get_triggerdef(oid) from pg_trigger where tgrelid = 'public.meal_names'::regclass and not tgisinternal
  union all select 'constraint ' || conname || ' ' || pg_get_constraintdef(oid) from pg_constraint where conrelid in ('public.meal_names'::regclass, 'public.ai_day_stories'::regclass)
  union all select 'index ' || indexrelid::regclass::text from pg_index where indrelid in ('public.meal_names'::regclass, 'public.ai_day_stories'::regclass)
  union all select 'grant ' || table_name || ' ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_name in ('meal_names', 'ai_day_stories')
  union all select 'column grant ' || table_name || '.' || column_name || ' ' || grantee || ' ' || privilege_type from information_schema.column_privileges where table_name = 'ai_day_stories' and grantee in ('authenticated', 'anon')
  union all select 'function ' || p.oid::regprocedure::text || ' ' || coalesce(array_to_string(p.proacl, ','), '') from pg_proc p where p.proname in ('meal_name_set', 'meal_names_put_ai')
) s`

psql(url, ['-c', `create database ${db}`])
let failed = null
try {
  const target = withDb(url, db)
  psql(target, ['-f', join(root, 'scripts/db-tests/one-item/base.sql')])
  psql(target, ['-f', baseFile])
  psql(target, ['-f', migFile])
  const once = psql(target, ['-At', '-c', CATALOGUE])
  psql(target, ['-f', migFile])
  const twice = psql(target, ['-At', '-c', CATALOGUE])
  if (once !== twice) {
    failed = `229 run again changed the catalogue:\n--- once\n${once}\n--- twice\n${twice}`
    console.error(`verify-db-meal-names: ${failed}`)
  }
  if (!failed) {
    // Each passing scenario prints a NOTICE ("ok  …") on stderr; a failing one raises.
    const run = spawnSync('psql', [target, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(root, 'scripts/db-tests/meal-names/scenarios.sql')], { encoding: 'utf8' })
    const passed = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
    if (run.status !== 0) {
      failed = run.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE/.test(l)).join('\n') || run.stderr
      console.error(failed)
    } else {
      console.log(`verify-db-meal-names: 229 (applied twice, catalogue unchanged) and ${passed} scenarios passed`)
    }
  }
} finally {
  try { psql(url, ['-c', `drop database if exists ${db}`]) } catch { /* best effort */ }
}
if (failed) process.exit(1)
