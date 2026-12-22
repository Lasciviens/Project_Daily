// Runs migration 241's scenarios (a watch's time is a whole minute, as Trakt keeps it — docs/integrations/trakt.md):
// every writer's watch is stored at its minute, a done plan's untick still finds "the watch the tick wrote" after the
// Trakt pull moved it to Trakt's minute (also for ledger rows from before 241), and a watch still closes its plan.
// Three throwaway databases:
//   · the live item chain as verify-db-done-on builds it (135–193, 210, 211, the real 149 / 161 / 184, 216, 129's
//     stamp, 219), with 050's real progress function as it is live, then scripts/db-tests/watch-minute/before.sql — it shows the
//     trap on 216 alone and leaves second-precise ledger rows behind — then 241 twice and
//     scripts/db-tests/watch-minute/scenarios.sql;
//   · the same chain with 241 twice, then 211's, 216's and 219's own scenarios (216's with its two "dated to the
//     second" checks read as "to the minute" — nothing else is touched);
//   · 149's own base (verify-db-media-watches' and verify-db-rewatch-start's), 149 twice, 161 twice, then 241's
//     show-progress function and media_watch_before twice, 149's own scenarios (one fixture adapted: a Trakt play dated with seconds, which Trakt
//     no longer keeps) and 161's own (rewatch rounds), unchanged.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-watch-minute.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const read = f => readFileSync(mig(f), 'utf8')
const mig241 = mig('241_watch_minute.sql')
const fail = msg => { console.error(`verify-db-watch-minute: ${msg}`); process.exit(1) }
const norm = s => s.replace(/\s+/g, ' ').trim()
const fnText = (sql, start, end = '\n$$;') => {
  const i = sql.indexOf(start)
  const j = i < 0 ? -1 : sql.indexOf(end, i)
  return j < 0 ? null : sql.slice(i, j + end.length)
}

// The five functions 241 replaces: each is its live definition with ONLY these lines changed — so every other effect,
// guard and user scope of 050, 149, 211 and 216 is carried over word for word (a later copy that lost one would be a
// silent regression).
const COPIES = [
  {
    // 050 wrote it unqualified, with no search_path, and with its language after the body: the body is compared.
    name: 'sync_tv_entry_progress (050)', from: '050_tv_progress_unification.sql', start: 'CREATE OR REPLACE FUNCTION sync_tv_entry_progress() RETURNS trigger AS $$',
    end: '$$ LANGUAGE plpgsql SECURITY DEFINER;', startNow: 'CREATE OR REPLACE FUNCTION public.sync_tv_entry_progress() RETURNS trigger',
    changes: [
      ['CREATE OR REPLACE FUNCTION sync_tv_entry_progress() RETURNS trigger AS $$', "CREATE OR REPLACE FUNCTION public.sync_tv_entry_progress() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$", 1],
      ['FROM user_tv_episodes', 'FROM public.user_tv_episodes', 1],
      ['UPDATE user_tv_entries', 'UPDATE public.user_tv_entries', 1],
      ['$$ LANGUAGE plpgsql SECURITY DEFINER;', '$$;', 1],
    ],
  },
  {
    name: 'media_watch_before (149)', from: '149_media_watches.sql', start: 'CREATE OR REPLACE FUNCTION public.media_watch_before() RETURNS trigger',
    changes: [
      ['LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$', "LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$", 1],
      ["NEW.watched_at := date_trunc('second', NEW.watched_at);", "NEW.watched_at := date_trunc('minute', NEW.watched_at, 'UTC');", 1],
      [`IF NEW.watched_at IS DISTINCT FROM OLD.watched_at THEN
        NEW.trakt_history_id := NULL; NEW.source := 'app';
      ELSE
        NEW.trakt_history_id := OLD.trakt_history_id; NEW.source := OLD.source;
      END IF;`, `IF NEW.watched_at IS DISTINCT FROM date_trunc('minute', OLD.watched_at, 'UTC') THEN
        NEW.trakt_history_id := NULL; NEW.source := 'app';
      ELSE
        NEW.watched_at := OLD.watched_at;
        NEW.trakt_history_id := OLD.trakt_history_id; NEW.source := OLD.source;
      END IF;`, 1],
    ],
  },
  {
    name: 'tasks_link_effects (216)', from: '216_media_plan_watched.sql', start: 'create or replace function public.tasks_link_effects()',
    changes: [
      ["v_at := date_trunc('second', least(v_at, now()));", "v_at := date_trunc('minute', least(v_at, now()), 'UTC');", 1],
      ["v_tick := date_trunc('second', least(coalesce(new.completed_at, now()), now()));", "v_tick := date_trunc('minute', least(coalesce(new.completed_at, now()), now()), 'UTC');", 1],
      ["and w.watched_at is not distinct from (e.after ->> 'watched_at')::timestamptz",
        "and date_trunc('minute', w.watched_at, 'UTC') is not distinct from date_trunc('minute', (e.after ->> 'watched_at')::timestamptz, 'UTC')", 2],
    ],
  },
  {
    name: 'close_linked_plans (211)', from: '211_linked_plans.sql', start: 'create or replace function public.close_linked_plans(',
    changes: [
      ['and ($6 is null or $6 >= t.created_at)', "and ($6 is null or $6 >= case when $7 then date_trunc(''minute'', t.created_at, ''UTC'') else t.created_at end)", 1],
      ['using p_user, p_id, p_day, coalesce(p_at, now()), p_on_or_after, p_at;', "using p_user, p_id, p_day, coalesce(p_at, now()), p_on_or_after, p_at, p_col = 'movie_entry_id';", 1],
    ],
  },
  {
    name: 'media_watch_closes_show_plans (216)', from: '216_media_plan_watched.sql', start: 'create or replace function public.media_watch_closes_show_plans()',
    changes: [['and (v_at is null or v_at >= t.created_at)', "and (v_at is null or v_at >= date_trunc('minute', t.created_at, 'UTC'))", 1]],
  },
]

// Static: one transaction, nothing outside the database, no row written by the migration itself, the functions' rights.
{
  const raw = readFileSync(mig241, 'utf8')
  const sql = raw.replace(/--.*$/gm, '')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/\bnet\.http_|vault\.|googleapis|icloud_enqueue|trakt_enqueue/i.test(sql)) problems.push('a call outside the database')
  if (/create table|drop table|drop column|add column|create (constraint )?trigger|drop trigger|create policy/i.test(sql)) problems.push('a table, column, trigger or policy created or dropped')
  if (/grant\s+(execute|select|insert|update|delete|all)/i.test(sql.replace(/revoke all on function[^;]*;/gi, ''))) problems.push('a grant (the four functions are a trigger\'s or a helper\'s, never a caller\'s)')
  // Outside the function bodies nothing writes a row: existing watches are never re-dated (it would drop their Trakt link).
  const top = sql.replace(/\$\$[\s\S]*?\$\$/g, '$$ $$')
  if (/\b(update|insert\s+into|delete\s+from|truncate)\b/i.test(top)) problems.push('a write outside a function body (no existing row may be changed)')
  const made = [...sql.matchAll(/create or replace function (public\.\w+)\(([^)]*)\)/gi)].map(m => m[1])
  if (made.join() !== 'public.sync_tv_entry_progress,public.media_watch_before,public.tasks_link_effects,public.close_linked_plans,public.media_watch_closes_show_plans') problems.push(`unexpected functions: ${made.join(', ')}`)
  for (const sig of ['public.sync_tv_entry_progress()', 'public.media_watch_before()', 'public.tasks_link_effects()', 'public.close_linked_plans(uuid, text, uuid, date, timestamptz, boolean)', 'public.media_watch_closes_show_plans()']) {
    if (!new RegExp(`revoke all on function ${sig.replace(/[.()]/g, '\\$&')} from public, anon, authenticated;`, 'i').test(sql)) problems.push(`no revoke for ${sig}`)
  }
  for (const c of COPIES) {
    const was = fnText(read(c.from), c.start, c.end)
    const is = fnText(raw, c.startNow ?? c.start)
    if (!was || !is) { problems.push(`${c.name}: not found`); continue }
    // Comments inside the copy may differ (241 explains its lines); the code may not.
    const code = s => norm(s.replace(/--.*$/gm, ''))
    let want = code(was)
    for (const [a, b, n] of c.changes) {
      const parts = want.split(norm(a))
      if (parts.length - 1 !== n) { problems.push(`${c.name}: its source no longer has "${a.slice(0, 50)}…" ${n} time(s)`); continue }
      want = parts.join(norm(b))
    }
    if (want !== code(is)) problems.push(`${c.name} differs from its source beyond the listed lines`)
  }
  // Every function 241 makes is SECURITY DEFINER with search_path '' (AGENTS.md → Security) — none may keep or get
  // another one. media_watch_before inserts an episode's first row, and the progress function fires on it: with '' on
  // both, every table either of them names must carry its schema.
  for (const f of made) {
    const body = fnText(sql, `create or replace function ${f}(`) ?? fnText(sql, `CREATE OR REPLACE FUNCTION ${f}(`) ?? ''
    if (!/security definer\s+set search_path = ''/i.test(body)) problems.push(`${f} must be SECURITY DEFINER with search_path ''`)
  }
  if (/search_path\s*(=|to)\s*'?public/i.test(sql)) problems.push('a function with search_path public')
  for (const f of ['sync_tv_entry_progress', 'media_watch_before']) {
    const body = fnText(sql, `CREATE OR REPLACE FUNCTION public.${f}()`) ?? ''
    if (!body) problems.push(`${f}: not found`)
    for (const m of body.matchAll(/\b(?:(?<!DISTINCT )FROM|INTO|UPDATE|JOIN)\s+([a-z_][\w.]*)/g)) {
      if (!/^(public\.|v_|NEW\b|OLD\b)/.test(m[1])) problems.push(`${f} names ${m[1]} without its schema`)
    }
  }
  // Every query on a user table in the effect function names the task's own user (verify-db-media-tick's check, on the newest copy).
  const fn = fnText(sql, 'create or replace function public.tasks_link_effects()') ?? ''
  for (const q of fn.matchAll(/(?:\b(?:update|delete from)\s+public\.(user_movie_entries|user_tv_entries|media_watches)\b[\s\S]*?;)|(?:\bfrom\s+public\.(user_movie_entries|user_tv_entries|media_watches)\b[\s\S]*?(?:;|\bthen\b|\bloop\b))/g)) {
    if (!/user_id = (new|e)\.user_id/.test(q[0])) problems.push(`a query on ${q[1] ?? q[2]} not scoped to the task's user: ${q[0].slice(0, 80)}`)
  }
  if ((fn.match(/pg_trigger_depth\(\) = 1 and not public\.trakt_sync_writing\(\)/g) || []).length !== 2) problems.push('the movie and episode effects must each skip a plan closed by another trigger or by the sync')
  if (/date_trunc\('second'/.test(sql)) problems.push('a time still kept to the second')
  if (problems.length) fail(`migration 241 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-watch-minute: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
// Other verify scripts create databases on the same server at the same time (run-all-verify runs several at once), and
// Postgres refuses a CREATE DATABASE while its template is in use: wait a moment and try again.
const createDb = (name, template) => {
  for (let tries = 1; ; tries++) {
    try { return psql(url, ['-c', `create database ${name}${template ? ` template ${template}` : ''}`]) } catch (e) {
      if (tries >= 8 || !/is being accessed by other users/.test(String(e.stderr || e.message))) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500)
    }
  }
}
const section = (file, re, what) => {
  const m = read(file).match(re)
  if (!m) throw new Error(`verify-db-watch-minute: no ${what} in ${file}`)
  return m[1] ?? m[0]
}
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL|FAIL/.test(l)).slice(0, 8).join('\n')}`); throw e } }
const runScenarios = (target, file) => {
  const run = spawnSync('psql', [target, '-v', 'ON_ERROR_STOP=1', '-q', '-f', file], { encoding: 'utf8' })
  if (run.status !== 0) throw Object.assign(new Error('scenarios failed'), { stderr: run.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE/.test(l)).join('\n') })
  return (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
}
// A scenario file of an earlier migration with named lines read "to the minute" (each must be found exactly as written).
const adapted = (file, swaps, what) => {
  let text = readFileSync(join(root, file), 'utf8')
  for (const [a, b] of swaps) {
    if (text.split(a).length !== 2) throw new Error(`verify-db-watch-minute: ${file} no longer has ${what} where this runner reads it to the minute: ${a.slice(0, 70)}`)
    text = text.replace(a, b)
  }
  return text
}

// The live chain (verify-db-done-on's), up to and with 219.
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
const stamp129 = `drop trigger if exists trg_tasks_closed_at on public.tasks;
${section('129_tasks_closed_at.sql', /CREATE OR REPLACE FUNCTION public\.stamp_task_closed_at\(\)[\s\S]*?FOR EACH ROW EXECUTE FUNCTION public\.stamp_task_closed_at\(\);/, '129\'s stamp')}`
// 050's real show-progress function in place of the seed's stand-in, as the live database has it BEFORE 241: no
// search_path of its own, its tables unqualified (it ran under media_watch_before's). 241 replaces it.
const progress050 = section('050_tv_progress_unification.sql', /CREATE OR REPLACE FUNCTION sync_tv_entry_progress\(\) RETURNS trigger AS \$\$[\s\S]*?\$\$ LANGUAGE plpgsql SECURITY DEFINER;/, 'sync_tv_entry_progress')
// 241's show-progress function and media_watch_before alone (149's own base has no tasks or ledger for the rest).
const beforeOnly = section('241_watch_minute.sql', /-- <media-watch-before>\n([\s\S]*?)-- <\/media-watch-before>/, '<media-watch-before> section')

function buildChain(a) {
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
  step('task-links seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/task-links/seed.sql')]))
  step('210', () => psql(a, ['-f', mig('210_task_links.sql')]))
  step('211 seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/linked-plans/seed.sql')]))
  step('snapshot before 211', () => psql(a, ['-c', 'create table public.t_before211 as select id, status, title from public.tasks']))
  step('211', () => psql(a, ['-f', mig('211_linked_plans.sql')]))
  step('216 seed', () => psql(a, ['-f', join(root, 'scripts/db-tests/media-tick/seed.sql')]))
  // The live user_tv_entries has updated_at, which the show-progress function stamps (050's, and 241's copy of it);
  // the media stand-ins don't — and 241 puts the real function in place in every database built from this chain.
  step('user_tv_entries.updated_at', () => psql(a, ['-c', 'alter table public.user_tv_entries add column if not exists updated_at timestamptz default now()']))
  for (const f of ['184_trakt_sync_writer_check.sql', '149_media_watches.sql', '161_rewatch_from_watching.sql', '211_linked_plans.sql',
    '216_media_plan_watched.sql']) step(f, () => psql(a, ['-f', mig(f)]))
  step('129 stamp', () => psql(a, ['-c', stamp129]))
  step('219', () => { psql(a, ['-f', mig('219_done_on_and_missed_skip.sql')]); psql(a, ['-f', mig('219_done_on_and_missed_skip.sql')]) })
}

let code = 0
const tag = `wm_${process.pid}_${Date.now() % 100000}`
const dbs = { chain: `${tag}_chain`, own: `${tag}_own`, earlier: `${tag}_earlier`, m149: `${tag}_149` }
const scratch = mkdtempSync(join(tmpdir(), 'watch-minute-'))
const passed = { before: 0, own: 0, m211: 0, m216: 0, m219: 0, m149: 0, m161: 0 }
try {
  createDb(dbs.chain)
  buildChain(withDb(url, dbs.chain))
  for (const d of [dbs.own, dbs.earlier]) createDb(d, dbs.chain)

  // 1. The trap on 216 alone, rows from before 241, then 241 twice and its scenarios.
  const own = withDb(url, dbs.own)
  step('050 progress function', () => psql(own, ['-c', progress050]))
  step('before 241 (the trap on 216 alone)', () => { passed.before = runScenarios(own, join(root, 'scripts/db-tests/watch-minute/before.sql')) })
  step('241 first run', () => psql(own, ['-f', mig241]))
  step('241 second run', () => psql(own, ['-f', mig241]))
  step('scenarios', () => { passed.own = runScenarios(own, join(root, 'scripts/db-tests/watch-minute/scenarios.sql')) })

  // 2. 211's, 216's and 219's own scenarios after 241 (as verify-db-done-on runs them after 219).
  const earlier = withDb(url, dbs.earlier)
  step('241 on the chain', () => { psql(earlier, ['-f', mig241]); psql(earlier, ['-f', mig241]) })
  const lp = readFileSync(join(root, 'scripts/db-tests/linked-plans/scenarios.sql'), 'utf8')
  const y1From = lp.indexOf("select t_set(t_id('movie'), 'done');")
  const y1To = lp.indexOf("select t_set(t_id('movie'), 'open');")
  if (y1From < 0 || y1To < y1From) throw new Error('verify-db-watch-minute: linked-plans/scenarios.sql no longer has its Y1 where this runner leaves it out')
  const lpFile = join(scratch, 'linked-plans-after-241.sql')
  writeFileSync(lpFile, lp.slice(0, y1From) + lp.slice(lp.indexOf('\n', y1To) + 1))
  step('211 scenarios after 241', () => { passed.m211 = runScenarios(earlier, lpFile) })
  // 216's: all but DT2 (a direct close ahead of now, which 219 refuses), its two "dated at the tick (to the second)"
  // checks read to the minute.
  let mt = adapted('scripts/db-tests/media-tick/scenarios.sql', [
    ["and (select watched_at = date_trunc('second', (mt_task(mt_id('dune'))).completed_at) and source = 'app' and trakt_history_id is null",
      "and (select watched_at = date_trunc('minute', (mt_task(mt_id('dune'))).completed_at, 'UTC') and source = 'app' and trakt_history_id is null"],
    ["and (select watched_at = date_trunc('second', (mt_task(mt_id('s1e3'))).completed_at) and source = 'app'",
      "and (select watched_at = date_trunc('minute', (mt_task(mt_id('s1e3'))).completed_at, 'UTC') and source = 'app'"],
  ], 'a "dated at the tick" check')
  const dt2 = mt.match(/update public\.tasks set status = 'done', completed_at = now\(\) \+ interval '3 days' where id = mt_id\('dune'\);\n[\s\S]*?'DT2 [^\n]*\n/)
  if (!dt2) throw new Error('verify-db-watch-minute: media-tick/scenarios.sql no longer has its DT2 where this runner leaves it out')
  mt = mt.replace(dt2[0], '')
  const mtFile = join(scratch, 'media-tick-after-241.sql')
  writeFileSync(mtFile, mt)
  step('216 scenarios after 241', () => { passed.m216 = runScenarios(earlier, mtFile) })
  step('219 scenarios after 241', () => { passed.m219 = runScenarios(earlier, join(root, 'scripts/db-tests/done-on/scenarios.sql')) })

  // 3. 149's and 161's own scenarios (the watch triggers, the cache, the outbox, Undo, rewatch rounds) with the
  //    extended before trigger.
  createDb(dbs.m149)
  const m149 = withDb(url, dbs.m149)
  const dir149 = join(root, 'scripts/db-tests/media-watches')
  step('149 base', () => { for (const f of [join(dir149, 'base.sql'), mig('184_trakt_sync_writer_check.sql'), mig('144_delete_with_undo.sql'), mig('149_media_watches.sql'), mig('149_media_watches.sql'), mig('150_undo_save.sql'), mig('151_undo_save_fixes.sql'),
    mig('161_rewatch_from_watching.sql'), mig('161_rewatch_from_watching.sql')]) psql(m149, ['-f', f]) })
  step('241 media_watch_before on 149\'s base', () => { psql(m149, ['-c', beforeOnly]); psql(m149, ['-c', beforeOnly]) })
  // One fixture is adapted: "a play scrobbled on Trakt finishes a movie's round" writes the play at now() — with
  // seconds, which Trakt keeps of no play since 01.03.2026 — a moment after the round started (to the second, 149).
  // Stored at its minute, that play is dated before the round's start second and is not of the round — exactly what a
  // real Trakt play in the minute a round starts already is today (a known limit, docs/integrations/trakt.md). The
  // round is taken to have started on a whole minute, so the play is not from before it; the rule under test (a Trakt
  // play dated since the round started finishes it, for any writer) is the same.
  const file149 = join(scratch, 'media-watches-after-241.sql')
  writeFileSync(file149, adapted('scripts/db-tests/media-watches/scenarios.sql', [[
    `-- A play scrobbled on Trakt (a sync write) finishes a movie's round too.\nreset role;\nbegin;`,
    `-- A play scrobbled on Trakt (a sync write) finishes a movie's round too.\nreset role;\nupdate public.user_movie_entries set rewatch_started_at = date_trunc('minute', rewatch_started_at, 'UTC') where id = '11000000-0000-0000-0000-000000000005';\nbegin;`,
  ]], 'its Trakt scrobble fixture'))
  step('149 scenarios after 241', () => { passed.m149 = runScenarios(m149, file149) })
  step('161 scenarios after 241', () => { passed.m161 = runScenarios(m149, join(root, 'scripts/db-tests/rewatch-start/scenarios.sql')) })
} catch (e) {
  code = 1
  if (e.stderr) console.error(e.stderr.toString())
  else console.error(e.message)
} finally {
  rmSync(scratch, { recursive: true, force: true })
  if (!process.env.KEEP_DB) for (const d of [dbs.own, dbs.earlier, dbs.m149, dbs.chain]) { try { psql(url, ['-c', `drop database if exists ${d}`]) } catch { /* best effort */ } }
}
if (code) process.exit(code)
console.log(`verify-db-watch-minute: static checks passed; before 241 the trap shows on 216 alone (${passed.before} checks); 241 ran twice: ${passed.own} scenarios passed; 211's own ${passed.m211}, 216's own ${passed.m216} (all but DT2; two "to the second" checks read to the minute), 219's own ${passed.m219}, 149's own ${passed.m149} (one Trakt fixture on a whole minute) and 161's own ${passed.m161} still pass after 241`)
