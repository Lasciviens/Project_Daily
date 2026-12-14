// Runs migration 228's scenarios (a deep review's fixes, 14.12.2026: the morning push's record taken back when no device
// took it, a whole failed iPhone calendar import run kept per account, no notice for a dose already taken or skipped) on
// a throwaway Postgres: the chain verify-db-notif-fix.mjs builds through 223 (one-item/base.sql, notifications/seed.sql,
// 091/101/119, 211's notifications section, 212, 214, notification-center/seed.sql, 217, notif-fix/seed.sql, 140's
// section C, notif-fix/before.sql, 223), 171's rights on icloud_credentials (the seed's table), then the real 228 twice and
// notif-review/scenarios.sql.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-notif-review.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const tests = f => join(root, 'scripts/db-tests', f)
const mig228 = mig('228_notif_push_fixes.sql')
const fail = msg => { console.error(`verify-db-notif-review: ${msg}`); process.exit(1) }

// Static: one transaction, nothing dropped, every function's rights and search_path, the service role's only; the one
// delete of a notice is the morning record's own (that id, that user, that kind, that day).
{
  const sql = readFileSync(mig228, 'utf8').replace(/--.*$/gm, '')
  const flat = sql.replace(/\s+/g, ' ')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/drop (table|column|function)/i.test(sql)) problems.push('a drop')
  if (/security definer/i.test(sql)) problems.push('a SECURITY DEFINER function (none is needed: the callers are the service role)')
  if (/grant [^;]* to [^;]*(anon|authenticated)/i.test(sql)) problems.push('a grant to the browser')
  const deletes = [...sql.matchAll(/delete from public\.notifications n\s+where ([^;]*);/g)].map(m => m[1].replace(/\s+/g, ' ').trim())
  if (deletes.length !== 1 || deletes[0] !== "n.user_id = p_user and n.id = p_notice and n.kind = 'morning_summary' and n.due_on = (p_now at time zone 'Europe/Oslo')::date") {
    problems.push('a delete of notices other than the morning record\'s own undo')
  }
  for (const f of sql.matchAll(/create or replace function (public\.\w+)\(([^)]*)\)/g)) {
    const body = sql.slice(f.index, sql.indexOf('$$;', f.index))
    const args = f[2].replace(/\bp_\w+\s+/g, '').replace(/\s+default\s+[^,]+/g, '').replace(/\s+/g, ' ').trim()
    if (!/set search_path = ''/.test(body)) problems.push(`${f[1]} without search_path ''`)
    if (!flat.includes(`revoke all on function ${f[1]}(${args}) from public, anon, authenticated`)) problems.push(`no revoke for ${f[1]}(${args})`)
    if (!flat.includes(`grant execute on function ${f[1]}(${args}) to service_role;`)) problems.push(`${f[1]} is not the service role's only`)
  }
  // The dose's open check comes before any notice is written.
  const due = sql.match(/create or replace function public\.notify_supplement_due[\s\S]*?\$\$;/)?.[0] ?? ''
  if (!(due.indexOf('if not public.supplement_dose_open(') > 0 && due.indexOf('if not public.supplement_dose_open(') < due.indexOf('perform public.notify_row('))) {
    problems.push('notify_supplement_due writes the notice before it asks whether the dose is open')
  }
  if (!/import_run_problem !~\* '\(https\?:\|icloud\\\.com\|\\\.ics\)'/.test(sql)) problems.push('the run\'s problem may carry an address')
  // push-send and icloud-calendar call what 228 defines, as 228 defines it.
  const pushSend = readFileSync(join(root, 'supabase/functions/push-send/index.ts'), 'utf8')
  if (!/rpc\('notify_delivery_undo', \{ p_user: userId, p_notice: id, p_now: stamp \}\)/.test(pushSend)) problems.push('push-send does not call notify_delivery_undo with its arguments')
  const icloud = readFileSync(join(root, 'supabase/functions/icloud-calendar/index.ts'), 'utf8')
  if (!/update\(\{ import_run_problem: text \}\)\.eq\('user_id', userId\)/.test(icloud)) problems.push('icloud-calendar does not write import_run_problem for its own account')
  if (problems.length) fail(`migration 228 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-notif-review: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args, env = {}) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } })
const asDeploy = { PGOPTIONS: '-c test.uid=none' }
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL|FAIL/.test(l)).slice(0, 6).join('\n')}`); throw e } }
const section = (file, re, what) => {
  const m = readFileSync(mig(file), 'utf8').match(re)
  if (!m) fail(`no ${what} in ${file}`)
  return m[0]
}
const notifications211 = `${section('211_linked_plans.sql', /-- ── A5\. notifications[\s\S]*?(?=-- ── A3\.)/, 'notifications section')}\nselect public.owner_lock_apply('public.notifications');`
const stamp140 = section('140_security_fixes.sql', /-- C ─+\n[\s\S]*?(?=-- D ─)/, 'section C')

let code = 0
let passed = 0
const name = `nr_${process.pid}_${Date.now() % 100000}`
psql(url, ['-c', `create database ${name}`])
try {
  const a = withDb(url, name)
  step('base', () => psql(a, ['-f', tests('one-item/base.sql')]))
  step('notifications seed', () => psql(a, ['-f', tests('notifications/seed.sql')]))
  for (const f of ['091_psn_tokens.sql', '101_psn_npsso_expiry.sql', '119_media_follows.sql']) step(f, () => psql(a, ['-f', mig(f)]))
  step('older grants', () => psql(a, ['-c', 'grant select, insert, update, delete on public.psn_tokens, public.media_follows, public.media_follow_events to authenticated, service_role']))
  step('211 notifications', () => psql(a, ['-c', notifications211]))
  step('212', () => psql(a, ['-f', mig('212_notifications.sql')]))
  step('214', () => psql(a, ['-f', mig('214_psn_sign_in_notice.sql')]))
  step('center seed', () => psql(a, ['-f', tests('notification-center/seed.sql')]))
  step('217', () => psql(a, ['-f', mig('217_notification_center.sql')]))
  step('push seed', () => psql(a, ['-f', tests('notif-fix/seed.sql')]))
  step('140 section C', () => psql(a, ['-c', stamp140]))
  step('rows before 223', () => psql(a, ['-f', tests('notif-fix/before.sql')]))
  step('223', () => psql(a, ['-f', mig('223_push_devices.sql')], asDeploy))
  // notifications/seed.sql already made icloud_credentials as far as 212's triggers read it; 171's rights on it, as live.
  step('171 rights', () => psql(a, ['-c', section('171_icloud_credentials.sql', /alter table public\.icloud_credentials enable row level security;\nrevoke all on public\.icloud_credentials from anon, authenticated;\ngrant select, insert, update, delete on public\.icloud_credentials to service_role;/, 'rights')]))
  step('228 first run', () => psql(a, ['-f', mig228], asDeploy))
  step('228 second run', () => psql(a, ['-f', mig228], asDeploy))
  step('228\'s scenarios', () => {
    const run = spawnSync('psql', [a, '-v', 'ON_ERROR_STOP=1', '-q', '-f', tests('notif-review/scenarios.sql')], { encoding: 'utf8' })
    passed = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
    if (run.status !== 0) throw Object.assign(new Error('scenarios failed'), { stderr: run.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE|error/.test(l)).join('\n') })
  })
} catch (e) {
  code = 1
  if (e.stderr) console.error(e.stderr.toString())
} finally {
  if (!process.env.KEEP_DB) try { psql(url, ['-c', `drop database if exists ${name}`]) } catch { /* best effort */ }
}
if (code) process.exit(code)
console.log(`verify-db-notif-review: static checks passed; 228 ran twice and ${passed} of its scenarios passed`)
