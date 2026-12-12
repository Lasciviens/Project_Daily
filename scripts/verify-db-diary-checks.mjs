// Runs migration 224's scenarios ("Check your day": the owner's answers to the Diary's questions — allow-listed codes
// and answers, a strict subject, a note of the owner's words, one row per day, check and subject, audited and undoable
// from Developer → Activity, row level security, the owner lock, nothing for anon) on a throwaway Postgres:
// scripts/db-tests/one-item/base.sql (auth with a switchable caller, the owner lock, the audit log), the real 135, 144,
// 150 and 151 (Activity's Undo), then the real 224 twice (the catalogue must be the same after the re-run) and
// scripts/db-tests/diary-checks/scenarios.sql.
// Static checks first: one transaction, the owner lock, the audit trigger, the grants, and 224's code and answer lists
// equal to diaryCheckTypes.ts's (the app and the database name the same checks).
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-diary-checks.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL (a laptop without Postgres)
// it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const migFile = mig('224_diary_checks.sql')
const typesFile = join(root, 'src/features/diary/diaryCheckTypes.ts')
const fail = msg => { console.error(`verify-db-diary-checks: ${msg}`); process.exit(1) }

// ── Static ──────────────────────────────────────────────────────────────────
const sql = readFileSync(migFile, 'utf8').replace(/--.*$/gm, '')
{
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/\bnet\.http_|vault\./i.test(sql)) problems.push('a call outside the database')
  if (!sql.includes("owner_lock_apply('public.diary_checks')")) problems.push('no owner lock')
  if (!/trg_audit[\s\S]*?on public\.diary_checks\b/.test(sql)) problems.push('no trg_audit')
  if (!/\(select auth\.uid\(\)\) = user_id\) with check \(\(select auth\.uid\(\)\) = user_id\)/.test(sql)) problems.push('no owner policy in the (select auth.uid()) form')
  if (/grant [^;]*on public\.diary_checks to [^;]*\banon\b/i.test(sql)) problems.push('a grant to anon')
  if (problems.length) fail(`migration 224 has ${problems.join('; ')}`)
}

// 224's allow-lists are diaryCheckTypes.ts's lists, in the same order.
{
  const ts = readFileSync(typesFile, 'utf8')
  const tsList = name => {
    const m = ts.match(new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\] as const`))
    if (!m) fail(`diaryCheckTypes.ts has no ${name}`)
    return [...m[1].matchAll(/'([a-z_]+)'/g)].map(x => x[1])
  }
  const sqlList = col => {
    const m = sql.match(new RegExp(`\\b${col}\\s+text not null[^\\n]*?check \\(${col} in \\(([^)]*)\\)\\)`, 's'))
      ?? sql.match(new RegExp(`check \\(${col} in \\(([^)]*)\\)\\)`))
    if (!m) fail(`migration 224 has no ${col} allow-list`)
    return [...m[1].matchAll(/'([a-z_]+)'/g)].map(x => x[1])
  }
  const pairs = [['DIARY_CHECK_CODES', 'check_code'], ['DIARY_CHECK_ANSWERS', 'answer']]
  for (const [tsName, col] of pairs) {
    const a = tsList(tsName)
    const b = sqlList(col)
    if (!a.length || a.join(',') !== b.join(',')) {
      fail(`${tsName} (${a.join(', ')}) and 224's ${col} list (${b.join(', ')}) differ — change the two together`)
    }
  }
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-diary-checks: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const db = `t224_${process.pid}`
const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
// What a re-run could change: policies, triggers, constraints, indexes and grants on the table.
const CATALOGUE = `select string_agg(x, E'\\n' order by x) from (
  select 'policy ' || policyname || ' ' || cmd || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '') x from pg_policies where tablename = 'diary_checks'
  union all select 'trigger ' || tgname || ' ' || pg_get_triggerdef(oid) from pg_trigger where tgrelid = 'public.diary_checks'::regclass and not tgisinternal
  union all select 'constraint ' || conname || ' ' || pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.diary_checks'::regclass
  union all select 'index ' || indexrelid::regclass::text from pg_index where indrelid = 'public.diary_checks'::regclass
  union all select 'grant ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_name = 'diary_checks'
) s`

psql(url, ['-c', `create database ${db}`])
let failed = null
try {
  const target = withDb(url, db)
  psql(target, ['-f', join(root, 'scripts/db-tests/one-item/base.sql')])
  for (const f of ['135_calendar_outbox.sql', '144_delete_with_undo.sql', '150_undo_save.sql', '151_undo_save_fixes.sql']) psql(target, ['-f', mig(f)])
  psql(target, ['-f', migFile])
  const once = psql(target, ['-At', '-c', CATALOGUE])
  psql(target, ['-f', migFile])
  const twice = psql(target, ['-At', '-c', CATALOGUE])
  if (once !== twice) {
    failed = `224 run again changed the table's catalogue:\n--- once\n${once}\n--- twice\n${twice}`
    console.error(`verify-db-diary-checks: ${failed}`)
  }
  if (!failed) {
    // Every code and answer diaryCheckTypes.ts names is one the database takes (the static check compares the lists).
    const ts = readFileSync(typesFile, 'utf8')
    const list = name => [...ts.match(new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\] as const`))[1].matchAll(/'([a-z_]+)'/g)].map(x => x[1])
    const rows = list('DIARY_CHECK_CODES').flatMap(c => list('DIARY_CHECK_ANSWERS').map(a => `('2026-01-01', '${c}', '${a}')`))
    const probe = spawnSync('psql', [target, '-v', 'ON_ERROR_STOP=1', '-q', '-At', '-c',
      `begin; set local role authenticated; insert into public.diary_checks (day, check_code, answer) select d::date, c, a from (values ${rows.join(', ')}) v(d, c, a) on conflict (user_id, day, check_code, subject) do nothing; rollback;`], { encoding: 'utf8' })
    if (probe.status !== 0) {
      failed = `a code or answer from diaryCheckTypes.ts is refused by the database: ${probe.stderr.trim()}`
      console.error(`verify-db-diary-checks: ${failed}`)
    }
  }
  if (!failed) {
    // Each passing scenario prints a NOTICE ("ok  …") on stderr; a failing one raises.
    const run = spawnSync('psql', [target, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(root, 'scripts/db-tests/diary-checks/scenarios.sql')], { encoding: 'utf8' })
    const passed = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
    if (run.status !== 0) {
      failed = run.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE/.test(l)).join('\n') || run.stderr
      console.error(failed)
    } else {
      console.log(`verify-db-diary-checks: 224 (applied twice, catalogue unchanged), every code and answer of diaryCheckTypes.ts, and ${passed} scenarios passed`)
    }
  }
} finally {
  try { psql(url, ['-c', `drop database if exists ${db}`]) } catch { /* best effort */ }
}
if (failed) process.exit(1)
