/*
 * Runs a REAL edge function (supabase/functions/<name>/index.ts, TypeScript stripped by sucrase) under Node, with
 * everything around it made up: the outside services answer from a script (never, half a body, a page of HTML, a lost
 * answer …), the database is a small in-memory one, and the clock runs fast, so a 20 s limit takes a fraction of one.
 * No network. Used by verify-service-answers.cjs (not a check by itself).
 *
 * EDGE_FUNCTIONS=<folder> runs another version's functions (`git archive origin/main supabase/functions | tar x -C <folder>`):
 * how a new case shows that the version before a fix fails it.
 */
const fs = require('node:fs')
const path = require('node:path')
const { transform } = require('sucrase')

const root = process.env.EDGE_FUNCTIONS || path.join(__dirname, '..')

// ── The clock: `speed` seconds pass in the function for each real one ────────
function fastClock(speed) {
  const start = Date.now()
  let skipped = 0
  const now = () => start + (Date.now() - start) * speed + skipped
  class FastDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now()) }
    static now() { return now() }
  }
  return { now, skip: ms => { skipped += ms }, FastDate, setTimeout: (fn, ms, ...rest) => setTimeout(fn, (ms ?? 0) / speed, ...rest) }
}

// ── The services ─────────────────────────────────────────────────────────────
// `answer(request)` gives one of: { status, headers, body (text, bytes or an object → JSON) }, NEVER (takes the call,
// says nothing), HALF (a status and half a body, then nothing), LOST (the service did it, the answer never came), DOWN
// (no connection), PIECES (a file that arrives a piece every `every` ms, then ends, or goes silent with `silent`).
// The platform stops a run at 150 s; here a call that nothing else ends is ended then, so a check never hangs.
const PLATFORM_MS = 150_000
const NEVER = { kind: 'never' }, DOWN = { kind: 'down' }, LOST = { kind: 'lost' }
const HALF = (text = '{"items":[{"id":"a"') => ({ kind: 'half', text })
const PIECES = (pieces, { every = 0, silent = false, headers = {} } = {}) => ({ kind: 'pieces', pieces, every, silent, headers })
const HTML = { status: 200, headers: { 'content-type': 'text/html' }, body: '<!doctype html><title>Maintenance</title>' }

function serviceFetch(answer, calls, speed) {
  return async (input, init = {}) => {
    const url = String(input)
    const request = { url, path: new URL(url).pathname, query: new URL(url).searchParams, method: (init.method ?? 'GET').toUpperCase(), headers: init.headers ?? {}, body: init.body ? String(init.body) : '', redirect: init.redirect, timed: !!init.signal }
    calls.push(request)
    const stopped = (end) => { const t = setTimeout(() => end(new Error('STOPPED BY THE PLATFORM')), PLATFORM_MS / speed); init.signal?.addEventListener('abort', () => { clearTimeout(t); end(new DOMException('The signal has been aborted', 'AbortError')) }) }
    const aborted = () => new Promise((_, reject) => { stopped(reject) })
    const a = await answer(request, calls)
    if (a === undefined) throw new Error(`the test has no answer for ${request.method} ${url}`)
    if (a.kind === 'never' || a.kind === 'lost') return aborted()
    if (a.kind === 'down') throw new TypeError(`error sending request for url (${url}): client error (Connect)`)
    if (a.kind === 'half') {
      const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(a.text)); stopped(e => { try { c.error(e) } catch { /* cancelled already */ } }) } })
      return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (a.kind === 'pieces') {
      let n = 0, over = false
      const wait = () => new Promise(done => { setTimeout(done, a.every / speed) })
      const stream = new ReadableStream({
        start(c) { stopped(e => { if (!over) { over = true; try { c.error(e) } catch { /* cancelled already */ } } }) },
        async pull(c) {
          if (n === a.pieces.length) { if (a.silent) return new Promise(() => {}); over = true; c.close(); return }
          if (n) await wait()
          if (!over) c.enqueue(new TextEncoder().encode(a.pieces[n++]))
        },
        cancel() { over = true; request.closed = true },
      }, { highWaterMark: 0 })
      return new Response(stream, { status: 200, headers: a.headers })
    }
    const status = a.status ?? 200
    const body = a.body === undefined || status === 204 || (status >= 300 && status < 400) ? null : typeof a.body === 'string' || a.body instanceof Uint8Array ? a.body : JSON.stringify(a.body)
    return new Response(body, { status, headers: { 'content-type': 'application/json', ...(a.headers ?? {}) } })
  }
}

// ── The database: rows in memory behind the few PostgREST calls the functions make ──
const FK = { movies: 'movie_id', tv_series: 'tv_series_id', user_movie_entries: 'movie_entry_id' }
const at = (row, col) => col.split('.').reduce((v, k) => (v == null ? v : v[k]), row)

function parseColumns(text) {
  const out = []
  let depth = 0, from = 0
  for (let i = 0; i <= text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')') depth--
    else if ((text[i] === ',' && depth === 0) || i === text.length) { out.push(text.slice(from, i).trim()); from = i + 1 }
  }
  return out.filter(Boolean)
}

/** PostgREST's `or=(…)`: comma-separated `column.operator.value`, a value maybe in quotes, and `and(…)` / `or(…)` inside. */
function orTests(text) {
  const terms = []
  let depth = 0, quoted = false, from = 0
  for (let i = 0; i <= text.length; i++) {
    const c = text[i]
    if (i === text.length || (c === ',' && depth === 0 && !quoted)) { terms.push(text.slice(from, i)); from = i + 1 }
    else if (c === '"') quoted = !quoted
    else if (!quoted && c === '(') depth++
    else if (!quoted && c === ')') depth--
  }
  return terms.map(term => {
    const group = /^(and|or)\((.*)\)$/s.exec(term)
    if (group) { const inner = orTests(group[2]); return r => (group[1] === 'and' ? inner.every(t => t(r)) : inner.some(t => t(r))) }
    const not = /^(\w+)\.not\.is\.null$/.exec(term)
    if (not) return r => r[not[1]] != null
    const m = /^(\w+)\.(eq|neq|gt|gte|lt|lte|is)\.(.*)$/s.exec(term)
    if (!m) throw new Error(`the harness can't read this or(): ${term}`)
    const [, column, op, raw] = m
    const value = raw.replace(/^"(.*)"$/s, '$1')
    return r => {
      const x = r[column]
      if (op === 'is') return value === 'null' ? x == null : String(x) === value
      if (x == null) return false
      const v = typeof x === 'number' ? Number(value) : value
      return { eq: x === v, neq: x !== v, gt: x > v, gte: x >= v, lt: x < v, lte: x <= v }[op]
    }
  })
}

function memoryDb({ tables, rpc = {}, users = { 'owner-jwt': 'owner' }, fail = () => null, log = [] }) {
  let seq = 0
  const embed = (row, columns) => {
    const out = { ...row }
    for (const c of parseColumns(columns ?? '*')) {
      const m = /^(?:(\w+):)?(\w+)(!inner)?\((.*)\)$/s.exec(c)
      if (!m) continue
      const [, alias, table, , cols] = m
      const hit = (tables[table] ?? []).find(r => r.id === row[FK[table]])
      out[alias ?? table] = hit ? embed(hit, cols) : null
    }
    return out
  }
  const from = (table) => {
    const q = { op: 'select', filters: [], columns: '*', single: false, head: false, range: null, order: null, newestFirst: false, limit: null, returning: false }
    const b = {}
    const f = (name, test) => { b[name] = (c, v, w) => { q.filters.push(r => test(at(r, c), v, w)); return b } }
    f('eq', (x, v) => x === v); f('neq', (x, v) => x != null && x !== v); f('gt', (x, v) => x > v); f('gte', (x, v) => x >= v); f('lt', (x, v) => x < v); f('lte', (x, v) => x <= v)
    f('in', (x, v) => v.map(String).includes(String(x))); f('is', (x, v) => (v === null ? x == null : x === v)); f('not', (x, op, v) => (op === 'is' ? !(v === null ? x == null : x === v) : true))
    b.in = (c, v) => { q.filters.push(r => { const x = c.includes('->>') ? c.split(/->>?/).reduce((o, k) => (o == null ? o : o[k]), r) : at(r, c); return v.map(String).includes(String(x)) }); return b }
    b.or = (text) => { const tests = orTests(text); q.filters.push(r => tests.some(t => t(r))); return b }
    b.order = (c, opts) => { if (q.order === null) { q.order = c; q.newestFirst = opts?.ascending === false } return b }
    b.limit = (n) => { q.limit = n; return b }
    b.range = (a, z) => { q.range = [a, z]; return b }
    b.select = (columns, opts) => { q.columns = columns ?? '*'; q.head = !!opts?.head; q.returning = true; return b }
    b.single = () => { q.single = 'one'; return b }
    b.maybeSingle = () => { q.single = 'maybe'; return b }
    b.insert = (rows) => { q.op = 'insert'; q.rows = [rows].flat(); return b }
    b.upsert = (rows, opts) => { q.op = 'upsert'; q.rows = [rows].flat(); q.on = (opts?.onConflict ?? (tables[table]?.[0] && !('id' in tables[table][0]) ? 'user_id' : 'id')).split(','); q.ignore = !!opts?.ignoreDuplicates; return b }
    b.update = (patch) => { q.op = 'update'; q.patch = patch; return b }
    b.delete = () => { q.op = 'delete'; return b }
    const run = () => {
      const problem = fail({ table, op: q.op, patch: q.patch, rows: q.rows })
      log.push({ table, op: q.op, patch: q.patch, rows: q.rows, failed: !!problem })
      if (problem) return { data: null, error: problem, count: null }
      const all = (tables[table] ??= [])
      const match = r => q.filters.every(t => t(q.op === 'select' ? r : r))
      let rows
      if (q.op === 'insert' || q.op === 'upsert') {
        rows = q.rows.map(r => {
          const old = q.op === 'upsert' ? all.find(x => q.on.every(k => x[k] === r[k])) : null
          if (old) { if (!q.ignore) Object.assign(old, structuredClone(r)); return old }
          const row = { id: `${table}-${++seq}`, ...structuredClone(r) }
          all.push(row)
          return row
        })
      } else {
        rows = all.map(r => [r, embed(r, q.columns)]).filter(([, e]) => match(e))
        if (q.op === 'update') { for (const [r] of rows) Object.assign(r, structuredClone(q.patch)); rows = rows.map(([r]) => embed(r, q.columns)) }
        else if (q.op === 'delete') { const gone = new Set(rows.map(([r]) => r)); tables[table] = all.filter(r => !gone.has(r)); rows = rows.map(([, e]) => e) }
        else rows = rows.map(([, e]) => e)
      }
      const count = rows.length
      if (q.op === 'select') {
        if (q.order) rows = [...rows].sort((x, y) => (at(x, q.order) < at(y, q.order) ? -1 : at(x, q.order) > at(y, q.order) ? 1 : 0) * (q.newestFirst ? -1 : 1))
        if (q.range) rows = rows.slice(q.range[0], q.range[1] + 1)
        if (q.limit !== null) rows = rows.slice(0, q.limit)
      }
      if (q.head) return { data: null, error: null, count }
      if (q.single) return q.single === 'one' && !rows.length ? { data: null, error: { code: 'PGRST116', message: 'no rows' } } : { data: rows.length ? structuredClone(rows[0]) : null, error: null, count }
      return { data: structuredClone(rows), error: null, count }
    }
    b.then = (res, rej) => Promise.resolve().then(run).then(res, rej)
    return b
  }
  return {
    from,
    rpc: async (name, args) => {
      const problem = fail({ rpc: name, args })
      log.push({ rpc: name, args, failed: !!problem })
      if (problem) return { data: null, error: problem }
      return { data: rpc[name] ? await rpc[name](args, tables) : null, error: null }
    },
    auth: { getUser: async (token) => ({ data: { user: users[token] ? { id: users[token] } : null }, error: null }) },
  }
}

const ENV = { HEVY_USER_ID: 'owner', SUPABASE_URL: 'https://project.example', SUPABASE_SERVICE_ROLE_KEY: 'service-role-key', SUPABASE_ANON_KEY: 'anon-key' }

/**
 * The function `name`, ready to be asked. `answer`: the outside services (above). `speed`: how fast its clock runs.
 * `packages`: stand-ins for other imports, by the names it imports. Answers { call, calls, logs, tables, log, clock }.
 */
function loadFunction(name, { env = {}, tables = {}, rpc, users, fail, answer, speed = 100, packages = {} }) {
  const calls = [], logs = [], log = []
  const clock = fastClock(speed)
  const source = fs.readFileSync(path.join(root, 'supabase/functions', name, 'index.ts'), 'utf8')
    .replace(/^import [\s\S]*? from 'npm:[^']+'$/gm, '').replace(/^export (?=(async |function |const |class ))/gm, '')
  const code = transform(source, { transforms: ['typescript'] }).code
  const all = { ...ENV, ...env }
  const db = memoryDb({ tables, rpc, users, fail, log })
  const write = (kind) => (...a) => { logs.push(`${kind} ${a.map(x => (x instanceof Error ? x.message : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}`) }
  // `globalThis` is the function's own, so one that wraps the global fetch (psn-api) wraps only this one.
  const world = { fetch: serviceFetch(answer, calls, speed) }
  let handler
  const names = Object.keys(packages)
  new Function('Deno', 'createClient', 'console', 'Date', 'setTimeout', 'globalThis', ...names, `with (globalThis) {\n${code}\n}`)(
    { env: { get: k => all[k] }, serve: f => { handler = f } }, () => db, { log: write('log'), warn: write('warn'), error: write('error') },
    clock.FastDate, clock.setTimeout, world, ...names.map(n => packages[n](world)))
  const call = async (body = {}, { headers = { authorization: 'Bearer owner-jwt' }, method = 'POST', query = '' } = {}) => {
    const started = clock.now()
    const res = await handler(new Request(`https://project.example/functions/v1/x${query}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body) }))
    // A file that breaks off: what came of it, and that it did not end well.
    const bytes = [], broke = await (async () => { for await (const part of res.body ?? []) bytes.push(part) })().then(() => null, e => e)
    const text = Buffer.concat(bytes).toString()
    if (broke && method !== 'GET') throw broke
    let json = null
    try { json = JSON.parse(text) } catch { /* not JSON */ }
    return { status: res.status, headers: res.headers, broke, text, json, seconds: (clock.now() - started) / 1000 }
  }
  return { call, calls, logs, tables, log, clock }
}

module.exports = { loadFunction, fastClock, serviceFetch, memoryDb, NEVER, DOWN, LOST, HALF, PIECES, HTML }
