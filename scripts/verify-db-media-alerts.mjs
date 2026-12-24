// Runs migration 218's scenarios (media alerts: the daily check's snapshot, its news and their notices, the bookmark,
// release reminders that follow a season's start day and a film's Norwegian cinema date) on a throwaway Postgres:
// scripts/db-tests/one-item/base.sql, notifications/seed.sql, the real 091/101 (psn_tokens) and 119 (media follows),
// 211's notifications section, the real 212, 214, notification-center/seed.sql, the real 217, media-alerts/seed.sql,
// then the real 218 twice and media-alerts/scenarios.sql.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-media-alerts.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const mig218 = mig('218_media_alerts.sql')
const fail = msg => { console.error(`verify-db-media-alerts: ${msg}`); process.exit(1) }

// Static: one transaction, no dropped table or column, every function's rights (the browser gets no producer and no
// SECURITY DEFINER function), the three tables' row level security, owner lock and grants, the cron secret from Vault,
// and the registry against the newest kind lists (218's until 221 added the iPhone calendar kinds).
{
  const sql = readFileSync(mig218, 'utf8').replace(/--.*$/gm, '')
  const flat = sql.replace(/\s+/g, ' ')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/drop (table|column)/i.test(sql)) problems.push('a drop of a table or a column')
  if (/delete from public\.notifications/i.test(sql)) problems.push('a delete of notices (217: a removed thing archives its notice)')
  if (/alter table public\.notifications add column/i.test(sql)) problems.push('a new column on notifications (no free text, no URL)')
  if (/security definer/i.test(sql)) problems.push('a SECURITY DEFINER function (218 needs none: the service role writes, the browser reads)')
  for (const f of sql.matchAll(/create or replace function (public\.\w+)\(([^)]*)\)/g)) {
    const body = sql.slice(f.index, sql.indexOf('$$;', f.index))
    const args = f[2].replace(/\bp_\w+\s+/g, '').replace(/\s+default\s+[^,]+/g, '').replace(/\s+/g, ' ').trim()
    if (!/set search_path = ''/.test(body)) problems.push(`${f[1]} without search_path ''`)
    if (!flat.includes(`revoke all on function ${f[1]}(${args})`)) problems.push(`no revoke for ${f[1]}(${args})`)
    const grant = sql.match(new RegExp(`grant execute on function ${f[1].replace('.', '\\.')}\\([^)]*\\) to ([^;]+);`))
    if (/^public\.(media_watch_(apply|targets|int|day|list|title|known_day|news_today)|notifications_claim)$/.test(f[1]) && (!grant || grant[1].trim() !== 'service_role')) {
      problems.push(`${f[1]} should be the service role's only`)
    }
  }
  for (const t of ['media_title_state', 'media_title_events', 'media_bookmarks']) {
    if (!sql.includes(`alter table public.${t} enable row level security`)) problems.push(`${t} without row level security`)
    if (!sql.includes(`select public.owner_lock_apply('public.${t}')`)) problems.push(`no owner lock on ${t}`)
    if (!new RegExp(`grant select, insert, update, delete on public\\.${t} to service_role;`).test(sql)) problems.push(`${t} has no service-role grant`)
  }
  if (!/grant select on public\.media_title_state to authenticated;/.test(sql) || /grant (insert|update|delete|all)[^;]*on public\.media_title_state to authenticated/.test(sql)) {
    problems.push('the browser should only read media_title_state')
  }
  if (!/grant select on public\.media_title_events to authenticated;/.test(sql) || !/grant update \(seen_at\) on public\.media_title_events to authenticated;/.test(sql)
    || /grant (insert|delete|all)[^;]*on public\.media_title_events to authenticated/.test(sql) || /grant update on public\.media_title_events to authenticated/.test(sql)) {
    problems.push('the browser should read media_title_events and set only seen_at')
  }
  if (!/create trigger trg_audit after insert or update or delete on public\.media_bookmarks/.test(sql)) problems.push('media_bookmarks is not audited')
  if (/create trigger trg_audit[^;]*public\.media_title_(state|events)/.test(sql)) problems.push('server bookkeeping is audited')
  if (!/if current_user not in \('service_role', 'postgres', 'supabase_admin'\) then return null; end if;/.test(sql)) problems.push('the notice trigger has no allow-list of the server\'s roles')
  const calls = [...sql.matchAll(/net\.http_post/g)].length
  if (calls !== 1 || !/functions\/v1\/media-watch'/.test(sql) || !/'x-cron-secret', coalesce\(\(select decrypted_secret from vault\.decrypted_secrets where name = 'PUSH_CRON_SECRET'\), ''\)/.test(sql)) {
    problems.push('the one outside call is the media-watch timer, with the cron secret from Vault')
  }
  if (!/select cron\.unschedule\('lascis-media-watch'\)\s+where exists/.test(sql)) problems.push('the timer is not made idempotently')

  // The registry (notificationKinds.ts) and the newest lists name the same kinds and defaults (a later migration that
  // adds kinds, 221, carries 218's lists forward; its own check keeps the five below).
  const ts = readFileSync(join(root, 'src/features/notifications/notificationKinds.ts'), 'utf8')
  const newest = readdirSync(join(root, 'supabase/migrations')).filter(f => /^\d+_.*\.sql$/.test(f)).sort()
    .filter(f => /notifications_kind_check check \(kind in/.test(readFileSync(mig(f), 'utf8'))).at(-1)
  const lists = readFileSync(mig(newest), 'utf8').replace(/--.*$/gm, '')
  const tsDefaults = Object.fromEntries([...ts.matchAll(/\{ kind: '(\w+)', label: [^\n]*defaultChannel: '(\w+)'/g)].map(m => [m[1], m[2]]))
  const sqlDefaults = Object.fromEntries([...(lists.match(/function public\.notification_default_channel[\s\S]*?\$\$;/)?.[0] ?? '')
    .matchAll(/when '(\w+)'\s+then '(\w+)'/g)].map(m => [m[1], m[2]]))
  const sorted = o => JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]]))
  if (!Object.keys(tsDefaults).length || sorted(tsDefaults) !== sorted(sqlDefaults)) problems.push(`the defaults differ: ${sorted(tsDefaults)} vs ${sorted(sqlDefaults)}`)
  const kinds = s => (s ?? '').match(/'(\w+)'/g)?.map(x => x.slice(1, -1)).sort().join(',')
  const tsKinds = kinds(ts.match(/export type NoticeKind =([\s\S]*?)\nexport /)?.[1])
  const checkKinds = kinds(lists.match(/notifications_kind_check check \(kind in \(([^)]*)\)\)/)?.[1])
  const prefKinds = kinds(lists.match(/notification_prefs_kind_check check \(kind in \(([^)]*)\)\)/)?.[1])
  const shapeKinds = kinds([...(lists.match(/notifications_shape check \(coalesce\(case kind([\s\S]*?)else false/)?.[1] ?? '').matchAll(/when '(\w+)'/g)].map(m => `'${m[1]}'`).join(','))
  const fixed = [...ts.matchAll(/\{ kind: '(\w+)', [^\n]*fixed: true \}/g)].map(m => m[1])
  const choosable = tsKinds?.split(',').filter(k => !fixed.includes(k)).join(',')
  if (!tsKinds || checkKinds !== tsKinds || prefKinds !== choosable || shapeKinds !== tsKinds) {
    problems.push(`the kinds differ (registry vs ${newest}): NoticeKind ${tsKinds}, notifications ${checkKinds}, prefs ${prefKinds}, shape ${shapeKinds}`)
  }
  const media = ['season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival']
  for (const k of media) {
    if (!new RegExp(`when '${k}'\\s+then link_kind = 'media_title_event'`).test(sql) || !new RegExp(`when '${k}'\\s+then link_kind = 'media_title_event'`).test(lists)) {
      problems.push(`${k} does not link a title event`)
    }
    if (!new RegExp(`\\{ kind: '${k}', [^\\n]*group: 'media'`).test(ts)) problems.push(`${k} is not in the registry's media group`)
  }
  const linkKinds = kinds(lists.match(/notifications_link_kind_check check \(link_kind in \(([^)]*)\)\)/)?.[1])
  const apiLinks = kinds(readFileSync(join(root, 'src/features/notifications/api/notificationsApi.ts'), 'utf8').match(/export type NoticeLinkKind = ([^\n]*)/)?.[1])
  if (linkKinds !== apiLinks) problems.push(`the link kinds differ: SQL ${linkKinds}, notificationsApi ${apiLinks}`)
  // TMDB joins the sign-in services: every allow-list in 218 lists the same ones, and the registry names those the newest
  // migration lets a notice have (248 added the watched connections without a sign-in).
  const svc = re => (sql.match(re)?.[1] ?? '').match(/'(\w+)'/g)?.map(x => x.slice(1, -1)).sort().join(',')
  const failed = svc(/when 'sign_in_failed'\s+then [^\n]*service in \(([^)]*)\)/)
  const allSvc = svc(/notifications_service_check check \(service in \(([^)]*)\)\)/)
  const problem = svc(/if p_service not in \(([^)]*)\)/)
  const settle = svc(/and p_service in \(([^)]*)\)/)
  const tsSvc = Object.keys(Object.fromEntries([...(ts.match(/NOTICE_SERVICE_NAMES: Record<NoticeService, string> = \{([^}]*)\}/)?.[1] ?? '')
    .matchAll(/(\w+): '/g)].map(m => [m[1], 1]))).sort().join(',')
  const newestSvcFile = readdirSync(join(root, 'supabase/migrations')).filter(f => /^\d+_.*\.sql$/.test(f)).sort()
    .filter(f => /notifications_service_check check/.test(readFileSync(mig(f), 'utf8'))).at(-1)
  const newestSvc = (readFileSync(mig(newestSvcFile), 'utf8').match(/notifications_service_check check \(service in \(([^)]*)\)\)/)?.[1] ?? '').match(/'(\w+)'/g)?.map(x => x.slice(1, -1)).sort().join(',')
  if (failed !== 'google,icloud,psn,strava,tmdb,trakt' || allSvc !== problem || settle !== problem || tsSvc !== newestSvc || !problem.includes('anthropic')) {
    problems.push(`the service lists differ: sign_in_failed ${failed}, check ${allSvc}, problem ${problem}, settle ${settle}; ${newestSvcFile} ${newestSvc}, registry ${tsSvc}`)
  }
  if (problems.length) fail(`migration 218 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-media-alerts: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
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
const name = `ma_${process.pid}_${Date.now() % 100000}`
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
  step('217', () => psql(a, ['-f', mig('217_notification_center.sql')]))
  step('media seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/media-alerts/seed.sql')]))
  step('218 first run', () => psql(a, ['-f', mig218]))
  step('218 second run', () => psql(a, ['-f', mig218]))
  step('scenarios', () => {
    const run = spawnSync('psql', [a, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(root, 'scripts/db-tests/media-alerts/scenarios.sql')], { encoding: 'utf8' })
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
console.log(`verify-db-media-alerts: static checks passed; 218 ran twice and ${passed} scenarios passed`)
