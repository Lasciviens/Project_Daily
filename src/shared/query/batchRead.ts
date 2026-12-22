// One request for the same read asked for many keys at once (owner, 22.12.2026: "Main focus is to load data faster
// without loosing anything."). A list's rows each ask for their own subtasks, and a week is read ahead day by day:
// a page start sent the same question a dozen times. Callers still ask for ONE key and get that key's own rows —
// only the transport is merged, so every hook keeps its query key, its cached answer and its own error.
//
// Rules (docs/platform-shell.md → "Merged reads"; scripts/verify-batch-read.cjs):
//   - the keys asked before the current task ends (a microtask: no waiting is added) go out together;
//   - a key asked alone runs `one`, the read exactly as it was before merging;
//   - a merged answer is trusted only when it is certainly whole — shorter than the row limit, and every row
//     belonging to a key that asked. Otherwise every key runs `one`: never a cut or a guessed answer;
//   - a merged read that fails is not the keys' failure: every key then runs `one` and reports its own answer or its
//     own error, as before merging (a refused merged request must not fail a week or a list at once).

/** PostgREST answers at most this many rows a request (.claude/rules/database.md): a merged answer this long may be cut. */
export const BATCH_ROW_LIMIT = 1000

export interface BatchReadSpec<K, T> {
  /** A key's identity: asks with the same id at the same moment share one answer. */
  id: (key: K) => string
  /** The read for one key, exactly as it ran before merging. */
  one: (key: K) => Promise<T[]>
  /** ONE read for all `keys`: the single read's filter for each key, its order, and at most `limit` rows. */
  many: (keys: readonly K[], limit: number) => Promise<T[]>
  /** Whether a row of the merged answer is in `key`'s own answer (the single read's filter, asked of the row). */
  owns: (row: T, key: K) => boolean
  /** Most keys in one request — its address carries them all. */
  maxKeys?: number
}

interface Ask<K, T> {
  key: K
  waiters: Array<{ resolve: (rows: T[]) => void; reject: (reason: unknown) => void }>
}

const DEFAULT_MAX_KEYS = 50

/** A reader for one key that merges the keys asked at the same moment into one request (see the top of this file). */
export function batchRead<K, T>(spec: BatchReadSpec<K, T>): (key: K) => Promise<T[]> {
  const maxKeys = Math.max(1, spec.maxKeys ?? DEFAULT_MAX_KEYS)
  let waiting = new Map<string, Ask<K, T>>()

  const answer = (ask: Ask<K, T>, rows: T[]) => ask.waiters.forEach((w, i) => w.resolve(i === 0 ? rows : [...rows]))
  const refuse = (ask: Ask<K, T>, reason: unknown) => ask.waiters.forEach(w => w.reject(reason))

  const alone = (ask: Ask<K, T>) => {
    let read: Promise<T[]>
    try { read = spec.one(ask.key) } catch (e) { read = Promise.reject(e) }
    read.then(rows => answer(ask, rows), e => refuse(ask, e))
  }

  /** Each key's own rows out of the merged answer, in its order — or null when the answer can't be trusted whole. */
  const slices = (rows: readonly T[], asks: readonly Ask<K, T>[]): T[][] | null => {
    if (rows.length >= BATCH_ROW_LIMIT) return null
    const out = asks.map((): T[] => [])
    for (const row of rows) {
      let placed = false
      asks.forEach((ask, i) => {
        if (!spec.owns(row, ask.key)) return
        out[i].push(row)
        placed = true
      })
      if (!placed) return null
    }
    return out
  }

  const together = async (asks: Ask<K, T>[]) => {
    let rows: T[]
    try {
      rows = await spec.many(asks.map(a => a.key), BATCH_ROW_LIMIT)
    } catch {
      asks.forEach(alone)
      return
    }
    let own: T[][] | null
    try { own = slices(rows, asks) } catch { own = null }
    if (!own) { asks.forEach(alone); return }
    asks.forEach((ask, i) => answer(ask, (own as T[][])[i]))
  }

  const flush = () => {
    const asks = [...waiting.values()]
    waiting = new Map()
    for (let i = 0; i < asks.length; i += maxKeys) {
      const part = asks.slice(i, i + maxKeys)
      if (part.length === 1) alone(part[0])
      else void together(part)
    }
  }

  return key => new Promise<T[]>((resolve, reject) => {
    const id = spec.id(key)
    const ask = waiting.get(id)
    if (ask) { ask.waiters.push({ resolve, reject }); return }
    if (waiting.size === 0) queueMicrotask(flush)
    waiting.set(id, { key, waiters: [{ resolve, reject }] })
  })
}
