#!/usr/bin/env node
/*
 * Verification — every call to an outside service has a limit (24.12.2026).
 *   1. no way around it: in supabase/functions/ and in src/ every use of `fetch` either carries a `signal` of its own,
 *      is the shared helper, or stands in the short list below with its reason;
 *   2. the helper's copies in the functions are current (sync-service-call.mjs --check);
 *   3. the server helper (src/shared/net/serviceCall.ts) and the browser's (fetchWithin.ts), run against a real local
 *      HTTP server that hangs, stops halfway, is busy, breaks, sends too much or too little.
 * What each function does with a misbehaving service: verify-service-answers.cjs.
 *
 *   Run:  node scripts/verify-service-limits.cjs
 */
require('sucrase/register')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const ts = require('typescript')

const root = path.join(__dirname, '..')
// A call that never ends leaves Node with nothing to wait for, and it would exit with 0: a run that stops before its
// last line fails.
let finished = false
process.on('exit', () => { if (!finished) { console.log('  ✗ the script ended before every check ran (a call never ended)'); process.exitCode = 1 } })

let passed = 0, failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.log(`  ✗ ${name}${detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`) }
}

// ─── 1. No way around the helper ────────────────────────────────────────────
/** Uses of `fetch` without a limit that may stand, each with how many there are and why. */
const STRAVA = 'left out on the owner\'s word, 24.12.2026'
const ALLOWED = {
  'supabase/functions/strava-auth/index.ts': [1, STRAVA],
  'supabase/functions/strava-activities/index.ts': [2, STRAVA],
  'supabase/functions/strava-disconnect/index.ts': [1, STRAVA],
  'src/features/training/api/stravaApi.ts': [3, STRAVA],
  'supabase/functions/psn-api/index.ts': [2, 'wraps the global fetch, the only door the PlayStation package has: Sony\'s hosts go through the helper, the rest is our own database'],
  'supabase/functions/screenscraper-sync/index.ts': [2, 'its one door (fetchSafely) puts the signal in `opts`'],
  'supabase/functions/claude/index.ts': [2, 'hands fetch to the AI SDK and to its tools, which set their own limits (supabase/claude-src)'],
  'src/integrations/supabase/client.ts': [5, 'our own database; its /functions/v1/ calls go through fetchWithin, and the sign-in\'s renewal has renewal.ts\'s limit for each try (checked below)'],
  'src/features/home/api/metExtras.ts': [1, 'the default of an argument for its check; the one call has a signal'],
}

/** Each use of the global `fetch` in a file: { line, limited } — limited when it is a call whose options name a `signal`
 *  of its own: one handed in by the caller (a parameter) may be only a Stop button. */
function usesOfFetch(file, text) {
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const uses = []
  const visit = (node) => {
    if (ts.isIdentifier(node) && node.text === 'fetch') {
      const p = node.parent
      const global = !ts.isPropertyAccessExpression(p) || p.name !== node || /^(globalThis|window|self)$/.test(p.expression.getText(src))
      const named = (ts.isPropertyAssignment(p) || ts.isPropertySignature(p) || ts.isMethodSignature(p) || ts.isMethodDeclaration(p) || ts.isBindingElement(p) || ts.isParameter(p)) && p.name === node
      const typed = ts.isTypeQueryNode(p)
      if (global && !named && !typed) {
        const callee = ts.isPropertyAccessExpression(p) ? p : node
        const call = ts.isCallExpression(callee.parent) && callee.parent.expression === callee ? callee.parent : null
        const init = call?.arguments[1]
        const given = (name) => { for (let f = node.parent; f; f = f.parent) if (ts.isFunctionLike(f) && f.parameters.some(q => q.name.getText(src).match(/\w+/g)?.includes(name))) return true; return false }
        const limited = !!init && ts.isObjectLiteralExpression(init) && init.properties.some(x => (ts.isPropertyAssignment(x) || ts.isShorthandPropertyAssignment(x)) && x.name.getText(src) === 'signal'
          && !given((ts.isPropertyAssignment(x) ? x.initializer : x.name).getText(src)))
        uses.push({ line: src.getLineAndCharacterOfPosition(node.getStart(src)).line + 1, limited })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(src)
  return uses
}
const walk = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]))
const withoutRegion = text => text.replace(/^\/\/ <service-call>$[\s\S]*^\/\/ <\/service-call>$/m, region => region.replace(/[^\n]/g, ' '))

function noWayAround() {
  console.log('\n1 · Every fetch has a limit')
  check('(the check sees a bare call, a bare use, and one with a signal)', JSON.stringify(usesOfFetch('x.ts', 'fetch(u); go(fetch); fetch(u, { signal: s }); fetch(u, { method: "GET" }); globalThis.fetch(u); a.fetch(u); const o = { fetch: 1 }; let f: typeof fetch; function g(signal) { fetch(u, { signal }) }').map(u => u.limited)) === '[false,false,true,false,false,false]')
  const files = [...walk('supabase/functions'), ...walk('src')].filter(f => /\.tsx?$/.test(f) && !['src/shared/net/serviceCall.ts', 'src/shared/net/fetchWithin.ts'].includes(f))
  const seen = {}
  for (const f of files) {
    const text = fs.readFileSync(path.join(root, f), 'utf8')
    if (!/\bfetch\b/.test(text)) continue
    const bare = usesOfFetch(f, withoutRegion(text)).filter(u => !u.limited)
    if (bare.length) seen[f] = bare
  }
  const unknown = Object.entries(seen).filter(([f]) => !ALLOWED[f]).map(([f, u]) => `${f}:${u.map(x => x.line).join(',')}`)
  check(`no use of fetch without a limit outside the list of ${Object.keys(ALLOWED).length} (${files.length} files read) — use callService (functions) or fetchWithin (src)`, unknown.length === 0, unknown.join(' · '))
  for (const [f, [n, why]] of Object.entries(ALLOWED)) check(`${f}: ${n} — ${why}`, (seen[f] ?? []).length === n, (seen[f] ?? []).map(x => x.line))
  const headersOnly = text => /await fetch\([^\n]*(\n\s*clearTimeout\(|finally[^\n]*clearTimeout\()/.test(text)
  const early = files.map(f => [f, fs.readFileSync(path.join(root, f), 'utf8')]).filter(([, text]) => headersOnly(text))
  check('no limit is stopped when the headers are in, unless the body then has its own (endWhenSilent: no byte for 30 s; only the pictures and manuals)',
    early.map(([f]) => f).join() === 'supabase/functions/screenscraper-media/index.ts' && early.every(([, text]) => /new Response\(endWhenSilent\(res\.body, SILENCE_MS\)/.test(text)), early.map(([f]) => f))
  const client = fs.readFileSync(path.join(root, 'src/integrations/supabase/client.ts'), 'utf8')
  const renewal = fs.readFileSync(path.join(root, 'src/shared/net/renewal.ts'), 'utf8')
  check('the sign-in\'s renewal: each try has a limit', /return renewPatiently\(signal => fetch\(input, \{ \.\.\.init, signal \}\)/.test(client) && /setTimeout\(\(\) => stop\.abort\(\), patient \? TRY_MS : GRACE_MS\)/.test(renewal) && /const TRY_MS = 15_000/.test(renewal))
  check('every functions.invoke in the app ends: the client sends /functions/v1/ through fetchWithin', /if \(isCallTo\('\/functions\/v1\/', input\)\) \{\s*return fetchWithin\(EDGE_LIMIT_MS, 'The server', input, init\)/.test(client) && /createClient\(supabaseUrl, supabaseKey, \{ global: \{ fetch: appFetch \} \}\)/.test(client))
  const B = require('../src/shared/net/fetchWithin')
  check('its limit is past the 150 s the platform gives a function', B.EDGE_LIMIT_MS > 150_000 && B.EDGE_LIMIT_MS <= 180_000)

  console.log('\n2 · The copies')
  let out = '', current = true
  try { out = execFileSync('node', ['scripts/sync-service-call.mjs', '--check'], { cwd: root, encoding: 'utf8' }) } catch (e) { current = false; out = String(e.stderr || e.message) }
  check('the helper\'s region is current in every function (sync-service-call.mjs --check)', current, out)
  for (const f of fs.readdirSync(path.join(root, 'supabase/functions'))) {
    const file = path.join(root, 'supabase/functions', f, 'index.ts')
    if (!fs.existsSync(file)) continue
    const own = withoutRegion(fs.readFileSync(file, 'utf8'))
    if (/\bcallService\(|\bcallForJson\(/.test(own) !== /^\/\/ <service-call>$/m.test(fs.readFileSync(file, 'utf8'))) check(`${f}: has the region exactly when it uses it`, false)
  }
}

// ─── 3. The helpers against a real server ───────────────────────────────────
const S = require('../src/shared/net/serviceCall')
const { fetchStarting, fetchWithin, jsonOf, ServiceTrouble } = require('../src/shared/net/fetchWithin')

async function served(run) {
  const asked = []
  let play = () => {}
  const server = http.createServer((req, res) => { asked.push({ at: Date.now(), method: req.method, url: req.url, headers: req.headers }); play(req, res, asked.length) })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const base = `http://127.0.0.1:${server.address().port}`
  try { await run({ base, asked, play: f => { play = f; asked.length = 0 } }) } finally { server.closeAllConnections(); server.close() }
}
const send = (res, status, body = '', headers = {}) => { res.writeHead(status, headers); res.end(body) }
const timed = async (p) => { const t = Date.now(); const r = await p.then(v => ({ v }), e => ({ e })); return { ...r, ms: Date.now() - t } }

async function serverHelper() {
  console.log('\n3 · callService against a real server')
  await served(async ({ base, asked, play }) => {
    const url = `${base}/x?apikey=SECRET-KEY`
    const call = (over = {}) => ({ service: 'Tester', limitMs: 400, ...over })
    let r
    play((_q, res) => send(res, 200, '{"a":1}'))
    r = await timed(S.callForJson(url, { headers: { 'x-key': 'k' } }, call()))
    check('a good answer: its JSON, one call, the headers sent', r.v?.a === 1 && asked.length === 1 && asked[0].headers['x-key'] === 'k')
    play(() => {})
    r = await timed(S.callService(url, {}, call()))
    check('a server that takes the call and never answers: ends at the limit, "took too long"', r.e?.kind === 'slow' && r.ms >= 380 && r.ms < 900 && r.e.message === 'Tester took too long to answer — try again in a few minutes' && asked.length === 1, r)
    play((_q, res) => { res.writeHead(200); res.write('{"half":') })
    r = await timed(S.callService(url, {}, call()))
    check('half a body, then nothing: the limit covers the body too', r.e?.kind === 'slow' && r.ms < 900, r)
    play((_q, res, n) => (n === 1 ? res.destroy() : send(res, 200, '{}')))
    r = await timed(S.callService(url, {}, call({ limitMs: 5_000 })))
    check('a connection that breaks: asked once more after a pause of 1.5 s', r.v?.ok && asked.length === 2 && asked[1].at - asked[0].at >= 1_400, r)
    play((_q, res) => res.destroy())
    r = await timed(S.callService(url, {}, call({ limitMs: 5_000 })))
    check('broken twice: "could not be reached", with no address and no key', r.e?.kind === 'unreachable' && asked.length === 2 && !/SECRET|127\.0|http/.test(r.e.message + r.e.stack.split('\n')[0]), r.e?.message)
    r = await timed(S.callService(url, { method: 'POST', body: '{}' }, call({ limitMs: 5_000 })))
    check('…a write is not asked again by itself, and says it may have been done', asked.length === 3 && r.e.maybeDone === true)
    play((_q, res, n) => send(res, n === 1 ? 503 : 200, '{}'))
    r = await timed(S.callService(url, { method: 'POST', body: '{}' }, call({ limitMs: 5_000 })))
    check('a write answered 503 is not asked again either', r.v?.status === 503 && asked.length === 1)
    play((_q, res, n) => send(res, n === 1 ? 503 : 200, '{}'))
    r = await timed(S.callService(url, {}, call({ limitMs: 5_000 })))
    check('a read answered 503 is', r.v?.status === 200 && asked.length === 2)
    play((_q, res, n) => (n === 1 ? send(res, 429, '', { 'retry-after': '1' }) : send(res, 200, '{}')))
    r = await timed(S.callService(url, { method: 'PUT', body: '{}' }, call({ limitMs: 5_000, again: 'busy' })))
    check("`again: 'busy'`: a write is asked again only after a 429 (nothing was done), when the wait named is short", r.v?.status === 200 && asked.length === 2 && asked[1].at - asked[0].at >= 950, r)
    play((_q, res) => send(res, 429, '', { 'retry-after': '11' }))
    r = await timed(S.callForJson(url, {}, call({ limitMs: 60_000 })))
    check('Retry-After of 11 s is not waited for', r.e?.kind === 'busy' && asked.length === 1 && r.ms < 500 && /in 1 minute$/.test(r.e.message), r)
    play((_q, res) => send(res, 503))
    r = await timed(S.callService(url, {}, call({ limitMs: 2_000 })))
    check('no second try when less than a second would be left for it: the first answer stands', r.v?.status === 503 && asked.length === 1 && r.ms < 500, r)
    r = await timed(S.callService(url, {}, call({ until: Date.now() - 1 })))
    check('a run whose time is up asks nothing', r.e?.kind === 'slow' && asked.length === 1 && r.e.maybeDone === false && /no time left/.test(r.e.message))
    play(() => {})
    r = await timed(S.callService(url, {}, call({ limitMs: 5_000, until: Date.now() + 300 })))
    check('…and no call lasts past the run\'s end', r.e?.kind === 'slow' && r.ms < 800, r.ms)
    play((_q, res) => send(res, 200, 'x'.repeat(2_000)))
    r = await timed(S.callService(url, {}, call({ maxBytes: 1_000 })))
    check('more than the cap is refused, declared or not', r.e?.kind === 'unreadable' && /more than this app reads/.test(r.e.message))
    play((_q, res) => { res.writeHead(200); const t = setInterval(() => { if (!res.write('x'.repeat(400))) clearInterval(t) }, 5); res.on('close', () => clearInterval(t)) })
    r = await timed(S.callService(url, {}, call({ maxBytes: 1_000 })))
    check('…a body without an end stops at the cap', r.e?.kind === 'unreadable' && r.ms < 390, r)
    play((_q, res) => send(res, 302, 'body', { location: 'https://elsewhere.example/' }))
    r = await timed(S.callService(url, { redirect: 'manual' }, call({ wantsBody: s => s === 200 })))
    check('a body nobody wants is not read; the status and headers are there', r.v?.status === 302 && r.v.bytes.byteLength === 0 && r.v.headers.get('location') === 'https://elsewhere.example/')
    for (const [what, body] of [['an HTML page', '<!doctype html>'], ['an empty body', ''], ['half a JSON', '{"a":']]) {
      play((_q, res) => send(res, 200, body))
      r = await timed(S.callForJson(url, {}, call()))
      check(`${what} with status 200: "an answer this app could not read"`, r.e?.kind === 'unreadable' && r.e.message === 'Tester sent an answer this app could not read — try again in a few minutes', r)
    }
  })
  const f = (status, h = {}, proof) => S.serviceFailure({ service: 'Tester', status, headers: new Headers(h) }, proof)
  check('the words: busy, down, refused (a sign-in or a key), not accepted', f(429, { 'retry-after': '90' }).message === 'Tester is busy (too many requests) — try again in 2 minutes' && f(429).message.endsWith('try again in a few minutes')
    && f(429, { 'retry-after': '86400' }).message.endsWith('in 24 hours') && f(503).kind === 'down' && f(503).maybeDone && f(401).message === 'Tester refused the sign-in (HTTP 401)' && f(403, {}, 'API key').message === 'Tester refused the API key (HTTP 403)' && f(422).kind === 'rejected' && !f(422).maybeDone)
  check('only a refusal is not passing trouble', [f(429), f(500), S.unreadableAnswer('T')].every(S.isPassing) && ![f(401), f(400), new Error('x')].some(S.isPassing))
  const at = Date.parse('2026-12-24T12:00:00Z')
  const after = v => S.retryAfterMs(new Headers(v === null ? {} : { 'retry-after': v }), at)
  check('Retry-After: seconds, a date, one in the past, nothing, nonsense', after('7') === 7_000 && after('Thu, 24 Dec 2026 12:00:30 GMT') === 30_000 && after('Thu, 24 Dec 2026 11:00:00 GMT') === 0 && after(null) === null && after('soon') === null)
  let n = 0
  check('saveFirmly repeats a write until it lands', await S.saveFirmly(async () => ({ error: n++ < 2 ? { code: 'x' } : null })) === null && n === 3)
  n = 0
  const last = await S.saveFirmly(async () => { n++; if (n === 2) throw new Error('gone'); return { error: { code: 'x' } } })
  check('…four times at most, then answers why', n === 4 && last.code === 'x')
  n = 0
  check('renewedMeanwhile: the second look finds it', await S.renewedMeanwhile('token-1', async () => ({ v: n++ }), s => s.v === 1).then(s => s.v) === 1)
  const real = global.setTimeout
  let waited = 0, looks = 0
  global.setTimeout = (fn, ms) => { waited += ms; return real(fn, 0) }
  const never = () => S.renewedMeanwhile('token-2', async () => { looks++; return { v: 0 } }, s => s.v === 1)
  try {
    check('nobody renewed it: null after looking longer than the other renewal may take (30 s)', await never() === null && waited >= 32_000 && waited <= 40_000 && looks === 7, { waited, looks })
    waited = 0; looks = 0
    check('…and the next request refused with the same token looks once', await never() === null && waited === 0 && looks === 1, { waited, looks })
  } finally { global.setTimeout = real }
}

async function browserHelper() {
  console.log('\n4 · fetchWithin (the browser) against a real server')
  await served(async ({ base, asked, play }) => {
    let r
    play((_q, res) => send(res, 200, '{"a":"æøå"}', { 'content-type': 'application/json', 'x-h': '1' }))
    r = await timed(fetchWithin(400, 'Tester', base))
    check('a good answer keeps its status, headers and body', r.v?.status === 200 && r.v.ok && r.v.headers.get('x-h') === '1' && (await r.v.json()).a === 'æøå')
    play((_q, res) => send(res, 204))
    r = await timed(fetchWithin(400, 'Tester', base, { method: 'DELETE' }))
    check('a 204 has no body and is no error', r.v?.status === 204 && await r.v.text() === '')
    play((_q, res) => send(res, 404, '{}'))
    check('an error status is an answer, not an error', (await fetchWithin(400, 'Tester', base)).status === 404)
    play(() => {})
    r = await timed(fetchWithin(300, 'Tester', base))
    check('never answers: ends at the limit and says so', r.e?.message === 'Tester took too long to answer — try again in a moment' && r.ms < 800, r)
    play((_q, res) => { res.writeHead(200); res.write('{"half":') })
    r = await timed(fetchWithin(300, 'Tester', base))
    check('half a body: the same', /took too long/.test(r.e?.message ?? '') && r.ms < 800, r)
    const mine = new AbortController()
    setTimeout(() => mine.abort(), 50)
    play(() => {})
    r = await timed(fetchWithin(5_000, 'Tester', base, { signal: mine.signal }))
    check('the caller\'s own signal still stops it, as an AbortError (not "too long")', r.e?.name === 'AbortError' && r.ms < 400, r)
    play((_q, res) => res.destroy())
    r = await timed(fetchWithin(400, 'Tester', base))
    check('a broken connection: "could not be reached", the browser\'s own error behind it, asked once', r.e instanceof ServiceTrouble && r.e.message === 'Tester could not be reached — try again in a moment' && r.e.cause instanceof TypeError && asked.length === 1, r)
    play((_q, res) => send(res, 200, '<!doctype html>'))
    r = await timed(fetchWithin(400, 'Tester', base).then(x => jsonOf('Tester', x)))
    check('an HTML page read as JSON fails in plain words', r.e?.message === 'Tester sent an answer this app could not read')
    play(() => {})
    r = await timed(fetchStarting(300, 'Tester', base))
    check('fetchStarting: an answer that never begins ends at the limit', r.e?.message === 'Tester took too long to answer — try again in a moment' && r.ms < 800, r)
    play((_q, res) => { res.writeHead(200); res.write('a'); setTimeout(() => res.end('b'), 700) })
    r = await timed(fetchStarting(300, 'Tester', base).then(x => x.text()))
    check('…one that began in time is not cut, however long it then takes', r.v === 'ab' && r.ms >= 650, r)
    const stop = new AbortController()
    play((_q, res) => { res.writeHead(200); res.write('a') })
    r = await timed(fetchStarting(300, 'Tester', base, { signal: stop.signal }).then(x => { setTimeout(() => stop.abort(), 50); return x.text() }))
    check('…and the caller\'s Stop ends it, before and after it began', r.e?.name === 'AbortError', r)
  })
}

;(async () => {
  noWayAround()
  await serverHelper()
  await browserHelper()
  finished = true
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { finished = true; console.log(`  ✗ crashed: ${e.stack}`); process.exit(1) })
