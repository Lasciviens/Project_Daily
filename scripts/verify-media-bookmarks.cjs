#!/usr/bin/env node
/** verify-media-bookmarks.cjs — the weekly report's film bookmark (218's media_bookmarks; owner, 03.12.2026: "a small thing
 *  like a bookmark on the movies that are upcoming or not released yet so it adds to batch api weekly report"): which films
 *  show the toggle, what a write may carry, which date the Bookmarked list shows and its order
 *  (src/features/media/bookmarks/bookmarkRules.ts), and that every way to a film carries the one shared toggle. */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const R = require('../src/features/media/bookmarks/bookmarkRules.ts')
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
let n = 0
const ok = (a, e, label) => { const x = JSON.stringify(a), y = JSON.stringify(e); if (x !== y) { console.error(`FAIL ${label}\n  expected ${y}\n  actual   ${x}`); process.exit(1) } n++ }
const throws = (fn, label) => { let t = false; try { fn() } catch { t = true } ok(t, true, label) }

const today = '2026-12-03'
const un = f => R.isUnreleasedFilm(f, today)
// 1. Which films are not out yet.
ok(un({ releaseDate: '2026-12-18' }), true, 'a release date after today: not out yet')
ok(un({ releaseDate: '2026-12-04' }), true, 'tomorrow: not out yet')
ok(un({ releaseDate: '2026-12-03' }), false, 'out today: out')
ok(un({ releaseDate: '2025-06-01' }), false, 'released last year: out')
ok(un({ releaseDate: '2026-11-20', norwayDate: '2026-12-26' }), true, 'out abroad, the Norwegian cinema date still ahead: not out yet here')
ok(un({ releaseDate: '2026-11-20', norwayDate: '2026-11-27' }), false, 'out in Norway too: out')
ok(un({ releaseDate: '', status: 'In Production' }), true, 'no date yet and TMDB says it is being made: not out yet')
ok(un({ releaseDate: null, status: 'Rumored' }), true, 'rumoured, no date: not out yet')
ok(un({ releaseDate: null, status: 'Released' }), false, 'no date but released: out')
ok(un({ releaseDate: null }), false, 'no date and no status (a search hit): not guessed at')
ok(un({ releaseDate: '2027-05-01', status: 'Canceled' }), false, 'cancelled: never upcoming')
ok(un({ releaseDate: '2026-13-45x' }), false, 'a malformed date is no date')
// 2. The toggle: not out yet, or bookmarked (so it can be taken off).
ok(R.showBookmarkToggle({ releaseDate: '2026-12-18' }, false, today), true, 'upcoming, not bookmarked: shown')
ok(R.showBookmarkToggle({ releaseDate: '2020-01-01' }, false, today), false, 'released, not bookmarked: hidden')
ok(R.showBookmarkToggle({ releaseDate: '2020-01-01' }, true, today), true, 'released but bookmarked: shown, to remove it')
// 3. Its words start with the button's own word (verify-short-buttons) and say what it is for.
ok(R.BOOKMARK_TIP, 'Bookmark for the weekly report', 'the tip and accessible name')
ok(R.BOOKMARKED_TIP.startsWith('Bookmarked for the weekly report'), true, 'the bookmarked tip')
// 4. What a write carries: checked where it enters.
ok(R.cleanBookmarkInput({ tmdbId: 693134, title: '  Dune:\n Part  Three ', posterPath: '/abcDEF123.jpg' }),
  { tmdb_id: 693134, title: 'Dune: Part Three', poster_path: '/abcDEF123.jpg' }, 'a clean row: title trimmed, poster kept')
ok(R.cleanBookmarkInput({ tmdbId: 1, title: 'X', posterPath: 'https://evil.example.com/a.jpg' }).poster_path, null, 'a poster that is not a TMDB path is dropped')
ok(R.cleanBookmarkInput({ tmdbId: 1, title: 'X', posterPath: '/../a.jpg' }).poster_path, null, 'a path with dots is dropped')
ok(R.cleanBookmarkInput({ tmdbId: 1, title: 'y'.repeat(500), posterPath: null }).title.length, 300, 'a long title is cut to 300')
throws(() => R.cleanBookmarkInput({ tmdbId: 0, title: 'X', posterPath: null }), 'id 0 refused')
throws(() => R.cleanBookmarkInput({ tmdbId: 1.5, title: 'X', posterPath: null }), 'a fractional id refused')
throws(() => R.cleanBookmarkInput({ tmdbId: 2 ** 31, title: 'X', posterPath: null }), 'an id over int4 refused')
throws(() => R.cleanBookmarkInput({ tmdbId: 5, title: ' \n ', posterPath: null }), 'an empty title refused')
// 5. The list's date and order.
ok(R.bookmarkDate('2026-12-26', '2026-11-20'), { date: '2026-12-26', norway: true }, 'the Norwegian cinema date first')
ok(R.bookmarkDate(null, '2026-11-20'), { date: '2026-11-20', norway: false }, 'else TMDB\'s release date')
ok(R.bookmarkDate(null, ''), null, 'no date')
ok(R.sortBookmarks([{ title: 'B', date: null }, { title: 'C', date: '2027-01-01' }, { title: 'A', date: null }, { title: 'D', date: '2026-12-10' }], today).map(r => r.title),
  ['D', 'C', 'A', 'B'], 'upcoming nearest first, then undated by title')
ok(R.sortBookmarks([{ title: 'Old', date: '2026-10-01' }, { title: 'None', date: null }, { title: 'Today', date: today }, { title: 'Soon', date: '2026-12-20' }, { title: 'Recent', date: '2026-11-30' }], today).map(r => r.title),
  ['Soon', 'None', 'Today', 'Recent', 'Old'], 'upcoming, then undated, then the ones out (newest out first; out today counts as out)')

// 6. One shared toggle on every way to a film (AGENTS.md: same job, one component).
const toggleUsers = {
  'src/features/media/components/MediaLibraryControls.tsx': 'the film\'s page (in the library and not)',
  'src/features/media/components/PosterTile.tsx': 'every cover',
  'src/features/media/components/ReleaseCalendar.tsx': 'Coming soon',
  'src/features/media/components/FollowingPanel.tsx': 'What\'s new (follows)',
}
for (const [file, where] of Object.entries(toggleUsers)) ok(/<BookmarkToggle\b/.test(read(file)), true, `the toggle on ${where}`)
const coverUsers = ['DiscoveryTabs', 'MediaSearchResults', 'LibraryGrid', 'SimilarRow', 'CollectionListButton', 'ListGrid']
for (const c of coverUsers) ok(/\bbookmark=\{/.test(read(`src/features/media/components/${c}.tsx`)), true, `${c}'s covers pass the film`)
const media = fs.readdirSync(path.join(__dirname, '../src/features/media'), { recursive: true }).filter(f => /\.tsx?$/.test(f))
const owners = media.filter(f => /from\('media_bookmarks'\)/.test(read(`src/features/media/${f}`)))
ok(owners.map(f => f.replace(/\\/g, '/')), ['bookmarks/bookmarksApi.ts'], 'only the api reads or writes media_bookmarks')
ok(/\.delete\(/.test(read('src/features/media/bookmarks/bookmarksApi.ts')), false, 'no raw delete: removing goes through the delete with Undo')
ok(/useRowsDelete\(\{ table: 'media_bookmarks'/.test(read('src/features/media/bookmarks/useBookmarks.ts')), true, 'remove = useRowsDelete')
ok(/missingTable\(error\)\) return \[\]/.test(read('src/features/media/bookmarks/bookmarksApi.ts')), false,
  'a missing media_bookmarks table is an error (NOT_MIGRATED), never an empty list')
// 7. JustWatch's credit where its data shows (TMDB's watch-provider terms: docs/integrations/tmdb.md).
const C = read('src/integrations/tmdb/client.ts')
ok(/JUSTWATCH_CREDIT = 'Streaming data: JustWatch'/.test(C), true, 'one credit text')
// The title popup's (and the notification center's panel's) where to watch is TitleWatchFacts since 21.12.2026.
for (const f of ['src/features/media/components/TitleWatchFacts.tsx', 'src/features/media/components/DiscoverFilters.tsx', 'src/features/media/components/DiscoveryTabs.tsx',
  'src/features/media/components/LibraryFilterSheet.tsx', 'src/features/media/components/LibraryView.tsx', 'src/features/media/components/TonightPicker.tsx'])
  ok(/\{JUSTWATCH_CREDIT\}/.test(read(f)), true, `${f.split('/').pop()} credits JustWatch`)
ok(/streaming_arrival: JUSTWATCH_CREDIT/.test(read('src/features/notifications/components/NotificationList.tsx')), true, 'a streaming_arrival notice credits JustWatch')
ok(/<TitleWatchFacts /.test(read('src/features/media/components/MediaDetailInfo.tsx')), true, 'the title popup shows where to watch through TitleWatchFacts')
// 8. A notice's title opens through one opener: a row in the center and a push's address (/media?tmdb=&type=).
const NL = read('src/features/notifications/components/NotificationList.tsx')
ok(/useOpenNoticeTitle\(\)/.test(NL) && !/kind: 'media'/.test(NL), true, 'the center\'s rows open a title through useOpenNoticeTitle')
ok(/useNoticeTitleLanding\(\)/.test(read('src/features/media/pages/MediaPage.tsx')), true, 'the Media page opens a pushed title')
ok(/noticeTitleFromSearch\(q\)/.test(read('src/features/notifications/hooks/useNoticeLanding.ts')), true, 'the address is checked by noticeTitleFromSearch')
console.log(`verify-media-bookmarks: ${n} assertions passed`)
