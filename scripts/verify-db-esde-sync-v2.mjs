// Runs migration 240's scenarios (ES-DE sync v2 — owner, 21.12.2026: "favorite sync ok", "last synced ok",
// "continue playing ok but just if it is played 30m+"): game_platforms/games.esde_favorite, esde_play_baseline (the
// sync's own figures, service role only), game_play_sessions (written only by the session trigger, for the service
// role, from the baseline — never from figures the browser can write) and esde_sync_runs. On a throwaway Postgres: a
// fresh database from scripts/db-tests/esde-sync-v2/base.sql, the real migrations 089 and 093 (the game tables and
// their ES-DE columns), seed.sql (the library as the RP6 sync left it), the real migration 240 twice (a re-run must
// add no column, policy, trigger, index or baseline), then scenarios.sql.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-esde-sync-v2.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and
// passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const mig240 = mig('240_esde_sync_v2.sql')
const fail = msg => { console.error(`verify-db-esde-sync-v2: ${msg}`); process.exit(1) }

// Static: one transaction, nothing dropped, the session trigger's allow-list, no audit on the logs, the owner lock.
{
  const sql = readFileSync(mig240, 'utf8').replace(/--.*$/gm, '')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/^\s*(drop (table|column|function)|truncate|delete from)\b/im.test(sql)) problems.push('a drop, a truncate or a delete')
  if (/security definer/i.test(sql)) problems.push('a SECURITY DEFINER function (the session trigger acts with the writer\'s rights)')
  if (/\bnet\.http_|vault\./i.test(sql)) problems.push('a call outside the database')
  if (/trg_audit|log_audit/i.test(sql)) problems.push('an audit trigger (machine-written logs; the header says why not)')
  const body = name => sql.slice(sql.indexOf(`create or replace function public.${name}()`), sql.indexOf(`revoke all on function public.${name}()`))
  const session = body('game_platforms_play_session'), baseline = body('game_platforms_play_baseline')
  if (!session || !baseline) problems.push('no session or baseline trigger function')
  for (const [name, fn] of [['session', session], ['baseline', baseline]]) {
    if (!/if current_user::text <> 'service_role' or new\.esde_path is null then return null; end if;/.test(fn)) problems.push(`the ${name} trigger does not act for the service role alone (an allow-list of one)`)
    if (!/set search_path = ''/.test(fn)) problems.push(`the ${name} trigger without search_path ''`)
  }
  // The owner can write game_platforms' figures (089's policy, Activity's Undo): a delta from OLD would be forgeable.
  if (/\bold\./.test(session)) problems.push('the session trigger reads OLD (the browser can write it); deltas come from esde_play_baseline')
  if (!/from public\.esde_play_baseline b where b\.platform_id = new\.id for update/.test(session)) problems.push('the session trigger does not read the baseline')
  if (!/update public\.esde_play_baseline set playtime_seconds = v_time, playcount = v_count, synced_at = now\(\)/.test(session)) problems.push('the session trigger does not move the baseline')
  if (!/v_seconds := least\(v_seconds, v_room\)/.test(session) || !/\+ 3600;/.test(session)) problems.push('a session is not capped by the clock since the baseline')
  if (!/least\(coalesce\(new\.esde_last_played, now\(\)\), now\(\)\)/.test(session)) problems.push('a session can end in the future')
  if (!/after update of esde_playcount, esde_playtime_seconds on public\.game_platforms/.test(sql)) problems.push('the session trigger is not AFTER UPDATE OF the two play columns')
  if (!/after insert on public\.game_platforms/.test(sql)) problems.push('no baseline on the sync\'s insert')
  for (const name of ['game_platforms_play_session', 'game_platforms_play_baseline']) {
    if (!sql.includes(`revoke all on function public.${name}() from public, anon, authenticated;`)) problems.push(`the browser may call ${name}`)
  }
  if (/game_id\s+uuid/.test(sql.slice(sql.indexOf('create table if not exists public.game_play_sessions'), sql.indexOf('alter table public.game_play_sessions')))) problems.push('game_play_sessions has a game_id (a merge would cascade its sessions away)')
  if (!/platform_id uuid references public\.game_platforms\(id\) on delete set null/.test(sql)) problems.push('a session does not survive its variant\'s delete (on delete set null)')
  if (!sql.includes('revoke all on public.esde_play_baseline from anon, authenticated;') || /grant [^;]* on public\.esde_play_baseline to [^;]*\b(authenticated|anon)\b/i.test(sql)
    || /create policy [^;]* on public\.esde_play_baseline/i.test(sql)) problems.push('the browser reaches esde_play_baseline')
  if (!sql.includes('select public.owner_lock_apply(\'public.esde_play_baseline\');')) problems.push('no owner lock on esde_play_baseline')
  for (const t of ['game_play_sessions', 'esde_sync_runs']) {
    if (!sql.includes(`select public.owner_lock_apply('public.${t}');`)) problems.push(`no owner lock on ${t}`)
    if (!sql.includes(`revoke all on public.${t} from anon, authenticated;`)) problems.push(`Supabase's default grants on ${t} not taken back`)
    if (!sql.includes(`grant select on public.${t} to authenticated;`)) problems.push(`${t}: the app's read grant is missing`)
    if (new RegExp(`grant [^;]*\\b(insert|update|delete)\\b[^;]* on public\\.${t} to [^;]*\\bauthenticated\\b`, 'i').test(sql)) problems.push(`${t}: a write grant to the browser`)
    if (new RegExp(`create policy [^;]* on public\\.${t}\\s+for (insert|update|delete|all)`, 'i').test(sql)) problems.push(`${t}: a write policy`)
  }
  if (problems.length) fail(`migration 240 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-esde-sync-v2: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const dir = join(root, 'scripts/db-tests/esde-sync-v2')
const db = `t240_${process.pid}`
const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

psql(url, ['-c', `create database ${db}`])
let failed = null
let passed = 0
try {
  const target = withDb(url, db)
  for (const f of [join(dir, 'base.sql'), mig('089_games.sql'), mig('093_esde_sync_key.sql'), join(dir, 'seed.sql'), mig240, mig240]) {
    try { psql(target, ['-f', f]) } catch (e) { throw Object.assign(new Error(`${f} failed`), { stderr: e.stderr }) }
  }
  // Each passing check prints a NOTICE ("ok  …") on stderr; a failing one raises.
  const run = spawnSync('psql', [target, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(dir, 'scenarios.sql')], { encoding: 'utf8' })
  passed = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
  if (run.status !== 0) failed = run.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE/.test(l)).join('\n') || run.stderr
} catch (e) {
  failed = `${e.message}\n${(e.stderr || '').toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL/.test(l)).slice(0, 6).join('\n')}`
} finally {
  if (!process.env.KEEP_DB) try { psql(url, ['-c', `drop database if exists ${db}`]) } catch { /* best effort */ }
}
if (failed) { console.error(failed); process.exit(1) }
if (passed < 80) { console.error(`verify-db-esde-sync-v2: only ${passed} scenarios reported ok`); process.exit(1) }
console.log(`verify-db-esde-sync-v2: static checks passed; migration 240 ran twice and ${passed} scenarios passed`)
