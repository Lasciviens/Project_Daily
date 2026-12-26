#!/usr/bin/env node
/*
 * Verification — people in Media (sucrase, no test framework):
 *   1. who a search means (people.ts → peopleFor): somebody known by those words, never a row of strangers;
 *   2. a person's page: what counts as a role (followRules' own rules, for shows too), each title once, the two orders,
 *      what it opens on, films and shows together (All), and how many you have seen;
 *   3. an id joins TMDB's address only as a whole number, and nothing of TMDB's is drawn as HTML.
 */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const fs = require('node:fs')
const path = require('node:path')
const P = require('../src/features/media/people.ts')
let n = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, JSON.stringify(a), JSON.stringify(b)); process.exit(1) } n++ }

// ── 1. Who a search means ───────────────────────────────────────────────────
eq(['nolan', 'Ola Nordmann', 'jean-luc', "o'brien", 'Åse Ødegård'].map(P.canBeName), [true, true, true, true, true], 'words that can be a name')
eq(['dune 2021', '1984', 'up', 'it', 'wall-e!', '', '   ', 'a b'].map(P.canBeName), [false, false, false, false, false, false, false, false], 'a year, a sign or a word or two of nothing is not asked about')
const who = (id, name, ...votes) => ({ id, name, known_for: votes.map(vote_count => ({ vote_count })) })
const hits = [who(1, 'Christa Nolan', 30000, 20000), who(2, 'Nolan Smith', 12), who(3, 'Dune Berg', 1500), who(4, 'Åse Nolan-Vik', 4000), who(5, 'Ola Nordmann', 60), who(6, 'Ola Nordby', 3), who(7, 'Nolanda Lie', 9000), { id: 8, name: 'Kari Nolan' }]
const found = (q, titles = []) => P.peopleFor(q, hits, titles).map(p => p.id)
eq(found('nolan'), [1, 4], 'one word: a whole word of the name, and only somebody widely known')
eq(found('nola'), [], 'half a word means nobody yet')
eq(found('christa no'), [1], 'two words: each begins a word of the name')
eq(found('ola nord'), [5], '…and not one hardly anybody has seen')
eq(found('ase nolan'), [4], 'accents don\'t matter')
eq([found('dune', [{ title: 'Dune', votes: 12000 }]), found('dune', [{ title: 'Dune Part', votes: 12000 }]), found('dune', [{ title: 'Dune', votes: 40 }])], [[], [3], [3]], 'a title by that very name that more people know wins')
eq(P.peopleFor('nolan', [{ id: '1/../../x', name: 'A Nolan', known_for: [{ vote_count: 9999 }] }, { id: 1.5, name: 'B Nolan', known_for: [{ vote_count: 9999 }] }, { id: 9, name: null, known_for: [{ vote_count: 9999 }] }], []), [], 'an id that is no whole number, or no name, is left out')
eq(P.peopleFor('nolan', Array.from({ length: 20 }, (_, i) => who(i + 1, `P${i} Nolan`, 5000)), []).length, 6, 'one short row')
eq([P.jobOf('Acting'), P.jobOf('Directing'), P.jobOf('Sound'), P.jobOf(undefined)], ['Actor', 'Director', 'Sound', null], 'what they do, in a word')
eq([P.initialsOf('Ola Nordmann'), P.initialsOf('Åse'), P.initialsOf('Jean Luc Berg')], ['ON', 'Å', 'JL'], 'initials')

// ── 2. A person's page ──────────────────────────────────────────────────────
const film = (id, o = {}) => ({ id, media_type: 'movie', title: `Film ${id}`, release_date: '2010-01-01', poster_path: '/p.jpg', genre_ids: [18], vote_count: 100, character: 'Lead', ...o })
const show = (id, o = {}) => ({ id, media_type: 'tv', name: `Show ${id}`, first_air_date: '2012-01-01', poster_path: '/s.jpg', genre_ids: [18], vote_count: 100, character: 'Lead', episode_count: 10, ...o })
const f = P.filmography({
  cast: [film(1), film(1, { character: 'Twin' }), film(2, { character: 'Self' }), film(3, { character: 'Himself (archive footage)' }), film(4, { character: 'Guest (uncredited)' }), film(5, { character: 'Narrator (voice)' }), film(6, { genre_ids: [99] }), film(7, { adult: true }), film(8, { video: true }),
    film(9, { release_date: '', poster_path: null }), film(10, { release_date: '' }), film(11, { title: null }), film('12'), show(20), show(20, { character: 'Twin', episode_count: 30 }), show(21, { character: 'Self - Guest' }), show(22, { genre_ids: [10767], character: 'Host' }), show(23, { genre_ids: [10763] }), { id: 30, media_type: 'person', title: 'X', character: 'Y', poster_path: '/x' }],
  crew: [film(1, { job: 'Director', department: 'Directing', character: undefined }), film(40, { job: 'Producer', department: 'Production' }), film(41, { job: 'Screenplay', department: 'Writing' }), film(41, { job: 'Story', department: 'Writing' }), film(42, { job: 'Second Unit Director', department: 'Directing' }), show(43, { job: 'Creator', department: 'Creator' }), show(44, { job: 'Director', department: 'Directing', episode_count: 1 })],
})
const ids = l => l.map(t => t.tmdbId)
eq(ids(f.movie.acting), [1, 10], 'no self, archive footage, uncredited, narrator, documentary, adult, video or empty stub; one title once')
eq([ids(f.movie.directing), ids(f.movie.writing), ids(f.tv.acting), ids(f.tv.directing), ids(f.tv.writing)], [[1], [41], [20], [44], [43]], 'by role and type; talk shows and the news are no roles')
eq(f.tv.acting[0].episodes, 30, 'the most episodes of one character')
eq(P.filmography(undefined).movie.acting, [], 'no credits at all')
const t = (tmdbId, votes, date, o = {}) => ({ tmdbId, type: 'movie', title: `T${tmdbId}`, posterPath: null, date, language: null, votes, episodes: null, ...o })
eq(ids(P.sortTitles([t(1, 5, '2001-01-01'), t(2, 90, '1990-01-01'), t(3, 50, null)], 'known')), [2, 3, 1], 'known best first')
eq(ids(P.sortTitles([t(1, 5, '2001-01-01'), t(2, 90, '1990-01-01'), t(3, 50, null)], 'new')), [3, 1, 2], 'new ones first, the one without a day before all')
eq(ids(P.sortTitles([t(1, 9000, '2001-01-01', { type: 'tv', episodes: 1 }), t(2, 10, '1990-01-01', { type: 'tv', episodes: 40 })], 'known')), [2, 1], 'a guest part in a famous show comes after the shows they were in')
eq([P.openingRole(f, 'Acting'), P.openingRole(f, 'Directing'), P.openingRole(f, 'Creator'), P.openingRole(f, 'Sound'), P.openingRole(P.filmography({ cast: [show(1)] }), 'Directing')],
  [{ type: 'movie', role: 'acting' }, { type: 'movie', role: 'directing' }, { type: 'movie', role: 'writing' }, { type: 'movie', role: 'acting' }, { type: 'tv', role: 'acting' }], 'opens on what they are known for, or on what there is')
// All: both types together.
eq([P.titlesIn(f, 'all', 'acting'), P.titlesIn(f, 'all', 'writing'), P.titlesIn(f, 'tv', 'acting')].map(l => l.map(x => `${x.type}:${x.tmdbId}`)), [['movie:1', 'movie:10', 'tv:20'], ['movie:41', 'tv:43'], ['tv:20']], 'their films and shows in a role')
const only = P.filmography({ cast: [film(1), film(2)] }), kinds = P.filmography({ cast: [film(1)], crew: [show(5, { job: 'Creator', department: 'Creator' }), show(6, { job: 'Creator', department: 'Creator' })] })
eq([P.roleIn(kinds, 'tv', 'acting'), P.roleIn(kinds, 'all', 'acting'), P.roleIn(kinds, 'movie', 'writing')], ['writing', 'acting', 'acting'], 'the open role stays where there is any of it')
eq([null, 'movie', 'tv', 'all'].map(last => P.openingOn(f, 'Acting', last)), [{ type: 'movie', role: 'acting' }, { type: 'movie', role: 'acting' }, { type: 'movie', role: 'acting' }, { type: 'all', role: 'acting' }], 'opens as before, and on both where All was last picked on this device')
eq([P.openingOn(only, 'Acting', 'all'), P.hasType(only, 'tv'), P.hasType(only, 'all'), P.hasType(P.filmography(null), 'all')], [{ type: 'movie', role: 'acting' }, false, true, false], 'with one type only there is no both')
eq(P.sortTitles([t(1, 50, '2001-01-01'), t(1, 90, '2005-01-01', { type: 'tv', episodes: 20 }), t(2, 70, '2010-01-01'), t(3, 9000, '2011-01-01', { type: 'tv', episodes: 1 })], 'known').map(x => `${x.type}:${x.tmdbId}`), ['tv:1', 'movie:2', 'movie:1', 'tv:3'], 'known best first across both, a guest part last')
eq(P.seenOf([t(1, 0, '2001-01-01'), t(2, 0, '2002-01-01'), t(3, 0, '2030-01-01'), t(4, 0, null)], x => x.tmdbId === 1, '2026-12-24'), { seen: 1, out: 2, coming: 2 }, 'seen of what is out')

// ── 3. Input ────────────────────────────────────────────────────────────────
const code = p => fs.readFileSync(path.join(__dirname, '..', 'src/features/media', p), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
eq(/getPerson = \(id: number\) => \{\s*if \(!Number\.isSafeInteger\(id\) \|\| id <= 0\) return Promise\.reject/.test(code('api/peopleApi.ts')), true, 'a person\'s id joins the address only as a whole number')
for (const p of ['components/PersonPage.tsx', 'components/PeopleRow.tsx', 'components/PersonFace.tsx', 'components/MediaDetailInfo.tsx']) eq(/dangerouslySetInnerHTML|innerHTML/.test(code(p)), false, `${p}: text, never HTML`)
eq(/roleOf[\s\S]*?followRejectReason\(as,/.test(code('people.ts')), true, 'what is not a role is followRules\' to say')
eq((code('components/MediaDetailModal.tsx').match(/<ModalShell/g) ?? []).length, 1, 'a title and a person share one sheet: a second one would break Back')
console.log(`verify-media-people: all ${n} checks passed`)
