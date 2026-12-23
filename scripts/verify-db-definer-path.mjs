// Runs migration 244's checks (no SECURITY DEFINER function with a plain `search_path = public`; the cache translation
// of a watch reads its date by the minute) on ONE throwaway database built from EVERY migration:
//   scripts/db-tests/definer-path/base.sql (what Supabase provides, as stand-ins), then each file of
//   supabase/migrations in number order as the deploy runs it (above 140: one transaction a file).
// What it proves, in this order:
//   1. the inventory: pg_proc at 243 equals what scripts/verify-definer-path.cjs reads from the files (every function's
//      signature, SECURITY DEFINER flag, search_path and language), and 244 lists exactly the functions that were not
//      '' — each with the md5 of the body it has here;
//   2. before 244: before.sql shows the seconds left in the cache column; 244 refuses to run while authenticated may
//      CREATE in public; a function whose body is not the proven one gets `public, pg_temp` — only from a plain
//      `public`; with any other setting, or none, it is left with a warning — and a missing one is skipped;
//   3. 244 twice: the catalogue is the same after the second run, and against 243 ONLY the search_path of the listed
//      functions changed (and media_watch_reconcile's body) — owner, rights, volatility and result type of every
//      function in public are as they were;
//   4. the names: no function 244 gives '' — nor one that runs under its search_path (a trigger function without its
//      own that its writes fire, a function it calls) — names a table, type or function outside pg_catalog without
//      its schema; the LANGUAGE sql ones are re-created from their own definition (Postgres validates them under '');
//   5. the run: scenarios.sql passes, and for EVERY schema-qualified name in each of those functions a copy with that
//      one name unqualified makes the name check complain AND the scenarios fail (or Postgres refuse the copy) — so
//      the scenarios reach every statement that names anything;
//      149's and 161's own scenarios still pass with 244's media_watch_reconcile (on 149's own base);
//   6. the rule at the newest migration: every SECURITY DEFINER function in public has '' or is on the static
//      script's short list.
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-definer-path.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const migDir = join(root, 'supabase/migrations')
const testDir = join(root, 'scripts/db-tests/definer-path')
const { functionsNow, NOT_EMPTY_YET } = createRequire(import.meta.url)('./verify-definer-path.cjs')
const NAME_244 = '244_definer_search_path.sql'
const sql244 = readFileSync(join(migDir, NAME_244), 'utf8')
const fail = msg => { console.error(`verify-db-definer-path: ${msg}`); process.exit(1) }
const norm = s => s.replace(/\s+/g, ' ').trim()
const code = s => norm(s.replace(/--.*$/gm, ''))

// What 244 lists: [{ fn: 'public.name(args)', md5 | null, want }], in the file's order.
const listed = []
for (const [tag, want] of [['empty', '""'], ['pg-temp', 'public, pg_temp']]) {
  const block = new RegExp(`-- <definer-path:${tag}>\\n([\\s\\S]*?)-- </definer-path:${tag}>`).exec(sql244)
  if (!block) fail(`244 has no <definer-path:${tag}> list`)
  for (const m of block[1].matchAll(/^\s*\('(public\.\w+\([^']*\))',\s*(?:'([0-9a-f]{32})'|null)\),?\s*$/gm)) listed.push({ fn: m[1], md5: m[2] ?? null, want })
}
const RECONCILE = 'public.media_watch_reconcile()'

// ── Static: 244 is ALTER … SET and one CREATE OR REPLACE, and that one is 149's function but for the listed lines ──
{
  const sql = sql244.replace(/--.*$/gm, '')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/\bnet\.http_|vault\.|cron\./i.test(sql)) problems.push('a call outside the database')
  if (/create table|drop table|drop column|add column|create (constraint )?trigger|drop trigger|create policy|drop policy|drop function/i.test(sql)) problems.push('a table, column, trigger, policy or function created or dropped')
  if (/\bgrant\s|\brevoke\s/i.test(sql.replace(/raise exception '[^;]*;/gi, ''))) problems.push('a grant or a revoke (every function keeps its rights)')
  const top = sql.replace(/\$\$[\s\S]*?\$\$/g, '$$ $$')
  if (/\b(update|insert\s+into|delete\s+from|truncate)\b/i.test(top)) problems.push('a write outside a function body')
  const made = [...sql.matchAll(/create or replace function (public\.\w+)\(/gi)].map(m => m[1])
  if (made.join() !== 'public.media_watch_reconcile') problems.push(`functions re-created other than media_watch_reconcile: ${made.join(', ')}`)
  if (listed.filter(l => l.want === '""').length !== 25 || listed.filter(l => l.want !== '""').length !== 2) problems.push(`its lists hold ${listed.length} functions, not 25 + 2`)
  if (!listed.every(l => (l.want === '""') === !!l.md5)) problems.push("a line for '' without the proven body's md5, or one for public, pg_temp with one")
  if (/search_path\s*(=|to)\s*'?public'?\s*(as\b|;|$)/im.test(sql)) problems.push('a plain search_path = public')

  // media_watch_reconcile: 149's text with only these lines changed (comments may differ, the code may not).
  const cut = (text, start, end = '\n$$;') => { const i = text.indexOf(start); const j = i < 0 ? -1 : text.indexOf(end, i); return j < 0 ? null : text.slice(i, j + end.length) }
  const start = 'CREATE OR REPLACE FUNCTION public.media_watch_reconcile() RETURNS trigger'
  const was = cut(readFileSync(join(migDir, '149_media_watches.sql'), 'utf8'), start)
  const is = cut(sql244, start)
  const changes = [
    ['LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$', "LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$"],
    ["v_at := date_trunc('second', e.watched_at);", "v_at := date_trunc('minute', e.watched_at, 'UTC');"],
    ["v_at := date_trunc('second', m.watched_at);", "v_at := date_trunc('minute', m.watched_at, 'UTC');"],
    ['IF v_n = v_target AND v_latest IS NOT DISTINCT FROM v_at THEN RETURN NULL; END IF;', `IF v_n = v_target AND date_trunc('minute', v_latest, 'UTC') IS NOT DISTINCT FROM v_at THEN
    IF (v_kind = 'episode' AND e.watched_at IS DISTINCT FROM v_latest) OR (v_kind = 'movie' AND m.watched_at IS DISTINCT FROM v_latest) THEN
      v_prev := current_setting('app.media_watch_cache', true);
      PERFORM set_config('app.media_watch_cache', 'on', true);
      IF v_kind = 'episode' THEN
        UPDATE public.user_tv_episodes SET watched_at = v_latest WHERE id = e.id;
      ELSE
        UPDATE public.user_movie_entries SET watched_at = v_latest WHERE id = m.id;
      END IF;
      PERFORM set_config('app.media_watch_cache', coalesce(v_prev, ''), true);
    END IF;
    RETURN NULL;
  END IF;`],
    ['v_moved := v_n > 0 AND v_latest IS DISTINCT FROM v_at;', "v_moved := v_n > 0 AND date_trunc('minute', v_latest, 'UTC') IS DISTINCT FROM v_at;"],
    ['IF v_latest IS DISTINCT FROM v_at THEN', "IF date_trunc('minute', v_latest, 'UTC') IS DISTINCT FROM v_at THEN"],
  ]
  if (!was || !is) problems.push('media_watch_reconcile not found in 149 or 244')
  else {
    let want = code(was)
    for (const [a, b] of changes) {
      const parts = want.split(norm(a))
      if (parts.length !== 2) { problems.push(`149's media_watch_reconcile no longer has "${a.slice(0, 50)}…" once`); continue }
      want = parts.join(norm(b))
    }
    if (want !== code(is)) problems.push("244's media_watch_reconcile differs from 149's beyond the listed lines")
    if (/date_trunc\('second'/.test(is)) problems.push('media_watch_reconcile still reads a time by the second')
  }
  if (problems.length) fail(`migration 244 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-definer-path: static checks passed; database checks skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args, input) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', input, stdio: [input == null ? 'ignore' : 'pipe', 'pipe', 'pipe'], maxBuffer: 1 << 28 })
// Rows of a query as arrays of text.
const rows = (u, sql) => psql(u, ['-At', '-F', '\x1f', '-R', '\x1e', '-c', sql]).replace(/\n$/, '').split('\x1e').filter(Boolean).map(r => r.split('\x1f'))
const lines = e => (e.stderr || e.message || '').toString().split('\n').filter(l => /ERROR|FAIL|LINE|CONTEXT|DETAIL/.test(l)).slice(0, 8).join('\n')
const step = (name, fn) => { try { return fn() } catch (e) { console.error(`FAILED at ${name}:\n${lines(e)}`); throw e } }
const createDb = name => {
  for (let tries = 1; ; tries++) {
    try { return psql(url, ['-c', `create database ${name}`]) } catch (e) {
      if (tries >= 8 || !/is being accessed by other users/.test(String(e.stderr || e.message))) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500)
    }
  }
}
// A file's text with each named part replaced exactly once (a part that is no longer there stops the run).
const adapted = (file, swaps) => {
  let text = readFileSync(join(migDir, file), 'utf8')
  for (const [a, b] of swaps) {
    const found = typeof a === 'string' ? text.split(a).length - 1 : (text.match(new RegExp(a.source, a.flags.includes('g') ? a.flags : a.flags + 'g')) || []).length
    if (found !== 1) throw new Error(`verify-db-definer-path: ${file} no longer has, once, what this runner replaces: ${String(a).slice(0, 70)}`)
    text = text.replace(a, b)
  }
  return text
}
// One file in a transaction that is rolled back; answers the number of "ok" notices. Throws when a statement fails.
const inRollback = (db, file, before = '') => {
  const run = spawnSync('psql', [db, '-v', 'ON_ERROR_STOP=1', '-q'], { encoding: 'utf8', input: `begin;\n${before}\n\\i ${file}\nrollback;\n`, maxBuffer: 1 << 28 })
  if (run.status !== 0) throw Object.assign(new Error('failed'), { stderr: run.stderr })
  return (run.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
}

const scratch = mkdtempSync(join(tmpdir(), 'definer-path-'))
const migrations = readdirSync(migDir).filter(f => /^\d+_.*\.sql$/.test(f)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || (a < b ? -1 : 1))
// The migrations numbered from..to, each as the deploy runs it. Three files meet something a plain Postgres has no
// stand-in for; what is cut is named here and nothing else is.
function applyMigrations(db, from, to) {
  for (const file of migrations) {
    const n = parseInt(file, 10)
    if (n < from || n > to) continue
    let path = join(migDir, file)
    if (file === '065_ai_semantic_and_reviews.sql') {
      // pgvector: the embedding column as text, no HNSW index, no search function (201 drops the function and the table's use).
      path = join(scratch, file)
      writeFileSync(path, adapted(file, [
        ['create extension if not exists vector;', ''],
        ['vector(768)', 'text'],
        [/create index if not exists idx_ai_embeddings_hnsw[\s\S]*?;/, ''],
        [/create or replace function public\.ai_semantic_search[\s\S]*?grant {2}execute on function public\.ai_semantic_search\(text, int\) to authenticated;/, ''],
      ]))
    } else if (file === '068_push_subscriptions.sql') {
      // pg_cron and pg_net are base.sql's stand-in schemas, not extensions.
      path = join(scratch, file)
      writeFileSync(path, adapted(file, [['create extension if not exists pg_cron;', ''], ['create extension if not exists pg_net;', '']]))
    } else if (file === '139_owner_lock.sql') {
      // 139 finds the owner by the data an account owns; a new database has none, so the allow-list is seeded as 139's
      // own message says to: account 1 is the owner, 2 a test account, 3 is outside the lock.
      psql(db, ['-c', `insert into auth.users (id) values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002'), ('00000000-0000-0000-0000-000000000003');
        create table if not exists public.app_allowed_users (user_id uuid primary key references auth.users (id) on delete cascade, note text, added_at timestamptz not null default now());
        insert into public.app_allowed_users (user_id, note) values ('00000000-0000-0000-0000-000000000001', 'owner'), ('00000000-0000-0000-0000-000000000002', 'test account');`])
    }
    step(file, () => psql(db, [...(n > 140 ? ['--single-transaction'] : []), '-f', path]))
  }
}

// ── Reading the catalogue ──
const SIG = "p.proname || '(' || coalesce((select string_agg(format_type(t, null), ', ' order by o) from unnest(p.proargtypes) with ordinality a(t, o)), '') || ')'"
const PATH_OF = "(select substr(c, 13) from unnest(p.proconfig) c where c like 'search_path=%')"
// Every function of public (not an extension's): what must stay, and what 244 may change.
const snapshot = db => new Map(rows(db, `
  select ${SIG}, coalesce(${PATH_OF}, '(none)'), md5(p.prosrc),
         concat_ws('|', pg_get_userbyid(p.proowner), coalesce(p.proacl::text, '(default)'), p.provolatile, p.prosecdef, pg_get_function_result(p.oid), l.lanname,
                   (select string_agg(c, ',' order by c) from unnest(p.proconfig) c where c not like 'search_path=%'), p.proisstrict, p.proparallel),
         md5(regexp_replace(p.prosrc, '\\s+', ' ', 'g')), l.lanname, p.prosecdef, p.prosrc, p.oid
    from pg_proc p join pg_language l on l.oid = p.prolang
   where p.pronamespace = 'public'::regnamespace and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`)
  .map(([sig, path, src, rest, md5, lang, definer, body, oid]) => [sig, { sig, path, src, rest, md5, lang, definer: definer === 't', body, oid }]))
// 'public.name(a, b)' as 244 writes it → the signature the catalogue prints.
const sigOf = (db, fn) => rows(db, `select ${SIG} from pg_proc p where p.oid = to_regprocedure('${fn}')`)[0]?.[0]

// ── The name check: nothing outside pg_catalog named without its schema ──
function catalogue(db) {
  const set = sql => new Set(rows(db, sql).map(r => r[0]))
  const outside = "n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')"
  return {
    catFns: set("select distinct proname from pg_proc where pronamespace = 'pg_catalog'::regnamespace"),
    fns: set(`select distinct p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where ${outside}`),
    rels: set(`select distinct c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where ${outside} and c.relkind in ('r', 'v', 'm', 'p', 'f', 'S')`),
    types: set(`select distinct t.typname from pg_type t join pg_namespace n on n.oid = t.typnamespace where ${outside}`),
    ops: set("select distinct o.oprname from pg_operator o join pg_namespace n on n.oid = o.oprnamespace where n.nspname <> 'pg_catalog'"),
  }
}
// A body as code (comments dropped, quoted text blanked) and its quoted texts.
function parts(body) {
  let text = ''
  const quoted = []
  let i = 0
  while (i < body.length) {
    const c = body[i]
    if (c === '-' && body[i + 1] === '-') { const j = body.indexOf('\n', i); i = j < 0 ? body.length : j; continue }
    if (c === '/' && body[i + 1] === '*') { const j = body.indexOf('*/', i); i = j < 0 ? body.length : j + 2; continue }
    if (c === "'") {
      let j = i + 1
      while (j < body.length) { if (body[j] === "'" && body[j + 1] === "'") j += 2; else if (body[j] === "'") break; else j++ }
      quoted.push(body.slice(i + 1, j).replace(/''/g, "'")); text += "''"; i = j + 1; continue
    }
    text += c; i++
  }
  return { text, quoted }
}
function unqualified(cat, body) {
  const out = new Set()
  const { text, quoted } = parts(body)
  const scan = (src, where) => {
    // A call of a function that lives outside pg_catalog (a name pg_catalog has too resolves there under any path).
    for (const m of src.matchAll(/(?<![\w.$"])([a-z_][a-z0-9_]*)\s*\(/gi)) {
      const n = m[1].toLowerCase()
      if (cat.fns.has(n) && !cat.catFns.has(n)) out.add(`${where}calls ${n}() without its schema`)
    }
    // A table, view or sequence where a query names one.
    for (const m of src.matchAll(/\b(from|join|update|into|only|table|using)\s+("?)([a-z_][a-z0-9_]*)\2(?![\w.])/gi)) {
      if (cat.rels.has(m[3].toLowerCase())) out.add(`${where}${m[1].toLowerCase()} ${m[3]} without its schema`)
    }
    // A type: a cast, a %ROWTYPE / %TYPE, a declared variable.
    for (const m of src.matchAll(/::\s*("?)([a-z_][a-z0-9_]*)\1(?![\w.])/gi)) if (cat.types.has(m[2].toLowerCase())) out.add(`${where}::${m[2]} without its schema`)
    for (const m of src.matchAll(/(?<![\w.$"])([a-z_][a-z0-9_]*)\s*%\s*(rowtype|type)\b/gi)) out.add(`${where}${m[1]}%${m[2]} without its schema`)
    for (const m of src.matchAll(/^\s*[a-z_][a-z0-9_]*\s+(?:constant\s+)?("?)([a-z_][a-z0-9_]*)\1\s*(?::=|;|default\b)/gim)) if (cat.types.has(m[2].toLowerCase())) out.add(`${where}a variable of type ${m[2]} without its schema`)
  }
  scan(text, '')
  // An operator that lives outside pg_catalog (pg_trgm's) is not found with '' either.
  for (const op of cat.ops) {
    const at = text.indexOf(op)
    if (at >= 0 && !(op === '%' && /^%\s*(rowtype|type)\b/i.test(text.slice(at)))) out.add(`uses the operator ${op}, which lives outside pg_catalog`)
  }
  // Quoted text that is SQL (EXECUTE) or a name handed to to_regclass and its like.
  for (const q of quoted) {
    if (/\b(select|insert|update|delete)\b/i.test(q)) scan(q, 'in quoted SQL: ')
    else if (/^[a-z_][a-z0-9_]*$/i.test(q) && (cat.rels.has(q.toLowerCase()) || (cat.fns.has(q.toLowerCase()) && !cat.catFns.has(q.toLowerCase()))) && new RegExp(`to_reg\\w+\\(\\s*'${q}'`, 'i').test(body)) out.add(`to_reg…('${q}') without its schema`)
  }
  return [...out]
}

// The functions that run under a function's search_path: those with none of their own that it calls, or that a
// trigger fires on a table it writes (or on a table a foreign key carries the write on to) — and theirs in turn.
function underItsPath(db, snap, startSigs) {
  const byName = new Map()
  for (const f of snap.values()) { if (!byName.has(f.sig.split('(')[0])) byName.set(f.sig.split('(')[0], []); byName.get(f.sig.split('(')[0]).push(f) }
  const byOid = new Map([...snap.values()].map(f => [f.oid, f]))
  const triggers = new Map()
  for (const [table, oid] of rows(db, "select c.relname, t.tgfoid from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'public'::regnamespace and not t.tgisinternal and t.tgenabled <> 'D'")) {
    if (!triggers.has(table)) triggers.set(table, [])
    triggers.get(table).push(oid)
  }
  const children = new Map()
  for (const [parent, child] of rows(db, "select p.relname, c.relname from pg_constraint k join pg_class p on p.oid = k.confrelid join pg_class c on c.oid = k.conrelid where k.contype = 'f' and p.relnamespace = 'public'::regnamespace and c.relnamespace = 'public'::regnamespace and (k.confdeltype in ('c', 'n', 'd') or k.confupdtype in ('c', 'n', 'd'))")) {
    if (!children.has(parent)) children.set(parent, [])
    children.get(parent).push(child)
  }
  const found = new Map()
  const seen = new Set()
  const visit = (f, via) => {
    if (seen.has(f.sig)) return
    seen.add(f.sig)
    const src = f.body
    for (const m of src.matchAll(/\bpublic\.([a-z_][a-z0-9_]*)\s*\(/gi)) {
      for (const g of byName.get(m[1].toLowerCase()) || []) if (g.path === '(none)' && ['sql', 'plpgsql'].includes(g.lang)) { found.set(g.sig, `${via} calls it`); visit(g, g.sig) }
    }
    const tables = new Set()
    const reach = t => { if (tables.has(t)) return; tables.add(t); for (const c of children.get(t) || []) reach(c) }
    for (const m of src.matchAll(/\b(?:insert\s+into|update|delete\s+from)\s+(?:only\s+)?public\.([a-z_][a-z0-9_]*)/gi)) reach(m[1].toLowerCase())
    for (const t of tables) {
      for (const oid of triggers.get(t) || []) {
        const g = byOid.get(oid)
        if (g && g.path === '(none)') { found.set(g.sig, `a trigger on ${t}, which ${via} writes`); visit(g, g.sig) }
      }
    }
  }
  for (const sig of startSigs) visit(snap.get(sig), sig)
  return found
}

let exitCode = 0
const dbName = `dp_${process.pid}_${Date.now() % 100000}`
const db = withDb(url, dbName)
const db149Name = `${dbName}_149`
const db149 = withDb(url, db149Name)
const said = []
try {
  createDb(dbName)
  step('base', () => psql(db, ['-f', join(testDir, 'base.sql')]))
  applyMigrations(db, 0, 243)

  // 1. The inventory at 243: the catalogue and the files agree, and 244 lists exactly what is not ''.
  const at243 = snapshot(db)
  const files = functionsNow(243).now
  const pathText = p => (p == null ? '(none)' : p === "''" ? '""' : p)
  const differ = []
  for (const [sig, f] of files) {
    const d = at243.get(sig)
    if (!d) differ.push(`${sig}: in the files (${f.file}), not in the database`)
    else if (d.definer !== f.definer || d.path !== pathText(f.path) || d.lang !== f.language) differ.push(`${sig}: the files say definer ${f.definer}, search_path ${pathText(f.path)}, ${f.language}; the database ${d.definer}, ${d.path}, ${d.lang}`)
  }
  for (const sig of at243.keys()) if (!files.has(sig)) differ.push(`${sig}: in the database, not in the files`)
  if (differ.length) throw new Error(`the functions read from the migration files and from pg_proc differ:\n  ${differ.slice(0, 12).join('\n  ')}`)
  const definer243 = [...at243.values()].filter(f => f.definer)
  const open243 = definer243.filter(f => f.path !== '""').map(f => f.sig).sort()
  for (const l of listed) {
    l.sig = sigOf(db, l.fn)
    if (!l.sig) throw new Error(`244 lists ${l.fn}, which the migrations do not make`)
    if (l.md5 && at243.get(l.sig).md5 !== l.md5) throw new Error(`244's md5 for ${l.fn} is not its body's here (${at243.get(l.sig).md5})`)
  }
  const handled = [...listed.map(l => l.sig), 'media_watch_reconcile()', 'ai_run_read_query(text)'].sort()
  if (open243.join('|') !== handled.join('|')) throw new Error(`244 does not handle exactly the SECURITY DEFINER functions without '' at 243: not handled ${open243.filter(s => !handled.includes(s)).join(', ') || '-'}; extra ${handled.filter(s => !open243.includes(s)).join(', ') || '-'}`)
  if (definer243.some(f => f.path === '(none)')) throw new Error('a SECURITY DEFINER function with no search_path at all at 243')
  said.push(`${at243.size} functions at 243 read the same from the files and from pg_proc; ${definer243.length} are SECURITY DEFINER, ${open243.length} of them not ''`)

  // 2. Before 244: the seconds stay in the cache column; the two guards of the migration.
  const beforeOk = step('before.sql (243)', () => inRollback(db, join(testDir, 'before.sql')))
  if (beforeOk !== 2) throw new Error(`before.sql was expected to show the defect twice at 243, showed it ${beforeOk} times`)
  {
    const run = spawnSync('psql', [db, '-v', 'ON_ERROR_STOP=1', '-q'], { encoding: 'utf8', input: `begin;\ngrant create on schema public to authenticated;\n\\i ${join(migDir, NAME_244)}\nrollback;\n` })
    if (run.status === 0 || !/244: anon or authenticated may CREATE in schema public\. Nothing was changed/.test(run.stderr)) throw new Error('244 ran although authenticated may CREATE in schema public')
    // What 244 meets on a database that is not the migrations': a body that is not the proven one, with a plain `public`
    // (→ public, pg_temp) and with no search_path at all (→ left, with a warning); a listed function with another
    // setting (→ left, with a warning); one that is not there (→ skipped); one that is '' already (→ left).
    const drifted = `create or replace function public.repeat_google_connected(p_user uuid) returns boolean language plpgsql stable security definer set search_path = public as $f$
      begin perform 1; return false; end $f$;
      create or replace function public.item_conversions_keep() returns trigger language plpgsql security definer as $f$
      begin perform 1; if not exists (select 1 from auth.users where id = old.user_id) then return old; end if; raise exception 'kept' using errcode = 'IT020'; end $f$;
      alter function public.training_first_plan_backfill() set search_path = public, extensions;
      alter function public.training_move_past_week(uuid, date, time, time) set search_path = '';
      drop function public.set_task_parent_from_google(uuid, uuid, uuid);`
    const guard = spawnSync('psql', [db, '-v', 'ON_ERROR_STOP=1', '-q', '-At'], { encoding: 'utf8', input: `begin;\n${drifted}\n\\i ${join(migDir, NAME_244)}\nselect 'GUARD ' || p.proname || ' ' || coalesce(${PATH_OF}, '(none)') from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('repeat_google_connected', 'item_conversions_keep', 'training_first_plan_backfill', 'training_move_past_week', 'set_task_parent_from_google', 'log_audit') order by 1;\nrollback;\n` })
    if (guard.status !== 0) throw Object.assign(new Error('failed'), { stderr: guard.stderr })
    const got = guard.stdout.split('\n').filter(l => l.startsWith('GUARD ')).join('; ')
    if (got !== 'GUARD item_conversions_keep (none); GUARD log_audit ""; GUARD repeat_google_connected public, pg_temp; GUARD training_first_plan_backfill public, extensions; GUARD training_move_past_week ""') throw new Error(`244's guards — a body that differs gets public, pg_temp only from a plain public; any other setting, or none, is left; a missing function is skipped; one already '' is left — got: ${got}`)
    for (const text of ['public.item_conversions_keep() has no search_path and not a plain "public", so it is left as it is', 'public.training_first_plan_backfill() has search_path=public, extensions and not a plain "public", so it is left as it is', 'public.repeat_google_connected(uuid) is not the body these migrations define']) {
      if (!guard.stderr.includes(`WARNING:  244: ${text}`)) throw new Error(`244 did not warn: ${text}`)
    }
  }
  said.push("before 244 the cache column keeps the seconds (2 checks); 244 refuses while authenticated may CREATE in public; a body that differs gets public, pg_temp only from a plain public (any other setting, or none, is left with a warning), a missing function is skipped, one already '' is left")

  // 3. 244 twice; only what it names changed.
  step('244 first run', () => psql(db, ['--single-transaction', '-f', join(migDir, NAME_244)]))
  const once = snapshot(db)
  step('244 second run', () => psql(db, ['--single-transaction', '-f', join(migDir, NAME_244)]))
  const after = snapshot(db)
  const same = (a, b, keys) => [...a].filter(([sig, f]) => !b.has(sig) || keys.some(k => f[k] !== b.get(sig)[k])).map(([sig]) => sig)
  if (once.size !== after.size || same(once, after, ['path', 'src', 'rest']).length) throw new Error(`a second run of 244 changed: ${same(once, after, ['path', 'src', 'rest']).join(', ')}`)
  const want = new Map(listed.map(l => [l.sig, l.want]))
  want.set('media_watch_reconcile()', '""')
  const wrong = []
  for (const [sig, f] of after) {
    const b = at243.get(sig)
    if (!b) { wrong.push(`${sig} is new`); continue }
    if (f.rest !== b.rest) wrong.push(`${sig}: its owner, rights, volatility, result or other settings changed`)
    if (f.src !== b.src && sig !== 'media_watch_reconcile()') wrong.push(`${sig}: its body changed`)
    if (f.path !== (want.get(sig) ?? b.path)) wrong.push(`${sig}: search_path ${f.path}, expected ${want.get(sig) ?? b.path}`)
  }
  if (after.size !== at243.size) wrong.push('a function was added or dropped')
  if (after.get('media_watch_reconcile()').src === at243.get('media_watch_reconcile()').src) wrong.push('media_watch_reconcile was not re-created')
  if (wrong.length) throw new Error(`after 244:\n  ${wrong.join('\n  ')}`)
  said.push(`244 ran twice with the same catalogue; against 243 only the search_path of its ${listed.length} listed functions and media_watch_reconcile (body and search_path) changed`)

  // 4. The names.
  const cat = catalogue(db)
  const empty = [...listed.filter(l => l.want === '""').map(l => l.sig), 'media_watch_reconcile()']
  const under = underItsPath(db, after, empty)
  const named = []
  for (const sig of [...empty, ...under.keys()]) for (const finding of unqualified(cat, after.get(sig).body)) named.push(`${sig}${under.has(sig) ? ` (no search_path of its own; ${under.get(sig)})` : ''}: ${finding}`)
  if (named.length) throw new Error(`a name without its schema in a function that runs with search_path '':\n  ${named.join('\n  ')}`)
  const sqlOnes = empty.filter(sig => after.get(sig).lang === 'sql')
  step("LANGUAGE sql functions validated by Postgres under ''", () => psql(db, [], `begin;\nset local check_function_bodies = on;\ndo $$ declare r record; begin for r in select pg_get_functiondef(p.oid) as def from pg_proc p where p.oid in (${sqlOnes.map(s => after.get(s).oid).join(', ')}) loop execute r.def; end loop; end $$;\nrollback;\n`))
  said.push(`no name without its schema in the ${empty.length} functions with '' nor in the ${under.size} without a search_path of their own that run under theirs (${[...under.keys()].map(s => s.split('(')[0]).sort().join(', ')}); the ${sqlOnes.length} LANGUAGE sql ones are accepted by Postgres when re-created under ''`)

  // 5. The run, and one copy per schema-qualified name with that name unqualified.
  const scenarios = join(testDir, 'scenarios.sql')
  const passed = step('scenarios.sql', () => inRollback(db, scenarios))
  const defs = new Map(rows(db, `select ${SIG}, pg_get_functiondef(p.oid) from pg_proc p where p.oid in (${empty.map(s => after.get(s).oid).join(', ')})`))
  let copies = 0
  let refused = 0
  const unnoticed = []
  for (const sig of empty) {
    const def = defs.get(sig)
    const open = def.indexOf('AS $function$') + 'AS $function$'.length
    const close = def.lastIndexOf('$function$')
    const body = def.slice(open, close)
    // Each `schema.` in the body that is not inside a comment.
    const spots = []
    for (const m of body.matchAll(/(?<![\w.])(public|auth)\.(?=[a-z_])/gi)) {
      const lineStart = body.lastIndexOf('\n', m.index) + 1
      if (!body.slice(lineStart, m.index).includes('--')) spots.push(m)
    }
    if (!spots.length) throw new Error(`${sig} names nothing with a schema — nothing to prove it by`)
    // The control: the function re-created as it is must let the scenarios through — or a copy "failing" proves nothing.
    let script = `\\set ON_ERROR_STOP off\nbegin;\n${def};\n\\i ${scenarios}\nselect 'RAN-THROUGH control';\nrollback;\n`
    spots.forEach((m, k) => {
      const copy = body.slice(0, m.index) + body.slice(m.index + m[0].length)
      if (!unqualified(cat, copy).length) unnoticed.push(`${sig}: the name check misses "${body.slice(m.index, m.index + 50).split('\n')[0]}" unqualified`)
      script += `begin;\n${def.slice(0, open)}${copy}${def.slice(close)};\n\\i ${scenarios}\nselect 'RAN-THROUGH ${k}';\nrollback;\n`
    })
    const run = spawnSync('psql', [db, '-q', '-At'], { encoding: 'utf8', input: script, maxBuffer: 1 << 28 })
    copies += spots.length
    if (!/^RAN-THROUGH control$/m.test(run.stdout)) throw new Error(`${sig}: the scenarios do not pass with the function re-created unchanged, so its copies prove nothing`)
    refused += (run.stderr.match(/ERROR: {2}(relation|function|type|operator) .* does not exist\n(?:.*\n){0,6}?.*CONTEXT: {2}compilation of/g) || []).length
    for (const m of run.stdout.matchAll(/^RAN-THROUGH (\d+)$/gm)) {
      const at = spots[Number(m[1])]
      unnoticed.push(`${sig}: the scenarios still pass with "${body.slice(at.index, at.index + 60).split('\n')[0]}" unqualified (occurrence ${Number(m[1]) + 1} of ${spots.length}) — its statement is never run`)
    }
  }
  if (unnoticed.length) throw new Error(`not every name is proven:\n  ${unnoticed.join('\n  ')}`)
  said.push(`${passed} scenarios passed with ''; ${copies} copies, each with one schema-qualified name unqualified, were all noticed by the name check and all failed the scenarios`)

  // 5b. 149's and 161's own scenarios (the watch triggers, the cache, the outbox, Undo, rewatch rounds) with 244's
  //     media_watch_reconcile, on 149's own base as verify-db-watch-minute builds it after 241 (the same one fixture on a
  //     whole minute). Nothing else of them is touched.
  {
    createDb(db149Name)
    const m = f => join(migDir, f)
    const section = (file, tag) => { const x = new RegExp(`-- <${tag}>\\n([\\s\\S]*?)-- </${tag}>`).exec(readFileSync(m(file), 'utf8')); if (!x) throw new Error(`no <${tag}> section in ${file}`); return x[1] }
    step("149's base", () => { for (const f of [join(root, 'scripts/db-tests/media-watches/base.sql'), m('184_trakt_sync_writer_check.sql'), m('144_delete_with_undo.sql'), m('149_media_watches.sql'), m('149_media_watches.sql'), m('150_undo_save.sql'), m('151_undo_save_fixes.sql'), m('161_rewatch_from_watching.sql'), m('161_rewatch_from_watching.sql')]) psql(db149, ['-f', f]) })
    step("241's before trigger, 244's translation", () => { for (const part of [section('241_watch_minute.sql', 'media-watch-before'), section(NAME_244, 'media-watch-reconcile')]) { psql(db149, ['-c', part]); psql(db149, ['-c', part]) } })
    const file149 = join(scratch, 'media-watches-after-244.sql')
    const fixture = `-- A play scrobbled on Trakt (a sync write) finishes a movie's round too.\nreset role;\nbegin;`
    const text149 = readFileSync(join(root, 'scripts/db-tests/media-watches/scenarios.sql'), 'utf8')
    if (text149.split(fixture).length !== 2) throw new Error("media-watches/scenarios.sql no longer has its Trakt scrobble fixture where verify-db-watch-minute and this runner put it on a whole minute")
    writeFileSync(file149, text149.replace(fixture, fixture.replace('reset role;\nbegin;', "reset role;\nupdate public.user_movie_entries set rewatch_started_at = date_trunc('minute', rewatch_started_at, 'UTC') where id = '11000000-0000-0000-0000-000000000005';\nbegin;")))
    const run = file => { const r = spawnSync('psql', [db149, '-v', 'ON_ERROR_STOP=1', '-q', '-f', file], { encoding: 'utf8' }); if (r.status !== 0) throw Object.assign(new Error('failed'), { stderr: r.stderr }); return (r.stderr.match(/NOTICE: {2}ok {2}/g) || []).length }
    const own149 = step("149's scenarios after 244", () => run(file149))
    const own161 = step("161's scenarios after 244", () => run(join(root, 'scripts/db-tests/rewatch-start/scenarios.sql')))
    said.push(`149's own ${own149} scenarios (one Trakt fixture on a whole minute, as after 241) and 161's own ${own161} still pass with 244's media_watch_reconcile`)
  }

  // 6. The rule at the newest migration.
  applyMigrations(db, 245, Infinity)
  const head = [...snapshot(db).values()].filter(f => f.definer)
  const bad = head.filter(f => f.path !== '""' && !(NOT_EMPTY_YET[f.sig] && NOT_EMPTY_YET[f.sig].path === f.path))
  if (bad.length) throw new Error(`a SECURITY DEFINER function without search_path '' (and not on NOT_EMPTY_YET): ${bad.map(f => `${f.sig} (${f.path})`).join(', ')}`)
  said.push(`at the newest migration ${head.length} SECURITY DEFINER functions: ${head.filter(f => f.path === '""').length} with '', ${head.length - head.filter(f => f.path === '""').length} on the list of exceptions`)
} catch (e) {
  exitCode = 1
  console.error(e.stderr ? lines(e) : e.message)
} finally {
  rmSync(scratch, { recursive: true, force: true })
  if (!process.env.KEEP_DB) for (const d of [dbName, db149Name]) { try { psql(url, ['-c', `drop database if exists ${d}`]) } catch { /* best effort */ } }
}
if (exitCode) process.exit(exitCode)
console.log(`verify-db-definer-path: static checks passed; ${said.join('; ')}`)
