// The last searches on Media, on this device only: chips under the empty search box. Titles the owner looked for, so
// sign-out clears them (src/security/accountState.ts, which knows the key as text).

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
  try { if (words.length) localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(words)); else localStorage.removeItem(RECENT_SEARCHES_KEY) } catch { /* private window */ }
  watchers.forEach(changed => changed())
}
export const forgetSearch = (words: string) => keep(readSearches().filter(w => !same(w, words)))
/** The newest first, each once; one letter is not a search. */
export function rememberSearch(words: string): void {
  const w = words.trim().replace(/\s+/g, ' ').slice(0, 60)
  if (w.length >= 2) keep([w, ...readSearches().filter(k => !same(k, w))].slice(0, KEPT))
}
