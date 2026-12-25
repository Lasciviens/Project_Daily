#!/usr/bin/env node
/* Verification — everyday taps (THEME.md §7): a tap is answered at once, a tick is seen before its row goes, rows leave
 * and arrive, and the tick and the switch lie under Safari's own switch (the iPhone's tap in the hand).
 *   src/shared/hooks/useMutationWithFeedback.ts (`instant`) · useAsked.ts · useTickHold.ts · useListMotion.ts
 *   src/shared/ui/Tick.tsx · Switch.tsx · HapticInput.tsx · RowList.tsx · listMotionEngine.ts (+ listMotionRules.ts)
 * The rules and `instant` run here against the real modules and a real query client; what the browser draws is looked at
 * with Playwright on the harness. Run: node scripts/verify-everyday-taps.cjs */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const Module = require('module')
const root = path.join(__dirname, '..')
const code = f => fs.readFileSync(path.join(root, f), 'utf8')
let passed = 0, failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`) }
}
const eq2 = (a, b) => JSON.stringify(a) === JSON.stringify(b)
function sources(dir = 'src') {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(e => {
    const p = `${dir}/${e.name}`
    return e.isDirectory() ? sources(p) : /\.tsx?$/.test(e.name) ? [p] : []
  })
}
const wait = ms => new Promise(r => setTimeout(r, ms))
/** Long enough for takeBack.ts to load the first time. */
const backAgain = () => wait(150)

;(async () => {
  console.log('\n1. Answer the tap at once (instant)')
  {
    const RQ = require('@tanstack/react-query')
    const qc = new RQ.QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity } } })
    const said = [], reads = []
    const load = Module._load
    // The hook as it is, its useMutation handed back as options and run by the library's own observer.
    Module._load = function (id, parent, ...rest) {
      const from = parent?.filename ?? ''
      if (from.endsWith('useMutationWithFeedback.ts')) {
        if (id === '@tanstack/react-query') return { ...RQ, useQueryClient: () => qc, useMutation: o => o }
        if (id.endsWith('app/store')) return { toast: { error: m => said.push(`error ${m}`), success: m => said.push(m), loading: () => 1, dismiss: () => {} } }
        if (id.endsWith('logError')) return { logError: () => {} }
        if (id.endsWith('query/invalidate')) return { invalidate: async (_qc, ...t) => { reads.push(t) } }
      }
      return load.call(this, id, parent, ...rest)
    }
    const { useMutationWithFeedback } = require('../src/shared/hooks/useMutationWithFeedback.ts')
    Module._load = load
    const KEY = ['water', 'day'], ml = () => qc.getQueryData(KEY).ml
    const pending = []
    const options = (fail = () => false) => useMutationWithFeedback({
      action: 'add_water', successMessage: (_r, n) => `Added ${n} ml`, invalidates: [KEY],
      mutationFn: n => new Promise((ok, no) => pending.push(() => (fail(n) ? no(new Error('No connection')) : ok(n)))),
      instant: { root: ['water'], patch: (c, n) => c.setQueryData(KEY, d => ({ ml: d.ml + n })) },
    })
    const tap = (n, fail) => new RQ.MutationObserver(qc, options(fail)).mutate(n).catch(() => {})
    qc.setQueryData(KEY, { ml: 1000 })
    let one = tap(250)
    await wait(0)
    check('the value is there before the server has answered', ml() === 1250 && said.length === 0, ml())
    let two = tap(500)
    await wait(0)
    check('a second tap on top of it counts too', ml() === 1750, ml())
    pending.shift()(); await one; await wait(0)
    check('while the second is on its way nothing is read again (the number never steps back)', reads.length === 0 && ml() === 1750)
    pending.shift()(); await two; await wait(0)
    check('the last one to land reads the truth, once', reads.length === 1, reads)
    check('each still says its result', said.join() === 'Added 250 ml,Added 500 ml', said)
    said.length = 0; reads.length = 0
    one = tap(250, () => true)
    await wait(0)
    pending.shift()(); await one; await backAgain()
    check('a failed one goes back, says why, and the truth is read', ml() === 1750 && said.join() === 'error No connection' && reads.length === 1, [ml(), said])
    reads.length = 0
    one = tap(250, () => true); two = tap(500)
    await wait(0)
    pending.shift()(); await one; await backAgain()
    check('one of two fails: only its own goes, the other\'s stays, and nothing is read yet', ml() === 2250 && reads.length === 0, ml())
    pending.shift()(); await two; await wait(0)
    check('…the read after the last one puts it right', reads.length === 1)
    reads.length = 0
    qc.setQueryData(KEY, { ml: 1000 })
    one = tap(250, () => true); two = tap(500, () => true)
    await wait(0)
    pending.shift()(); await one; await wait(0); pending.shift()(); await two; await backAgain()
    check('both fail: neither looks saved, before anything is read again', ml() === 1000, ml())
    one = tap(250, () => true)
    await wait(0)
    qc.clear(); pending.shift()(); await one; await backAgain()
    check('signed out while one is on its way: nothing is put back', qc.getQueryData(KEY) === undefined)
    {
      const { inOrder } = require('../src/shared/query/instantWrites.ts')
      const sent = [], go = {}
      const write = name => () => new Promise((ok, no) => { sent.push(name); go[name] = { ok, no } })
      const a1 = inOrder('a', write('a1')).catch(() => {}), a2 = inOrder('a', write('a2')), b1 = inOrder('b', write('b1'))
      await wait(0)
      check('two taps on one thing are sent in order, another thing at the same time', sent.join() === 'a1,b1', sent)
      go.a1.no(new Error('x')); await a1; await wait(0)
      check('…the second goes also when the first failed', sent.join() === 'a1,b1,a2', sent)
      go.a2.ok(); go.b1.ok(); await Promise.all([a2, b1])
    }
    {
      const { without } = require('../src/shared/query/takeBack.ts')
      const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
      const a = { id: 'a', done: false }, b = { id: 'b', done: false }, c = { id: 'c', done: false }, A = { ...a, done: true }, B = { ...b, title: 'edited' }
      check('a failed tick goes back; an edit of another row made meanwhile stays', eq(without([a, b], [A, b], [A, B]), [a, B]))
      check('…and so does a row deleted or added meanwhile', eq(without([a, b], [A, b], [A, c]), [a, c]))
      check('the same row changed again meanwhile keeps the later change', eq(without([{ id: 'a', n: 1 }], [{ id: 'a', n: 2 }], [{ id: 'a', n: 2, t: 'new' }]), [{ id: 'a', n: 1, t: 'new' }]))
      check('a row the tap took away comes back in its place', eq(without([a, b, c], [a, c], [A, c]), [A, b, c]) && eq(without([a, b], [b], [b]), [a, b]))
      check('a row the tap put there goes', eq(without([a], [b, a], [b, a, c]), [a, c]))
      check('a count loses only its own step', without(11, 10, 7) === 8)
      check('pages and named counts go through their parts', eq(without({ pages: [{ rows: [a, b], next: 1 }] }, { pages: [{ rows: [b], next: 1 }] }, { pages: [{ rows: [B], next: 1 }] }), { pages: [{ rows: [a, B], next: 1 }] })
        && eq(without({ x: 3, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 0 }), { x: 2, y: 0 }))
      check('a new read since: it decides', eq(without('old', 'tap', 'read'), 'read'))
    }
    {
      // Another action under the same root (Archive beside Read all).
      qc.setQueryData(KEY, { ml: 1000 }); reads.length = 0
      const other = useMutationWithFeedback({ action: 'other', silent: 's', invalidates: [['water', 'other']], mutationFn: () => new Promise(ok => pending.push(ok)), instant: { root: ['water'], patch: c => c.setQueryData(KEY, d => ({ ml: d.ml * 1, by: 'other' })) } })
      one = tap(250); two = new RQ.MutationObserver(qc, other).mutate('z')
      await wait(0)
      pending.shift()(); await one; await wait(0)
      check('nothing is read while another action shows under the same root', reads.length === 0, reads)
      pending.shift()(); await two; await wait(0)
      check('…then what both changed is read, once each', reads.length === 1 && eq2(reads[0], [KEY, ['water', 'other']]), reads)
    }
    const plain = useMutationWithFeedback({ action: 'x', silent: 's', mutationFn: async () => 1 })
    check('a mutation without `instant` has no onMutate or key of its own', !('onMutate' in plain) && !('mutationKey' in plain))
    check('the types keep `instant` and an own onMutate apart', /instant: \{ root: QueryKey[^}]*\}; onMutate\?: undefined \}/.test(code('src/shared/hooks/useMutationWithFeedback.ts')))
  }

  console.log('\n2. A tick you can see')
  {
    const T = require('../src/features/todo/taskRules.ts')
    const task = (id, over = {}) => ({ id, status: 'open', completed_at: null, due_date: '2026-12-24', due_time: null, start_date: null, sort_order: null, section: 'today', created_at: '2026-12-01T08:00:00Z', closed_reason: null, ...over })
    const now = '2026-12-24T09:00:00Z', day = '2026-12-24'
    const list = [task('a'), task('b', { status: 'done', completed_at: now }), task('c')]
    const held = new Set(['b'])
    check('a task ticked a moment ago keeps its place among the open ones', T.dayTasks(T.inOldPlace(list, held), day, day).open.map(t => t.id).join() === 'a,b,c')
    check('…and in the Tasks tab\'s groups', T.taskGroups(T.inOldPlace(list, held), day).today.map(t => t.id).join() === 'a,b,c')
    check('the counts use the real list: it is done at once', T.countTasks(list, day, day).done === 1 && T.countTasks(list, day, day).open === 2)
    check('nothing held → the very same list', T.inOldPlace(list, new Set()) === list)
    check('a held id that is open again stays as it is', T.inOldPlace([task('b')], held)[0].status === 'open')
    const hold = code('src/shared/hooks/useTickHold.ts')
    const ms = Number(/TICK_HOLD_MS = (\d+)/.exec(hold)?.[1])
    check('the row waits long enough to see the check and the line, and well under a second', ms >= 600 && ms <= 900, ms)
    const tick = code('src/shared/ui/Tick.tsx')
    check('the tick pops only when it was made here just now', /checked && justDone && 'motion-check-pop'/.test(tick) && /done && now && 'motion-strike-in'/.test(tick))
    const css = code('src/index.css')
    check('the pop, the drawing check and the line have their styles outside @layer', ['.motion-check-pop {', '.motion-check-pop svg path {', '.motion-strike-in {'].every(c => css.includes(`\n${c}`)))
    const own = sources('src/features').filter(f => /function Tick\(/.test(code(f)))
    check('no screen draws a tick of its own', own.length === 0, own)
  }

  console.log('\n3. Rows leave, lists settle')
  {
    const L = require('../src/shared/ui/listMotionRules.ts')
    const c = over => L.listChangeMotion({ removed: 0, added: 0, hadRows: true, scopeChanged: false, reduced: false, ...over })
    check('a row taken out leaves; one added, or back by Undo, arrives', c({ removed: 1 }) === 'leave' && c({ added: 1 }) === 'enter')
    check('a clear-out of what is on screen leaves together', c({ removed: L.MAX_ROWS }) === 'leave')
    check('another day, tab or filter never plays', c({ removed: 3, scopeChanged: true }) === null && c({ added: 2, scopeChanged: true }) === null)
    check('a first load, a long list landing or a filter that empties one never plays', c({ added: 2, hadRows: false }) === null && c({ added: 9 }) === null && c({ removed: L.MAX_ROWS + 1 }) === null)
    check('a row swapped for itself (a saved row in its draft\'s place) never plays', c({ removed: 1, added: 1 }) === null)
    check('Reduce Motion → nothing moves', c({ removed: 1, reduced: true }) === null && c({ added: 1, reduced: true }) === null)
    check('it is seen, and over in a third of a second', L.LEAVE_MS >= 240 && L.LEAVE_MS <= 400 && L.ENTER_MS >= 240 && L.ENTER_MS <= 400)
    const engine = code('src/shared/ui/listMotionEngine.ts')
    check('a leaving row takes no taps and is not read out', /el\.inert = true/.test(engine) && /aria-hidden/.test(engine) && /pointerEvents = 'none'/.test(engine))
    check('one taken back while it leaves is never on screen twice', /going\.forEach\(el => el\.remove\(\)\)/.test(engine))
    check('its own end is not a row leaving', /!leaving\.has\(n\)/.test(engine) && /leaving\.add\(el\)/.test(engine))
    check('nothing in it starts again when it is put back', /\[data-leaving\], \[data-leaving\] \* \{ animation: none !important/.test(code('src/index.css')) && /dataset\.leaving/.test(engine))
    const importers = sources().filter(f => /from '[^']*listMotionEngine'/.test(code(f)))
      // The shared controls' engine is loaded after the page too (verify-shared-controls).
      .filter(f => f !== 'src/shared/ui/controlMotionEngine.ts')
    check('the engine is loaded once the page has drawn, never with it', importers.length === 0 && /whenSettled\(qc, quiet\)[\s\S]*import\('\.\.\/ui\/listMotionEngine'\)/.test(code('src/shared/hooks/useListMotion.ts')), importers)
    const old = sources().filter(f => /useNewIds|nextNewIds/.test(code(f)))
    check('one way for a row to arrive (useNewIds is gone)', old.length === 0, old)
    const lists = sources('src/features').filter(f => /<RowList|useListMotion\(/.test(code(f)))
    console.log(`  · ${lists.length} files use it`)
  }

  console.log('\n4. The tap in the hand')
  {
    const h = code('src/shared/ui/HapticInput.tsx')
    check('Safari\'s own switch lies see-through over the control', /type="checkbox" switch=""/.test(h) && /absolute inset-0 m-0 h-full w-full/.test(h) && /opacity-0/.test(h))
    check('…and keeps the finger\'s answer: React never turns it back in the moment of the tap', !/\schecked=\{/.test(h) && /defaultChecked=\{checked\}/.test(h))
    check('only Enter and Space stay with it: Escape still closes a popup around it', /if \(e\.key === 'Enter' \|\| e\.key === ' '\) e\.stopPropagation\(\)/.test(h) && (h.match(/stopPropagation\(\)/g) ?? []).length === 1)
    check('never hidden from a finger or a screen reader', !/display:\s*none|\bhidden\b|pointer-events-none/.test(h.replace(/\/\*[\s\S]*?\*\//g, '')) && /aria-label=\{label\}/.test(h))
    for (const f of ['Tick', 'Switch']) check(`${f} is tapped through it`, /<HapticInput /.test(code(`src/shared/ui/${f}.tsx`)))
    const clicked = sources().filter(f => /haptic-input/.test(code(f)) && !f.endsWith('HapticInput.tsx'))
    check('nothing clicks it from code (that gives no tap in the hand)', clicked.length === 0, clicked)
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { console.error(e); process.exit(1) })
