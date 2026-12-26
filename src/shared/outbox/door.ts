import type { QueryClient, QueryKey } from '@tanstack/react-query'
import type { InvalidationGroup } from '../query/invalidate'
import { notReached, type Tap } from './rules'
import { dropAllTaps, mayHoldTaps, putTap, readTaps } from './store'

// The way into the outbox (outbox.ts says what it is). Only this small part is in the app's first download; the engine comes
// when something waits on the device, with the first tap, or once the page is quiet — the installed app has it on the device.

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
  /** Each tap makes a thing of its own, so two may go side by side. Without it, taps on one thing (`id`; else all of them) go in order. */
  alone?: true
}
export type AnyWrite = KeptWrite<object>
/** Every kept write by its name, loaded when one is needed: a start with nothing waiting loads none of them. */
export type KeptWrites = Readonly<Record<string, () => Promise<AnyWrite>>>

/** What a kept mutation answers while it waits: there is no answer of the database yet. */
export const WAITING = Symbol('waiting')

export interface OutboxState { kept: number; loose: number; sending: number; saved: number; unreached: boolean }

let state: OutboxState = { kept: 0, loose: 0, sending: 0, saved: 0, unreached: false }
const watchers = new Set<() => void>()
export const outboxState = (): OutboxState => state
export const watchOutbox = (w: () => void): (() => void) => { watchers.add(w); return () => { watchers.delete(w) } }
/** The engine's own: what the line over the page says changes with it. */
export function say(next: Partial<OutboxState>): void {
  const now = { ...state, ...next }
  if ((Object.keys(now) as (keyof OutboxState)[]).every(k => now[k] === state[k])) return
  state = now
  watchers.forEach(w => w())
}

type Engine = typeof import('./outbox')
/** Whose taps they are (security/storedSession.ts). */
let signedIn: () => string | null = () => null
let begin: () => Promise<Engine> = () => import('./outbox')
let engine: Promise<Engine> | null = null
/** One engine, started before it is used; a failed download is asked for again. */
const ready = (): Promise<Engine> => (engine ??= begin().catch((e: unknown) => { engine = null; throw e }))

/** The start never waits longer than this for what the device holds. */
const TAKE_IN_MS = 500

/**
 * Starts the outbox: called once, after the kept answers are in and before the app's reads open, so a page draws with what
 * waits already done.
 */
export async function startOutbox(qc: QueryClient, writes: KeptWrites, signedInAs: () => string | null): Promise<void> {
  signedIn = signedInAs
  begin = () => import('./outbox').then(async e => { await e.startOutbox(qc, writes); return e })
  if (mayHoldTaps()) await Promise.race([ready().catch(() => undefined), new Promise(resolve => { setTimeout(resolve, TAKE_IN_MS) })])
  else setTimeout(() => { void ready().catch(() => undefined) }, 1500)
}

/** A tap, the moment it is made (outbox.ts → expect): what it waits behind may take a while, and the app may be closed first. */
export const expect = <V extends object, A>(write: KeptWrite<V, A>, input: V, tap: Tap): void => { void ready().then(e => e.expect(write, input, tap), () => undefined) }
/** Said when the account changed while a save waited: it is not the new one's. */
export const SIGNED_OUT = 'Signed out meanwhile — nothing was saved'
/** For a write that isn't kept: what was tapped before it goes first, and it is only sent for the account that asked for it. */
export async function afterWaiting(): Promise<void> {
  if (state.kept + state.loose === 0) return
  const who = signedIn()
  await sendWaiting()
  if (signedIn() !== who) throw new Error(SIGNED_OUT)
}
/** Everything that waits, sent now. */
export const sendWaiting = (): Promise<void> => (state.kept + state.loose > 0 ? ready().then(e => e.sendWaiting(), () => undefined) : Promise.resolve())

/**
 * One tap of a kept write (outbox.ts → sendOrKeep). The engine may be missing: a first visit whose connection went before it
 * came. Then the tap goes out by itself, and is written down here when nobody answers — the engine takes it in once it is there.
 */
export async function sendOrKeep<V extends object, A>(write: KeptWrite<V, A>, input: V, tap: Tap): Promise<A | typeof WAITING> {
  const e = await ready().catch(() => null)
  if (e) return e.sendOrKeep(write, input, tap)
  const userId = signedIn()
  try { return await write.send(input, { ...tap, ...(userId && { userId }) }) } catch (err) {
    if (signedIn() !== userId) throw new Error(SIGNED_OUT, { cause: err })
    if (!userId || !notReached(err)) throw err
    await putTap({ ...tap, name: write.name, userId, input, tried: true })
    say({ kept: state.kept + 1 })
    window.addEventListener('online', () => { void ready().catch(() => undefined) }, { once: true })
    return WAITING
  }
}

/** Takes a waiting tap back (outbox.ts → takeTapBack). */
export const takeTapBack = async (id: string, unsend?: () => Promise<unknown>): Promise<boolean> => {
  const e = await ready().catch(() => null)
  return e ? e.takeTapBack(id, unsend) : false
}
/** What can still be done with a tap here (outbox.ts → stateOfTap). */
export const stateOfTap = (id: string): Promise<'free' | 'busy' | 'gone'> => ready().then(e => e.stateOfTap(id), () => 'busy' as const)
/** A waiting tap with other words in it (outbox.ts → changeTap). */
export const changeTap = async (id: string, input: object): Promise<boolean> => {
  const e = await ready().catch(() => null)
  return e ? e.changeTap(id, input) : false
}
/** Before a sign-out: one more try. Answers how many are not known to be stored (without the engine: what the device holds). */
export async function settleOutbox(): Promise<number> {
  if (!engine && !mayHoldTaps()) return 0
  const e = await ready().catch(() => null)
  return e ? e.settleOutbox() : readTaps().then(t => t.length, () => 0)
}
/** Sign-out, here or elsewhere (accountState.ts): what waited belongs to the account that is gone. The device is emptied in
 *  any case, also when the engine can't be loaded. */
export async function forgetOutbox(): Promise<void> {
  if (engine) await engine.then(e => e.forgetOutbox()).catch(() => undefined)
  say({ kept: 0, loose: 0, sending: 0, saved: 0, unreached: false })
  await dropAllTaps()
}
