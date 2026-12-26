#!/usr/bin/env node
/* Verification — listModel.ts (every list view's filter/sort/progress) and
 * discoverModel.ts (Discover's TMDB requests + client filters), with genres.ts
 * and discoverPicks.ts (films and shows at once), via sucrase. */
require('sucrase/register')
const assert = require('node:assert/strict')
const L = require('../src/features/media/listModel')
const D = require('../src/features/media/discoverModel')

let n = 0
const ok = (a, e, m) => { assert.deepStrictEqual(a, e, m); n++ }
const TODAY = '2026-09-30'

// ── listModel ──
const t = (id, release, order, type = 'movie') => ({ type, tmdbId: id, title: `T${id}`, posterPath: null, release, year: release ? Number(release.slice(0, 4)) : null, order })
const titles = [t(1, '2012-05-04', 2), t(2, '2019-04-26', 1), t(3, '2027-05-01', 0), t(4, '2008-05-02', 3), t(5, null, 4)]
const index = new Map([
  ['movie:1', { tmdbId: 1, bucket: 'completed', rt: 91 }],
  ['movie:2', { tmdbId: 2, bucket: 'wishlist', rt: 94 }],
  ['movie:4', { tmdbId: 4, bucket: 'completed', rt: 94 }],
])
const rows = L.withLibrary(titles, index)
const ids = rs => rs.map(r => r.tmdbId)
ok(ids(L.filterList(rows, 'all', 'order', TODAY)), [3, 2, 1, 4, 5], 'list order')
ok(ids(L.filterList(rows, 'all', 'release', TODAY)), [4, 1, 2, 3, 5], 'release order, undated last')
ok(ids(L.filterList(rows, 'watched', 'release', TODAY)), [4, 1], 'watched = completed')
ok(ids(L.filterList(rows, 'unwatched', 'release', TODAY)), [2, 5], 'not watched leaves out unreleased titles')
ok(ids(L.filterList(rows, 'upcoming', 'release', TODAY)), [3], 'coming soon = release after today')
ok(ids(L.filterList(rows, 'library', 'order', TODAY)), [2, 1, 4], 'in my library')
ok(ids(L.filterList(rows, 'not_library', 'order', TODAY)), [3, 5], 'not in library')
ok(ids(L.filterList(rows, 'all', 'rt', TODAY)).slice(0, 3), [2, 4, 1], 'Rotten Tomatoes high first, ties by title')
ok(L.listCounts(rows, TODAY), { all: 5, watched: 2, watching: 0, unwatched: 2, library: 3, not_library: 2, upcoming: 1 }, 'counts match the filters')
const tvRows = L.withLibrary([t(7, '2020-01-01', 0, 'tv')], new Map([['tv:7', { tmdbId: 7, bucket: 'watching', rt: null }]]))
ok([L.filterList(tvRows, 'watching', 'order', TODAY).length, L.filterList(tvRows, 'unwatched', 'order', TODAY).length], [1, 0], 'a show midway through is In progress, not Not watched')
ok(L.watchedProgress(rows, TODAY), { watched: 2, released: 4 }, 'progress counts released titles only')
ok(L.withLibrary([t(1, null, 0, 'tv')], index)[0].item, null, 'a TV id never matches a movie with the same TMDB id')

// ── discoverModel ──
const F = D.NO_FILTERS
const req = (tab, type = 'movie', f = F, p = 1, prov) => D.discoverRequest(tab, type, f, TODAY, p, prov)
ok(req('today').path, '/trending/movie/day', 'trending today')
ok(req('week', 'tv').path, '/trending/tv/week', 'trending this week, TV')
const pop = req('popular')
ok([pop.path, pop.params.sort_by, pop.params['vote_count.gte'], pop.params['primary_release_date.gte'], pop.params['primary_release_date.lte']],
  ['/discover/movie', 'popularity.desc', '100', '2023-10-01', TODAY], 'Popular = recent films with a vote floor, not /movie/popular')
ok(req('top').params['vote_count.gte'], '1500', 'top rated needs many votes')
const cin = req('cinemas').params
ok([cin.region, cin.with_release_type, cin['release_date.gte'], cin['release_date.lte'], cin['vote_count.gte']], ['NO', '3', '2026-08-19', TODAY, undefined], 'in cinemas: theatrical releases in Norway, last six weeks')
const air = req('airing', 'tv').params
ok([air['air_date.gte'], air['air_date.lte']], [TODAY, '2026-10-07'], 'on the air: an episode in the next 7 days')
const up = req('upcoming').params
ok([up.with_release_type, up['release_date.gte'], up['release_date.lte'], up['vote_count.gte']], ['2|3', '2026-10-01', '2027-03-29', undefined], 'upcoming movies: cinema/limited releases from tomorrow to six months')
ok(req('upcoming', 'tv').params['first_air_date.gte'], '2026-10-01', 'TV upcoming uses first air date')
const upRated = req('upcoming', 'movie', { ...F, sort: 'rating', minRating: 8 }).params
ok([upRated.sort_by, upRated['vote_average.gte'], upRated['vote_count.gte']], ['popularity.desc', undefined, undefined], 'upcoming ignores score filters (nothing has a score yet)')
ok(req('upcoming', 'movie', { ...F, sort: 'newest' }).params.sort_by, 'release_date.asc', 'upcoming "newest" = soonest first')
ok(req('cinemas', 'movie', { ...F, sort: 'rating' }).params['vote_count.gte'], '20', 'a short window keeps a small floor under Best rated')
ok(req('popular', 'movie', { ...F, sort: 'rating' }).params['vote_count.gte'], '1500', 'Best rated on Popular uses Top rated\'s floor')
ok(req('norway').params.with_origin_country, 'NO', 'Norway')
const svc = req('services', 'movie', F, 1, [337, 8]).params
ok([svc.with_watch_providers, svc.with_watch_monetization_types], ['8|337', 'flatrate|free|ads'], 'my services: providers sorted and OR-joined, free and ad tiers included')
const filt = req('top', 'movie', { ...F, genre: 28, fromYear: 2010, minRating: 7 }).params
ok([filt.with_genres, filt['primary_release_date.gte'], filt['vote_average.gte'], filt.sort_by], ['28', '2010-01-01', '7', 'vote_average.desc'], 'filters: genre, year, score')
ok(req('popular', 'movie', { ...F, fromYear: 2010 }).params['primary_release_date.gte'], '2023-10-01', 'a year filter never widens Popular past its window')
ok(req('upcoming', 'movie', { ...F, fromYear: 2020 }).params['primary_release_date.gte'], undefined, 'a year filter never widens upcoming into the past')
const newest = req('popular', 'movie', { ...F, sort: 'newest' }).params
ok([newest.sort_by, newest['primary_release_date.lte']], ['primary_release_date.desc', TODAY], 'newest stops at today')
ok(req('popular', 'movie', F, 3).params.page, '3', 'page number')

const items = [
  { id: 1, genre_ids: [28], vote_average: 7.5, release_date: '2021-01-01' },
  { id: 2, genre_ids: [18], vote_average: 8.1, release_date: '2015-01-01' },
  { id: 1, genre_ids: [28], vote_average: 7.5, release_date: '2021-01-01' },
  { id: 3, genre_ids: [28], vote_average: 5.0, release_date: '2023-01-01', original_language: 'hi' },
]
const c = (tab, f, lib = () => false) => D.applyClientFilters(tab, items, f, lib).map(i => i.id)
ok(c('today', F), [1, 2, 3], 'duplicates across pages are dropped')
ok(c('today', { ...F, genre: 28, minRating: 6 }), [1], 'trending: genre and score applied on the client')
ok(c('today', { ...F, fromYear: 2020 }), [1, 3], 'trending: year applied on the client')
ok(c('popular', { ...F, genre: 18 }), [1, 2, 3], 'server lists are not filtered twice')
ok(c('popular', { ...F, hideLibrary: true }, id => id === 2), [1, 3], 'hide titles in my library')
ok(D.activeFilterCount({ ...F, genre: 1, hideLibrary: true }), 2, 'active filter count')
ok(D.activeFilterCount({ ...F, sort: 'rating' }, 'today'), 0, 'a sort does not count on trending (it does nothing there)')
ok(c('popular', { ...F, hideGenres: [18] }), [1, 3], 'hidden genres drop titles on every list')
ok(c('popular', { ...F, hideLanguages: ['hi'] }), [1, 2], 'hidden languages drop titles on every list')
ok(req('popular', 'movie', { ...F, hideGenres: [99, 16] }).params.without_genres, '16|99', 'hidden genres go to TMDB as without_genres')
ok(D.activeFilterCount({ ...F, hideGenres: [1, 2], hideLanguages: ['hi'] }), 2, 'hidden genres and languages count once each')

// Upcoming: Norwegian dates, and nothing released before yesterday (owner report: "Runner" in both In cinemas and Upcoming)
ok(req('upcoming').params.region, 'NO', 'upcoming movies use Norwegian release dates')
const ups = [
  { id: 10, vote_average: 0, release_date: TODAY },
  { id: 11, vote_average: 0, release_date: '2026-09-29' },
  { id: 12, vote_average: 0, release_date: '2026-09-28' },
  { id: 13, vote_average: 0 },
]
ok(D.applyClientFilters('upcoming', ups, F, () => false, TODAY).map(i => i.id), [10, 11, 13], 'upcoming keeps yesterday onwards (and undated), drops older releases')
ok(D.applyClientFilters('popular', ups, F, () => false, TODAY).length, 4, 'other lists are not date-filtered')
// Minimum votes (IMDb's "Number of votes")
ok(req('top', 'movie', { ...F, minVotes: 10000 }).params['vote_count.gte'], '10000', 'min votes raises the vote floor')
ok(req('top', 'movie', { ...F, minVotes: 100 }).params['vote_count.gte'], '1500', 'min votes never lowers the tab floor')
ok(req('upcoming', 'movie', { ...F, minVotes: 1000 }).params['vote_count.gte'], undefined, 'upcoming ignores min votes (nothing is rated yet)')
const voted = [{ id: 1, vote_average: 9, vote_count: 2 }, { id: 2, vote_average: 8, vote_count: 5000 }]
ok(D.applyClientFilters('today', voted, { ...F, minVotes: 1000 }, () => false).map(i => i.id), [2], 'trending: min votes applied on the client')
ok(D.activeFilterCount({ ...F, minVotes: 1000 }), 1, 'min votes counts as a filter')

// Query key: every filter TMDB sees changes it (votes and hidden genres used to be missing).
const key = f => JSON.stringify(D.discoverKey('popular', 'movie', f, TODAY))
ok(key({ ...F, minVotes: 10000 }) !== key(F), true, 'min votes changes the key')
ok(key({ ...F, hideGenres: [27] }) !== key(F), true, 'hidden genres change the key')
ok(key({ ...F, hideGenres: [27, 99] }) === key({ ...F, hideGenres: [99, 27] }), true, 'hidden genre order does not')
ok(key({ ...F, hideLibrary: true, hideLanguages: ['hi'] }) === key(F), true, 'client-only filters do not refetch')
ok(key({ ...F, genre: 18, minVotes: 1000 }) === key({ ...F, minVotes: 1000, genre: 18 }), true, 'same filters, same key')
ok(D.discoverKey('popular', 'movie', F, TODAY).params.page, undefined, 'the page is not in the key')
ok(JSON.stringify(D.discoverKey('today', 'movie', { ...F, genre: 18 }, TODAY)) === JSON.stringify(D.discoverKey('today', 'movie', F, TODAY)), true, 'trending filters on the client only')
ok(D.sameFilters({ ...F, hideGenres: [1, 2] }, { ...F, hideGenres: [2, 1] }), true, 'same filters as sets')
ok(D.sameFilters({ ...F, minVotes: 100 }, F), false, 'a changed filter is not the same')
ok(D.ignoredFilters('upcoming', { ...F, minRating: 7, minVotes: 100 }), ['score', 'votes'], 'upcoming says what it ignores')
ok(D.ignoredFilters('popular', { ...F, minRating: 7 }), [], 'popular uses the score')
// Languages by full name; English never on a cover.
ok([D.languageName('ja'), D.languageName('hi'), D.languageName('cn'), D.languageName('xx'), D.languageName(null)], ['Japanese', 'Hindi', 'Cantonese', null, null], 'full language names')
ok(D.languageName('fa'), 'Persian', 'unlisted codes via Intl')
ok([D.coverLanguage('en'), D.coverLanguage('ko')], [null, 'Korean'], 'cover shows non-English only')

// ── All: films and shows at once (genres.ts, discoverPicks.ts, bothLists.ts) ──
const G = require('../src/features/media/genres'), K = require('../src/features/media/discoverPicks'), B = require('../src/features/media/bothLists')
const lists = { movie: [{ id: 28, name: 'Action' }, { id: 18, name: 'Drama' }, { id: 27, name: 'Horror' }], tv: [{ id: 10759, name: 'Action & Adventure' }, { id: 18, name: 'Drama' }] }
const every = G.genreChoices(lists), named = name => every.find(c => c.name === name)
ok(every.map(c => c.name), ['Action', 'Action & Adventure', 'Drama', 'Horror'], 'every genre once, by its name')
ok(named('Drama').ids, { movie: 18, tv: 18 }, 'with its number in each type')
ok(G.genreChoices({ movie: undefined, tv: lists.tv }).map(c => c.name), ['Action & Adventure', 'Drama'], 'one type: its own')
ok([K.tabsOf('all').map(t => t.key), K.tabsOf('movie').map(t => t.key).includes('airing'), K.tabsOf('tv').map(t => t.key).includes('cinemas')], [['today', 'popular', 'top', 'cinemas', 'airing', 'upcoming', 'norway', 'turkey', 'services'], false, false], 'All has every list')
const P0 = K.NO_PICKS, asked = (pick, tab, p = P0) => K.askedTypes(pick, tab, p)
ok([asked('all', 'popular'), asked('movie', 'popular'), asked('tv', 'week'), asked('all', 'cinemas'), asked('all', 'airing')], [['movie', 'tv'], ['movie'], ['tv'], ['movie'], ['tv']], 'one list a type, never one of a type not picked; a list only one type has is that type\'s')
ok([asked('all', 'popular', { ...P0, genre: named('Drama') }), asked('all', 'popular', { ...P0, genre: named('Horror') }), asked('all', 'airing', { ...P0, genre: named('Horror') })], [['movie', 'tv'], ['movie'], []], 'a genre only films have asks for no shows')
const hides = { movie: [27, 99], tv: [18] }
const drama = { ...P0, genre: named('Drama'), hideGenres: hides, minRating: 7 }
ok([K.filtersOf(drama, 'movie'), K.filtersOf(drama, 'tv')], [{ ...F, genre: 18, hideGenres: [27, 99], minRating: 7 }, { ...F, genre: 18, hideGenres: [18], minRating: 7 }], 'each type\'s request has its own number and its own hidden genres')
ok(K.filtersOf({ ...P0, genre: named('Horror') }, 'tv'), null, 'a genre it doesn\'t have: nothing of it, never all of it')
ok(['movie', 'tv'].map(t => D.discoverKey('popular', t, K.filtersOf(P0, t), TODAY)), ['movie', 'tv'].map(t => D.discoverKey('popular', t, F, TODAY)), 'the same requests, so the same cached lists, as Movies and Shows')
ok([G.hiddenNames(hides, every, 'all'), G.hiddenNames(hides, every, 'movie'), G.hiddenNames(hides, every, 'tv')], [['Drama', 'Horror'], ['Horror'], ['Drama']], 'hidden in one type is hidden')
ok([G.hiddenOnlyIn(hides, named('Drama'), 'all'), G.hiddenOnlyIn(hides, named('Horror'), 'all'), G.hiddenOnlyIn(hides, named('Drama'), 'tv')], ['tv', null, null], '… and All says when it is only one of the two')
ok(G.withHidden(hides, every, 'all', ['Drama', 'Horror', 'Action']), { movie: [27, 99, 28], tv: [18] }, 'one more hidden leaves the others as they are')
ok(G.withHidden(hides, every, 'all', ['Horror']), { movie: [27, 99], tv: [] }, 'shown again in each type')
ok(G.withHidden({ movie: [], tv: [] }, every, 'all', ['Drama']), { movie: [18], tv: [18] }, 'hidden on All is hidden in both')
ok(G.withHidden(hides, G.genreChoices({ movie: lists.movie }), 'movie', []), { movie: [], tv: [18] }, 'Show all under Movies leaves the shows\' alone')
ok([K.clearedPicks(drama, 'movie').hideGenres, K.clearedPicks(drama, 'all').hideGenres], [{ movie: [], tv: [18] }, { movie: [], tv: [] }], 'Clear clears what is open')
ok([K.pickCount(drama, 'all'), K.pickCount({ ...P0, hideGenres: hides }, 'movie'), K.pickCount({ ...P0, hideGenres: { movie: [], tv: [18] } }, 'movie'), K.pickCount({ ...P0, sort: 'rating' }, 'all', 'today')], [3, 1, 0, 0], 'the count is of what the open types use')
ok([K.samePicks(P0, { ...P0 }), K.samePicks(P0, drama), K.samePicks(P0, { ...P0, hideGenres: { movie: [], tv: [18] } })], [true, false, false], 'a changed pick is not the same')
{ // In turns, after each type's own filters.
  const t = (id, genre) => ({ id, genre_ids: [genre], vote_average: 8, release_date: '2024-01-01' }), p = { ...P0, hideGenres: { movie: [27], tv: [10759] } }
  const kept = (type, ...rows) => D.applyClientFilters('today', B.rowsOf(type, [{ results: rows }]), K.filtersOf(p, type), () => false)
  ok(B.joined([kept('movie', t(1, 27), t(2, 18), t(3, 28)), kept('tv', t(1, 18), t(2, 10759), t(4, 18))], 1, B.inTurns).map(r => `${r.type}:${r.id}`), ['movie:2', 'tv:1', 'movie:3', 'tv:4'], 'a film, a show, a film: what is hidden in each stays hidden')
}

console.log(`verify-media-lists: ${n} assertions passed`)
