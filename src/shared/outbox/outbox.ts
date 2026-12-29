import { lookNow } from '../net/dbBreak'
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { toast } from '../../app/store'
import { storedSessionUserId } from '../../security/storedSession'
import { invalidate, type InvalidationGroup } from '../query/invalidate'
import { logError } from '../utils/logError'
import { say, SIGNED_OUT, WAITING, type AnyWrite, type KeptWrite, type KeptWrites, type OutboxState } from './door'
import { inTapOrder, isNotYet, noLine, notReached, readWaiting, RETRY_MS, SEND_MS, tooOld, type Tap, type Waiting } from './rules'
import { dropAllTaps, dropTap, holdsTap, mayHoldTaps, putTap, readTaps } from './store'

// The outbox's engine, loaded through its door (door.ts).
//
// The outbox (owner, 26.12.2026: "Go 1", the lead's "Changes you make without a connection should never get lost"). A tap
// that can't reach the server is written down on this device, stays on screen as done, and is sent in the order of the
// taps once there is a connection again — also when the app was closed in between. Before, it only waited in the open app's
// memory, and a tap in an app opened without a connection failed at once.
//
// - Only the writes that opt in (KeptWrite, listed in app/keptWrites.ts) are kept. Each can be sent twice and counts once:
//   what it makes carries the tap's own id, what it sets is a value, and a time it stores is the tap's, not the sending's.
// - What the device gives back is input: a record is one of this account's, of a listed write, and its `read` takes only the
//   fields that write knows. It is sent with the session of the moment; the database decides as for any other call.
// - Sign-out deletes them (accountState.ts); the sign-out itself first tries to send them and asks when some are left.
// - The server's own no is final: the tap goes, the screen shows the truth, and the app says which one it was.

let client: QueryClient | null = null
let known: KeptWrites = {}
const loaded = new Map<string, AnyWrite>()
/** What waits, in the order of the taps. */
let list: Waiting[] = []
/** Waiting in memory alone: this browser would not store them. */
const loose = new Set<string>()
/** The server answers, but these can't go yet (rules.notYet): nothing waits behind them. */
let held: ReadonlySet<string> = new Set()
const queued = () => list.some(w => !held.has(w.id))
interface Expected { w: Waiting; note: () => void; done: (how?: { kept?: boolean }) => void }
/** Made and not answered yet, with what to write down should the app be closed first. */
const under = new Map<string, Expected>()

const tell = (next: Partial<OutboxState>) => say({ ...next, kept: list.length - loose.size, loose: loose.size })

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false

function within<T>(run: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('No answer from the server'), { name: 'OutboxTimeout' })), SEND_MS) })
  return Promise.race([run, late]).finally(() => clearTimeout(timer))
}

async function writeOf(name: string): Promise<AnyWrite | null> {
  const have = loaded.get(name)
  if (have) return have
  const load = Object.hasOwn(known, name) ? known[name] : undefined
  if (!load) return null
  const write = await load()
  loaded.set(name, write)
  return write
}

async function keep(w: Waiting): Promise<void> {
  list = inTapOrder([...list.filter(x => x.id !== w.id), w])
  try { await putTap(w) } catch { loose.add(w.id) }
  tell({})
}
async function forget(w: Waiting): Promise<void> {
  list = list.filter(x => x.id !== w.id)
  loose.delete(w.id)
  misses.delete(w.id)
  tell({})
  await dropTap(w.id).catch(() => undefined)
}

/** After this long without an answer a tap is written down, should the app be closed first. */
const NOTE_MS = 1500

/**
 * A tap the moment it is made. It may first wait behind another one that nobody answers, and the app may be closed
 * meanwhile: from here on it is written down when that takes long, or when the app leaves the screen. Answers how to end
 * that: `done` once it is answered, refused or kept.
 */
export function expect<V extends object, A>(write: KeptWrite<V, A>, input: V, tap: Tap): Expected | null {
  const have = under.get(tap.id)
  if (have) return have
  const userId = storedSessionUserId()
  if (!userId) return null
  loaded.set(write.name, write as unknown as AnyWrite)
  const w: Waiting = { ...tap, name: write.name, userId, input }
  const noted: { put?: Promise<void> } = {}
  // Whether it is stored is not known then: it may have arrived.
  const note = () => { noted.put ??= putTap({ ...w, tried: true }).catch(() => undefined) }
  const timer = setTimeout(note, NOTE_MS)
  const mine: Expected = {
    w, note,
    done: ({ kept = false } = {}) => {
      clearTimeout(timer)
      under.delete(w.id)
      if (!kept) void noted.put?.then(() => dropTap(w.id)).catch(() => undefined)
    },
  }
  under.set(w.id, mine)
  return mine
}

/**
 * One tap of a kept write: sent now, or written down when nobody answers (`WAITING`). A refusal of the server is thrown,
 * as from any mutation. Behind taps that wait it waits its turn, so of this device's taps the last is what is stored.
 */
export async function sendOrKeep<V extends object, A>(write: KeptWrite<V, A>, input: V, tap: Tap): Promise<A | typeof WAITING> {
  const mine = expect(write, input, tap)
  lookNow()
  if (!mine) return write.send(input, tap)
  // A sign-out while it waited or was on its way: it belongs to the account that is gone, and is neither sent nor written down.
  const still = () => {
    if (under.get(tap.id) === mine && storedSessionUserId() === mine.w.userId) return
    mine.done()
    throw new Error(SIGNED_OUT)
  }
  const wait = async (tried?: true): Promise<typeof WAITING> => { still(); await keep(tried ? { ...mine.w, tried } : mine.w); mine.done({ kept: true }); retryLater(); return WAITING }
  if (!isOffline() && queued()) await sendWaiting()
  still()
  if (isOffline() || queued()) return wait()
  try {
    const answer = await within(write.send(input, mine.w))
    mine.done()
    return answer
  } catch (err) {
    still()
    if (notReached(err) || isNotYet(err)) { tell({ unreached: !isOffline() && !isNotYet(err) }); return wait(isNotYet(err) ? undefined : true) }
    mine.done()
    throw err
  }
}

let retry: ReturnType<typeof setTimeout> | undefined
let tries = 0
function retryLater(): void {
  clearTimeout(retry)
  if (list.length === 0 || isOffline()) return
  retry = setTimeout(() => { if (document.visibilityState === 'visible') void sendWaiting() }, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)])
}

function refuse(name: string, label: string, why: string): void {
  toast.error(`Not saved: ${label} — ${why}`)
  logError(`outbox ${name}: ${why}`, { action: name })
}

/** How often a waiting tap got no answer, in this window. */
const misses = new Map<string, number>()
let running: Promise<void> | null = null
/** Sends what waits, in the order of the taps. One window at a time; ends at the first one nobody answers. */
export function sendWaiting(): Promise<void> {
  running ??= oneWindow(run).catch(() => undefined).finally(() => { running = null; tell({ sending: 0 }); retryLater() })
  return running
}

/** Two windows of the app never send at the same time (a browser without locks: the database counts a second one once). */
async function oneWindow(work: () => Promise<void>): Promise<void> {
  if (!navigator.locks) return work()
  await navigator.locks.request('lasci.outbox', { ifAvailable: true }, async lock => { if (lock) await work() })
}

async function run(): Promise<void> {
  if (isOffline()) return
  const touched: (InvalidationGroup | QueryKey)[] = []
  const first = list.length, later = new Set<string>()
  let saved = 0
  if (first) tell({ sending: first, saved: 0 })
  try {
    for (let w = list[0]; w; w = list.find(x => !later.has(x.id))!) {
      if (storedSessionUserId() !== w.userId) return
      // Another window sent it.
      if (!loose.has(w.id) && !await holdsTap(w.id).catch(() => true)) { list = list.filter(x => x.id !== w.id); tell({}); continue }
      let write: AnyWrite | null
      try { write = await writeOf(w.name) } catch { tell({ unreached: true }); return }
      const input = write?.read(w.input) ?? null
      if (!write || !input) { await forget(w); refuse(w.name, 'a change from earlier', 'this version of the app can’t read it'); continue }
      if (tooOld(w, Date.now())) { await forget(w); refuse(w.name, write.label(input), 'it waited more than 30 days'); touched.push(...write.invalidates); continue }
      // Asked again right before it goes: the steps above take their time, and a sign-out may have come between.
      if (storedSessionUserId() !== w.userId || !list.some(x => x.id === w.id)) return
      try {
        lookNow()
        const answer = await within(write.send(input, w))
        await forget(w)
        saved++
        tries = 0
        tell({ unreached: false, sending: list.length - later.size, saved })
        if (client) write.after?.(client, answer, input)
      } catch (err) {
        // Signed out while it was on its way: nothing of it is written down again, or said to the next account.
        if (storedSessionUserId() !== w.userId || !list.some(x => x.id === w.id)) return
        if (notReached(err)) {
          if (!w.tried) await keep({ ...w, tried: true })
          // The server answers others but never this one (it takes too long, a lock): the ones behind it go, it stays for later.
          const missed = (misses.get(w.id) ?? 0) + 1
          misses.set(w.id, missed)
          if (missed >= 3 && !noLine(err)) { later.add(w.id); continue }
          tell({ unreached: !isOffline() })
          return
        }
        if (isNotYet(err)) { later.add(w.id); tell({ unreached: false }); continue }
        await forget(w)
        refuse(w.name, write.label(input), err instanceof Error ? err.message : String((err as { message?: unknown })?.message ?? 'the server said no'))
      }
      touched.push(...write.invalidates)
    }
  } finally {
    held = later
    if (client && touched.length) void invalidate(client, ...new Map(touched.map(t => [JSON.stringify(t), t])).values()).catch(() => undefined)
  }
}

/** Everything that waits, in the cached answers: after a start, and after every read that came without it. */
function showWaiting(): void {
  const qc = client
  if (!qc) return
  for (const w of list) {
    const write = loaded.get(w.name), input = write?.read(w.input)
    if (write && input) { try { write.show(qc, input, w) } catch { /* shown once it is sent */ } }
  }
}

/** Takes in what this device holds for the account signed in here; anything else is deleted unread. */
async function takeIn(): Promise<void> {
  if (!mayHoldTaps()) return
  const userId = storedSessionUserId(), names = new Set(Object.keys(known))
  for (const raw of await readTaps()) {
    const w = userId ? readWaiting(raw, userId, names) : null
    if (!w) { const id = (raw as { id?: unknown } | null)?.id; if (typeof id === 'string') await dropTap(id); continue }
    if (list.some(x => x.id === w.id) || under.has(w.id)) continue
    await writeOf(w.name).catch(() => null)
    list = inTapOrder([...list, w])
  }
  tell({})
}

/** Starts it, once (door.ts → startOutbox): it sends now, as soon as there is a connection, and when the app comes back to the screen. */
export async function startOutbox(qc: QueryClient, writes: KeptWrites): Promise<void> {
  client = qc
  known = writes
  const again = () => { void takeIn().then(() => { if (list.length) { showWaiting(); void sendWaiting() } }, () => undefined) }
  window.addEventListener('online', () => { tries = 0; again() })
  window.addEventListener('offline', () => tell({ unreached: false, saved: 0 }))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') again()
    // The last sure moment on a phone: what is on its way is written down.
    else under.forEach(x => x.note())
  })
  let asked = false
  qc.getQueryCache().subscribe(e => {
    if (list.length === 0 || asked || e.type !== 'updated' || e.action.type !== 'success' || e.action.manual) return
    asked = true
    queueMicrotask(() => { asked = false; showWaiting() })
  })
  await takeIn().then(showWaiting, () => undefined)
  if (list.length) void sendWaiting()
}

/**
 * Takes a waiting tap back (an Undo). One that was on its way may be stored all the same: it is only taken back when `unsend`
 * takes that away too — its failure is thrown, and the tap goes on waiting. False: it is not waiting (it was sent, or is on
 * its way), or it may be stored and there is no `unsend`.
 */
export async function takeTapBack(id: string, unsend?: () => Promise<unknown>): Promise<boolean> {
  const w = list.find(x => x.id === id)
  if (!w || running || (w.tried && !unsend)) return false
  if (w.tried) {
    try { await unsend!() } catch (err) { throw notReached(err) ? new Error('It may be stored already — undo it once you are back online') : err }
  }
  await forget(w)
  if (list.length === 0) tell({ unreached: false })
  return true
}

/** What can still be done with a tap here: 'free' (it only waits), 'busy' (on its way, or it may be stored already), 'gone' (sent). */
export function stateOfTap(id: string): 'free' | 'busy' | 'gone' {
  const w = list.find(x => x.id === id)
  return !w ? (under.has(id) ? 'busy' : 'gone') : running || w.tried ? 'busy' : 'free'
}

/** A waiting tap with other words in it (edited before it was ever sent). False: it is on its way, may be stored, or is gone. */
export async function changeTap(id: string, input: object): Promise<boolean> {
  const w = list.find(x => x.id === id)
  if (!w || running || w.tried) return false
  await keep({ ...w, input })
  return true
}

/** Before a sign-out: one more try, and a moment for what is on its way. Answers how many are not known to be stored. */
export async function settleOutbox(): Promise<number> {
  const left = () => list.length + under.size
  if (left() > 0 && !isOffline()) {
    const end = Date.now() + 5000
    if (list.length > 0) await Promise.race([sendWaiting(), new Promise(resolve => { setTimeout(resolve, 5000) })])
    while (under.size > 0 && Date.now() < end) await new Promise(resolve => { setTimeout(resolve, 100) })
  }
  return left()
}

/** Sign-out, here or elsewhere (accountState.ts): what waited belongs to the account that is gone. */
export async function forgetOutbox(): Promise<void> {
  list = []
  under.forEach(x => x.done())
  held = new Set()
  loose.clear()
  clearTimeout(retry)
  tell({ sending: 0, saved: 0, unreached: false })
  await dropAllTaps()
}
