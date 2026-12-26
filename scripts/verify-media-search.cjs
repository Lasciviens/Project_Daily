#!/usr/bin/env node
/*
 * Verification — Media's one search (sucrase, no test framework):
 *   1. the filters over TMDB's results (searchFilters.ts), and All: films and shows as one list, step by step, best match
 *      first (bothLists.ts, which Discover uses too: verify-media-lists), and the switch's words (typePick.ts);
 *   2. finding a title of the library by its words (librarySearch.ts);
 *   3. the words and the browser's history (mediaSearchRules.ts): whole visits played through the rules — kept in every
 *      view, on Back and after a reload, never two presses for one step, never a cleared word back; and what the switch
 *      opens on: the address, else what was last picked on this device, else films;
 *   4. a year among the words, the last searches, and that the page writes no address per letter.
 */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const fs = require('node:fs')
const path = require('node:path')
const { applySearchFilters, searchFilterCount, NO_SEARCH_FILTERS } = require('../src/features/media/searchFilters.ts')
let n = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, a, b); process.exit(1) } n++ }
const hits = [
  { id: 1, date: '2010-05-01', rating: 7.5, votes: 900, genres: ['Drama'] },
  { id: 2, date: '2022-01-01', rating: 8.2, votes: 10, genres: ['Action'] },
  { id: 3, date: null, rating: 0, votes: 0, genres: [] },
  { id: 4, date: '1999-09-09', rating: 6.1, votes: 300, genres: ['Action', 'Drama'] },
]
const none = () => false
const ids = r => r.map(h => h.id)
eq(ids(applySearchFilters(hits, NO_SEARCH_FILTERS, none)), [1, 2, 3, 4], 'no filters keep TMDB order')
eq(ids(applySearchFilters(hits, { ...NO_SEARCH_FILTERS, genre: 'Drama' }, none)), [1, 4], 'genre')
eq(ids(applySearchFilters(hits, { ...NO_SEARCH_FILTERS, fromYear: 2000 }, none)), [1, 2], 'from year drops undated')
eq(ids(applySearchFilters(hits, { ...NO_SEARCH_FILTERS, minRating: 7 }, none)), [1], 'score needs enough votes')
eq(ids(applySearchFilters(hits, { ...NO_SEARCH_FILTERS, notInLibrary: true }, h => h.id === 1)), [2, 3, 4], 'not in library')
eq(ids(applySearchFilters(hits, { ...NO_SEARCH_FILTERS, sort: 'newest' }, none)), [2, 1, 4, 3], 'newest, undated last')
eq(ids(applySearchFilters(hits, { ...NO_SEARCH_FILTERS, sort: 'oldest' }, none)), [4, 1, 2, 3], 'oldest, undated last')
eq(ids(applySearchFilters(hits, { ...NO_SEARCH_FILTERS, sort: 'rating' }, none)), [2, 1, 4, 3], 'rating')
eq(searchFilterCount({ ...NO_SEARCH_FILTERS, sort: 'newest' }), 0, 'sort is not a filter')
eq(searchFilterCount({ genre: 'Drama', fromYear: 2000, minRating: 7, notInLibrary: true, sort: 'relevance' }), 4, 'count')

// All: two lists TMDB answers apart.
const T = require('../src/features/media/typePick.ts'), B = require('../src/features/media/bothLists.ts')
eq([T.TYPE_PICKS.map(p => T.TYPE_NAME[p]), T.typesOf('all'), T.typesOf('tv'), T.typesOf('movie')], [['All', 'Shows', 'Movies'], ['movie', 'tv'], ['tv'], ['movie']], 'the three choices, in the owner\'s order; All is both')
eq(['all', 'tv', 'movie', 'person', '', null, undefined, {}, '__proto__'].map(T.pickFrom), ['all', 'tv', 'movie', null, null, null, null, null, null], 'a pick from an address or this device: one of the three, or none')
eq([T.foundCounts({ movie: 1312, tv: 40 }), T.foundCounts({ movie: 5, tv: '…' }), T.foundCounts({ movie: '!', tv: 4 })], [{ all: '1\u00a0352', tv: '40', movie: '1\u00a0312' }, { all: '…', tv: '…', movie: '5' }, { all: '!', tv: '4', movie: '!' }], 'All counts both, once both are known')
eq([T.kindMark('tv', true), T.kindMark('tv', false), T.kindMark('movie', true)], ['TV', null, null], 'a show says so among films, only there')
const pg = (...ids) => ({ results: ids.map(id => ({ id })) }), at = rows => rows.map(r => `${r.type[0]}${r.id}`)
const both = (films, shows, steps, merge) => at(B.joined([B.rowsOf('movie', films), B.rowsOf('tv', shows)], steps, merge))
eq(at(B.rowsOf('movie', [pg(1, 2), pg(2, 3)])), ['m1', 'm2', 'm3'], 'a title on two pages stands once')
eq(both([pg(1, 2, 3)], [pg(1, 9)], 1, B.inTurns), ['m1', 't1', 'm2', 't9', 'm3'], 'in turns; a film and a show with the same number are two titles')
eq(both([pg(1, 2), pg(3)], [pg(7)], 2, B.inTurns), ['m1', 't7', 'm2', 'm3'], 'a later step comes after, whatever it brings')
eq(both([pg(1, 2), pg(3)], [pg(7)], 1, B.inTurns), ['m1', 't7', 'm2'], '…and waits until both have answered it')
eq([[{ pages: 1, more: true }, { pages: 1, more: true }], [{ pages: 2, more: true }, { pages: 1, more: true }], [{ pages: 3, more: true }, { pages: 1, more: false }], [{ pages: 2, more: false }, { pages: 1, more: false }], [{ pages: 1, more: true }], []].map(B.wholeSteps), [1, 1, 3, 2, 1, 0], 'the steps both have: one still on its way holds back, one at its end doesn\'t')
{
  const hit = (title, votes, year = 2000) => ({ title, votes, year }), names = parts => B.bestFirst('dune')(parts).map(h => h.title)
  const films = [hit('Dune', 12000), hit('Dune: Part Two', 6000), hit('Jodorowsky\'s Dune', 500), hit('Dune Drifter', 40)], shows = [hit('Dune: Prophecy', 900), hit('Frank Herbert\'s Dune', 300), hit('Arrakis', 9000)]
  eq(names([films, shows]), ['Dune', 'Dune: Part Two', 'Dune: Prophecy', 'Jodorowsky\'s Dune', 'Dune Drifter', 'Frank Herbert\'s Dune', 'Arrakis'], 'the better fit first, then the more votes, each type in TMDB\'s own order; a name without the words last')
  eq([names([films, []]), names([[], shows])], [films, shows].map(l => l.map(h => h.title)), 'one alone stays as TMDB gave it')
  const kept = l => names([films, shows]).filter(t => l.some(h => h.title === t)); eq([kept(films), kept(shows)], [films, shows].map(l => l.map(h => h.title)), '…and so does each of the two')
}
{ // Two reads as one: what is shown while one waits or fails, and what a press asks.
  const calls = [], read = (type, o = {}) => ({ type, read: { data: { pages: [pg(1)] }, error: null, isLoading: false, isError: false, isFetching: false, isPlaceholderData: false, hasNextPage: true, isFetchingNextPage: false, isFetchNextPageError: false, fetchNextPage: () => calls.push(`${type} next`), refetch: () => calls.push(`${type} again`), ...o } })
  const took = f => { calls.length = 0; f(); return [...calls] }, down = { data: undefined, isError: true, error: 'x', hasNextPage: false }
  eq(took(B.asOne([read('movie'), read('tv')]).fetchMore), ['movie next', 'tv next'], 'Show more goes on for both')
  eq(took(B.asOne([read('movie', { hasNextPage: false }), read('tv')]).fetchMore), ['tv next'], '…for the one that has more')
  eq(took(B.asOne([read('movie', { data: { pages: [pg(1), pg(2)] } }), read('tv')]).fetchMore), ['tv next'], '…and never past a step the other still owes')
  eq(took(B.asOne([read('movie')]).fetchMore), ['movie next'], 'one type asks one list')
  const half = B.asOne([read('movie'), read('tv', down)]); eq([half.isError, half.missing, half.steps, took(half.retry)], [false, ['tv'], 1, ['tv again']], 'one that failed is named; the other\'s titles are there')
  const late = B.asOne([read('movie', { data: { pages: [pg(1), pg(2)] } }), read('tv', { isError: true, isFetchNextPageError: true })]); eq([late.missing, late.steps, took(late.retry)], [['tv'], 2, ['tv next']], '…one that failed on a later step holds nothing back, and is asked for that step')
  const none = B.asOne([read('movie', down), read('tv', down)]); eq([none.isError, none.missing, none.error], [true, [], 'x'], 'both failed: an error')
  eq([B.asOne([read('movie', { isLoading: true, data: undefined }), read('tv')]).isLoading, B.asOne([]).steps, B.asOne([]).isError], [true, 0, false], 'both are waited for, so no cover moves when the slower one lands')
}

// ── 2. The library's search ─────────────────────────────────────────────────
const L = require('../src/features/media/librarySearch.ts')
let made = 0
const t = (title, year = 2000, originalTitle = title) => ({ mediaType: 'movie', tmdbId: ++made, title, originalTitle, year, genres: [] })
const shelf = [t('The Lord of the Rings: The Two Towers', 2002), t('Spider-Man: No Way Home', 2021), t('Dune', 1984), t('Dune', 2021), t('Lighthouse', 2019), t('House of Wax', 1953), t('The House', 2022),
  t('Fast & Furious', 2009), t('Amélie', 2001, 'Le Fabuleux Destin d\'Amélie Poulain'), t('Your Name.', 2016, 'Kimi no Na wa.'), t('Ocean\'s Eleven', 2001), t('1917', 2019), t('Sult', 1966), t('Børning', 2014), t('WALL·E', 2008),
  t('M*A*S*H', 1970), t('Interstellar', 2014), t('It', 2017), t('The Italian Job', 1969), t('Blade Runner 2049', 2017), t('Kış Uykusu', 2014, 'Kış Uykusu'), t('The The', 2011), t('Ærlig talt', 1999)]
const find = (q, from = shelf) => L.searchLibrary(from, q).map(i => i.title)
eq(find('towers lord'), ['The Lord of the Rings: The Two Towers'], 'words in any order')
eq(find('lord rin'), ['The Lord of the Rings: The Two Towers'], 'the beginning of a word is enough')
eq(find('lord of th'), ['The Lord of the Rings: The Two Towers'], '…also while "the" is being typed')
eq([find('lord of the rings'), find('Lord Of Rings, A')], [['The Lord of the Rings: The Two Towers'], ['The Lord of the Rings: The Two Towers']], 'the / a / an, capitals and punctuation don\'t matter')
eq([find('spiderman'), find('spider man'), find('Spider-Man')].map(x => x[0]), ['Spider-Man: No Way Home', 'Spider-Man: No Way Home', 'Spider-Man: No Way Home'], 'a hyphen or none')
eq([find('walle'), find('wall-e'), find('mash')], [['WALL·E'], ['WALL·E'], ['M*A*S*H']], 'dots and stars too')
eq([find('amelie'), find('borning'), find('BØRNING'), find('kis uykusu'), find('aerlig')], [['Amélie'], ['Børning'], ['Børning'], ['Kış Uykusu'], ['Ærlig talt']], 'accents, ø, æ and the dotless ı')
eq([find('fast and furious'), find('fast & furious'), find('fast furious')], [['Fast & Furious'], ['Fast & Furious'], ['Fast & Furious']], '& is and')
eq([find('oceans'), find('ocean’s eleven')], [['Ocean\'s Eleven'], ['Ocean\'s Eleven']], 'an apostrophe of any shape')
eq([find('kimi no na'), find('fabuleux destin')], [['Your Name.'], ['Amélie']], 'the original title counts')
eq(L.searchLibrary(shelf, 'dune 2021').map(i => i.year), [2021], 'a year among the words is the release year')
eq(L.searchLibrary(shelf, '2021').map(i => i.title), ['Spider-Man: No Way Home', 'Dune'], 'and alone it is every title of that year')
eq([find('1917'), find('blade runner 2049')], [['1917'], ['Blade Runner 2049']], '…unless it is the title')
eq(find('house'), ['The House', 'House of Wax', 'Lighthouse'], 'best first: the title itself, one that begins with it, then one that has it somewhere')
eq(find('it'), ['It', 'The Italian Job'], 'the very title before a longer one')
eq(find('hou', [...shelf].reverse()).slice(0, 2), ['The House', 'House of Wax'], 'equally good ones keep the chosen order')
eq([find(''), find('  ')].map(x => x.length), [shelf.length, shelf.length], 'no words: the whole list as it is')
eq([find('the'), find('zebra')], [['The The', 'The Lord of the Rings: The Two Towers', 'The House', 'The Italian Job'], []], 'only an article is a word like any other; nothing is nothing')
eq(L.searchWords('!!!'), [], 'signs alone are no words')
const near = q => L.closestTitles(shelf, q).map(i => i.title)
eq([near('interstelar'), near('intrestellar'), near('imterstellar'), near('interstelllar'), near('intersetl')], Array(5).fill(['Interstellar']), 'one typo: a letter missing, two swapped, one wrong, one too many — also half-way through the word')
eq([near('lord rigns'), near('lrod rigns')], [['The Lord of the Rings: The Two Towers'], []], 'one, not two')
eq([near('dun'), near('2012'), near('dumb'), near('intes')], [[], [], [], []], 'no guess for a short word, a year, a word two letters away, or the beginning of a long one from a few letters')
eq([L.findTitles(shelf, 'dune'), L.findTitles(shelf, 'dine'), L.findTitles(shelf, 'zzzz'), L.findTitles(shelf, '')].map(f => [f.titles.length, f.closest]), [[2, false], [2, true], [0, false], [shelf.length, false]], 'the titles that have the words; only when none has, the closest, and it says so')
eq([['abcd', 'abcd', true], ['abcd', 'abdc', true], ['abcd', 'abc', true], ['abc', 'abcd', true], ['abcd', 'axcy', false], ['abcd', 'ab', false]].map(([a, b, want]) => (a === b ? true : L.oneOff(a, b)) === want), Array(6).fill(true), 'one edit apart')

// ── 3. The words and the history ────────────────────────────────────────────
const H = { ...require('../src/features/media/mediaSearchRules.ts'), ...require('../src/features/media/searchYear.ts') }
/** A visit: the browser's entries and the page's live search, moved as useMediaSearchSession moves them. `last`: what this device was last set to. */
function visit(before = 1, last = null) {
  const entries = Array.from({ length: before }, () => ({ page: 'other' })).concat({ page: 'media', view: 'overview', words: '', type: null, start: false })
  let at = entries.length - 1, live, presses = 0
  const entry = () => { const e = entries[at]; return { words: e.words, type: e.type, start: e.start, at } }
  const open = () => { live = H.openedOn(entry(), last) }
  /** The type an address names, as withSearch writes it. */
  const named = (view, words) => H.typeOf(H.withSearch(new URLSearchParams(view === 'overview' ? '' : `view=${view}`), { ...live, words }))
  const write = () => { const e = entries[at]; e.words = live.words.trim(); e.type = named(e.view, live.words) } // the settled replace
  const push = e => { entries.length = at + 1; entries.push({ page: 'media', ...e }); at++ }
  const land = back => {
    const e = entries[at]
    if (e.page !== 'media') return
    const next = H.landedOn(live, entry(), back); live = next.search
    if (next.passOver) { e.dead = true; at--; land(true) } else write()
  }
  const step = by => { const from = at; do at += by; while (entries[at]?.dead); if (!entries[at]) at = from; else { const was = entries[from].page; if (was !== 'media' && entries[at].page === 'media') open(); else if (entries[at].page === 'media') land(by < 0) } }
  open()
  const v = {
    see: () => (entries[at].page !== 'media' ? 'elsewhere' : `${entries[at].view}:${live.words}${live.type === 'movie' ? '' : ` ${live.type}`}`), address: () => entries[at].words, size: () => entries.length,
    type: w => { if (entries[at].view === 'overview' && !live.words.trim() && w.trim()) { push({ view: 'overview', words: w[0], type: named('overview', w), start: true }); live = { ...live, startedAt: at } } live = { ...live, words: w }; write(); return v },
    // Without words there is no ✕ to press.
    clear: () => { if (!live.words.trim()) return v; live = { ...live, words: '', startedAt: null, left: false }; if (entries[at].view === 'overview' && entries[at].start) { entries[at].dead = true; at--; land(true) } else write(); return v },
    go: view => { push({ view, words: live.words.trim(), type: named(view, live.words), start: false }); return v }, pick: type => { last = type; live = { ...live, type, named: true }; write(); return v }, tv: () => v.pick('tv'),
    back: () => { presses++; step(-1); return v }, forward: () => { step(1); return v }, reload: () => { open(); return v }, leave: () => { push({ page: 'other' }); return v },
    /** Media opened again from the menu, or by a link into it. */
    menu: () => { push({ view: 'overview', words: '', type: null, start: false }); open(); write(); return v }, link: type => { push({ view: 'library', words: '', type, start: false }); open(); write(); return v },
  }
  return v
}
const walk = (v, ...steps) => steps.map(s => { const [what, arg] = Array.isArray(s) ? s : [s]; v[what](arg); return v.see() })
eq(walk(visit(), ['type', 'dune'], ['go', 'library'], ['go', 'lists'], ['go', 'library'], ['go', 'overview'], ['go', 'stats'], ['go', 'overview']),
  ['overview:dune', 'library:dune', 'lists:dune', 'library:dune', 'overview:dune', 'stats:dune', 'overview:dune'], 'the same words in every view')
eq(walk(visit(), ['type', 'dune'], ['go', 'library'], ['go', 'lists'], ['go', 'library'], 'back', 'back', 'back', 'back', 'back'),
  ['overview:dune', 'library:dune', 'lists:dune', 'library:dune', 'lists:dune', 'library:dune', 'overview:dune', 'overview:', 'elsewhere'], 'Back takes each step once: the views, then the search, then the page')
eq(walk(visit(), ['go', 'library'], ['type', 'dune'], ['go', 'overview'], 'back', 'back', 'back'),
  ['library:', 'library:dune', 'overview:dune', 'library:dune', 'overview:dune', 'elsewhere'], 'begun in the library: kept on Back to the overview, and no entry of its own')
eq(walk(visit(), ['type', 'dune'], ['go', 'library'], ['type', 'dune part'], 'back', 'back'), ['overview:dune', 'library:dune', 'library:dune part', 'overview:dune part', 'overview:'], 'changed in one view, changed in all')
// ✕ in each place: gone everywhere, and no press of Back is spent on a screen that looks the same.
eq(walk(visit(), ['type', 'dune'], 'clear', 'back'), ['overview:dune', 'overview:', 'elsewhere'], '✕ on the results takes the search\'s entry away')
eq(walk(visit(), ['type', 'dune'], 'clear', 'forward'), ['overview:dune', 'overview:', 'overview:'], 'and Forward does not bring it back')
eq(walk(visit(), ['type', 'dune'], ['go', 'library'], 'clear', 'back', 'back'), ['overview:dune', 'library:dune', 'library:', 'overview:', 'elsewhere'], '✕ in the library: Back is the plain overview, once')
eq(walk(visit(), ['type', 'dune'], ['go', 'library'], 'clear', 'back', 'forward'), ['overview:dune', 'library:dune', 'library:', 'overview:', 'library:'], 'the entry passed over stays passed over')
eq(walk(visit(), ['type', 'dune'], ['go', 'library'], ['go', 'lists'], ['go', 'overview'], 'clear', 'back', 'back', 'back', 'back'),
  ['overview:dune', 'library:dune', 'lists:dune', 'overview:dune', 'overview:', 'lists:', 'library:', 'overview:', 'elsewhere'], '✕ on the overview reached from another view')
eq(walk(visit(), ['type', 'dune'], ['go', 'library'], 'back', 'clear', 'forward'), ['overview:dune', 'library:dune', 'overview:dune', 'overview:', 'library:'], 'cleared words don\'t come back by Forward from another view\'s address either')
eq(walk(visit(), ['type', 'dune'], ['go', 'library'], 'clear', ['type', 'alien'], 'back', 'back'), ['overview:dune', 'library:dune', 'library:', 'library:alien', 'overview:alien', 'overview:'], 'a new search after it is the one that is kept')
eq(walk(visit(), ['type', 'dune'], 'back', 'forward', 'back', 'back'), ['overview:dune', 'overview:', 'overview:dune', 'overview:', 'elsewhere'], 'left by Back, Forward opens it again')
// A reload and another page: the address brings them back.
eq(walk(visit(), ['type', 'dune'], 'tv', 'reload', ['go', 'library'], 'reload', ['go', 'lists'], 'reload', ['go', 'overview'], 'back', 'back', 'back', 'back', 'back'),
  ['overview:dune', 'overview:dune tv', 'overview:dune tv', 'library:dune tv', 'library:dune tv', 'lists:dune tv', 'lists:dune tv', 'overview:dune tv', 'lists:dune tv', 'library:dune tv', 'overview:dune tv', 'overview: tv', 'elsewhere'], 'a reload in any view keeps the words and TV')
eq(walk(visit(), ['type', 'dune'], ['go', 'library'], 'leave', 'back', 'back', 'back'), ['overview:dune', 'library:dune', 'elsewhere', 'library:dune', 'overview:dune', 'overview:'], 'Back from another page')
eq(walk(visit(), ['type', 'dune'], ['go', 'library'], 'clear', 'reload', 'back', 'back'), ['overview:dune', 'library:dune', 'library:', 'library:', 'overview:', 'elsewhere'], 'cleared, reloaded, Back: still cleared')
{ // Every visit of six steps: no word that was cleared shows again before it is typed again, and no Back shows the same screen twice.
  const kinds = [['type', 'dune'], ['go', 'library'], ['go', 'overview'], ['go', 'lists'], 'clear', 'back', 'forward', 'reload']; let visits = 0, bad = null
  const play = steps => { const v = visit(2); let cleared = false, seen = v.see(); for (const s of steps) { const what = Array.isArray(s) ? s[0] : s; if (what === 'go' && seen === `${s[1]}:${seen.split(':')[1]}`) return; if (seen === 'elsewhere' && what !== 'back' && what !== 'forward') return
    const before = seen; v[what](s[1]); seen = v.see(); if (what === 'type') cleared = false; if (what === 'clear' && /dune/.test(before)) cleared = true
    if (cleared && what !== 'type' && /dune/.test(seen)) bad ??= ['cleared words came back', steps, seen]
    if (what === 'back' && before === seen && seen !== 'elsewhere') bad ??= ['a Back that changed nothing', steps, seen] } visits++ }
  const all = (steps, left) => { if (!left) return play(steps); for (const k of kinds) all([...steps, k], left - 1) }
  all([], 5)
  eq(bad, null, 'every visit of five steps'); if (visits < 5000) throw new Error(`too few visits: ${visits}`)
}
// The switch: what it opens on, and that Back shows what was there.
eq([visit().see(), visit(1, 'tv').see(), visit(1, 'all').see()], ['overview:', 'overview: tv', 'overview: all'], 'films, until something was picked on this device; then that')
eq(walk(visit(), ['pick', 'all'], ['go', 'library'], 'reload', 'leave', 'back', 'back', 'back'), ['overview: all', 'library: all', 'library: all', 'elsewhere', 'library: all', 'overview: all', 'elsewhere'], 'All in every view, after a reload and on Back')
eq(walk(visit(1, 'all'), ['go', 'library'], 'leave', 'menu', ['pick', 'movie'], 'back', 'back'), ['library: all', 'elsewhere', 'overview: all', 'overview:', 'elsewhere', 'library: all'], 'an entry shows what it showed, whatever was picked since')
eq(walk(visit(1, 'all'), ['link', 'tv'], 'leave', 'menu'), ['library: tv', 'elsewhere', 'overview: all'], 'an address that names a type wins, and is no pick')
eq(walk(visit(1, 'tv'), ['link', null]), ['library: tv'], 'an old address that names none opens on the last pick')
eq(walk(visit(), ['link', null]), ['library:'], '…and on films where nothing was ever picked, as it always did')
const q = s => new URLSearchParams(s), on = (words, type, named = true) => ({ words, type, named })
eq(H.withSearch(q('view=library&genre=Drama'), on(' dune ', 'tv')).toString(), 'view=library&genre=Drama&q=dune&kind=tv', 'the address names the words and the type, the rest stays')
eq(['movie', 'all'].map(t => H.withSearch(q('q=dune&kind=tv&view=lists'), on('', t)).toString()), ['view=lists&kind=movie', 'view=lists&kind=all'], '…each of the three by its name')
eq([['', false], ['view=library', false], ['kind=tv', false], ['', true]].map(([a, named]) => H.withSearch(q(a), on('', 'movie', named)).toString()), ['', 'view=library&kind=movie', '', 'kind=movie'], 'the plain page stays plain until something is picked; an address that says more names the type too')
eq(H.withSearch(q('tmdb=7&type=tv&notice=n1'), on('', 'all', false)).toString(), 'tmdb=7&type=tv&notice=n1', 'a push\'s own names are not the page\'s: nothing is written over them')
eq([H.typeOf(q('kind=tv')), H.typeOf(q('kind=all')), H.typeOf(q('kind=bogus')), H.typeOf(q('type=tv'))], ['tv', 'all', null, null], 'a type it doesn\'t know is none; `type` is a push\'s')

// ── 4. The year, the last searches, the page ────────────────────────────────
eq([H.yearInWords('dune 2021', 2026), H.yearInWords('Dune (2021)', 2026), H.yearInWords('2021', 2026), H.yearInWords('blade runner 2049', 2026), H.yearInWords('2001 a space odyssey', 2026), H.yearInWords('dune', 2026)],
  [{ words: 'dune', year: 2021 }, { words: 'Dune', year: 2021 }, null, null, null, null], 'a year at the end, beside other words, that a film can have')
// The page is signed in; a goodbye after sign-out finds no session.
let signedIn = true
const Module = require('node:module'), load = Module._load
Module._load = function (request, ...rest) { return /security\/storedSession$/.test(request) ? { storedSessionUserId: () => (signedIn ? 'u1' : null) } : load.call(this, request, ...rest) }
const store = new Map(); global.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) }
const R = require('../src/features/media/recentSearches.ts')
for (const w of ['dune', 'alien', 'heat', 'D', 'brazil', ' Dune  part ', 'fargo', 'ALIEN', '']) R.rememberSearch(w)
eq(R.readSearches(), ['ALIEN', 'fargo', 'Dune part', 'brazil', 'heat'], 'the last five, each once, the newest first; one letter is none')
let told = 0; const stop = R.watchSearches(() => told++); const undo = R.forgetSearch('Fargo'); stop(); R.forgetSearch('heat')
eq([R.readSearches(), told], [['ALIEN', 'Dune part', 'brazil'], 1], 'one can be taken off, and the box is told')
undo(); eq(R.readSearches(), ['ALIEN', 'Fargo', 'Dune part', 'brazil'], 'Undo puts it back where it was')
eq([['dune', 'train'], ['dune', 'dark'], ['interstelar', 'interstellar'], ['dune', 'dune part two'], ['lord of', 'lord'], ['heat', 'heathers']].map(([a, b]) => R.isAnother(a, b)), [true, true, false, false, false, false], 'replaced by another search, not typed on or corrected')
signedIn = false; store.delete(R.RECENT_SEARCHES_KEY); R.rememberSearch('the search on screen'); undo(); eq([...store.keys()], [], 'nothing is kept once signed out, not even the search that was on screen'); signedIn = true; Module._load = load
store.set(R.RECENT_SEARCHES_KEY, '{"forged":1}'); eq(R.readSearches(), [], 'a broken copy is none')
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const account = read('src/security/accountState.ts'), hook = read('src/features/media/hooks/useMediaSearchSession.ts'), page = read('src/features/media/pages/MediaPage.tsx'), view = read('src/features/media/components/LibraryView.tsx'), tmdb = read('src/features/media/hooks/useTMDB.ts')
const yes = (c, m) => eq(!!c, true, m)
yes(account.includes(`'${R.RECENT_SEARCHES_KEY}'`) && /localStorage\.removeItem\(MEDIA_SEARCHES_KEY\)/.test(account.slice(account.indexOf('export async function clearAccountState'))), 'sign-out clears the last searches')
yes(/useDebouncedValue\(words, 200\)/.test(hook) && /if \(seen\.passOver \|\| settled !== words\) return/.test(hook) && /state: START/.test(hook) && (hook.match(/setParams\(/g) ?? []).length === 3 && /toast\.undo\('Search removed'/.test(read('src/features/media/components/MediaSearch.tsx')), 'the address is written once typing settles; only the first letter on the overview pushes')
yes(/replace: true, state: at\.state/.test(hook), 'a replace carries the entry\'s own state on, so the search\'s entry stays known')
yes((page.match(/<MediaSearch\b/g) ?? []).length === 1 && /<MediaSearch\b/.test(read('src/features/media/components/LibraryBar.tsx')) && /<ListSearch\b/.test(read('src/features/media/components/MediaSearch.tsx')) && /words=\{search\.text\}/.test(page) && !/useState\(''\)/.test(view), 'one box, on the shared field ("/" and the phone\'s Search), with the page\'s words in both places')
yes(/\.filter\(h => !inRow\.has\(libraryKey\(h\.type, h\.id\)\)\)/.test(read('src/features/media/components/MediaSearchResults.tsx')) && /Nothing else found/.test(read('src/features/media/components/MediaSearchResults.tsx')), 'a title of the row of your own stands once')
yes(['src/features/media/pages/MediaPage.tsx', 'src/features/media/components/LibraryBar.tsx'].every(f => (read(f).match(/<MediaTypeSwitch\b/g) ?? []).length === 1), 'one switch for All | Shows | Movies')
yes(/<InYourLibrary\b/.test(read('src/features/media/components/MediaSearchResults.tsx')) && /onEverywhere/.test(view) && /findTitles\(sorted, now\.words\)/.test(view) && /findTitles\(/.test(read('src/features/media/hooks/useInYourLibrary.ts')) && /'Closest match · '/.test(view), 'each view leads to the other; a typo is forgiven only when no title at all has the words, and said')
yes(/getQueryData<InfiniteData<\{ total: number \}>>/.test(tmdb) && !/useSearchTitles/.test(view), 'the library asks TMDB nothing: its count shows only when it is known')
yes(/dated \|\| words\.results\.some\(r => \('title' in r \? r\.title : r\.name\)\.includes\(String\(dated\.year\)\)\)/.test(tmdb.replace('!dated', 'dated')) && /primary_release_year: String\(year\)/.test(read('src/features/media/api/tmdbApi.ts')) && /first_air_date_year: String\(year\)/.test(read('src/features/media/api/tmdbApi.ts')), 'a year goes to TMDB\'s own parameter only when no title found has it')
const swap = read('src/features/media/components/MediaTypeSwitch.tsx'), results = read('src/features/media/components/MediaSearchResults.tsx'), hitsHook = read('src/features/media/hooks/useSearchHits.ts')
yes(/<SegmentedControl<TypePick>/.test(swap) && /tip: counts \? `\$\{TIP\[t\]\} · \$\{counts\[t\]\}` : TIP\[t\]/.test(swap) && /t !== value \? PICTURE\[t\]/.test(swap) && /<MediaTypeSwitch\b/.test(read('src/features/media/components/PersonPage.tsx')), 'the switch is the shared glass one in all three places: an icon alone has its whole name, and its count, as tip and accessible name')
yes(/const setType = \(t: TypePick\) => \{ useMediaPrefs\.getState\(\)\.setType\(t\)/.test(hook) && (hook.match(/setType\(t\)/g) ?? []).length === 1 && !/useMediaPrefs\.getState\(\)\.setType/.test(read('src/features/media/components/PersonPage.tsx')), 'only a pick on the page is remembered on this device')
yes(/movie: useSearchTitles\('movie', query\), tv: useSearchTitles\('tv', query\)/.test(hitsHook) && /useSearchTitles\('movie', searching/.test(page) && /useSearchTitles\('tv', searching/.test(page), 'both types were always asked, for their counts: All asks TMDB nothing more')
yes(/const sequence = unique\.map\(h => \(\{ tmdbId: h\.id, mediaType: h\.type \}\)\)/.test(results) && /onOpenDetail\(h\.id, h\.type, sequence\)/.test(results), 'previous and next go through the same mixed list')
console.log(`verify-media-search: ${n} assertions passed`)
