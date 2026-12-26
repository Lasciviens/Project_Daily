import type { Waiting } from './rules'

// The device's side of the outbox: one small database of its own, so an older window of the app never meets a version of
// the answers' database (shared/query/persist.ts) it doesn't know.

const DB_NAME = 'lasci-outbox'
const STORE = 'taps'
/** Says without opening anything whether a tap may be on the device: a start with none costs nothing. */
const MARK = 'lasci.outbox'

const mark = (on: boolean) => { try { if (on) localStorage.setItem(MARK, '1'); else localStorage.removeItem(MARK) } catch { /* */ } }
export function mayHoldTaps(): boolean { try { return typeof indexedDB !== 'undefined' && localStorage.getItem(MARK) !== null } catch { return false } }

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'id' }) }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('no database'))
    req.onblocked = () => reject(new Error('blocked'))
  })
}

async function ask<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode), req = run(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req.result)
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('not stored'))
    })
  } finally { db.close() }
}

export async function putTap(w: Waiting): Promise<void> {
  await ask('readwrite', s => s.put(w))
  // After it landed: another tap's delete that found the store empty meanwhile takes the mark off.
  mark(true)
}
export const holdsTap = (id: string): Promise<boolean> => ask('readonly', s => s.count(id)).then(n => n > 0)
export const readTaps = (): Promise<unknown[]> => ask('readonly', s => s.getAll() as IDBRequest<unknown[]>)
export async function dropTap(id: string): Promise<void> {
  await ask('readwrite', s => s.delete(id))
  if (await ask('readonly', s => s.count()) === 0) mark(false)
}
/** Whatever the mark says: a tap being written this moment has set none yet. */
export async function dropAllTaps(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  await ask('readwrite', s => s.clear())
  mark(false)
}
