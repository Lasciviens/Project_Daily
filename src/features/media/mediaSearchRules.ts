import type { MediaType } from './types'

// Media's one search and the browser's history. Pure (scripts/verify-media-search.cjs plays whole visits through it).
//
// The words — and Movies | TV, and the library's status and filters (libraryPlace.ts) — are the page's: the same on the
// Overview and in the Library, kept while Lists or Stats is open. Every view's address names them, so a reload and Back from another page bring them back; an address left behind
// with older words is put right when it is landed on. Three kinds of history entries:
//   · a view: each switch between Overview, Library, Lists and Stats is a step of its own, words and all;
//   · the start: the first letter typed on the overview pushes ONE entry, since the results take the overview's place.
//     Back from it leaves the search (the words go), not the page; ✕ there takes the entry away;
//   · in the Library words only narrow the list, like a filter: no entry.
// Cleared words never come back: not on Back over an address that still has them, not on Forward. A start whose words
// were cleared in another view would show the same overview twice, so it is passed over.

export interface LiveSearch {
  words: string
  type: MediaType
  /** The place in the history of the entry the search was started with; null: it started in the library, or by a link. */
  startedAt: number | null
  /** The last words were left by Back (Forward may bring them again), not cleared. */
  left: boolean
}
/** An entry as its address and its state name it. */
export interface MediaEntry { words: string; type: MediaType; start: boolean; at: number }

const live = (words: string) => words.trim() !== ''

/** The page opens here (a link, a reload, Back from another page): the address is all there is. */
export const openedOn = (e: MediaEntry): LiveSearch => ({ words: e.words, type: e.type, startedAt: e.start ? e.at : null, left: true })

/** Back or Forward inside the page landed on `e`. `passOver`: nothing to show there that the next one doesn't. */
export function landedOn(now: LiveSearch, e: MediaEntry, back: boolean): { search: LiveSearch; passOver: boolean } {
  if (live(now.words)) {
    if (now.startedAt != null && e.at < now.startedAt) return { search: { ...now, words: '', startedAt: null, left: true }, passOver: e.start }
    return { search: e.start && now.startedAt !== e.at ? { ...now, startedAt: e.at } : now, passOver: false }
  }
  if (!back && live(e.words) && now.left) return { search: { ...now, words: e.words, startedAt: e.start ? e.at : null }, passOver: false }
  return { search: now, passOver: e.start }
}

export const typeOf = (q: URLSearchParams): MediaType => (q.get('kind') === 'tv' ? 'tv' : 'movie')
/** The same address with the page's words and type. (`type` itself is a push's: useNoticeTitleLanding.) */
export function withSearch(q: URLSearchParams, words: string, type: MediaType): URLSearchParams {
  const next = new URLSearchParams(q)
  if (live(words)) next.set('q', words.trim()); else next.delete('q')
  if (type === 'tv') next.set('kind', 'tv'); else next.delete('kind')
  return next
}

/** The words as a sentence shows them: cut, so a long paste never widens the page. */
export const quoted = (words: string) => (w => `“${w.length > 40 ? `${w.slice(0, 39)}…` : w}”`)(words.trim())
