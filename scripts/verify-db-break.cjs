#!/usr/bin/env node
/* Verification — the break for a database that doesn't answer (src/shared/net/dbBreak.ts, the real module, with a made-up clock and
 * server; integrations/supabase/client.ts, app/shell/ReadTrouble.tsx). 29.12.2026: the app had asked 335 times in under a minute.
 * READ_FUNCTIONS is compared with the migrations.
 * Run: node scripts/verify-db-break.cjs */
require('sucrase/register')
const fs = require('fs'), path = require('path')
const root = path.join(__dirname, '..'), code = f => fs.readFileSync(path.join(root, f), 'utf8')
let passed = 0, failed = 0
const check = (name, cond, detail) => { if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`) } }

let now = 1_000_000, ids = 0
const timers = new Map(), realTimeout = setTimeout
globalThis.setTimeout = (f, ms) => { timers.set(++ids, { f, at: now + ms }); return ids }
globalThis.clearTimeout = id => { timers.delete(id) }
Date.now = () => now
const settle = () => new Promise(r => realTimeout(r, 0))
const pass = async ms => { const to = now + ms; for (;;) { const next = [...timers].filter(([, t]) => t.at <= to).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; now = Math.max(now, next[1].at); timers.delete(next[0]); next[1].f(); await settle() } now = to; await settle() }
const events = {}, target = { addEventListener: (n, f) => { (events[n] ??= []).push(f) }, removeEventListener() {} }
globalThis.window = target; globalThis.document = { visibilityState: 'visible', ...target }
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true })
const kept = new Map(); globalThis.localStorage = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k) }

const load = () => { const f = require.resolve('../src/shared/net/dbBreak'); delete require.cache[f]; return require(f) }
let B = load(), asked = 0, status = 200, takes = 0
const send = () => { asked++; const s = status, wait = takes; return new Promise((ok, no) => { const end = () => (s === 'down' ? no(new TypeError('Failed to fetch')) : ok(new Response('{}', { status: s }))); if (wait) setTimeout(end, wait); else end() }) }
const read = () => B.withBreak(true, send).then(r => r.status, () => 'threw')
const codeOf = () => B.withBreak(true, send).then(r => r.json()).then(j => j.code)

;(async () => {
  console.log('\n== When it starts ==')
  check('an answer is an answer', await read() === 200 && !B.databaseOnBreak())
  status = 503; await read(); await read()
  check('two reads without an answer: not yet', !B.databaseOnBreak())
  status = 200; now += 1; await read(); status = 503; await read(); await read()
  check('one that was answered in between starts the count anew', !B.databaseOnBreak())
  await read(); check('three in a row: the break, remembered over a reload', B.databaseOnBreak() && kept.has(B.BREAK_KEY))
  B = load(); status = 500; for (let i = 0; i < 5; i++) await read()
  check('a query that fails (500) is an answer: no break', !B.databaseOnBreak())
  status = 'down'; for (let i = 0; i < 3; i++) await read()
  check('no way to the server counts too', B.databaseOnBreak())
  B = load(); navigator.onLine = false; for (let i = 0; i < 5; i++) await read(); navigator.onLine = true
  check('…but not the device\'s own missing connection', !B.databaseOnBreak())
  B = load(); status = 200; takes = 60_000; const slow = [read(), read(), read()]; await pass(B.LATE_MS + 1)
  check('three that hang for 12 seconds: the break, long before the gateway gives up', B.databaseOnBreak())
  await pass(60_000); check('…and an answer that comes late ends it', (await Promise.all(slow)).join() === '200,200,200' && !B.databaseOnBreak())
  B = load(); takes = 0; status = 200; takes = 20_000; const one = read(); takes = 0; await pass(13_000); const quick = read(); await quick; await pass(8_000); await one
  check('one slow read beside others that are answered is no break', !B.databaseOnBreak())

  console.log('\n== During it ==')
  B = load(); status = 503; for (let i = 0; i < 3; i++) await read()
  asked = 0; const codes = await Promise.all(Array.from({ length: 80 }, codeOf))
  check('a page with 80 reads sends none of them', asked === 0 && codes.every(c => c === 'on_break'), asked)
  now += B.LOOK_EVERY_MS + 1; asked = 0; takes = 500; const page = Array.from({ length: 80 }, read); await pass(600); await Promise.all(page)
  check('every 20 seconds one of them looks, the others wait for what it hears', asked === 1, asked)
  asked = 0; takes = 0; for (let i = 0; i < 10; i++) { now += 2000; await read() }
  check('…once in 20 seconds, whatever is opened', asked === 1, asked)
  asked = 0; await B.withBreak(false, send)
  check('a save goes out as always', asked === 1)
  B.lookNow(); asked = 0; await read(); check('Try again looks at once', asked === 1)
  for (const f of [...(events.online ?? [])]) f()

  console.log('\n== The end ==')
  let told = 0; B.watchBreak(() => { told++ })
  status = 200; B.lookNow(); asked = 0; takes = 300; let most = 0, open = 0
  const counted = () => { open++; most = Math.max(most, open); return send().finally(() => { open-- }) }
  const all = Array.from({ length: 80 }, () => B.withBreak(true, counted).then(r => r.status)); await pass(60_000)
  check('the first answer ends it, and what waited is read — six at a time', !B.databaseOnBreak() && told === 1 && (await Promise.all(all)).every(s => s === 200) && asked === 80 && most <= B.GENTLE_AT_ONCE + 1, { asked, most })
  check('nothing of it is remembered', !kept.has(B.BREAK_KEY))
  takes = 0; now += B.GENTLE_MS + 1; most = 0; takes = 100; const later = Array.from({ length: 40 }, () => B.withBreak(true, counted)); await settle(); await pass(200); await Promise.all(later)
  check('half a minute later every read goes at once again', most === 40, most)
  status = 503; takes = 0; for (let i = 0; i < 3; i++) await read()
  status = 200; await B.withBreak(false, send); check('a save that is stored ends the break too', !B.databaseOnBreak())

  console.log('\n== A reload ==')
  kept.set(B.BREAK_KEY, String(now - 10_000)); B = load(); B.startBreak(); asked = 0; status = 503; takes = 300
  const anew = Array.from({ length: 70 }, read); await pass(400); await Promise.all(anew)
  check('opened again during it: one read looks, not seventy', asked === 1, asked)
  status = 200; takes = 50; B.lookNow(); asked = 0; const back = Array.from({ length: 10 }, read); await pass(5000)
  check('…and if it answers, all are read', (await Promise.all(back)).every(s => s === 200) && asked === 10, asked)
  kept.set(B.BREAK_KEY, String(now - 10 * 60_000)); B = load(); B.startBreak()
  check('one from ten minutes ago is over', !B.databaseOnBreak())

  console.log('\n== In the app ==')
  const client = code('src/integrations/supabase/client.ts'), line = code('src/app/shell/ReadTrouble.tsx'), qc = code('src/app/queryClient.ts')
  check('every call to the data goes through it, except one that carries nobody\'s sign-in', /if \(!isCallTo\('\/rest\/v1\/', input\) \|\| asNobody\(input, init\)\) return sentFetch\(input, init\)/.test(client) && /orHiccup\(await withBreak\(onlyReads\(/.test(client) && /^startBreak\(\)$/m.test(client))
  check('no second try at a database on its break', /retry: \(failures, error\) => failures < 1 && !\(databaseOnBreak\(\) && isDatabaseFailure\(error\)\)/.test(qc))
  check('the line says it, looks every 20 seconds and reads everything once it answers', /useSyncExternalStore\(watchBreak, databaseOnBreak\)/.test(line) && /useCatchUp\(resting\)/.test(line) && /LOOK_EVERY_MS/.test(line) && /The database isn’t answering\./.test(line))
  check('one message at a time: the offline banner keeps quiet meanwhile', /if \(!good && state !== 'offline' && spoken\) return null/.test(code('src/shared/components/OfflineBanner.tsx')))
  check('GET is a read, and a function only when it is in the list', B.onlyReads('GET', '/rest/v1/tasks') && B.onlyReads('POST', 'https://x/rest/v1/rpc/app_search') && !B.onlyReads('POST', 'https://x/rest/v1/rpc/app_save_item') && !B.onlyReads('POST', 'https://x/rest/v1/tasks') && !B.onlyReads('PATCH', 'https://x/rest/v1/tasks'))
  // Their newest definition in the migrations is STABLE: nothing that writes ever waits.
  const dir = path.join(root, 'supabase/migrations'), sql = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort().map(f => fs.readFileSync(path.join(dir, f), 'utf8').replace(/--.*$/gm, ''))
  const writes = [...B.READ_FUNCTIONS].filter(name => {
    const defs = sql.flatMap(s => [...s.matchAll(new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+(?:public\\.)?${name}\\s*\\(([\\s\\S]*?)\\bas\\s+\\$`, 'gi'))].map(m => m[1]))
    return !defs.length || !/\b(stable|immutable)\b/i.test(defs[defs.length - 1])
  })
  check('the functions in the list only read (STABLE or IMMUTABLE in the migrations)', writes.length === 0, writes)

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})()
