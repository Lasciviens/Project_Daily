// Runs migration 220's scenarios (iPhone calendars in the app — owner, 07.12.2026: "take everything from apple
// calendar, it should be editible"; docs/features/calendar-plan.md) and, once it exists, 221's (the notices), on a
// throwaway Postgres: the live item chain as verify-db-item-details builds it (one-item/base.sql + repeat-days/base.sql
// and the real 135–215 with 208, the task-links and linked-plans seeds), then 220 twice, then — when 221 is there — the
// notification chain verify-db-icloud-import-notices stands on (its seeds layered on this chain, 212, 214, 217, 218) and 221 twice,
// and scripts/db-tests/icloud-import/scenarios.sql: the server-only tables closed to the browser, the exact address
// guard, a one-off read in (new, past at import, moved, renamed, deleted — future and past), the field-by-field newer
// side, a span over several days, an edit queued with its fields (never an area copy), the guards, the invitee Send
// (for exactly the change shown: the marks' waiting row and p_seen; a Send never parked by the drain),
// a delete and its Undo (only through Undo), held deletes, a repeating object asked, accepted and declined, its
// EXDATEs and overrides, the missed rule and the marks.
// Static checks first: one transaction, the walls (REVOKE, owner lock, no browser policy, search_path ''), and each
// function 220 re-creates is its migration's body with only 220's lines added.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-icloud-import.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const MIG = '220_icloud_import.sql'
const src = readFileSync(mig(MIG), 'utf8')
const fail = msg => { console.error(`verify-db-icloud-import: ${msg}`); process.exit(1) }
const fnOf = (text, name) => text.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`))?.[0] ?? ''

// ── Static ──────────────────────────────────────────────────────────────────
{
  const problems = []
  const sql = src.replace(/--.*$/gm, '')
  const outsideCron = sql.replace(/\$cron\$[\s\S]*?\$cron\$/g, '')
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/\bnet\.http_|vault\./i.test(outsideCron)) problems.push('a call outside the database outside the timer (a trigger never calls iCloud)')
  if (!/vault\.decrypted_secrets where name = 'ICLOUD_SYNC_SECRET'/.test(sql)) problems.push("the timer's secret isn't read from Vault at call time")
  const TABLES = ['icloud_import_calendars', 'icloud_import_events', 'icloud_import_days', 'icloud_import_series']
  for (const t of TABLES) {
    if (!new RegExp(`alter table public\\.${t} enable row level security`).test(sql)) problems.push(`${t}: no row level security`)
    if (!new RegExp(`revoke all on public\\.${t} from anon, authenticated`).test(sql)) problems.push(`${t}: not closed to the browser`)
    if (!new RegExp(`grant select, insert, update, delete on public\\.${t} to service_role`).test(sql)) problems.push(`${t}: no service-role grant`)
    if (!sql.includes(`owner_lock_apply('public.${t}')`)) problems.push(`${t}: no owner lock`)
    if (new RegExp(`create policy[^;]*on public\\.${t}`, 'i').test(sql)) problems.push(`${t}: a browser policy`)
    if (new RegExp(`grant [^;]*on public\\.${t} to [^;]*authenticated`, 'i').test(sql)) problems.push(`${t}: granted to the browser`)
    if (new RegExp(`trg_audit[^;]*on public\\.${t}`).test(sql)) problems.push(`${t}: audited (its address would reach audit_logs, which the browser reads)`)
  }
  // Every SECURITY DEFINER function: search_path '' (167's repeat_days_run keeps its own, as it was).
  for (const m of sql.matchAll(/create or replace function public\.(\w+)\(([^)]*)\)[\s\S]*?\n\$\$;/g)) {
    const body = m[0]
    if (/\nsecurity definer\n/.test(body) && !/\nset search_path = ''\n/.test(body) && m[1] !== 'repeat_days_run') {
      problems.push(`${m[1]}: SECURITY DEFINER without search_path ''`)
    }
  }
  // What the browser may call: the marks, the Send, the day rules (scoped inside), the item save and the app's call.
  const BROWSER = ['app_icloud_import_marks', 'app_icloud_import_confirm', 'icloud_import_day_rules', 'icloud_import_rule_ok',
    'app_save_item', 'app_repeat_days_today']
  for (const g of sql.matchAll(/grant execute on function public\.(\w+)\([^)]*\) to ([^;]+);/g)) {
    if (/authenticated/.test(g[2]) && !BROWSER.includes(g[1])) problems.push(`${g[1]} is granted to the browser`)
    if (/\banon\b/.test(g[2])) problems.push(`${g[1]} is granted to anon`)
  }
  for (const m of sql.matchAll(/create or replace function public\.(\w+)\(/g)) {
    if (!new RegExp(`revoke all on function public\\.${m[1]}\\(`).test(sql)
        && !['icloud_time_block_changed', 'icloud_schedule_block_changed', 'icloud_task_changed'].includes(m[1])) {
      problems.push(`${m[1]}: no revoke (every new function says who may call it)`)
    }
  }
  // The marks never carry an address, a UID or a version.
  const marks = fnOf(src, 'app_icloud_import_marks')
  const marksSelect = marks.slice(marks.indexOf('select m.entity'), marks.indexOf('from public.icloud_import_events m'))
  if (!marks || /\b(href|uid|etag|last_ics|sync_token)\b/.test(marksSelect) || /returns table \([^)]*\b(href|uid|etag)\b/.test(marks)) {
    problems.push('app_icloud_import_marks returns an address, a UID or a version')
  }
  if (!/where m\.user_id = \(select auth\.uid\(\)\)/.test(marks)) problems.push('app_icloud_import_marks is not scoped to the caller')
  // An address is compared exactly (never a prefix test alone): the guards build the value and compare it whole.
  for (const g of ['icloud_import_calendar_guard', 'icloud_import_object_guard']) {
    const body = fnOf(src, g)
    if (!/new\.href is distinct from v_(home|cal) \|\| v_seg/.test(body)) problems.push(`${g} doesn't compare the address it built, whole`)
  }
  if (/starts_with|like '[^']*%'/i.test(sql)) problems.push('a prefix test (starts_with / LIKE …%) — compare the exact value built')
  // Nothing queues while a change read from iCloud is applied; the restore is read from the call stack.
  for (const fn of ['icloud_time_block_changed', 'icloud_schedule_block_changed', 'icloud_task_changed']) {
    const body = fnOf(src, fn)
    const at = body.indexOf("current_setting('app.icloud_readback', true)")
    const imp = body.indexOf('public.icloud_import_')
    if (at < 0 || imp < 0 || imp < at) problems.push(`${fn}: the import branch must come after the read-back stop`)
  }
  if (!/\\nPL\/pgSQL function \(public\\\.\)\?\(app_restore_rows\|app_undo_steps\)\\\(jsonb,jsonb\\\) line \[0-9\]\+ at EXECUTE/.test(src)) {
    problems.push('the restore is not read from the call stack of app_restore_rows / app_undo_steps')
  }
  // Undo's two doors still insert with EXECUTE in their latest copies (the restore reads that line from the call stack).
  const migs = readdirSync(join(root, 'supabase/migrations')).filter(f => /^\d+_.*\.sql$/.test(f)).sort()
  for (const fn of ['app_restore_rows', 'app_undo_steps']) {
    const last = migs.filter(f => fnOf(readFileSync(mig(f), 'utf8'), fn)).pop()
    const body = last ? fnOf(readFileSync(mig(last), 'utf8'), fn) : ''
    if (!/execute format\('insert into %s/.test(body) || !/security invoker/.test(body)) problems.push(`${fn} (${last}) no longer inserts through EXECUTE as the caller`)
  }
  // The assistant never names these tables (a reviewed tool would).
  const aiDirs = ['supabase/functions/claude', 'src/features/ai'].map(d => join(root, d)).filter(existsSync)
  const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])
  for (const file of aiDirs.flatMap(walk)) {
    if (/icloud_import_/.test(readFileSync(file, 'utf8'))) problems.push(`${file.slice(root.length + 1)} names an icloud_import table`)
  }
  // Review fixes (07.12.2026). D1: an event is over at import by its end instant against now(), never by its day.
  const make = fnOf(src, 'icloud_import_make_item')
  if (!/if v_end_at <= now\(\) then/.test(make) || /<\s*p_today/.test(make)) problems.push('icloud_import_make_item decides D1 by the day, not by the end instant against now()')
  // IT021's words are neutral (a read-only calendar need not be a share).
  if (/shared read-only/i.test(sql) || (sql.match(/'This calendar is read-only: change it on the iPhone' using errcode = 'IT021'/g) ?? []).length !== 3) {
    problems.push("IT021 must say 'This calendar is read-only: change it on the iPhone' in its three guards")
  }
  // D11: the Send names the change shown (p_seen → 'changed', nothing set), and the marks name the row waiting.
  const confirm = fnOf(src, 'app_icloud_import_confirm')
  if (!/if p_seen is distinct from o\.requested_at then return 'changed'; end if;/.test(confirm)) {
    problems.push("app_icloud_import_confirm doesn't answer 'changed' for a Send whose p_seen is no longer the row waiting")
  }
  // p_seen is required (guardian review, 08.12.2026): no default, and a null is refused — never "whatever waits now".
  if (/p_seen timestamptz default/.test(confirm) || !/or p_seen is null then\s+raise exception[^;]*using errcode = '22023'/.test(confirm)) {
    problems.push('app_icloud_import_confirm takes a missing p_seen (it must refuse a null with 22023)')
  }
  if (!/waiting_entity text, waiting_id uuid, waiting_requested_at timestamptz\)/.test(marks)) problems.push("app_icloud_import_marks doesn't name the row waiting for a Send")
  if (!/create trigger trg_icloud_import_send_due\s+before update on public\.icloud_outbox/.test(sql)) problems.push('a confirmed row can be parked by the drain (trg_icloud_import_send_due)')
  if (problems.length) fail(`migration 220 has ${problems.join('; ')}`)
}

// 220's copies = their migration's bodies with only 220's lines added (an old line kept, in order and unchanged;
// the one changed line is named here).
{
  const CHANGED = new Map([
    ['  if v_minutes is not null and (v_minutes < 1 or v_minutes > 1440) then',
     "  if v_minutes is not null and (v_minutes < 1 or v_minutes > case when v_repeat is null or v_scope = 'day' then 527040 else 1440 end) then"],
  ])
  const same = (name, file, wantAdded) => {
    const live = fnOf(readFileSync(mig(file), 'utf8'), name).split('\n')
    const mine = fnOf(src, name).split('\n')
    if (live.length < 3 || mine.length < 3) fail(`no ${name} in ${file} or 220`)
    let i = 0
    const added = []
    for (const l of mine) {
      if (i < live.length && (l === live[i] || CHANGED.get(live[i]) === l)) i++
      else added.push(l)
    }
    if (i !== live.length) fail(`220's ${name} must keep every line of ${file}'s (stopped at: ${live[i]?.trim()})`)
    if (!added.every(l => /icloud_import|v_has_span|v_span_end|end_date|220|^\s*(--|end if;|raise exception|and |or |if |union$)/.test(l) || l.trim() === '')) {
      fail(`220's ${name} adds a line that is not 220's: ${added.find(l => !/icloud_import|v_has_span|v_span_end|end_date|220/.test(l))}`)
    }
    if (added.filter(l => l.trim() && !/^\s*--/.test(l)).length !== wantAdded) {
      fail(`220's ${name} adds ${added.filter(l => l.trim() && !/^\s*--/.test(l)).length} lines, expected ${wantAdded}:\n${added.join('\n')}`)
    }
  }
  same('app_save_item', '193_item_calendar_fields.sql', 14)
  same('icloud_time_block_changed', '193_item_calendar_fields.sql', 1)
  same('icloud_schedule_block_changed', '193_item_calendar_fields.sql', 1)
  same('icloud_task_changed', '175_icloud_switch.sql', 1)
  same('repeat_days_run', '167_training_week_rules.sql', 3)
  same('app_repeat_days_today', '156_repeat_days_as_tasks.sql', 1)
  // The timer: 176's condition, every line kept, plus the picked calendars.
  const cron = s => s.match(/body := jsonb_build_object\('action', 'cron'\)\n\s*\)\n(\s*where[\s\S]*?);\n\s*\$cron\$/)?.[1] ?? ''
  const c176 = cron(readFileSync(mig('176_icloud_readback.sql'), 'utf8'))
  const c220 = cron(src)
  if (!c176 || !c220.startsWith(c176) || !/icloud_import_calendars[\s\S]*ic\.picked/.test(c220.slice(c176.length))) {
    fail("the timer's condition must be 176's plus a picked iPhone calendar of a connected account")
  }
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-icloud-import: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const section = (file, re, what) => {
  const m = readFileSync(mig(file), 'utf8').match(re)
  if (!m) throw new Error(`verify-db-icloud-import: no ${what} in ${file}`)
  return m[1] ?? m[0]
}
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL/.test(l)).slice(0, 8).join('\n')}`); throw e } }
const runScenarios = (target, file) => {
  const run = spawnSync('psql', [target, '-v', 'ON_ERROR_STOP=1', '-q', '-f', file], { encoding: 'utf8' })
  const passed = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
  if (run.status !== 0) throw Object.assign(new Error('scenarios failed'), { stderr: run.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE|DETAIL/.test(l)).join('\n') })
  return passed
}

// The live chain (verify-db-item-details'), up to and with 215, and 208 in its place.
const skips = `${section('112_training_skips.sql', /CREATE TABLE IF NOT EXISTS public\.training_skips[\s\S]*?\n\);/, 'training_skips')}
alter table public.training_skips enable row level security;
create policy own on public.training_skips for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.training_skips to authenticated;`
const ruleSection = section('160_supplement_schedules.sql', /-- <repeat-rule>\n([\s\S]*?)-- <\/repeat-rule>/, '<repeat-rule> section')
const googleTasks = [
  section('071_google_tasks_integration.sql', /CREATE OR REPLACE FUNCTION public\.google_task_status_bucket\(p_status TEXT\)[\s\S]*?\n\$\$;/, 'google_task_status_bucket'),
  section('071_google_tasks_integration.sql', /CREATE OR REPLACE FUNCTION public\.stamp_google_local_edit\(\)[\s\S]*?\n\$\$;/, 'stamp_google_local_edit'),
  section('140_security_fixes.sql', /CREATE OR REPLACE FUNCTION public\.enqueue_google_tasks_outbox\(\)[\s\S]*?\n\$function\$;/, 'enqueue_google_tasks_outbox'),
  `create or replace function public.effective_user_id(p_user_id uuid) returns uuid language sql stable as $$
  select case when auth.role() = 'service_role' then p_user_id else auth.uid() end
$$;`,
].join('\n')
const bookkeeping160 = section('160_supplement_schedules.sql', /create or replace function public\.app_undo_bookkeeping\(p_table text\)[\s\S]*?\n\$\$;/, 'app_undo_bookkeeping')

let code = 0
const name = `ii_${process.pid}_${Date.now() % 100000}`
let passed = 0
const has221 = readdirSync(join(root, 'supabase/migrations')).find(f => /^221_.*\.sql$/.test(f))
psql(url, ['-c', `create database ${name}`])
try {
  const a = withDb(url, name)
  step('base', () => { psql(a, ['-f', join(root, 'scripts/db-tests/one-item/base.sql')]); psql(a, ['-f', join(root, 'scripts/db-tests/repeat-days/base.sql')]) })
  step('skips', () => psql(a, ['-c', skips]))
  step('google tasks', () => psql(a, ['-c', googleTasks]))
  for (const f of ['141_training_task_links.sql', '142_training_session_one_model.sql', '135_calendar_outbox.sql', '144_delete_with_undo.sql',
    '147_schedule_block_calendar_series.sql', '148_google_today_and_series_start.sql', '150_undo_save.sql', '151_undo_save_fixes.sql',
    '155_one_item.sql', '156_repeat_days_as_tasks.sql']) step(f, () => psql(a, ['-f', mig(f)]))
  step('160 rule', () => psql(a, ['-c', ruleSection]))
  step('160 bookkeeping', () => psql(a, ['-c', bookkeeping160]))
  step('162 column', () => psql(a, ['-c', 'alter table public.tasks add column if not exists project_id uuid']))
  for (const f of ['163_football.sql', '165_football_category.sql', '166_training_moves_recheck.sql', '167_training_week_rules.sql',
    '168_football_favourite.sql', '169_training_and_stock_fixes.sql', '171_icloud_credentials.sql', '172_calendar_prefs.sql',
    '173_icloud_events.sql', '174_icloud_events_safety.sql', '175_icloud_switch.sql', '176_icloud_readback.sql', '177_icloud_every_event.sql',
    '178_icloud_games_area.sql']) step(f, () => psql(a, ['-f', mig(f)]))
  step('before 179', () => psql(a, ['-c', 'alter table public.hevy_workouts add column if not exists description text']))
  for (const f of ['179_icloud_workouts.sql', '180_task_labels.sql', '183_item_time_zones.sql', '186_item_places.sql',
    '193_item_calendar_fields.sql']) step(f, () => psql(a, ['-f', mig(f)]))
  step('208', () => psql(a, ['-1', '-f', mig('208_google_calendar_off.sql')]))
  step('task-links seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/task-links/seed.sql')]))
  step('210', () => psql(a, ['-f', mig('210_task_links.sql')]))
  step('211 seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/linked-plans/seed.sql')]))
  step('211', () => psql(a, ['-f', mig('211_linked_plans.sql')]))
  step('215', () => psql(a, ['-f', mig('215_item_details.sql')]))
  step('seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/icloud-import/seed.sql')]))
  step('snapshot before 220', () => psql(a, ['-c', `create table public.t_before220 as
    select id, status, title, due_date from public.tasks;
    create table public.t_blocks_before220 as select id, date, start_time, duration_minutes from public.time_blocks`]))
  step('220 first run', () => psql(a, ['-1', '-f', mig(MIG)]))
  step('220 second run', () => psql(a, ['-1', '-f', mig(MIG)]))
  if (has221) {
    // What 221 stands on beyond this chain (verify-db-icloud-import-notices' setup; 211's notifications ran above).
    // These seeds meet tables this chain made already:
    // a policy is made anew rather than twice, and a table this chain has already gets the seed's columns it lacks.
    const columnsToo = sql => sql.replace(/create table if not exists (public\.\w+) \(([\s\S]*?)\n\);/g, (all, t, body) => `${all}\n${
      body.split('\n').map(l => l.trim().replace(/,$/, '')).filter(l => /^[a-z_]+\s/.test(l) && !/^(constraint|unique|primary|check|foreign)\s/.test(l))
        .map(l => `alter table ${t} add column if not exists ${l.replace(/ not null/g, '')};`).join('\n')}`)
    const onTop = sql => columnsToo(sql)
      .replace(/create policy (\w+) on public\.%I/g, 'drop policy if exists $1 on public.%1$I; create policy $1 on public.%1$I')
      .replace(/^create policy (\w+) on (public\.\w+)/gm, 'drop policy if exists $1 on $2;\ncreate policy $1 on $2')
    const seed = f => onTop(readFileSync(join(root, 'scripts/db-tests', f), 'utf8'))
    // Its pg_cron stand-in is this chain's own already (176's): the seed from its Vault and pg_net stand-ins on.
    const notificationsSeed = readFileSync(join(root, 'scripts/db-tests/notifications/seed.sql'), 'utf8')
    const notificationsRest = notificationsSeed.slice(notificationsSeed.indexOf('create schema if not exists vault;'))
    if (notificationsRest.length === notificationsSeed.length) fail('notifications/seed.sql has no Vault part')
    step('notifications seed', () => psql(a, ['-c', onTop(notificationsRest)]))
    for (const f of ['091_psn_tokens.sql', '101_psn_npsso_expiry.sql', '119_media_follows.sql']) step(f, () => psql(a, ['-f', mig(f)]))
    step('older grants', () => psql(a, ['-c', 'grant select, insert, update, delete on public.psn_tokens, public.media_follows, public.media_follow_events to authenticated, service_role']))
    step('212', () => psql(a, ['-f', mig('212_notifications.sql')]))
    step('214', () => psql(a, ['-f', mig('214_psn_sign_in_notice.sql')]))
    step('center seed', () => psql(a, ['-c', seed('notification-center/seed.sql')]))
    step('217', () => psql(a, ['-f', mig('217_notification_center.sql')]))
    step('media seed', () => psql(a, ['-c', seed('media-alerts/seed.sql')]))
    step('218', () => psql(a, ['-f', mig('218_media_alerts.sql')]))
    step('221 first run', () => psql(a, ['-1', '-f', mig(has221)]))
    step('221 second run', () => psql(a, ['-1', '-f', mig(has221)]))
  }
  // The timer's condition is text inside cron.schedule (no pg_cron here): run it, so it parses against the real tables.
  step('timer condition', () => {
    const when = src.match(/body := jsonb_build_object\('action', 'cron'\)\n\s*\)\n(\s*where[\s\S]*?);\n\s*\$cron\$/)?.[1]
    psql(a, ['-c', `select count(*) from (select 1 ${when}) x`])
  })
  step('scenarios', () => { passed = runScenarios(a, join(root, 'scripts/db-tests/icloud-import/scenarios.sql')) })
} catch (e) {
  code = 1
  if (e.stderr) console.error(e.stderr.toString())
} finally {
  if (!process.env.KEEP_DB) try { psql(url, ['-c', `drop database if exists ${name}`]) } catch { /* best effort */ }
}
if (code) process.exit(code)
if (passed < 60) { console.error(`verify-db-icloud-import: only ${passed} scenarios reported ok`); process.exit(1) }
console.log(`verify-db-icloud-import: static checks passed; on the live item chain (135–215, 208) 220 ran twice${has221 ? `, ${has221.slice(0, 3)} twice` : ''} and ${passed} scenarios passed`)
