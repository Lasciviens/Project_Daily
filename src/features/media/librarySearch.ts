import type { LibraryItem } from './libraryModel'

// Finding a title of the library by its words. Pure (scripts/verify-media-search.cjs). Words match in any order and by
// their beginning; accents, punctuation and the / a / an don't matter and & is "and"; a year is the release year too;
// the original title counts like the title.

const LETTERS: Record<string, string> = { æ: 'ae', œ: 'oe', ø: 'o', ß: 'ss', ı: 'i', đ: 'd', ð: 'd', ł: 'l', þ: 'th' }
const fold = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[æœøßıđðłþ]/g, c => LETTERS[c]).replace(/&/g, ' and ').replace(/['’‘`´]/g, '')
const ARTICLES = new Set(['the', 'a', 'an'])
const split = (folded: string) => folded.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
/** Without the / a / an — unless there is nothing else. */
const bare = (words: string[]) => (words.every(w => ARTICLES.has(w)) ? words : words.filter(w => !ARTICLES.has(w)))

/** The words of a search as they are compared; none: nothing to search for. */
export const searchWords = (query: string) => bare(split(fold(query)))

interface Name { plain: string; tokens: string[] }
/** A name's words, a hyphened or dotted one also in one piece ("Spider-Man" is spider, man and spiderman). */
function nameOf(title: string): Name {
  const folded = fold(title), words = split(folded)
  const joined = folded.split(/\s+/).map(split).filter(parts => parts.length > 1).map(parts => parts.join(''))
  return { plain: bare(words).join(' '), tokens: [...words, ...joined] }
}
const names = new WeakMap<LibraryItem, Name[]>()
function namesOf(i: LibraryItem): Name[] {
  let known = names.get(i)
  if (!known) names.set(i, known = [i.title, ...(i.originalTitle && i.originalTitle !== i.title ? [i.originalTitle] : [])].map(nameOf))
  return known
}

const isYear = (word: string) => /^(19|20)\d\d$/.test(word)
/** The word is the release year, or a word begins with it. */
const begins = (word: string, i: LibraryItem, all: Name[]) => (isYear(word) && i.year === Number(word)) || all.some(n => n.tokens.some(t => t.startsWith(word)))

/** How well a title fits: 0 it is the title, 1 the title begins with it, 2 its words begin with it, 3 it is somewhere in it; null it isn't. */
function fit(i: LibraryItem, words: string[]): number | null {
  const all = namesOf(i), whole = words.join(' '), run = words.join('')
  if (all.some(n => n.plain === whole)) return 0
  if (all.some(n => n.plain.startsWith(whole))) return 1
  if (words.every(w => begins(w, i, all)) || (words.length > 1 && all.some(n => n.tokens.some(t => t.startsWith(run))))) return 2
  return words.every(w => begins(w, i, all) || all.some(n => n.tokens.some(t => t.includes(w)))) ? 3 : null
}

/** The titles that fit, the best first; equally good ones stay in the order given. */
export function searchLibrary(items: readonly LibraryItem[], query: string): LibraryItem[] {
  const words = searchWords(query)
  if (!words.length) return [...items]
  const found: LibraryItem[][] = [[], [], [], []]
  for (const i of items) { const how = fit(i, words); if (how != null) found[how].push(i) }
  return found.flat()
}

/** One letter too many, missing, wrong, or two swapped. */
export function oneOff(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let at = 0
  while (at < a.length && a[at] === b[at]) at++
  const rest = (x: string, from: number) => x.slice(from)
  if (a.length === b.length) return rest(a, at + 1) === rest(b, at + 1) || (a[at] === b[at + 1] && a[at + 1] === b[at] && rest(a, at + 2) === rest(b, at + 2))
  return a.length > b.length ? rest(a, at + 1) === rest(b, at) : rest(a, at) === rest(b, at + 1)
}
/** A typed word of four letters or more is one typo away from this word — from its beginning, once it is long enough to say something. */
const nearly = (word: string, token: string) => word.length >= 4 && !isYear(word)
  && (oneOff(word, token) || (word.length >= 6 && [0, 1, -1].some(d => token.length > word.length + d && oneOff(word, token.slice(0, word.length + d)))))

/** Titles one typo away. */
export function closestTitles(items: readonly LibraryItem[], query: string): LibraryItem[] {
  const words = searchWords(query)
  return items.filter(i => {
    const all = namesOf(i), off = words.filter(w => !begins(w, i, all))
    return off.length === 1 && all.some(n => n.tokens.some(t => nearly(off[0], t)))
  })
}

/** What a search finds: the titles that have its words; only when none has, the ones one typo away, which the screen says. */
export function findTitles(items: readonly LibraryItem[], query: string): { titles: LibraryItem[]; closest: boolean } {
  const titles = searchLibrary(items, query)
  if (titles.length > 0 || searchWords(query).length === 0) return { titles, closest: false }
  const near = closestTitles(items, query)
  return { titles: near, closest: near.length > 0 }
}
