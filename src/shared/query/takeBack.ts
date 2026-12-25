import type { QueryClient } from '@tanstack/react-query'
import type { CacheSnapshot } from './cachePatch'

// A tap whose write failed goes off the screen again, and only that: what another tap, an edit or a new read has put there
// meanwhile stays. Loaded when it is first needed (instantWrites.ts).

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v?.constructor === Object
const isRows = (v: unknown): v is { id: string }[] => Array.isArray(v) && v.every(r => typeof (r as { id?: unknown } | null)?.id === 'string')

/** `now` without the step from `before` to `after`. Where it can't tell the two apart, `now` stays: the next read decides. */
export function without(before: unknown, after: unknown, now: unknown): unknown {
  if (Object.is(before, after)) return now
  if (Object.is(now, after)) return before
  if (typeof before === 'number' && typeof after === 'number' && typeof now === 'number') return now - (after - before)
  if (isRows(before) && isRows(after) && isRows(now)) return rowsWithout(before, after, now)
  if (Array.isArray(before) && Array.isArray(after) && Array.isArray(now) && before.length === now.length && after.length === now.length) {
    return now.map((v, i) => without(before[i], after[i], v))
  }
  if (isObj(before) && isObj(after) && isObj(now)) {
    return Object.fromEntries(Object.entries(now).map(([k, v]) => [k, k in before && k in after ? without(before[k], after[k], v) : v]))
  }
  return now
}

function rowsWithout(before: { id: string }[], after: { id: string }[], now: { id: string }[]) {
  const was = new Map(before.map(r => [r.id, r])), then = new Map(after.map(r => [r.id, r])), here = new Set(now.map(r => r.id))
  const out = now
    // Put there by the tap.
    .filter(r => was.has(r.id) || !then.has(r.id))
    .map(r => (was.has(r.id) && then.has(r.id) ? without(was.get(r.id), then.get(r.id), r) as { id: string } : r))
  // Taken away by it: back behind the row it followed.
  before.forEach((r, i) => {
    if (then.has(r.id) || here.has(r.id)) return
    const ahead = new Set(before.slice(0, i).map(x => x.id))
    out.splice(out.findLastIndex(x => ahead.has(x.id)) + 1, 0, r)
  })
  return out
}

/** Every cached answer the tap changed, without it. One that is gone meanwhile (a sign-out) is left gone. */
export function takeBack(qc: QueryClient, before: CacheSnapshot, after: CacheSnapshot): void {
  after.forEach(([key, then], i) => {
    const was = before[i]?.[1], now = qc.getQueryData(key)
    if (now === undefined || Object.is(was, then)) return
    qc.setQueryData(key, without(was, then, now))
  })
}
