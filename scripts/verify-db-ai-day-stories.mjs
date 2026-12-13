// Runs migration 226's scenarios (your day's story: ai_day_stories, the notice kind day_story_ready and its producer
// notify_day_story, the nightly story timer and the check timer made again) on a throwaway Postgres. ai_day_stories
// holds a link to an outside service (Anthropic's batch id) that the claude function reads back and acts on, so the
// question everywhere is: can anyone but the service role write it, or even read it? Does the producer write only the
// verified user's ready story, once a day? Do the timers send the credential the function checks, and does the check
// stay quiet when nothing waits?
// Two databases, each built as verify-db-icloud-import-notices builds its own (one-item/base.sql, notifications/seed.sql,
// the real 091/101/119, 211's notifications section, the real 212, 214, notification-center/seed.sql, the real 217,
// media-alerts/seed.sql, the real 218, icloud-import-notices/seed.sql, the real 221), then this folder's base.sql and
// the real 226 applied twice (the second run must leave the catalogue as the first did):
//   · with the grants Supabase gave every new table and function before 30.10.2026: 226's own revokes must keep the
//     browser out;
//   · without them (production now): 226's own grants must be enough.
// Static checks first. With no database URL (a laptop without Postgres) it runs them and passes.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-ai-day-stories.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL.
import { createHmac } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const FILE = '226_ai_day_stories.sql'
const fail = msg => { console.error(`verify-db-ai-day-stories: ${msg}`); process.exit(1) }
const noComments = text => text.replace(/--.*$/gm, '')
const statementsOf = text => noComments(text).split(';').map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean)
const flat = s => s.replace(/\s+/g, ' ').trim()

// The browser's columns (the plan's §4; Part C's Diary card reads them).
const BROWSER_COLUMNS = ['id', 'user_id', 'day', 'made_by', 'status', 'failure', 'content', 'previous_content', 'previous_ready_at', 'facts', 'call_id', 'created_at', 'ready_at', 'pushed_at']

// Static.
{
  const src = readFileSync(mig(FILE), 'utf8')
  const sql = noComments(src)
  const stmts = statementsOf(src)
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/drop (table|column)/i.test(sql)) problems.push('a drop of a table or a column')
  if (/delete from public\.notifications/i.test(sql)) problems.push('a delete of notices')
  if (/alter table public\.notifications add column/i.test(sql)) problems.push('a new column on notifications (no free text, no URL)')
  const tables = [...sql.matchAll(/create table (?:if not exists )?public\.(\w+)/gi)].map(m => m[1])
  if (tables.join() !== 'ai_day_stories') problems.push(`creates ${tables.join(', ') || 'no table'} (expected ai_day_stories)`)
  if (!/create table if not exists public\.ai_day_stories \([\s\S]*?\n\);\s*alter table public\.ai_day_stories enable row level security;/i.test(sql)) problems.push('no row level security right after the table')
  if (!/select public\.owner_lock_apply\('public\.ai_day_stories'\);/i.test(sql)) problems.push('no owner_lock_apply')
  if (!stmts.includes('revoke all on public.ai_day_stories from anon, authenticated')) problems.push('no "revoke all … from anon, authenticated" before the grants')
  if (!stmts.includes('grant select, insert, update, delete on public.ai_day_stories to service_role')) problems.push('no service-role grant')
  const toApp = stmts.filter(s => /^grant .* on (table )?public\.ai_day_stories to .*\bauthenticated\b/i.test(s))
  if (toApp.length !== 1 || !/^grant select \(([a-z_, ]+)\) on public\.ai_day_stories to authenticated$/i.test(toApp[0])) problems.push(`the browser's grant is "${toApp.join(' | ')}" (expected one column-list select)`)
  else {
    const cols = toApp[0].match(/\(([^)]+)\)/)[1].split(',').map(c => c.trim())
    if (cols.join() !== BROWSER_COLUMNS.join()) problems.push(`the browser's columns are ${cols.join(', ')} (the plan's list: ${BROWSER_COLUMNS.join(', ')})`)
  }
  if (stmts.some(s => /^grant .* on (table )?public\.ai_day_stories to .*\banon\b/i.test(s))) problems.push('a grant to anon')
  const cmds = [...sql.matchAll(/create policy "[^"]+" on public\.ai_day_stories\s+for (\w+) to authenticated/gi)].map(m => m[1].toLowerCase()).join()
  if (cmds !== 'select') problems.push(`policies for ${cmds || 'nothing'} (expected select only)`)
  if ((sql.match(/create policy "[^"]+" on public\.ai_day_stories\b/gi) || []).length !== 1) problems.push('a policy the check above does not read')
  if (!/using \(\(select auth\.uid\(\)\) = user_id\)/.test(sql)) problems.push('the read policy is not ((select auth.uid()) = user_id)')
  if (/create trigger/i.test(sql)) problems.push('a trigger (server-written bookkeeping: no audit)')
  if (!/user_id\s+uuid not null references auth\.users\(id\) on delete cascade,/i.test(sql)) problems.push('user_id is not "uuid not null references auth.users(id) on delete cascade" without a default')
  if (!/constraint ai_day_stories_once unique \(user_id, day\)/i.test(sql)) problems.push('no unique (user_id, day)')
  if (!/constraint ai_day_stories_ready_has_text check \(status <> 'ready' or content is not null\)/i.test(sql)) problems.push('a ready story may have no text')
  if (!/batch_id\s+text check \(batch_id is null or batch_id ~ '\^\[A-Za-z0-9_-\]\{1,100\}\$'\)/i.test(sql)) problems.push('batch_id has no CHECK on its characters')
  for (const [col, max] of [['failure', 300], ['content', 4000], ['previous_content', 4000]]) {
    if (!new RegExp(`${col}\\s+text check \\(${col} is null or \\(char_length\\(${col}\\) <= ${max} and ${col} ~ '\\\\S'\\)\\)`).test(sql)) problems.push(`${col} is not bounded to ${max} characters with one that is not a space`)
  }
  if (/\bnet\.http_|vault\./i.test(sql.replace(/\$cron\$[\s\S]*?\$cron\$/g, ''))) problems.push('a call outside the database or a secret outside the timers')

  // Functions: search_path '', revoked, no SECURITY DEFINER; the producer the service role's only.
  for (const f of sql.matchAll(/create or replace function (public\.\w+)\(([^)]*)\)/g)) {
    const body = sql.slice(f.index, sql.indexOf('$$;', f.index))
    const args = f[2].replace(/\bp_\w+\s+/g, '').replace(/\s+default\s+[^,]+/g, '').replace(/\s+/g, ' ').trim()
    if (!/set search_path = ''/.test(body)) problems.push(`${f[1]} without search_path ''`)
    if (!flat(sql).includes(`revoke all on function ${f[1]}(${args})`)) problems.push(`no revoke for ${f[1]}(${args})`)
    if (/security definer/.test(body)) problems.push(`${f[1]} is SECURITY DEFINER (nothing here needs it)`)
  }
  if (!/revoke all on function public\.notify_day_story\(uuid, uuid\) from public, anon, authenticated;\s*grant execute on function public\.notify_day_story\(uuid, uuid\) to service_role;/.test(sql)) {
    problems.push('notify_day_story is not the service role\'s only')
  }
  const producer = sql.match(/create or replace function public\.notify_day_story[\s\S]*?\$\$;/)?.[0] ?? ''
  if (!/security invoker/.test(producer)) problems.push('notify_day_story is not SECURITY INVOKER')
  if (!/where s\.id = p_story and s\.user_id = p_user and s\.status = 'ready';/.test(producer)) problems.push('notify_day_story does not read the story by its id, its user and ready')
  if (!/public\.notify_row\(p_user, 'day_story_ready', null, null, null, v_day, 'day_story_ready:' \|\| to_char\(v_day, 'YYYY-MM-DD'\)\)/.test(producer)) {
    problems.push('notify_day_story does not write codes only (no link, no service, the day, one key per day)')
  }
  if (/content|facts|failure/.test(producer.replace(/--.*$/gm, ''))) problems.push('notify_day_story reads the story\'s text')

  // The kind in the four lists (the registry comparison itself is verify-db-notification-center's).
  const list = re => (sql.match(re)?.[1] ?? '').match(/'(\w+)'/g)?.map(x => x.slice(1, -1)) ?? []
  if (!list(/notifications_kind_check check \(kind in \(([^)]*)\)\)/).includes('day_story_ready')) problems.push('day_story_ready is not in notifications_kind_check')
  if (!list(/notification_prefs_kind_check check \(kind in \(([^)]*)\)\)/).includes('day_story_ready')) problems.push('day_story_ready is not in notification_prefs_kind_check')
  if (!/when 'day_story_ready'\s+then link_kind is null and link_id is null and service is null and due_on is not null/.test(sql)) problems.push('day_story_ready\'s shape is not "no link, no service, a day"')
  if (!/when 'day_story_ready'\s+then 'in_app'/.test(sql)) problems.push('day_story_ready is not In app by default (owner, 13.12.2026)')
  // 221's lists are carried forward: every kind and link kind it allowed is still allowed.
  const m221 = noComments(readFileSync(mig('221_icloud_import_notices.sql'), 'utf8'))
  for (const [name, re] of [['notifications_kind_check', /notifications_kind_check check \(kind in \(([^)]*)\)\)/],
    ['notification_prefs_kind_check', /notification_prefs_kind_check check \(kind in \(([^)]*)\)\)/],
    ['notifications_link_kind_check', /notifications_link_kind_check check \(link_kind in \(([^)]*)\)\)/]]) {
    const now = list(re)
    const before = (m221.match(re)?.[1] ?? '').match(/'(\w+)'/g)?.map(x => x.slice(1, -1)) ?? []
    const lost = before.filter(k => !now.includes(k))
    if (!before.length || !now.length) problems.push(`${name} not found in 221 or 226`)
    else if (lost.length) problems.push(`${name} lost ${lost.join(', ')} (221's)`)
  }
  const shape221 = flat(m221.match(/notifications_shape check \(coalesce\(case kind([\s\S]*?)\s+else false/)?.[1] ?? 'x')
  const shape226 = flat(sql.match(/notifications_shape check \(coalesce\(case kind([\s\S]*?)\s+else false/)?.[1] ?? '')
  if (!shape226.startsWith(shape221)) problems.push('the shape does not keep 221\'s cases word for word')
  const defaults221 = flat(m221.match(/select case p_kind([\s\S]*?)else 'in_app' end/)?.[1] ?? 'x')
  const defaults226 = flat(sql.match(/select case p_kind([\s\S]*?)else 'in_app' end/)?.[1] ?? '')
  if (!defaults226.startsWith(defaults221)) problems.push('notification_default_channel does not keep 221\'s defaults word for word')

  // The timers.
  const timers = [...sql.matchAll(/cron\.schedule\('([a-z-]+)', '([^']+)', \$cron\$([\s\S]*?)\$cron\$\)/g)]
  if (timers.map(t => t[1]).join() !== 'lascis-ai-day-story,lascis-ai-report-check') problems.push(`timers ${timers.map(t => t[1]).join() || 'none'}`)
  for (const [, name, , body] of timers) {
    if (!/from vault\.decrypted_secrets where name = 'PUSH_CRON_SECRET'/.test(body)) problems.push(`${name} does not read PUSH_CRON_SECRET from Vault inside the job`)
    if (!/extensions\.hmac\('claude-schedule-v1', decrypted_secret, 'sha256'\)/.test(body)) problems.push(`${name} does not derive its credential with hmac and the label claude-schedule-v1`)
    if (/'x-cron-secret'/.test(body)) problems.push(`${name} sends the shared secret itself`)
  }
  const story = timers.find(t => t[1] === 'lascis-ai-day-story')
  if (story && (story[2] !== '20 2-8 * * *' || !/body := jsonb_build_object\('action', 'story_make'\)\s*\);\s*$/.test(story[3]))) {
    problems.push('the story timer is not \'20 2-8 * * *\' with only { action: story_make }')
  }
  for (const name of ['lascis-ai-day-story', 'lascis-ai-report-check']) {
    if (!new RegExp(`if exists \\(select 1 from cron\\.job where jobname = '${name}'\\) then\\s+perform cron\\.unschedule\\('${name}'\\);\\s+end if;\\s+perform cron\\.schedule\\('${name}'`).test(sql)) problems.push(`${name} is not unscheduled before it is scheduled`)
  }
  if (!/if to_regclass\('cron\.job'\) is null then\s+raise notice [^;]+;\s+return;\s+end if;/.test(sql)) problems.push('the timers have no guard for a database without pg_cron')
  // The check timer: 204's lines word for word, plus the day stories' one.
  const checkOf = text => text.match(/perform cron\.schedule\('lascis-ai-report-check', '\*\/15 \* \* \* \*', \$cron\$([\s\S]*?)\$cron\$\);/)?.[1]
  const check204 = checkOf(readFileSync(mig('204_ai_learning.sql'), 'utf8'))
  const check226 = checkOf(src)
  const extra = "\n       or exists (select 1 from public.ai_day_stories r where (r.status = 'queued' and r.created_at > now() - interval '27 hours') or (r.push_due and r.pushed_at is null));\n  "
  if (!check204 || !check226 || check226 !== check204.replace(/;\n {2}$/, '') + extra) problems.push('the check timer is not 204\'s lines word for word plus the day stories\' line')

  // The deploy's own assertions.
  for (const need of ['the browser can write ai_day_stories', 'the browser can read a server-only column of ai_day_stories', 'a signed-out caller reaches ai_day_stories',
    'ai_day_stories has a policy that lets someone write', 'ai_day_stories has no row level security or no owner lock', 'the browser can call notify_day_story']) {
    if (!src.includes(`'Migration 226 assertion failed: ${need}'`)) problems.push(`no assertion that ${need}`)
  }
  if (problems.length) fail(`migration 226 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-ai-day-stories: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
// Roles belong to the whole server, and other database checks create and alter the same ones at the same time (the
// run-all job starts several at once): Postgres then answers "tuple concurrently updated". A role step is simply tried again.
const psqlRetry = (u, args) => {
  for (let i = 0; ; i++) {
    try { return psql(u, args) } catch (e) {
      if (i >= 8 || !/concurrently updated|deadlock detected/.test(String(e.stderr))) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200 + 150 * i)
    }
  }
}
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /FAIL|ERROR|LINE|CONTEXT|DETAIL/.test(l)).slice(0, 8).join('\n')}`); throw e } }
const notifications211 = (() => {
  const s = readFileSync(mig('211_linked_plans.sql'), 'utf8')
  const m = s.match(/-- ── A5\. notifications[\s\S]*?(?=-- ── A3\.)/)
  if (!m) fail('no notifications section in 211')
  return `${m[0]}\nselect public.owner_lock_apply('public.notifications');`
})()
// What the timers must send: computed here, outside the database, from the secret notifications/seed.sql puts in Vault.
const expectedKey = createHmac('sha256', 'test-cron-secret').update('claude-schedule-v1').digest('hex')
const runScenarios = target => {
  const run = spawnSync('psql', [target, '-v', 'ON_ERROR_STOP=1', '-v', `expected_key=${expectedKey}`, '-q', '-f', join(root, 'scripts/db-tests/ai-day-stories/scenarios.sql')], { encoding: 'utf8' })
  const passed = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
  if (run.status !== 0) throw Object.assign(new Error('scenarios failed'), { stderr: run.stderr.split('\n').filter(l => !/NOTICE:  ok/.test(l)).slice(0, 12).join('\n') })
  return passed
}

// Everything 226 makes or changes, as the catalogue holds it, in one sorted text: the same after a second run, or 226 is
// not safe to re-run.
const FINGERPRINT = `
select coalesce(string_agg(x, E'\\n' order by x), '') from (
  select 'policy ' || policyname || ' ' || permissive || ' ' || roles::text || ' ' || cmd || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '')
    from pg_policies where schemaname = 'public' and tablename = 'ai_day_stories'
  union all
  select 'table rls=' || c.relrowsecurity || ' force=' || c.relforcerowsecurity from pg_class c where c.oid = 'public.ai_day_stories'::regclass
  union all
  select 'grant ' || a.grantee::regrole || ' ' || a.privilege_type from pg_class c, aclexplode(c.relacl) a where c.oid = 'public.ai_day_stories'::regclass
  union all
  select 'colgrant ' || at.attname || ' ' || a.grantee::regrole || ' ' || a.privilege_type
    from pg_attribute at, aclexplode(at.attacl) a where at.attrelid = 'public.ai_day_stories'::regclass and at.attacl is not null
  union all
  select 'column ' || a.attnum || ' ' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull || ' ' || coalesce(pg_get_expr(d.adbin, d.adrelid), '')
    from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where a.attrelid = 'public.ai_day_stories'::regclass and a.attnum > 0 and not a.attisdropped
  union all
  select 'constraint ' || conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) from pg_constraint
   where conrelid in ('public.ai_day_stories'::regclass, 'public.notifications'::regclass, 'public.notification_prefs'::regclass)
  union all
  select 'index ' || indexdef from pg_indexes where schemaname = 'public' and tablename = 'ai_day_stories'
  union all
  select 'function ' || p.oid::regprocedure || ' ' || p.prosecdef || ' ' || coalesce(p.proconfig::text, '') || ' ' || coalesce(p.proacl::text, '') || ' ' || md5(p.prosrc)
    from pg_proc p where p.oid in ('public.notify_day_story(uuid, uuid)'::regprocedure, 'public.notification_default_channel(text)'::regprocedure)
  union all
  select 'timer ' || jobname || ' ' || schedule || ' ' || command from cron.job where jobname in ('lascis-ai-day-story', 'lascis-ai-report-check')
) t(x)`

const OLD_DEFAULTS = [
  '-c', 'alter default privileges in schema public grant all on tables to anon, authenticated, service_role',
  '-c', 'alter default privileges in schema public grant execute on functions to anon, authenticated, service_role',
]
const suites = [
  { key: 'old', db: `t226a_${process.pid}`, before: OLD_DEFAULTS },
  { key: 'now', db: `t226b_${process.pid}`, before: [] },
]
let code = 0
const done = {}
for (const s of suites) {
  psql(url, ['-c', `create database ${s.db}`])
  try {
    const a = withDb(url, s.db)
    step(`${s.key}: one-item base`, () => psqlRetry(a, ['-f', join(root, 'scripts/db-tests/one-item/base.sql')]))
    step(`${s.key}: notifications seed`, () => psqlRetry(a, ['-f', join(root, 'scripts/db-tests/notifications/seed.sql')]))
    for (const f of ['091_psn_tokens.sql', '101_psn_npsso_expiry.sql', '119_media_follows.sql']) step(`${s.key}: ${f}`, () => psql(a, ['-f', mig(f)]))
    step(`${s.key}: older grants`, () => psql(a, ['-c', 'grant select, insert, update, delete on public.psn_tokens, public.media_follows, public.media_follow_events to authenticated, service_role']))
    step(`${s.key}: 211 notifications`, () => psql(a, ['-c', notifications211]))
    step(`${s.key}: 212`, () => psql(a, ['-f', mig('212_notifications.sql')]))
    step(`${s.key}: 214`, () => psql(a, ['-f', mig('214_psn_sign_in_notice.sql')]))
    step(`${s.key}: center seed`, () => psql(a, ['-f', join(root, 'scripts/db-tests/notification-center/seed.sql')]))
    step(`${s.key}: 217`, () => psql(a, ['-f', mig('217_notification_center.sql')]))
    step(`${s.key}: media seed`, () => psqlRetry(a, ['-f', join(root, 'scripts/db-tests/media-alerts/seed.sql')]))
    step(`${s.key}: 218`, () => psql(a, ['-f', mig('218_media_alerts.sql')]))
    step(`${s.key}: import seed`, () => psqlRetry(a, ['-f', join(root, 'scripts/db-tests/icloud-import-notices/seed.sql')]))
    step(`${s.key}: 221`, () => psql(a, ['-f', mig('221_icloud_import_notices.sql')]))
    step(`${s.key}: base`, () => psqlRetry(a, ['-f', join(root, 'scripts/db-tests/ai-day-stories/base.sql')]))
    if (s.before.length) step(`${s.key}: old default grants`, () => psql(a, s.before))
    step(`${s.key}: 226`, () => psql(a, ['-f', mig(FILE)]))
    const first = step(`${s.key}: fingerprint`, () => psql(a, ['-At', '-c', FINGERPRINT]))
    step(`${s.key}: 226 again`, () => psql(a, ['-f', mig(FILE)]))
    const second = psql(a, ['-At', '-c', FINGERPRINT])
    if (first.split('\n').length < 40) throw Object.assign(new Error('fingerprint'), { stderr: `ERROR: the catalogue fingerprint has only ${first.split('\n').length} lines (it read nothing?)` })
    if (first !== second) {
      const x = new Set(first.split('\n')), y = new Set(second.split('\n'))
      const diff = [...second.split('\n').filter(l => !x.has(l)).map(l => `+ ${l}`), ...first.split('\n').filter(l => !y.has(l)).map(l => `- ${l}`)]
      throw Object.assign(new Error('not idempotent'), { stderr: `ERROR: a second run of 226 changed the database:\n${diff.slice(0, 12).map(l => `DETAIL: ${l}`).join('\n')}` })
    }
    done[s.key] = step(`${s.key}: scenarios`, () => runScenarios(a))
  } catch (e) {
    code = 1
    if (e.stderr) console.error(e.stderr.toString())
  } finally {
    if (!process.env.KEEP_DB) try { psql(url, ['-c', `drop database if exists ${s.db}`]) } catch { /* best effort */ }
  }
  if (code) break
}
if (code) process.exit(code)
console.log(`verify-db-ai-day-stories: static checks passed; 226 ran twice on two databases and left each as its first run did; ${done.old} scenarios passed with the old default grants and ${done.now} without them`)
