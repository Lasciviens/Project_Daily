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
// Several turns of the real clock: an answer is read and a repeat prepared in more than one.
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(r => realTimeout(r, 1)) }
const pass = async ms => { await settle(); const to = now + ms; for (;;) { const next = [...timers].filter(([, t]) => t.at <= to).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; now = Math.max(now, next[1].at); timers.delete(next[0]); next[1].f(); await settle() } now = to; await settle() }
const events = {}, target = { addEventListener: (n, f) => { (events[n] ??= []).push(f) }, removeEventListener() {} }
globalThis.window = target; globalThis.document = { visibilityState: 'visible', ...target }
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true })
const kept = new Map(); globalThis.localStorage = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k) }

const load = () => { const f = require.resolve('../src/shared/net/dbBreak'); delete require.cache[f]; return require(f) }
let B = load(), asked = 0, status = 200, takes = 0
const send = () => { asked++; const s = status, wait = takes; return new Promise((ok, no) => { const end = () => (s === 'down' ? no(new TypeError('Failed to fetch')) : ok(new Response('{}', { status: s }))); if (wait) setTimeout(end, wait); else end() }) }
const READ = { read: true, again: false }, WRITE = { read: false, again: false }
const read = () => B.withBreak(READ, send).then(r => r.status, () => 'threw')
const codeOf = () => B.withBreak(READ, send).then(r => r.json()).then(j => j.code)
// The real data client over it, as integrations/supabase/client.ts puts it together.
const { PostgrestClient } = require('@supabase/postgrest-js'), { orHiccup } = require('../src/shared/net/hiccup')
const db = () => new PostgrestClient('https://x.example/rest/v1', { fetch: async (i, init) => orHiccup(await B.withBreak(B.callOf(i, init), send)) })

process.exitCode = 1   // until the last line is reached: a wait that never ends must not look like a pass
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
  status = 'down'; for (let i = 0; i < 5; i++) await read()
  check('a dead line (the metro) says nothing about the database: no break', !B.databaseOnBreak())
  B = load(); status = 503; asked = 0; const hiccup = db().from('tasks').select('*').then(r => r.error?.code ?? 'fine'); await pass(3500); status = 200; await pass(5000)
  check('one read that meets a hiccup of three seconds heals unseen, as before: the client\'s own repeats are one miss', await hiccup === 'fine' && asked === 4 && !B.databaseOnBreak(), { asked })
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
  asked = 0; await B.withBreak(WRITE, send)
  check('a save goes out as always', asked === 1)
  asked = 0; const at = now; let refused = {}; void db().from('tasks').select('*').then(r => { refused = r }); await settle()
  check('a read that is not sent says so at once, not after the client\'s seven seconds of repeats', refused.error?.code === B.ON_BREAK && now === at && asked === 0 && timers.size === 0, { code: refused.error?.code, waited: now - at, asked })
  const { notReached } = require('../src/shared/outbox/rules')
  check('a tap that waits on the device and reads before it writes goes on waiting: nobody answered', notReached(refused.error) === true)
  B.lookNow(); asked = 0; await read(); check('Try again looks at once', asked === 1)
  for (const f of [...(events.online ?? [])]) f()

  console.log('\n== The end ==')
  let told = 0; B.watchBreak(() => { told++ })
  status = 200; B.lookNow(); asked = 0; takes = 300; let most = 0, open = 0
  const counted = () => { open++; most = Math.max(most, open); return send().finally(() => { open-- }) }
  const all = Array.from({ length: 80 }, () => B.withBreak(READ, counted).then(r => r.status)); await pass(60_000)
  check('the first answer ends it, and what waited is read — six at a time', !B.databaseOnBreak() && told === 1 && (await Promise.all(all)).every(s => s === 200) && asked === 80 && most <= B.GENTLE_AT_ONCE + 1, { asked, most })
  check('nothing of it is remembered', !kept.has(B.BREAK_KEY))
  takes = 0; now += B.GENTLE_MS + 1; most = 0; takes = 100; const later = Array.from({ length: 40 }, () => B.withBreak(READ, counted)); await settle(); await pass(200); await Promise.all(later)
  check('half a minute later every read goes at once again', most === 40, most)
  status = 503; takes = 0; for (let i = 0; i < 3; i++) await read()
  status = 200; await B.withBreak(WRITE, send); check('a save that is stored ends the break too', !B.databaseOnBreak())

  console.log('\n== A reload ==')
  kept.set(B.BREAK_KEY, String(now - 10_000)); B = load(); B.startBreak(); asked = 0; status = 503; takes = 300
  const anew = Array.from({ length: 70 }, read); await pass(400); await Promise.all(anew)
  check('opened again during it: one read looks, not seventy', asked === 1, asked)
  status = 200; takes = 50; B.lookNow(); asked = 0; const back = Array.from({ length: 10 }, read); await pass(5000)
  check('…and if it answers, all are read', (await Promise.all(back)).every(s => s === 200) && asked === 10, asked)
  kept.set(B.BREAK_KEY, String(now - 10 * 60_000)); B = load(); B.startBreak()
  check('one from ten minutes ago is over', !B.databaseOnBreak())

  console.log('\n== What hangs, and the phone in the pocket (security review, 29.12.2026) ==')
  const HANGS = 3_600_000, seen = () => { document.visibilityState = 'visible'; for (const f of events.visibilitychange ?? []) f() }
  const start = async () => { events.visibilitychange = []; kept.clear(); timers.clear(); B = load(); B.startBreak(); status = 503; takes = 0; for (let i = 0; i < 3; i++) await read() }
  await start(); takes = HANGS; B.lookNow(); void read(); await settle(); takes = 0; status = 200; await pass(B.LATE_MS + 100); B.lookNow(); asked = 0
  check('a look that hangs makes room for the next one: Try again gets through', await read() === 200 && asked === 1 && !B.databaseOnBreak(), asked)
  await start(); status = 200; B.lookNow(); await read(); takes = HANGS; for (let i = 0; i < B.GENTLE_AT_ONCE; i++) void read(); await settle(); takes = 0
  const behind = Promise.all(Array.from({ length: 10 }, read)); let through = false; void behind.then(() => { through = true }); await pass(B.LATE_MS + 100)
  check('six reads that hang after a break don\'t hold up the ten behind them', through)
  events.visibilitychange = []; kept.clear(); timers.clear(); B = load(); B.startBreak(); takes = HANGS; for (let i = 0; i < 4; i++) void read(); await settle()
  now += 5 * 60_000; await pass(0); seen(); await pass(100)
  check('four reads out, the phone in the pocket for five minutes: no break on the way back', !B.databaseOnBreak())
  await start(); status = 200; takes = 0; now -= 3_600_000; asked = 0; await read()
  check('a clock set back an hour doesn\'t keep the break', asked === 1 && !B.databaseOnBreak(), asked)

  console.log('\n== What was read before stays ==')
  {
    now = Date.UTC(2026, 11, 29, 8)   // the clock was set back before zero above
    const { QueryCache, QueryClient, QueryObserver } = require('@tanstack/react-query'), { keepWhatWasRead, unanswered } = require('../src/shared/query/unanswered'), P = require('../src/shared/query/persistRules')
    const GONE = { message: 'x', code: 'on_break', details: null, hint: null }
    const after = async (error, had) => {
      const qc = new QueryClient({ queryCache: new QueryCache({ onError: keepWhatWasRead }), defaultOptions: { queries: { retry: false } } })
      if (had) qc.setQueryData(['tasks', 'x'], had, { updatedAt: now - 60_000 })
      let fail = true
      const o = new QueryObserver(qc, { queryKey: ['tasks', 'x'], queryFn: async () => { if (fail) throw error; return [3] }, staleTime: 0 }), stop = o.subscribe(() => undefined)
      await settle()
      const r = { ...o.getCurrentResult() }, q = qc.getQueryCache().find({ queryKey: ['tasks', 'x'] }), invalid = q.state.isInvalidated
      const kept = P.keepsQuery({ queryKey: q.queryKey, status: q.state.status, dataUpdatedAt: q.state.dataUpdatedAt, gcTime: 86_400_000 }, now)
      fail = false; void o.refetch(); await settle()
      const then = { ...o.getCurrentResult() }; stop()
      return { r, kept, invalid, then }
    }
    const a = await after(GONE, [1, 2])
    check('nobody answered: the page keeps what it has, and so does the device', a.r.isSuccess && !a.r.isError && a.r.data.length === 2 && a.kept && a.invalid, { status: a.r.status, data: a.r.data, kept: a.kept, invalid: a.invalid })
    check('…it is not taken for a fresh read: no form is filled from it, no popup says "no longer exists"', unanswered(a.r) && !a.r.isFetchedAfterMount && a.r.isStale)
    check('…and the next answer replaces it', a.then.data[0] === 3 && !unanswered(a.then) && a.then.isFetchedAfterMount)
    const b = await after({ message: 'permission denied', code: '42501', details: null, hint: null }, [1]), c = await after(new Error('EnTur 500'), [1]), d = await after(GONE)
    check('the database\'s own no, and an outside service (old departures), fail as before', b.r.isError && c.r.isError && !b.kept)
    check('nothing read before: it failed, and the page says so', d.r.isError && !unanswered(d.r))
  }

  console.log('\n== In the app ==')
  const client = code('src/integrations/supabase/client.ts'), line = code('src/app/shell/ReadTrouble.tsx'), qc = code('src/app/queryClient.ts')
  check('every call to the data goes through it, except one that carries nobody\'s sign-in', /if \(!isCallTo\('\/rest\/v1\/', input\) \|\| asNobody\(input, init\)\) return sentFetch\(input, init\)/.test(client) && /orHiccup\(await withBreak\(callOf\(input, init\), \(\) => sentFetch\(input, init\)\)\)/.test(client) && /^startBreak\(\)$/m.test(client))
  check('no second try at a database on its break', /retry: \(failures, error\) => failures < 1 && !\(databaseOnBreak\(\) && isDatabaseFailure\(error\)\)/.test(qc))
  check('the line says it, looks every 20 seconds with a read of its own and reads everything once it answers', /useSyncExternalStore\(watchBreak, databaseOnBreak\)/.test(line) && /useCatchUp\(resting\)/.test(line) && /void lookAtDatabase\(\) \}, LOOK_EVERY_MS\)/.test(line) && /No answer from the server\./.test(line))
  check('a tap asks at once: every save, a tap that waited, every Try again', /lookNow\(\)/.test(code('src/shared/hooks/useMutationWithFeedback.ts')) && (code('src/shared/outbox/outbox.ts').match(/lookNow\(\)\n/g) ?? []).length === 2 && /lookNow\(\); ask\(\)/.test(code('src/shared/components/FailedRead.tsx')))
  check('one message at a time: the offline banner keeps quiet meanwhile', /if \(!good && state !== 'offline' && spoken\) return null/.test(code('src/shared/components/OfflineBanner.tsx')))
  check('the app\'s one cache keeps it so, and the popups know the difference', /queryCache: new QueryCache\(\{ onError: keepWhatWasRead \}\)/.test(qc) && ['src/shared/modals/EntityModalPending.tsx', 'src/shared/components/plan-modal/PlanEntityModals.tsx', 'src/features/training/components/session/TrainingSessionView.tsx', 'src/features/notifications/hooks/useNoticeFocusLanding.ts'].every(f => /unanswered\(/.test(code(f))))
  check('a save that reads first never goes on without that answer', /if \(noOrder\) throw noOrder/.test(code('src/features/todo/api/tasksApi.ts')) && /if \(error\) return /.test(code('src/features/media/api/watchedEpisodesApi.ts')))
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
