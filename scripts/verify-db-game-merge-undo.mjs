// Runs migration 246's scenarios (every merge of two game copies can be undone — owner, 24.12.2026: "Undone yes") on
// a throwaway Postgres built from EVERY migration, the way scripts/verify-db-definer-path.mjs builds its database
// (scripts/db-tests/definer-path/base.sql, then each file of supabase/migrations in number order as the deploy runs
// it): merge_games and undo_game_merge write games, game_platforms, game_scrape_records, scrape_decisions and tasks,
// and the real triggers of those tables (the audit log, the task links, the play sessions) are part of what must work.
// What it proves:
//   1. static: 246 keeps the journal out of the browser's reach, its two functions have search_path '' and no dynamic
//      SQL, merge_games' rules are 131's word for word, and every column the merge sets is one the undo writes back;
//   2. 246 runs twice (a re-run changes nothing in the catalogue);
//   3. scenarios.sql: merge then undo leaves every row of the game tables as it was (the rule's cases: the Odin's
//      empty copy kept, two rich copies, identical copies, a kept game without variants), every refusal (changed
//      since, played since, a later merge, a variant gone, scraped again, the kept game deleted, undone twice, another
//      account's merge), another account's rows untouched, and the journal the browser cannot read whole or write;
//   4. the preview: for each pair in pairs.json the kept row merge_games leaves equals what
//      src/features/games/test-game/tgMergeModel.ts predicts, field by field.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-game-merge-undo.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and
// passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const migDir = join(root, 'supabase/migrations')
const testDir = join(root, 'scripts/db-tests/game-merge-undo')
const NAME = '246_game_merge_undo.sql'
const fail = msg => { console.error(`verify-db-game-merge-undo: ${msg}`); process.exit(1) }
const code = s => s.replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim().toLowerCase()

// ── 1. Static ────────────────────────────────────────────────────────────────
{
  const raw = readFileSync(join(migDir, NAME), 'utf8')
  const sql = raw.replace(/--.*$/gm, '')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/^\s*(drop (table|column)|truncate)\b/im.test(sql)) problems.push('a dropped table or column')
  if (/\bexecute\s+(format|'|\$)/i.test(sql)) problems.push('dynamic SQL (the undo writes a fixed column list)')
  if (/\bnet\.http_|vault\./i.test(sql)) problems.push('a call outside the database')
  if (/trg_audit|log_audit/i.test(sql)) problems.push('an audit trigger on the journal (Activity would offer to undo it)')
  if (/references public\.games/i.test(sql)) problems.push('a foreign key from the journal to games (app_delete_rows would follow it as the caller and fail on `snapshot`)')
  if (!sql.includes('alter table public.game_merge_journal enable row level security;')) problems.push('no row level security on the journal')
  if (!sql.includes('revoke all on public.game_merge_journal from anon, authenticated;')) problems.push("Supabase's default grants on the journal not taken back")
  const browserGrants = [...sql.matchAll(/grant ([^;]*?) on public\.game_merge_journal to ([^;]*?);/gi)].filter(m => /\b(authenticated|anon)\b/i.test(m[2]))
  if (browserGrants.length !== 1 || !/^select \(id, user_id, run_id, kept_id, removed_id, removed_title, created_at, undone_at\)$/i.test(browserGrants[0][1].trim()) || /anon/i.test(browserGrants[0][2])) {
    problems.push('the browser\'s grant on the journal is not exactly "select (the light columns)" to authenticated')
  }
  if (/create policy [^;]* on public\.game_merge_journal\s+for (insert|update|delete|all)/i.test(sql)) problems.push('a write policy on the journal')
  if (!sql.includes("select public.owner_lock_apply('public.game_merge_journal');")) problems.push('no owner lock on the journal')
  for (const [fn, args] of [['merge_games', 'uuid, uuid, uuid'], ['undo_game_merge', 'uuid']]) {
    const at = sql.indexOf(`create or replace function public.${fn}(`)
    const head = at < 0 ? '' : sql.slice(at, sql.indexOf('as $$', at))
    if (!/security definer/i.test(head) || !/set search_path = ''/.test(head)) problems.push(`${fn} is not SECURITY DEFINER with search_path ''`)
    if (!sql.includes(`revoke all on function public.${fn}(${args}) from public, anon;`)) problems.push(`${fn}: anon may call it`)
    if (!sql.includes(`grant execute on function public.${fn}(${args}) to authenticated;`)) problems.push(`${fn}: no grant to authenticated`)
  }
  if (!sql.includes('drop function if exists public.merge_games(uuid, uuid);')) problems.push('the 2-argument merge_games is not dropped (two functions of one name: PostgREST could not choose)')

  // The merge's rules are 131's: its UPDATE of the kept row, word for word.
  const setOf = text => { const m = /update public\.games set([\s\S]*?)where id = keep_id and user_id = uid;/i.exec(text); return m ? code(m[1]) : null }
  const was = setOf(readFileSync(join(migDir, '131_merge_games.sql'), 'utf8'))
  const is = setOf(raw)
  if (!was || !is || was !== is) problems.push("merge_games' UPDATE of the kept row differs from 131's (the rules are mirrored in tgMergeModel.ts)")
  // Every column it sets is one the undo may write back, and the other way round.
  const setCols = [...(is ?? '').matchAll(/(?:^|,)\s*([a-z_]+)\s*=\s*(?:case|coalesce|greatest|least|k\.)/g)].map(m => m[1]).sort()
  const list = /c_cols\s+constant text\[\] := array\[([\s\S]*?)\];/.exec(sql)
  const undoCols = list ? [...list[1].matchAll(/'([a-z_]+)'/g)].map(m => m[1]).sort() : []
  const undoSet = /r := jsonb_populate_record\(k, v_before\);\s*update public\.games set([\s\S]*?)where id = j\.kept_id and user_id = uid;/.exec(sql)
  const written = undoSet ? [...undoSet[1].matchAll(/([a-z_]+) = r\.([a-z_]+)/g)].map(m => (m[1] === m[2] ? m[1] : `${m[1]}≠${m[2]}`)).sort() : []
  // A merge ticks no plan (owner, 24.12.2026): both writes of the kept game sit between "on" and "off", and 211's rule
  // is its own words plus the one check that reads the setting.
  const quiet = /perform set_config\('app\.game_merge', 'on', true\);(?:(?!set_config)[\s\S])*?update public\.games set(?:(?!set_config)[\s\S])*?where id = (keep_id|j\.kept_id) and user_id = uid;\s*perform set_config\('app\.game_merge', '', true\);/g
  const quieted = [...sql.matchAll(quiet)].map(m => m[1]).sort()
  if (quieted.join() !== 'j.kept_id,keep_id') problems.push(`a write of the kept game can tick a plan (quiet: ${quieted.join() || 'none'})`)
  const ruleOf = text => { const m = /create or replace function public\.game_play_closes_plan\(\)[\s\S]*?(?=revoke all on function public\.game_play_closes_plan)/.exec(text); return m ? code(m[0]) : null }
  const skip = "if current_setting('app.game_merge', true) = 'on' then return null; end if; "
  const rule = ruleOf(raw), rule211 = ruleOf(readFileSync(join(migDir, '211_linked_plans.sql'), 'utf8'))
  if (!rule || !rule211 || !rule.includes(skip) || rule.replace(skip, '') !== rule211) problems.push("game_play_closes_plan is not 211's rule plus the one check for a merge")
  if (setCols.length < 50) problems.push(`only ${setCols.length} columns read from merge_games' UPDATE`)
  if (setCols.join() !== undoCols.join()) problems.push(`the undo's column list differs from what the merge sets: ${[...setCols.filter(c => !undoCols.includes(c)), ...undoCols.filter(c => !setCols.includes(c))].join(', ')}`)
  if (setCols.join() !== written.join()) problems.push(`the undo's UPDATE differs from what the merge sets: ${[...setCols.filter(c => !written.includes(c)), ...written.filter(c => !setCols.includes(c))].join(', ')}`)
  if (problems.length) fail(`migration 246 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-game-merge-undo: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args, input) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', input, stdio: [input == null ? 'ignore' : 'pipe', 'pipe', 'pipe'], maxBuffer: 1 << 28 })
const lines = e => (e.stderr || e.message || '').toString().split('\n').filter(l => /ERROR|FAIL|LINE|CONTEXT|DETAIL/.test(l)).slice(0, 8).join('\n')
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${lines(e)}`); throw e } }
const scratch = mkdtempSync(join(tmpdir(), 'game-merge-undo-'))
const migrations = readdirSync(migDir).filter(f => /^\d+_.*\.sql$/.test(f)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || (a < b ? -1 : 1))
// A file's text with each named part replaced exactly once (a part that is no longer there stops the run).
const adapted = (file, swaps) => {
  let text = readFileSync(join(migDir, file), 'utf8')
  for (const [a, b] of swaps) {
    const found = typeof a === 'string' ? text.split(a).length - 1 : (text.match(new RegExp(a.source, a.flags.includes('g') ? a.flags : a.flags + 'g')) || []).length
    if (found !== 1) throw new Error(`${file} no longer has, once, what this runner replaces: ${String(a).slice(0, 70)}`)
    text = text.replace(a, b)
  }
  return text
}
// Every migration as the deploy runs it — the same three files adapted as in verify-db-definer-path.mjs (pgvector,
// pg_cron/pg_net, the owner lock's seed); a change there belongs here too.
function applyMigrations(db) {
  for (const file of migrations) {
    const n = parseInt(file, 10)
    let path = join(migDir, file)
    if (file === '065_ai_semantic_and_reviews.sql') {
      path = join(scratch, file)
      writeFileSync(path, adapted(file, [
        ['create extension if not exists vector;', ''],
        ['vector(768)', 'text'],
        [/create index if not exists idx_ai_embeddings_hnsw[\s\S]*?;/, ''],
        [/create or replace function public\.ai_semantic_search[\s\S]*?grant {2}execute on function public\.ai_semantic_search\(text, int\) to authenticated;/, ''],
      ]))
    } else if (file === '068_push_subscriptions.sql') {
      path = join(scratch, file)
      writeFileSync(path, adapted(file, [['create extension if not exists pg_cron;', ''], ['create extension if not exists pg_net;', '']]))
    } else if (file === '139_owner_lock.sql') {
      psql(db, ['-c', `insert into auth.users (id) values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002'), ('00000000-0000-0000-0000-000000000003');
        create table if not exists public.app_allowed_users (user_id uuid primary key references auth.users (id) on delete cascade, note text, added_at timestamptz not null default now());
        insert into public.app_allowed_users (user_id, note) values ('00000000-0000-0000-0000-000000000001', 'owner'), ('00000000-0000-0000-0000-000000000002', 'test account');`])
    }
    step(file, () => psql(db, [...(n > 140 ? ['--single-transaction'] : []), '-f', path]))
  }
}

const dbName = `gmu_${process.pid}_${Date.now() % 100000}`
const db = withDb(url, dbName)
let exitCode = 0
const said = []
try {
  psql(url, ['-c', `create database ${dbName}`])
  step('base', () => psql(db, ['-f', join(root, 'scripts/db-tests/definer-path/base.sql')]))
  applyMigrations(db)

  // 2. A second run changes nothing.
  const catalogue = () => psql(db, ['-At', '-c', `
    select md5(string_agg(x, '|' order by x)) from (
      select 'col ' || column_name || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') as x from information_schema.columns where table_schema = 'public' and table_name = 'game_merge_journal'
      union all select 'pol ' || policyname || ' ' || cmd || ' ' || permissive || ' ' || coalesce(qual, '') from pg_policies where tablename = 'game_merge_journal'
      union all select 'idx ' || indexdef from pg_indexes where tablename = 'game_merge_journal'
      union all select 'acl ' || coalesce(relacl::text, '') from pg_class where oid = 'public.game_merge_journal'::regclass
      union all select 'colacl ' || attname || ' ' || coalesce(attacl::text, '') from pg_attribute where attrelid = 'public.game_merge_journal'::regclass and attnum > 0
      union all select 'fn ' || p.oid::regprocedure::text || ' ' || md5(p.prosrc) || ' ' || coalesce(p.proacl::text, '') || ' ' || coalesce(p.proconfig::text, '') from pg_proc p where p.proname in ('merge_games', 'undo_game_merge') and p.pronamespace = 'public'::regnamespace
    ) s`]).trim()
  const once = catalogue()
  step('246 a second time', () => psql(db, ['--single-transaction', '-f', join(migDir, NAME)]))
  if (catalogue() !== once) throw new Error('a second run of 246 changed the journal table, its rights or the two functions')
  said.push('246 ran twice with the same catalogue')

  // 3. The scenarios. Each passing check prints a NOTICE ("ok  …") on stderr; a failing one raises.
  const run = spawnSync('psql', [db, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(testDir, 'scenarios.sql')], { encoding: 'utf8', maxBuffer: 1 << 28 })
  const passed = (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
  if (run.status !== 0) throw Object.assign(new Error('scenarios.sql failed'), { stderr: run.stderr })
  if (passed < 60) throw new Error(`only ${passed} scenarios reported ok`)
  said.push(`${passed} scenarios passed`)

  // 4. The preview equals the database: tgMergeModel.mergeFields against merge_games, pair by pair.
  const require = createRequire(import.meta.url)
  require('sucrase/register')
  const { mergeFields } = require('../src/features/games/test-game/tgMergeModel.ts')
  const pairs = JSON.parse(readFileSync(join(testDir, 'pairs.json'), 'utf8'))
  const U1 = '00000000-0000-0000-0000-000000000001'
  const asOwner = sql => `set role authenticated; select set_config('request.jwt.claim.sub', '${U1}', false);\n${sql}\nreset role;`
  const lit = v => `'${JSON.stringify(v).replace(/'/g, "''")}'`
  const TIME = /^\d{4}-\d{2}-\d{2}T/
  const same = (a, b) => {
    if (a == null || b == null) return (a ?? null) === (b ?? null)
    if (typeof a === 'string' && typeof b === 'string' && TIME.test(a) && TIME.test(b)) return Date.parse(a) === Date.parse(b)
    if (typeof a === 'number' || typeof b === 'number') return Number(a) === Number(b)
    return JSON.stringify(a) === JSON.stringify(b)
  }
  let compared = 0
  pairs.forEach((pair, i) => {
    const id = n => `ee${String(i).padStart(6, '0')}-0000-4000-8000-00000000000${n}`
    const make = (gid, patch) => `
      insert into public.games (id, user_id, title, library) values ('${gid}', '${U1}', 'x', 'retro');
      create temp table _g as select (jsonb_populate_record(g, ${lit(patch)}::jsonb)).* from public.games g where g.id = '${gid}';
      delete from public.games where id = '${gid}';
      insert into public.games select * from _g;
      drop table _g;`
    const out = psql(db, ['-At'], `${make(id(1), pair.keep)}${make(id(2), pair.drop)}
      select 'KEEP' || to_jsonb(g)::text from public.games g where g.id = '${id(1)}';
      select 'DROP' || to_jsonb(g)::text from public.games g where g.id = '${id(2)}';
      ${asOwner(`select public.merge_games('${id(1)}', '${id(2)}') is not null;`)}
      select 'ROW' || to_jsonb(g)::text from public.games g where g.id = '${id(1)}';`)
    const read = tag => JSON.parse(new RegExp(`^${tag}(.*)$`, 'm').exec(out)[1])
    const row = read('ROW')
    const predicted = mergeFields({ ...read('KEEP'), platforms: [] }, { ...read('DROP'), platforms: [] })
    const wrong = Object.keys(predicted).filter(f => f in row && f !== 'updated_at' && !same(predicted[f], row[f]))
    if (wrong.length) throw new Error(`pair "${pair.name}": the preview and merge_games disagree on ${wrong.map(f => `${f} (preview ${JSON.stringify(predicted[f])}, database ${JSON.stringify(row[f])})`).join('; ')}`)
    compared += Object.keys(predicted).filter(f => f in row).length
  })
  said.push(`the preview (tgMergeModel) equals merge_games on ${pairs.length} pairs (${compared} fields)`)
} catch (e) {
  exitCode = 1
  console.error(e.stderr ? lines(e) || e.stderr : e.message)
} finally {
  rmSync(scratch, { recursive: true, force: true })
  if (!process.env.KEEP_DB) { try { psql(url, ['-c', `drop database if exists ${dbName}`]) } catch { /* best effort */ } } else console.log(`kept ${dbName}`)
}
if (exitCode) process.exit(exitCode)
console.log(`verify-db-game-merge-undo: static checks passed; ${said.join('; ')}`)
