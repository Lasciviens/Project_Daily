// Runs migration 255's scenarios (Goals: a year's targets that count themselves) on a throwaway Postgres built from
// EVERY migration (scripts/db-tests/every-migration.mjs): goals_progress reads ten features' tables, so it is tested on
// the real ones. 255 runs twice (the catalogue must be the same after the re-run), then goals/scenarios.sql, then the
// proof that a goal shows what its page shows: the same made-up rows, several accounts' worth, read by the app's own
// modules (goals/figures.mjs) and by goals_progress, for the running year and the one before, figure by figure.
// Static first: one transaction, the owner lock, the audit, the caller's own rights with an empty search path, nothing
// for anon, and the kinds, bounds and platform names equal to the app's.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-goals.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
process.env.TZ = 'Europe/Oslo' // the browser's zone, as the pages count (set before any Date)
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrationRunner } from './db-tests/every-migration.mjs'
import { OWNER, appFigures, appRules, madeUpRows } from './db-tests/goals/figures.mjs'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const migDir = join(root, 'supabase/migrations')
const mig255 = join(migDir, '255_goals.sql')
const fail = msg => { console.error(`verify-db-goals: ${msg}`); process.exit(1) }
const app = appRules(root)

{
  const sql = readFileSync(mig255, 'utf8').replace(/--.*$/gm, '')
  const R = require(join(root, 'src/features/goals/goalRules.ts'))
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/^\s*(drop (table|column|function|policy)|truncate)\b/im.test(sql)) problems.push('a drop')
  if (/\bexecute\s+(format|'|\$|\w+\s*\|\|)/i.test(sql)) problems.push('dynamic SQL')
  if (/\bnet\.http_|\bvault\./i.test(sql)) problems.push('a call outside the database')
  if (/security definer/i.test(sql)) problems.push("SECURITY DEFINER (everything runs with the caller's own rights)")
  if (!sql.includes("owner_lock_apply('public.goals')")) problems.push('no owner lock')
  if (!/create trigger trg_audit\s+after insert or update or delete on public\.goals/.test(sql)) problems.push('no audit trigger')
  if (/grant [^;]* to [^;]*\banon\b/i.test(sql)) problems.push('a grant to anon')
  const made = [...sql.matchAll(/create or replace function (public\.\w+)\(([^)]*)\)/g)]
  for (const f of made) {
    const body = sql.slice(f.index, sql.indexOf('\n$$;', f.index))
    const args = f[2].replace(/\bp_\w+\s+/g, '').trim()
    if (!/set search_path = ''/.test(body)) problems.push(`${f[1]} without search_path ''`)
    if (!sql.includes(`revoke all on function ${f[1]}(${args}) from public, anon`)) problems.push(`no revoke for ${f[1]}(${args})`)
    if (f[1] !== 'public.goals_own_limit' && !sql.includes(`grant execute on function ${f[1]}(${args}) to authenticated;`)) problems.push(`no grant for ${f[1]}(${args})`)
  }
  if (made.length !== 11) problems.push(`${made.length} functions, 11 expected`)
  // The kinds and their bounds are goalRules.ts's.
  const kinds = [...(sql.match(/kind in \(([^)]*)\)/)?.[1] ?? '').matchAll(/'(\w+)'/g)].map(m => m[1])
  if ([...kinds].sort().join() !== Object.keys(R.GOAL_KINDS).sort().join()) problems.push(`the kinds differ: ${kinds.join(', ')} / ${Object.keys(R.GOAL_KINDS).join(', ')}`)
  const bound = Object.fromEntries([...sql.matchAll(/when '(\w+)'\s+then target between (\d+) and (\d+)( and target = trunc\(target\))?/g)].map(m => [m[1], [Number(m[2]), Number(m[3]), !!m[4]]]))
  const rest = sql.match(/else target between (\d+) and (\d+)( and target = trunc\(target\))/)
  for (const k of kinds.filter(x => x !== 'weight')) {
    const [min, max, whole] = bound[k] ?? [Number(rest?.[1]), Number(rest?.[2]), !!rest?.[3]]
    const { min: a, max: b, decimals } = R.GOAL_KINDS[k]
    if (a !== min || b !== max || (decimals === 0) !== whole) problems.push(`${k}: ${min}–${max} in the database, ${a}–${b} in goalRules.ts`)
  }
  if (Number(sql.match(/kind = 'own' and g\.id <> new\.id\) >= (\d+)/)?.[1]) !== R.OWN_GOALS_MAX || Number(sql.match(/char_length\(title\) <= (\d+)/)?.[1]) !== R.TITLE_MAX) problems.push('the number of own goals or the title length differs from goalRules.ts')
  if (problems.length) fail(`migration 255 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-goals: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 })
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${(e.stderr || e.message).toString().split('\n').filter(l => /ERROR|LINE|CONTEXT|DETAIL|FAIL/.test(l)).slice(0, 8).join('\n') || e.message}`); throw e } }

const CATALOGUE = `select string_agg(x, E'\\n' order by x) from (
  select 'column ' || column_name || ' ' || data_type || ' ' || coalesce(column_default, '') || ' ' || is_nullable x from information_schema.columns where table_schema = 'public' and table_name = 'goals'
  union all select 'policy ' || policyname || ' ' || cmd || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '') from pg_policies where tablename = 'goals'
  union all select 'constraint ' || conname || ' ' || pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.goals'::regclass
  union all select 'index ' || pg_get_indexdef(indexrelid) from pg_index where indrelid = 'public.goals'::regclass
  union all select 'trigger ' || pg_get_triggerdef(oid) from pg_trigger where tgrelid = 'public.goals'::regclass
  union all select 'grant ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_name = 'goals'
  union all select 'function ' || pg_get_functiondef(oid) || coalesce(proacl::text, '') from pg_proc where proname like 'goal%'
) s`

let failed = false
let passed = 0, compared = 0
const name = `goals_${process.pid}_${Date.now() % 100000}`
const scratch = mkdtempSync(join(tmpdir(), 'goals-'))
psql(url, ['-c', `create database ${name}`])
try {
  const a = withDb(url, name)
  step('base', () => psql(a, ['-f', join(root, 'scripts/db-tests/definer-path/base.sql')]))
  const applyMigrations = migrationRunner({ migDir, scratch, psql, step })
  applyMigrations(a, 0, 255)
  const once = psql(a, ['-At', '-c', CATALOGUE])
  step('255 second run', () => psql(a, ['--single-transaction', '-f', mig255]))
  if (once !== psql(a, ['-At', '-c', CATALOGUE])) { failed = true; console.error('verify-db-goals: 255 run again changed the catalogue') }
  applyMigrations(a, 256, Infinity)

  // Each passing scenario prints a NOTICE ("ok  …") on stderr; a failing one raises.
  const s = spawnSync('psql', [a, '-v', 'ON_ERROR_STOP=1', '-q'], { encoding: 'utf8', maxBuffer: 1 << 28, input: `begin;\n\\i ${join(root, 'scripts/db-tests/goals/scenarios.sql')}\nrollback;\n` })
  passed = (s.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
  if (s.status !== 0) { failed = true; console.error(s.stderr.split('\n').filter(l => /FAIL|ERROR|CONTEXT|LINE/.test(l)).join('\n') || s.stderr) }

  // Every spelling of a platform is filed as Games files it.
  const model = readFileSync(join(root, 'src/features/games/test-game/testGameModel.ts'), 'utf8')
  const table = model.slice(model.indexOf('const PLATFORMS'), model.indexOf('const specInfo'))
  const aliases = model.slice(model.indexOf('const EXPLICIT_ALIASES'), model.indexOf('const SYSTEM_ALIASES'))
  const spellings = [...new Set([
    ...[...table.matchAll(/^ {2}(\w+): +\{ short: '([^']+)', +name: '([^']+)'/gm)].flatMap(m => m.slice(1)),
    ...[...aliases.matchAll(/'?(\w+)'?: '(\w+)'/g)].map(m => m[1]), 'all', 'Others', 'Unknown', 'Steam', 'PC 98', 'pc98', '', '  ', 'PS-1', 'Spillmaskin Ærø',
  ])]
  if (spellings.length < 80) throw new Error(`only ${spellings.length} platform spellings read from testGameModel.ts`)
  const filed = JSON.parse(psql(a, ['-At', '-c', `select json_agg(public.goal_platform_key(x) order by o) from jsonb_array_elements_text($j$${JSON.stringify(spellings)}$j$) with ordinality as t(x, o)`]))
  spellings.forEach((x, i) => {
    compared++
    if (filed[i] !== app.games.resolveSystemKey(x)) { failed = true; console.error(`FAIL  the platform "${x}" is ${filed[i]} in the database, ${app.games.resolveSystemKey(x)} in Games`) }
  })

  // The proof: what goals_progress says = what each page shows.
  const now = Date.now(), today = app.dates.formatLocalDate(new Date(now)), year = Number(today.slice(0, 4))
  const KINDS = ['books', 'reading', 'workouts', 'films', 'episodes', 'games', 'steps', 'sleep', 'distance', 'weight']
  const TARGET = { weight: 'null', sleep: '7.5', steps: '8000' }
  let said = 0
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const t = madeUpRows(app, seed, year, now)
    const order = ['movies', 'tv_series', 'user_movie_entries', 'user_tv_entries', 'user_tv_episodes', 'media_watches', 'books', 'reading_page_events', 'hevy_workouts', 'games', 'game_platforms', 'games_prefs', 'health_metrics', 'body_composition_reports', 'hevy_body_measurements']
    // The app's rows as they would be stored: the triggers (watch caches, audits, notices) stay out of it.
    const file = join(scratch, 'rows.sql')
    const fill = { body_composition_reports: { body_fat_percent: 20, body_fat_mass_kg: 16, lean_body_mass_kg: 64, body_water_percent: 55, protein_percent: 18, muscle_percent: 40, skeletal_muscle_percent: 40, skeletal_muscle_index: 8, bmi: 24, visceral_fat_index: 5, subcutaneous_fat_kg: 10, bmr_kcal: 1700, body_score: 80 } }
    writeFileSync(file, ["set session_replication_role = replica;", `delete from public.goals; delete from public.day_targets;`,
      ...[...order].reverse().map(x => `delete from public.${x};`),
      ...order.map(x => {
        const rows = t[x].map(row => ({ ...row, ...fill[x] }))
        const cols = [...new Set(rows.flatMap(Object.keys))].filter(c => c !== 'repeat_count' || x !== 'media_watches')
        return rows.length ? `insert into public.${x} (${cols.join(', ')}) select ${cols.join(', ')} from jsonb_populate_recordset(null::public.${x}, $rows$${JSON.stringify(rows)}$rows$);` : ''
      }),
      `insert into public.day_targets (user_id, goal_weight_kg) values ('${OWNER}', 78);`,
      ...[year - 1, year].map(y => `insert into public.goals (user_id, year, kind, target) values ${KINDS.map(k => `('${OWNER}', ${y}, '${k}', ${TARGET[k] ?? 12})`).join(', ')};`),
      'set session_replication_role = origin;'].join('\n'))
    step(`rows of seed ${seed}`, () => psql(a, ['--single-transaction', '-f', file]))
    for (const y of [year - 1, year]) {
      const got = JSON.parse(step(`goals_progress(${y})`, () => psql(a, ['-At', '-c', `set role authenticated; set request.jwt.claim.sub = '${OWNER}'`, '-c', `select json_agg(g) from public.goals_progress(${y}) g`])))
      const want = appFigures(app, t, y, today)
      for (const k of KINDS) {
        const row = got.find(g => g.kind === k)
        for (const [field, v] of Object.entries(want[k])) {
          compared++
          const is = row?.[field] ?? null
          if (v !== null && v !== 0) said++
          const same = typeof v === 'number' && typeof is === 'number' ? Math.abs(is - v) < 1e-6 : is === v
          if (!same) { failed = true; console.error(`FAIL  seed ${seed}, ${y}, ${k}.${field}: ${is} in the database, ${v} on its page`) }
        }
      }
    }
  }
  if (said < 150) { failed = true; console.error(`FAIL  only ${said} figures had something to say: the made-up rows prove too little`) }
} catch (e) {
  failed = true
  if (!e.stderr) console.error(e.stack ?? e.message)
} finally {
  rmSync(scratch, { recursive: true, force: true })
  try { psql(url, ['-c', `drop database if exists ${name}`]) } catch { /* best effort */ }
}
if (failed) process.exit(1)
if (passed < 40) fail(`only ${passed} scenarios reported ok`)
console.log(`verify-db-goals: static checks passed; on every migration 255 ran twice (catalogue unchanged), ${passed} scenarios passed, ${compared} figures equal to what the pages show`)
