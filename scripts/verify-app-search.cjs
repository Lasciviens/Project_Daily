// "Search everything" in the browser (src/features/search): the words of what was found, what a tap opens, the tasks shown
// while the database hasn't answered, and that a search is kept nowhere. The database's half: verify-db-app-search.mjs.
//   node scripts/verify-app-search.cjs
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const assert = require('assert')
const S = require('../src/features/search/searchRules.ts')

let n = 0
const check = (name, ok, detail = '') => { assert.ok(ok, detail ? `${name} — ${detail}` : name); n++ }
const eq = (got, want, name) => check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got))
const src = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')
const code = p => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const ID = '00000000-0000-4000-8000-000000000abc', TODAY = '2026-12-26'
const row = (kind, title, facts = {}, tmdb_id = null) => S.readRow({ kind, id: ID, tmdb_id, title, fit: 1, facts }, TODAY)
const line = (kind, facts) => row(kind, 'X', facts, 7).line

console.log('The words are the ones the features use')
{
  const T = require('../src/features/todo/taskTones.ts'), M = require('../src/features/media/libraryModel.ts'), B = require('../src/features/books/bookTones.ts')
  const G = require('../src/features/games/gamesMeta.ts'), O = require('../src/features/shop/ownModel.ts'), P = require('../src/features/projects/projectModel.ts')
  const { DOMAIN_LABEL } = require('../src/features/todo/domainColors.ts'), TG = require('../src/features/games/test-game/testGameModel.ts')
  const same = (mine, theirs, what, but = {}) => { for (const [k, w] of Object.entries(mine)) eq(w, but[k] ?? theirs[k], `${what}: ${k} is "${w}"`) }
  same(S.STATE_WORDS.task, T.STATUS_LABEL, 'a task')
  same(S.STATE_WORDS.movie, M.BUCKET_LABEL, 'a movie', { upcoming: M.BUCKET_LABEL.coming })
  same(S.STATE_WORDS.tv, M.BUCKET_LABEL, 'a show')
  same(S.STATE_WORDS.book, B.READ_STATUS_LABEL, 'a book')
  same(S.STATE_WORDS.game, G.STATUS_LABEL, 'a game')
  same(S.STATE_WORDS.project, P.STATUS_LABEL, 'a project')
  const { dropped, fulfilled, ...left } = S.STATE_WORDS.shop
  same(left, O.DISPOSAL_LABEL, 'a thing that left')
  check('a thing that left has every way of leaving', Object.keys(O.DISPOSAL_LABEL).every(k => k in left))
  const pills = src('src/features/shop/components/record/useShopRecord.tsx')
  check('a dropped and a fulfilled wish read as on their record', pills.includes(`dropped: { label: '${dropped}'`) && pills.includes(`fulfilled: { label: '${fulfilled}'`) && pills.includes("notKept: { label: 'Not mine to keep'"))
  same(S.DOMAIN_WORDS, DOMAIN_LABEL, 'an area')
  for (const key of ['personal', 'work']) eq(P.AREA_LABEL[key], S.DOMAIN_WORDS[key], `a project's area: ${key}`)
  for (const key of ['psx', 'psvita', 'gc', 'wii', 'wiiu', 'switch', 'n3ds', 'nds', 'snesna', 'gb', 'genesis', 'megadrive', 'segacd', 'saturn', 'dreamcast', 'xbox', 'xbox360', 'fbneo', 'mame', 'androidapps', 'androidgames', 'emulators',
    'ps2', 'ps3', 'psp', 'n64', 'snes', 'nes', 'gba', 'gbc', 'pc', 'something']) {
    eq(line('game', { system: key }), TG.platformInfo(key).short, `the platform ${key} reads as on the Games page`)
  }
}

console.log('The second line: a few facts')
for (const [kind, facts, want] of [
  ['task', { state: 'open', day: '2026-12-28', time: '20:00:00', domain: 'personal' }, '28.12.2026 20:00 · Personal'],
  ['task', { state: 'waiting', domain: 'work' }, 'Waiting · No date · Work'],
  ['task', { state: 'done', day: '2026-12-10', done_at: '2026-12-12T09:00:00+00:00', domain: 'media' }, 'Done 12.12.2026 · Media'],
  ['session', { state: 'open', day: '2026-12-27', domain: 'personal' }, '27.12.2026 · Personal'],
  ['repeat', { time: '07:30:00', rule: { days_of_week: [1, 3], repeat_kind: 'weekly', effective_from: '2026-01-01' } }, 'Every week on Mon and Wed · 07:30'],
  ['repeat', { rule: { days_of_week: [2], repeat_kind: 'weekly', repeat_until: '2025-12-31' } }, 'Ended 31.12.2025'],
  ['repeat', { rule: { days_of_week: [2], repeat_kind: 'weekly', repeat_until: TODAY } }, 'Every week on Tue'],
  ['movie', { state: 'completed', year: 2021 }, '2021 · Completed'], ['movie', { state: 'upcoming' }, 'Coming soon'], ['tv', { state: 'paused', year: 2019 }, '2019 · Paused'],
  ['book', { state: 'reading', author: 'Kari Nordmann' }, 'Kari Nordmann · Reading'],
  ['game', { state: 'backlog', year: 2019, library: 'steam', system: 'steam' }, '2019 · Steam · Backlog'], ['game', { state: 'playing', library: 'retro', system: 'My Console' }, 'My Console · Playing'],
  ['recipe', { category: 'dinner', kcal: 298 }, 'Dinner · 298 kcal'], ['recipe', {}, ''], ['food', { kcal: 41, unit: 'ml' }, '41 kcal per 100 ml'], ['food', { unit: 'g' }, ''],
  ['shop', { state: 'wishlist', list: 'wishlist', kept: true, category: 'Audio' }, 'Wishlist · Audio'], ['shop', { state: 'wishlist', list: 'quick' }, 'Quick list'], ['shop', { state: 'bought', list: 'wishlist', kept: true }, 'Owned'],
  ['shop', { state: 'bought', list: 'wishlist', kept: false }, 'Not mine to keep'], ['shop', { state: 'bought', list: 'wishlist', kept: true, disposal: 'sold' }, 'Sold'], ['shop', { state: 'dropped', list: 'wishlist' }, 'Not any more'],
  ['project', { state: 'on_hold', area: 'work' }, 'On hold · Work'],
  ['wish', { state: 'idea', period: 'This winter', city: 'Tromsø', country: 'Norway' }, 'This winter · Tromsø, Norway'], ['wish', { state: 'done', from: '2026-12-01', to: '2026-12-24' }, 'Done · 01.12.2026 – 24.12.2026'],
  ['date', { type: 'birthday', month: 1, day: 3, year: 1987 }, 'Turns 40 · Sun 03.01.2027'], ['date', { type: 'other', month: 4, day: 25 }, 'Sun 25.04.2027'], ['date', { type: 'birthday', month: 13, day: 40 }, ''],
  ['goal', { year: 2026, tally: 3, target: 20 }, '2026 · 3 of 20'],
  ['diary', { day: '2026-12-21', cut: '…ate blåbær by the lake' }, '…ate blåbær by the lake'],
]) eq(line(kind, facts), want, `${kind}: "${want}"`)
eq(row('diary', null, { day: '2026-12-21', cut: 'x' }).title, 'Mon 21.12.2026', 'a diary row is named by its day')

console.log('What a tap opens')
for (const [kind, facts, want] of [
  ['task', {}, { popup: { kind: 'task', id: ID } }], ['session', {}, { popup: { kind: 'training-session', taskId: ID } }], ['repeat', {}, { popup: { kind: 'schedule-block', id: ID } }],
  ['movie', {}, { popup: { kind: 'media', tmdbId: 7, mediaType: 'movie' } }], ['tv', {}, { popup: { kind: 'media', tmdbId: 7, mediaType: 'tv' } }],
  ['book', {}, { popup: { kind: 'book', id: ID } }], ['game', {}, { popup: { kind: 'game', id: ID } }], ['recipe', {}, { popup: { kind: 'recipe-view', id: ID } }], ['food', {}, { path: `/recipes?food=${ID}` }],
  ['shop', {}, { popup: { kind: 'shop-item', id: ID } }], ['project', {}, { path: `/projects/${ID}` }], ['wish', {}, { popup: { kind: 'wish', id: ID } }],
  ['date', {}, { popup: { kind: 'important-date', id: ID } }], ['goal', { year: 2027 }, { popup: { kind: 'goal', year: 2027, id: ID } }],
  ['diary', { day: '2026-12-21' }, { path: '/daily?date=2026-12-21&view=diary' }],
]) eq(row(kind, 'X', facts, 7).opens, want, `${kind} opens ${JSON.stringify(want)}`)

console.log('An answer is checked field by field')
for (const [name, v] of [['nothing', null], ['a text', 'x'], ['a kind this app doesn\'t know', { kind: 'planet', id: ID, title: 'X', facts: {} }], ['a kind named like an object\'s own', { kind: 'toString', id: ID, title: 'X' }],
  ['an id that is none (it goes into an address)', { kind: 'project', id: '../settings', title: 'X' }], ['no title', { kind: 'task', id: ID, title: ' ', facts: {} }],
  ['a film without its TMDB id', { kind: 'movie', id: ID, title: 'X', tmdb_id: null, facts: {} }], ['a goal without its year', { kind: 'goal', id: ID, title: 'X', facts: { target: 20 } }], ['a diary row without a real day', { kind: 'diary', id: ID, title: null, facts: { day: 'soon' } }]]) {
  eq(S.readRow(v, TODAY), null, `${name}: left out`)
}
check('missing or odd facts are left out of the line, never "undefined"', ['task', 'repeat', 'movie', 'book', 'game', 'recipe', 'food', 'shop', 'project', 'wish', 'date', 'diary'].every(k =>
  !/undefined|null|NaN|object/.test(line(k, { state: 5, day: k === 'diary' ? '2026-01-01' : 7, year: 'x', author: {}, rule: 'x', kcal: 'x', from: 1, cut: 3 }))))

console.log('Groups, pages, and what stays on screen')
{
  const rows = [row('game', 'A'), row('task', 'B'), row('session', 'C'), row('game', 'D')]
  eq(S.groupRows(rows).map(g => `${S.GROUP_LABEL[g.group]}: ${g.rows.map(r => r.title).join('')}`), ['Games: AD', 'Tasks: BC'], 'the database\'s order; a training session stands with the tasks')
  check('a page comes first when its name has the words', S.namesPage('Training', 'trai') && S.namesPage('Personal', 'PERS') && !S.namesPage('Training', 'plan') && !S.namesPage('Training', 'rain') && !S.namesPage('Home', '!'))
  check('the last answer stays for the same search typed on, shortened or corrected, not for another', S.staysFor('dune', 'dune p') && S.staysFor('dune p', 'dun') && S.staysFor('dune', 'Duna') && !S.staysFor('dune', 'gym') && !S.staysFor(undefined, 'dune') && !S.staysFor('', 'dune'))
  eq(S.asked('  Dune   part\ttwo '), 'Dune part two', 'a search is asked with single spaces')
  eq(S.asked('x'.repeat(900)).length, 200, '…and at most what the database reads')
}

console.log('The tasks this device has')
{
  const t = (id, title, more = {}) => ({ id: ID.slice(0, -1) + id, title, status: 'open', domain: 'personal', due_date: null, ...more })
  const tasks = [t(1, 'Book the train to Bergen'), t(2, 'Training plan'), t(3, 'Train'), t(4, 'Buy milk'), t(5, 'Upper A', { hevy_routine_id: 'r' })]
  const names = q => S.knownTasks(tasks, q, TODAY).map(r => r.title)
  eq(names('train'), ['Train', 'Training plan', 'Book the train to Bergen'], 'the best first')
  eq([names('bmlk'), names('tent')], [[], []], 'none has the words: none, never one that only has the letters')
  eq(names('!?'), [], 'only signs: none')
  eq(S.knownTasks(tasks, 'upper', TODAY)[0].kind, 'session', 'a training session is one')
  eq(S.knownTasks(Array.from({ length: 30 }, () => t(1, 'Gym')), 'gym', TODAY).length, 8, 'at most eight')
}

console.log('Asked once per pause, kept nowhere')
{
  const hook = code('src/features/search/useAppSearch.ts'), api = code('src/features/search/searchApi.ts'), palette = code('src/shared/components/CommandPalette.tsx')
  const K = require('../src/shared/query/keys.ts').qk, R = require('../src/shared/query/persistRules.ts')
  check('300 ms after the last key, each search its own query, the earlier one given up', /SETTLES_MS = 300/.test(hook) && /queryKey: qk\.search\.everything\(settled, today\)/.test(hook) && /searchEverything\(settled, today, signal\)/.test(hook) && /abortSignal\(signal\)/.test(api))
  check('the search and its answer never go to the device', !R.mayKeep({ queryKey: K.search.everything('dune', TODAY), gcTime: 60_000 }))
  check('the words go in the body of the call, never in an address', /supabase\.rpc\('app_search', \{ p_query: query \}\)/.test(api) && !/get: true/.test(api))
  check('nothing writes the words down', ![hook, api, code('src/features/search/searchRules.ts')].some(s => /localStorage|sessionStorage|logError|console\.|\.insert\(|\.upsert\(/.test(s)) && !/localStorage|sessionStorage|logError|console\./.test(palette))
  check('a database without 257 answers "no such search", not a failure', /PGRST202/.test(api) && /if \(notThere\(error\)\) return null/.test(api))
  check('the search says its own trouble: not the line over the page', /meta: NOT_THE_PAGE/.test(hook) && /trouble === 'offline'/.test(palette) && /trouble === 'failed' && <FailedRead/.test(palette))
  check('"add …" is not searched for', /const isSearching = words\.length >= SEARCH_FROM && !isQuickAdd/.test(palette))
  check('no AI in it', ![hook, api, palette].some(s => /functions\.invoke|claude/i.test(s)))
}

console.log(`verify-app-search: ${n} checks passed`)
