#!/usr/bin/env node
/*
 * Verification — the Media library via sucrase:
 *   1. the model (libraryModel.ts): Coming soon vs Wishlist by date, bucket counts, every order, and the default order per
 *      status (the search is verify-media-search);
 *   2. the filters (libraryFilters.ts, libraryFilterGroups.ts): each kind alone and together, the counts, a pick the
 *      open type has nothing of, what the sheet offers, and films and shows together (All);
 *   3. where to watch (watchServices.ts, api/titleStateApi.ts): the stored names, the owner's services among them, and a
 *      title nobody has checked yet — counted, never taken for one that streams nowhere;
 *   4. the address (libraryPlace.ts): it round-trips, forged values do nothing, and leaving the library takes it all out;
 *   5. the page: only the rows around the screen are in it, one component draws a status, and no poster is ever an address.
 */
require('sucrase/register')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const M = require('../src/features/media/libraryModel')
const { libraryItems, bucketCounts, defaultSortFor } = M
const F = require('../src/features/media/libraryFilters')
const { filterGroups } = require('../src/features/media/libraryFilterGroups')
const P = require('../src/features/media/libraryPlace')
const W = require('../src/features/media/watchServices')
const { searchLibrary } = require('../src/features/media/librarySearch')
/** What the page does with a status, a search and an order. */
const filterLibrary = (items, bucket, query, sort) => M.inBucket(searchLibrary(M.sortLibrary(items, sort), query), bucket)

let n = 0
const yes = (c, m) => { assert.ok(c, m); n++ }
const ok = (a, e, m) => { assert.deepStrictEqual(a, e, m); n++ }
const TODAY = '2026-09-30'
const mv = (id, status, date, extra = {}) => ({
  status, rating: null, created_at: `2026-01-${String(id).padStart(2, '0')}T00:00:00Z`, repeat_count: 0,
  movie: { tmdb_id: id, title: `Movie ${id}`, release_date: date, poster_path: null }, ...extra,
})
const movies = [
  mv(1, 'wishlist', '2026-12-15'),
  mv(2, 'wishlist', '2020-01-01'),
  mv(3, 'upcoming', '2019-05-05'),
  mv(4, 'completed', '2015-01-01', { rating: 9 }),
  mv(5, 'completed', null, { rating: 6, movie: { tmdb_id: 5, title: 'Ångström', release_date: null, poster_path: null } }),
  mv(6, 'watching', '2024-01-01'),
]
const items = libraryItems('movies', movies, [], TODAY)
const byId = id => items.find(i => i.tmdbId === id).bucket

ok(byId(1), 'coming', 'a future release on the wishlist is Coming soon')
ok(byId(2), 'wishlist', 'a released wishlist film stays Wishlist')
ok(byId(3), 'wishlist', 'a legacy upcoming status that has released falls into Wishlist')
ok(bucketCounts(items), { coming: 1, wishlist: 2, watching: 1, paused: 0, completed: 2, dropped: 0 }, 'counts per bucket')
ok(filterLibrary(items, 'completed', '', 'rating').map(i => i.tmdbId), [4, 5], 'rating sort, highest first')
ok(filterLibrary(items, 'all', 'angstrom', 'title').map(i => i.tmdbId), [5], 'search folds accents')
ok(filterLibrary(items, 'all', '', 'year').at(-1).tmdbId, 5, 'no release year sorts last')
ok(filterLibrary(items, 'all', '', 'added')[0].tmdbId, 6, 'recently added first')
const soon = libraryItems('movies', [mv(11, 'wishlist', '2027-03-01'), mv(12, 'wishlist', '2026-10-10'), mv(13, 'upcoming', '2026-12-24')], [], TODAY)
ok(filterLibrary(soon, 'coming', '', 'release').map(i => i.tmdbId), [12, 13, 11], 'release sort: nearest date first')
ok(filterLibrary(items, 'all', '', 'release').at(-1).tmdbId, 5, 'no release date sorts last')
ok(defaultSortFor('coming'), 'release', 'Coming soon opens sorted by release date')
ok(defaultSortFor('watching'), 'added', 'other statuses open newest added first')
ok(libraryItems('tv', [], [{ status: 'paused', rating: null, created_at: 'x', tv_series: { tmdb_id: 9, title: 'S', first_air_date: '2010-01-01', poster_path: null } }], TODAY)[0].bucket, 'paused', 'a paused show keeps its own bucket')

{
  // Length (shortest first) and last watched (latest first): what isn't known is last, titles break ties.
  const long = (id, runtime, watched_at) => mv(id, 'completed', '2010-01-01', { watched_at, movie: { tmdb_id: id, title: `Movie ${id}`, release_date: '2010-01-01', poster_path: null, runtime } })
  const l = libraryItems('movies', [long(1, null, null), long(2, 140, '2026-02-01T20:00:00+00:00'), long(3, 88, null), long(4, 88, '2026-03-01T20:00:00+00:00')], [], TODAY)
  ok(filterLibrary(l, 'all', '', 'length').map(i => i.tmdbId), [3, 4, 2, 1], 'length sort: shortest first, an unknown length last')
  ok(filterLibrary(l, 'all', '', 'watched').map(i => i.tmdbId), [4, 2, 1, 3], 'last watched sort: latest first, an unknown day last')
  ok([M.SORTS_OF.movie.includes('watched'), M.SORTS_OF.tv.includes('watched')], [true, false], 'a show offers no "Last watched": the library read does not have it')
  ok(l.map(i => i.tmdbId), [1, 2, 3, 4], 'sorting leaves the list it was given alone')
}

// ── 2. The filters ──────────────────────────────────────────────────────────
const film = (id, over = {}, title = {}) => ({
  status: 'completed', rating: null, created_at: `2026-01-${String(id).padStart(2, '0')}T00:00:00Z`, movie_id: `m${id}`, is_favorite: false, watched_at: null,
  movie: { tmdb_id: id, title: `Film ${id}`, release_date: '2015-05-05', poster_path: null, runtime: 100, genres: [], rt_critics: null, metadata_json: { original_language: 'en' }, ...title }, ...over,
})
const g = (...names) => names.map((name, i) => ({ id: i + 1, name }))
const films = libraryItems('movies', [
  film(1, { rating: 10, is_favorite: true }, { genres: g('Drama', 'Crime'), rt_critics: 91, runtime: 89 }),
  film(2, { rating: 8 }, { genres: g('Drama'), rt_critics: 80, runtime: 90, release_date: '2019-12-31' }),
  film(3, { rating: 6 }, { genres: g('Comedy'), rt_critics: 60, runtime: 120, release_date: '2020-01-01', metadata_json: { original_language: 'no' } }),
  film(4, {}, { genres: g('Comedy', 'Drama'), rt_critics: 59, runtime: 121, release_date: '1999-01-01', metadata_json: { original_language: 'no' } }),
  film(5, { status: 'wishlist' }, { release_date: null, runtime: null, metadata_json: null }),
], [], TODAY, new Set(['m2']))
const show = (id, over = {}, title = {}) => ({
  status: 'watching', rating: null, created_at: `2026-01-${String(id).padStart(2, '0')}T00:00:00Z`, is_favorite: false,
  tv_series: { tmdb_id: id, title: `Show ${id}`, first_air_date: '2015-05-05', poster_path: null, episode_run_time: 45, genres: g('Sci-Fi & Fantasy'), rt_critics: null, metadata_json: { original_language: 'ja' }, ...title }, ...over,
})
const shows = libraryItems('tv', [], [show(1), show(2, {}, { episode_run_time: 22 }), show(3, {}, { episode_run_time: 51 })], TODAY)
const pick = over => ({ ...P.NO_LIBRARY_FILTERS, ...over })
const left = (over, list = films) => F.applyFilters(list, pick(over)).map(i => i.tmdbId)
ok(left({ genres: ['Drama'] }), [1, 2, 4], 'a genre')
ok(left({ genres: ['Drama', 'Comedy'] }), [1, 2, 3, 4], 'two of one kind widen it')
ok(left({ genres: ['Drama'], decades: ['2010s'] }), [1, 2], 'two kinds narrow each other')
ok([left({ decades: ['2010s'] }), left({ decades: ['2020s'] })], [[1, 2], [3]], 'a decade runs from its 0 to its 9')
ok([left({ own: ['9-10'] }), left({ own: ['7-8'] }), left({ own: ['1-6'] }), left({ own: ['none'] })], [[1], [2], [3], [4, 5]], 'your rating, and none')
ok([left({ rt: ['80'] }), left({ rt: ['60'] }), left({ rt: ['0'] })], [[1, 2], [3], [4]], 'Rotten Tomatoes: a title without a score is in none of them')
ok([left({ length: ['film-90'] }), left({ length: ['film-120'] }), left({ length: ['film-long'] })], [[1], [2, 3], [4]], 'a film\'s length at its edges; an unknown one is in none')
ok([left({ length: ['episode-30'] }, shows), left({ length: ['episode-50'] }, shows), left({ length: ['episode-long'] }, shows)], [[2], [1], [3]], 'a show\'s length is one episode\'s')
ok(left({ languages: ['no'] }), [3, 4], 'a language')
ok([left({ marks: ['favorite'] }), left({ marks: ['cinema'] }), left({ marks: ['favorite', 'cinema'] })], [[1], [2], [1, 2]], 'favorites, seen at a cinema, either')
ok(F.applyFilters(films, P.NO_LIBRARY_FILTERS), films, 'no pick is the whole list')
ok(F.toggleFilter(F.toggleFilter(P.NO_LIBRARY_FILTERS, 'genres', 'Drama'), 'genres', 'Drama'), P.NO_LIBRARY_FILTERS, 'a second tap takes a pick off')
ok(F.filterCount(pick({ genres: ['Drama', 'Crime'], own: ['none'] })), 3, 'every pick counts')
// Films and shows share the address: what the open type has nothing of is set aside, not applied.
ok(F.livePicks(shows, pick({ genres: ['Drama'], marks: ['cinema'], own: ['none'] })), pick({ own: ['none'] }), 'a film\'s picks a show can\'t have are set aside')
ok(F.livePicks(films, pick({ genres: ['Drama', 'Sci-Fi & Fantasy'], length: ['episode-30'] })), pick({ genres: ['Drama'] }), '…and a show\'s, for films')
ok(F.livePicks(films, pick({ watch: ['Netflix'] })), pick({ watch: ['Netflix'] }), 'a service stays picked until its read has answered')
{
  const of = (f, kind, list = films) => filterGroups(list, f).find(x => x.kind === kind).choices.map(c => `${c.label} ${c.count}`)
  ok(of(pick({}), 'genres'), ['Drama 3', 'Comedy 2', 'Crime 1'], 'a choice says how many titles it leaves, the biggest first')
  ok(of(pick({ decades: ['2020s'] }), 'genres'), ['Drama 0', 'Comedy 1', 'Crime 0'], 'beside the other kinds\' picks — and no chip moves or goes while others are ticked')
  ok(of(pick({ genres: ['Crime'] }), 'genres'), ['Drama 3', 'Comedy 2', 'Crime 1'], 'a kind\'s own picks don\'t narrow its counts')
  ok(of(pick({}), 'decades'), ['2020s 1', '2010s 2', '1990s 1'], 'the years run back')
  ok(of(pick({}), 'length'), ['< 90 min 1', '90–120 min 2', '> 2 h 1'], 'films have films\' lengths')
  ok(of(pick({}), 'length', shows), ['< 30 min 1', '30–50 min 1', '> 50 min 1'], 'shows have episodes\'')
  ok([of(pick({}), 'marks'), of(pick({}), 'marks', shows)], [['Favorites 1', 'Cinema 1'], []], 'nothing is offered that the type has none of')
  ok(of(pick({ genres: ['War'] }), 'genres').at(-1), 'War 0', 'a pick stays offered at 0, so it can be taken off')
  // Every count is what the pick then leaves.
  for (const base of [pick({}), pick({ genres: ['Drama'] }), pick({ own: ['none', '9-10'], languages: ['no'] })]) for (const group of filterGroups(films, base)) for (const c of group.choices) {
    ok(F.applyFilters(films, { ...base, [group.kind]: [c.value] }).length, c.count, `${group.label} · ${c.label}: the number is what it leaves`)
  }
}
{
  // All: films and shows in one list.
  const all = [...films, ...shows], ids = list => list.map(i => `${i.mediaType}:${i.tmdbId}`)
  ok([M.SORTS_OF.all.includes('watched'), M.SORTS_OF.all.includes('length')], [false, true], 'no "Last watched" among shows; the length stands: an episode or a film, what fits the evening')
  ok(M.sortLibrary(all, 'length').map(i => i.runtime).slice(0, 5), [22, 45, 51, 89, 90], 'shortest first across both')
  ok(ids(F.applyFilters(all, pick({ genres: ['Drama', 'Sci-Fi & Fantasy'] }))), ['movie:1', 'movie:2', 'movie:4', 'tv:1', 'tv:2', 'tv:3'], 'genres by their names, a film\'s and a show\'s side by side')
  ok(ids(F.applyFilters(all, pick({ length: ['film-90', 'episode-30'] }))), ['movie:1', 'tv:2'], 'a film\'s length and an episode\'s are each their own')
  const groups = filterGroups(all, pick({})).filter(x => x.kind === 'length')
  ok(groups.map(x => [x.label, x.choices.map(c => c.label)]), [['Movie length', ['< 90 min', '90–120 min', '> 2 h']], ['Episode length', ['< 30 min', '30–50 min', '> 50 min']]], '… under a heading of its own')
  ok([filterGroups(films, pick({})), filterGroups(shows, pick({}))].map(x => x.filter(k => k.kind === 'length').map(k => k.label)), [['Length'], ['Episode length']], '… and as before with one type')
  ok(new Set(filterGroups(all, pick({})).map(x => x.label)).size, filterGroups(all, pick({})).length, 'no two headings are the same')
  ok([F.chipLabel('length', 'film-90', true), F.chipLabel('length', 'episode-30', true), F.chipLabel('length', 'film-90')], ['Movie < 90 min', 'Episode < 30 min', '< 90 min'], 'over the covers the pick says whose length it is')
  ok(F.livePicks(all, pick({ marks: ['cinema'], length: ['episode-30'] })), pick({ marks: ['cinema'], length: ['episode-30'] }), 'a pick of either type counts')
  ok(P.sortOf({ ...P.WHOLE_LIBRARY, sort: { by: 'watched', status: 'all' } }, 'all'), 'added', '"Last watched" picked under Movies falls back on All, and is there again under Movies')
  ok(M.bucketCounts(all).watching, 3, 'a status counts both')
}
ok([F.chipLabel('own', '9-10'), F.chipLabel('own', 'none'), F.chipLabel('rt', '80'), F.chipLabel('languages', 'no'), F.chipLabel('watch', F.ON_MINE)], ['★ 9–10', 'Not rated', 'RT 80% +', 'Norwegian', 'My services'], 'a pick reads on its own over the covers')

// ── 3. Where to watch ───────────────────────────────────────────────────────
const row = (media_type, tmdb_id, providers) => ({ media_type, tmdb_id, providers })
const list = [{ provider_id: 8, provider_name: 'Netflix' }, { provider_id: 76, provider_name: 'Viaplay' }, { provider_id: 383, provider_name: 'TV 2 Play' }]
ok(W.namesOf([8, 383, 9999], list), ['Netflix', 'TV 2 Play'], 'the picked services by TMDB\'s names; an id TMDB no longer lists names nothing')
const ofFilms = W.servicesById([row('movie', 1, ['Viaplay', 'NETFLIX']), row('movie', 2, ['Viaplay']), row('movie', 3, []), row('movie', 4, null), row('tv', 5, ['Netflix'])], 'movie', ['Netflix'])
const known = { movie: ofFilms }, on = W.withServices(films, known)
ok(on.map(i => i.services), [[F.ON_MINE, 'Viaplay', 'NETFLIX'], ['Viaplay'], [], null, null], 'the owner\'s first; none; not answered; no row — and a show\'s row is not the film\'s with that number')
ok([left({ watch: ['Viaplay'] }, on), left({ watch: [F.ON_MINE] }, on), left({ watch: [F.ON_MINE, 'Viaplay'] }, on)], [[1, 2], [1], [1, 2]], 'a service, the owner\'s services, either')
ok([F.uncheckedCount(on, pick({})), F.uncheckedCount(on, pick({ genres: ['Drama'], watch: ['Viaplay'] })), F.uncheckedCount(on, pick({ genres: ['Crime'] }))], [2, 1, 0], 'titles nobody checked yet are counted, within the other picks')
ok(filterGroups(on, pick({})).find(x => x.kind === 'watch').choices.map(c => `${c.label} ${c.count}`), ['My services 1', 'Viaplay 2', 'NETFLIX 1'], 'My services stands first')
ok(F.livePicks(on, pick({ watch: ['Max', 'Viaplay'] })), pick({ watch: ['Viaplay'] }), 'once read, a service none of the titles is on is set aside')
ok(W.withServices(films, undefined), films, 'before the read nothing is claimed')
ok(W.withServices([films[0], { ...shows[0], tmdbId: 1 }], { movie: ofFilms, tv: W.servicesById([row('tv', 1, ['TV 2 Play'])], 'tv', []) }).map(i => i.services), [[F.ON_MINE, 'Viaplay', 'NETFLIX'], ['TV 2 Play']], 'on All a film and a show with the same number each have their own')
ok(W.withServices(shows, known).map(i => i.services), [undefined, undefined, undefined], 'a type not read yet claims nothing either')
ok(W.servicesById([row('movie', 1, ['TV 2 Play'])], 'movie', ['TV2 Play']).get(1), [F.ON_MINE, 'TV 2 Play'], 'a name found whatever its spaces')
ok(W.servicesById([row('movie', 1, ['Apple TV'])], 'movie', ['Apple TV+']).get(1), ['Apple TV'], 'Apple TV+ is not Apple TV')

// ── 4. The address ──────────────────────────────────────────────────────────
const placeOf = q => P.placeFromQuery(new URLSearchParams(q)), whole = placeOf('')
ok(whole, { status: 'all', sort: null, filters: P.NO_LIBRARY_FILTERS }, 'a plain library is all of it')
const address = p => P.placeToQuery(p, new URLSearchParams('view=library')).toString()
for (const p of [
  whole, { ...whole, status: 'watching' }, { ...whole, sort: { by: 'title', status: 'all' } }, { ...whole, status: 'completed', sort: { by: 'length', status: 'completed' } },
  { ...whole, filters: pick({ genres: ['Drama', 'Science Fiction', 'Sci-Fi & Fantasy'], watch: [F.ON_MINE, 'Apple TV+'], decades: ['2010s'], own: ['9-10', 'none'], rt: ['0'], length: ['film-90'], languages: ['no'], marks: ['cinema'] }) },
]) ok(P.placeFromQuery(new URLSearchParams(address(p))), p, `round-trips: ${address(p)}`)
ok(address(whole), 'view=library', 'the whole library leaves the address clean')
ok(placeOf('status=bogus&sort=bogus.completed'), whole, 'what it doesn\'t know is left out')
ok(placeOf('genre=Drama&genre=Drama&genre=').filters.genres, ['Drama'], 'a doubled or empty pick is one or none')
ok(placeOf(Array.from({ length: 500 }, (_, i) => `genre=g${i}`).join('&')).filters.genres.length, 60, 'and there is an end to them')
ok(F.livePicks(films, placeOf('genre=%3Cimg%20onerror%3D1%3E&rating=11&length=__proto__&mark=constructor').filters), P.NO_LIBRARY_FILTERS, 'a forged value matches no title, so it is neither shown nor applied')
ok(P.placeToQuery(P.WHOLE_LIBRARY, new URLSearchParams(`${address({ ...whole, status: 'paused', sort: { by: 'year', status: 'paused' }, filters: pick({ genres: ['Drama'], marks: ['cinema'] }) })}&kind=tv&q=dune`)).toString(), 'view=library&kind=tv&q=dune', 'the whole library leaves nothing of it in the address; the words and the type go along')
yes(!/[?&](type|tmdb|notice|notices|q|kind)=/.test(`?${address({ ...whole, filters: pick({ genres: ['a'], watch: ['b'], decades: ['c'], own: ['d'], rt: ['e'], length: ['f'], languages: ['g'], marks: ['h'] }) })}`), 'no name a push\'s address, the search or the type uses')
ok(P.sortOf({ ...whole, status: 'coming' }, 'movie'), 'release', 'a status opens in its own order')
ok(P.sortOf({ ...whole, status: 'coming', sort: { by: 'title', status: 'completed' } }, 'movie'), 'release', '…also after another status\'s was changed')
ok(P.sortOf({ ...whole, status: 'completed', sort: { by: 'title', status: 'completed' } }, 'movie'), 'title', '…and the changed one keeps it')
ok(P.sortOf({ ...whole, sort: { by: 'watched', status: 'all' } }, 'tv'), 'added', 'an order shows don\'t have falls back to the default')

// ── 5. The page ─────────────────────────────────────────────────────────────
const root = path.join(__dirname, '..')
const code = f => fs.readFileSync(path.join(root, f), 'utf8').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const media = f => code(`src/features/media/${f}`)
const src = fs.readdirSync(path.join(root, 'src'), { recursive: true }).map(String).filter(f => /\.tsx?$/.test(f)).map(f => `src/${f}`)
const grid = media('components/LibraryGrid.tsx'), viewCode = media('components/LibraryView.tsx'), placeHook = media('hooks/useMediaSearchSession.ts')
yes(/useGridWindow<HTMLUListElement>\(\{ kind: 'posters', count: items\.length, listKey \}\)/.test(grid) && /items\.slice\(from, to\)\.map\(/.test(grid) && !/items\.map\(/.test(grid), 'only the rows around the screen are in the page …')
yes(/style=\{\{ height: room\.above \}\}/.test(grid) && /style=\{\{ height: room\.below \}\}/.test(grid) && /count: items\.length/.test(grid) && !/\.slice\(0, \d+\)/.test(grid + viewCode), '… with the room of all the rest: no title is left out')
yes(/i\.year\]\.filter\(Boolean\)\.join\(' · '\) \|\| NO_YEAR/.test(grid) && /POSTER_COLUMNS/.test(grid) && !/POSTER_GRID/.test(grid), 'every cover has its line (rows of one height), and no scroll animation on a windowed list')
yes(/memo\(function Cover/.test(grid), 'a cover is drawn again only when it changed')
yes(/useScreenScroll\(root, listKey\)/.test(viewCode) && /useListPage\('media', true\)/.test(viewCode) && /useRandomKey\(onRandom\)/.test(viewCode) && /pickRandom\(list\.current, i => libraryKey\(i\.mediaType, i\.tmdbId\)/.test(viewCode), 'the place is kept, and Pick for me draws from what is shown')
yes(/whenHistorySettled\(/.test(placeHook) && /replace: true, state: at\.state/.test(placeHook) && /withSearch\(placeToQuery\(place, q\), \{ words: w, type, named: typeNamed \}\)/.test(placeHook), 'the address waits until no popup\'s own history entry is on top, and a filter is no step of its own')
yes(/const found = useMemo\(\(\) => findTitles\(sorted, now\.words\)/.test(viewCode) && /const offered = useMemo\(\(\) => inBucket\(found\.titles, now\.status\)/.test(viewCode) && /<LazyLibraryFilters items=\{offered\}/.test(viewCode) && /uncheckedCount\(offered, picks\)/.test(viewCode), 'the filters count within the status and the words')
yes(/lazyPart\('media-library-filters'/.test(media('components/mediaParts.ts')) && src.filter(f => /from '[^']*LibraryFilterSheet'/.test(code(f))).length === 0, 'the filters\' sheet is no part of the first download')
yes(/<FilterSheet\b/.test(media('components/LibraryFilterSheet.tsx')) && /<FilterSheet\b/.test(code('src/features/games/test-game/page/GameFilterSheet.tsx')), 'one filter sheet, Games\' and this one')
for (const f of ['components/LibraryFilterSheet.tsx', 'components/LibraryView.tsx', 'components/TonightPicker.tsx']) yes(/\{JUSTWATCH_CREDIT\}/.test(media(f)) && /not checked yet/.test(media(f)), `${f}: JustWatch is credited, and what nobody checked yet is said`)
ok(src.filter(f => /poster-belt/.test(code(f)) && !/features\/shop\//.test(f)), ['src/shared/ui/CoverMark.tsx'], 'one component draws a status on a cover, Media\'s, Games\' and Books\' alike')
ok(src.filter(f => /<StatusMark\b/.test(code(f))), ['src/features/media/components/PosterTile.tsx'], '… and every cover has it from the one tile')
const mark = code('src/shared/ui/CoverMark.tsx')
yes(/<CoverMark icon=\{rewatch \? Repeat : ICON\[bucket\]\} tone=\{BUCKET_TONE\[bucket\]\} word=\{markWord\(bucket, rewatch\)\}/.test(media('components/StatusMark.tsx')) && /title=\{word\}/.test(mark) && /className="sr-only">\{word\}/.test(mark) && /<Icon /.test(mark), 'never the colour alone: an icon, the word as its tip and spoken')
{
  // The same state has the same icon on a film's, a game's and a book's cover.
  const icons = (file, name) => Object.fromEntries([...new RegExp(`${name}[^=]*= \\{([^}]*)\\}`).exec(code(file))[1].matchAll(/(\w+): (\w+)/g)].map(m => [m[1], m[2]]))
  const film = icons('src/features/media/components/StatusMark.tsx', 'ICON'), game = icons('src/features/games/test-game/components/TgStatusMeta.ts', 'STATUS_ICON'), book = icons('src/features/books/components/BookTile.tsx', 'ICON')
  ok([game.completed, game.playing, game.wishlist, game.dropped], [film.completed, film.watching, film.wishlist, film.dropped], 'a game\'s mark is a film\'s for the same state')
  ok([book.finished, book.reading, book.want, book.paused, book.dropped], [film.completed, film.watching, film.wishlist, film.paused, film.dropped], '… and so is a book\'s')
}
ok([...M.BUCKET_ORDER.map(b => M.markWord(b)), M.markWord('watching', true)], [...M.BUCKET_ORDER.map(b => M.BUCKET_LABEL[b]), 'Rewatching'], '… the status\'s own word, or Rewatching')
yes(!/\b(X|Plus|ListPlus|Trash2?|Bookmark|Heart|Ticket)\b/.test(/import \{([^}]*)\} from 'lucide-react'/.exec(media('components/StatusMark.tsx'))?.[1] ?? 'X'), '… and none that reads as a button (a plus, a cross) or is one on a cover')
ok(src.filter(f => /\brating=\{/.test(code(f)) && /<PosterTile\b/.test(code(f))), ['src/features/media/components/LibraryGrid.tsx'], 'your own rating stands under a cover in the library only')
// No poster: one answer, and never an address for a picture that isn't there.
const client = code('src/integrations/tmdb/client.ts')
yes(/export const posterUrl = \(path: string, size: string\): string =>/.test(client) && !/placeholder/.test(client), 'posterUrl takes a path, so a missing poster has no address')
const { posterUrl } = (() => { const js = require('sucrase').transform(/export const posterUrl =.*/.exec(client)[0].replace('export ', '') + '\nmodule.exports = { posterUrl }', { transforms: ['typescript'] }).code; const m = { exports: {} }; new Function('module', 'IMAGE_BASE', js)(m, 'https://image.tmdb.org/t/p'); return m.exports })()
ok(posterUrl('/a.jpg', 'w92'), 'https://image.tmdb.org/t/p/w92/a.jpg', 'the address of one that is')
const POSTER = /posterUrl\((?!logoPath|p\.logo_path)/
ok(src.filter(f => /\.tsx$/.test(f) && POSTER.test(code(f))).map(f => path.basename(f)).sort(), ['NoticeMediaPanel.tsx', 'NotificationList.tsx', 'PersonFace.tsx', 'Poster.tsx', 'PosterLightbox.tsx', 'TitleHero.tsx'],
  'every other poster is drawn by Poster (the icon when there is none): these four show none at all without one, and a face is no poster (initials)')
yes(/if \(path && gone !== path\)/.test(code('src/integrations/tmdb/Poster.tsx')) && /onError=\{\(\) => setGone\(path\)\}/.test(code('src/integrations/tmdb/Poster.tsx')) && /<Film /.test(code('src/integrations/tmdb/Poster.tsx')), 'none, or a file that is gone, is the film icon in the same box')

// The services' read: one for the library, films and shows, past 1,000 rows; a database without 218 is "not checked".
async function reads() {
  const Module = require('node:module'), load = Module._load
  let rows = [], error = null
  const asked = []
  const q = { select: c => { asked.push([c]); return q }, order: c => { asked.at(-1).push(c); return q }, range: async (a, b) => { asked.at(-1).push(a, b); return { data: error ? null : rows.slice(a, b + 1), error } } }
  Module._load = function (request, ...rest) { return /integrations\/supabase\/client$/.test(request) ? { supabase: { from: t => { assert.equal(t, 'media_title_state'); return q } } } : load.call(this, request, ...rest) }
  const { fetchTitleServices } = require('../src/features/media/api/titleStateApi')
  Module._load = load
  rows = Array.from({ length: 1003 }, (_, i) => row('movie', i + 1, []))
  ok((await fetchTitleServices()).length, 1003, 'every row, past the 1,000 of one answer')
  ok(asked, [['media_type, tmdb_id, providers', 'media_type', 'tmdb_id', 0, 999], ['media_type, tmdb_id, providers', 'media_type', 'tmdb_id', 1000, 1999]], 'three columns, in the key\'s own order')
  error = { code: 'PGRST205', message: 'Could not find the table' }
  ok(await fetchTitleServices(), [], 'before 218: nothing is known, which reads "not checked yet"')
  error = { code: '42501', message: 'permission denied' }
  await assert.rejects(fetchTitleServices(), 'any other failure is an error to try again'); n++
}
reads().then(() => console.log(`verify-media-library: ${n} assertions passed`), e => { console.error(e); process.exit(1) })
