// Runs migration 243's scenarios (Hevy's pinned notes and workout pictures) on a throwaway Postgres: the base of
// verify-db-hevy-full-api (auth with three accounts, the three API roles with Supabase's default table grants, 139's
// owner lock), the real migrations 024 and 026 (the Hevy tables), 154 and 182, seed.sql (a workout and measurements
// synced before 243), the real 243 twice (a re-run must add no column, constraint, policy or table), the real 185
// and 189 (the assistant's read query, so the scenarios can ask it for a workout's picture), then scenarios.sql.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-hevy-notes-pictures.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL (a laptop without
// Postgres) it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const mig243 = mig('243_hevy_notes_pictures.sql')
const fail = msg => { console.error(`verify-db-hevy-notes-pictures: ${msg}`); process.exit(1) }

// Static: what the migration must and must not hold, whatever database runs it.
{
  const sql = readFileSync(mig243, 'utf8').replace(/--.*$/gm, '')
  if (/^\s*(begin|commit|rollback)\s*;/im.test(sql)) fail('243 has a top-level BEGIN/COMMIT')
  if (/security\s+definer/i.test(sql)) fail('243 needs no SECURITY DEFINER function')
  if ((sql.match(/create or replace function/gi) || []).length !== 1 || !/set search_path = ''/.test(sql)) fail('243 has one function (the address check), with an empty search_path')
  for (const t of ['hevy_workout_pictures']) {
    if (!new RegExp(`revoke all on public\\.${t} from anon, authenticated;`, 'i').test(sql)) fail(`243 must take every right on ${t} from anon and authenticated`)
    if (new RegExp(`grant[^;]*on public\\.${t} to[^;]*(authenticated|anon)`, 'i').test(sql)) fail(`243 must grant ${t} to the service role only`)
    if (new RegExp(`create policy[^;]*on public\\.${t}\\b`, 'i').test(sql)) fail(`${t} gets no policy of its own (service role only)`)
  }
  // No address where the browser reads or writes: the workout row gets the kinds only.
  if (/add column if not exists (?!media_kinds text\[\])/i.test(sql)) fail('243 adds only media_kinds (text[]) to a table the browser reads')
  // No progress pictures (the owner's decision, 22.12.2026: "No hevy body pics" / "No progress pics"): nothing of a
  // body measurement's picture is stored, and its table is not touched.
  if (/hevy_progress_pictures|has_picture|hevy_body_measurements/i.test(sql)) fail('243 must not create hevy_progress_pictures, add has_picture or touch hevy_body_measurements (no progress pictures)')
  if ((sql.match(/create table if not exists public\.(\w+)/gi) || []).map(m => m.split('.').pop()).join() !== 'hevy_pinned_notes,hevy_workout_pictures') fail('243 creates exactly hevy_pinned_notes and hevy_workout_pictures')
  if (/jsonb/i.test(sql)) fail('243 stores no free-form JSON')
  if (!/grant select on public\.hevy_pinned_notes to authenticated;/i.test(sql) || /grant[^;]*(insert|update|delete)[^;]*on public\.hevy_pinned_notes to authenticated/i.test(sql)) {
    fail('the browser reads hevy_pinned_notes and nothing else')
  }
  for (const t of ['hevy_pinned_notes', 'hevy_workout_pictures']) {
    if (!new RegExp(`select public\\.owner_lock_apply\\('public\\.${t}'\\)`).test(sql)) fail(`243 must apply the owner lock to ${t}`)
  }
  if (/trg_audit|log_audit/i.test(sql)) fail('243 puts no audit trigger on the synced Hevy tables (an address must not enter the activity log)')
  if (/\b(drop table|drop column|truncate|delete from)\b/i.test(sql)) fail('243 only adds')
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-hevy-notes-pictures: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const dir = join(root, 'scripts/db-tests/hevy-notes-pictures')
const db = `t243_${process.pid}`
const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

psql(url, ['-c', `create database ${db}`])
let failed = null
let passed = 0
try {
  const target = withDb(url, db)
  for (const f of [join(root, 'scripts/db-tests/hevy-full-api/base.sql'), mig('024_hevy.sql'), mig('026_hevy_drop_type_check.sql'),
    mig('154_hevy_full_api.sql'), mig('182_hevy_workouts_no_update.sql'), join(dir, 'seed.sql'), mig243, mig243,
    mig('185_read_query_lockdown.sql'), mig('189_read_query_watches_shop_restore.sql')]) {
    psql(target, ['-f', f])
  }
  // Each passing check prints a NOTICE ("ok  …") on stderr; a failing one raises.
  const run = spawnSync('psql', [target, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(dir, 'scenarios.sql')], { encoding: 'utf8' })
  passed = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
  if (run.status !== 0) {
    failed = run.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE/.test(l)).join('\n') || run.stderr
    console.error(failed)
  }
} finally {
  try { psql(url, ['-c', `drop database if exists ${db}`]) } catch { /* best effort */ }
}
if (failed) process.exit(1)
console.log(`verify-db-hevy-notes-pictures: migration 243 (applied twice) and ${passed} checks passed`)
