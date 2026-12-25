import { dehydrate, hydrate, type DehydratedState, type QueryClient } from '@tanstack/react-query'
import { storedSessionIsLive, storedSessionUserId } from '../../security/storedSession'
import { dropPacked, holdPacked, packAnswers, watchPacked, type PackedAnswer } from './packedAnswers'
import { keepsQuery, keptData, mayKeep, mayShowCopy, type KeptCopyFacts } from './persistRules'

// The device copy of the app's last answers (owner, 16.11.2026: "the first time app loads takes too much time").
// Before, every start began empty: each page drew its loading copies and waited for a hundred reads. Now the
// answers the app last showed are kept in this browser (IndexedDB) and put back before the first page draws, so
// it opens with what it showed last time — and every one of them is read again at once, as a start always did
// (they are marked out of date), so what is on screen is corrected within the same moment the old start needed.
//
// What keeps it safe (persistRules.ts, verify-query-persist):
// - one copy, for one account: shown only to the account whose session this browser holds, within a week;
//   anything else is deleted unread;
// - it outlives an app update. An update can change what an answer looks like; a kept answer is only on screen
//   until its own read lands, and if drawing one fails meanwhile, every kept answer not yet read again is
//   thrown away (memory and device) and the page reloads once — the start an update always had before;
// - sign-out — here or elsewhere — deletes it and empties the memory it came from (accountState.ts);
// - nothing is written while signed out, and never an answer on the never-kept list (the phone's position,
//   Apple Calendar's queue, logs, live departures);
// - it holds answers only: no session, no token, no key (those never were in the query cache).

const DB_NAME = 'lasci-board'
const STORE = 'kept'
const KEY = 'answers'
/** The packed answers' bytes, a record of their own: megabytes that seldom change, so a save writes them only when one did. */
const BYTES = 'bytes'
/** Which writing of the bytes the device holds: another window of the app may have put its own there since. */
const STAMP = 'stamp'
/** The start never waits longer than this for the copy; a later one is still put in behind what has loaded. */
const RESTORE_WAIT_MS = 800
/** With an expired stored session the copy waits for the real one; reads are never held longer than this. */
const SESSION_WAIT_MS = 15_000
/** A save follows the last change by this long … */
const SAVE_QUIET_MS = 2000
/** … and never trails the first unsaved change by more than this. */
const SAVE_LATEST_MS = 10_000

/** `packed`: the big answers, unpacked when asked for (packedAnswers.ts), their bytes in the record beside it. A copy from
 *  before 25.12.2026 holds the bytes here, one from before 23.12.2026 has none and holds those answers in `state`. */
interface KeptCopy extends KeptCopyFacts { state: DehydratedState; packed?: (Omit<PackedAnswer, 'bytes'> & { bytes?: Uint8Array })[] }
interface KeptBytes { userId: string; of: Record<string, Uint8Array> }

let client: QueryClient | null = null
/** The account the answers in memory belong to. */
let owner: string | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null
let firstUnsavedAt = 0
/** A copy waits for the real session: the stored one's hour has passed, so nothing is shown on the hint. */
let restoreWaits = false
/** When the copy now in memory was saved: an answer read at or before this has not been read again yet. */
let restoredSavedAt = 0
/** Opens the app's reads (startQueryPersistence's promise). */
let openReads: () => void = () => {}
/** Answers IndexedDB couldn't copy (a function or a class inside): left out from then on. */
const unclonable = new Set<string>()
/** The bytes this window last read from the device or wrote there, by query hash, and their stamp; null when not known. */
let bytesOnDevice: { of: ReadonlyMap<string, Uint8Array>; stamp: string } | null = null

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE) }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('blocked'))
  })
}

/** Everything `run` asks, in one transaction: all of it happens or none. */
async function withStore(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest[]): Promise<unknown[]> {
  const db = await openDb()
  try {
    return await new Promise<unknown[]>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const reqs = run(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(reqs.map(r => r.result as unknown))
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

const readCopy = () => withStore('readonly', s => [s.get(KEY), s.get(BYTES), s.get(STAMP)]) as Promise<[KeptCopy | undefined, KeptBytes | undefined, string | undefined]>
const deleteCopy = (): Promise<void> => {
  bytesOnDevice = null
  return withStore('readwrite', s => [s.clear()]).then(() => undefined, () => undefined)
}

/** The packed answers with their bytes: those of the same account's record. One without any is not on the device. */
function withBytes(copy: KeptCopy, bytes: KeptBytes | undefined): PackedAnswer[] {
  const of = bytes?.userId === copy.userId ? bytes.of : {}
  return (copy.packed ?? []).flatMap(p => { const b = p.bytes ?? of[p.queryHash]; return b ? [{ ...p, bytes: b }] : [] })
}

/** Writes the copy, the bytes only when one of them is not the one the device holds — which another window of the app may
 *  have changed: the stamp says so, asked in the same transaction. */
async function writeCopy(copy: Omit<KeptCopy, 'packed'>, packed: readonly PackedAnswer[]): Promise<void> {
  const held = bytesOnDevice, of = new Map(packed.map(p => [p.queryHash, p.bytes]))
  const same = held?.of.size === of.size && [...of].every(([hash, b]) => held.of.get(hash) === b)
  const light = { ...copy, packed: packed.map(p => ({ ...p, bytes: undefined })) } satisfies KeptCopy
  // Before the write lands, so a delete meanwhile (a sign-out) has the last word.
  const now = { of, stamp: held?.stamp ?? '' }
  bytesOnDevice = now
  try {
    await withStore('readwrite', s => {
      const there = s.get(STAMP)
      there.onsuccess = () => {
        if (same && there.result === now.stamp) return
        now.stamp = crypto.randomUUID()
        s.put({ userId: copy.userId, of: Object.fromEntries(of) } satisfies KeptBytes, BYTES)
        s.put(now.stamp, STAMP)
      }
      return [there, s.put(light, KEY)]
    })
  } catch (err) {
    bytesOnDevice = null
    throw err
  }
}

async function restore(qc: QueryClient, forUser: string): Promise<void> {
  let copy: KeptCopy | undefined, bytes: KeptBytes | undefined, stamp: string | undefined
  try { [copy, bytes, stamp] = await readCopy() } catch { return }
  if (!copy) { if (bytes) await deleteCopy(); return }
  if (!mayShowCopy(copy, { userId: forUser, at: Date.now() })) { await deleteCopy(); return }
  // Signed out, or another account, while the copy was being read.
  if (owner !== forUser || storedSessionUserId() !== forUser) return
  try {
    hydrate(qc, copy.state)
    const packed = withBytes(copy, bytes)
    if (stamp && bytes?.userId === copy.userId) bytesOnDevice = { of: new Map(packed.map(p => [p.queryHash, p.bytes])), stamp }
    holdPacked(qc, packed, copy.savedAt)
  } catch {
    dropPacked()
    await deleteCopy()
    return
  }
  // A start reads everything again, as it always did: each kept answer shows until its own read lands.
  const savedAt = copy.savedAt
  restoredSavedAt = savedAt
  void qc.invalidateQueries({ refetchType: 'none', predicate: q => q.state.dataUpdatedAt <= savedAt })
}

const RELOADED_KEY = 'lasci.answers.reloaded'
const RELOAD_ONCE_MS = 60_000

/**
 * Drawing failed (main.tsx hands every render error here). If kept answers that have not been read again are
 * still in memory, one of them may be why — an update changed what an answer looks like. They are all thrown
 * away, here and on the device, and read fresh. An error nothing caught has blanked the page, so it reloads —
 * once (a real bug must not loop). Errors with no kept answer in play are left to the app as before.
 */
export function keptAnswersRenderError(kind: 'uncaught' | 'caught'): void {
  const qc = client
  const savedAt = restoredSavedAt
  if (!qc || !savedAt) return
  const unread = (q: { state: { dataUpdatedAt: number; isInvalidated: boolean } }) => q.state.dataUpdatedAt > 0 && q.state.dataUpdatedAt <= savedAt && q.state.isInvalidated
  if (!qc.getQueryCache().getAll().some(unread)) return
  restoredSavedAt = 0
  firstUnsavedAt = 0
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
  dropPacked()
  const gone = deleteCopy()
  if (kind === 'caught') {
    // The page is alive around the failed part: its kept answers go back to loading and are read now.
    void qc.resetQueries({ predicate: unread })
    return
  }
  let reloaded = 0
  try { reloaded = Number(sessionStorage.getItem(RELOADED_KEY)) || 0 } catch { /* */ }
  if (Date.now() - reloaded < RELOAD_ONCE_MS) return
  try { sessionStorage.setItem(RELOADED_KEY, String(Date.now())) } catch { return }
  const reload = () => window.location.reload()
  void gone.then(reload)
  setTimeout(reload, 500)
}

function keptState(qc: QueryClient, now: number): { state: DehydratedState; packed: PackedAnswer[] } {
  const state = dehydrate(qc, {
    shouldDehydrateMutation: () => false,
    shouldDehydrateQuery: q => !unclonable.has(q.queryHash) && keepsQuery({
      queryKey: q.queryKey, status: q.state.status, dataUpdatedAt: q.state.dataUpdatedAt, gcTime: q.gcTime,
    }, now),
  })
  // The copy keeps only what the app reads of each answer (keptData: the library's TMDB answers).
  const { queries, packed } = packAnswers(state.queries, now)
  return { state: { ...state, queries: queries.map(q => ({ ...q, state: { ...q.state, data: keptData(q.queryKey, q.state.data) } })) }, packed }
}

async function save(): Promise<void> {
  firstUnsavedAt = 0
  const qc = client
  const userId = storedSessionUserId()
  // Signed out, or the answers in memory are another account's: nothing is written.
  if (!qc || !userId || userId !== owner) return
  // A tap still on its way shows as done (`instant`): never kept as if it were stored. It is saved once it has landed.
  if (qc.isMutating() > 0) { scheduleSave(); return }
  const now = Date.now()
  const write = ({ state, packed }: ReturnType<typeof keptState>) => writeCopy({ build: __BUILD_ID__, userId, savedAt: now, state }, packed)
  const kept = keptState(qc, now)
  try {
    await write(kept)
  } catch (err) {
    if (!(err instanceof DOMException) || err.name !== 'DataCloneError') return
    // Find what can't be copied, leave it out from now on, and write the rest.
    for (const q of kept.state.queries) {
      try { structuredClone(q.state.data) } catch { unclonable.add(q.queryHash) }
    }
    if (owner !== userId) return
    try { await write(keptState(qc, now)) } catch { /* no copy this time */ }
  }
}

function scheduleSave() {
  const now = Date.now()
  if (!firstUnsavedAt) firstUnsavedAt = now
  if (saveTimer) clearTimeout(saveTimer)
  const wait = Math.max(0, Math.min(SAVE_QUIET_MS, firstUnsavedAt + SAVE_LATEST_MS - now))
  saveTimer = setTimeout(() => { saveTimer = null; void save() }, wait)
}

function saveNow() {
  if (!firstUnsavedAt) return
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
  void save()
}

function restoreNow(qc: QueryClient, forUser: string): void {
  restoreWaits = false
  void restore(qc, forUser).catch(() => undefined).then(() => openReads())
  setTimeout(() => openReads(), RESTORE_WAIT_MS)
}

/**
 * Starts keeping the app's answers on this device and puts the last copy back. Resolves when the copy is in
 * (or there is none, or it took too long): the app holds its reads until then, so a page draws with its kept
 * answers instead of asking first. Called once, before the app renders.
 *
 * The copy goes in at once only while the stored session's access is still running; after that hour it waits
 * for the real session (`confirmAnswersOwner`), so a session ended elsewhere shows nothing of it.
 */
export function startQueryPersistence(qc: QueryClient): Promise<void> {
  client = qc
  owner = storedSessionUserId()
  if (typeof indexedDB === 'undefined') return Promise.resolve()
  const reads = new Promise<void>(resolve => { openReads = resolve })
  watchPacked(qc)
  qc.getQueryCache().subscribe(event => {
    if (event.type !== 'removed' && !(event.type === 'updated' && event.action.type === 'success')) return
    // An answer that is never kept changes nothing in the copy: no save for it. (Every save writes the whole copy
    // on the main thread — a live board's read every half minute or a game's texts must not cost that.)
    if (mayKeep({ queryKey: event.query.queryKey, gcTime: event.query.gcTime })) scheduleSave()
  })
  // The app going to the background is the last sure moment: write what waits.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveNow() })
  window.addEventListener('pagehide', saveNow)
  if (!owner) {
    void deleteCopy()
    openReads()
  } else if (storedSessionIsLive()) {
    restoreNow(qc, owner)
  } else {
    restoreWaits = true
    // The session answers within a moment or a round trip; nothing reads behind the sign-in spinner meanwhile.
    setTimeout(() => openReads(), SESSION_WAIT_MS)
  }
  return reads
}

/**
 * The account now signed in, from the real session (useAuth). Answers kept for anyone else are dropped — from
 * memory and from the device — before anything of theirs can be shown or written under this account; a copy
 * that waited for the session goes in now.
 */
export function confirmAnswersOwner(userId: string): void {
  if (owner !== userId) void forgetKeptAnswers()
  owner = userId
  if (restoreWaits && client) restoreNow(client, userId)
}

/**
 * The account whose answers may be in memory now: the stored session's at the start, the real session's once it
 * answered, nobody after a sign-out. The start's early reads ask it when the gate opens (app/startReadsRules.ts):
 * the gate opens on a sign-out too.
 */
export function answersOwner(): string | null {
  return owner
}

/** Sign-out, here or elsewhere (accountState.ts): the device copy goes, and so do the answers in memory. */
export function forgetKeptAnswers(): Promise<void> {
  owner = null
  restoreWaits = false
  firstUnsavedAt = 0
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
  dropPacked()
  try { client?.clear() } catch { /* */ }
  openReads()
  return typeof indexedDB !== 'undefined' ? deleteCopy() : Promise.resolve()
}
