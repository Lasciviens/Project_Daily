#!/usr/bin/env node
/*
 * Verification — every watch keeps its own date (migration 149,
 * docs/features/media.md), against the real traktWatchPlan.ts via sucrase:
 * Trakt's per-play history is read and matched play by play onto the watches
 * here (linked plays kept, same-time matches, placeholders replaced in date
 * order, extras added/removed), pending and unsummarised items are left
 * alone, the titles to read are the ones that differ, a removed watch
 * removes exactly one play, and an add + remove still waiting cancel out.
 * A time is a whole minute, as Trakt keeps it since 01.03.2026 (migration 241,
 * docs/integrations/trakt.md): the "Trakt keeps whole minutes" block below.
 */
require('sucrase/register')
const assert = require('node:assert/strict')
const {
  parseHistory, playsByKey, matchItem, buildWatchPlan, historyTargets, summaryKeys, playToRemove, shortHistories, supersededRows, waitBehind,
  cancelledOutboxRows, linkOnlyKeys, sentAddOnTrakt, storedWatchedAt, sameMinute, watchKey, HISTORY_TARGET_MAX,
  localPlays, summaryTitles, titlesAfter, titleItemKeys, watchRemovalsNeedConfirm, tickPlayOnTrakt, osloWatchDay,
} = require('../src/features/media/trakt/traktWatchPlan')

let n = 0
const ok = (actual, expected, msg) => { assert.deepStrictEqual(actual, expected, msg); n++ }

const EPOCH = '1970-01-01T00:00:00.000Z'
const D = d => `${d}T20:00:00.000Z`
const w = (id, at, historyId = null, source = 'app') => ({ id, watchedAt: at, historyId, source })
const play = (historyId, at) => ({ historyId, watchedAt: at })

// ── Reading GET /sync/history ────────────────────────────────────────────────
{
  const rows = [
    { id: 1982346, watched_at: '2014-03-31T09:28:53.000Z', action: 'scrobble', type: 'movie', movie: { title: 'The Dark Knight', ids: { trakt: 4, tmdb: 155 } } },
    { id: 1982347, watched_at: '2014-02-27T09:28:53.000Z', action: 'checkin', type: 'episode', episode: { season: 2, number: 1, ids: { trakt: 251 } }, show: { ids: { trakt: 4, tmdb: 8592 } } },
    { id: 7, watched_at: '2014-02-27T09:28:53.000Z', type: 'episode', episode: { season: 2, number: 1 }, show: { ids: { trakt: 4 } } },
    { id: 'x', watched_at: '2014-02-27T09:28:53.000Z', type: 'movie', movie: { ids: { tmdb: 1 } } },
    { id: 8, watched_at: 'yesterday', type: 'movie', movie: { ids: { tmdb: 1 } } },
    null,
    { id: 9, watched_at: EPOCH, type: 'movie', movie: { ids: { tmdb: 2 } } },
  ]
  const { plays, unreadable } = parseHistory(rows)
  ok(plays.map(p => p.key), ['movie:155', 'ep:8592:2:1', 'movie:2'], 'the blueprint example rows are read; keys match the outbox keys')
  ok(plays[1], { key: 'ep:8592:2:1', kind: 'episode', tmdbId: 8592, season: 2, episode: 1, historyId: 1982347, watchedAt: '2014-02-27T09:28:53.000Z' }, 'an episode play keeps its id and date')
  ok(unreadable, 4, 'a play without a TMDB id, id or date is counted, never guessed')
  ok(parseHistory({ error: 'x' }), { plays: [], unreadable: 0 }, 'a non-list answer reads as nothing')
  ok(playsByKey([...plays, plays[0]]).get('movie:155').length, 1, 'the same play twice (two pages) counts once')
}

// ── Dates ────────────────────────────────────────────────────────────────────
ok(storedWatchedAt('movie', EPOCH), null, 'a movie play on an unknown date is stored as NULL')
ok(storedWatchedAt('episode', '1970-01-01T00:00:00Z'), EPOCH, 'an episode play on an unknown date stays the epoch')
ok(storedWatchedAt('episode', '2018-10-12T20:00:37.456Z'), '2018-10-12T20:00:00.000Z', 'dates are kept to the whole minute (Trakt\'s precision)')
ok(storedWatchedAt('movie', '2018-10-12T20:00:00.000Z'), '2018-10-12T20:00:00.000Z', 'a whole minute stays as it is')
ok(sameMinute(null, EPOCH), true, 'every unknown date is the same')
ok(sameMinute('2026-01-01T12:00:53.900Z', '2026-01-01T12:00:00.000Z'), true, 'the same minute is the same time')
ok(sameMinute('2026-01-01T12:00:59.999Z', '2026-01-01T12:01:00.000Z'), false, 'the next minute is another time')
ok(sameMinute('2026-01-01T13:00:00+01:00', '2026-01-01T12:00:30Z'), true, 'whatever time zone the text is written in')
ok(sameMinute(EPOCH, '2026-01-01T12:00:00.000Z'), false, 'an unknown date is never a known one')

// ── One item: the GoT repair (three placeholders → the three real plays) ────
{
  const local = [w('a', D('2026-01-08'), null, 'backfill'), w('b', D('2026-01-08'), null, 'backfill'), w('c', D('2026-01-08'), null, 'backfill')]
  const plays = [play(11, D('2018-10-12')), play(12, D('2025-01-15')), play(13, D('2026-01-08'))]
  const m = matchItem('episode', local, plays)
  ok(m.inserts, [], 'three placeholders, three plays: nothing to add')
  ok(m.removes, [], 'nothing to remove')
  ok(m.updates.map(u => [u.historyId, u.watchedAt]).sort((x, y) => x[0] - y[0]),
    [[11, D('2018-10-12')], [12, D('2025-01-15')], [13, D('2026-01-08')]], 'every placeholder takes one real play, with its own date')
  ok(m.updates.find(u => u.historyId === 13).id, 'a', 'the one at the same time is matched first')
}
// ── Linked watches stay; a play gone on Trakt goes here; a new one comes in ──
{
  const local = [w('a', D('2018-10-12'), 11, 'trakt'), w('b', D('2024-12-01'), 12, 'trakt'), w('c', D('2026-01-08'), 13, 'trakt')]
  const same = matchItem('episode', local, [play(11, D('2018-10-12')), play(12, D('2024-12-01')), play(13, D('2026-01-08'))])
  ok(same, { updates: [], inserts: [], removes: [] }, 'an item that already matches plans nothing')
  const changed = matchItem('episode', local, [play(11, D('2018-10-12')), play(13, D('2026-01-08')), play(14, D('2026-02-02'))])
  ok(changed.updates, [{ id: 'b', watchedAt: D('2026-02-02'), historyId: 14, source: 'trakt' }], 'a play removed and another added on Trakt: the freed watch takes the new play')
  const fewer = matchItem('episode', local, [play(11, D('2018-10-12'))])
  ok(fewer.removes.sort(), ['b', 'c'], 'plays removed on Trakt are removed here')
  const more = matchItem('episode', local.slice(0, 1), [play(11, D('2018-10-12')), play(15, D('2026-03-03'))])
  ok(more.inserts, [{ watchedAt: D('2026-03-03'), historyId: 15 }], 'a play added on Trakt is added here at its own date')
}
// ── A watch added here (no id yet) is linked by its time ─────────────────────
{
  const local = [w('a', D('2018-10-12'), 11, 'trakt'), w('n', '2026-04-04T12:00:00.000Z')]
  const m = matchItem('episode', local, [play(11, D('2018-10-12')), play(16, '2026-04-04T12:00:00.000Z')])
  ok(m.updates, [{ id: 'n', watchedAt: '2026-04-04T12:00:00.000Z', historyId: 16, source: 'app' }], 'the new watch is linked to its play (same minute), its date untouched — and stays the app\'s')
  // Re-review 1: a rewatch logged in a round on an unknown date, then linked: still the app's (the round counts it by when it was added).
  const r = matchItem('episode', [w('r', EPOCH)], [play(17, EPOCH)])
  ok(r.updates, [{ id: 'r', watchedAt: EPOCH, historyId: 17, source: 'app' }], 'a round watch on an unknown date is linked and stays the app\'s')
}
// ── Movies: unknown dates ────────────────────────────────────────────────────
{
  const m = matchItem('movie', [w('a', null, null, 'backfill'), w('b', null, null, 'backfill')], [play(21, EPOCH), play(22, '1970-01-01T00:00:01.000Z')])
  ok(m.updates.map(u => u.watchedAt), [null, null], 'a movie\'s unknown plays stay unknown (NULL)')
  ok(m.updates.map(u => u.historyId).sort(), [21, 22], 'and each is linked to one play')
}

// ── The plan over every item ─────────────────────────────────────────────────
{
  const local = new Map([
    ['ep:1399:1:1', [w('a', D('2026-01-08'), null, 'backfill')]],
    ['ep:1399:1:2', [w('b', D('2026-01-09'), 5, 'trakt')]],
    ['movie:7', [w('m', D('2020-01-01'), null, 'backfill')]],
  ])
  const plays = new Map([
    ['ep:1399:1:1', [play(1, D('2018-10-12'))]],
    ['ep:1399:1:2', [play(6, D('2026-01-10'))]],
    ['ep:1399:1:3', [play(7, D('2026-01-11'))]],
    ['movie:7', []],
  ])
  const all = new Set(['ep:1399:1:1', 'ep:1399:1:2', 'ep:1399:1:3', 'movie:7'])
  const p = buildWatchPlan({ watched: all, local, plays, read: all, pending: new Set(['ep:1399:1:2']) })
  ok(p.updates, [{ id: 'a', watchedAt: D('2018-10-12'), historyId: 1, source: 'trakt' }], 'a placeholder becomes the real play')
  ok(p.inserts, [{ key: 'ep:1399:1:3', watchedAt: D('2026-01-11'), historyId: 7 }], 'an episode with no watch here gets its plays')
  ok(p.removes, [], 'an item with a change waiting in the outbox is left alone')
  ok(p.skipped, ['movie:7'], 'an item whose history came back empty is left alone, never emptied')
  const unread = buildWatchPlan({ watched: all, local, plays, read: new Set(['ep:1399:1:3']), pending: new Set() })
  ok([unread.updates.length, unread.inserts.length], [0, 1], 'only items whose history was read are matched')
  const gone = buildWatchPlan({ watched: new Set(), local, plays, read: all, pending: new Set() })
  ok(gone, { updates: [], inserts: [], removes: [], skipped: [], held: [] }, 'items Trakt\'s summary no longer lists are the summary plan\'s (held-back guard), not this one\'s')
}

// ── Which titles to read ─────────────────────────────────────────────────────
{
  const ids = (tmdb, trakt = tmdb + 1000) => ({ trakt, slug: null, tmdb, imdb: null, tvdb: null })
  const snap = {
    fetchedAt: D('2026-10-14'), username: 'u', lastActivities: {}, watchlist: [], ratings: [], favorites: [], dropped: [], playback: [],
    watchedMovies: [
      { item: { type: 'movie', ids: ids(7), title: 'M', year: 2020 }, plays: 1, lastWatchedAt: D('2020-01-01') },
      { item: { type: 'movie', ids: ids(8), title: 'N', year: 2020 }, plays: 2, lastWatchedAt: D('2021-01-01') },
    ],
    watchedShows: [
      { item: { type: 'show', ids: ids(1399), title: 'GoT', year: 2011 }, plays: 4, lastWatchedAt: D('2026-01-08'), resetAt: null,
        episodes: [[1, 1, 3, D('2026-01-08')], [1, 2, 1, D('2026-01-09')]] },
      { item: { type: 'show', ids: ids(1400, 0), title: 'No trakt id', year: 2011 }, plays: 1, lastWatchedAt: D('2026-01-08'), resetAt: null,
        episodes: [[1, 1, 1, D('2026-01-08')]] },
    ],
  }
  const linked = (id, at, h) => w(id, at, h, 'trakt')
  const local = new Map([
    ['movie:7', [linked('m', D('2020-01-01'), 1)]],
    ['movie:8', [linked('n', D('2021-01-01'), 2)]],
    ['ep:1399:1:1', [linked('a', D('2018-10-12'), 3), linked('b', D('2024-12-01'), 4), linked('c', D('2026-01-08'), 5)]],
    ['ep:1399:1:2', [w('d', D('2026-01-09'), null, 'app')]],
    ['ep:1400:1:1', [linked('e', D('2026-01-08'), 6)]],
  ])
  const t = historyTargets(snap, localPlays(local), new Set())
  ok([...t.movies], [[8, 1008]], 'a movie with another play count is read (by its Trakt id)')
  ok([...t.shows], [[1399, 2399]], 'a show with a watch not linked to a play yet is read')
  ok(t.needsFull, false, 'every title that needs reading has a Trakt id')
  const pend = historyTargets(snap, localPlays(local), new Set(['movie:8', 'ep:1399:1:2']))
  ok(pend.movies.size + pend.shows.size, 0,
    'items waiting in the outbox are not read for')
  const noId = historyTargets(snap, localPlays(new Map([...local, ['ep:1400:1:1', []]])), new Set())
  ok(noId.needsFull, true, 'a title without a Trakt id can only be covered by reading the whole history')
  ok([...summaryKeys(snap)].sort(), ['ep:1399:1:1', 'ep:1399:1:2', 'ep:1400:1:1', 'movie:7', 'movie:8'], 'the summary\'s items, by key')
  ok(HISTORY_TARGET_MAX, 25, 'up to 25 titles are read one by one')
  ok(watchKey.episode(1399, 1, 2), 'ep:1399:1:2', 'keys are the outbox\'s')
  // A whole-history read goes title by title and resumes where it stopped.
  const titles = summaryTitles(snap)
  ok(titles.map(x => x.key), ['movie:7', 'movie:8', 'show:1399', 'show:1400'], 'the titles in one fixed order')
  ok(titlesAfter(titles, 'movie:8').map(x => x.key), ['show:1399', 'show:1400'], 'the next run starts after the last title done')
  ok(titlesAfter(titles, '').length, 4, 'an empty cursor = from the start')
  ok(titleItemKeys(snap, titles[2]), ['ep:1399:1:1', 'ep:1399:1:2'], 'a show\'s items are its episodes in the summary')
}

// ── A removed watch removes ONE play, never a guessed one ───────────────────
{
  const R = id => ({ kind: 'remove', historyId: id })
  const plays = [play(11, D('2018-10-12')), play(12, D('2024-12-01')), play(13, D('2026-01-08'))]
  const keep = [{ historyId: 11, watchedAt: D('2018-10-12') }, { historyId: 13, watchedAt: D('2026-01-08') }]
  ok(playToRemove({ historyId: 12, watchedAt: D('2024-12-01') }, plays, keep), R(12), 'by its Trakt id')
  ok(playToRemove({ historyId: 99, watchedAt: D('2024-12-01') }, plays, keep), { kind: 'gone' }, 'a play Trakt no longer has: nothing to do')
  ok(playToRemove({ historyId: null, watchedAt: D('2024-12-01') }, plays, keep), R(12), 'not linked yet: the play in that same minute, no other watch there')
  ok(playToRemove({ historyId: null, watchedAt: D('2024-11-30') }, plays, keep), { kind: 'gone' }, 'no play in that minute: nothing to remove — never the nearest one')
  const twins = [play(1, D('2026-01-08')), play(2, D('2026-01-08'))]
  ok(playToRemove({ historyId: null, watchedAt: D('2026-01-08') }, twins, [{ historyId: null, watchedAt: D('2026-01-08') }]), R(2),
    'two plays in one minute, one watch left there: one play goes, one stays for it')
  ok(playToRemove({ historyId: null, watchedAt: D('2026-01-08') }, [play(1, D('2026-01-08'))], [{ historyId: null, watchedAt: D('2026-01-08') }]), { kind: 'wait' },
    'the only play in that minute belongs to the watch that stays: wait')
  ok(playToRemove({ historyId: null, watchedAt: null }, [play(5, EPOCH), play(6, D('2020-01-01'))], []), R(5), 'an unknown date matches Trakt\'s unknown date exactly')

  // Reviewer case 1: Trakt has 2018, 2020 and 2026; the app had three
  // placeholders at 2026 (the one kept date) and one of them was moved.
  const real = [play(21, D('2018-01-01')), play(22, D('2020-01-01')), play(23, D('2026-01-01'))]
  const placeholdersLeft = [{ historyId: null, watchedAt: D('2026-01-01') }, { historyId: null, watchedAt: D('2026-01-01') }, { historyId: null, watchedAt: D('2026-05-05') }]
  ok(playToRemove({ historyId: null, watchedAt: D('2026-01-01') }, real, placeholdersLeft), { kind: 'wait' },
    'a moved placeholder removes nothing (no 2020 removal): it waits until the title is linked')
}

// ── Trakt keeps whole minutes (announcement #694, complete 01.03.2026; migration 241) ──
// A play sent as 20:15:37 is kept as 20:15:00. A watch written before 241 may still carry seconds; from 241 the
// database stores the minute. Either way the watch and its play are the same time.
{
  const R = id => ({ kind: 'remove', historyId: id })
  const SENT = '2026-12-01T20:15:37.000Z' // a watch added here before 241, as it was sent
  const KEPT = '2026-12-01T20:15:00.000Z' // the same play as Trakt keeps it
  const NEXT = '2026-12-01T20:16:00.000Z'

  // Matching. Two watches of one film not linked yet, one play on Trakt: the watch in the play's minute is the play —
  // by the second it found no match, and date order gave the play to the older watch and removed the real one.
  const two = [w('older', '2026-11-20T19:00:05.000Z'), w('sent', SENT)]
  const m = matchItem('movie', two, [play(41, KEPT)])
  ok(m.updates, [{ id: 'sent', watchedAt: KEPT, historyId: 41, source: 'app' }], 'a watch added here with seconds is linked to its play (same minute), and holds Trakt\'s minute')
  ok(m.removes, ['older'], 'the watch Trakt has no play for is the one that goes — not the one just sent')
  ok(matchItem('movie', [w('sent', SENT, 41)], [play(41, KEPT)]), { updates: [], inserts: [], removes: [] },
    'linked and in the same minute: nothing to write (no update on every pull)')
  ok(matchItem('movie', [w('min', KEPT)], [play(41, KEPT)]).updates, [{ id: 'min', watchedAt: KEPT, historyId: 41, source: 'app' }],
    'a watch stored at the minute (241) is linked to its play')
  ok(matchItem('movie', [w('a', SENT)], [play(42, NEXT)]).updates, [{ id: 'a', watchedAt: NEXT, historyId: 42, source: 'app' }],
    'a play in another minute is still paired in date order, and Trakt\'s date wins (unchanged)')
  // Date order is by the minute: two plays in one minute keep the order Trakt gave them.
  const order = matchItem('episode', [w('p1', D('2020-01-01'), null, 'backfill'), w('p2', D('2020-01-01'), null, 'backfill')],
    [play(52, '2019-05-05T10:00:00.000Z'), play(51, '2019-05-05T10:00:00.000Z')])
  ok(order.updates.map(u => [u.id, u.historyId]), [['p1', 52], ['p2', 51]], 'plays in one minute pair up in the order they came (a stable sort)')

  // linkOnly (a title whose single-play remove waits for the ids): by the second such a watch was not linked at all.
  const only = matchItem('movie', two, [play(41, KEPT)], { linkOnly: true })
  ok(only, { updates: [{ id: 'sent', watchedAt: SENT, historyId: 41, source: 'app' }], inserts: [], removes: [] },
    'linkOnly: the watch is linked by its minute — no date moved, nothing added or removed')

  // Removing a watch added here before a pull linked it: its play is the one in its minute (it answered "gone already").
  ok(playToRemove({ historyId: null, watchedAt: SENT }, [play(41, KEPT)], []), R(41), 'a watch added here with seconds, removed before a pull linked it: its play in that minute goes')
  ok(playToRemove({ historyId: null, watchedAt: KEPT }, [play(41, KEPT)], []), R(41), 'the same for a watch stored at the minute (241)')
  ok(playToRemove({ historyId: null, watchedAt: SENT }, [play(42, NEXT)], []), { kind: 'gone' }, 'a play in the next minute is another play: nothing is removed, never the nearest')
  ok(playToRemove({ historyId: null, watchedAt: '2026-12-01T20:15:59.999Z' }, [play(42, NEXT)], []), { kind: 'gone' }, 'not even one a millisecond away')
  // As safe as before: never a play another watch here still claims, at most one, nothing when it cannot tell.
  ok(playToRemove({ historyId: null, watchedAt: SENT }, [play(41, KEPT)], [{ historyId: 41, watchedAt: KEPT }]), { kind: 'gone' },
    'the only play in that minute is linked to a watch that stays: never that one')
  ok(playToRemove({ historyId: null, watchedAt: SENT }, [play(41, KEPT)], [{ historyId: null, watchedAt: '2026-12-01T20:15:05.000Z' }]), { kind: 'wait' },
    'the only play in that minute may be an unlinked watch\'s that stays (same minute): it cannot tell, so it waits')
  ok(playToRemove({ historyId: null, watchedAt: SENT }, [play(41, KEPT), play(43, KEPT)], [{ historyId: 43, watchedAt: KEPT }]), R(41),
    'two plays in that minute, one linked to a watch that stays: the other one')
  ok(playToRemove({ historyId: null, watchedAt: SENT }, [play(41, KEPT), play(43, KEPT), play(44, KEPT)], []), R(44),
    'several open plays in that minute: one remove names one play')
  ok(playToRemove({ historyId: null, watchedAt: SENT }, [play(41, KEPT), play(43, KEPT)],
    [{ historyId: null, watchedAt: KEPT }, { historyId: null, watchedAt: '2026-12-01T20:15:45.000Z' }]), { kind: 'wait' },
    'as many unlinked watches left in that minute as plays there: wait')
  ok(playToRemove({ historyId: 41, watchedAt: '2020-01-01T00:00:00.000Z' }, [play(41, KEPT)], []), R(41), 'a linked watch is still removed by its id, whatever its date')
  // Two watches added in one minute that Trakt kept as one play (it may deduplicate item + minute): the first remove
  // waits; once the pull has linked the watch that stays, the removed one's play is gone already.
  ok(playToRemove({ historyId: null, watchedAt: SENT }, [play(41, KEPT)], [{ historyId: null, watchedAt: '2026-12-01T20:15:50.000Z' }]), { kind: 'wait' },
    'two watches in one minute, one play on Trakt: the remove waits for the link')
  ok(playToRemove({ historyId: null, watchedAt: SENT }, [play(41, KEPT)], [{ historyId: 41, watchedAt: KEPT }]), { kind: 'gone' },
    'then the play belongs to the watch that stays: nothing is removed')

  // The outbox: deleted, then Undo before the drain — the watch comes back at its minute (241 stores it so).
  ok(cancelledOutboxRows([
    { id: 'x', op: 'history_remove_play', payload: { watch_id: 'W7', history_id: 77, watched_at: SENT } },
    { id: 'y', op: 'history_add', payload: { watch_id: 'W7', watched_at: KEPT } },
  ]), ['x', 'y'], 'a remove, then an add of the same watch in the same minute: both go, Trakt keeps the play it has')
  ok(cancelledOutboxRows([
    { id: 'x', op: 'history_remove_play', payload: { watch_id: 'W7', history_id: 77, watched_at: SENT } },
    { id: 'y', op: 'history_add', payload: { watch_id: 'W7', watched_at: NEXT } },
  ]), [], 'an add in another minute is a real re-date: both are sent')

  // Which titles to read: the latest date is compared by the minute, so a watch written before 241 asks for no read.
  const ids = (tmdb, trakt = tmdb + 1000) => ({ trakt, slug: null, tmdb, imdb: null, tvdb: null })
  const snap = { watchedMovies: [{ item: { type: 'movie', ids: ids(9) }, plays: 2, lastWatchedAt: KEPT }], watchedShows: [] }
  const mine = localPlays(new Map([['movie:9', [w('a', D('2020-01-01'), 1, 'trakt'), w('b', SENT, 2)]]]))
  ok(mine.get('movie:9'), { count: 2, latest: SENT, unlinked: false }, 'the latest watch of an item (by the minute)')
  ok(historyTargets(snap, mine, new Set()).movies.size, 0, 'the same count and the same latest minute: nothing to read')
  ok(historyTargets({ ...snap, watchedMovies: [{ ...snap.watchedMovies[0], lastWatchedAt: NEXT }] }, mine, new Set()).movies.size, 1,
    'another latest minute on Trakt: the title is read')

  // Nothing matches by the second any more — in the module, or in the copy the edge function runs.
  const fs = require('node:fs')
  const path = require('node:path')
  const src = fs.readFileSync(path.join(__dirname, '../src/features/media/trakt/traktWatchPlan.ts'), 'utf8')
  const fn = fs.readFileSync(path.join(__dirname, '../supabase/functions/trakt-api/index.ts'), 'utf8')
  ok([src, fn].map(t => /sameSecond|secondOf|\/ 1000\) \* 1000/.test(t)), [false, false], 'no by-the-second helper is left in traktWatchPlan.ts or in trakt-api')
  const helper = fn.slice(fn.indexOf('async function addsOnTrakt'), fn.indexOf('const isRefusal'))
  ok(/const own = all\.findIndex\(w => w\.historyId == null && sameMinute\(w\.watchedAt, \(p\.watched_at as string\) \?\? null\)\)/.test(helper), true,
    'the drain knows a tick\'s own watch by its minute')
}

// ── A remove waiting for the ids never keeps its title unlinked (re-review 2) ─
{
  const key = 'ep:1399:1:3'
  const T = D('2026-01-10')
  // One watch at T removed (its remove waits); the other one at T is still unlinked; Trakt has two plays there.
  const plays = [play(31, T), play(32, T), play(33, D('2018-05-01'))]
  const local = new Map([[key, [w('k', T), w('o', D('2018-05-01'), null, 'backfill')]]])
  const outbox = [{ op: 'history_remove_play', item_key: key }, { op: 'history_add', item_key: 'ep:1399:1:4' }, { op: 'history_remove_play', item_key: 'ep:1399:1:4' }]
  const linkOnly = linkOnlyKeys(outbox)
  ok([...linkOnly], [key], 'an item whose only waiting row is a single-play remove is linked, not left alone')
  const p = buildWatchPlan({ watched: new Set([key]), local, plays: new Map([[key, plays]]), read: new Set([key]), pending: new Set([key]), linkOnly })
  ok(p.updates.map(u => [u.id, u.historyId, u.watchedAt]), [['k', 31, T], ['o', 33, D('2018-05-01')]], 'its watches are linked by the same minute, no date moved')
  ok([p.inserts.length, p.removes.length], [0, 0], 'nothing added or removed while the remove waits')
  ok(playToRemove({ historyId: null, watchedAt: T }, plays, [{ historyId: 31, watchedAt: T }, { historyId: 33, watchedAt: D('2018-05-01') }]), { kind: 'remove', historyId: 32 },
    'once linked, the waiting remove names its play')
  const targets = historyTargets({ watchedMovies: [], watchedShows: [{ item: { ids: { tmdb: 1399, trakt: 1390 } }, episodes: [[1, 3, 2, T]] }] },
    new Map([[key, { count: 2, latest: T, unlinked: true }]]), new Set([key]), linkOnly)
  ok([...targets.shows.keys()], [1399], 'and its title is read for that')
}

// ── Cancelled before anything is sent ────────────────────────────────────────
{
  const rows = [
    { id: 'r1', op: 'history_add', payload: { watch_id: 'W1', watched_at: D('2026-01-01') } },
    { id: 'r2', op: 'history_add', payload: { watch_id: 'W2' } },
    { id: 'r3', op: 'history_remove_play', payload: { watch_id: 'W1', history_id: null, watched_at: D('2026-01-01') } },
    { id: 'r4', op: 'history_add', payload: { watch_id: 'W1', watched_at: D('2026-02-02') } },
    { id: 'r5', op: 'history_remove_play', payload: { watch_id: 'W3', history_id: 5, watched_at: D('2025-01-01') } },
    { id: 'r6', op: 'history_remove', payload: { type: 'episode' } },
  ]
  ok(cancelledOutboxRows(rows), ['r1', 'r3'], 'a re-dated watch whose first add never left: only the new date is sent')
  ok(cancelledOutboxRows([rows[4]]), [], 'a remove of a play already on Trakt is sent')
  // Reviewer case 2: an add that failed (still waiting, retry later), then the watch is removed.
  ok(cancelledOutboxRows([
    { id: 'a', op: 'history_add', payload: { watch_id: 'W9', watched_at: D('2026-03-03') } },
    { id: 'b', op: 'history_remove_play', payload: { watch_id: 'W9', history_id: null, watched_at: D('2026-03-03') } },
  ]), ['a', 'b'], 'a failed add then its remove: both go, nothing unrelated is removed')
  // Re-review E2: remove(W) … whole-item remove … add(W) (two Undos in reverse order): no pair across it.
  ok(cancelledOutboxRows([
    { id: 'r1', op: 'history_remove_play', item_key: 'ep:1399:1:3', payload: { watch_id: 'W', history_id: 55, watched_at: D('2026-01-10') } },
    { id: 'x', op: 'history_remove', item_key: 'ep:1399:1:3', payload: { type: 'episode' } },
    { id: 'a2', op: 'history_add', item_key: 'ep:1399:1:3', payload: { watch_id: 'W2', watched_at: D('2025-01-01') } },
    { id: 'a1', op: 'history_add', item_key: 'ep:1399:1:3', payload: { watch_id: 'W', watched_at: D('2026-01-10') } },
  ]), [], 'a whole-item remove between a remove and an add of one watch: none of them cancel')
  // Reviewer case 3: deleted, then Undo before the drain (the same watch in the same minute).
  ok(cancelledOutboxRows([
    { id: 'x', op: 'history_remove_play', payload: { watch_id: 'W7', history_id: 77, watched_at: D('2025-05-05') } },
    { id: 'y', op: 'history_add', payload: { watch_id: 'W7', watched_at: '2025-05-05T20:00:00+00:00' } },
  ]), ['x', 'y'], 'delete then Undo before the drain: no removal, no duplicate play')
  ok(cancelledOutboxRows([
    { id: 'x', op: 'history_remove_play', payload: { watch_id: 'W7', history_id: 77, watched_at: D('2025-05-05') } },
    { id: 'y', op: 'history_add', payload: { watch_id: 'W7', watched_at: D('2025-06-06') } },
  ]), [], 'a remove then an add at ANOTHER date is a real re-date: both are sent')
  ok(cancelledOutboxRows([
    { id: '1', op: 'history_remove_play', payload: { watch_id: 'W', history_id: 1, watched_at: D('2025-01-01') } },
    { id: '2', op: 'history_add', payload: { watch_id: 'W', watched_at: D('2025-02-02') } },
    { id: '3', op: 'history_remove_play', payload: { watch_id: 'W', history_id: null, watched_at: D('2025-02-02') } },
    { id: '4', op: 'history_add', payload: { watch_id: 'W', watched_at: D('2025-01-01') } },
  ]).sort(), ['1', '2', '3', '4'], 'moved and moved back before the drain: Trakt is left alone')
}

// ── What waits for what in the outbox (24.12.2026, the security review's second pass) ─────────────────────────────────
{
  const c = (id, op, watch, key = 'movie:1') => ({ id, op, item_key: key, payload: watch ? { watch_id: watch } : {} })
  const behind = (rows, stuck) => [...waitBehind(rows, r => stuck.includes(r.id))]
  ok(behind([c('a', 'history_add', 'w1'), c('b', 'history_remove_play', 'w1'), c('d', 'history_add', 'w2')], ['a']), ['a', 'b'], 'a watch\'s removal waits for its add; another watch of the film does not')
  ok(behind([c('a', 'history_add', 'w1'), c('b', 'history_remove'), c('d', 'history_add', 'w2')], ['a']), ['a', 'b', 'd'], 'the whole film unmarked waits for it, and what comes after that waits too')
  ok(behind([c('a', 'watchlist_add'), c('b', 'history_add', 'w1'), c('d', 'rating_add')], ['a']), ['a'], 'a place on the watch list Trakt refuses holds back no watch and no rating')
  ok(behind([c('a', 'history_add', 'w1'), c('b', 'history_add', 'w1', 'movie:2')], ['a']), ['a'], 'another film never waits')
  ok(supersededRows([c('a', 'watchlist_add'), c('b', 'rating_add'), c('d', 'watchlist_remove'), c('e', 'history_add', 'w1'), c('f', 'history_add', 'w2'), c('g', 'rating_add', null, 'movie:2'), c('h', 'note_set'), c('i', 'note_set')]), ['a'],
    'of a state only the last change is sent; watches, notes and other films are left alone')
}

// ── A history that may lack plays (24.12.2026, the second review) ────────────
{
  const mine = [w('a', D('2021-01-01'), 1), w('b', D('2022-01-01'), 2), w('c', D('2023-01-01'))]
  const cut = matchItem('movie', mine, [play(3, D('2024-01-01'))], { short: true })
  ok([cut.updates, cut.inserts, cut.removes, cut.held.length], [[], [], [], 2], 'one play of a cut history: no watch goes, no date moves; what the whole one would have removed is named')
  const more = matchItem('movie', [w('a', D('2021-01-01'), 1)], [play(1, D('2021-01-01')), play(3, D('2024-01-01'))], { short: true })
  ok([more.inserts.length, more.held], [1, []], 'a play more than here is still added when every watch here has its own')
  const film = tmdb => ({ type: 'movie', ids: { trakt: tmdb, tmdb } })
  const s = { watchedMovies: [{ item: film(1), plays: 4 }, { item: film(2), plays: 1 }], watchedShows: [{ item: film(9), episodes: [[1, 1, 2, null], [1, 2, 1, null]] }] }
  const titles = [{ key: 'movie:1', kind: 'movie', tmdb: 1, trakt: 1 }, { key: 'movie:2', kind: 'movie', tmdb: 2, trakt: 2 }, { key: 'show:9', kind: 'show', tmdb: 9, trakt: 9 }]
  const plays = new Map([['movie:1', [play(1, D('2021-01-01'))]], ['movie:2', [play(2, D('2021-01-01'))]], ['ep:9:1:1', [play(3, D('2021-01-01'))]], ['ep:9:1:2', [play(4, D('2021-01-01'))]]])
  ok([...shortHistories(s, titles, plays, new Set())].sort(), ['ep:9:1:1', 'movie:1'], 'fewer plays than Trakt\'s own summary counts: that history is short')
  ok([...shortHistories(s, titles, plays, new Set(['movie:2']))].sort(), ['ep:9:1:1', 'movie:1', 'movie:2'], '…and so is one from a list that stopped early')
}

// ── A pull never removes many watches by itself ──────────────────────────────
{
  ok(watchRemovalsNeedConfirm(10, 50), false, 'up to 10 removals go through')
  ok(watchRemovalsNeedConfirm(11, 50), true, 'more than max(10, 10 %) wait for a confirm')
  ok(watchRemovalsNeedConfirm(200, 3000), false, '10 % of a big history is still allowed')
  ok(watchRemovalsNeedConfirm(301, 3000), true, 'past it, they wait')
}

// ── A done movie plan's watch (216): the echo, and a play Trakt already has that day ──
{
  // The tick wrote a watch at 21:30 Oslo (20:30 UTC); its add reached Trakt; the pull reads it back (the echo).
  const tick = '2026-11-28T20:30:00.000Z'
  const echo = matchItem('movie', [w('old', D('2024-05-05'), 5001), w('t', tick)], [play(5001, D('2024-05-05')), play(7001, tick)])
  ok(echo, { updates: [{ id: 't', watchedAt: tick, historyId: 7001, source: 'app' }], inserts: [], removes: [] },
    'the echo of the tick\'s own play links that watch (same minute): no second watch, its date kept, still the app\'s')
  // The owner marked the film on Trakt at 18:00 Oslo the same day, then ticked the plan before a pull.
  const owners = play(6001, '2026-11-28T17:00:00.000Z')
  ok(osloWatchDay('2026-11-28T23:30:00.000Z'), '2026-11-29', 'the day is Oslo\'s (00:30 on the 29th there)')
  ok(osloWatchDay(EPOCH), '', 'an unknown date has no day')
  ok(tickPlayOnTrakt({ watchedAt: tick }, [owners], []), true, 'Trakt has a play of the film that day: the tick\'s add is not sent')
  ok(tickPlayOnTrakt({ watchedAt: tick }, [play(6002, '2026-11-27T20:00:00.000Z')], []), false, 'a play the day before is another watch: sent')
  ok(tickPlayOnTrakt({ watchedAt: tick }, [play(5001, D('2024-05-05')), owners], [{ historyId: 5001, watchedAt: D('2024-05-05') }]), true,
    'a rewatch: the 2024 play is the old watch\'s; the one today is the owner\'s mark')
  ok(tickPlayOnTrakt({ watchedAt: tick }, [owners], [{ historyId: 6001, watchedAt: owners.watchedAt }]), false,
    'today\'s play already belongs to another watch here (linked): the tick\'s is a second one, sent')
  ok(tickPlayOnTrakt({ watchedAt: tick }, [owners], [{ historyId: null, watchedAt: '2026-11-28T15:00:00.000Z' }]), false,
    'an unlinked watch here that day accounts for that play: sent')
  ok(tickPlayOnTrakt({ watchedAt: tick }, [play(7001, tick)], []), true, 'its own play already there (a retry after a lost answer): not sent twice')
  ok(tickPlayOnTrakt({ watchedAt: null }, [owners], []), false, 'no date: never held back')
  // An episode: the same rule over that episode's plays (keyed ep:<show>:<season>:<episode>, read per show).
  const epPlays = parseHistory([{ id: 8001, watched_at: '2026-11-28T18:00:00.000Z', type: 'episode', episode: { season: 1, number: 3 }, show: { ids: { tmdb: 4242 } } }]).plays
  ok(tickPlayOnTrakt({ watchedAt: tick }, epPlays.filter(x => x.key === 'ep:4242:1:3'), []), true, 'an episode marked on Trakt that day: the tick\'s add is not sent')
  ok(tickPlayOnTrakt({ watchedAt: tick }, epPlays.filter(x => x.key === 'ep:4242:1:4'), []), false, 'another episode\'s play is not this one\'s')
  // After the add is held back, the pull pairs the tick's watch with the owner's play: Trakt's date wins (so an untick keeps it).
  const paired = matchItem('movie', [w('t', tick)], [owners])
  ok(paired.updates, [{ id: 't', watchedAt: owners.watchedAt, historyId: 6001, source: 'app' }], 'the next pull links the tick\'s watch to the owner\'s play, at Trakt\'s time')
}

// The drain looks up a tick's add, known from the ledger only the database writes (never a payload flag), and an add that
// went out before without an answer; every other add is sent as it is.
{
  const fn = require('node:fs').readFileSync(require('node:path').join(__dirname, '../supabase/functions/trakt-api/index.ts'), 'utf8')
  const helper = fn.slice(fn.indexOf('async function addsOnTrakt'), fn.indexOf('const isRefusal'))
  ok(/from\('task_link_effects'\)\.select\('after'\)\.eq\('user_id', userId\)\.in\('effect', \['movie_watched', 'episode_watched'\]\)/.test(helper)
    && /tickPlayOnTrakt\(/.test(helper) && !/\.(delete|update|insert|upsert)\(/.test(helper), true,
    'addsOnTrakt reads the ledger (the user\'s own movie / episode watch rows) and Trakt\'s history, and writes nothing')
  ok(/const check = op === 'history_add' \? await addsOnTrakt\(db, userId, token, batch, deadline, takenAway, picks\)/.test(fn)
    && /calls \+= check\?\.reads \?\? 0/.test(fn) && /outboxBody\(op, send\)/.test(fn)
    && /ids = ids\.filter\(id => !check\.later\.has\(String\(id\)\)\)/.test(fn), true,
    'the drain counts the reads in its call budget, sends every add but the held-back ones, and leaves the unchecked ones for the next run')
  ok(/byTitle\.set\(title/.test(helper) && /if \(Date\.now\(\) >= deadline\) \{ for \(const r of list\) out\.later\.add/.test(helper)
    && /if \(e instanceof TraktError && e\.status === 401\) throw e\s*const refused = [^\n]*\n\s*if \(!refused && list\.some\(wentOut\)\) throw e\s*continue/.test(helper)
    && /traktIdOf\(db, token, type as 'movie' \| 'show', Number\(tmdb\), \(\) => \{ out\.reads\+\+ \}\)/.test(helper)
    && /if \(known > 0\) return known\s*\/\/[^\n]*\n\s*onTraktCall\?\.\(\)\s*const found = \(await get\(/.test(fn), true,
    'one history read per title (its Trakt id lookup counted too), none after the deadline, and a failed read sends a tick\'s add as before (a dead sign-in stops, and so does an add that went out before: it is never sent on a guess)')
}

// ── An add sent before whose answer never came (24.12.2026) ──────────────────
{
  const T = '2026-12-20T20:15:37.000Z'
  ok(sentAddOnTrakt({ watchedAt: T }, [play(1, '2026-12-20T20:15:00.000Z')], []), true, 'a play in its own minute: Trakt has it, not sent again')
  ok(sentAddOnTrakt({ watchedAt: T }, [play(1, '2026-12-20T20:16:00.000Z')], []), false, 'another minute the same day is another watch: sent')
  ok(sentAddOnTrakt({ watchedAt: T }, [play(1, T)], [{ historyId: 1, watchedAt: T }]), false, 'the play of a watch linked here is that watch\'s: sent')
  ok(sentAddOnTrakt({ watchedAt: T }, [play(1, T)], [{ historyId: null, watchedAt: T }]), false, 'another unlinked watch in that minute claims the one play: sent')
  ok(sentAddOnTrakt({ watchedAt: T }, [play(1, T), play(2, T)], [{ historyId: null, watchedAt: T }]), true, 'two plays, one other claim: Trakt has it')
  ok(sentAddOnTrakt({ watchedAt: null }, [play(1, '1970-01-01T00:00:00.000Z')], []), true, 'an unknown date (the epoch on Trakt) is matched too')
  const add = { id: 'a', op: 'history_add', item_key: 'movie:1', payload: { watch_id: 'W', watched_at: T } }, remove = { id: 'r', op: 'history_remove_play', item_key: 'movie:1', payload: { watch_id: 'W', watched_at: T } }
  ok(cancelledOutboxRows([add, remove]), ['a', 'r'], 'an add never sent, then its remove: both go')
  ok(cancelledOutboxRows([{ ...add, sent: true }, remove]), [], 'an add that may have reached Trakt is never dropped with its remove: that play would come back')
  ok(cancelledOutboxRows([{ ...remove, sent: true }, add]), [], 'a remove that may have reached Trakt is never dropped with the add that puts the watch back: that play would be missing')
}

console.log(`verify-trakt-watch-plan: ${n} assertions passed`)
