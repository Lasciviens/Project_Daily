// Runs migration 248's scenarios (a connection that has quietly stopped says so: the one model, the daily check, the
// settling, the cards' read) on a throwaway Postgres built from EVERY migration (scripts/db-tests/every-migration.mjs on
// definer-path/base.sql): the model reads eleven features' tables, so it is tested on the real ones. 248 runs twice,
// then connection-watch/scenarios.sql in one transaction that is rolled back.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-connection-watch.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrationRunner } from './db-tests/every-migration.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const migDir = join(root, 'supabase/migrations')
const mig = f => join(migDir, f)
const mig248 = mig('248_connection_watch.sql')
const fail = msg => { console.error(`verify-db-connection-watch: ${msg}`); process.exit(1) }

// Static: one transaction, nothing dropped but what it makes again, no outside call, no text column, one function for
// the browser; 242's lists kept; the codes are the same in the model, the notice's shape and the registry.
{
  const bare = s => s.replace(/--.*$/gm, '')
  const sql = bare(readFileSync(mig248, 'utf8')), before = bare(readFileSync(mig('242_digital_release.sql'), 'utf8'))
  const ts = readFileSync(join(root, 'src/features/notifications/notificationKinds.ts'), 'utf8')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/drop (table|column|function|policy|trigger)/i.test(sql.replace(/drop trigger if exists (trg_\w+_last_ok) on (public\.\w+);\s*create trigger \1 /g, ''))) problems.push('a drop of a table, column, function, policy or trigger (but the two it makes again)')
  if (/\bnet\.http_|\bvault\./i.test(sql)) problems.push('an outside call or a secret (the check only reads the database)')
  if (/delete from/i.test(sql)) problems.push('a delete (a notice is archived, never deleted)')
  if (/alter table public\.notifications add column/i.test(sql)) problems.push('a new column on notifications (no free text, no URL)')
  // Error texts are only asked whether there is one.
  if (/last_error(?! is (?:not )?null)/.test(sql.replace(/(?:raise exception|comment on) [^;]*;/g, ''))) problems.push('a service\'s error text is read')

  // Rights: every function closed to everyone first; the browser gets connections_status() alone, the one DEFINER.
  const made = [...sql.matchAll(/create or replace function (public\.\w+)\(([^)]*)\)/g)]
  for (const f of made) {
    const body = sql.slice(f.index, sql.indexOf('$$;', f.index))
    const args = f[2].replace(/\bp_\w+\s+/g, '').replace(/\s+default\s+[^,]+(\(\))?/g, '').replace(/\s+/g, ' ').trim()
    if (!/set search_path = ''/.test(body)) problems.push(`${f[1]} without search_path ''`)
    if (!sql.includes(`revoke all on function ${f[1]}(${args})`)) problems.push(`no revoke for ${f[1]}(${args})`)
    if (/security definer/.test(body) !== (f[1] === 'public.connections_status')) problems.push(`${f[1]}: only connections_status() is SECURITY DEFINER`)
  }
  const browser = [...sql.matchAll(/grant execute on function (public\.\w+\([^)]*\)) to [^;]*authenticated/g)].map(m => m[1]).sort().join(' ')
  if (browser !== 'public.connections_status() public.notification_default_channel(text)') problems.push(`the browser may call ${browser}`)
  const status = sql.slice(sql.indexOf('function public.connections_status()'), sql.indexOf('$$;', sql.indexOf('function public.connections_status()')))
  if (!/returns table \(connection text, last_worked_at timestamptz, silent_days integer, stopped boolean\)/.test(status)
    || !/public\.connection_watch\(\(select auth\.uid\(\)\), now\(\)\)/.test(status) || !/\(select public\.is_app_user\(\)\)/.test(status)) {
    problems.push('connections_status() answers something else than the caller\'s own code, time, limit and yes or no')
  }

  // 242's lists: every line of them is still here, and only connection_stopped joined.
  const list = (s, re) => (s.match(re)?.[1] ?? '').match(/'(\w+)'/g)?.map(x => x.slice(1, -1)) ?? []
  for (const [name, re] of [['kinds', /notifications_kind_check check \(kind in \(([^)]*)\)\)/], ['prefs', /notification_prefs_kind_check check \(kind in \(([^)]*)\)\)/]]) {
    if (list(sql, re).join() !== [...list(before, re), 'connection_stopped'].join()) problems.push(`the ${name} are not 242's plus connection_stopped`)
  }
  if (list(sql, /link_kind_check check \(link_kind in \(([^)]*)\)\)/).join() !== list(before, /link_kind_check check \(link_kind in \(([^)]*)\)\)/).join()) problems.push('the link kinds changed')
  const linesOf = (s, from, to) => { const i = s.indexOf(from); return s.slice(i, s.indexOf(to, i)).split('\n').map(l => l.trim()).filter(Boolean) }
  for (const [name, from, to] of [['shape', 'add constraint notifications_shape', 'else false end'], ['default channels', 'function public.notification_default_channel', '$$;']]) {
    const now = new Set(linesOf(sql, from, to)), lost = linesOf(before, from, to).filter(l => !now.has(l))
    if (lost.length) problems.push(`the ${name} lost lines of 242's: ${JSON.stringify(lost)}`)
  }

  // One set of codes: what the model watches (but the check itself) = the notice's services = the registry's = the page's.
  const sorted = a => [...a].sort().join(',')
  const watched = [...(sql.match(/watched \(connection, silent_days\) as \(values([\s\S]*?)\n {2}\)/)?.[1] ?? '').matchAll(/\('(\w+)', \d+\)/g)].map(m => m[1])
  const traces = [...sql.slice(sql.indexOf('trace (connection, since, worked)'), sql.indexOf('from watched w left join trace')).matchAll(/select '(\w+)',/g)].map(m => m[1])
  const shape = list(sql, /when 'connection_stopped'[\s\S]*?service in \(([^)]*)\)/)
  const services = list(sql, /notifications_service_check check \(service in \(([^)]*)\)\)/)
  const registry = [...(ts.match(/NOTICE_WATCHED: [^=]*= \{([\s\S]*?)\n\}/)?.[1] ?? '').matchAll(/^ {2}(\w+): \[/gm)].map(m => m[1])
  const names = [...(ts.match(/NOTICE_SERVICE_NAMES: Record<NoticeService, string> = \{([^}]*)\}/)?.[1] ?? '').matchAll(/(\w+): '/g)].map(m => m[1])
  const page = list(readFileSync(join(root, 'src/features/developer/connectionWatch.ts'), 'utf8'), /WATCHED = \[([^\]]*)\]/)
  const noCheck = a => a.filter(c => c !== 'daily_check')
  if (watched.length !== 10 || sorted(traces) !== sorted(watched) || sorted(page) !== sorted(watched)) problems.push(`the codes differ: model ${sorted(watched)}, traces ${sorted(traces)}, page ${sorted(page)}`)
  if (sorted(shape) !== sorted(noCheck(watched)) || sorted(registry) !== sorted(shape)) problems.push(`the notice's connections differ: shape ${sorted(shape)}, registry ${sorted(registry)}`)
  if (sorted(services) !== sorted(names) || services.includes('daily_check')) problems.push(`the services differ: SQL ${sorted(services)}, registry ${sorted(names)}`)
  if (watched.includes('strava') || shape.includes('strava')) problems.push('Strava is watched (owner, 24.12.2026: "Skip Strava")')
  // Every time a browser may write is checked where it is read, and the last guard stands over all of them.
  for (const [t, n] of [['r.synced_at', 1], ['l.synced_at', 1], ['w.last_ok_at', 1], ['a.updated_at', 1], ['j.updated_at', 1], ['e.created_at', 1], ['b.created_at', 1], ['t.worked', 1], ['t.since', 1]]) {
    if (sql.split(`isfinite(${t}) and ${t} <= p_now + interval '1 hour'`).length - 1 !== n) problems.push(`${t} is not checked to be a real moment, not ahead of now`)
  }
  // The check runs after the night's prices and before the morning push.
  if (!/cron\.schedule\('lascis-connections-check', '50 5 \* \* \*'/.test(sql)) problems.push('the daily check is not at 05:50 UTC')
  if (problems.length) fail(`migration 248 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-connection-watch: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 })
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL|FAIL/.test(l)).slice(0, 6).join('\n')}`); throw e } }

let code = 0
let passed = 0
const name = `cw_${process.pid}_${Date.now() % 100000}`
const scratch = mkdtempSync(join(tmpdir(), 'connection-watch-'))
psql(url, ['-c', `create database ${name}`])
try {
  const a = withDb(url, name)
  step('base', () => psql(a, ['-f', join(root, 'scripts/db-tests/definer-path/base.sql')]))
  const applyMigrations = migrationRunner({ migDir, scratch, psql, step })
  applyMigrations(a, 0, 247)
  // A Trakt that fails in part while 248 is deployed: its clock starts there, and a second run of 248 doesn't move it.
  const trakt = "(select concat_ws('|', last_ok_at at time zone 'UTC', last_sync_at at time zone 'UTC') from public.trakt_sync_state)"
  const is = want => step(`Trakt's clock (${want})`, () => psql(a, ['-c', `do $$ begin if ${trakt} is distinct from '${want}' then raise exception 'FAIL  it is %', ${trakt}; end if; end $$`]))
  step('a failing Trakt before 248', () => psql(a, ['-c', "insert into public.trakt_sync_state (user_id, last_sync_at, last_error) values ('00000000-0000-0000-0000-000000000002', '2026-12-24 05:37+00', 'made-up')"]))
  // An account that disconnected Apple Calendar keeps its picked calendars, and 220's guard refuses any write to them: 248 must not stop there.
  const u2 = "'00000000-0000-0000-0000-000000000002'"
  step('a disconnected account with a picked calendar', () => psql(a, ['-c', `insert into public.icloud_credentials (user_id, apple_id, app_password, calendar_home_url) values (${u2}, 'kari@example.com', 'made-up', 'https://caldav.icloud.com/2/calendars/');
    insert into public.icloud_import_calendars (user_id, href, name, picked, last_read_at) values (${u2}, 'https://caldav.icloud.com/2/calendars/a/', 'Home', true, '2026-12-20 05:45+00');
    delete from public.icloud_credentials where user_id = ${u2}`]))
  applyMigrations(a, 248, 248)
  step('the disconnected calendar is left alone', () => psql(a, ['-c', `do $$ begin if (select count(*) from public.icloud_import_calendars where user_id = ${u2} and last_ok_at is null) <> 1 then raise exception 'FAIL  its calendar'; end if; end $$;
    delete from public.icloud_import_calendars where user_id = ${u2}`]))
  is('2026-12-24 05:37:00|2026-12-24 05:37:00')
  step('it goes on failing', () => psql(a, ['-c', "update public.trakt_sync_state set last_sync_at = '2026-12-25 05:37+00'"]))
  step('248 second run', () => psql(a, ['--single-transaction', '-f', mig248]))
  is('2026-12-24 05:37:00|2026-12-25 05:37:00')
  step('put back', () => psql(a, ['-c', 'delete from public.trakt_sync_state']))
  applyMigrations(a, 249, Infinity)
  step('scenarios', () => {
    const run = spawnSync('psql', [a, '-v', 'ON_ERROR_STOP=1', '-q'], { encoding: 'utf8', maxBuffer: 1 << 28, input: `begin;\n\\i ${join(root, 'scripts/db-tests/connection-watch/scenarios.sql')}\nrollback;\n` })
    passed = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
    if (run.status !== 0 || !passed) throw Object.assign(new Error('scenarios failed'), { stderr: run.stderr })
  })
} catch {
  code = 1
} finally {
  if (!process.env.KEEP_DB) try { psql(url, ['-c', `drop database if exists ${name}`]) } catch { /* best effort */ }
  rmSync(scratch, { recursive: true, force: true })
}
if (code) process.exit(code)
console.log(`verify-db-connection-watch: static checks passed; 248 ran twice after every migration and ${passed} scenarios passed`)
