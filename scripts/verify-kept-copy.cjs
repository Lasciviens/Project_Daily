#!/usr/bin/env node
/* Verification — the device copy on a device (src/shared/query/persist.ts, the real module): a made-up IndexedDB, a real
 * query cache, two accounts. What is written when, that the next start has it, and that nothing outlives a sign-out.
 * The rules themselves: verify-query-persist. Run: node scripts/verify-kept-copy.cjs */
require('sucrase/register')
const Module = require('module')
const { QueryClient, QueryObserver } = require('@tanstack/react-query')

let passed = 0, failed = 0
const check = (name, cond, detail) => { if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`) } }
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms))

// ── The device: one database, transactions that land whole or not at all ─────────────────────────────────────────────
const disk = new Map()
let writes = [], breakNext = null
/** What the made-up store still has to answer: `settled` waits for that, never for a number of milliseconds (a busy machine). */
let open = 0
const later = fn => { open++; setTimeout(() => { try { fn() } finally { open-- } }, 0) }
/** Two turns with nothing open: what a finished answer asks next is asked in its own turn. */
const settled = async () => { for (let quiet = 0; quiet < 2;) { await tick(0); quiet = open ? 0 : quiet + 1 } }
globalThis.indexedDB = {
  open() {
    const req = {}
    later(() => {
      req.result = { createObjectStore() {}, close() {}, transaction: (_s, mode) => {
        const tx = {}, pending = new Map(disk), log = []; let dead = null
        const asked = []
        const ask = run => { const r = {}; try { r.result = run() } catch (e) { dead = e; throw e } asked.push(r); return r }
        tx.objectStore = () => ({
          get: k => ask(() => (disk.has(k) ? structuredClone(disk.get(k)) : undefined)),
          put: (v, k) => ask(() => { pending.set(k, structuredClone(v)); log.push(k) }),
          clear: () => ask(() => { pending.clear(); log.push('(cleared)') }),
        })
        later(() => {
          for (let i = 0; i < asked.length; i++) asked[i].onsuccess?.() // what these ask is asked in the same transaction
          if (dead) return
          if (breakNext && mode === 'readwrite') { tx.error = breakNext; breakNext = null; tx.onabort?.(); return }
          if (mode === 'readwrite') { disk.clear(); for (const [k, v] of pending) disk.set(k, v); writes.push(log) }
          tx.oncomplete?.()
        })
        return tx
      } }
      req.onsuccess()
    })
    return req
  },
}
let signedIn = null, hide = () => {}
globalThis.window = { addEventListener() {}, location: { reload() {} } }
globalThis.document = { visibilityState: 'hidden', addEventListener: (_n, fn) => { hide = fn } }
globalThis.__BUILD_ID__ = 'test'
const load = Module._load
Module._load = function (name, ...rest) { return /security\/storedSession$/.test(name) ? { storedSessionUserId: () => signedIn } : load.call(this, name, ...rest) }

/** A start of the app (or one more window of it): the module and its memory anew, the device as it was left. */
async function start() {
  for (const k of Object.keys(require.cache)) if (/src\/shared\/query\//.test(k)) delete require.cache[k]
  const persist = require('../src/shared/query/persist.ts'), packed = require('../src/shared/query/packedAnswers.ts')
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
  await persist.startQueryPersistence(qc)
  const toBackground = hide // this window's own
  return { persist, packed, qc, save: async () => { writes = []; toBackground(); await settled(); return writes } }
}
const ME = '00000000-0000-4000-8000-000000000001', OTHER = '00000000-0000-4000-8000-000000000002'
const GAMES = ['games', 'all'], TASKS = ['tasks', 'day', '2026-12-25']
const games = Array.from({ length: 300 }, (_, i) => ({ id: `g${i}`, title: `Made-up game ${i}`, status: 'backlog', notes: null }))
const shows = (app, key) => new QueryObserver(app.qc, { queryKey: key, queryFn: () => [], enabled: false }).getCurrentResult().data

async function main() {
  console.log('What a save writes')
  signedIn = ME
  let app = await start()
  app.qc.setQueryData(GAMES, games); app.qc.setQueryData(TASKS, [{ id: 't1' }])
  check('the first save writes the copy and the packed bytes, in one go', JSON.stringify(await app.save()) === '[["answers","bytes","stamp"]]', writes)
  check('the copy itself holds no bytes and not one game', !JSON.stringify(disk.get('answers')).includes('Made-up') && disk.get('answers').packed.every(p => p.bytes === undefined) && disk.get('bytes').userId === ME)
  app.qc.setQueryData(TASKS, [{ id: 't1' }, { id: 't2' }])
  check('a ticked task writes the small copy alone', JSON.stringify(await app.save()) === '[["answers"]]', writes)
  app.qc.setQueryData(GAMES, old => old.map(g => (g.id === 'g7' ? { ...g, status: 'playing' } : g)))
  check('a changed game writes the bytes too', JSON.stringify(await app.save()) === '[["answers","bytes","stamp"]]', writes)
  breakNext = new Error('the disk is full')
  app.qc.setQueryData(GAMES, old => old.slice(0, 299)); await app.save()
  app.qc.setQueryData(TASKS, [])
  check('after a write that failed the bytes go again with the next one', JSON.stringify(await app.save()) === '[["answers","bytes","stamp"]]', writes)

  console.log('The next start')
  app = await start()
  check('has the day at once, and the games still packed', shows(app, TASKS)?.length === 0 && app.packed.holdsPacked(GAMES) && app.qc.getQueryData(GAMES) === undefined)
  app.qc.setQueryData(TASKS, [{ id: 't3' }])
  check('its first save doesn\'t write the bytes it has just read', JSON.stringify(await app.save()) === '[["answers"]]', writes)
  check('the games come when they are asked for, as they were left', shows(app, GAMES)?.length === 299 && shows(app, GAMES)[7].status === 'playing')
  app.qc.setQueryData(TASKS, [{ id: 't4' }])
  check('asking for them changes nothing on the device', JSON.stringify(await app.save()) === '[["answers"]]', writes)

  console.log('A change made while they are packed (a game marked on Home)')
  app = await start()
  app.packed.unpackUnder(app.qc, 'games')
  check('they come out first, so the change is in them too', app.qc.getQueryData(GAMES)?.length === 299 && !app.packed.holdsPacked(GAMES) && app.qc.getQueryState(GAMES).isInvalidated)

  console.log('Two windows of the app')
  {
    const a = await start(); shows(a, GAMES)
    const b = await start(); shows(b, GAMES)
    a.qc.setQueryData(GAMES, old => old.map(g => (g.id === 'g1' ? { ...g, notes: 'the new note' } : g))); await a.save()
    b.qc.setQueryData(GAMES, old => old.map(g => (g.id === 'g2' ? { ...g, status: 'done' } : g))); await b.save()
    a.qc.setQueryData(TASKS, [{ id: 't5' }]); await a.save()
    const next = await start()
    check('the copy and its bytes are always one window\'s: the last to save brings its own back', shows(next, GAMES)[1].notes === 'the new note' && shows(next, TASKS)[0].id === 't5', shows(next, GAMES)[1])
    await b.persist.forgetKeptAnswers()
    a.qc.setQueryData(TASKS, [{ id: 't6' }]); await a.save()
    check('…also when the other window had emptied the device', disk.has('bytes') && shows(await start(), GAMES)[1].notes === 'the new note')
    const c = await start(); disk.delete('answers'); await start()
    check('bytes without a copy are cleared away', disk.size === 0 && !!c, [...disk.keys()])
    signedIn = ME; app = await start(); app.persist.confirmAnswersOwner(ME); app.qc.setQueryData(GAMES, games); await app.save()
  }

  console.log('Whose it is')
  await app.persist.forgetKeptAnswers()
  check('a sign-out leaves nothing on the device, the bytes neither', disk.size === 0, [...disk.keys()])
  signedIn = ME; app = await start(); app.persist.confirmAnswersOwner(ME)
  app.qc.setQueryData(GAMES, games); await app.save()
  const mine = structuredClone(disk.get('bytes'))
  signedIn = OTHER; app = await start(); await settled()
  check('another account sees nothing of it, and it is gone', shows(app, GAMES) === undefined && !app.packed.holdsPacked(GAMES) && disk.size === 0, [...disk.keys()])
  app.qc.setQueryData(TASKS, [{ id: 'theirs' }]); app.qc.setQueryData(GAMES, games.slice(0, 5)); await app.save()
  disk.set('bytes', mine); app = await start()
  check('bytes of another account beside this one\'s copy are never used', !app.packed.holdsPacked(GAMES) && shows(app, TASKS)?.[0].id === 'theirs')

  console.log('A copy from the version before (its bytes inside it)')
  signedIn = ME; disk.clear(); app = await start(); app.qc.setQueryData(GAMES, games); await app.save()
  { const old = disk.get('answers'), bytes = disk.get('bytes').of; disk.clear(); disk.set('answers', { ...old, packed: old.packed.map(p => ({ ...p, bytes: bytes[p.queryHash] })) }) }
  app = await start()
  check('opens as it did', app.packed.holdsPacked(GAMES) && shows(app, GAMES)?.length === 300)
  app.qc.setQueryData(TASKS, [])
  check('and its next save puts the bytes in their own record', JSON.stringify(await app.save()) === '[["answers","bytes","stamp"]]' && disk.get('answers').packed[0].bytes === undefined, writes)

  console.log('A week at most (owner, 25.12.2026: it opens with it hours or days later)')
  signedIn = ME; disk.clear(); app = await start(); app.qc.setQueryData(TASKS, [{ id: 'new' }]); app.qc.setQueryData(['tasks', 'day', '2026-12-13'], [{ id: 'old' }]); await app.save()
  const DAY = 86_400_000; { const a = disk.get('answers'); a.savedAt -= 6 * DAY; for (const q of a.state.queries) q.state.dataUpdatedAt -= (q.queryKey[2] === '2026-12-13' ? 12 : 6) * DAY }
  app = await start()
  check('six days without the app: its answers show, one that was six days old already does not', shows(app, TASKS)?.[0].id === 'new' && shows(app, ['tasks', 'day', '2026-12-13']) === undefined)
  disk.get('answers').savedAt -= 2 * DAY; app = await start(); await settled()
  check('eight days: nothing shows, and it is gone from the device', shows(app, TASKS) === undefined && disk.size === 0, [...disk.keys()])

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
main().catch(e => { console.error(e); process.exit(1) })
