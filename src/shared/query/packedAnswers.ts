import { hashKey, hydrate, type DehydratedState, type QueryClient } from '@tanstack/react-query'
import { packRows, unpackRows } from './packRows'
import { KEEP_MS, packsAnswer } from './persistRules'

// The big answers of the device copy (persist.ts): Health's raw points and the Games library's lists. As rows they were
// most of the copy, and the browser rebuilt every row on every start, whichever page opened. In the copy each is now
// one block of bytes, which costs a start next to nothing; it becomes rows again the moment a screen asks for that
// answer — inside the same step, so the screen's first drawing has it, as when all of them were unpacked at the start.

type KeptQuery = DehydratedState['queries'][number]
/** One answer as the device holds it: everything the query cache knows of it, its data as bytes (packRows.ts). */
export interface PackedAnswer extends Omit<KeptQuery, 'state'> { state: Omit<KeptQuery['state'], 'data'>; bytes: Uint8Array }

interface Held {
  answer: PackedAnswer
  /** When the copy it came from was saved. */
  savedAt: number
  /** In the query cache now (asked for, or read there first): from then on the cache decides whether it is kept. */
  inCache: boolean
  /** The very rows the bytes were made from: while the cache still holds them, a save packs nothing again. */
  data?: unknown
}

const held = new Map<string, Held>()

/** Splits what the cache keeps into the answers written as they are and the packed ones, with the packed ones nobody
 *  has asked for since the start (at most a week old, as every kept answer). */
export function packAnswers(queries: readonly KeptQuery[], now: number): { queries: KeptQuery[]; packed: PackedAnswer[] } {
  const plain: KeptQuery[] = [], packed: PackedAnswer[] = []
  for (const q of queries) {
    if (!packsAnswer(q.queryKey)) { plain.push(q); continue }
    const { data, ...state } = q.state
    const before = held.get(q.queryHash)
    const bytes = before && before.data === data ? before.answer.bytes : packRows(data)
    const answer: PackedAnswer = { ...q, state, bytes }
    held.set(q.queryHash, { answer, savedAt: now, inCache: true, data })
    packed.push(answer)
  }
  for (const h of held.values()) if (!h.inCache && now - h.answer.state.dataUpdatedAt <= KEEP_MS) packed.push(h.answer)
  return { queries: plain, packed }
}

/** An answer still packed, at most a week old — also in an app left open that long: an older one is gone. */
function waiting(queryHash: string): Held | undefined {
  const h = held.get(queryHash)
  if (!h || h.inCache) return undefined
  if (Date.now() - h.answer.state.dataUpdatedAt <= KEEP_MS) return h
  held.delete(queryHash)
}

/** Puts one packed answer into the query cache, marked out of date, as persist.ts puts back every other. */
function unpack(qc: QueryClient, h: Held): void {
  const { bytes, ...answer } = h.answer
  h.inCache = true
  try { h.data = unpackRows(bytes) } catch { held.delete(answer.queryHash); return }
  hydrate(qc, { mutations: [], queries: [{ ...answer, state: { ...answer.state, data: h.data } as KeptQuery['state'] }] })
  const query = qc.getQueryCache().get(answer.queryHash)
  if (query && query.state.dataUpdatedAt <= h.savedAt) query.invalidate()
}

/** The copy's packed answers are in: each waits for its question; one a screen has asked already goes in now. */
export function holdPacked(qc: QueryClient, packed: readonly PackedAnswer[], savedAt: number): void {
  for (const answer of packed) {
    const h: Held = { answer, savedAt, inCache: false }
    held.set(answer.queryHash, h)
    if (qc.getQueryCache().get(answer.queryHash)) unpack(qc, h)
  }
}

/** A question enters the query cache → its packed answer goes in with it; one leaves the cache → its bytes go too. */
export function watchPacked(qc: QueryClient): void {
  qc.getQueryCache().subscribe(event => {
    if (event.type === 'added') {
      const h = waiting(event.query.queryHash)
      if (h) unpack(qc, h)
    } else if (event.type === 'removed') held.delete(event.query.queryHash)
  })
}

/** Everything still packed under `root` goes into the query cache now: before a change is written into every cached
 *  answer there, or a packed one would come back later as it was before the change. */
export function unpackUnder(qc: QueryClient, root: string): void {
  for (const h of [...held.values()]) if (h.answer.queryKey[0] === root && waiting(h.answer.queryHash)) unpack(qc, h)
}

/** Whether the device holds this answer packed, not asked for yet (the query cache alone does not know of it). */
export function holdsPacked(queryKey: readonly unknown[]): boolean {
  return waiting(hashKey(queryKey)) !== undefined
}

/** Sign-out, or kept answers that can't be drawn: nothing packed is left in memory. */
export function dropPacked(): void { held.clear() }
