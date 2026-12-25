#!/usr/bin/env node
/*
 * Verification — Media's one search (sucrase, no test framework):
 *   1. the filters over TMDB's results (searchFilters.ts);
 *   2. finding a title of the library by its words (librarySearch.ts);
 *   3. the words and the browser's history (mediaSearchRules.ts): whole visits played through the rules — kept in every
 *      view, on Back and after a reload, never two presses for one step, never a cleared word back;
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
  { id: 1, date: '2010-05-01', rating: 7.5, votes: 900, genres: [18] },
  { id: 2, date: '2022-01-01', rating: 8.2, votes: 10, genres: [28] },
  { id: 3, date: null, rating: 0, votes: 0, genres: [] },
  { id: 4, date: '1999-09-09', rating: 6.1, votes: 300, genres: [28, 18] },
]
const none = () => false
const ids = r => r.map(h => h.id)
eq(ids(applySearchFilters(hits, NO_SEARCH_FILTERS, none)), [1, 2, 3, 4], 'no filters keep TMDB order')
eq(ids(applySearchFilters(hits, { ...NO_SEARCH_FILTERS, genre: 18 }, none)), [1, 4], 'genre')
eq(ids(applySearchFilters(hits, { ...NO_SEARCH_FILTERS, fromYear: 2000 }, none)), [1, 2], 'from year drops undated')
eq(ids(applySearchFilters(hits, { ...NO_SEARCH_FILTERS, minRating: 7 }, none)), [1], 'score needs enough votes')
eq(ids(applySearchFilters(hits, { ...NO_SEARCH_FILTERS, notInLibrary: true }, id => id === 1)), [2, 3, 4], 'not in library')
eq(ids(applySearchFilters(hits, { ...NO_SEARCH_FILTERS, sort: 'newest' }, none)), [2, 1, 4, 3], 'newest, undated last')
eq(ids(applySearchFilters(hits, { ...NO_SEARCH_FILTERS, sort: 'oldest' }, none)), [4, 1, 2, 3], 'oldest, undated last')
eq(ids(applySearchFilters(hits, { ...NO_SEARCH_FILTERS, sort: 'rating' }, none)), [2, 1, 4, 3], 'rating')
eq(searchFilterCount({ ...NO_SEARCH_FILTERS, sort: 'newest' }), 0, 'sort is not a filter')
eq(searchFilterCount({ genre: 1, fromYear: 2000, minRating: 7, notInLibrary: true, sort: 'relevance' }), 4, 'count')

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
/** A visit: the browser's entries and the page's live search, moved as useMediaSearchSession moves them. */
function visit(before = 1) {
  const entries = Array.from({ length: before }, () => ({ page: 'other' })).concat({ page: 'media', view: 'overview', words: '', type: 'movie', start: false })
  let at = entries.length - 1, live, presses = 0
  const entry = () => { const e = entries[at]; return { words: e.words, type: e.type, start: e.start, at } }
  const open = () => { live = H.openedOn(entry()) }
  const write = () => { const e = entries[at]; e.words = live.words.trim(); e.type = live.type } // the settled replace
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
    see: () => (entries[at].page !== 'media' ? 'elsewhere' : `${entries[at].view}:${live.words}${live.type === 'tv' ? ' tv' : ''}`), address: () => entries[at].words, size: () => entries.length,
    type: w => { if (entries[at].view === 'overview' && !live.words.trim() && w.trim()) { push({ view: 'overview', words: w[0], type: live.type, start: true }); live = { ...live, startedAt: at } } live = { ...live, words: w }; write(); return v },
    // Without words there is no ✕ to press.
    clear: () => { if (!live.words.trim()) return v; live = { ...live, words: '', startedAt: null, left: false }; if (entries[at].view === 'overview' && entries[at].start) { entries[at].dead = true; at--; land(true) } else write(); return v },
    go: view => { push({ view, words: live.words.trim(), type: live.type, start: false }); return v }, tv: () => { live = { ...live, type: 'tv' }; write(); return v },
    back: () => { presses++; step(-1); return v }, forward: () => { step(1); return v }, reload: () => { open(); return v }, leave: () => { push({ page: 'other' }); return v },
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
const q = s => new URLSearchParams(s)
eq(H.withSearch(q('view=library&genre=Drama'), ' dune ', 'tv').toString(), 'view=library&genre=Drama&q=dune&kind=tv', 'the address names the words and the type, the rest stays')
eq(H.withSearch(q('q=dune&kind=tv&view=lists'), '', 'movie').toString(), 'view=lists', '…and nothing when there is nothing')
eq([H.typeOf(q('kind=tv')), H.typeOf(q('kind=bogus')), H.typeOf(q('type=tv'))], ['tv', 'movie', 'movie'], 'a type it doesn\'t know is films; `type` is a push\'s')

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
yes(/\.filter\(h => !inRow\.has\(h\.id\)\)/.test(read('src/features/media/components/MediaSearchResults.tsx')) && /Nothing else found/.test(read('src/features/media/components/MediaSearchResults.tsx')), 'a title of the row of your own stands once')
yes(['src/features/media/pages/MediaPage.tsx', 'src/features/media/components/LibraryBar.tsx'].every(f => (read(f).match(/<MediaTypeSwitch\b/g) ?? []).length === 1), 'one switch for Movies | TV')
yes(/<InYourLibrary\b/.test(read('src/features/media/components/MediaSearchResults.tsx')) && /onEverywhere/.test(view) && /findTitles\(sorted, now\.words\)/.test(view) && /findTitles\(/.test(read('src/features/media/hooks/useInYourLibrary.ts')) && /'Closest match · '/.test(view), 'each view leads to the other; a typo is forgiven only when no title at all has the words, and said')
yes(/getQueryData<InfiniteData<\{ total: number \}>>/.test(tmdb) && !/useSearchTitles/.test(view), 'the library asks TMDB nothing: its count shows only when it is known')
yes(/dated \|\| words\.results\.some\(r => \('title' in r \? r\.title : r\.name\)\.includes\(String\(dated\.year\)\)\)/.test(tmdb.replace('!dated', 'dated')) && /primary_release_year: String\(year\)/.test(read('src/features/media/api/tmdbApi.ts')) && /first_air_date_year: String\(year\)/.test(read('src/features/media/api/tmdbApi.ts')), 'a year goes to TMDB\'s own parameter only when no title found has it')
console.log(`verify-media-search: ${n} assertions passed`)
