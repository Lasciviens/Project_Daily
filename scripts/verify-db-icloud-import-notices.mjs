// Runs migration 221's scenarios (the iPhone calendar import's notices: a new repeating iPhone event asks — one notice
// per calendar on its first import, then one per series, at most 10 a day —, an answer or a removal archives the
// question, held deletes, the thing's name and extra read from 220's server-only tables through two scoped readers, the
// rule in words) on a throwaway Postgres: scripts/db-tests/one-item/base.sql, notifications/seed.sql, the real 091/101
// (psn_tokens) and 119 (media follows), 211's notifications section, the real 212, 214, notification-center/seed.sql,
// the real 217, media-alerts/seed.sql, the real 218, icloud-import-notices/seed.sql (220's two tables as far as 221
// reads them), then the real 221 twice and icloud-import-notices/scenarios.sql.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-icloud-import-notices.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const mig221 = mig('221_icloud_import_notices.sql')
const fail = msg => { console.error(`verify-db-icloud-import-notices: ${msg}`); process.exit(1) }

// Static: one transaction, nothing dropped or deleted, every function's rights (the producer and the settle the service
// role's; SECURITY DEFINER only for the two scoped readers), the triggers act only on the server's writes, the registry
// against 221's lists, and 220 having every column 221 reads.
{
  const sql = readFileSync(mig221, 'utf8').replace(/--.*$/gm, '')
  const flat = sql.replace(/\s+/g, ' ')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/drop (table|column)/i.test(sql)) problems.push('a drop of a table or a column')
  if (/delete from public\.notifications/i.test(sql)) problems.push('a delete of notices (217: a thing that goes away archives its notice)')
  if (/alter table public\.notifications add column/i.test(sql)) problems.push('a new column on notifications (no free text, no URL)')
  if (/net\.http_post/.test(sql)) problems.push('an outside call')
  const definers = []
  for (const f of sql.matchAll(/create or replace function (public\.\w+)\(([^)]*)\)/g)) {
    const body = sql.slice(f.index, sql.indexOf('$$;', f.index))
    const args = f[2].replace(/\bp_\w+\s+/g, '').replace(/\s+default\s+[^,]+/g, '').replace(/\s+/g, ' ').trim()
    if (!/set search_path = ''/.test(body)) problems.push(`${f[1]} without search_path ''`)
    if (!flat.includes(`revoke all on function ${f[1]}(${args})`)) problems.push(`no revoke for ${f[1]}(${args})`)
    const grant = sql.match(new RegExp(`grant execute on function ${f[1].replace('.', '\\.')}\\([^)]*\\) to ([^;]+);`))
    if (/security definer/.test(body)) {
      definers.push(f[1])
      // A reader of REVOKEd tables: only the caller's own rows, or a call with no user outside the browser's role.
      if (!body.includes("and (p_user = (select auth.uid())\n         or ((select auth.uid()) is null and current_setting('role', true) is distinct from 'authenticated'))")) {
        problems.push(`${f[1]} is SECURITY DEFINER without the caller check`)
      }
      if (!grant || grant[1].trim() !== 'authenticated, service_role') problems.push(`${f[1]}'s grant is ${grant?.[1]}`)
    }
    if (/^public\.(notify_icloud_held|notify_icloud_held_settle|notify_icloud_import_changed|icloud_import_rule_words)$/.test(f[1]) && (!grant || grant[1].trim() !== 'service_role')) {
      problems.push(`${f[1]} should be the service role's only`)
    }
    if (/^public\.icloud_import_(series|calendars)_(un)?notify$/.test(f[1]) && grant) problems.push(`${f[1]} (a trigger's) is granted`)
  }
  if (definers.sort().join(',') !== 'public.icloud_import_notice_extra,public.icloud_import_notice_name') {
    problems.push(`SECURITY DEFINER functions: ${definers.join(', ')} (only the two readers)`)
  }
  if (!/if current_user not in \('service_role', 'postgres', 'supabase_admin'\) then return null; end if;/.test(sql)) {
    problems.push('the series trigger has no allow-list of the server\'s roles')
  }
  if (!/v_sent < 10/.test(sql)) problems.push('no cap of 10 series notices a day')
  for (const k of ['icloud_series_new', 'icloud_held']) {
    if (!new RegExp(`when '${k}'\\s+then 'push_now'`).test(sql)) problems.push(`${k} is not Now by default`)
  }
  if (!/when 'icloud_import_changed'\s+then 'in_app'/.test(sql)) problems.push('icloud_import_changed is not In app by default')
  if (!/when 'icloud_import_changed' then \(link_kind in \('icloud_import_calendar', 'icloud_import_series'\)\s+or \(link_kind is null and link_id is null and dedupe_key like 'icloud_import_changed:app_deletes:%'\)\)\s+and service is null and due_on is null/.test(sql)) {
    problems.push('icloud_import_changed\'s shape is not a calendar, a series, or the unlinked app_deletes')
  }
  if (!/when 'icloud_series_new'\s+then link_kind in \('icloud_import_series', 'icloud_import_calendar'\) and service is null and due_on is null/.test(sql)
    || !/when 'icloud_held'\s+then \(link_kind is null or link_kind = 'icloud_import_calendar'\) and service is null and due_on is null/.test(sql)) {
    problems.push('the two shapes are not the plan\'s')
  }
  // The registry and 221's lists (when 221 is the newest that lists them).
  const newest = readdirSync(join(root, 'supabase/migrations')).filter(f => /^\d+_.*\.sql$/.test(f)).sort()
    .filter(f => /notifications_kind_check check \(kind in/.test(readFileSync(mig(f), 'utf8'))).at(-1)
  const lists = readFileSync(mig(newest), 'utf8').replace(/--.*$/gm, '')
  const ts = readFileSync(join(root, 'src/features/notifications/notificationKinds.ts'), 'utf8')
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
  if (!tsKinds?.includes('icloud_series_new') || !tsKinds.includes('icloud_held') || !tsKinds.includes('icloud_import_changed') || checkKinds !== tsKinds || prefKinds !== choosable || shapeKinds !== tsKinds) {
    problems.push(`the kinds differ (registry vs ${newest}): NoticeKind ${tsKinds}, notifications ${checkKinds}, prefs ${prefKinds}, shape ${shapeKinds}`)
  }
  const linkKinds = kinds(lists.match(/notifications_link_kind_check check \(link_kind in \(([^)]*)\)\)/)?.[1])
  const apiLinks = kinds(readFileSync(join(root, 'src/features/notifications/api/notificationsApi.ts'), 'utf8').match(/export type NoticeLinkKind = ([^\n]*)/)?.[1])
  if (linkKinds !== apiLinks || !linkKinds?.includes('icloud_import_series') || !linkKinds.includes('icloud_import_calendar')) {
    problems.push(`the link kinds differ: SQL ${linkKinds}, notificationsApi ${apiLinks}`)
  }
  // The unsupported words are the registry's, word for word (the row offers only Decline on them).
  const unsupported = ts.match(/export const NOTICE_SERIES_UNSUPPORTED = '([^']*)'/)?.[1]
  if (!unsupported || !sql.includes(`then '${unsupported}'`)) problems.push('the "can\'t follow this repeat" words differ from the registry\'s')
  // 220 (the import's tables, Part P1) has every column 221 reads, once it is in the tree.
  const m220 = readdirSync(join(root, 'supabase/migrations')).find(f => /^220_.*\.sql$/.test(f))
  if (m220) {
    const t = readFileSync(mig(m220), 'utf8')
    const cols = (table, list) => {
      const def = t.match(new RegExp(`create table if not exists public\\.${table} \\(([\\s\\S]*?)\\n\\);`))?.[1] ?? ''
      for (const c of list) if (!new RegExp(`^\\s+${c}\\s`, 'm').test(def)) problems.push(`220's ${table} has no ${c} (221 reads it)`)
    }
    cols('icloud_import_calendars', ['id', 'user_id', 'name', 'sync_token'])
    cols('icloud_import_series', ['id', 'user_id', 'calendar_id', 'summary', 'rule', 'state'])
  }
  if (problems.length) fail(`migration 221 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-icloud-import-notices: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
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
const name = `iin_${process.pid}_${Date.now() % 100000}`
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
  step('218', () => psql(a, ['-f', mig('218_media_alerts.sql')]))
  step('import seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/icloud-import-notices/seed.sql')]))
  step('221 first run', () => psql(a, ['-f', mig221]))
  step('221 second run', () => psql(a, ['-f', mig221]))
  step('scenarios', () => {
    const run = spawnSync('psql', [a, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(root, 'scripts/db-tests/icloud-import-notices/scenarios.sql')], { encoding: 'utf8' })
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
console.log(`verify-db-icloud-import-notices: static checks passed; 221 ran twice and ${passed} scenarios passed`)
