#!/usr/bin/env node
/*
 * Verification — Hevy's pinned notes and pictures (migration 243, docs/integrations/hevy.md), against the REAL
 * function and app text (no unit-test runner by this repo's convention):
 *   1. a picture address: the functions' check, the app's check and the database's check say the same thing —
 *      one host, https, plain URL characters — and each refuses the same list of forgeries;
 *   2. a workout's pictures: what is kept of Workout.media — the kinds on the workout row, the addresses in the
 *      service-role-only table —, when the stored pictures are left alone, the store before migration 243, a
 *      failed picture write never failing the workout, and that no log line ever holds an address;
 *   3. pinned notes: kept as typed, every page read, a note Hevy no longer lists deleted only after a complete
 *      listing; the key only in the `api-key` header, no redirect followed;
 *   4. progress pictures: written to the service-role-only table and nowhere else, the day's mark, pruned only
 *      after a complete listing;
 *   5. the real handlers: the webhook reads the pinned notes after the workout is stored and never fails for
 *      them; hevy-api's `workout_pictures` and `progress_picture` answer one workout's or one day's addresses to
 *      the owner only, checked on their way out, never cached;
 *   6. where a picture's address may never go: the assistant, the AI call log, the activity log, the device
 *      copy — and what draws a picture in the app; the exercise popup's chips never wait for the notes; the
 *      measurement form warns before a save that may remove a picture.
 *
 *   Run:  node scripts/verify-hevy-notes-pictures.cjs
 */
require('sucrase/register')
const fs = require('node:fs')
const path = require('node:path')
const { transform } = require('sucrase')

const root = path.join(__dirname, '..')
const read = p => fs.readFileSync(path.join(root, p), 'utf8')
const FUNCTIONS = ['hevy-sync', 'hevy-initial-sync', 'hevy-incremental-sync', 'hevy-api']
const src = Object.fromEntries(FUNCTIONS.map(f => [f, read(`supabase/functions/${f}/index.ts`)]))
const END = '// ── End of the shared Hevy block'
const shared = src['hevy-api'].slice(0, src['hevy-api'].indexOf(END))
const migration = read('supabase/migrations/243_hevy_notes_pictures.sql')
const app = require('../src/features/training/hevyPictures.ts')
const model = require('../src/features/training/hevyAccountModel.ts')

let passed = 0
let failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.log(`  ✗ ${name}${detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`) }
}

const HOST = 'd2l9nsnmtah87f.cloudfront.net'
const PIC = n => `https://${HOST}/profile-images/olanordmann-${n}.jpg`
const STILL = n => `https://${HOST}/workout-videos/olanordmann-${n}.jpg`
const sharedJs = transform(shared, { transforms: ['typescript', 'imports'] }).code

/** The shared block with a fake Hevy: path → { status, body } or a function of the path. */
function load(routes) {
  const calls = []
  const fetch = async (url, init) => {
    const p = String(url).replace('https://api.hevyapp.com', '')
    calls.push({ url: String(url), path: p, headers: init?.headers ?? {}, redirect: init?.redirect })
    const hit = typeof routes === 'function' ? routes(p) : routes[p]
    const r = hit ?? { status: 404, body: { error: 'not found' } }
    return { status: r.status, text: async () => (r.body == null ? '' : JSON.stringify(r.body)) }
  }
  const mod = { exports: {} }
  const warnings = []
  const fakeConsole = { warn: m => warnings.push(String(m)), log: () => {}, error: m => warnings.push(String(m)) }
  new Function('exports', 'module', 'require', 'fetch', 'console', sharedJs)(mod.exports, mod, () => ({ createClient: () => ({}) }), fetch, fakeConsole)
  return { m: mod.exports, calls, warnings }
}

/** A small database: the calls the new helpers make (upsert, update, delete, select … order … range). */
function fakeDb({ missing = {}, fail = {} } = {}) {
  const tables = { hevy_workouts: [], hevy_workout_exercises: [], hevy_sets: [], hevy_pinned_notes: [], hevy_workout_pictures: [], hevy_progress_pictures: [], hevy_body_measurements: [] }
  const log = []
  const from = (table) => {
    const q = { op: 'select', filters: [], range: null, order: null, input: null, opts: null, column: null }
    const match = r => q.filters.every(([c, v]) => (Array.isArray(v) ? v.includes(r[c]) : r[c] === v))
    const run = async () => {
      log.push({ op: q.op, table, input: q.input, filters: q.filters })
      if (fail[table] && fail[table](q)) return { data: null, error: { code: 'XX000', message: `the database refused ${table}`, details: 'Failing row contains (secret)' } }
      if (q.op === 'upsert' || q.op === 'insert') {
        const list = Array.isArray(q.input) ? q.input : [q.input]
        const lost = (missing[table] ?? []).find(c => list.some(r => c in r))
        if (lost) return { data: null, error: { code: 'PGRST204', message: `Could not find the '${lost}' column of '${table}' in the schema cache` } }
        const key = (q.opts?.onConflict ?? 'id').split(',')
        for (const r of list) {
          const i = q.op === 'upsert' ? tables[table].findIndex(x => key.every(k => x[k] === r[k])) : -1
          if (i >= 0) tables[table][i] = { ...tables[table][i], ...r }
          else tables[table].push({ id: `row-${tables[table].length + 1}`, ...r })
        }
        return { data: { id: `row-${tables[table].length}` }, error: null }
      }
      if (q.op === 'update') { for (const r of tables[table]) if (match(r)) Object.assign(r, q.input); return { data: null, error: null } }
      if (q.op === 'delete') { tables[table] = tables[table].filter(r => !match(r)); return { data: null, error: null } }
      let rows = tables[table].filter(match)
      if (q.order) rows = [...rows].sort((a, b) => String(a[q.order]).localeCompare(String(b[q.order])))
      if (q.range) rows = rows.slice(q.range[0], q.range[1] + 1)
      return { data: q.column ? rows.map(r => ({ [q.column]: r[q.column] })) : rows, error: null }
    }
    const api = {
      select: (c) => { if (q.op === 'select') q.column = c && c !== '*' && !c.includes(',') ? c : null; return api },
      upsert: (input, opts) => { q.op = 'upsert'; q.input = input; q.opts = opts; return api },
      insert: (input) => { q.op = 'insert'; q.input = input; return api },
      update: (input) => { q.op = 'update'; q.input = input; return api },
      delete: () => { q.op = 'delete'; return api },
      eq: (c, v) => { q.filters.push([c, v]); return api },
      in: (c, v) => { q.filters.push([c, v]); return api },
      order: (c) => { q.order = c; return api },
      range: (a, b) => { q.range = [a, b]; return api },
      limit: () => api,
      single: () => api,
      maybeSingle: () => ({ then: (res, rej) => run().then(r => ({ ...r, data: Array.isArray(r.data) ? r.data[0] ?? null : r.data })).then(res, rej) }),
      then: (res, rej) => run().then(res, rej),
    }
    return api
  }
  return { client: { from }, tables, log }
}

const U = '00000000-0000-0000-0000-000000000001'

;(async () => {
  // ─── 1. A picture address ─────────────────────────────────────────────────
  console.log('\n== A picture address (functions ↔ app ↔ database) ==')
  {
    const { m } = load({})
    const good = [PIC(1), STILL(2), `https://${HOST}/a/b.jpg?Expires=1&Signature=a-b_c~d&Key-Pair-Id=K2`, `https://${HOST}/x`]
    const bad = [
      ['http, not https', `http://${HOST}/a.jpg`], ['another host', 'https://evil.example/a.jpg'],
      ['the host as the start of another host', `https://${HOST}.evil.example/a.jpg`], ['the host as a user name', `https://${HOST}@evil.example/a.jpg`],
      ['a user name before the host', `https://user:pw@${HOST}/a.jpg`], ['the host inside a path', `https://evil.example/https://${HOST}/a.jpg`],
      ['someone else\'s CloudFront address', 'https://other.cloudfront.net/a.jpg'], ['the host in capitals', `https://${HOST.toUpperCase()}/a.jpg`],
      ['a port', `https://${HOST}:8443/a.jpg`], ['the default port written out', `https://${HOST}:443/a.jpg`], ['no path', `https://${HOST}`], ['an empty path', `https://${HOST}/`],
      ['a space', `https://${HOST}/a b.jpg`], ['a fragment', `https://${HOST}/a.jpg#x`], ['a quote', `https://${HOST}/a"onerror="x`], ['angle brackets', `https://${HOST}/a<b>`],
      ['a backslash', `https://${HOST}/a\\b`], ['a backslash for a slash', `https:\\\\${HOST}\\a.jpg`], ['a second line', `https://${HOST}/a.jpg\nhttps://evil.example/`],
      ['a tab inside', `https://${HOST}/a\t.jpg`], ['dot segments (the browser would rewrite them)', `https://${HOST}/a/../b.jpg`],
      ['a script', 'javascript:alert(1)'], ['a data address', 'data:image/png;base64,AAAA'], ['a relative path', '/profile-images/a.jpg'], ['an empty text', ''],
      ['over 2,048 characters', `https://${HOST}/${'a'.repeat(2100)}`], ['null', null], ['a number', 12], ['an object', { url: PIC(1) }], ['a list', [PIC(1)]],
    ]
    check('the functions keep a picture as Hevy\'s spec shows it, unchanged', good.every(u => m.cleanHevyPictureUrl(u) === u), good.map(u => m.cleanHevyPictureUrl(u)))
    check('…and so does the app, right before it draws', good.every(u => app.hevyPictureUrl(u) === u))
    for (const [label, u] of bad) check(`refused by the functions and by the app: ${label}`, m.cleanHevyPictureUrl(u) === null && app.hevyPictureUrl(u) === null)
    // The three rules are one rule: the same host and the same characters in each place.
    const fnHost = shared.match(/const HEVY_PICTURE_HOST = '([^']+)'/)?.[1]
    const fnPath = shared.match(/const HEVY_PICTURE_PATH = \/\^\\\/(\[[^\]]+\])\+\$\//)?.[1]
    const appText = read('src/features/training/hevyPictures.ts')
    const appPath = appText.match(/const HEVY_PICTURE_PATH = \/\^\\\/(\[[^\]]+\])\+\$\//)?.[1]
    const sql = migration.match(/p_url ~ '\^https:\/\/([a-z0-9\\.]+)\/(\[[^\]]+\])\+\$'/)
    check('one host in the functions, the app and the database', fnHost === HOST && app.HEVY_PICTURE_HOST === HOST && sql?.[1] === HOST.replace(/\./g, '\\.'), [fnHost, app.HEVY_PICTURE_HOST, sql?.[1]])
    check('…and one set of characters after it', !!fnPath && fnPath === appPath && fnPath === sql?.[2], [fnPath, appPath, sql?.[2]])
    check('…the same length limit (2,048)', /const HEVY_PICTURE_URL_MAX = 2048/.test(shared) && /const HEVY_PICTURE_URL_MAX = 2048/.test(appText) && /char_length\(p_url\) <= 2048/.test(migration))
    check('the address is rebuilt from its parts and compared whole — never a prefix test', /return built === v \? built : null/.test(shared) && /return built === v \? built : null/.test(appText)
      && !/startsWith/.test(shared.slice(shared.indexOf('Pinned notes and pictures'))) && !/startsWith/.test(appText))
  }

  // ─── 2. A workout's pictures ──────────────────────────────────────────────
  console.log('\n== A workout\'s pictures ==')
  const workout = (media) => ({
    id: 'b459cba5-cd6d-463c-abd6-54f8eafcadcb', title: 'Push', routine_id: null, description: null,
    start_time: '2026-12-22T08:00:00Z', end_time: '2026-12-22T09:00:00Z', updated_at: '2026-12-22T09:00:00Z', created_at: '2026-12-22T09:00:00Z',
    exercises: [], ...(media === undefined ? {} : { media }),
  })
  {
    const { m } = load({})
    const r = m.cleanWorkoutMedia([
      { type: 'image', url: PIC(1) },
      { type: 'video', url: `https://${HOST}/workout-videos/olanordmann-2.mp4`, thumbnail_url: STILL(2) },
      { type: 'video', url: `https://${HOST}/workout-videos/olanordmann-3.mp4` },
      { type: 'image', url: 'https://evil.example/track.gif' },
      { type: 'gif', url: PIC(4) },
      'not an object', null,
    ])
    check('an image keeps its address; a video keeps only its still', JSON.stringify(r.pictures) === JSON.stringify([{ type: 'image', picture_url: PIC(1) }, { type: 'video', picture_url: STILL(2) }]), r.pictures)
    check('a video without a still, an address on another host, another type and a non-object are left out and counted', r.refused === 5, r.refused)
    check('an image\'s thumbnail_url is never read for it, and a video\'s own address is never stored', !JSON.stringify(m.cleanWorkoutMedia([{ type: 'image', url: 'https://evil.example/a.jpg', thumbnail_url: PIC(1) }]).pictures).includes(HOST)
      && !JSON.stringify(r.pictures).includes('.mp4'))
    check('an empty list is an empty list (pictures removed in Hevy)', JSON.stringify(m.cleanWorkoutMedia([])) === '{"pictures":[],"refused":0}')
    check('an answer without a media list says nothing about the pictures', [undefined, null, 'x', {}, 3].every(v => m.cleanWorkoutMedia(v).pictures === null && m.cleanWorkoutMedia(v).refused === 0))
    const many = m.cleanWorkoutMedia(Array.from({ length: 12 }, (_, i) => ({ type: 'image', url: PIC(i) })))
    check('at most 10 are kept (243\'s check allows 10), the rest counted', many.pictures.length === 10 && many.refused === 2)
    check('what is kept passes the app\'s own reading unchanged', JSON.stringify(app.workoutPictures(r.pictures)) === JSON.stringify([{ url: PIC(1), video: false }, { url: STILL(2), video: true }]))
  }
  {
    const WID = 'b459cba5-cd6d-463c-abd6-54f8eafcadcb'
    const db = fakeDb()
    const { m, warnings } = load({})
    const out = await m.upsertWorkoutToDb(db.client, U, workout([{ type: 'image', url: PIC(1) }, { type: 'video', url: PIC('v'), thumbnail_url: STILL(2) }, { type: 'image', url: 'https://evil.example/secret-path.jpg' }]))
    const row = db.tables.hevy_workouts[0]
    const pics = () => db.tables.hevy_workout_pictures.map(p => `${p.user_id === U ? 'me' : p.user_id}|${p.workout_id === WID ? 'w' : p.workout_id}|${p.index}|${p.type}|${p.picture_url}`)
    check('the workout row holds the kinds of its pictures, in order — and nothing else about them', row && JSON.stringify(row.media_kinds) === '["image","video"]' && row.title === 'Push' && !('media' in row), row)
    check('…no address anywhere on the row the browser reads', !JSON.stringify(row).includes('http') && !JSON.stringify(db.log.filter(l => l.table === 'hevy_workouts').map(l => l.input)).includes('http'))
    check('the addresses go to hevy_workout_pictures, for the account and the workout, in order', pics().join() === `me|w|0|image|${PIC(1)},me|w|1|video|${STILL(2)}`, pics())
    check('…and to no other table', db.log.filter(l => l.op !== 'select' && JSON.stringify(l.input ?? '').includes(HOST)).every(l => l.table === 'hevy_workout_pictures'))
    check('the store says how many addresses it left out', out && out.pictures_refused === 1, out)
    check('the log line holds the count only: no address, no host it refused, no workout id', warnings.length === 1 && /^hevy: 1 picture address\(es\) of a workout not stored/.test(warnings[0])
      && !/evil|secret-path|https?:|b459cba5/.test(warnings[0]), warnings)
    // The same workout again, in an answer that carries no media list.
    const before = db.log.length
    await m.upsertWorkoutToDb(db.client, U, workout(undefined))
    const again = db.log.slice(before)
    check('an answer without a media list leaves the stored pictures alone (neither the kinds nor the table is written)', !('media_kinds' in again.find(l => l.table === 'hevy_workouts').input)
      && !again.some(l => l.table === 'hevy_workout_pictures') && db.tables.hevy_workout_pictures.length === 2 && JSON.stringify(db.tables.hevy_workouts[0].media_kinds) === '["image","video"]')
    // A picture removed in Hevy: the list is replaced whole.
    await m.upsertWorkoutToDb(db.client, U, workout([{ type: 'image', url: PIC(9) }]))
    check('a changed media list replaces the stored pictures whole', pics().join() === `me|w|0|image|${PIC(9)}` && JSON.stringify(db.tables.hevy_workouts[0].media_kinds) === '["image"]', pics())
    db.tables.hevy_workout_pictures.push({ user_id: 'other-account', workout_id: 'theirs', index: 0, type: 'image', picture_url: PIC('theirs') })
    await m.upsertWorkoutToDb(db.client, U, workout([]))
    check('an empty media list clears them — this workout\'s only', JSON.stringify(db.tables.hevy_workouts[0].media_kinds) === '[]' && pics().join() === `other-account|theirs|0|image|${PIC('theirs')}`, pics())
  }
  {
    // Before migration 243: no media_kinds column and no pictures table — the rest is stored.
    const db = fakeDb({ missing: { hevy_workouts: ['media_kinds'] }, fail: { hevy_workout_pictures: () => true } })
    const { m } = load({})
    await m.upsertWorkoutToDb(db.client, U, workout([{ type: 'image', url: PIC(1) }]))
    check('without the 243 column the workout is still stored, and the pictures table is not asked', db.tables.hevy_workouts.length === 1 && !('media_kinds' in db.tables.hevy_workouts[0])
      && db.log.filter(l => l.table === 'hevy_workouts').length === 2 && !db.log.some(l => l.table === 'hevy_workout_pictures'))
  }
  {
    // The pictures table refusing a write never fails the workout; the row then promises no pictures.
    const db = fakeDb({ fail: { hevy_workout_pictures: q => q.op === 'insert' } })
    const { m, warnings } = load({})
    let threw = null
    try { await m.upsertWorkoutToDb(db.client, U, workout([{ type: 'image', url: PIC(1) }])) } catch (e) { threw = e }
    check('a failed picture write never fails the workout: its row, exercises and sets are stored', threw === null && db.tables.hevy_workouts.length === 1 && db.tables.hevy_workout_pictures.length === 0)
    check('…the row is set back to "never read", so no frame is drawn for a picture that is not there', db.tables.hevy_workouts[0].media_kinds === null)
    check('…and the log names the error\'s code only (a database error\'s detail can hold the row)', warnings.length === 1 && warnings[0] === "hevy: a workout's pictures not stored (XX000)", warnings)
  }
  {
    check('the app draws no frame for a row with no kinds, a forged list or a list of other things',
      [undefined, null, 'x', {}, [1], ['image', 'gif'], ['https://evil.example/a.jpg'], [null], [['image']]].every(v => app.workoutPictureKinds(v).length === 0))
    check('…the kinds as stored draw that many frames, at most 10', JSON.stringify(app.workoutPictureKinds(['image', 'video'])) === '["image","video"]' && app.workoutPictureKinds([]).length === 0
      && app.workoutPictureKinds(Array(12).fill('image')).length === 10)
    check('the app draws nothing from an answer with no list, a forged list or a list of other things',
      [undefined, null, 'x', {}, [1, 'a', null], [{ type: 'image', picture_url: 'https://evil.example/a.jpg' }], [{ type: 'gif', picture_url: PIC(1) }], [{ type: 'image', url: PIC(1) }]].every(v => app.workoutPictures(v).length === 0))
    check('…and one picture once, even when the list repeats it', app.workoutPictures([{ type: 'image', picture_url: PIC(1) }, { type: 'image', picture_url: PIC(1) }]).length === 1)
  }

  // ─── 3. Pinned notes ──────────────────────────────────────────────────────
  console.log('\n== Pinned notes ==')
  const note = (over = {}) => ({ id: '7c0e5c8e-4c2f-4a59-9b0e-0f6c2a3b4d5e', exercise_template_id: '79D0BB3A', content: 'Elbows tucked, pause on the chest.', created_at: '2024-08-14T12:00:00.000Z', ...over })
  {
    const { m } = load({})
    const n = m.cleanPinnedNote(note())
    check('a note as the spec shows it is kept', n && n.id === note().id && n.exercise_template_id === '79D0BB3A' && n.content === note().content && n.hevy_created_at === '2024-08-14T12:00:00.000Z', n)
    const typed = '  Elbows tucked,\n\n   pause on the chest — 2 s. Æøå ÄÖ 💪  '
    check('the words are kept exactly as typed: spaces, line breaks, letters and emoji', m.cleanPinnedNote(note({ content: typed })).content === typed)
    check('a note of exactly 10,000 characters is kept; one more is not a note as the spec describes it', m.cleanPinnedNote(note({ content: 'å'.repeat(10000) })) !== null && m.cleanPinnedNote(note({ content: 'å'.repeat(10001) })) === null)
    check('10,000 counts characters, as the database does (an emoji is one)', m.cleanPinnedNote(note({ content: '💪'.repeat(10000) })) !== null)
    check('a note with no words, no id or no exercise is skipped', [{ content: '   \n' }, { content: '' }, { content: null }, { content: 12 }, { id: '' }, { id: 'a/b' }, { id: 12 }, { exercise_template_id: '../workouts' }, { exercise_template_id: null }]
      .every(o => m.cleanPinnedNote(note(o)) === null) && m.cleanPinnedNote(null) === null && m.cleanPinnedNote([note()]) === null)
    check('a text the database cannot hold (a NUL character) is skipped, never cut', m.cleanPinnedNote(note({ content: 'a\u0000b' })) === null)
    check('an unreadable date is stored as unknown, the note kept', m.cleanPinnedNote(note({ created_at: 'yesterday' })).hevy_created_at === null && m.cleanPinnedNote(note({ created_at: undefined })).hevy_created_at === null)
  }
  {
    // Two pages of 100; a stored note Hevy no longer lists; another account's note.
    const db = fakeDb()
    db.tables.hevy_pinned_notes.push(
      { user_id: U, id: 'gone-in-hevy', exercise_template_id: '79D0BB3A', content: 'Deleted in the Hevy app' },
      { user_id: U, id: 'n1', exercise_template_id: '79D0BB3A', content: 'Old words' },
      { user_id: 'other-account', id: 'gone-in-hevy', exercise_template_id: '79D0BB3A', content: 'Not ours to delete' })
    const { m, calls } = load(p => {
      const mm = p.match(/^\/v1\/pinned_notes\?page=(\d+)&pageSize=100$/)
      if (!mm) return null
      const page = Number(mm[1])
      return { status: 200, body: { page, page_count: 2, pinned_notes: page === 1
        ? [note({ id: 'n1', content: 'New words' }), note({ id: 'n2' }), { id: 'bad' }, note({ id: 'n2', content: 'Listed twice: the later one' })]
        : [note({ id: 'n3', exercise_template_id: 'D04AC939' })] } }
    })
    const r = await m.syncAllPinnedNotes(db.client, U, 'KEY-0123')
    const mine = db.tables.hevy_pinned_notes.filter(n => n.user_id === U)
    check('every page is read, 100 a page', calls.map(c => c.path).join() === '/v1/pinned_notes?page=1&pageSize=100,/v1/pinned_notes?page=2&pageSize=100', calls.map(c => c.path))
    check('the notes are stored for the account, a changed one replaced, a broken one skipped', r.stored === 3 && r.complete && mine.map(n => n.id).sort().join() === 'n1,n2,n3'
      && mine.find(n => n.id === 'n1').content === 'New words' && mine.find(n => n.id === 'n2').content === 'Listed twice: the later one' && mine.every(n => n.user_id === U), mine)
    check('a note deleted in Hevy is deleted here, after the complete listing', !mine.some(n => n.id === 'gone-in-hevy'))
    check('…and only this account\'s: another account\'s row with the same id stays', db.tables.hevy_pinned_notes.some(n => n.user_id === 'other-account'))
    check('the key travels only in the api-key header, never in the address, and no redirect is followed', calls.every(c => c.headers['api-key'] === 'KEY-0123' && !c.url.includes('KEY-0123') && c.redirect === 'error'))
    check('only GET /v1/pinned_notes is asked: nothing is created, changed or deleted in Hevy', calls.every(c => /^\/v1\/pinned_notes\?/.test(c.path)) && !/method: 'POST'|method: 'PUT'|method: 'DELETE'/.test(shared.slice(shared.indexOf('Pinned notes and pictures'))))
  }
  {
    // No notes at all in Hevy: a complete, empty listing clears what was stored.
    const db = fakeDb()
    db.tables.hevy_pinned_notes.push({ user_id: U, id: 'n1', exercise_template_id: '79D0BB3A', content: 'x' })
    const { m } = load({ '/v1/pinned_notes?page=1&pageSize=100': { status: 200, body: { page: 1, page_count: 0, pinned_notes: [] } } })
    const r = await m.syncAllPinnedNotes(db.client, U, 'K')
    check('an account whose last note was deleted in Hevy has none here', r.complete && r.stored === 0 && db.tables.hevy_pinned_notes.length === 0)
  }
  for (const [label, routes] of [
    ['an answer in another shape', { '/v1/pinned_notes?page=1&pageSize=100': { status: 200, body: { notes: [] } } }],
    ['a second page in another shape', p => (p.includes('page=1') ? { status: 200, body: { page: 1, page_count: 2, pinned_notes: [note({ id: 'n9' })] } } : { status: 200, body: {} })],
  ]) {
    const db = fakeDb()
    db.tables.hevy_pinned_notes.push({ user_id: U, id: 'keep-me', exercise_template_id: '79D0BB3A', content: 'x' })
    const { m } = load(routes)
    const r = await m.syncAllPinnedNotes(db.client, U, 'K')
    check(`${label}: the listing is not complete, so no stored note is deleted`, r.complete === false && db.tables.hevy_pinned_notes.some(n => n.id === 'keep-me'))
  }
  {
    const db = fakeDb()
    db.tables.hevy_pinned_notes.push({ user_id: U, id: 'keep-me', exercise_template_id: '79D0BB3A', content: 'x' })
    const { m } = load({ '/v1/pinned_notes?page=1&pageSize=100': { status: 500, body: null } })
    let threw = null
    try { await m.syncAllPinnedNotes(db.client, U, 'K') } catch (e) { threw = e.message }
    check('Hevy answering 500 is an error the caller catches, with nothing deleted; its text names the path, not the key', threw === 'Hevy API 500: GET /v1/pinned_notes' && db.tables.hevy_pinned_notes.length === 1, threw)
  }
  {
    // More than 1,000 stored notes: the rows to delete are found past PostgREST's cap.
    const db = fakeDb()
    for (let i = 0; i < 1500; i++) db.tables.hevy_pinned_notes.push({ user_id: U, id: `old-${String(i).padStart(4, '0')}`, exercise_template_id: '79D0BB3A', content: 'x' })
    const { m } = load({ '/v1/pinned_notes?page=1&pageSize=100': { status: 200, body: { page: 1, page_count: 1, pinned_notes: [note({ id: 'only-one' })] } } })
    await m.syncAllPinnedNotes(db.client, U, 'K')
    check('1,500 stored notes Hevy no longer lists are all found (read 1,000 at a time) and deleted', db.tables.hevy_pinned_notes.map(n => n.id).join() === 'only-one', db.tables.hevy_pinned_notes.length)
  }

  // ─── 4. Progress pictures ─────────────────────────────────────────────────
  console.log('\n== Progress pictures ==')
  {
    const db = fakeDb()
    db.tables.hevy_body_measurements.push(
      { user_id: U, date: '2026-12-01', weight_kg: 80.5, has_picture: true }, // its picture was removed in Hevy
      { user_id: U, date: '2026-12-15', weight_kg: 80.1, has_picture: false },
      { user_id: U, date: '2026-12-20', weight_kg: 80, has_picture: false },
      { user_id: 'other-account', date: '2026-12-01', weight_kg: 70, has_picture: true })
    db.tables.hevy_progress_pictures.push(
      { user_id: U, date: '2026-12-01', picture_url: PIC('old') },
      { user_id: 'other-account', date: '2026-12-01', picture_url: PIC('theirs') })
    const { m, warnings } = load({})
    const r = await m.storeProgressPictures(db.client, U, [
      { date: '2026-12-01', weight_kg: 80.5, picture_url: null },
      { date: '2026-12-15', weight_kg: 80.1, picture_url: PIC(15) },
      { date: '2026-12-20', weight_kg: 80, picture_url: 'https://evil.example/private-path.jpg' },
      { date: 'yesterday', picture_url: PIC(99) },
      'not a measurement',
    ], true)
    const mine = db.tables.hevy_progress_pictures.filter(p => p.user_id === U)
    check('a day\'s picture is stored in hevy_progress_pictures, for the account', r.stored === 1 && mine.length === 1 && mine[0].date === '2026-12-15' && mine[0].picture_url === PIC(15), mine)
    check('an address on another host and a picture without a real day are left out and counted', r.refused === 2, r.refused)
    check('the day is marked on its measurement; nothing else of the row changes', db.tables.hevy_body_measurements.find(x => x.user_id === U && x.date === '2026-12-15').has_picture === true
      && db.tables.hevy_body_measurements.find(x => x.user_id === U && x.date === '2026-12-15').weight_kg === 80.1)
    check('a picture removed in Hevy: its row is deleted and its day unmarked (after the complete listing)', !mine.some(p => p.date === '2026-12-01')
      && db.tables.hevy_body_measurements.find(x => x.user_id === U && x.date === '2026-12-01').has_picture === false)
    check('a refused picture\'s day is not marked', db.tables.hevy_body_measurements.find(x => x.user_id === U && x.date === '2026-12-20').has_picture === false)
    check('another account\'s picture and mark are untouched', db.tables.hevy_progress_pictures.some(p => p.user_id === 'other-account') && db.tables.hevy_body_measurements.find(x => x.user_id === 'other-account').has_picture === true)
    const written = db.log.filter(l => l.op !== 'select')
    check('the address is written to hevy_progress_pictures and to no other table', written.filter(l => JSON.stringify(l.input ?? '').includes(HOST)).every(l => l.table === 'hevy_progress_pictures')
      && written.filter(l => l.table === 'hevy_body_measurements').every(l => l.op === 'update' && JSON.stringify(Object.keys(l.input)) === '["has_picture"]'), written.map(l => `${l.table}.${l.op}`))
    check('the log line holds the count only: no address and no host', warnings.length === 1 && /^hevy: 2 progress picture address\(es\) not stored/.test(warnings[0]) && !/evil|private-path|https?:|cloudfront/.test(warnings[0]), warnings)
  }
  {
    // An incomplete listing: what was read is stored, nothing is pruned.
    const db = fakeDb()
    db.tables.hevy_body_measurements.push({ user_id: U, date: '2026-12-01', has_picture: true }, { user_id: U, date: '2026-12-15', has_picture: false })
    db.tables.hevy_progress_pictures.push({ user_id: U, date: '2026-12-01', picture_url: PIC('old') })
    const { m } = load({})
    await m.storeProgressPictures(db.client, U, [{ date: '2026-12-15', picture_url: PIC(15) }], false)
    check('after an incomplete listing the pictures of days not read are kept, and their marks', db.tables.hevy_progress_pictures.length === 2
      && db.tables.hevy_body_measurements.every(x => x.has_picture === true))
  }
  {
    // Before migration 243 (no table): the caller catches it; the message is the database's, with no address in it.
    const db = fakeDb({ fail: { hevy_progress_pictures: q => q.op === 'upsert' } })
    const { m } = load({})
    let err = null
    try { await m.storeProgressPictures(db.client, U, [{ date: '2026-12-15', picture_url: PIC(15) }], true) } catch (e) { err = e }
    check('a failed store throws for the caller to catch (the Sync goes on)', err && err.code === 'XX000')
    for (const f of ['hevy-incremental-sync', 'hevy-initial-sync']) {
      const at = src[f].indexOf('await storeProgressPictures(')
      const block = src[f].slice(at - 200, at + 500)
      check(`${f}: the pictures are stored in their own try/catch, and its log names the error's code only (a database error's detail can hold the row)`,
        at > 0 && /try \{[\s\S]*await storeProgressPictures\(/.test(block) && /progress pictures not stored \(\$\{\(err as \{ code\?: string \} \| null\)\?\.code \?\? 'error'\}\)/.test(block) && !/progress pictures[^\n]*\.message/.test(src[f]))
    }
  }

  // ─── 5. The real handlers ─────────────────────────────────────────────────
  console.log('\n== The syncs and hevy-api ==')
  for (const f of ['hevy-incremental-sync', 'hevy-initial-sync']) {
    const own = src[f].slice(src[f].indexOf(END))
    check(`${f}: reads the pinned notes in their own try/catch (they never fail a Sync)`, /try \{\s*const notes = await syncAllPinnedNotes\(/.test(own) && /pinnedNotes = notes\.complete \? notes\.stored : null/.test(own))
    check(`${f}: its answer says what was read — pinned_notes, progress_pictures, pictures_refused`, /pinned_notes: pinnedNotes/.test(own) && /progress_pictures: progressPictures/.test(own) && /pictures_refused: picturesRefused/.test(own))
    check(`${f}: the measurements' pictures come from the same list read it already makes (no second read of Hevy)`, (own.match(/\/v1\/body_measurements\?page=/g) || []).length === 1 && /storeProgressPictures\(supabase, user\.id, \w+\.seen, \w+\.complete\)/.test(own))
    check(`${f}: a measurement page in another shape, or an empty page before the last, marks the listing incomplete (no picture pruned)`, /if \(!Array\.isArray\(data\?\.body_measurements\)\) return \{[^}]*complete: false \}/.test(own) && /complete: !\(Number\(data\.page_count\) > page\)/.test(own))
    check(`${f}: body measurement rows are still written without any picture field`, !/picture_url:/.test(own) && !/has_picture/.test(own))
  }
  check('the toast names what a Sync could not read, and how many addresses were left out', model.hevySyncNotes({ pinned_notes: null, progress_pictures: null, pictures_refused: 2 }) === " · pinned notes not read · progress pictures not read · 2 pictures not stored (not on Hevy's picture host)"
    && model.hevySyncNotes({ pictures_refused: 1 }) === " · 1 picture not stored (not on Hevy's picture host)")
  check('…and nothing when all was read, or when the function predates 243', model.hevySyncNotes({ pinned_notes: 3, progress_pictures: 0, pictures_refused: 0 }) === '' && model.hevySyncNotes({}) === '')

  {
    // The webhook: the real handler, as verify-hevy-api runs it.
    const SECRET = 'hook-secret-0123456789', API_KEY = 'hevy-key-abcdef', ID = 'b459cba5-cd6d-463c-abd6-54f8eafcadcb'
    const hookJs = transform(src['hevy-sync'].replace(/^import .*$/m, ''), { transforms: ['typescript'] }).code.replace(/^export /gm, '')
    function hook({ routes, db = fakeDb(), nowStep = 0 }) {
      const state = { waited: [], fetched: [], logs: [], now: Date.parse('2026-12-22T09:00:05Z'), handler: null, db }
      const fetch = async (url, init) => {
        state.fetched.push({ url: String(url), headers: init?.headers ?? {}, redirect: init?.redirect })
        state.now += nowStep
        const r = routes(String(url).replace('https://api.hevyapp.com', ''))
        if (r instanceof Error) throw r
        return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body, text: async () => (r.body == null ? '' : JSON.stringify(r.body)) }
      }
      const fakeConsole = { error: (...a) => state.logs.push(`error ${a.join(' ')}`), warn: (...a) => state.logs.push(`warn ${a.join(' ')}`), log: () => {} }
      class Clock extends Date { constructor(...a) { if (a.length) super(...a); else super(state.now) } static now() { return state.now } }
      const all = { SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only', HEVY_API_KEY: API_KEY, HEVY_WEBHOOK_SECRET: SECRET, HEVY_USER_ID: U }
      new Function('Deno', 'createClient', 'fetch', 'console', 'EdgeRuntime', 'setTimeout', 'Date', hookJs)(
        { env: { get: n => all[n] }, serve: fn => { state.handler = fn } }, () => db.client, fetch, fakeConsole, { waitUntil: p => { state.waited.push(p) } }, (fn) => setTimeout(fn, 0), Clock)
      state.call = async () => {
        const res = await state.handler(new Request('https://test.invalid/hevy-sync', { method: 'POST', headers: { authorization: `Bearer ${SECRET}` }, body: JSON.stringify({ workoutId: ID }) }))
        await Promise.all(state.waited)
        return res.status
      }
      return state
    }
    const WORKOUT = { ...workout([{ type: 'image', url: PIC(1) }]), id: ID, exercises: [] }
    const notesPage = { status: 200, body: { page: 1, page_count: 1, pinned_notes: [note({ id: 'n1' })] } }
    let h = hook({ routes: p => (p === `/v1/workouts/${ID}` ? { status: 200, body: WORKOUT } : p === '/v1/pinned_notes?page=1&pageSize=100' ? notesPage : { status: 404, body: null }) })
    let st = await h.call()
    check('a delivery stores the workout with its pictures: the kinds on the row, the address in the service-role-only table', st === 200 && JSON.stringify(h.db.tables.hevy_workouts[0]?.media_kinds) === '["image"]'
      && h.db.tables.hevy_workout_pictures.length === 1 && h.db.tables.hevy_workout_pictures[0].picture_url === PIC(1) && !JSON.stringify(h.db.tables.hevy_workouts[0]).includes('http'))
    check('…and then reads the pinned notes, stored for the owner', h.fetched.map(f => f.url.replace('https://api.hevyapp.com', '')).join() === `/v1/workouts/${ID},/v1/pinned_notes?page=1&pageSize=100`
      && h.db.tables.hevy_pinned_notes.length === 1 && h.db.tables.hevy_pinned_notes[0].user_id === U && h.logs.length === 0, [h.fetched.map(f => f.url), h.logs])
    check('…with the key only in its header and no redirect followed', h.fetched.every(f => f.headers['api-key'] === API_KEY && !f.url.includes(API_KEY) && f.redirect === 'error'))
    h = hook({ routes: p => (p === `/v1/workouts/${ID}` ? { status: 200, body: WORKOUT } : new Error(`error sending request for url (https://api.hevyapp.com${p}): workout ${ID} connection reset`)) })
    st = await h.call()
    check('the pinned notes failing never fails the delivery: 200, the workout stored, one warning without the workout\'s id or the key', st === 200 && h.db.tables.hevy_workouts.length === 1
      && h.logs.length === 1 && /^warn hevy-sync: pinned notes not read: /.test(h.logs[0]) && !h.logs[0].includes(ID) && !h.logs[0].includes(API_KEY), h.logs)
    h = hook({ nowStep: 115_000, routes: p => (p === `/v1/workouts/${ID}` ? { status: 200, body: WORKOUT } : notesPage) })
    st = await h.call()
    check('a slow delivery that used up the worker\'s time does not start the notes read', st === 200 && h.fetched.length === 1 && h.db.tables.hevy_workouts.length === 1)
    const work = src['hevy-sync'].slice(src['hevy-sync'].indexOf('async function syncWorkout('), src['hevy-sync'].indexOf('Deno.serve('))
    check('in the work the notes come last, after the workout is stored and its templates checked, inside the time budget',
      work.indexOf('readAndStore(') < work.indexOf('ensureExerciseTemplates(') && work.indexOf('ensureExerciseTemplates(') < work.indexOf('syncAllPinnedNotes(')
      && /if \(Date\.now\(\) - started \+ HEVY_FETCH_MS > WORK_BUDGET_MS\) return\s*try \{\s*await syncAllPinnedNotes\(/.test(work))
  }

  {
    // hevy-api's progress_picture: the real handler.
    const apiJs = transform(src['hevy-api'].replace(/^import .*$/m, ''), { transforms: ['typescript'] }).code.replace(/^export /gm, '')
    const OWNER = U
    function api({ db = fakeDb(), env = {}, who = OWNER } = {}) {
      const state = { fetched: [], logs: [], handler: null, db }
      const fetch = async (url) => { state.fetched.push(String(url)); return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' } }
      const fakeConsole = { error: (...a) => state.logs.push(a.join(' ')), warn: (...a) => state.logs.push(a.join(' ')), log: (...a) => state.logs.push(a.join(' ')) }
      const all = { SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only', HEVY_API_KEY: 'hevy-key-abcdef', HEVY_USER_ID: OWNER, ...env }
      const client = { ...db.client, auth: { getUser: async (token) => (token === 'good-token' && who ? { data: { user: { id: who } }, error: null } : { data: { user: null }, error: { message: 'bad token' } }) } }
      new Function('Deno', 'createClient', 'fetch', 'console', apiJs)({ env: { get: n => all[n] }, serve: fn => { state.handler = fn } }, () => client, fetch, fakeConsole)
      state.call = async (payload, { token = 'good-token', action = 'progress_picture' } = {}) => {
        const res = await state.handler(new Request('https://test.invalid/hevy-api', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify({ action, payload }) }))
        return { status: res.status, cache: res.headers.get('cache-control'), json: await res.json().catch(() => null) }
      }
      return state
    }
    const seeded = () => {
      const db = fakeDb()
      db.tables.hevy_progress_pictures.push({ user_id: OWNER, date: '2026-12-15', picture_url: PIC(15) }, { user_id: 'other-account', date: '2026-12-16', picture_url: PIC('theirs') },
        { user_id: OWNER, date: '2026-12-17', picture_url: 'https://evil.example/forged.jpg' })
      return db
    }
    let a = api({ db: seeded() })
    let r = await a.call({ date: '2026-12-15' })
    check('the owner asks for one day and gets that day\'s address', r.status === 200 && JSON.stringify(r.json) === JSON.stringify({ picture_url: PIC(15) }), r)
    check('…read from the database only: Hevy is not called, nothing is written, nothing is logged', a.fetched.length === 0 && a.db.log.every(l => l.op === 'select' && l.table === 'hevy_progress_pictures') && a.logs.length === 0, [a.fetched, a.logs])
    check('…filtered by the caller\'s own account and the day', JSON.stringify(a.db.log[0].filters) === JSON.stringify([['user_id', OWNER], ['date', '2026-12-15']]))
    r = await a.call({ date: '2026-12-16' })
    check('a day that holds only another account\'s picture answers none', r.status === 200 && r.json.picture_url === null)
    r = await a.call({ date: '2026-12-01' })
    check('a day without a picture answers none', r.status === 200 && r.json.picture_url === null)
    r = await a.call({ date: '2026-12-17' })
    check('a stored address that is not on Hevy\'s picture host never leaves the function (the last-line guard)', r.status === 200 && r.json.picture_url === null)
    for (const [label, payload] of [['no day', {}], ['a day that is not a day', { date: '2026-12-15T00:00:00Z' }], ['a filter instead of a day', { date: { gte: '2000-01-01' } }], ['a list of days', { date: ['2026-12-15'] }], ['a pattern', { date: '%' }]]) {
      const x = api({ db: seeded() })
      const rr = await x.call(payload)
      check(`${label}: refused before the database is asked, and the answer holds no address`, rr.status === 500 && rr.json?.error === 'payload.date must be a day (YYYY-MM-DD)' && x.db.log.length === 0, rr)
    }
    a = api({ db: seeded() })
    r = await a.call({ date: '2026-12-15' }, { token: null })
    check('without a token: 401, the database never asked', r.status === 401 && a.db.log.length === 0)
    r = await a.call({ date: '2026-12-15' }, { token: 'someone-elses' })
    check('with a token that is not a session: 401', r.status === 401 && a.db.log.length === 0)
    a = api({ db: seeded(), who: 'other-account' })
    r = await a.call({ date: '2026-12-16' })
    check('a signed-in account that is not the Hevy owner: 403, the database never asked', r.status === 403 && a.db.log.length === 0, r)
    a = api({ db: fakeDb({ fail: { hevy_progress_pictures: () => true } }) })
    r = await a.call({ date: '2026-12-15' })
    check('a database error answers its code only — never the row it failed on', r.status === 500 && r.json?.error === "Couldn't read the progress picture (XX000)" && !JSON.stringify(r.json).includes('secret'), r)
    // The same wall for a workout's pictures (the lead's decision, 22.12.2026).
    const WID = 'b459cba5-cd6d-463c-abd6-54f8eafcadcb'
    const withWorkout = () => {
      const db = fakeDb()
      db.tables.hevy_workout_pictures.push(
        { user_id: OWNER, workout_id: WID, index: 1, type: 'video', picture_url: STILL(2) },
        { user_id: OWNER, workout_id: WID, index: 0, type: 'image', picture_url: PIC(1) },
        { user_id: OWNER, workout_id: WID, index: 2, type: 'image', picture_url: 'https://evil.example/forged.jpg' },
        { user_id: OWNER, workout_id: WID, index: 3, type: 'gif', picture_url: PIC(3) },
        { user_id: OWNER, workout_id: 'another-workout', index: 0, type: 'image', picture_url: PIC('other') },
        { user_id: 'other-account', workout_id: 'theirs', index: 0, type: 'image', picture_url: PIC('theirs') })
      return db
    }
    const act = { action: 'workout_pictures' }
    a = api({ db: withWorkout() })
    r = await a.call({ workout_id: WID }, act)
    check('the owner asks for one workout and gets its pictures, in order', r.status === 200 && JSON.stringify(r.json) === JSON.stringify({ pictures: [{ type: 'image', picture_url: PIC(1) }, { type: 'video', picture_url: STILL(2) }] }), r)
    check('…a stored address that is not on Hevy\'s picture host, or a row of another type, never leaves the function', !JSON.stringify(r.json).includes('evil') && r.json.pictures.length === 2)
    check('…read from the database only, by the caller\'s own account and that workout: Hevy is not called, nothing is written or logged', a.fetched.length === 0 && a.logs.length === 0
      && a.db.log.length === 1 && a.db.log[0].op === 'select' && a.db.log[0].table === 'hevy_workout_pictures' && JSON.stringify(a.db.log[0].filters) === JSON.stringify([['user_id', OWNER], ['workout_id', WID]]))
    check('both picture answers say Cache-Control: no-store; another action\'s answer does not', r.cache === 'no-store' && (await api({ db: seeded() }).call({ date: '2026-12-15' })).cache === 'no-store'
      && (await a.call({ exercise_template_id: '79D0BB3A' }, { action: 'exercise_history' })).cache === null)
    r = await a.call({ workout_id: 'theirs' }, act)
    check('a workout that holds only another account\'s pictures answers none', r.status === 200 && r.json.pictures.length === 0)
    r = await a.call({ workout_id: 'no-such-workout' }, act)
    check('a workout without pictures answers none', r.status === 200 && r.json.pictures.length === 0)
    for (const [label, payload] of [['no id', {}], ['a traversal id', { workout_id: '../routines' }], ['a filter instead of an id', { workout_id: { neq: '' } }], ['a list of ids', { workout_id: [WID] }], ['a pattern', { workout_id: '%' }], ['a 65-character id', { workout_id: 'a'.repeat(65) }]]) {
      const x = api({ db: withWorkout() })
      const rr = await x.call(payload, act)
      check(`workout pictures, ${label}: refused before the database is asked, and the answer holds no address`, rr.status === 500 && rr.json?.error === 'payload.workout_id must be a workout id' && x.db.log.length === 0, rr)
    }
    a = api({ db: withWorkout() })
    r = await a.call({ workout_id: WID }, { ...act, token: null })
    check('workout pictures without a token: 401, the database never asked', r.status === 401 && a.db.log.length === 0)
    a = api({ db: withWorkout(), who: 'other-account' })
    r = await a.call({ workout_id: 'theirs' }, act)
    check('workout pictures for a signed-in account that is not the Hevy owner: 403, the database never asked', r.status === 403 && a.db.log.length === 0, r)
    a = api({ db: fakeDb({ fail: { hevy_workout_pictures: () => true } }) })
    r = await a.call({ workout_id: WID }, act)
    check('workout pictures, a database error: its code only — never the row it failed on', r.status === 500 && r.json?.error === "Couldn't read the workout's pictures (XX000)" && !JSON.stringify(r.json).includes('secret'), r)
    const wHandler = src['hevy-api'].slice(src['hevy-api'].indexOf('async function handleWorkoutPictures('), src['hevy-api'].indexOf('async function handleProgressPicture('))
    check('that handler tests the id with the file\'s own id pattern, reads by account and workout, and passes each address through cleanHevyPictureUrl', /typeof workoutId !== 'string' \|\| !HEVY_TEMPLATE_ID\.test\(workoutId\)/.test(wHandler)
      && /\.from\('hevy_workout_pictures'\)\s*\.select\('index, type, picture_url'\)\s*\.eq\('user_id', userId\)\s*\.eq\('workout_id', workoutId\)/.test(wHandler)
      && /const url = cleanHevyPictureUrl\(r\.picture_url\)/.test(wHandler) && !/console\./.test(wHandler) && !/fetch\(|hevyRequest\(|hevyGetJson\(/.test(wHandler))
    const handler = src['hevy-api'].slice(src['hevy-api'].indexOf('async function handleProgressPicture('), src['hevy-api'].indexOf('// Exercise history'))
    check('the handler reads one row by account and day and passes the address through cleanHevyPictureUrl', /\.from\('hevy_progress_pictures'\)\s*\.select\('picture_url'\)\s*\.eq\('user_id', userId\)\s*\.eq\('date', date\)\s*\.maybeSingle\(\)/.test(handler)
      && /return \{ picture_url: cleanHevyPictureUrl\(/.test(handler) && !/console\./.test(handler) && !/fetch\(|hevyRequest\(|hevyGetJson\(/.test(handler))
    const ownPart = src['hevy-api'].slice(src['hevy-api'].indexOf(END))
    check('hevy-api\'s own part touches each picture table once — the one-workout and the one-day read: no action lists pictures or writes one', (ownPart.match(/\.from\('hevy_progress_pictures'\)/g) || []).length === 1 && (ownPart.match(/case 'progress_picture':/g) || []).length === 1
      && (ownPart.match(/\.from\('hevy_workout_pictures'\)/g) || []).length === 1 && (ownPart.match(/case 'workout_pictures':/g) || []).length === 1)
  }

  // ─── 6. Where an address may and may not go ───────────────────────────────
  console.log('\n== Where a picture\'s address may go ==')
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const p = `${dir}/${e.name}`
      if (e.isDirectory()) walk(p, out)
      else if (/\.(ts|tsx|cjs|mjs|sql|js)$/.test(e.name)) out.push(p)
    }
    return out
  }
  {
    const naming = walk('supabase/functions').concat(walk('supabase/claude-src')).filter(f => /hevy_progress_pictures|hevy_workout_pictures/.test(read(f)))
    check('only the four Hevy functions name the two picture tables — the assistant (claude-src, the claude function), phone-gateway and every other function never do',
      naming.sort().join() === FUNCTIONS.map(f => `supabase/functions/${f}/index.ts`).sort().join(), naming)
    const ai = walk('supabase/claude-src').concat(['supabase/functions/claude/index.ts', 'supabase/functions/phone-gateway/index.ts', 'supabase/functions/push-send/index.ts'].filter(f => fs.existsSync(path.join(root, f))))
    check('no part of the assistant or of the phone and push functions reads a picture address, a picture table or a picture action',
      ai.filter(f => /hevy_progress_pictures|hevy_workout_pictures|progress_picture|workout_pictures|picture_url|has_picture|media_kinds/.test(read(f))).length === 0)
    const appFiles = walk('src')
    // The table's name may be written (Developer's API list names every table); a read of it may not.
    const asking = appFiles.filter(f => /\.from\(\s*['"`]hevy_(progress|workout)_pictures|hevy_(progress|workout)_pictures\s*\(|rpc\([^)]*(progress_picture|workout_pictures)/.test(read(f)))
    check('the app never asks the database for either picture table (it has no right to): the only way is hevy-api', asking.length === 0, asking)
    const wCallers = appFiles.filter(f => /'workout_pictures'/.test(read(f)))
    check('one place in the app asks for a workout\'s pictures: hevyApi.fetchHevyWorkoutPictures, which checks the answer again', wCallers.join() === 'src/features/training/api/hevyApi.ts'
      && /callHevyApi\('workout_pictures', \{ workout_id: workoutId \}\)[\s\S]{0,120}return workoutPictures\(res\?\.pictures\)/.test(read('src/features/training/api/hevyApi.ts')), wCallers)
    check('no file of the app reads an address from a workout row (the row has none): no `.media` of a workout, no picture_url outside the two checked answers',
      appFiles.filter(f => /workout\.media\b|\bmedia\?: unknown/.test(read(f))).length === 0)
    const callers = appFiles.filter(f => /'progress_picture'/.test(read(f)))
    check('one place in the app asks for a picture: hevyApi.fetchHevyProgressPicture, which checks the answer again', callers.join() === 'src/features/training/api/hevyApi.ts'
      && /callHevyApi\('progress_picture', \{ date \}\)[\s\S]{0,120}return hevyPictureUrl\(res\?\.picture_url\)/.test(read('src/features/training/api/hevyApi.ts')), callers)
    const later = fs.readdirSync(path.join(root, 'supabase/migrations')).filter(f => /^\d+_.*\.sql$/.test(f) && parseInt(f, 10) >= 243)
    const opened = later.filter(f => /grant[^;]*on (table )?(public\.)?hevy_(progress|workout)_pictures to[^;]*(authenticated|anon)|create policy[^;]*on (public\.)?hevy_(progress|workout)_pictures(?![^;]*app_owner_lock)/i.test(read(`supabase/migrations/${f}`).replace(/--.*$/gm, '')))
    check('no migration opens a picture table to the browser (a grant or a policy would hand it to the assistant\'s read query)', opened.length === 0, opened)
    check('…and none puts an audit trigger on one (the activity log would keep the address)', later.every(f => !/create trigger[^;]*on (public\.)?hevy_(progress|workout)_pictures/i.test(read(`supabase/migrations/${f}`).replace(/--.*$/gm, ''))))
    check('no migration gives a table the browser reads a column that could hold an address (243 adds only the kinds and a yes/no)', later.every(f => !/add column[^;]*(picture_url|media jsonb|\bmedia\b(?!_kinds))/i.test(read(`supabase/migrations/${f}`).replace(/--.*$/gm, ''))))
  }
  {
    const rules = require('../src/shared/query/persistRules.ts')
    const keys = read('src/shared/query/keys.ts')
    const q = (queryKey, gcTime) => ({ queryKey, status: 'success', dataUpdatedAt: Date.now() - 1000, gcTime })
    check('a progress picture\'s answer is never written to the device copy', rules.NEVER_KEPT.has('hevy-progress-picture') && !rules.keepsQuery(q(['hevy-progress-picture', '2026-12-15'], 300_000), Date.now()))
    check('…nor a workout\'s pictures', rules.NEVER_KEPT.has('hevy-workout-pictures') && !rules.keepsQuery(q(['hevy-workout-pictures', 'b459cba5'], 300_000), Date.now()))
    check('…each key is its own root (not under "hevy", whose answers are kept)', /progressPicture: \(date: string\) => \['hevy-progress-picture', date\] as const/.test(keys)
      && /workoutPictures: \(workoutId: string\) => \['hevy-workout-pictures', workoutId\] as const/.test(keys) && rules.keepsQuery(q(['hevy', 'workouts'], 300_000), Date.now()))
    const wHook = read('src/features/training/hooks/useHevyWorkouts.ts')
    const wUse = wHook.slice(wHook.indexOf('export function useHevyWorkoutPictures('), wHook.indexOf('// Payload comes from routineForm'))
    check('…the workout pictures\' hook drops the answer when the popup closes (gcTime 0), asks fresh, and only when told the workout has pictures', /queryKey: qk\.hevy\.workoutPictures\(workoutId\)/.test(wUse) && /gcTime:\s+0,/.test(wUse) && /staleTime: 0,/.test(wUse) && /enabled:\s+enabled && !!workoutId/.test(wUse))
    const hook = read('src/features/training/hooks/useHevyBodyMeasurements.ts')
    const use = hook.slice(hook.indexOf('export function useHevyProgressPicture('), hook.indexOf('// hevy_body_measurements is one of'))
    check('…and its hook drops the answer when the popup closes (gcTime 0) and asks fresh each time', /queryKey: qk\.hevy\.progressPicture\(date\)/.test(use) && /gcTime:\s+0,/.test(use) && /staleTime: 0,/.test(use))
    check('a Sync refreshes an open picture too (both roots are in the training group)', /training: \[\s*qk\.hevy\.all, qk\.hevy\.workoutPicturesAll, qk\.hevy\.progressPictureAll,/.test(read('src/shared/query/invalidate.ts')))
    check('a picture read is a query, never a mutation: nothing about it is written to the activity log by the app', !/useMutationWithFeedback[\s\S]{0,400}(progress_picture|workout_pictures)/.test(appFilesText()))
  }
  {
    // What draws a picture.
    const big = read('src/features/training/components/HevyPicture.tsx')
    const row = read('src/features/training/components/session/WorkoutPictures.tsx')
    const modal = read('src/features/health/components/body/ProgressPictureModal.tsx')
    const imgs = [...big.matchAll(/<img\b[^>]*>/g), ...row.matchAll(/<img\b[^>]*>/g)].map(m => m[0])
    check('every <img> of a Hevy picture sends no referrer and loads lazily', imgs.length === 2 && imgs.every(t => /referrerPolicy="no-referrer"/.test(t) && /loading="lazy"/.test(t)), imgs)
    check('the large picture is drawn only from an address that passed the app\'s check, in a box sized before it loads', /const safe = hevyPictureUrl\(url\)/.test(big) && /src=\{safe\}/.test(big) && /aspect-square h-\[/.test(big) && /aspect-\[3\/4\] h-\[/.test(big))
    check('a workout\'s frames come from the row\'s kinds, and the pictures only from the checked answer, in squares of a fixed size', /const frames = workoutPictureKinds\(kinds\)/.test(row) && /const loaded: WorkoutPicture\[\] = pictures\.data \?\? \[\]/.test(row)
      && /src=\{p\.url\}/.test(row) && /h-20 w-20/.test(row) && !/\.media\b/.test(row))
    check('…asked for only when the row says the workout has pictures: none for a workout without (no request, nothing drawn)', /useHevyWorkoutPictures\(workoutId, frames\.length > 0\)/.test(row) && /if \(frames\.length === 0\) return null/.test(row))
    check('…while loading the promised frames keep their boxes, and a failed read keeps the same room', /const count = pictures\.isPending \? frames\.length : loaded\.length/.test(row) && /className="flex h-20 items-center gap-3"/.test(row))
    check('the progress picture popup draws through HevyPicture and has no <img> of its own', !/<img\b/.test(modal) && /<HevyPicture url=\{picture\.data\}/.test(modal))
    check('both popups are ModalShell', /<ModalShell\b/.test(row) && /<ModalShell\b/.test(modal))
    const exercise = read('src/features/training/modals/ExerciseEntityModal.tsx')
    const notes = read('src/features/training/components/ExercisePinnedNotes.tsx')
    check('the exercise popup shows the pinned notes — one popup, so every way into an exercise has them', /<ExercisePinnedNotes notes=\{notes\.data \?\? \[\]\} \/>/.test(exercise) && /useHevyPinnedNotes\(templateId\)/.test(exercise))
    check('…its chips wait for the template only, never for the notes (they show at once from the device copy, offline too)', /\{template\.isPending \? \(\s*<SkeletonText lines=\{1\} \/>/.test(exercise) && !/template\.isPending \|\| notes\.isPending/.test(exercise))
    check('…and the notes draw when they arrive, in room kept by KeepRoom (none for an exercise without notes)', /<KeepRoom ids=\{`exNotes:\$\{templateId\}`\} loading=\{notes\.isPending\} remember=\{!notes\.isError\} first="none"/.test(exercise))
    check('…as text only (no HTML is made from a note), cut with <Truncate>, nothing drawn when there are none', !/dangerouslySetInnerHTML/.test(notes) && /<Truncate as="p" lines=\{3\}/.test(notes) && /if \(notes\.length === 0\) return null/.test(notes))
    check('…read-only: the app has no call that creates, changes or deletes a pinned note', !/pinned_note/.test(src['hevy-api'].slice(src['hevy-api'].indexOf(END)))
      && !/from\('hevy_pinned_notes'\)[\s\S]{0,80}\.(insert|update|upsert|delete)\(/.test(appFilesText()))
    const body = read('src/features/health/components/body/HevyMeasurementsCard.tsx')
    const form = read('src/features/health/components/body/BodyMeasurementForm.tsx')
    check('the measurement form warns by Save, in the warn tone, when the stored day has a progress picture — and only then', /const hasPicture = stored\?\.has_picture === true/.test(form)
      && /\{hasPicture && \(\s*<p data-tone="warn" role="note"[^>]*>\s*This entry has a progress picture in Hevy\. Saving may remove it there\.\s*<\/p>/.test(form)
      && form.indexOf('hasPicture && (') > form.indexOf('footer={') && form.indexOf('hasPicture && (') < form.indexOf('Save measurement'))
    check('Health → Body asks for a picture only when its camera button is pressed (no request on the first screen)', /\{pictureDate && <ProgressPictureModal date=\{pictureDate\}/.test(body) && /latest\.has_picture === true &&/.test(body)
      && !/useHevyProgressPicture/.test(body))
  }

  function appFilesText() {
    return walk('src').map(f => read(f)).join('\n')
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { console.error(e); process.exit(1) })
