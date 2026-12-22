// Runs migration 242's scenarios (digital release notices: a film's Norwegian digital date in the daily check's
// snapshot, its notice ahead and once it has come) on a throwaway Postgres: verify-db-media-alerts' setup up to the real
// 218 (twice), the real 221 on icloud-import-notices/seed.sql (242 carries its notification_extra forward), then the
// real 242 twice, then media-alerts/scenarios.sql AGAIN (every notice 218 made is still made
// under 242's media_watch_apply), then digital-release/scenarios.sql.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-digital-release.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const mig218 = mig('218_media_alerts.sql')
const mig242 = mig('242_digital_release.sql')
const fail = msg => { console.error(`verify-db-digital-release: ${msg}`); process.exit(1) }

// Static: one transaction, nothing dropped but the constraints it makes again, no new right for the browser, no
// SECURITY DEFINER, every part of 218's media_watch_apply kept, and the registry's new kind against 242's lists.
{
  const sql = readFileSync(mig242, 'utf8').replace(/--.*$/gm, '')
  const flat = sql.replace(/\s+/g, ' ')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/drop (table|column|function|policy)/i.test(sql)) problems.push('a drop of a table, a column, a function or a policy')
  if (/delete from public\.notifications/i.test(sql)) problems.push('a delete of notices (217: a removed thing archives its notice)')
  if (/alter table public\.notifications add column/i.test(sql)) problems.push('a new column on notifications (no free text, no URL)')
  if (/security definer/i.test(sql)) problems.push('a SECURITY DEFINER function (242 needs none: the service role writes, the browser reads)')
  if (/create table/i.test(sql)) problems.push('a new table (242 adds two columns to the snapshot; a table would need the owner lock)')
  if (/net\.http_post|cron\.schedule/.test(sql)) problems.push('an outside call or a timer (218\'s daily timer is the only one)')
  // The two readers the browser already had (226's default channel, 221's extra) keep their grant; nothing else gets one.
  if (/grant [^;]* to (authenticated|anon)\b/i.test(sql.replace(/grant execute on function public\.notification_default_channel\(text\) to authenticated, service_role;/, '')
    .replace(/grant execute on function public\.notification_extra\(uuid, text, uuid, text\) to authenticated, service_role;/, ''))) {
    problems.push('a new right for the browser')
  }
  const made = [...sql.matchAll(/create or replace function (public\.\w+)\(([^)]*)\)/g)]
  if (made.map(f => f[1]).sort().join(',') !== 'public.media_title_events_notify,public.media_watch_apply,public.notification_default_channel,public.notification_extra') {
    problems.push(`it should make exactly four functions again, not ${made.map(f => f[1]).join(', ')}`)
  }
  // 221's notification_extra is kept: every line of it is still in 242's.
  {
    const extraOf = s => { const i = s.indexOf('create or replace function public.notification_extra('); return s.slice(i, s.indexOf('$$;', i)).split('\n').map(l => l.trim()).filter(Boolean) }
    const kept = new Set(extraOf(sql))
    const gone = extraOf(readFileSync(mig('221_icloud_import_notices.sql'), 'utf8').replace(/--.*$/gm, '')).filter(l => !kept.has(l))
    if (gone.length) problems.push(`242's notification_extra lost lines of 221's: ${JSON.stringify(gone)}`)
    if (!/when 'digital_release' then \(\s*select case when e\.ahead then 'ahead' else 'out' end from public\.media_title_events e where e\.id = p_link_id and e\.user_id = p_user\)/.test(sql)) {
      problems.push('a digital release\'s extra is not its event\'s moment')
    }
  }
  // Never a hard delete: an older notice is archived (read_at), and only the film's own digital release notices.
  if (/delete from/i.test(sql)) problems.push('a delete (an older notice is archived, never deleted)')
  const archives = [...sql.matchAll(/update public\.notifications n set read_at = now\(\)\s+where n\.user_id = p_user and n\.kind = '(\w+)'/g)].map(m => m[1]).sort().join(',')
  if (archives !== 'digital_release,digital_release,sign_in_failed') problems.push(`the notices it archives are ${archives}`)
  for (const f of made) {
    const body = sql.slice(f.index, sql.indexOf('$$;', f.index))
    const args = f[2].replace(/\bp_\w+\s+/g, '').replace(/\s+default\s+[^,]+/g, '').replace(/\s+/g, ' ').trim()
    if (!/set search_path = ''/.test(body)) problems.push(`${f[1]} without search_path ''`)
    if (!flat.includes(`revoke all on function ${f[1]}(${args})`)) problems.push(`no revoke for ${f[1]}(${args})`)
  }
  if (!/revoke all on function public\.media_watch_apply\(uuid, jsonb\) from public, anon, authenticated;\s*grant execute on function public\.media_watch_apply\(uuid, jsonb\) to service_role;/.test(sql)) {
    problems.push('media_watch_apply should be the service role\'s only')
  }
  if (!/if current_user not in \('service_role', 'postgres', 'supabase_admin'\) then return null; end if;/.test(sql)) problems.push('the notice trigger has no allow-list of the server\'s roles')
  if (!/when new\.kind in \('season_announced', 'season_premiere', 'cinema_date', 'digital_release'\) then new\.air_date end/.test(sql)) {
    problems.push('the notice trigger does not give a digital release its day')
  }

  // 218's media_watch_apply is kept: every line of it is still in 242's, but the four 242 widens (the key list, and the
  // baseline's column, value and update lists — each beside no_cinema_date).
  const fnOf = s => { const i = s.indexOf('create or replace function public.media_watch_apply('); return s.slice(i, s.indexOf('$$;', i)) }
  const lines = s => fnOf(s).split('\n').map(l => l.trim()).filter(Boolean)
  const now = new Set(lines(sql))
  const lost = lines(readFileSync(mig218, 'utf8').replace(/--.*$/gm, '')).filter(l => !now.has(l))
  if (lost.length !== 4 || !lost.every(l => l.includes('no_cinema_date') || l.startsWith('values (p_user, v_type, v_tmdb, v_title, v_poster, v_status'))) {
    problems.push(`242's media_watch_apply lost lines of 218's: ${JSON.stringify(lost)}`)
  }
  for (const k of ['season_premiere', 'season_announced', 'cinema_date', 'title_trailer', 'streaming_arrival', 'digital_release']) {
    if (!new RegExp(`values \\(p_user, (?:'tv'|'movie'|v_type), v_tmdb, '${k}'`).test(fnOf(sql))) problems.push(`media_watch_apply writes no ${k} event`)
  }
  if (!/when 'digital_release'\s+then media_type = 'movie' and air_date is not null and ahead is not null and season is null and provider is null and video_key is null/.test(sql)) {
    problems.push('the event\'s shape is not a film with a day and its moment')
  }
  // The registry's words follow the event's moment, never the reader's day (a notice's words don't change).
  {
    const ts = readFileSync(join(root, 'src/features/notifications/notificationKinds.ts'), 'utf8')
    const title = ts.slice(ts.indexOf("case 'digital_release': {"), ts.indexOf("// 221: \"New repeating event"))
    if (!title.includes("n.extra === 'ahead'") || /today/.test(title.replace(/\/\/.*$/gm, ''))) problems.push('a digital release\'s title reads the reader\'s day')
  }
  if (!/when 'digital_release'\s+then link_kind = 'media_title_event' and service is null and due_on is not null/.test(sql)) {
    problems.push('the notice\'s shape is not a title event with a day')
  }

  // The registry: the kind is a Films & TV one that opens the title's panel, and its default is 242's. (The whole kind
  // lists and defaults are compared by verify-db-notification-center, -media-alerts and -icloud-import-notices, which
  // read the newest migration that lists them.)
  const newest = readdirSync(join(root, 'supabase/migrations')).filter(f => /^\d+_.*\.sql$/.test(f)).sort()
    .filter(f => /notifications_kind_check check \(kind in/.test(readFileSync(mig(f), 'utf8'))).at(-1)
  if (newest === '242_digital_release.sql') {
    const ts = readFileSync(join(root, 'src/features/notifications/notificationKinds.ts'), 'utf8')
    const info = ts.match(/\{ kind: 'digital_release', [^\n]*\}/)?.[0] ?? ''
    const sqlDefault = sql.match(/when 'digital_release'\s+then '(\w+)'/)?.[1]
    if (!/group: 'media'/.test(info)) problems.push('digital_release is not in the registry\'s Films & TV group')
    if (!sqlDefault || !info.includes(`defaultChannel: '${sqlDefault}'`)) problems.push(`the default differs: SQL ${sqlDefault}, registry ${info.match(/defaultChannel: '(\w+)'/)?.[1]}`)
    const mediaKinds = ts.match(/NOTICE_MEDIA_KINDS: ReadonlySet<NoticeKind> = new Set<NoticeKind>\(\[([^\]]*)\]\)/)?.[1] ?? ''
    if (!mediaKinds.includes("'digital_release'")) problems.push('digital_release does not open the film panel (NOTICE_MEDIA_KINDS)')
  }
  if (problems.length) fail(`migration 242 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-digital-release: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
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
const scenarios = (a, file) => {
  const run = spawnSync('psql', [a, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(root, 'scripts/db-tests', file)], { encoding: 'utf8' })
  if (run.status !== 0) throw Object.assign(new Error('scenarios failed'), { stderr: run.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE/.test(l)).join('\n') })
  return (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
}

let code = 0
const name = `dr_${process.pid}_${Date.now() % 100000}`
let before = 0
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
  // 221 (the iPhone calendar notices) on its own stand-ins: 242 carries its notification_extra forward, which calls
  // 221's readers.
  step('import seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/icloud-import-notices/seed.sql')]))
  step('221', () => psql(a, ['-f', mig('221_icloud_import_notices.sql')]))
  step('242 first run', () => psql(a, ['-f', mig242]))
  step('242 second run', () => psql(a, ['-f', mig242]))
  step('218\'s scenarios under 242', () => { before = scenarios(a, 'media-alerts/scenarios.sql') })
  step('scenarios', () => { passed = scenarios(a, 'digital-release/scenarios.sql') })
} catch (e) {
  code = 1
  if (e.stderr) console.error(e.stderr.toString())
} finally {
  if (!process.env.KEEP_DB) try { psql(url, ['-c', `drop database if exists ${name}`]) } catch { /* best effort */ }
}
if (code) process.exit(code)
console.log(`verify-db-digital-release: static checks passed; 242 ran twice, 218's ${before} scenarios still pass and ${passed} scenarios passed`)
