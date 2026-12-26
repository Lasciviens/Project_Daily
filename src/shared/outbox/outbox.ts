import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { toast } from '../../app/store'
import { storedSessionUserId } from '../../security/storedSession'
import { invalidate, type InvalidationGroup } from '../query/invalidate'
import { logError } from '../utils/logError'
import { inTapOrder, isNotYet, notReached, readWaiting, RETRY_MS, SEND_MS, tooOld, type Tap, type Waiting } from './rules'
import { dropAllTaps, dropTap, holdsTap, mayHoldTaps, putTap, readTaps } from './store'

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

export interface KeptWrite<V extends object, A = unknown> {
  /** Its name in the list and in the log: a mutation's `action`. */
  name: string
  /** The input as this write knows it, or null — nothing else is ever sent. */
  read(raw: unknown): V | null
  /** The thing it is about, in a word or two: "Milk", "300 ml water". */
  label(v: V): string
  /** Puts it in the cached answers; the same twice shows it once. */
  show(qc: QueryClient, v: V, tap: Tap): void
  /** Sends it. The same twice counts once. */
  send(v: V, tap: Tap): Promise<A>
  /** What follows a stored write whoever sent it: Google Tasks, Apple Calendar, Trakt. */
  after?(qc: QueryClient, answer: A, v: V): void
  invalidates: readonly (InvalidationGroup | QueryKey)[]
}
type AnyWrite = KeptWrite<object>
/** Every kept write by its name, loaded when one is needed: a start with nothing waiting loads none of them. */
export type KeptWrites = Readonly<Record<string, () => Promise<AnyWrite>>>

/** What a kept mutation answers while it waits: there is no answer of the database yet. */
export const WAITING = Symbol('waiting')

export interface OutboxState { kept: number; loose: number; sending: number; saved: number; unreached: boolean }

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
/** On their way now, with what to write down should the app be closed first. */
const under = new Map<string, () => void>()

let state: OutboxState = { kept: 0, loose: 0, sending: 0, saved: 0, unreached: false }
const watchers = new Set<() => void>()
export const outboxState = (): OutboxState => state
export const watchOutbox = (w: () => void): (() => void) => { watchers.add(w); return () => { watchers.delete(w) } }
function tell(next: Partial<OutboxState>): void {
  const now = { ...state, ...next, kept: list.length - loose.size, loose: loose.size }
  if ((Object.keys(now) as (keyof OutboxState)[]).every(k => now[k] === state[k])) return
  state = now
  watchers.forEach(w => w())
}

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
  if (!list.some(x => x.id === w.id)) list = inTapOrder([...list, w])
  try { await putTap(w) } catch { loose.add(w.id) }
  tell({})
}
async function forget(w: Waiting): Promise<void> {
  list = list.filter(x => x.id !== w.id)
  loose.delete(w.id)
  tell({})
  await dropTap(w.id).catch(() => undefined)
}

/** After this long on its way a tap is written down, should the app be closed before the answer. */
const NOTE_MS = 1500

/**
 * One tap of a kept write: sent now, or written down when nobody answers (`WAITING`). A refusal of the server is thrown,
 * as from any mutation. Behind taps that wait it waits its turn, so what was tapped last is what is stored.
 */
export async function sendOrKeep<V extends object, A>(write: KeptWrite<V, A>, input: V, tap: Tap): Promise<A | typeof WAITING> {
  loaded.set(write.name, write as unknown as AnyWrite)
  const userId = storedSessionUserId()
  if (!userId) return write.send(input, tap)
  const w: Waiting = { ...tap, name: write.name, userId, input }
  if (!isOffline() && queued()) await sendWaiting()
  if (isOffline() || queued()) { await keep(w); retryLater(); return WAITING }

  const noted: { put?: Promise<void> } = {}
  const note = () => { noted.put ??= putTap(w).catch(() => undefined) }
  const unnote = () => { void noted.put?.then(() => dropTap(w.id)).catch(() => undefined) }
  const timer = setTimeout(note, NOTE_MS)
  under.set(w.id, note)
  const done = () => { clearTimeout(timer); under.delete(w.id) }
  try {
    const answer = await within(write.send(input, tap))
    done()
    unnote()
    return answer
  } catch (err) {
    done()
    if (notReached(err) || isNotYet(err)) { tell({ unreached: !isOffline() && !isNotYet(err) }); await keep(w); retryLater(); return WAITING }
    unnote()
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
      if (!loose.has(w.id) && !await holdsTap(w.id).catch(() => true)) { list = list.filter(x => x !== w); tell({}); continue }
      let write: AnyWrite | null
      try { write = await writeOf(w.name) } catch { tell({ unreached: true }); return }
      const input = write?.read(w.input) ?? null
      if (!write || !input) { await forget(w); refuse(w.name, 'a change from earlier', 'this version of the app can’t read it'); continue }
      if (tooOld(w, Date.now())) { await forget(w); refuse(w.name, write.label(input), 'it waited more than 30 days'); touched.push(...write.invalidates); continue }
      try {
        const answer = await within(write.send(input, w))
        await forget(w)
        saved++
        tries = 0
        tell({ unreached: false, sending: list.length - later.size, saved })
        if (client) write.after?.(client, answer, input)
      } catch (err) {
        if (notReached(err)) { tell({ unreached: !isOffline() }); return }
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

/** The start never waits longer than this for what the device holds. */
const TAKE_IN_MS = 500

/**
 * Starts the outbox: called once, after the kept answers are in and before the app's reads open, so a page draws with what
 * waits already done. It sends as soon as there is a connection, when the app comes back to the screen, and now.
 */
export async function startOutbox(qc: QueryClient, writes: KeptWrites): Promise<void> {
  client = qc
  known = writes
  const again = () => { void takeIn().then(() => { if (list.length) { showWaiting(); void sendWaiting() } }, () => undefined) }
  window.addEventListener('online', () => { tries = 0; again() })
  window.addEventListener('offline', () => tell({ unreached: false, saved: 0 }))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') again()
    // The last sure moment on a phone: what is on its way is written down.
    else under.forEach(note => note())
  })
  let asked = false
  qc.getQueryCache().subscribe(e => {
    if (list.length === 0 || asked || e.type !== 'updated' || e.action.type !== 'success' || e.action.manual) return
    asked = true
    queueMicrotask(() => { asked = false; showWaiting() })
  })
  if (!mayHoldTaps()) return
  const inTime = new Promise<void>(resolve => { setTimeout(resolve, TAKE_IN_MS) })
  await Promise.race([takeIn().then(showWaiting, () => undefined), inTime])
  if (list.length) void sendWaiting()
}

/** Takes a waiting tap back before it was ever sent (an Undo). False: it is not waiting — it was sent, or is on its way. */
export async function takeTapBack(id: string): Promise<boolean> {
  const w = list.find(x => x.id === id)
  if (!w || running) return false
  await forget(w)
  return true
}

/** Before a sign-out: one more try. Answers how many are still waiting. */
export async function settleOutbox(): Promise<number> {
  if (list.length > 0 && !isOffline()) await Promise.race([sendWaiting(), new Promise(resolve => { setTimeout(resolve, 5000) })])
  return list.length
}

/** Sign-out, here or elsewhere (accountState.ts): what waited belongs to the account that is gone. */
export async function forgetOutbox(): Promise<void> {
  list = []
  held = new Set()
  loose.clear()
  under.clear()
  clearTimeout(retry)
  tell({ sending: 0, saved: 0, unreached: false })
  await dropAllTaps()
}
