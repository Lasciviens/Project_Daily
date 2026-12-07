// Runs migration 217's scenarios (the notification center: every push is a notification row first — release reminders,
// dose reminders, the weekly report, a learning rollback and a wish's period are kinds with their producers; read =
// archived; the morning push and Monday's digest recorded as their own notices; a removed follow event archives its
// notice instead of deleting it; the feed's Archive tab, posters and
// media type) on a throwaway Postgres: scripts/db-tests/one-item/base.sql, notifications/seed.sql, the real 091/101
// (psn_tokens) and 119 (media follows), 211's notifications section, the real 212 and 214, notification-center/seed.sql,
// then the real 217 twice and notification-center/scenarios.sql.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-notification-center.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const mig217 = mig('217_notification_center.sql')
const fail = msg => { console.error(`verify-db-notification-center: ${msg}`); process.exit(1) }

// Static: one transaction, no dropped table or column, every function's rights; the browser never gets a producer, a
// write or a text column; nothing deletes a notice; the registry and the database list the same kinds and defaults.
{
  const sql = readFileSync(mig217, 'utf8').replace(/--.*$/gm, '')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/drop (table|column)/i.test(sql)) problems.push('a drop of a table or a column')
  if (/delete from public\.notifications/i.test(sql)) problems.push('a delete of notices (217: nothing is deleted behind the owner\'s back)')
  if (/alter table public\.notifications add column/i.test(sql)) problems.push('a new column on notifications (no free text, no URL)')
  if (/grant (insert|delete|update|all)[^;]*on public\.notifications to authenticated/.test(sql)) problems.push('notifications grants the browser a write')
  if (/net\.http_post/.test(sql)) problems.push('an outside call (the timers are 212\'s)')
  for (const f of sql.matchAll(/create or replace function (public\.\w+)\(([^)]*)\)/g)) {
    const body = sql.slice(f.index, sql.indexOf('$$;', f.index))
    const args = f[2].replace(/\bp_\w+\s+/g, '').replace(/\s+default\s+[^,]+/g, '').replace(/\s+/g, ' ').trim()
    if (!/set search_path = ''/.test(body)) problems.push(`${f[1]} without search_path ''`)
    if (!sql.replace(/\s+/g, ' ').includes(`revoke all on function ${f[1]}(${args})`)) problems.push(`no revoke for ${f[1]}(${args})`)
    const grant = sql.match(new RegExp(`grant execute on function ${f[1].replace('.', '\\.')}\\([^)]*\\) to ([^;]+);`))
    if (/security definer/.test(body) && grant && /authenticated|anon|public/.test(grant[1])) problems.push(`${f[1]} is SECURITY DEFINER and granted to ${grant[1]}`)
    if (/^public\.(notify_|notifications_release_due|notifications_daily|notifications_claim)/.test(f[1]) && (!grant || grant[1].trim() !== 'service_role')) {
      problems.push(`${f[1]} should be the service role's only`)
    }
  }
  if (!/drop function if exists public\.notification_feed\(integer, timestamptz, boolean, text\[\]\);/.test(sql)
    || !/grant execute on function public\.notification_feed\(integer, timestamptz, boolean, text\[\], boolean, uuid, uuid\[\]\) to authenticated, service_role;/.test(sql)) {
    problems.push('the feed is not made again with one signature and its rights')
  }
  if (!/\(jpg\|jpeg\|png\|webp\)\$' then m\.poster_path end/.test(sql)) problems.push('the poster path is not checked against its pattern')
  // The two new tables: row level security, the owner lock; the delivery record is the server's (the browser reads).
  for (const t of ['notification_deliveries', 'notification_morning_lines']) {
    if (!sql.includes(`alter table public.${t} enable row level security`)) problems.push(`${t} without row level security`)
    if (!sql.includes(`select public.owner_lock_apply('public.${t}')`)) problems.push(`no owner lock on ${t}`)
  }
  if (!/grant select on public\.notification_deliveries to authenticated;/.test(sql) || /grant (insert|update|delete|all)[^;]*on public\.notification_deliveries to authenticated/.test(sql)) {
    problems.push('the browser should only read notification_deliveries')
  }
  if (!/create trigger trg_audit after insert or update or delete on public\.notification_morning_lines/.test(sql)) problems.push('notification_morning_lines is not audited')

  // The registry is compared with the newest migration that lists the kinds (221 since the iPhone calendar import, 218
  // before; this file's own lists were 217's): a later migration that adds kinds changes the lists, the registry and that
  // comparison together.
  const newest = readdirSync(join(root, 'supabase/migrations')).filter(f => /^\d+_.*\.sql$/.test(f)).sort()
    .filter(f => /notifications_kind_check check \(kind in/.test(readFileSync(mig(f), 'utf8'))).at(-1)
  const listsSql = readFileSync(mig(newest), 'utf8').replace(/--.*$/gm, '')
  const ts = readFileSync(join(root, 'src/features/notifications/notificationKinds.ts'), 'utf8')
  const tsDefaults = Object.fromEntries([...ts.matchAll(/\{ kind: '(\w+)', label: [^\n]*defaultChannel: '(\w+)'/g)].map(m => [m[1], m[2]]))
  const sqlDefaults = Object.fromEntries([...(listsSql.match(/function public\.notification_default_channel[\s\S]*?\$\$;/)?.[0] ?? '')
    .matchAll(/when '(\w+)'\s+then '(\w+)'/g)].map(m => [m[1], m[2]]))
  const sorted = o => JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]]))
  if (!Object.keys(tsDefaults).length || sorted(tsDefaults) !== sorted(sqlDefaults)) problems.push(`the defaults differ: ${sorted(tsDefaults)} vs ${sorted(sqlDefaults)}`)
  const kinds = s => (s ?? '').match(/'(\w+)'/g)?.map(x => x.slice(1, -1)).sort().join(',')
  const tsKinds = kinds(ts.match(/export type NoticeKind =([\s\S]*?)\nexport /)?.[1])
  const checkKinds = kinds(listsSql.match(/notifications_kind_check check \(kind in \(([^)]*)\)\)/)?.[1])
  const prefKinds = kinds(listsSql.match(/notification_prefs_kind_check check \(kind in \(([^)]*)\)\)/)?.[1])
  const shapeKinds = kinds([...(listsSql.match(/notifications_shape check \(coalesce\(case kind([\s\S]*?)else false/)?.[1] ?? '').matchAll(/when '(\w+)'/g)].map(m => `'${m[1]}'`).join(','))
  // The pushes themselves (fixed: true — the morning summary, the weekly digest) have no channel to choose: no pref.
  const fixed = [...ts.matchAll(/\{ kind: '(\w+)', [^\n]*fixed: true \}/g)].map(m => m[1])
  const choosable = tsKinds?.split(',').filter(k => !fixed.includes(k)).join(',')
  if (fixed.join(',') !== 'morning_summary,weekly_digest') problems.push(`the fixed kinds are ${fixed.join(',')}`)
  if (!tsKinds || checkKinds !== tsKinds || prefKinds !== choosable || shapeKinds !== tsKinds) {
    problems.push(`the kinds differ (registry vs ${newest}): NoticeKind ${tsKinds}, notifications ${checkKinds}, prefs ${prefKinds}, shape ${shapeKinds}`)
  }
  if (problems.length) fail(`migration 217 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-notification-center: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL|FAIL/.test(l)).slice(0, 6).join('\n')}`); throw e } }
const notifications211 = (() => {
  const s = readFileSync(mig('211_linked_plans.sql'), 'utf8')
  const m = s.match(/-- ── A5\. notifications[\s\S]*?(?=-- ── A3\.)/)
  if (!m) fail('no notifications section in 211')
  return `${m[0]}\nselect public.owner_lock_apply('public.notifications');`
})()

let code = 0
const name = `nc_${process.pid}_${Date.now() % 100000}`
let passed = 0
psql(url, ['-c', `create database ${name}`])
try {
  const a = withDb(url, name)
  step('base', () => psql(a, ['-f', join(root, 'scripts/db-tests/one-item/base.sql')]))
  step('seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/notifications/seed.sql')]))
  for (const f of ['091_psn_tokens.sql', '101_psn_npsso_expiry.sql', '119_media_follows.sql']) step(f, () => psql(a, ['-f', mig(f)]))
  step('older grants', () => psql(a, ['-c', 'grant select, insert, update, delete on public.psn_tokens, public.media_follows, public.media_follow_events to authenticated, service_role']))
  step('211 notifications', () => psql(a, ['-c', notifications211]))
  step('212', () => psql(a, ['-f', mig('212_notifications.sql')]))
  step('214', () => psql(a, ['-f', mig('214_psn_sign_in_notice.sql')]))
  step('center seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/notification-center/seed.sql')]))
  step('217 first run', () => psql(a, ['-f', mig217]))
  step('217 second run', () => psql(a, ['-f', mig217]))
  step('scenarios', () => {
    const run = spawnSync('psql', [a, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(root, 'scripts/db-tests/notification-center/scenarios.sql')], { encoding: 'utf8' })
    passed = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
    if (run.status !== 0) throw Object.assign(new Error('scenarios failed'), { stderr: run.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE/.test(l)).join('\n') })
  })
} catch (e) {
  code = 1
  if (e.stderr) console.error(e.stderr.toString())
} finally {
  if (!process.env.KEEP_DB) try { psql(url, ['-c', `drop database if exists ${name}`]) } catch { /* best effort */ }
}
if (code) process.exit(code)
console.log(`verify-db-notification-center: static checks passed; 217 ran twice and ${passed} scenarios passed`)
