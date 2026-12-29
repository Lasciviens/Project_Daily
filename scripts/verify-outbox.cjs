#!/usr/bin/env node
// Checks the outbox (src/shared/outbox): a tap made without a connection is written down, shown, sent once in the order of
// the taps, also after a restart, and deleted with the account. The real engine runs against a made-up device and server.
//   node scripts/verify-outbox.cjs
require('sucrase/register')
const fs = require('fs'), path = require('path'), Module = require('module')
const root = path.join(__dirname, '..'), src = p => fs.readFileSync(path.join(root, p), 'utf8')
let passed = 0, failed = 0
const check = (name, ok) => { if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}`) } }

const R = require('../src/shared/outbox/rules.ts')
const ME = '11111111-1111-4111-8111-111111111111', OTHER = '22222222-2222-4222-8222-222222222222'
const id = n => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`
const at = min => new Date(Date.UTC(2026, 11, 26, 10, min)).toISOString()

console.log('1. What the device gives back is input')
const good = { id: id(1), at: at(0), name: 'tick', userId: ME, input: { x: 1 } }, names = new Set(['tick'])
check('a record of this account and a listed write is taken', R.readWaiting(good, ME, names)?.id === id(1))
check('another account\'s, an unknown write, a made-up id, a broken time, one from the future or an extra field is not', [
  { ...good, at: '9999-12-31T00:00:00Z' },
  { ...good, userId: OTHER }, { ...good, name: 'delete_everything' }, { ...good, name: '__proto__' }, { ...good, id: 'x' }, { ...good, at: 'soon' }, { ...good, url: 'https://example.com' }, null, [], 'x',
].every(r => R.readWaiting(r, ME, names) === null))
check('fieldsOf takes no field the write doesn\'t know', R.fieldsOf({ id: 1, status: 2 }, ['id']) === null && R.fieldsOf({ id: 1 }, ['id', 'x'])?.id === 1 && R.fieldsOf([], []) === null)
check('a day is a real day', R.isDay('2026-12-26') && !R.isDay('2026-13-01') && !R.isDay('26.12.2026') && !R.isDay('2026-12-26T10:00'))
{
  const ids = R.tapIds({ id: 'aaaaaaaa-0000-4000-8000-ffffffffffff', at: at(0) }, 3)
  check('the things one tap makes have ids of their own, the same every time', new Set(ids).size === 3 && ids.every(R.isUuid) && ids[0] === 'aaaaaaaa-0000-4000-8000-ffffffffffff' && R.tapIds({ id: ids[0], at: '' }, 3).join() === ids.join())
}

console.log('2. "Nobody answered" against "the server said no"')
const NOT_RENEWED = require('../src/shared/net/notRenewed.ts').NOT_RENEWED
check('no line, a gateway, a sign-in that could not be renewed: sent again later', [
  new TypeError('Failed to fetch'), new TypeError('Load failed'), { message: 'TypeError: Failed to fetch', code: '' }, { message: 'TypeError: NetworkError when attempting to fetch resource.' },
  { name: 'OutboxTimeout', message: 'x' }, { code: 'PGRST002', message: 'x' }, { code: '57014', message: 'canceling statement due to statement timeout' }, { code: '40P01', message: 'deadlock detected' }, { code: 'not_reached', message: NOT_RENEWED }, { code: 'not_renewed' }, new Error(NOT_RENEWED),
].every(R.notReached))
check('a refusal is final', [{ code: '23505', message: 'duplicate key' }, { code: '42501', message: 'permission denied' }, new Error('Not saved — this item is not there any more.'), { code: 'P0001', message: 'No such day' }, null, 'x'].every(e => !R.notReached(e)))
check('the app\'s one sentence for it is the one the client throws', /import \{ NOT_RENEWED \} from '\.\.\/\.\.\/shared\/net\/notRenewed'/.test(src('src/integrations/supabase/client.ts')))

const { orHiccup } = require('../src/shared/net/hiccup.ts')
console.log('3. The line over the page')
const line = o => R.lineOf({ online: true, back: false, kept: 0, paused: 0, sending: 0, saved: 0, unreached: false, ...o })
check('offline it says that ticks are kept, and how many', line({ online: false }).text === 'You\'re offline — ticks, shopping and food are kept' && line({ online: false, kept: 1 }).text === 'You\'re offline — 1 change kept, sent later')
check('"Keep the app open" only for what would be lost with it', line({ online: false, kept: 2, paused: 1 }).text === 'You\'re offline — 3 changes waiting. Keep the app open')
check('a dead line the browser calls online is said too', line({ kept: 2, unreached: true }).tone === 'danger')
check('back: saving, then saved, then gone', line({ back: true, sending: 2 }).text === 'Back online — saving 2 changes' && line({ back: true, saved: 1 }).text === 'Back online — 1 change saved' && line({}) === null)

console.log('4. The engine')
const device = new Map(); let deviceWorks = true
const server = { up: true, refuse: new Set(), notYet: new Set(), slowOne: new Set(), stored: [] }
let user = ME, online = true
const said = [], refreshed = [], timers = []
const listeners = {}
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { get onLine() { return online } } })
globalThis.window = { addEventListener: (n, f) => { (listeners[n] ??= []).push(f) } }
globalThis.document = { visibilityState: 'visible', addEventListener: (n, f) => { (listeners[n] ??= []).push(f) } }
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (f, ms, ...a) => { if (ms >= 1000) { timers.push(f); return 0 } return realTimeout(f, ms, ...a) }
const stand = {
  '../../app/store': { toast: { error: m => said.push(m) } },
  '../../security/storedSession': { storedSessionUserId: () => user },
  '../query/invalidate': { invalidate: async (_qc, ...t) => { refreshed.push(...t) } },
  '../utils/logError': { logError: () => {} },
  './store': {
    mayHoldTaps: () => device.size > 0,
    putTap: async w => { if (!deviceWorks) throw new Error('full'); device.set(w.id, structuredClone(w)) },
    readTaps: async () => [...device.values()].sort((a, b) => (a.id < b.id ? -1 : 1)), dropTap: async i => { device.delete(i) },
    holdsTap: async i => device.has(i), dropAllTaps: async () => { device.clear() },
  },
}
const load = Module._load
let engineGone = false
Module._load = function (req, parent, ...rest) {
  if (engineGone && req === './outbox' && /outbox[\\/]door\.ts$/.test(parent?.filename ?? '')) throw new TypeError('Failed to fetch dynamically imported module')
  return /outbox[\\/](outbox|door)\.ts$/.test(parent?.filename ?? '') && stand[req] ? stand[req] : load.call(this, req, parent, ...rest) }
const engineFile = require.resolve('../src/shared/outbox/outbox.ts')
/** The app closed and opened again: everything in memory is gone, the device and the server stay. */
const doorFile = require.resolve('../src/shared/outbox/door.ts')
const fresh = () => { delete require.cache[engineFile]; delete require.cache[doorFile]; for (const k in listeners) delete listeners[k]; timers.length = 0; const door = require('../src/shared/outbox/door.ts'); return { ...require('../src/shared/outbox/outbox.ts'), WAITING: door.WAITING, outboxState: door.outboxState } }
const shown = []
const write = {
  name: 'tick', read: raw => { const v = R.fieldsOf(raw, ['thing', 'on']); return v && typeof v.thing === 'string' && typeof v.on === 'boolean' ? { thing: v.thing, on: v.on } : null },
  label: v => v.thing, show: (_qc, v) => { shown.push(v.thing) },
  send: async (v, tap) => {
    if (!server.up) throw new TypeError('Failed to fetch')
    if (server.hang) await new Promise(r => { server.release = r })
    if (!server.up) throw new TypeError('Failed to fetch')
    if (server.slowOne.has(v.thing)) throw { code: '57014', message: 'canceling statement due to statement timeout' }
    if (server.notYet.has(v.thing)) throw R.notYet('needs a database update')
    if (server.refuse.has(v.thing)) throw new Error('not there any more')
    if (!server.stored.some(s => s.tap === tap.id)) server.stored.push({ tap: tap.id, thing: v.thing, on: v.on, at: tap.at })
    return v.thing
  },
  invalidates: ['taskGraph'],
}
const writes = { tick: async () => write }
let onAnswer
const qc = { getQueryCache: () => ({ subscribe: f => { onAnswer = f } }) }
const rest = (ms = 5) => new Promise(r => realTimeout(r, ms))
const things = () => server.stored.map(s => `${s.thing}${s.on ? '+' : '-'}`).join(' ')
const fire = async n => { for (const f of listeners[n] ?? []) f(); await rest() }
const tap = n => ({ id: id(n), at: at(n) })

;(async () => {
  let E = fresh(); await E.startOutbox(qc, writes)
  check('with a connection a tap goes out at once and nothing is written down', await E.sendOrKeep(write, { thing: 'a', on: true }, tap(1)) === 'a' && device.size === 0 && things() === 'a+')
  server.refuse.add('gone')
  check('a refusal is thrown, as from any save', await E.sendOrKeep(write, { thing: 'gone', on: true }, tap(2)).then(() => false, e => /any more/.test(e.message)) && device.size === 0)

  online = false
  const w1 = await E.sendOrKeep(write, { thing: 'b', on: true }, tap(5)), w2 = await E.sendOrKeep(write, { thing: 'b', on: false }, tap(6)), w3 = await E.sendOrKeep(write, { thing: 'c', on: true }, tap(4))
  check('without one it waits on the device', [w1, w2, w3].every(w => w === E.WAITING) && device.size === 3 && E.outboxState().kept === 3 && things() === 'a+')

  E = fresh(); shown.length = 0; await E.startOutbox(qc, writes)
  check('opened again, still offline: what waits is shown, in the order of the taps', shown.join() === 'c,b,b' && E.outboxState().kept === 3 && things() === 'a+')
  shown.length = 0; onAnswer({ type: 'updated', action: { type: 'success' } }); await rest()
  check('…and again after a read that came without it', shown.join() === 'c,b,b')
  shown.length = 0; onAnswer({ type: 'updated', action: { type: 'success', manual: true } }); await rest()
  check('…never after its own showing (no loop)', shown.length === 0)
  refreshed.length = 0; online = true; await fire('online')
  check('the connection is back: sent once each, in the order of the taps, then the lists are read', things() === 'a+ c+ b+ b-' && device.size === 0 && E.outboxState().saved === 3 && refreshed.length > 0)
  check('the time that travels is the tap\'s', server.stored.at(-1).at === at(6))

  server.up = false
  check('a dead line the browser calls online: kept too', await E.sendOrKeep(write, { thing: 'd', on: true }, tap(7)) === E.WAITING && device.size === 1 && E.outboxState().unreached)
  server.up = true; for (const t of timers.splice(0)) t(); await rest()
  check('…and tried again by itself', things().endsWith('d+') && device.size === 0 && !E.outboxState().unreached)

  // The answer got lost: the server has it, the device still holds it.
  device.set(id(7), { id: id(7), at: at(7), name: 'tick', userId: ME, input: { thing: 'd', on: true } })
  E = fresh(); await E.startOutbox(qc, writes); await rest()
  check('a tap whose answer got lost is sent again and counts once', server.stored.filter(s => s.thing === 'd').length === 1 && device.size === 0)

  online = false; await E.sendOrKeep(write, { thing: 'gone', on: true }, tap(8)); await E.sendOrKeep(write, { thing: 'e', on: true }, tap(9)); said.length = 0; online = true; await fire('online')
  check('a later refusal is said with its thing, and the ones behind it still go', said.length === 1 && said[0].includes('gone') && things().endsWith('e+') && device.size === 0)

  // Two gaps found while food was built (26.12.2026): a tap behind another one that nobody answers, and what is written next.
  server.hang = true
  const slow = E.sendOrKeep(write, { thing: 's1', on: true }, tap(21)); E.expect(write, { thing: 's2', on: true }, tap(22)); await rest()
  check('a tap that still waits behind another one is not on the device yet', device.size === 0)
  document.visibilityState = 'hidden'; await fire('visibilitychange'); document.visibilityState = 'visible'
  check('…but both are written down when the app leaves the screen', device.has(id(21)) && device.has(id(22)))
  server.hang = false; server.release?.(); await slow; await E.sendOrKeep(write, { thing: 's2', on: true }, tap(22)); await rest()
  check('…and answered after all they go from the device', device.size === 0 && things().endsWith('s1+ s2+'))

  online = false; server.notYet.add('later'); await E.sendOrKeep(write, { thing: 'later', on: true }, tap(18)); await E.sendOrKeep(write, { thing: 'l', on: true }, tap(19)); online = true; await fire('online')
  check('one that can\'t go yet goes on waiting, and the ones behind it don\'t wait for it', things().endsWith('l+') && device.size === 1 && !E.outboxState().unreached
    && await E.sendOrKeep(write, { thing: 'm', on: true }, tap(20)) === 'm')
  server.notYet.clear(); await fire('online')
  check('…and it is sent once it can', things().endsWith('later+') && device.size === 0)

  device.set(id(10), { id: id(10), at: at(0), name: 'tick', userId: ME, input: { thing: 'f', on: 'yes', role: 'admin' } })
  device.set(id(11), { id: id(11), at: at(0), name: 'other', userId: ME, input: {} })
  device.set(id(12), { id: id(12), at: at(0), name: 'tick', userId: OTHER, input: { thing: 'g', on: true } })
  const before = things(); E = fresh(); await E.startOutbox(qc, writes); await rest()
  check('a changed input, an unknown write and another account\'s tap are never sent, and go', things() === before && device.size === 0)

  device.set(id(13), { id: id(13), at: new Date(Date.now() - 31 * 86400_000).toISOString(), name: 'tick', userId: ME, input: { thing: 'old', on: true } })
  said.length = 0; E = fresh(); await E.startOutbox(qc, writes); await rest()
  check('one from more than 30 days ago is not sent, and said', !things().includes('old') && said.some(s => s.includes('old')) && device.size === 0)

  // What can still be done with it here.
  check('a tap that was sent is gone', E.stateOfTap(id(60)) === 'gone')
  // Edited while it waits: the same tap with other words.
  online = false; await E.sendOrKeep(write, { thing: 'typo', on: true }, tap(60))
  check('a waiting tap can change before it is sent', await E.changeTap(id(60), { thing: 'fixed', on: true }) && E.stateOfTap(id(60)) === 'free' && device.get(id(60)).input.thing === 'fixed' && device.size === 1)
  online = true; await fire('online'); check('…and is sent as it was changed, once', things().endsWith('fixed+') && !things().includes('typo') && device.size === 0)
  check('…one that is not waiting any more is not changed', !await E.changeTap(id(60), { thing: 'late', on: true }) && device.size === 0)

  // The answer never came: it may be stored, so an Undo has to take it away there too.
  server.up = false; await E.sendOrKeep(write, { thing: 'maybe', on: true }, tap(40)); online = false
  let unsent = 0
  check('a tap that was on its way is not simply dropped by an Undo', device.get(id(40))?.tried === true && !await E.takeTapBack(id(40)) && E.stateOfTap(id(40)) === 'busy' && !await E.changeTap(id(40), { thing: 'x', on: true }) && device.size === 1)
  check('…when it can\'t be taken away on the server either, it goes on waiting, and that is said', await E.takeTapBack(id(40), async () => { throw new TypeError('Failed to fetch') }).then(() => false, e => /may be stored already/.test(e.message)) && device.size === 1)
  check('…and when it can, it is gone here and there', await E.takeTapBack(id(40), async () => { unsent++ }) && unsent === 1 && device.size === 0)
  server.up = true

  online = false; await E.sendOrKeep(write, { thing: 'h', on: true }, tap(14))
  check('an Undo before it was sent takes it back', await E.takeTapBack(id(14)) && device.size === 0 && !await E.takeTapBack(id(14)))
  deviceWorks = false; await E.sendOrKeep(write, { thing: 'i', on: true }, tap(15))
  check('a device that stores nothing: it waits in the open app, and the line says to keep it open', E.outboxState().loose === 1 && E.outboxState().kept === 0)
  deviceWorks = true; await E.sendOrKeep(write, { thing: 'j', on: true }, tap(16))
  check('before a sign-out the app knows what is left', await E.settleOutbox() === 2)
  await E.forgetOutbox()
  check('a sign-out deletes it all', device.size === 0 && E.outboxState().kept === 0 && E.outboxState().loose === 0)
  online = true; user = null
  check('signed out, nothing is written down', await E.sendOrKeep(write, { thing: 'k', on: true }, tap(17)) === 'k' && device.size === 0)

  // The security review's two (26.12.2026): races around a sign-out or a change of the account.
  user = ME; E = fresh(); await E.startOutbox(qc, writes)
  server.hang = true; const first = E.sendOrKeep(write, { thing: 'as me 1', on: true }, tap(50)); await rest(); user = OTHER
  online = true; server.hang = false; server.release?.(); await first
  user = ME; online = false; await E.sendOrKeep(write, { thing: 'as me 2', on: true }, tap(51)); online = true; server.hang = true
  const behind = E.sendOrKeep(write, { thing: 'second as other', on: true }, tap(52)).then(() => 'sent', e => e.message); await rest(); user = OTHER; server.hang = false; server.release?.(); await rest(20)
  check('a tap that waited while the account changed is not sent for the new one', /Signed out/.test(await behind) && !things().includes('second as other'))
  user = ME; device.clear(); E = fresh(); await E.startOutbox(qc, writes); server.hang = true
  const late = E.sendOrKeep(write, { thing: 'late', on: true }, tap(53)).then(() => 'kept', e => e.message); await rest()
  check('…a sign-out counts what is still on its way', await Promise.race([E.settleOutbox(), rest(300).then(() => 'waits')]) === 'waits')
  await E.forgetOutbox(); server.up = false; server.hang = false; const r = server.release; r?.(); await rest(20)
  check('…and what then fails is not written down after the device was emptied', device.size === 0 && !/kept/.test(await Promise.race([late, rest(50).then(() => 'open')])))
  server.up = true

  user = ME; device.clear(); E = fresh(); await E.startOutbox(qc, writes); server.hang = true; const saidBefore = said.length
  const crossed = E.sendOrKeep(write, { thing: 'refused', on: true }, tap(56)).then(() => 'sent', e => e.message); await rest(); user = OTHER; server.hang = false; server.release?.()
  check('…nor is it kept or named to the next account when its answer comes', (await crossed, device.size === 0 && !said.slice(saidBefore).some(m => /refused/.test(m))))
  check('a write that makes a new row names the account of the tap, so the database refuses it under another session',
    /tap\.userId\)/.test(src('src/features/daily/hooks/keptWater.ts')) && /userId && \{ user_id: userId \}/.test(src('src/features/daily/api/waterApi.ts'))
    && /userId: tap\.userId/.test(src('src/features/recipes/hooks/keptFoodLog.ts')) && /user_id: tap\?\.userId \?\? user\.id/.test(src('src/features/recipes/api/foodLogApi.ts'))
    && /user_id: tap\.userId/.test(src('src/features/shop/keptShopWrites.ts')) && /user_id: +own\.user_id \?\? user\.id/.test(src('src/features/shop/api/shopApi.ts'))
    && /\}, tap\.userId\)/.test(src('src/features/items/keptQuickAdd.ts')) && /p_user: userId/.test(src('src/features/items/itemApi.ts'))
    && /within\(write\.send\(input, mine\.w\)\)/.test(src('src/shared/outbox/outbox.ts')))

  // One tap the server never answers, though it answers the others.
  user = ME; device.clear(); E = fresh(); await E.startOutbox(qc, writes); online = false; server.slowOne.add('stuck')
  await E.sendOrKeep(write, { thing: 'stuck', on: true }, tap(54)); await E.sendOrKeep(write, { thing: 'after it', on: true }, tap(55)); online = true
  await fire('online'); await fire('online'); await fire('online')
  check('a tap that never gets an answer holds up the others for three tries, not for ever', things().endsWith('after it+') && device.size === 1)
  server.slowOne.clear(); await fire('online'); check('…and goes once it can', things().endsWith('stuck+') && device.size === 0)

  user = ME; server.up = false; engineGone = true; E = fresh()
  const door = require('../src/shared/outbox/door.ts'); await door.startOutbox(qc, writes, () => user)
  check('the engine could not be downloaded: the tap is written down all the same', await door.sendOrKeep(write, { thing: 'z', on: true }, tap(30)) === door.WAITING && device.has(id(30)) && door.outboxState().kept === 1)
  engineGone = false; server.up = true; await fire('online'); await rest(20)
  check('…and sent once the engine is there', things().endsWith('z+') && device.size === 0 && door.outboxState().kept === 0)
  engineGone = true; E = fresh(); device.set(id(31), { id: id(31), at: at(31), name: 'tick', userId: ME, input: { thing: 'y', on: true } })
  const alone = require('../src/shared/outbox/door.ts'); await alone.startOutbox(qc, writes, () => user)
  check('without the engine a sign-out still knows what is left, and empties the device', await alone.settleOutbox() === 1 && await alone.forgetOutbox().then(() => true) && device.size === 0)
  engineGone = false
  check('…also while the first tap is just being written (no mark yet)', !/mayHoldTaps/.test(/export async function dropAllTaps[\s\S]*?\n}/.exec(src('src/shared/outbox/store.ts'))[0]))

  console.log('4b. What the server\'s hiccups look like to a save (the real answers, through the client\'s fetch)')
  const heard = async (status, body, type) => { const r = await orHiccup(new Response(body, { status, headers: { 'Content-Type': type } })); return r.json().catch(() => null) }
  check('a gateway\'s page of HTML, an empty 502, a Cloudflare 522 and "too many requests": nobody answered', (await Promise.all([
    heard(503, '<html>upstream</html>', 'text/html'), heard(502, '', 'text/plain'), heard(522, 'error code: 522', 'text/plain'), heard(429, '{"message":"rate limit"}', 'application/json'), heard(429, '{"code":"over_request_rate_limit"}', 'application/json'),
  ])).every(b => b?.code === 'not_reached' && R.notReached(b) && !/html/.test(b.message)))
  check('the database\'s own words stay as they are', (await heard(503, '{"code":"PGRST002","message":"x"}', 'application/json')).code === 'PGRST002' && (await heard(500, '{"code":"XX000","message":"x"}', 'application/json')).code === 'XX000' && (await heard(409, '{"code":"23505","message":"x"}', 'application/json')).code === '23505')
  check('every call to the data goes through it', /if \(!isCallTo\('\/rest\/v1\/', input\) \|\| asNobody\(input, init\)\) return sentFetch\(input, init\)\n[\s\S]{0,160}return orHiccup\(await withBreak\(/.test(src('src/integrations/supabase/client.ts')))

  console.log('5. How the app uses it')
  const list = src('src/app/keptWrites.ts'), entries = [...list.matchAll(/^ {2}(\w+): \(\) => (?:import\('([^']+)'\)\.then\(m => m\.(\w+)\)|Promise\.resolve\((\w+)\))/gm)]
    .map(([all, name, file, what, here]) => (here ? [all, name, new RegExp(`import \\{ ${here} \\} from '([^']+)'`).exec(list)?.[1] ?? '', here] : [all, name, file, what]))
  check(`every line of the list is a kept write (${entries.length})`, entries.length > 3 && entries.length === [...list.matchAll(/^ {2}\w+: /gm)].length)
  for (const [, name, file, what] of entries) {
    const text = src(`src/${file.replace('../', '')}.ts`), from = text.indexOf(`export const ${what}: KeptWrite<`), body = text.slice(from, text.indexOf('\n}\n', from))
    check(`${name}: its own name, and it reads its input field by field`, from > 0 && body.includes(`name: '${name}'`) && (/read: raw =>|read\(raw/.test(body) || new RegExp(`(?:function|const) ${/read: (\w+),/.exec(body)?.[1]}\\b`).test(text)) && /fieldsOf\(/.test(text) && !/return raw\b|\.\.\.raw|\.\.\.\(raw/.test(body))
  }
  check('sign-out clears it, and the button asks first when something is left', /forgetOutbox\(\)/.test(src('src/security/accountState.ts')) && /settleOutbox\(\)/.test(src('src/app/askSignOut.ts'))
    && ['src/shared/components/SettingsMenu.tsx', 'src/app/shell/MoreSheet.tsx'].every(f => /askSignOut\(\)/.test(src(f)) && !/[^k]SignOut\(\)|\bsignOut\(/.test(src(f))))
  check('a write that isn\'t kept waits for the taps before it: it may be about one of them', /if \(rest\.networkMode !== 'always'\) await afterWaiting\(\)/.test(src('src/shared/hooks/useMutationWithFeedback.ts')))
  check('every tap is known to the outbox from the tap on, before anything waits', /expect\(write, copy, tapOf\(copy\)\); return copy/.test(src('src/shared/outbox/useKeptWrite.ts')))
  check('it starts after the kept answers and before the reads', /startQueryPersistence\(queryClient\)[\s\S]{0,200}startOutbox\(queryClient, KEPT_WRITES, storedSessionUserId\)[\s\S]{0,60}answersIn = true/.test(src('src/app/queryClient.ts')))
  check('its engine is not in the first download: only its door imports it, and only when it is needed', !['src/shared/outbox/index.ts', 'src/shared/outbox/useKeptWrite.ts', 'src/shared/components/OfflineBanner.tsx', 'src/security/accountState.ts', 'src/app/askSignOut.ts', 'src/app/queryClient.ts'].some(f => /from '[^']*outbox\/outbox'|from '\.\/outbox'/.test(src(f))) && !/^import (?!type).*'\.\/outbox'/m.test(src('src/shared/outbox/door.ts')))
  check('nothing of it is stored outside its own database but a mark that says "maybe something"', !/localStorage\.setItem\((?!MARK, '1')/.test(src('src/shared/outbox/store.ts')))

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { console.error(e); process.exit(1) })
