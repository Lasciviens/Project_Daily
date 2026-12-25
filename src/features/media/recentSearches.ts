import { storedSessionUserId } from '../../security/storedSession'

// The last searches on Media, on this device only: chips under the empty search box. Titles the owner looked for, so
// sign-out clears them (src/security/accountState.ts, which knows the key as text) and nothing is kept after it: the
// page's own goodbye — the search that was on screen — comes once the session is gone.

export const RECENT_SEARCHES_KEY = 'lasci.media.searches'
const KEPT = 5
const same = (a: string, b: string) => a.toLocaleLowerCase('en') === b.toLocaleLowerCase('en')

/** As kept; read again on every look, so it is what the device has now. */
export function keptSearches(): string { try { return localStorage.getItem(RECENT_SEARCHES_KEY) ?? '' } catch { return '' } }
export function readSearches(kept = keptSearches()): string[] {
  try {
    const list: unknown = JSON.parse(kept || '[]')
    return Array.isArray(list) ? list.filter((w): w is string => typeof w === 'string' && w.trim() !== '').slice(0, KEPT) : []
  } catch { return [] }
}

const watchers = new Set<() => void>()
export function watchSearches(changed: () => void): () => void { watchers.add(changed); return () => { watchers.delete(changed) } }
function keep(words: string[]): void {
  if (!storedSessionUserId()) return
  try { if (words.length) localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(words)); else localStorage.removeItem(RECENT_SEARCHES_KEY) } catch { /* private window */ }
  watchers.forEach(changed => changed())
}
/** Takes one off; the answer puts it back where it was. */
export function forgetSearch(words: string): () => void {
  const at = readSearches().findIndex(w => same(w, words))
  keep(readSearches().filter(w => !same(w, words)))
  return () => { const now = readSearches().filter(w => !same(w, words)); keep([...now.slice(0, at), words, ...now.slice(at)].slice(0, KEPT)) }
}
/** The newest first, each once; one letter is not a search. */
export function rememberSearch(words: string): void {
  const w = words.trim().replace(/\s+/g, ' ').slice(0, 60)
  if (w.length >= 2) keep([w, ...readSearches().filter(k => !same(k, w))].slice(0, KEPT))
}

/** `now` is another search than `before` ("dune", then "train"), not the same one typed on or corrected: they hardly begin alike. */
export function isAnother(before: string, now: string): boolean {
  const a = before.trim().toLocaleLowerCase('en'), b = now.trim().toLocaleLowerCase('en')
  let alike = 0
  while (alike < Math.min(a.length, b.length) && a[alike] === b[alike]) alike++
  return alike < Math.min(a.length, b.length) / 2
}
