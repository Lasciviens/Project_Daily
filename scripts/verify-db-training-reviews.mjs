// Runs migration 250's scenarios (the training review every 8 weeks: what a row may hold, the outcome written later,
// audited and undoable from Developer → Activity, row level security, the owner lock, nothing for anon) on a throwaway
// Postgres: scripts/db-tests/one-item/base.sql, the real 135, 144, 150 and 151 (Activity's Undo), then the real 250
// twice (the catalogue must be the same after the re-run) and scripts/db-tests/training-reviews/scenarios.sql.
// Static checks first: one transaction, the owner lock, the audit trigger, the grants, and 250's lists equal to the
// app's (plan/reviewChange.ts, plan/blockReview.ts).
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-training-reviews.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const migFile = mig('250_training_reviews.sql')
const fail = msg => { console.error(`verify-db-training-reviews: ${msg}`); process.exit(1) }

const sql = readFileSync(migFile, 'utf8').replace(/--.*$/gm, '')
{
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/\bnet\.http_|vault\./i.test(sql)) problems.push('a call outside the database')
  if (!sql.includes("owner_lock_apply('public.training_reviews')")) problems.push('no owner lock')
  if (!/trg_audit[\s\S]*?on public\.training_reviews\b/.test(sql)) problems.push('no trg_audit')
  if (!/\(select auth\.uid\(\)\) = user_id\) with check \(\(select auth\.uid\(\)\) = user_id\)/.test(sql)) problems.push('no owner policy in the (select auth.uid()) form')
  if (/grant [^;]*on public\.training_reviews to [^;]*\banon\b/i.test(sql)) problems.push('a grant to anon')
  const words = s => [...s.matchAll(/'([a-z_]+)'/g)].map(m => m[1]).join()
  const inSql = re => words(sql.match(re)?.[1] ?? '')
  const src = f => readFileSync(join(root, 'src/features/training/plan', f), 'utf8')
  const lists = [
    ['the kinds of change', inSql(/change->>'kind' in \(([^)]*)\)/), words(src('reviewChange.ts').match(/const KINDS[^=]*= \[([^\]]*)\]/)?.[1] ?? '')],
    ['the outcomes', inSql(/check \(outcome in \(([^)]*)\)\)/), words(src('blockReview.ts').match(/type ReviewOutcome = (.*)/)?.[1] ?? '')],
    ['the decisions', inSql(/check \(decision in \(([^)]*)\)\)/), words(src('blockReview.ts').match(/ decision: (.*)/)?.[1] ?? '')],
  ]
  for (const [name, a, b] of lists) if (!a || a !== b) problems.push(`${name} that differ from the app's (${a} / ${b}): change the two together`)
  if (problems.length) fail(`migration 250 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-training-reviews: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const db = `t250_${process.pid}`
const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
// What a re-run could change: policies, triggers, constraints, indexes and grants on the table.
const CATALOGUE = `select string_agg(x, E'\\n' order by x) from (
  select 'policy ' || policyname || ' ' || cmd || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '') x from pg_policies where tablename = 'training_reviews'
  union all select 'trigger ' || tgname || ' ' || pg_get_triggerdef(oid) from pg_trigger where tgrelid = 'public.training_reviews'::regclass and not tgisinternal
  union all select 'constraint ' || conname || ' ' || pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.training_reviews'::regclass
  union all select 'index ' || indexrelid::regclass::text from pg_index where indrelid = 'public.training_reviews'::regclass
  union all select 'grant ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_name = 'training_reviews'
) s`

let failed = false
psql(url, ['-c', `create database ${db}`])
try {
  const target = withDb(url, db)
  psql(target, ['-f', join(root, 'scripts/db-tests/one-item/base.sql')])
  for (const f of ['135_calendar_outbox.sql', '144_delete_with_undo.sql', '150_undo_save.sql', '151_undo_save_fixes.sql']) psql(target, ['-f', mig(f)])
  psql(target, ['--single-transaction', '-f', migFile])
  const once = psql(target, ['-At', '-c', CATALOGUE])
  psql(target, ['--single-transaction', '-f', migFile])
  if (once !== psql(target, ['-At', '-c', CATALOGUE])) { failed = true; console.error('verify-db-training-reviews: 250 run again changed the table\'s catalogue') }
  // Each passing scenario prints a NOTICE ("ok  …") on stderr; a failing one raises.
  const run = spawnSync('psql', [target, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(root, 'scripts/db-tests/training-reviews/scenarios.sql')], { encoding: 'utf8' })
  const passed = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
  if (run.status !== 0) {
    failed = true
    console.error(run.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE/.test(l)).join('\n') || run.stderr)
  } else if (!failed) console.log(`verify-db-training-reviews: static checks passed; 250 applied twice (catalogue unchanged) and ${passed} scenarios passed`)
} catch (e) {
  failed = true
  console.error((e.stderr || e.message).toString())
} finally {
  try { psql(url, ['-c', `drop database if exists ${db}`]) } catch { /* best effort */ }
}
if (failed) process.exit(1)
