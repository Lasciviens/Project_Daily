#!/usr/bin/env node
/* Verification — a film or TV notice opened in the notification center (owner, 21.12.2026: "Also notifications like xxx
 * is not streaming in norway it says; where? is it on cinema? anyhting new on cinema? those should show more info when
 * clicked (takes me to notification center) and in notification center it self."; docs/features/notifications.md, "A
 * film or TV notice's panel"):
 *   1. titleFacts (src/features/media/titleFacts.ts) on TMDB's own documented examples and on answers of the wrong
 *      shape: the basics, where to watch grouped (subscription, free, rent, buy; Norway, else Turkey, else the US), the
 *      cinema status (the lead's rule, the builder's 90 days), the newest trailer, a show's next episode, the watch
 *      page's address (built from the id, never the answer's link) and the player's address (a checked key);
 *   2. noticeMedia: the kinds that open a panel, the landed notice kept in its place;
 *   3. the wiring: the push lands in the center on its row (useNoticeLanding → useNoticeFocus → useNoticeFocusLanding),
 *      the row opens into the lazy panel in an ErrorBoundary, an opened row is read when its list goes away (not on
 *      close), the one where-to-watch and cinema answer (TitleWatchFacts) in the panel and the title popup, the one player.
 * Run: node scripts/verify-notice-media-panel.cjs */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const root = path.join(__dirname, '..')
const read = f => fs.readFileSync(path.join(root, f), 'utf8')
const T = require('../src/features/media/titleFacts.ts')
const M = require('../src/features/notifications/noticeMedia.ts')
const K = require('../src/features/notifications/notificationKinds.ts')

let ok = 0, bad = 0
function check(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected)
  if (a === e) { ok++; console.log(`  ✓ ${name}`) } else { bad++; console.log(`  ✗ ${name}\n      got      ${a}\n      expected ${e}`) }
}

// TMDB's own documented example (developer.themoviedb.org/reference/movie-watch-providers, Fight Club 550, its "NO"
// entry, read 21.12.2026), and the release dates example's "NO" entry (…/reference/movie-release-dates).
const NO_PROVIDERS = {
  link: 'https://www.themoviedb.org/movie/550-fight-club/watch?locale=NO',
  rent: [
    { logo_path: '/peURlLlr8jggOwK53fJ5wdQl05y.jpg', provider_id: 2, provider_name: 'Apple TV', display_priority: 6 },
    { logo_path: '/shq88b09gTBYC4hA7K7MUL8Q4zP.jpg', provider_id: 68, provider_name: 'Microsoft Store', display_priority: 9 },
    { logo_path: '/5GEbAhFW2S5T8zVc1MNvz00pIzM.jpg', provider_id: 35, provider_name: 'Rakuten TV', display_priority: 16 },
    { logo_path: '/3QsJbibv5dFW2IYuXbTjxDmGGRZ.jpg', provider_id: 423, provider_name: 'Blockbuster', display_priority: 18 },
    { logo_path: '/dNcz2AZHPEgt4BIKJe56r4visuK.jpg', provider_id: 426, provider_name: 'SF Anytime', display_priority: 19 },
  ],
  buy: [
    { logo_path: '/peURlLlr8jggOwK53fJ5wdQl05y.jpg', provider_id: 2, provider_name: 'Apple TV', display_priority: 6 },
    { logo_path: '/tbEdFQDwx5LEVr8WpSeXQSIirVq.jpg', provider_id: 3, provider_name: 'Google Play Movies', display_priority: 8 },
  ],
  flatrate: [
    { logo_path: '/7rwgEs15tFwyR9NPQ5vpzxTj19Q.jpg', provider_id: 337, provider_name: 'Disney Plus', display_priority: 1 },
    { logo_path: '/emthp39XA2YScoYL1p0sdbAH2WA.jpg', provider_id: 119, provider_name: 'Amazon Prime Video', display_priority: 2 },
    { logo_path: '/cvl65OJnz14LUlC3yGK1KHj8UYs.jpg', provider_id: 76, provider_name: 'Viaplay', display_priority: 4 },
    { logo_path: '/5nECaP8nhtrzZfx7oG0yoFMfqiA.jpg', provider_id: 431, provider_name: 'TV 2 Play', display_priority: 20 },
    { logo_path: '/gKno1uvHwHyhQTKMflDvEqj5oGJ.jpg', provider_id: 578, provider_name: 'Strim', display_priority: 32 },
  ],
}
const NO_RELEASE = { iso_3166_1: 'NO', release_dates: [{ certification: '18', descriptors: [], iso_639_1: '', note: '', release_date: '1999-11-12T00:00:00.000Z', type: 3 }] }
const fightClub = {
  id: 550, title: 'Fight Club', release_date: '1999-10-15', vote_average: 8.438, vote_count: 30000, runtime: 139, poster_path: '/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg',
  overview: 'A ticking-time-bomb insomniac and a slippery soap salesman channel primal male aggression into a shocking new form of therapy.',
  'watch/providers': { results: { AE: { flatrate: [{ provider_id: 119, provider_name: 'Amazon Prime Video', display_priority: 12 }] }, NO: NO_PROVIDERS } },
  release_dates: { results: [{ iso_3166_1: 'US', release_dates: [{ release_date: '1999-10-15T00:00:00.000Z', type: 3 }] }, NO_RELEASE] },
  videos: { results: [] },
}

console.log('1. what a title\'s TMDB answer says for Norway (titleFacts)')
check('the basics: name, year, rating with one decimal (only with votes), summary, poster path, a film\'s minutes',
  T.titleBasics(fightClub, 'movie'),
  { name: 'Fight Club', year: '1999', rating: 8.4, votes: 30000, overview: fightClub.overview, posterPath: '/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg', runtime: 139 })
check('…a show: its name and first air year, no running time',
  T.titleBasics({ name: 'Fjord Patrol', first_air_date: '2024-03-01', vote_average: 7.04, vote_count: 12, runtime: 50 }, 'tv'),
  { name: 'Fjord Patrol', year: '2024', rating: 7, votes: 12, overview: null, posterPath: null, runtime: null })
check('…an answer of the wrong shape: nothing guessed (a URL poster, a rating with no votes, text with controls, a date that is no day)',
  [T.titleBasics({ title: 'Dune\u202E\u0007\nPart Two', poster_path: 'https://evil.example/p.jpg', vote_average: 9, vote_count: 0, release_date: '2026-02-30' }, 'movie'),
    T.titleBasics(null, 'movie').name, T.titleBasics([1, 2], 'tv').year, T.titleBasics({ title: 42, overview: { x: 1 }, runtime: 1e9 }, 'movie')],
  [{ name: 'Dune Part Two', year: null, rating: null, votes: null, overview: null, posterPath: null, runtime: null }, null, null,
    { name: null, year: null, rating: null, votes: null, overview: null, posterPath: null, runtime: null }])
check('…a long summary is cut with "…"', [T.titleBasics({ overview: 'x'.repeat(2000) }, 'movie').overview.length, T.titleBasics({ overview: 'x'.repeat(2000) }, 'movie').overview.endsWith('…')], [1200, true])

const w = T.whereToWatch(fightClub)
check('where to watch in Norway: subscription, rent and buy (free when TMDB lists it), each by TMDB\'s display priority',
  [w.answered, w.region, w.groups.map(g => [g.way, g.services.map(s => s.name)])],
  [true, 'NO', [['subscription', ['Disney Plus', 'Amazon Prime Video', 'Viaplay', 'TV 2 Play', 'Strim']],
    ['rent', ['Apple TV', 'Microsoft Store', 'Rakuten TV', 'Blockbuster', 'SF Anytime']], ['buy', ['Apple TV', 'Google Play Movies']]]])
check('…each service its id, name and TMDB logo path (never a URL); the answer\'s own link is not kept',
  [w.groups[0].services[0], JSON.stringify(w).includes('themoviedb.org')], [{ id: 337, name: 'Disney Plus', logoPath: '/7rwgEs15tFwyR9NPQ5vpzxTj19Q.jpg' }, false])
check('…free and with ads are one "Free" group; a service listed twice in a group shows once; one without an id or a name is left out; a bad logo is dropped (the name stays, a later listing\'s logo fills it)',
  T.whereToWatch({ 'watch/providers': { results: { NO: {
    ads: [{ provider_id: 9, provider_name: 'Plex', display_priority: 3, logo_path: '/a.jpg' }],
    free: [{ provider_id: 8, provider_name: 'NRK TV', display_priority: 1, logo_path: 'javascript:alert(1)' }, { provider_id: 9, provider_name: 'Plex', display_priority: 3 }],
    flatrate: [{ provider_id: 0, provider_name: 'Zero' }, { provider_id: 5, provider_name: '\u0000 ' }, { provider_id: 6, provider_name: 'Netflix', display_priority: 'x', logo_path: '/../n.jpg' }],
  } } } }).groups,
  [{ way: 'subscription', services: [{ id: 6, name: 'Netflix', logoPath: null }] },
    { way: 'free', services: [{ id: 8, name: 'NRK TV', logoPath: null }, { id: 9, name: 'Plex', logoPath: '/a.jpg' }] }])
check('…at most 12 a group; nothing in Norway, Turkey or the US is "not streaming" (answered, no country); no watch/providers part at all is unknown (never "not streaming")',
  [T.whereToWatch({ 'watch/providers': { results: { NO: { rent: Array.from({ length: 30 }, (_, i) => ({ provider_id: i + 1, provider_name: `S${i}`, display_priority: i })) } } } }).groups[0].services.length,
    T.whereToWatch({ 'watch/providers': { results: { AE: NO_PROVIDERS } } }), T.whereToWatch({ id: 1 }), T.whereToWatch({ 'watch/providers': 'x' })],
  [12, { answered: true, region: null, groups: [] }, { answered: false, region: null, groups: [] }, { answered: false, region: null, groups: [] }])
const only = (results) => T.whereToWatch({ 'watch/providers': { results } })
const sub = (id, name) => ({ flatrate: [{ provider_id: id, provider_name: name, display_priority: 1 }] })
check('one answer for every way in (the popup\'s order before 21.12.2026): Norway when TMDB lists it, else Turkey, else the US — never another country; a country listed with nothing readable is passed over',
  [only({ US: sub(1, 'Hulu'), TR: sub(2, 'BluTV'), NO: sub(3, 'Viaplay') }).region, only({ US: sub(1, 'Hulu'), TR: sub(2, 'BluTV') }).region, only({ US: sub(1, 'Hulu'), GB: sub(4, 'Now') }).region,
    only({ GB: sub(4, 'Now'), AE: sub(5, 'OSN') }).region, only({ NO: { flatrate: [{ provider_id: 0, provider_name: '' }] }, US: sub(1, 'Hulu') }).region,
    only({ US: sub(1, 'Hulu') }).groups[0].services[0].name, T.WATCH_REGIONS],
  ['NO', 'TR', 'US', null, 'US', 'Hulu', ['NO', 'TR', 'US']])
check('the watch page: TMDB\'s (it lists JustWatch\'s link to each service; TMDB\'s API has none per service), built from the title\'s checked id, type and a country of the three; anything else none',
  [T.tmdbWatchUrl('movie', 550), T.tmdbWatchUrl('tv', 1399), T.tmdbWatchUrl('movie', 550, 'US'), T.tmdbWatchUrl('movie', 550, 'GB'), T.tmdbWatchUrl('movie', 550, 'NO&x=1'),
    T.tmdbWatchUrl('movie', '550'), T.tmdbWatchUrl('person', 1), T.tmdbWatchUrl('movie', 1.5), T.tmdbWatchUrl('movie', -2), T.tmdbWatchUrl('movie', 2 ** 31)],
  ['https://www.themoviedb.org/movie/550/watch?locale=NO', 'https://www.themoviedb.org/tv/1399/watch?locale=NO', 'https://www.themoviedb.org/movie/550/watch?locale=US', null, null,
    null, null, null, null, null])
check('the words of the groups: Subscription, Free, Rent, Buy; the ways that cost say prices are on the service (TMDB gives none: never a made-up price)',
  [T.WATCH_WAYS.map(x => x.label), T.pricesNote(w), T.pricesNote({ answered: true, region: 'NO', groups: [{ way: 'buy', services: [] }] }), T.pricesNote({ answered: true, region: 'NO', groups: [{ way: 'rent', services: [] }] }),
    T.pricesNote({ answered: true, region: 'NO', groups: [{ way: 'subscription', services: [] }] }), T.pricesNote({ answered: false, region: null, groups: [] })],
  [['Subscription', 'Free', 'Rent', 'Buy'], 'Rent and buy: prices on the service', 'Buy: prices on the service', 'Rent: prices on the service', '', ''])

const rd = (...dates) => ({ release_dates: { results: [{ iso_3166_1: 'NO', release_dates: dates.map(([day, type]) => ({ release_date: `${day}T00:00:00.000Z`, type })) }] } })
const cs = (raw, today, services = false) => T.cinemaStatus(raw, today, services)
check('the cinema status (a lead decision, 21.12.2026; the 90 days are the builder\'s): the earliest Norwegian theatrical date (type 3), else a limited one (type 2)',
  [cs(fightClub, '2026-12-21'), cs(rd(['2026-12-18', 3], ['2027-01-30', 3]), '2026-12-10'), cs(rd(['2026-12-18', 2]), '2026-12-10'), cs(rd(['2026-12-18', 2], ['2026-12-25', 3]), '2026-12-10')],
  [{ state: 'past', date: '1999-11-12' }, { state: 'upcoming', date: '2026-12-18' }, { state: 'upcoming', date: '2026-12-18' }, { state: 'upcoming', date: '2026-12-25' }])
check('…in cinemas now from its day, until a Norwegian digital release (type 4) has come, it is on a Norwegian service, or 90 days have passed',
  [cs(rd(['2026-12-18', 3]), '2026-12-18'), cs(rd(['2026-12-18', 3]), '2027-03-17'), cs(rd(['2026-12-18', 3]), '2027-03-18'),
    cs(rd(['2026-12-18', 3], ['2027-02-01', 4]), '2027-01-31').state, cs(rd(['2026-12-18', 3], ['2027-02-01', 4]), '2027-02-01').state,
    cs(rd(['2026-12-18', 3]), '2026-12-20', true).state, T.CINEMA_RUN_DAYS],
  [{ state: 'now', date: '2026-12-18' }, { state: 'now', date: '2026-12-18' }, { state: 'past', date: '2026-12-18' }, 'now', 'past', 'past', 90])
check('…no Norwegian date: none (another country\'s, a digital one, a premiere, a broken day do not count); no release_dates part: unknown',
  [cs({ release_dates: { results: [{ iso_3166_1: 'US', release_dates: [{ release_date: '2026-01-01T00:00:00.000Z', type: 3 }] }] } }, '2026-12-21'),
    cs(rd(['2026-12-18', 4], ['2026-11-01', 1]), '2026-12-21'), cs(rd(['2026-02-30', 3]), '2026-12-21'), cs({ release_dates: { results: 'x' } }, '2026-12-21'),
    cs({ id: 1 }, '2026-12-21'), cs(null, '2026-12-21')],
  [{ state: 'none', date: null }, { state: 'none', date: null }, { state: 'none', date: null }, { state: 'none', date: null }, { state: 'unknown', date: null }, { state: 'unknown', date: null }])
check('…in words that state only TMDB\'s dates (never "showing now" from the 90-day guess), DD.MM.YYYY; nothing while unknown',
  [T.cinemaWords({ state: 'upcoming', date: '2026-12-18' }), T.cinemaWords({ state: 'now', date: '2026-12-18' }), T.cinemaWords({ state: 'past', date: '1999-11-12' }),
    T.cinemaWords({ state: 'none', date: null }), T.cinemaWords({ state: 'unknown', date: null })],
  ['Opens in cinemas 18.12.2026', 'In cinemas since 18.12.2026', 'Opened in cinemas 12.11.1999', 'No Norwegian cinema date', ''])
// 22.12.2026 — the digital release (242's notice names this day). TMDB's own example (…/reference/movie-release-dates,
// Fight Club 550, read 22.12.2026): Norway's entry has no type 4 at all; France's has four, noted "VOD", "Prime Video",
// "Netflix", "Disney+" — several of one type in one country, not in date order. FR_RELEASE is that entry shortened, with
// the last digital one's `note` left out (10 of the example's 68 entries carry none).
const FR_RELEASE = { iso_3166_1: 'FR', release_dates: [
  { certification: '16', descriptors: [], iso_639_1: '', note: '', release_date: '1999-11-10T00:00:00.000Z', type: 3 },
  { certification: '', descriptors: [], iso_639_1: '', note: 'Re-release', release_date: '2019-05-15T00:00:00.000Z', type: 3 },
  { certification: '18', descriptors: [], iso_639_1: '', note: 'Prime Video', release_date: '2019-07-18T00:00:00.000Z', type: 4 },
  { certification: '16', descriptors: [], iso_639_1: '', note: 'VOD', release_date: '2011-09-08T00:00:00.000Z', type: 4 },
  { certification: '16', descriptors: [], iso_639_1: '', note: 'Netflix', release_date: '2021-10-01T00:00:00.000Z', type: 4 },
  { certification: '', descriptors: [], iso_639_1: '', release_date: '2021-12-31T00:00:00.000Z', type: 4 },
  { certification: '16', descriptors: [], iso_639_1: '', note: 'DVD', release_date: '2000-11-15T00:00:00.000Z', type: 5 },
] }
const dg = (raw, today, region) => T.digitalRelease(raw, today, region)
check('the digital release: the earliest Norwegian type 4 (Digital) day — TMDB\'s example has none for Norway; several of the type in one country give the earliest',
  [dg(fightClub, '2026-12-22'), dg({ release_dates: { results: [NO_RELEASE, FR_RELEASE] } }, '2026-12-22'), dg({ release_dates: { results: [FR_RELEASE] } }, '2026-12-22', 'FR')],
  [{ state: 'none', date: null }, { state: 'none', date: null }, { state: 'out', date: '2011-09-08' }])
check('…ahead until its day, out from that day on; a cinema, premiere, physical or TV date, another country\'s or a broken day never counts; no release_dates part is unknown',
  [dg(rd(['2027-02-14', 4]), '2027-02-13'), dg(rd(['2027-02-14', 4]), '2027-02-14'), dg(rd(['2027-02-14', 4], ['2027-01-20', 4]), '2027-01-19'),
    dg(rd(['2026-12-18', 3], ['2026-11-01', 1], ['2027-03-01', 5], ['2027-04-01', 6]), '2026-12-22'), dg(rd(['2027-02-30', 4]), '2026-12-22'),
    dg({ release_dates: { results: [{ iso_3166_1: 'NO', release_dates: [{ release_date: '2027-02-14T00:00:00.000Z', type: '4' }] }] } }, '2026-12-22'),
    dg({ release_dates: { results: 'x' } }, '2026-12-22'), dg({ id: 1 }, '2026-12-22'), dg(null, '2026-12-22')],
  [{ state: 'upcoming', date: '2027-02-14' }, { state: 'out', date: '2027-02-14' }, { state: 'upcoming', date: '2027-01-20' },
    { state: 'none', date: null }, { state: 'none', date: null }, { state: 'none', date: null },
    { state: 'none', date: null }, { state: 'unknown', date: null }, { state: 'unknown', date: null }])
check('…in words under its own heading, DD.MM.YYYY; nothing when there is no date',
  [T.digitalWords({ state: 'upcoming', date: '2027-02-14' }), T.digitalWords({ state: 'out', date: '2026-12-22' }), T.digitalWords({ state: 'none', date: null }), T.digitalWords({ state: 'unknown', date: null })],
  ['Comes out 14.02.2027', 'Out since 22.12.2026', '', ''])
check('…and the cinema status reads the same days as before (one reader of the release dates for both)',
  [cs(rd(['2026-12-18', 3], ['2027-02-01', 4]), '2027-02-01'), dg(rd(['2026-12-18', 3], ['2027-02-01', 4]), '2027-02-01')],
  [{ state: 'past', date: '2026-12-18' }, { state: 'out', date: '2027-02-01' }])
check('a TMDB day: only its day part, a real day', [T.tmdbDay('2012-08-28T00:00:00.000Z'), T.tmdbDay('2012-08-28'), T.tmdbDay('2012-02-30'), T.tmdbDay('2012-08-28x'), T.tmdbDay(20120828)],
  ['2012-08-28', '2012-08-28', null, null, null])

const vid = (key, extra) => ({ iso_639_1: 'en', iso_3166_1: 'US', name: `V ${key}`, key, site: 'YouTube', size: 1080, type: 'Trailer', official: true, published_at: '2026-01-01T00:00:00.000Z', id: key, ...extra })
check('the newest trailer: a YouTube Trailer or Teaser, official ones first (218\'s rule), then the newest; a key of YouTube\'s shape only',
  [T.newestTrailer({ videos: { results: [vid('oldOfficial1', { published_at: '2025-01-01T00:00:00.000Z' }), vid('newFan00001', { official: false, published_at: '2026-06-01T00:00:00.000Z' }),
    vid('newOfficial1', { type: 'Teaser', published_at: '2026-03-01T00:00:00.000Z' }), vid('clip0000001', { type: 'Clip', published_at: '2026-09-01T00:00:00.000Z' })] } }),
    T.newestTrailer({ videos: { results: [vid('"><script>'), vid('vimeoKey001', { site: 'Vimeo' }), vid('ab')] } }), T.newestTrailer({ videos: { results: [vid('O-b2VfmmbyA', { official: false, name: undefined })] } }),
    T.newestTrailer({ videos: 'x' }), T.newestTrailer(null)],
  [{ key: 'newOfficial1', name: 'V newOfficial1' }, null, { key: 'O-b2VfmmbyA', name: null }, null, null])
check('the player: YouTube\'s no-cookie host for a checked key only', [T.youTubeEmbedUrl('O-b2VfmmbyA'), T.youTubeEmbedUrl('a/../b?x=1'), T.youTubeEmbedUrl(null)],
  ['https://www.youtube-nocookie.com/embed/O-b2VfmmbyA?autoplay=1', null, null])
check('a show\'s next episode to air (TMDB\'s next_episode_to_air), in the popup\'s words; anything of another shape none',
  [T.nextEpisodeToAir({ next_episode_to_air: { season_number: 3, episode_number: 1, air_date: '2027-03-14' } }), T.nextEpisodeWords({ season: 3, episode: 1, airDate: '2027-03-14' }),
    T.nextEpisodeWords({ season: 2, episode: 5, airDate: null }), T.nextEpisodeToAir({ next_episode_to_air: null }), T.nextEpisodeToAir({ next_episode_to_air: { season_number: '3', episode_number: 1 } }),
    T.nextEpisodeToAir({ next_episode_to_air: { season_number: 3, episode_number: 0, air_date: 'soon' } })],
  [{ season: 3, episode: 1, airDate: '2027-03-14' }, 'S3E1 · 14.03.2027', 'S2E5', null, null, null])

console.log('2. which notices open a panel (noticeMedia)')
const mediaKinds = ['follow_new_title', 'follow_trailer', 'release_reminder', 'season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival', 'digital_release']
check('the film and TV kinds: every kind of the Films & TV group, the one list noticeRoute reads',
  [[...M.NOTICE_MEDIA_KINDS].sort(), K.NOTICE_KINDS.filter(k => k.group === 'media').map(k => k.kind).sort(), M.NOTICE_MEDIA_KINDS === K.NOTICE_MEDIA_KINDS,
    M.isMediaNotice('cinema_date'), M.isMediaNotice('supplement_due'), M.isMediaNotice(null)],
  [[...mediaKinds].sort(), [...mediaKinds].sort(), true, true, false, false])
const r = (id, at) => ({ id, created_at: at })
const rows = [r('c', '2026-12-21T08:00:00+00:00'), r('b', '2026-12-21T06:20:00+00:00'), r('a', '2026-12-20T06:00:00Z')]
check('the notice a push landed on is kept in the list in its place by time (also when older than the page, or read), never twice',
  [M.withFocused(rows, r('x', '2026-12-21T07:00:00.000Z')).map(x => x.id), M.withFocused(rows, r('y', '2026-12-01T00:00:00Z')).map(x => x.id),
    M.withFocused(rows, r('z', '2026-12-22T00:00:00Z')).map(x => x.id), M.withFocused(rows, r('b', '2026-12-21T06:20:00Z')).map(x => x.id),
    M.withFocused(rows, null).map(x => x.id), M.withFocused([], r('q', '2026-12-21T00:00:00Z')).map(x => x.id)],
  [['c', 'x', 'b', 'a'], ['c', 'b', 'a', 'y'], ['z', 'c', 'b', 'a'], ['c', 'b', 'a'], ['c', 'b', 'a'], ['q']])

console.log('3. the wiring')
const landing = read('src/features/notifications/hooks/useNoticeLanding.ts')
const focusHook = read('src/features/notifications/hooks/useNoticeFocusLanding.ts')
const focusStore = read('src/features/notifications/noticeFocus.ts')
const list = read('src/features/notifications/components/NotificationList.tsx')
const panel = read('src/features/notifications/components/NoticeMediaPanel.tsx')
const info = read('src/features/media/components/MediaDetailInfo.tsx')
check('a push to the center hands its checked id to the center (useNoticeFocus) instead of reading it; every other address reads it as before',
  [/if \(id && pathname === '\/notifications'\) focus\(id\)\n\s+else if \(id\) mutate\(id\)/.test(landing), /const id = noticeIdFromSearch\(q\)/.test(landing),
    /create<NoticeFocusState>/.test(focusStore) && !/localStorage|sessionStorage|persist/.test(focusStore)],
  [true, true, true])
check('the center reads the landed notice by its id (the account\'s own rows only): a film or TV notice stays open, any other kind is read at once, an unknown id is let go; only the page asks',
  [/fetchNotices\(\{ limit: 1, tab: 'any', ids: \[id \?\? ''\] \}\)/.test(focusHook), /queryKey: qk\.notifications\.one\(id \?\? ''\)/.test(focusHook),
    /if \(notice === null\) \{ clear\(id\); return \}/.test(focusHook), /if \(!isMediaNotice\(notice\.kind\)\) \{ mutate\(notice\.id\); clear\(id\) \}/.test(focusHook),
    /const focus = useNoticeFocusLanding\(page\)/.test(list), /const rows = withFocused\(feedRows\(feed\.data\?\.pages\), landed\)/.test(list),
    // Its own type on the page: shown and open (collapsed or counted out) while the type filter allows it.
    /const landedIn = focusGroup && \(only === 'all' \|\| only === focusGroup\) \? focusGroup : null/.test(list)
      && /const isOpen = \(g: NoticeGroup\) => single \|\| !collapsed\.has\(g\) \|\| g === landedIn/.test(list)
      && /landed=\{g\.group === landedIn \? focus\.focused : null\}/.test(list) && /const focusGroup = tab === 'unread' && focus\.focused \?/.test(list)],
  [true, true, true, true, true, true, true])
const facts = read('src/features/media/components/TitleWatchFacts.tsx')
const hooks = read('src/features/notifications/hooks/useNotifications.ts')
const leaveHook = read('src/features/notifications/hooks/useOnLeave.ts')
check('a film or TV row opens into its panel (also the landed one, scrolled into view) — never the title popup straight away; Open in the panel is the popup',
  [/const media = NOTICE_MEDIA_KINDS\.has\(n\.kind\)/.test(list), /if \(media\) \{ setOpen\(o => !o\); setOpened\(true\); return \}/.test(list),
    /const \[open, setOpen\] = useState\(\(\) => media && focused\)/.test(list), /rowRef\.current\?\.scrollIntoView\(\{ block: 'nearest' \}\)/.test(list),
    /focused=\{!!focusId && !l\.doses && l\.n\.id === focusId\}/.test(list), /openTitle\(\{ tmdbId: n\.subject_tmdb, mediaType: n\.subject_media \?\? 'movie' \}\)/.test(list),
    (list.match(/openTitle\(/g) || []).length],
  [true, true, true, true, true, true, 1])
check('closing the panel reads nothing; an opened one is read when its list goes away (the lead\'s decision, 21.12.2026) — by its own hook with its own silent reason, never after its own Archive or swipe; the landed notice is let go then',
  [/useOnLeave\(n\.id, media, \(\) => \{\n\s+clearFocus\(n\.id\)\n\s+if \(opened && !settled\.current && \(!n\.acted_at \|\| unread\)\) readOpened\.mutate\(n\.id\)\n\s+\}\)/.test(list),
    /function toggle\(\) \{\n\s+settled\.current = true/.test(list), !/onLeave/.test(panel) && !/act\.mutate|useActOnNotice|readOpened/.test(panel),
    /export function useReadOpenedNotice\(\) \{\n\s+return useMutationWithFeedback\(\{\n\s+action: 'notice_panel_read',\n\s+silent: 'the panel the owner opened showed the notice; it is read once its list is left, and that list is gone',/.test(hooks),
    /pending\.set\(key, window\.setTimeout\(\(\) => \{ pending\.delete\(key\); latest\.current\(\) \}, 0\)\)/.test(leaveHook) && /window\.clearTimeout\(waiting\)/.test(leaveHook)],
  [true, true, true, true, true])
check('the panel loads apart (lazyPart, its own Suspense) and sits in an ErrorBoundary; one JustWatch credit on screen (the row\'s gives way while its panel is open)',
  [/const NoticeMediaPanel = lazyPart\('notice-media-panel', \(\) => import\('\.\/NoticeMediaPanel'\)/.test(list), !/^import .*NoticeMediaPanel/m.test(list),
    /<Suspense fallback=\{[^\n]*\}>\n\s+<NoticeMediaPanel n=\{n\} today=\{today\} onOpen=\{openMediaTitle\} \/>/.test(list),
    /<ErrorBoundary label="Film and TV details" action="notice_media_panel">\n\s+<PanelBody /.test(panel),
    /\{DATA_CREDIT\[n\.kind\] && !\(media && open\) && /.test(list), /const credit = n\.kind === 'streaming_arrival'/.test(panel), (panel.match(/\{credit && <Credit \/>\}/g) || []).length],
  [true, true, true, true, true, true, 3])
check('the panel shows no "what changed" line (the row says it): what\'s new is the next episode and the trailer; the trailer plays right under its row on a phone, scrolled into sight (Reduce Motion: no smooth scroll)',
  [/noticeNews/.test(panel + read('src/features/notifications/noticeMedia.ts')), /Next episode \{nextEpisodeWords\(next\)\}/.test(panel),
    panel.indexOf('tip="Trailer: play it here"') < panel.indexOf('<TrailerFrame') && panel.indexOf('<TrailerFrame') < panel.indexOf('<TitleWatchFacts'),
    /frame\.current\?\.scrollIntoView\(\{ block: 'nearest', behavior: motion \? 'smooth' : 'auto' \}\)/.test(panel), /The title’s details aren’t available\./.test(panel)],
  [false, true, true, true, true])
check('the panel reads TMDB only through the title popup\'s own cached reads (useMovieFull / useTVFull: the browser\'s existing path, asked for once the row opens); a film\'s read brings its release dates',
  [/useMovieFull\(id !== null && type === 'movie' \? id : null\)/.test(panel), /useTVFull\(id !== null && type === 'tv' \? id : null\)/.test(panel), !/tmdbFetch|(?<!re)fetch\(/.test(panel),
    /append_to_response: 'credits,watch\/providers,videos,release_dates'/.test(read('src/features/media/api/tmdbApi.ts'))],
  [true, true, true, true])
check('same job, one component: the cinema and where to watch are TitleWatchFacts, in the panel and the title popup alike (no other provider list there)',
  [/<TitleWatchFacts raw=\{raw\} type=\{type\} id=\{id\} today=\{today\}/.test(panel), /<TitleWatchFacts raw=\{detail\} type=\{isMovie \? 'movie' : 'tv'\} id=\{detail\.id\} today=\{todayStr\(\)\} \/>/.test(info),
    /flatrate|watch\/providers|ProviderLogo|providerCountry/.test(info + panel), /whereToWatch\(raw\)/.test(facts), /cinemaStatus\(raw, today, watch\.region === 'NO'\)/.test(facts)],
  [true, true, false, true, true])
check('the digital release is one of the title\'s facts in that one component (so the panel and the popup both show it): a film only, its own heading, only when TMDB lists a Norwegian date, between the cinema and where to watch',
  [/const digital = type === 'movie' \? digitalRelease\(raw, today\) : null/.test(facts), /const digitalShown = digital\?\.date \? digital : null/.test(facts),
    /<SectionLabel>Digital release in Norway<\/SectionLabel>/.test(facts), /\{digitalWords\(digitalShown\)\}/.test(facts),
    facts.indexOf('<SectionLabel>Cinema in Norway</SectionLabel>') < facts.indexOf('<SectionLabel>Digital release in Norway</SectionLabel>')
      && facts.indexOf('<SectionLabel>Digital release in Norway</SectionLabel>') < facts.indexOf('{watch.answered && <WhereToWatchPart'),
    /if \(!shown && !digitalShown && !watch\.answered\) return null/.test(facts)],
  [true, true, true, true, true, true])
check('…another country\'s services only after "Not streaming in Norway yet", under their own title; each service a plain label (TMDB gives no per-service link and no prices); one link, Offers (never a second "TMDB" beside the popup\'s), to TMDB\'s watch page built from the id',
  [/\{!norway && <p className="text-meta text-fg-2">Not streaming in Norway yet<\/p>\}/.test(facts), /\{!norway && watch\.region && <SectionLabel className="mt-1">Where to watch \(\{watch\.region\}\)<\/SectionLabel>\}/.test(facts),
    facts.indexOf('Not streaming in Norway yet') < facts.indexOf('Where to watch ({watch.region})'), (facts.match(/<a /g) || []).length, (facts.match(/href=\{/g) || []).length,
    /url=\{isTmdbId\(id\) \? tmdbWatchUrl\(type, id, watch\.region \?\? 'NO'\) : null\}/.test(facts), /<a href=\{url\} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"/.test(facts),
    /<span className="chip py-0\.5">/.test(facts), /\{JUSTWATCH_CREDIT\}/.test(facts), (panel.match(/<a /g) || []).length,
    /\n\s+Offers<ExternalLink aria-hidden/.test(facts), /aria-label="Offers: where to watch it, on TMDB \(JustWatch's links to each service; opens a new tab\)"/.test(facts), />\s*TMDB\s*</.test(facts)],
  [true, true, true, 1, 1, true, true, true, true, 0, true, true, false])
check('TMDB\'s answer reaches the screen only through titleFacts: pictures on TMDB\'s fixed host from checked paths, the player from a checked key',
  [/<img src=\{posterUrl\(path, 'w154'\)\}/.test(panel), /<img src=\{posterUrl\(logoPath, 'w92'\)\}/.test(facts), (panel.match(/<img /g) || []).length + (facts.match(/<img /g) || []).length,
    !/\braw\.|as TMDB|dangerouslySetInnerHTML/.test(panel + facts)],
  [true, true, 2, true])
check('one trailer player: TrailerFrame (a checked key on the no-cookie host) in the title popup and the panel, each picking by newestTrailer (only a key that can play shows a button); no other iframe in the app; no 44 px rule',
  [/<TrailerFrame videoKey=\{trailer\.key\} onClose=\{\(\) => setShowTrailer\(false\)\} \/>/.test(info), /<TrailerFrame videoKey=\{trailer\.key\} onClose=\{\(\) => setPlaying\(false\)\} \/>/.test(panel),
    /const trailer = newestTrailer\(detail\)/.test(info), /const trailer = newestTrailer\(raw\)/.test(panel), /Next: \{nextEpisodeWords\(next\)\}/.test(info),
    /const src = youTubeEmbedUrl\(videoKey\)\n\s+if \(!src\) return null/.test(read('src/features/media/components/TrailerFrame.tsx')),
    /min-h-\[44px\]/.test(info + read('src/features/media/components/TrailerFrame.tsx')),
    (() => {
      const files = fs.readdirSync(path.join(root, 'src'), { recursive: true }).filter(f => /\.tsx$/.test(f)).map(f => f.replace(/\\/g, '/'))
      return files.filter(f => /<iframe\b/.test(read(`src/${f}`))).sort()
    })()],
  [true, true, true, true, true, true, false, ['features/media/components/TrailerFrame.tsx']])

console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
