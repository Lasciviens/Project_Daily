#!/usr/bin/env node
/*
 * Verification — a SECURITY DEFINER function's search_path (AGENTS.md → Security; migration 244).
 *
 * The rule: "SECURITY DEFINER: `search_path = ''`". With a plain `search_path = public` an unqualified table or type
 * name in such a function is looked up in the caller's temporary schema first. Migration 244 took the last plain
 * `public` away; this keeps it away.
 *
 * It reads every file in supabase/migrations in number order and follows each function through its CREATE [OR
 * REPLACE], ALTER FUNCTION … SET / SECURITY and DROP FUNCTION statements (also inside a DO block, and 244's two marked
 * lists), so what it judges is the NEWEST definition of each function — not the older copies a later migration
 * replaced. Then:
 *   1. every SECURITY DEFINER function ends with `search_path = ''`, or is on NOT_EMPTY_YET below with exactly the
 *      setting written there (`…, pg_temp` last). A new function with a plain `public`, or with none, fails;
 *   2. NOT_EMPTY_YET holds no name that no longer needs it;
 *   3. 244 lists exactly the functions it should (the ones that were not '' at 243), each with its full signature.
 *
 *   Run:  node scripts/verify-definer-path.cjs          the checks
 *         node scripts/verify-definer-path.cjs --json   the functions as JSON (verify-db-definer-path compares them
 *                                                       with pg_proc on a database built from the same files)
 */
const fs = require('fs')
const path = require('path')

const dir = path.join(__dirname, '..', 'supabase', 'migrations')

// Not yet '' — each with the setting it must have and why (the same list is in 244's header and in
// docs/backend/database.md). Nothing is added here without a reason a reviewer accepted.
const NOT_EMPTY_YET = {
  'training_first_plan_backfill()': {
    path: 'public, pg_temp',
    why: '167: tables named without a schema; a one-off backfill helper for the service role',
  },
  'training_move_past_week(uuid, date, time without time zone, time without time zone)': {
    path: 'public, pg_temp',
    why: '169: tables and four helper functions named without a schema, in five branches with no scenario each yet',
  },
  'ai_run_read_query(text)': {
    path: 'public, extensions, pg_temp',
    why: "185/189: it runs the assistant's own SELECT, whose unqualified names must resolve as PostgREST's do",
  },
}

// ── Reading SQL ──────────────────────────────────────────────────────────────────────────────────────────────────────
// Top-level statements of a SQL text, comments dropped; quoted text and dollar-quoted bodies are kept whole.
function statements(sql) {
  const out = []
  let buf = ''
  let i = 0
  const n = sql.length
  while (i < n) {
    const c = sql[i]
    const d = sql[i + 1]
    if (c === '-' && d === '-') { const j = sql.indexOf('\n', i); i = j < 0 ? n : j; continue }
    if (c === '/' && d === '*') {
      let depth = 1
      i += 2
      while (i < n && depth) {
        if (sql[i] === '/' && sql[i + 1] === '*') { depth++; i += 2 } else if (sql[i] === '*' && sql[i + 1] === '/') { depth--; i += 2 } else i++
      }
      continue
    }
    if (c === "'") {
      let j = i + 1
      while (j < n) { if (sql[j] === "'" && sql[j + 1] === "'") j += 2; else if (sql[j] === "'") break; else j++ }
      buf += sql.slice(i, j + 1); i = j + 1; continue
    }
    if (c === '"') { const j = sql.indexOf('"', i + 1); buf += sql.slice(i, j + 1); i = j + 1; continue }
    if (c === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 80))
      if (m) {
        const j = sql.indexOf(m[0], i + m[0].length)
        if (j < 0) throw new Error('a dollar-quoted text that never ends')
        buf += sql.slice(i, j + m[0].length); i = j + m[0].length; continue
      }
    }
    if (c === ';') { if (buf.trim()) out.push(buf.trim()); buf = ''; i++; continue }
    buf += c; i++
  }
  if (buf.trim()) out.push(buf.trim())
  return out
}

// A statement with its first dollar-quoted body cut out: the part that holds LANGUAGE, SECURITY and SET.
function withoutBody(stmt) {
  const m = /\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(stmt)
  if (!m) return { head: stmt, body: null }
  const j = stmt.indexOf(m[0], m.index + m[0].length)
  return { head: `${stmt.slice(0, m.index)} $BODY$ ${stmt.slice(j + m[0].length)}`, body: stmt.slice(m.index + m[0].length, j) }
}

const FUNCTION_STATEMENT = /\b(create|alter|drop)\s+(or\s+replace\s+)?function\b/i
// The dollar-quoted and single-quoted texts directly inside a block of code.
function quotedTexts(code) {
  const out = []
  let i = 0
  while (i < code.length) {
    const c = code[i]
    if (c === '-' && code[i + 1] === '-') { const j = code.indexOf('\n', i); i = j < 0 ? code.length : j; continue }
    if (c === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(code.slice(i, i + 80))
      if (m) {
        const j = code.indexOf(m[0], i + m[0].length)
        if (j < 0) break
        out.push(code.slice(i + m[0].length, j)); i = j + m[0].length; continue
      }
    }
    if (c === "'") {
      let j = i + 1
      while (j < code.length) { if (code[j] === "'" && code[j + 1] === "'") j += 2; else if (code[j] === "'") break; else j++ }
      out.push(code.slice(i + 1, j).replace(/''/g, "'")); i = j + 1; continue
    }
    i++
  }
  return out
}

function splitTop(s) {
  const parts = []
  let depth = 0
  let cur = ''
  for (const ch of s) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) { parts.push(cur); cur = '' } else cur += ch
  }
  if (cur.trim()) parts.push(cur)
  return parts.map(x => x.trim())
}

// Type names as pg_proc prints them (format_type), so a signature here equals one read from the database.
const TYPE_NAMES = {
  int: 'integer', int4: 'integer', int8: 'bigint', int2: 'smallint', bool: 'boolean', float8: 'double precision',
  float4: 'real', timestamptz: 'timestamp with time zone', timestamp: 'timestamp without time zone',
  time: 'time without time zone', timetz: 'time with time zone', varchar: 'character varying',
}
const MANY_WORDS = ['timestamp with time zone', 'timestamp without time zone', 'time with time zone', 'time without time zone', 'double precision', 'character varying']
function typeName(raw) {
  let t = raw.toLowerCase().replace(/\s+/g, ' ').trim().replace(/^public\./, '')
  const list = /\[\]$/.test(t)
  t = t.replace(/\[\]$/, '').replace(/\s*\(\s*\d+(\s*,\s*\d+)?\s*\)/, '')
  return (TYPE_NAMES[t] || t) + (list ? '[]' : '')
}
// One argument: [mode] [name] type [DEFAULT … | = …]. Returns its mode and type.
function argument(text) {
  let s = text.replace(/\s+default\s[\s\S]*$/i, '').replace(/\s*=[\s\S]*$/, '').replace(/\s+/g, ' ').trim()
  let mode = 'in'
  const mm = /^(in|out|inout|variadic)\s+/i.exec(s)
  if (mm) { mode = mm[1].toLowerCase(); s = s.slice(mm[0].length) }
  const lower = s.toLowerCase()
  const bare = lower.replace(/\[\]$/, '')
  const words = s.split(' ')
  if (words.length === 1 || MANY_WORDS.includes(bare)) return { mode, type: typeName(s) }
  return { mode, type: typeName(words.slice(1).join(' ')) }
}
// A function outside public (139's and 208's pg_temp helpers) is not this check's.
const OTHER_SCHEMA = /^"?(?!public"?\.)\w+"?\./i
const cleanName = raw => raw.replace(/"/g, '').toLowerCase().replace(/^public\./, '')
const signature = (name, args) => `${name}(${args.join(', ')})`

// The function statements of one migration, in order.
function events(file, sql) {
  const out = []
  const walk = text => {
    for (const stmt of statements(text)) {
      let m
      if ((m = /^create\s+(?:or\s+replace\s+)?function\s+([\w."]+)\s*\(/i.exec(stmt))) {
        if (OTHER_SCHEMA.test(m[1])) continue
        let i = m[0].length
        let depth = 1
        while (depth && i < stmt.length) { if (stmt[i] === '(') depth++; else if (stmt[i] === ')') depth--; i++ }
        const args = splitTop(stmt.slice(m[0].length, i - 1)).map(argument).filter(a => a.mode !== 'out').map(a => a.type)
        const { head } = withoutBody(stmt.slice(i))
        const set = /\bset\s+search_path\s*(?:=|to)\s*([\s\S]*?)(?=\s+(?:as|language|security|stable|immutable|volatile|strict|parallel|returns|set|cost|rows|leakproof|window|called)\b|\s*\$BODY\$|\s*$)/i.exec(head)
        out.push({
          kind: 'create', file, name: cleanName(m[1]), args,
          definer: /\bsecurity\s+definer\b/i.test(head),
          language: ((/\blanguage\s+'?(sql|plpgsql|c|internal)'?(?![\w.])/i.exec(head) || [])[1] || '').toLowerCase(),
          path: set ? normalPath(set[1]) : null,
        })
      } else if ((m = /^alter\s+function\s+([\w."]+)\s*(\(([\s\S]*?)\))?\s*([\s\S]*)$/i.exec(stmt))) {
        out.push({ kind: 'alter', file, name: cleanName(m[1]), args: m[2] ? splitTop(m[3]).map(a => argument(a).type) : null, rest: m[4].replace(/\s+/g, ' ') })
      } else if ((m = /^drop\s+function\s+(?:if\s+exists\s+)?([\s\S]*)$/i.exec(stmt))) {
        for (const one of splitTop(m[1].replace(/\s+(cascade|restrict)\s*$/i, ''))) {
          const f = /^([\w."]+)\s*(\(([\s\S]*)\))?/.exec(one)
          if (f) out.push({ kind: 'drop', file, name: cleanName(f[1]), args: f[2] ? splitTop(f[3]).map(a => argument(a).type) : null })
        }
      } else if (/^do\s/i.test(stmt)) {
        // A function made or changed from inside a DO block: `execute $f$ create … $f$`, `execute format($f$ … $f$, …)`
        // (140, 181, 183, 204) or `execute 'alter function …'`. Each quoted text in the block is read as SQL.
        // A plain statement in the block (185's `alter function … security definer`) is read too.
        const { body } = withoutBody(stmt)
        if (!body || !FUNCTION_STATEMENT.test(body)) continue
        for (const inner of quotedTexts(body)) if (FUNCTION_STATEMENT.test(inner)) walk(inner)
        for (const part of statements(body)) {
          const at = part.search(FUNCTION_STATEMENT)
          if (at >= 0 && !/['$]/.test(part.slice(0, at))) walk(part.slice(at))
        }
      }
    }
  }
  walk(sql)
  // 244 sets the search_path of its two marked lists from inside one DO block (a line per function).
  for (const [tag, value] of [['empty', "''"], ['pg-temp', 'public, pg_temp']]) {
    const block = new RegExp(`-- <definer-path:${tag}>\\n([\\s\\S]*?)-- </definer-path:${tag}>`).exec(sql)
    if (!block) continue
    for (const line of block[1].split('\n')) {
      const f = /^\s*\('public\.(\w+)\(([^']*)\)',\s*(?:'([0-9a-f]{32})'|null)\),?\s*$/.exec(line)
      if (!f) { if (line.trim()) throw new Error(`${file}: a line in <definer-path:${tag}> is not ('public.name(args)', 'md5' | null): ${line.trim()}`); continue }
      out.push({ kind: 'alter', file, listed: tag, name: f[1], args: f[2].trim() ? splitTop(f[2]).map(a => argument(a).type) : [], rest: `set search_path = ${value}`, md5: f[3] || null })
    }
  }
  return out
}
function normalPath(raw) {
  const t = raw.trim().replace(/\s+/g, ' ')
  if (/^''$|^""$/.test(t)) return "''"
  return t.split(',').map(x => x.trim().replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1')).join(', ')
}

// Every function as the migrations leave it: signature → { definer, path, file (its newest definition), … }.
function functionsNow(upTo = Infinity) {
  const files = fs.readdirSync(dir).filter(f => /^\d+_.*\.sql$/.test(f))
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || (a < b ? -1 : 1))
  const now = new Map()
  const listed = []
  for (const file of files) {
    if (parseInt(file, 10) > upTo) break
    for (const e of events(file, fs.readFileSync(path.join(dir, file), 'utf8'))) {
      const same = e.args == null ? [...now.keys()].filter(k => k.startsWith(`${e.name}(`)) : [signature(e.name, e.args)]
      if (e.kind === 'create') {
        now.set(signature(e.name, e.args), { name: e.name, args: e.args, definer: e.definer, path: e.path, language: e.language, file, changedBy: [] })
      } else if (e.kind === 'drop') {
        for (const k of same) now.delete(k)
      } else {
        if (e.listed) listed.push({ ...e, signature: signature(e.name, e.args), known: now.has(signature(e.name, e.args)) })
        for (const k of same) {
          const f = now.get(k)
          if (!f) continue
          const set = /\bset\s+search_path\s*(?:=|to)\s*(.*)$/i.exec(e.rest)
          if (set) { f.path = normalPath(set[1]); f.changedBy.push(file) }
          if (/\breset\s+search_path\b/i.test(e.rest)) { f.path = null; f.changedBy.push(file) }
          if (/\bsecurity\s+definer\b/i.test(e.rest)) f.definer = true
          if (/\bsecurity\s+invoker\b/i.test(e.rest)) f.definer = false
        }
      }
    }
  }
  return { now, listed }
}

module.exports = { functionsNow, NOT_EMPTY_YET }
if (require.main !== module) return

if (process.argv.includes('--json')) {
  const arg = process.argv.indexOf('--up-to')
  const { now } = functionsNow(arg > 0 ? Number(process.argv[arg + 1]) : Infinity)
  process.stdout.write(JSON.stringify([...now].map(([sig, f]) => ({ signature: sig, definer: f.definer, path: f.path, file: f.file, language: f.language }))))
  process.exit(0)
}

let passed = 0
let failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`) }
}

const { now, listed } = functionsNow()
const definer = [...now].filter(([, f]) => f.definer)

console.log(`1. the newest definition of every SECURITY DEFINER function (${definer.length} of ${now.size} functions)`)
const wrong = definer.filter(([sig, f]) => f.path !== "''" && !(NOT_EMPTY_YET[sig] && NOT_EMPTY_YET[sig].path === f.path))
check("each has search_path = '' — or is on NOT_EMPTY_YET with exactly the setting written there", wrong.length === 0,
  wrong.map(([sig, f]) => `${sig} (${f.file}): ${f.path == null ? 'no search_path' : `search_path = ${f.path}`}`).join('; '))
check('no setting on NOT_EMPTY_YET is a plain public: each ends with pg_temp',
  Object.values(NOT_EMPTY_YET).every(x => /, pg_temp$/.test(x.path)))
const plain = definer.filter(([, f]) => f.path === 'public' || f.path == null)
check('none is left with a plain `public` or with no search_path at all', plain.length === 0, plain.map(([sig]) => sig).join('; '))

console.log('2. NOT_EMPTY_YET is no longer than it must be')
for (const sig of Object.keys(NOT_EMPTY_YET)) {
  const f = now.get(sig)
  check(`${sig} is still a SECURITY DEFINER function that is not '' (take it off the list when it is)`, !!f && f.definer && f.path !== "''",
    !f ? 'no such function in the migrations' : `definer: ${f.definer}, search_path: ${f.path}`)
}

console.log('3. migration 244 lists exactly what was not empty at 243')
const before = functionsNow(243).now
const open243 = [...before].filter(([, f]) => f.definer && f.path !== "''").map(([sig]) => sig).sort()
const handled = [...listed.map(l => l.signature), 'media_watch_reconcile()', 'ai_run_read_query(text)'].sort()
check(`244 names each of the ${open243.length} functions that were not '' at 243 (25 to '', 2 to public, pg_temp, media_watch_reconcile re-created, ai_run_read_query left on purpose)`,
  open243.join('|') === handled.join('|'),
  `not handled: ${open243.filter(s => !handled.includes(s)).join(', ') || 'none'}; listed but not open at 243: ${handled.filter(s => !open243.includes(s)).join(', ') || 'none'}`)
check('every line of 244 names a function the earlier migrations define, by its full signature', listed.every(l => l.known),
  listed.filter(l => !l.known).map(l => l.signature).join('; '))
check("each line for '' carries the md5 of the body that was proven, each line for public, pg_temp none",
  listed.every(l => (l.listed === 'empty') === !!l.md5))
check('ai_run_read_query(text) was `public, extensions, pg_temp` already at 243', (before.get('ai_run_read_query(text)') || {}).path === 'public, extensions, pg_temp')
const sql244 = fs.readFileSync(path.join(dir, '244_definer_search_path.sql'), 'utf8').replace(/--.*$/gm, '')
check("244 re-creates media_watch_reconcile with search_path = ''", (now.get('media_watch_reconcile()') || {}).file === '244_definer_search_path.sql' && now.get('media_watch_reconcile()').path === "''")
check('244 refuses to run while anon or authenticated may CREATE in public',
  /has_schema_privilege\('anon', 'public', 'CREATE'\) or has_schema_privilege\('authenticated', 'public', 'CREATE'\)/.test(sql244) && /raise exception '244: anon or authenticated may CREATE in schema public/.test(sql244))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
