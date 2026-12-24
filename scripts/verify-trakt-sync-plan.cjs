#!/usr/bin/env node
/*
 * Verification — the automatic Trakt sync plan (docs/features/media.md, Trakt phase 3),
 * against the real traktSyncPlan.ts / traktDates.ts via sucrase: Trakt is
 * mirrored (additions AND removals), unsent app changes are left alone,
 * app-only states are never touched, a note keeps an entry, big removals
 * wait for a confirm, an unchanged library plans nothing, and Trakt's
 * "unknown date" (the epoch) becomes NULL on movies.
 */
require('sucrase/register')
const assert = require('node:assert/strict')
const {
  askedAbout, buildSyncPlan, HELD_IDS_MAX, holdBack, keepHeld, keptIds, lossesOf, showsNeedingInfoForSync, lastActivitiesChange, EMPTY_ANSWER_HERE,
} = require('../src/features/media/trakt/traktSyncPlan')
const { isUnknownWatchedAt, movieWatchedAt, UNKNOWN_WATCHED_AT } = require('../src/features/media/trakt/traktDates')
const { buildImportPlan, itemKey } = require('../src/features/media/trakt/traktImportPlan')

let n = 0
const ok = (actual, expected, msg) => { assert.deepStrictEqual(actual, expected, msg); n++ }

const ids = tmdb => ({ trakt: tmdb + 1000, slug: null, tmdb, imdb: null, tvdb: null })
const movie = tmdb => ({ type: 'movie', ids: ids(tmdb), title: `M${tmdb}`, year: 2020 })
const show = tmdb => ({ type: 'show', ids: ids(tmdb), title: `S${tmdb}`, year: 2019 })
const snap = (o = {}) => ({
  fetchedAt: '2026-09-30T10:00:00.000Z', username: 'u', lastActivities: {},
  watchedMovies: [], watchedShows: [], watchlist: [], ratings: [], favorites: [], dropped: [], playback: [], ...o,
})
const lib = (o = {}) => ({ movies: [], shows: [], episodes: [], ...o })
const AT = '2026-01-01T12:00:00.000Z'
const lm = (tmdbId, status = 'completed', o = {}) => ({ tmdbId, title: `M${tmdbId}`, year: 2020, status, repeatCount: 0, rating: null, watchedAt: status === 'completed' ? AT : null, watchlistRank: null, note: null, ...o })
const ls = (tmdbId, status = 'watching', o = {}) => ({ tmdbId, title: `S${tmdbId}`, year: 2019, status, rating: null, watchlistRank: null, note: null, ...o })
const le = (tmdbId, season, episode, repeatCount = 0) => ({ tmdbId, season, episode, repeatCount, watchedAt: AT })
const tm = (tmdb, plays = 1, at = AT) => ({ item: movie(tmdb), plays, lastWatchedAt: at })
const ts = (tmdb, episodes) => ({ item: show(tmdb), plays: episodes.length, lastWatchedAt: AT, resetAt: null, episodes })
const find = (xs, id) => xs.find(x => x.tmdbId === id)
const none = new Set()
const losses = (p, l) => [...lossesOf(p, l).values()].flatMap(t => [...t.values()]).flat().length
/** What waits: "films:empty:3". */
const waits = (p, l, s = snap(), approved) => holdBack(p, l, s, { approved }).held.map(h => `${h.what}:${h.why}:${h.count}`).sort()

// ── Unknown dates ────────────────────────────────────────────────────────────
ok(isUnknownWatchedAt(UNKNOWN_WATCHED_AT), true, 'epoch is Trakt\'s unknown date')
ok(isUnknownWatchedAt('1970-01-01T00:00:00Z'), true, 'epoch without millis too')
ok(isUnknownWatchedAt(AT), false, 'a real date is known')
ok(isUnknownWatchedAt(null), false, 'no date is not "unknown"')
ok(movieWatchedAt(UNKNOWN_WATCHED_AT), null, 'movie: unknown date is stored as NULL')
ok(movieWatchedAt(AT), AT, 'movie: real date kept')
{
  const p = buildImportPlan(snap({ watchedMovies: [tm(1, 1, UNKNOWN_WATCHED_AT)] }), lib(), new Map())
  ok(p.movies[0].watchedAt, null, 'import: an unknown-date movie gets NULL, not 01.01.1970')
}
{
  const p = buildSyncPlan(snap({ watchedMovies: [tm(1, 1, UNKNOWN_WATCHED_AT)] }), lib({ movies: [lm(1, 'completed', { watchedAt: null })] }), new Map(), none)
  ok(p.movies, [], 'sync: NULL here equals Trakt\'s unknown date — nothing to write')
}

// ── Nothing changed → nothing planned ────────────────────────────────────────
{
  const s = snap({
    watchedMovies: [tm(1, 2)],
    watchedShows: [ts(10, [[1, 1, 1, AT], [1, 2, 2, AT]])],
    watchlist: [{ item: movie(2), rank: 3, listedAt: null }],
    ratings: [{ item: movie(1), rating: 8, ratedAt: null }],
  })
  const l = lib({
    movies: [lm(1, 'completed', { repeatCount: 1, rating: 8 }), lm(2, 'wishlist', { watchlistRank: 3 })],
    shows: [ls(10, 'watching')],
    episodes: [le(10, 1, 1), le(10, 1, 2, 1)],
  })
  const p = buildSyncPlan(s, l, new Map([[10, { aired: 8 }]]), none)
  ok([p.movies.length, p.shows.length, p.episodes.length, losses(p, l)], [0, 0, 0, 0], 'in sync → empty plan')
  ok(showsNeedingInfoForSync(s, l, none), [], 'unchanged episode sets need no TMDB call')
}

// ── Additions from Trakt ─────────────────────────────────────────────────────
{
  const p = buildSyncPlan(snap({
    watchedMovies: [tm(1, 3)],
    watchedShows: [ts(10, [[1, 1, 1, AT], [1, 2, 1, AT], [1, 3, 1, AT]])],
    watchlist: [{ item: show(11), rank: 2, listedAt: null }],
  }), lib({ shows: [ls(10, 'watching')], episodes: [le(10, 1, 1), le(10, 1, 2)] }), new Map([[10, { aired: 3 }]]), none)
  ok(find(p.movies, 1).repeatCount, 2, 'new movie: plays − 1')
  ok(p.episodes, [{ tmdbId: 10, season: 1, episode: 3, repeatCount: 0, watchedAt: AT }], 'episode watched elsewhere comes in')
  ok(find(p.shows, 10).status, 'completed', 'last aired episode watched → Completed')
  ok(find(p.shows, 11).status, 'wishlist', 'new watchlist show → wishlist')
  ok(p.ids.map(i => `${i.type}:${i.ids.tmdb}`).sort(), ['movie:1', 'show:11'], 'only new titles need catalogue ids')
}
{
  const p = buildSyncPlan(snap({ watchedMovies: [tm(1, 3)] }), lib({ movies: [lm(1, 'completed')] }), new Map(), none)
  ok(find(p.movies, 1).repeatCount, 2, 'a rewatch logged on Trakt raises the play count here')
}

{
  const p = buildSyncPlan(snap({ watchedMovies: [tm(1, 2)] }), lib({ movies: [lm(1, 'watching', { repeatCount: 0, watchedAt: AT })] }), new Map(), none)
  ok([find(p.movies, 1).status, find(p.movies, 1).repeatCount], ['completed', 1], 'plays on Trakt → Completed; the plays follow Trakt')
}

// ── Removals on Trakt ────────────────────────────────────────────────────────
{
  const p = buildSyncPlan(snap({ watchedShows: [ts(10, [[1, 1, 1, AT]])] }),
    lib({ shows: [ls(10, 'completed')], episodes: [le(10, 1, 1), le(10, 1, 2)] }), new Map([[10, { aired: 2 }]]), none)
  ok(p.episodeDeletes, [{ tmdbId: 10, season: 1, episode: 2 }], 'a play removed on Trakt disappears here')
  ok(find(p.shows, 10).status, 'watching', 'and the show is no longer Completed')
}
{
  const p = buildSyncPlan(snap(), lib({ movies: [lm(1, 'completed'), lm(2, 'wishlist'), lm(3, 'completed', { note: 'great' })] }), new Map(), none)
  ok(p.movieDeletes.sort(), [1, 2], 'watched/wishlisted movies Trakt no longer has are removed')
  ok(p.kept, [itemKey.movie(3)], 'a note keeps the entry')
}
{
  const p = buildSyncPlan(snap({ watchlist: [{ item: movie(1), rank: 1, listedAt: null }] }), lib({ movies: [lm(1, 'completed', { repeatCount: 2 })] }), new Map(), none)
  const w = find(p.movies, 1)
  ok([w.status, w.repeatCount, w.watchedAt], ['wishlist', 0, null], 'history removed but still on the watchlist → Wishlist, plays cleared')
}
{
  const p = buildSyncPlan(snap({ ratings: [] }), lib({ movies: [lm(1, 'watching', { rating: 7 })] }), new Map(), none)
  ok(find(p.movies, 1).rating, null, 'a rating removed on Trakt is removed here')
  ok(find(p.movies, 1).status, 'watching', 'but the app-only Watching status stays')
}
{
  const p = buildSyncPlan(snap(), lib({ shows: [ls(10, 'dropped'), ls(11, 'wishlist'), ls(12, 'paused'), ls(13, 'watching')] }), new Map(), none)
  ok(p.showDeletes.sort(), [11], 'a wishlist show Trakt no longer has is removed')
  ok(p.shows, [], 'dropped, paused and watching (app-only) are untouched')
}
{
  const p = buildSyncPlan(snap({ watchedShows: [ts(10, [[1, 1, 1, AT]])] }),
    lib({ shows: [ls(10, 'dropped')], episodes: [le(10, 1, 1)] }), new Map([[10, { aired: 5 }]]), none)
  ok(p.shows, [], 'Dropped here but not on Trakt\'s dropped list (e.g. not_found) stays Dropped')
}
{
  const p = buildSyncPlan(snap({ watchedShows: [ts(10, [[1, 1, 1, AT]])], dropped: [{ item: show(10) }] }),
    lib({ shows: [ls(10, 'watching')], episodes: [le(10, 1, 1)] }), new Map(), none)
  ok(find(p.shows, 10).status, 'dropped', 'dropped on Trakt → Dropped here')
}
{
  const p = buildSyncPlan(snap({ watchedShows: [ts(10, [[1, 1, 1, AT]])] }),
    lib({ shows: [ls(10, 'paused')], episodes: [le(10, 1, 1)] }), new Map([[10, { aired: 9 }]]), none)
  ok(p.shows, [], 'Paused (app-only) survives a sync')
}

// ── Unsent app changes are left alone ────────────────────────────────────────
{
  const pending = new Set([itemKey.episode(10, 1, 2), itemKey.movie(1), itemKey.episode(10, 1, 3)])
  const p = buildSyncPlan(snap({ watchedShows: [ts(10, [[1, 1, 1, AT], [1, 3, 1, AT]])] }),
    lib({ movies: [lm(1, 'completed')], shows: [ls(10, 'watching')], episodes: [le(10, 1, 1), le(10, 1, 2)] }), new Map([[10, { aired: 3 }]]), pending)
  ok(p.movieDeletes, [], 'a movie marked watched here but not sent yet is not removed')
  ok(p.episodeDeletes, [], 'nor an episode waiting to be sent')
  ok(p.episodes, [], 'an episode unwatched here (removal waiting) is not re-added')
  ok(find(p.shows, 10)?.status ?? 'watching', 'watching', 'status counts the kept episodes, not the pending removal')
  ok(p.kept.sort(), [...pending].sort(), 'every held item is reported')
}
{
  const s = snap({ watchedShows: [] })
  const l = lib({ shows: [ls(10, 'watching')], episodes: [le(10, 1, 1)] })
  ok(showsNeedingInfoForSync(s, l, new Set([itemKey.episode(10, 1, 1)])), [10], 'a show kept only by a pending episode still gets its aired count')
}

// ── Audit fixes ──────────────────────────────────────────────────────────────
{
  const p = buildSyncPlan(snap({ watchedMovies: [tm(1, 2)] }), lib({ movies: [lm(1, 'dropped', { watchedAt: null })] }), new Map(), none)
  ok(find(p.movies, 1).status, 'dropped', 'a Dropped movie with plays on Trakt stays Dropped')
}
{
  const p = buildSyncPlan(snap(), lib({ movies: [lm(1, 'upcoming', { watchedAt: null })] }), new Map(), none)
  ok([p.movieDeletes, p.movies], [[], []], 'an Upcoming movie Trakt does not list (watchlist_add not_found) is not deleted')
}
{
  const p = buildSyncPlan(snap({ watchedShows: [ts(10, [[1, 1, 1, '2025-03-03T10:00:00.000Z'], [1, 2, 1, null]])] }),
    lib({ shows: [ls(10, 'watching')], episodes: [le(10, 1, 1), le(10, 1, 2)] }), new Map(), none)
  ok(p.episodes, [{ tmdbId: 10, season: 1, episode: 1, repeatCount: 0, watchedAt: '2025-03-03T10:00:00.000Z' }], 'a date changed on Trakt (same plays) is updated; no date on Trakt changes nothing')
}
{
  // Watched show, no seasons in Trakt's answer: nothing deleted, status kept.
  const s = snap({ watchedShows: [{ item: show(10), plays: 4, lastWatchedAt: AT, resetAt: null, episodes: [] }] })
  const l = lib({ shows: [ls(10, 'completed')], episodes: [le(10, 1, 1), le(10, 1, 2)] })
  const p = buildSyncPlan(s, l, new Map([[10, { aired: 9 }]]), none)
  ok(p.episodeDeletes, [], 'missing seasons are unknown, never "no episodes"')
  ok(p.shows, [], 'and the show keeps its status')
  ok(showsNeedingInfoForSync(s, l, none), [], 'and needs no aired count')
}
{
  // Half-watched on Trakt (Continue watching)
  const pb = (item, progress = 40) => ({ item, season: item.type === 'show' ? 1 : null, episode: item.type === 'show' ? 3 : null, progress, pausedAt: null })
  const p = buildSyncPlan(snap({ playback: [pb(movie(1)), pb(movie(2)), pb(show(10)), pb(show(11))] }),
    lib({ movies: [lm(2, 'wishlist', { watchedAt: null })], shows: [ls(11, 'wishlist')] }), new Map(), none)
  ok(find(p.movies, 1).status, 'watching', 'a half-watched movie not here comes in as Watching')
  ok(find(p.movies, 2).status, 'watching', 'a wishlisted movie half-watched on Trakt → Watching')
  ok(find(p.shows, 10).status, 'watching', 'a show with only a paused episode and no entry → Watching')
  ok(find(p.shows, 11), undefined, 'a show already here is not changed by a paused episode')
  ok(p.ids.map(i => `${i.type}:${i.ids.tmdb}`).sort(), ['movie:1', 'show:10'], 'new half-watched titles get catalogue ids')
  const later = buildSyncPlan(snap(), lib({ movies: [lm(1, 'watching', { watchedAt: null })] }), new Map(), none)
  ok([later.movieDeletes, later.movies], [[], []], 'once Continue watching drops it, the Watching movie stays (never deleted)')
  const done = buildSyncPlan(snap({ watchedMovies: [tm(1, 1)] }), lib({ movies: [lm(1, 'watching', { watchedAt: null })] }), new Map(), none)
  ok(find(done.movies, 1).status, 'completed', 'a full play on Trakt later moves it to Completed')
}
{
  // Held-back removals never move a show's status.
  const l = lib({ shows: [ls(10, 'completed', { rating: 5 })], episodes: Array.from({ length: 30 }, (_, i) => le(10, 1, i + 1)) })
  const s = snap({ watchedShows: [ts(10, [[1, 1, 1, AT]])], ratings: [{ item: show(10), rating: 9, ratedAt: null }] })
  const p = buildSyncPlan(s, l, new Map([[10, { aired: 30 }]]), none)
  ok(find(p.shows, 10).status, 'watching', 'with the removals the show would drop to Watching…')
  ok(waits(p, l, s), ['shows:many:29'], '…but 29 removals wait for a confirm')
  const held = holdBack(p, l, s).plan
  ok(find(held.shows, 10), { tmdbId: 10, item: show(10), status: 'completed', rating: 9, watchlistRank: null }, 'held back: status stays Completed, the rating still follows Trakt')
  const l2 = lib({ shows: [ls(10, 'completed')], episodes: l.episodes })
  const s2 = snap({ watchedShows: [ts(10, [[1, 1, 1, AT]])] })
  ok(holdBack(buildSyncPlan(s2, l2, new Map([[10, { aired: 30 }]]), none), l2, s2).plan.shows, [], 'held back with nothing else changed → no show write')
}
{
  const prev = { all: '2026-09-01T00:00:00.000Z', shows: { reset_at: null } }
  ok(lastActivitiesChange(prev, { ...prev }), { changed: false, reset: false }, 'same last_activities → nothing changed')
  ok(lastActivitiesChange(prev, { ...prev, all: '2026-09-02T00:00:00.000Z' }), { changed: true, reset: false }, 'all moved → changed')
  ok(lastActivitiesChange(prev, { ...prev, shows: { reset_at: '2026-09-02T00:00:00.000Z' } }), { changed: true, reset: true }, 'a reset_at moved → full mirror even when all did not')
  ok(lastActivitiesChange(null, prev).changed, true, 'no previous state → changed')
}

// ── Big removals wait for a confirm ──────────────────────────────────────────
{
  const l = lib({ movies: Array.from({ length: 40 }, (_, i) => lm(i + 1, 'completed')) })
  const p = buildSyncPlan(snap(), l, new Map(), none)
  ok(losses(p, l), 40, 'an empty Trakt answer would remove everything…')
  ok(waits(p, l), ['films:empty:40'], '…so it waits for a confirm')
  ok(losses(holdBack(p, l, snap()).plan, l), 0, 'and runs without removals meanwhile')
  const asked = holdBack(p, l, snap()).held
  ok([asked[0].count, asked[0].ids.length, asked[0].ids.includes('40')], [40, 40, true], 'the question remembers which films')
  ok(waits(p, l, snap(), askedAbout(asked)), [], 'the owner says yes to the 40: they go')
  const yes = (what, ids, why = 'many') => askedAbout([{ what, why, count: ids.length, ids: ids.map(String) }])
  const to39 = holdBack(p, l, snap(), { approved: yes('films', l.movies.slice(1).map(m => m.tmdbId)) })
  ok([to39.plan.movieDeletes.length, to39.held.map(h => h.ids.join())], [39, ['1']], 'a yes to 39 takes those 39; the one it did not name is asked about')
  ok(waits(p, l, snap(), yes('filmRatings', [1, 2, 3])), ['films:empty:40'], '…a yes about something else covers nothing')
  ok(waits(p, l, snap({ short: ['films'] }), askedAbout(asked)), ['films:short:40'], 'a yes never covers a list that stopped early')
  ok(askedAbout([{ what: 'films', why: 'short', count: 1, ids: ['1'] }]).size, 0, '…nor is one asked about')
  const noIds = snap({ watchedMovies: [1, 2, 3].map(id => ({ item: { ...movie(id), ids: { ...ids(id), tmdb: null } }, plays: 1, lastWatchedAt: AT })) })
  ok(waits(buildSyncPlan(noIds, l, new Map(), none), l, noIds), ['films:empty:40'], 'a list of rows without any TMDB id is no list')
  const small = buildSyncPlan(snap({ watchedMovies: l.movies.slice(2).map(m => tm(m.tmdbId)) }), l, new Map(), none)
  ok([losses(small, l), waits(small, l, snap({ watchedMovies: [tm(3)] }))], [2, []], 'a couple of removals go through')
}

// ── An empty answer is not "all removed" (24.12.2026) ────────────────────────
{
  ok(EMPTY_ANSWER_HERE, 3, 'the same number as the notes\' outage rule')
  const films = n => Array.from({ length: n }, (_, i) => lm(i + 1, 'completed', { rating: 7 }))
  const wished = n => Array.from({ length: n }, (_, i) => lm(i + 1, 'wishlist', { watchedAt: null }))
  const asks = (s, l) => { const p = buildSyncPlan(s, l, new Map(), none); return [losses(p, l), waits(p, l, s)] }
  ok(asks(snap({ watchlist: [{ item: movie(99), rank: 1, listedAt: null }], ratings: [1, 2, 3].map(id => ({ item: movie(id), rating: 7, ratedAt: null })) }), lib({ movies: films(3) })), [3, ['films:empty:3']], 'no watched film at all while 3 are here: the removals wait, however few')
  ok(asks(snap(), lib({ movies: films(2) })), [2, []], 'two films really removed go through')
  ok(asks(snap({ watchedMovies: [tm(9)] }), lib({ movies: [lm(9), ...wished(4)] })), [4, ['filmWishes:empty:4']], 'an empty watch list while 4 titles are wished for here waits too')
  ok(asks(snap({ watchedMovies: [tm(9)], watchlist: [{ item: movie(1), rank: 1, listedAt: null }] }), lib({ movies: [lm(9), ...wished(4)] })), [3, []], 'a watch list that lost three titles goes through')
  const eps = [1, 2, 3].map(id => le(id, 1, 1)), shows = [1, 2, 3].map(id => ls(id))
  ok(asks(snap(), lib({ shows, episodes: eps })), [3, ['shows:empty:3']], 'no watched show at all while 3 are here waits')
  ok(asks(snap(), lib({ movies: [lm(1, 'dropped')] })), [0, []], 'nothing to remove, nothing to confirm')
  const l = lib({ movies: films(3), shows: [ls(1, 'watching', { rating: 9 })], episodes: [le(1, 1, 1)] })
  const s = snap({ watchedMovies: [1, 2, 3].map(id => tm(id)), watchedShows: [ts(1, [[1, 1, 1, AT]])] })
  const p = buildSyncPlan(s, l, new Map(), none)
  ok(waits(p, l, s), ['filmRatings:empty:3'], 'no film rating at all while 3 films here have one: they wait for the owner')
  const h = holdBack(p, l, s).plan
  ok([h.movies, find(h.shows, 1).rating], [[], null], '…the films keep them meanwhile; the one show rating Trakt no longer has goes')
  ok(holdBack(p, l, s, { approved: askedAbout(holdBack(p, l, s).held) }).plan.movies.map(m => m.rating), [null, null, null], '…and the owner\'s yes clears them')
  const some = buildSyncPlan({ ...s, ratings: [{ item: movie(1), rating: 7, ratedAt: null }] }, l, new Map(), none)
  ok(some.movies.map(m => [m.tmdbId, m.rating]), [[2, null], [3, null]], 'an answer with ratings in it is followed, removals included')
}

// ── A list that stopped early, and films that leave Completed (24.12.2026, the second review) ────────────────────────
{
  const l = lib({ movies: [lm(1, 'completed', { rating: 7, repeatCount: 2 }), lm(2, 'completed', { rating: 7 }), lm(3, 'wishlist', { watchedAt: null, watchlistRank: 1 })] })
  const s = snap({ watchedMovies: [tm(2)], ratings: [{ item: movie(2), rating: 7, ratedAt: null }], short: ['films'] })
  const p = buildSyncPlan(s, l, new Map(), none)
  ok(waits(p, l, s), ['films:short:1'], 'a cut list of watched films holds back its own removal only')
  ok([holdBack(p, l, s).plan.movieDeletes], [[3]], '…while the wish Trakt really dropped goes')
  // On the watch list, or half-watched, as well: the film would leave Completed and lose its date and plays.
  for (const [what, extra, status] of [['on the watch list', { watchlist: [{ item: movie(1), rank: 4, listedAt: null }] }, 'wishlist'], ['half-watched', { playback: [{ item: movie(1), season: null, episode: null, progress: 40, pausedAt: null }] }, 'watching']]) {
    const s1 = snap({ watchedMovies: [tm(2)], ratings: [1, 2].map(id => ({ item: movie(id), rating: id === 1 ? 9 : 7, ratedAt: null })), ...extra, short: ['films'] })
    const p1 = buildSyncPlan(s1, l, new Map(), none)
    const w = find(p1.movies, 1)
    ok([w.status, w.repeatCount, w.watchedAt], [status, 0, null], `a completed film Trakt lists only as ${what} would lose its date and its plays…`)
    ok([...lossesOf(p1, l).get('films').keys()], ['1'], '…so it counts as a removal')
    const kept = find(holdBack(p1, l, s1).plan.movies, 1)
    ok([kept.status, kept.repeatCount, kept.watchedAt, kept.rating], ['completed', 2, AT, 9], '…and held back it keeps both; its new rating still comes in')
  }
  const many = lib({ movies: Array.from({ length: 40 }, (_, i) => lm(i + 1, 'completed', { rating: 7 })) })
  const cleared = snap({ watchedMovies: many.movies.map(m => tm(m.tmdbId)), ratings: many.movies.slice(11).map(m => ({ item: movie(m.tmdbId), rating: 7, ratedAt: null })) })
  ok(waits(buildSyncPlan(cleared, many, new Map(), none), many, cleared), ['filmRatings:many:11'], 'more than max(10, 10 %) ratings cleared at once wait like removals')
  ok(buildSyncPlan(snap({ watchedMovies: [tm(1, 3, null)] }), lib({ movies: [lm(1, 'completed', { repeatCount: 2 })] }), new Map(), none).movies, [], 'a play without its date in the answer takes no date away here')
}

// ── A yes, show by show (24.12.2026, the security review's second pass) ──────
{
  const eps = Array.from({ length: 14 }, (_, i) => le(10, 1, i + 1))
  const l = lib({ shows: [ls(10, 'watching'), ls(11, 'watching')], episodes: [...eps, le(11, 1, 1), le(11, 1, 2)] })
  const lacking = n => snap({ watchedShows: [ts(10, eps.slice(n).map(e => [1, e.episode, 1, AT])), ts(11, [[1, 1, 1, AT], [1, 2, 1, AT]])] })
  const plan = s => buildSyncPlan(s, l, new Map(), none)
  const first = holdBack(plan(lacking(11)), l, lacking(11))
  ok(first.held.map(h => [h.what, h.why, h.ids[0], h.count]), [['shows', 'many', '10:1:1', 11]], 'eleven episodes of one show gone: asked about, by episode')
  ok(holdBack(plan(lacking(11)), l, lacking(11), { approved: askedAbout(first.held) }).plan.episodeDeletes.length, 11, '…a yes takes them')
  const more = holdBack(plan(lacking(12)), l, lacking(12), { approved: askedAbout(first.held), asked: askedAbout(first.held) })
  ok([more.plan.episodeDeletes.length, more.held.map(h => h.count)], [0, [12]], 'a twelfth gone since: a show goes whole or waits whole, so its twelve are asked about')
  const big = holdBack(buildSyncPlan(snap(), lib({ movies: Array.from({ length: 2500 }, (_, i) => lm(i + 1)) }), new Map(), none), lib({ movies: Array.from({ length: 2500 }, (_, i) => lm(i + 1)) }), snap())
  ok([big.held[0].count, big.held[0].more, big.plan.movieDeletes.length], [HELD_IDS_MAX, true, 0], 'one question names at most 2,000 of a list; the others wait with them')
}

// ── What was asked, and what was kept, is not forgotten (24.12.2026, the security review's third pass) ───────────────
{
  const films = (n, o = {}) => lib({ movies: Array.from({ length: n }, (_, i) => lm(i + 1, 'completed', { rating: 7, ...o })) })
  const l = films(40)
  const lists = (watched, ratings = Array.from({ length: 40 }, (_, i) => i + 1), o = {}) => snap({ watchedMovies: watched.map(id => tm(id)), ratings: ratings.map(id => ({ item: movie(id), rating: 7, ratedAt: null })), ...o })
  const upTo = n => Array.from({ length: n }, (_, i) => i + 1)
  const run = (s, known, lb = l, pending = none) => holdBack(buildSyncPlan(s, lb, new Map(), pending, known?.kept?.get('shows')), lb, s, known)
  const said = r => r.held.map(h => `${h.what}:${h.why}:${h.count}`)
  const first = run(lists(upTo(28)))
  const asked = askedAbout(first.held)
  ok(said(first), ['films:many:12'], 'twelve films gone: asked')
  const back = run(lists(upTo(37)), { asked })
  ok([said(back), back.plan.movieDeletes], [['films:many:3'], []], 'nine are back: the other three still wait, though three alone would go')
  ok(said(run(lists(upTo(28).slice(1)), { asked })), ['films:many:13'], 'one more of the same list while the question is open joins it')
  const other = run(lists(upTo(28), upTo(39).slice(0, 28).concat(upTo(40).slice(28, 39))), { asked })
  ok([said(other), find(other.plan.movies, 40)], [['films:many:12'], undefined], 'a rating of a film that waits is no reason to touch the film')
  ok(run(lists(upTo(28), upTo(40).slice(1)), { asked }).plan.movies.map(m => [m.tmdbId, m.rating]), [[1, null]], 'one list\'s open question holds back nothing of another')
  // Keep.
  const { held, kept } = keepHeld(first.held, [])
  ok([held, kept.map(k => [k.what, k.ids.length])], [[], [['films', 12]]], 'Keep: the question is over, its twelve are remembered')
  const quiet = keptIds(kept)
  const day = run(lists(upTo(27)), { kept: quiet })
  ok([said(day), day.plan.movieDeletes, day.kept[0].ids.length], [[], [28], 12], 'one more gone: it goes as on any day, the twelve stay without a word')
  const more = run(lists(upTo(16)), { kept: quiet })
  ok([said(more), more.plan.movieDeletes], [['films:many:12'], []], 'twelve more gone: a question about those twelve only')
  ok(run(lists(upTo(16)), { kept: quiet, asked: askedAbout(more.held), approved: askedAbout(more.held) }).plan.movieDeletes.length, 12, '…whose yes takes only them')
  ok(run(lists(upTo(39)), { kept: quiet }).kept.map(k => k.ids), [['40']], 'what Trakt lists again is not kept any more')
  ok(run(lists(upTo(28)), { kept: quiet }, films(38)).kept[0].ids.length, 10, '…nor what is gone here')
  ok(run(lists(upTo(28)), { kept: quiet }, l, new Set(['movie:40'])).kept[0].ids.length, 12, 'a title left alone for a change of its own is still kept')
  ok(said(run(lists(upTo(37)), { asked }, l, new Set(['movie:40']))), ['films:many:3'], '…and still asked about')
  ok(said(run(lists(upTo(28), undefined, { short: ['films'] }), { asked, approved: asked })), ['films:many:12'], 'a list that stopped early: the question stands, and its yes covers nothing now')
  // More than fits.
  const cap = Array.from({ length: HELD_IDS_MAX }, (_, i) => String(i + 1))
  const full = keepHeld([{ what: 'films', why: 'many', count: 3, ids: ['a', 'b', 'c'] }, { what: 'watches', why: 'short', count: 1, ids: ['w'] }], [{ what: 'films', ids: cap.slice(1) }])
  ok([full.kept[0].ids.length, full.held.map(h => [h.what, h.count])], [HELD_IDS_MAX, [['films', 2], ['watches', 1]]], 'Keep on a full list: what does not fit stays in the question, never forgotten')
  const nameless = askedAbout([{ what: 'films', why: 'many', count: 1, ids: ['40'], more: true }])
  ok([said(run(lists(upTo(37)), { asked: nameless })), run(lists(upTo(37)), { asked: nameless }).plan.movieDeletes], [['films:many:3'], []], 'a question that could not name them all: every one of that list waits')
}

// ── What the card says about it ──────────────────────────────────────────────
{
  const { heldLines, heldQuestion } = require('../src/features/media/trakt/heldText')
  const h = (what, why, count) => ({ what, why, count })
  ok(heldLines(3, [h('films', 'many', 3)]), ['3 removals from Trakt are waiting for your OK.'], 'more than a sync makes by itself')
  ok(heldLines(1), ['1 removal from Trakt is waiting for your OK.'], 'a result stored before the kinds were')
  ok(heldLines(40, [h('filmRatings', 'empty', 30), h('showRatings', 'empty', 10)]), ['Trakt listed no ratings, so yours were kept.'], 'no rating at all')
  ok(heldLines(5, [h('filmRatings', 'empty', 5)]), ['Trakt listed no film ratings, so yours were kept.'], 'only the film ratings')
  ok(heldLines(10, [h('films', 'short', 10)]), ['Trakt’s list stopped early, so 10 items it left out were kept. The next sync reads it again.'], 'a list that stopped early')
  ok(heldLines(0, []), [], 'nothing waits, nothing is said')
  ok(heldQuestion([h('films', 'many', 2), h('watches', 'many', 1), h('shows', 'short', 9)]), { title: 'Remove 3 items here too?', message: 'Trakt no longer has these: 2 films, 1 single watch. Check trakt.tv first: what goes here can only come back by adding it again.' }, 'the question names what would go')
  ok(/Trakt was only down, leave them/.test(heldQuestion([h('filmRatings', 'empty', 5)]).message), true, 'an empty list may be an outage: the question says so')
}

// ── Rewatching (migration 149): a title watched again stays Watching ───────────
{
  // Every aired episode watched (Trakt now has round 2 of S1E1): stays Watching, round kept.
  const l = lib({ shows: [ls(10, 'watching', { rewatchRound: 2 })], episodes: [le(10, 1, 1, 1), le(10, 1, 2)] })
  const s = snap({ watchedShows: [ts(10, [[1, 1, 2, AT], [1, 2, 1, AT]])] })
  const p = buildSyncPlan(s, l, new Map([[10, { aired: 2 }]]), none)
  ok(find(p.shows, 10), undefined, 'a rewatching show with every episode watched is not flipped to Completed')
  const plain = buildSyncPlan(s, lib({ shows: [ls(10, 'watching')], episodes: l.episodes }), new Map([[10, { aired: 2 }]]), none)
  ok(find(plain.shows, 10).status, 'completed', 'the same show without a rewatch round is Completed, as before')
  const paused = buildSyncPlan(s, lib({ shows: [ls(10, 'paused', { rewatchRound: 3 })], episodes: l.episodes }), new Map([[10, { aired: 2 }]]), none)
  ok(find(paused.shows, 10), undefined, 'a paused rewatch stays Paused')
  const dropped = buildSyncPlan(snap({ ...s, dropped: [{ item: show(10) }] }), l, new Map([[10, { aired: 2 }]]), none)
  ok(find(dropped.shows, 10).status, 'dropped', 'dropped on Trakt still wins over a rewatch')
}
{
  const l = lib({ movies: [lm(1, 'watching', { rewatchRound: 2, repeatCount: 0, watchedAt: AT })] })
  const p = buildSyncPlan(snap({ watchedMovies: [tm(1, 1)] }), l, new Map(), none)
  ok(p.movies, [], 'a movie being watched again stays Watching though Trakt has its play')
  const two = buildSyncPlan(snap({ watchedMovies: [tm(1, 2, '2026-02-01T12:00:00.000Z')] }), l, new Map(), none)
  ok([find(two.movies, 1).status, find(two.movies, 1).repeatCount], ['watching', 1], 'its new play comes in; the database finishes the round when the watch lands')
  ok(buildSyncPlan(snap({ watchedMovies: [tm(1, 1)] }), lib({ movies: [lm(1, 'watching')] }), new Map(), none).movies[0].status, 'completed',
    'a Watching movie that is not a rewatch becomes Completed when Trakt has a play, as before')
  const imp = buildImportPlan(snap({ watchedMovies: [tm(1, 1)] }), l, new Map())
  ok(imp.movies[0].status, 'watching', 'the import keeps a rewatch too')
}
// ── The import sends every watch at its own date (migration 149) ──────────────
{
  const l = lib({ shows: [ls(10, 'watching')], episodes: [{ ...le(10, 1, 1, 2), watches: ['2018-10-12T20:00:00.000Z', '2024-12-01T20:00:00.000Z', null] }] })
  const p = buildImportPlan(snap(), l, new Map())
  ok(p.push.history.episodes.map(e => e.watchedAt), ['2018-10-12T20:00:00.000Z', '2024-12-01T20:00:00.000Z', '1970-01-01T00:00:00.000Z'],
    'an app-only episode goes to Trakt once per watch, each at its own date (unknown = the epoch)')
  const m = buildImportPlan(snap(), lib({ movies: [lm(5, 'completed', { repeatCount: 1, watches: ['2020-01-01T12:00:00.000Z', '2021-01-01T12:00:00.000Z'] })] }), new Map())
  ok(m.push.history.movies.map(e => e.watchedAt), ['2020-01-01T12:00:00.000Z', '2021-01-01T12:00:00.000Z'], 'a movie too')
}

console.log(`verify-trakt-sync-plan: ${n} assertions passed`)
