// Runs migration 223's scenarios (push devices: one subscription per install, push only to mobile, the devices list
// with its removal and Undo; a repeat dose reminder re-opens its notice; the next-day archive of missed dose notices)
// on a throwaway Postgres: scripts/db-tests/one-item/base.sql, notifications/seed.sql, the real 091/101 (psn_tokens) and
// 119 (media follows), 211's notifications section, the real 212, 214 and 217 with notification-center/seed.sql,
// notif-fix/seed.sql (068's push_subscriptions, auth.sessions, auth.jwt), the real 140's section C (the login stamp),
// notif-fix/before.sql (the rows 223 meets), then the real 223 twice, 217's own scenarios on it
// (notification-center/scenarios.sql) and notif-fix/scenarios.sql.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-notif-fix.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const tests = f => join(root, 'scripts/db-tests', f)
const mig223 = mig('223_push_devices.sql')
const fail = msg => { console.error(`verify-db-notif-fix: ${msg}`); process.exit(1) }
// The browser's only ways into push_subscriptions since 223 (it holds no table rights).
const BROWSER_DOORS = ['public.push_devices', 'public.push_subscription_save', 'public.push_subscription_forget',
  'public.push_devices_remove', 'public.push_devices_restore']

// Static: one transaction, nothing dropped, every function's rights and search_path; the browser loses its table rights
// (owner, 09.12.2026: "Yes, remove it (Recommended)") and its five SECURITY DEFINER doors each check the caller and the
// owner lock; never the live subscriptions; nothing deletes a notice.
{
  const sql = readFileSync(mig223, 'utf8').replace(/--.*$/gm, '')
  const flat = sql.replace(/\s+/g, ' ')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/drop (table|column)/i.test(sql)) problems.push('a drop of a table or a column')
  if (/delete from public\.notifications/i.test(sql)) problems.push('a delete of notices (nothing is deleted behind the owner\'s back)')
  if (/alter table public\.notifications add column/i.test(sql)) problems.push('a new column on notifications')
  if (!/revoke all on table public\.push_subscriptions from anon, authenticated;/.test(sql)) problems.push('the browser keeps its table rights on push_subscriptions')
  if (/grant [^;]* on (table )?public\.push_subscriptions to [^;]*(anon|authenticated)/i.test(sql)) problems.push('push_subscriptions granted to the browser again')
  if (/net\.http_post/.test(sql)) problems.push('an outside call')
  for (const f of sql.matchAll(/create or replace function (public\.\w+)\(([^)]*(?:\([^)]*\)[^)]*)*)\)/g)) {
    const body = sql.slice(f.index, sql.indexOf('$$;', f.index))
    const args = f[2].replace(/\bp_\w+\s+/g, '').replace(/\s+default\s+[^,]+/g, '').replace(/\s+/g, ' ').trim()
    if (!/set search_path = ''/.test(body)) problems.push(`${f[1]} without search_path ''`)
    if (f[1] === 'public.push_subscriptions_stamp') continue
    if (!flat.includes(`revoke all on function ${f[1]}(${args}) from public, anon`)) problems.push(`no revoke for ${f[1]}(${args})`)
    const grant = sql.match(new RegExp(`grant execute on function ${f[1].replace('.', '\\.')}\\([^)]*\\) to ([^;]+);`))
    if (!grant) problems.push(`no grant for ${f[1]}`)
    if (/security definer/.test(body) && grant && /anon|public/.test(grant[1])) problems.push(`${f[1]} is SECURITY DEFINER and granted to ${grant[1]}`)
    if (/security definer/.test(body) && grant && /authenticated/.test(grant[1])) {
      if (!BROWSER_DOORS.includes(f[1])) problems.push(`${f[1]} is SECURITY DEFINER and granted to the browser`)
      else if (grant[1].trim() !== 'authenticated') problems.push(`${f[1]} should be granted to authenticated only`)
      else if (f[1] !== 'public.push_devices' && (!/if v_user is null then\s+raise exception [^;]* using errcode = '28000';/.test(body)
        || !/if not public\.is_app_user\(\) then\s+raise exception [^;]* using errcode = '42501';/.test(body))) {
        problems.push(`${f[1]} does not refuse a call with no account (28000) and outside the owner lock (42501)`)
      } else if (f[1] !== 'public.push_devices' && [...body.matchAll(/(update|delete from|exists \(select 1 from) public\.push_subscriptions s\s+(?:set [^\n]*\n\s*)?where (?!s\.user_id = v_user)/g)].length) {
        problems.push(`${f[1]} has a statement not scoped to the caller (s.user_id = v_user first)`)
      }
    }
    if (/^public\.(notify_|notifications_tidy|push_live_subscriptions|push_session_live)/.test(f[1]) && grant?.[1].trim() !== 'service_role') {
      problems.push(`${f[1]} should be the service role's only`)
    }
  }
  // The list checks its caller and reads only the caller's rows; its columns name no secret.
  const list = sql.match(/create or replace function public\.push_devices\(([\s\S]*?)\$\$;/)?.[0] ?? ''
  if (!/s\.user_id = \(select auth\.uid\(\)\)/.test(list) || !/public\.is_app_user\(\)/.test(list)) problems.push('push_devices is not scoped to its caller and the owner lock')
  if (/endpoint|p256dh|\bauth\b|user_agent text/.test(list.match(/returns table \(([^)]*)\)/)?.[1] ?? 'endpoint')) problems.push('push_devices returns a secret column')
  // Push only to mobile, and never a removed row.
  const live = sql.match(/create or replace function public\.push_live_subscriptions[\s\S]*?\$\$;/)?.[0] ?? ''
  if (!/s\.device_kind = 'mobile'/.test(live) || !/s\.removed_at is null/.test(live)) problems.push('push_live_subscriptions is not mobile devices only')
  // A row without keys never reaches a push; Undo is the toast's (an hour, keys intact); one save per install at a time.
  if (!/s\.p256dh <> '' and s\.auth <> ''/.test(live)) problems.push('push_live_subscriptions lacks the keys guard')
  const restore = sql.match(/create or replace function public\.push_devices_restore[\s\S]*?\$\$;/)?.[0] ?? ''
  if (!/s\.removed_at > now\(\) - interval '1 hour' and s\.p256dh <> '' and s\.auth <> ''/.test(restore)) problems.push('push_devices_restore can revive an old or keyless row')
  const save = sql.match(/create or replace function public\.push_subscription_save[\s\S]*?\$\$;/)?.[0] ?? ''
  if (!/perform pg_advisory_xact_lock\(hashtext\(v_user::text \|\| ':' \|\| p_device_id::text\)\);\s+if coalesce\(p_turn_on/.test(save)) problems.push('push_subscription_save does not lock the install before it reads')
  // The tidy never deletes a removed row (it answers a returning install) and never a live one.
  const tidy = sql.match(/create or replace function public\.notifications_tidy[\s\S]*?\$\$;/)?.[0] ?? ''
  const prune = tidy.match(/delete from public\.push_subscriptions s\s+where ([^;]*);/)?.[1] ?? ''
  if (!/s\.removed_at is null/.test(prune) || !/not public\.push_session_live\(/.test(prune)) problems.push('the tidy may delete a removed or a live row')
  if (!/update public\.notifications n set read_at = p_now\s+where n\.kind = 'supplement_due'/.test(tidy)) problems.push('the tidy archives more than dose notices')
  if (!/cron\.schedule\('lascis-notifications-tidy', '30 7 \* \* \*'/.test(sql)) problems.push('the tidy does not run after the morning push (07:30 UTC)')
  // The endpoint is the push services' list exactly as push-send's isPushService has it.
  const pushSend = readFileSync(join(root, 'supabase/functions/push-send/index.ts'), 'utf8')
  for (const host of ['push\\.apple\\.com', 'fcm\\.googleapis\\.com', 'android\\.googleapis\\.com', 'push\\.services\\.mozilla\\.com', 'notify\\.windows\\.com']) {
    if (!sql.includes(host)) problems.push(`the save does not allow ${host}`)
    if (!pushSend.includes(host.replace(/\\/g, ''))) problems.push(`push-send no longer lists ${host} (compare the two lists)`)
  }
  if (problems.length) fail(`migration 223 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-notif-fix: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args, env = {}) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } })
// The deploy runs a migration with no login (no JWT): its writes stamp no session (140's trigger).
const asDeploy = { PGOPTIONS: '-c test.uid=none' }
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL|FAIL/.test(l)).slice(0, 6).join('\n')}`); throw e } }
const section = (file, re, what) => {
  const m = readFileSync(mig(file), 'utf8').match(re)
  if (!m) fail(`no ${what} in ${file}`)
  return m[0]
}
const notifications211 = `${section('211_linked_plans.sql', /-- ── A5\. notifications[\s\S]*?(?=-- ── A3\.)/, 'notifications section')}\nselect public.owner_lock_apply('public.notifications');`
const stamp140 = section('140_security_fixes.sql', /-- C ─+\n[\s\S]*?(?=-- D ─)/, 'section C')
const scenarios = (file, counted) => {
  const run = spawnSync('psql', [withDb(url, name), '-v', 'ON_ERROR_STOP=1', '-q', '-f', file], { encoding: 'utf8' })
  counted.n += (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
  if (run.status !== 0) throw Object.assign(new Error('scenarios failed'), { stderr: run.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE|error/.test(l)).join('\n') })
}

let code = 0
const name = `nf_${process.pid}_${Date.now() % 100000}`
const of217 = { n: 0 }, of223 = { n: 0 }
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
  step('223 first run', () => psql(a, ['-f', mig223], asDeploy))
  step('223 second run', () => psql(a, ['-f', mig223], asDeploy))
  step('217\'s scenarios on 223', () => scenarios(tests('notification-center/scenarios.sql'), of217))
  step('223\'s scenarios', () => scenarios(tests('notif-fix/scenarios.sql'), of223))
} catch (e) {
  code = 1
  if (e.stderr) console.error(e.stderr.toString())
} finally {
  if (!process.env.KEEP_DB) try { psql(url, ['-c', `drop database if exists ${name}`]) } catch { /* best effort */ }
}
if (code) process.exit(code)
console.log(`verify-db-notif-fix: static checks passed; 223 ran twice, 217's ${of217.n} scenarios still pass on it and ${of223.n} of its own passed`)
