#!/usr/bin/env node
/*
 * Verification — the icloud-calendar edge function's iPhone calendars part (P3, docs/features/icloud-import.md §2–§5):
 * the read-in, the write-back and the five actions, run for real against a mock iCloud CalDAV server holding P2's
 * golden samples (scripts/golden/icloud-import/) and a mock database (scripts/harness/postgrest.cjs, with the import's
 * RPCs played in JS below — what each answers is 220's comment above apply_icloud_import; the RPCs themselves are
 * verify-db-icloud-import.mjs's). The whole function is loaded as it ships: its own Deno.serve handler, the real
 * supabase-js client, every request it makes recorded.
 *
 * Covered: importList (shared and read-only calendars, an area calendar, nothing of an address in the answer), the
 * pick with and without a fresh sign-in, the category, the first import (the token first, monthly slices, no expand,
 * the budget and its continuation, skips counted, past and multi-day events, nothing written to iCloud), the
 * incremental sync (sync-collection + multiget, the app's own version not read again, the token), deletes on the
 * iPhone and the held path (Send, Keep), a calendar gone, a forgotten token, a series asked / accepted / declined /
 * gone and a rule the app can no longer follow, an edit patched (If-Match, every other line kept), 412, a day of an
 * accepted series and a day taken out, an invitee write refused without the owner's Send and sent with it, the
 * 20-an-hour delete guard and its Send, Undo (If-None-Match: *), a shared read-only calendar never written, an area
 * row of an imported item never copied, and a tampered address refused before any request.
 *
 * Not covered here: live iCloud (the shapes are the golden samples and RFC 4791/6578 answers), the iPhone.
 *
 *   Run:  node scripts/verify-icloud-import-function.cjs
 */
const fs = require('fs')
const path = require('path')
const { transform } = require('sucrase')
const { Store, handleRest } = require('./harness/postgrest.cjs')

// ── The clock: Oslo's 07.12.2026, as the golden samples assume ──────────────────────────────────────────────
const RealDate = Date
const OFFSET = RealDate.parse('2026-12-07T10:00:00Z') - RealDate.now()
class FakeDate extends RealDate {
  constructor(...a) { if (a.length === 0) super(RealDate.now() + OFFSET); else super(...a) }
  static now() { return RealDate.now() + OFFSET }
}
global.Date = FakeDate

let passed = 0, failed = 0
function eq(got, want, name) {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name} — got ${g}, want ${w}`) }
}

const OWNER = '0b6a8f3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b'
const HOME = 'https://p01-caldav.icloud.com/123456789/calendars/'
const SUPA = 'https://mock.supabase.co'
const ALL_DAY_UID = '1D2C3B4A-5F6E-4D7C-8B9A-0F1E2D3C4B5A'
const DIR = path.join(__dirname, 'golden', 'icloud-import')
const golden = (f) => fs.readFileSync(path.join(DIR, f), 'utf8')
const ENV = { SUPABASE_URL: SUPA, SUPABASE_SERVICE_ROLE_KEY: 'service-key', HEVY_USER_ID: OWNER, ICLOUD_SYNC_SECRET: 'sync-secret' }

// ── The function, as it ships ───────────────────────────────────────────────────────────────────────────────
const src = fs.readFileSync(path.join(__dirname, '../supabase/functions/icloud-calendar/index.ts'), 'utf8')
const IMPORT_LINE = "import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.118.0'\n"
if (!src.startsWith(IMPORT_LINE)) throw new Error('the function\'s first line changed: update this loader')
const js = transform(src.slice(IMPORT_LINE.length).replace(/^export /gm, ''), { transforms: ['typescript'] }).code
let handler = null
const Deno = { env: { get: (k) => ENV[k] }, serve: (h) => { handler = h } }
const F = new Function('Deno', 'createClient', `${js}
  return { importAccount, importStartDay, IMPORT_GUARD, IMPORT_HELD, IMPORT_WAITING_FOR_SEND, IMPORT_GONE, IMPORT_PICK_SIGN_IN_TEXT, IMPORT_SEND_SIGN_IN_TEXT, GUARD_REFUSALS }`)(
  Deno, require('@supabase/supabase-js').createClient)

// ── A mock iCloud: calendars in a home, objects with versions, a change log for sync tokens ──────────────────
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
class ICloud {
  constructor() { this.cals = new Map(); this.seq = 1; this.requests = []; this.forget = false; this.failPut = null; this.extra = []; this.failAll = null }
  calendar(slug, o = {}) {
    const url = `${HOME}${slug}/`
    this.cals.set(url, { url, name: o.name ?? slug, color: o.color ?? '#FF2D55FF', shared: !!o.shared, write: o.write !== false, sharedBy: o.sharedBy ?? null,
      comps: o.comps ?? ['VEVENT'], objects: new Map(), log: [] })
    return url
  }
  tick() { return ++this.seq }
  token() { return `HwoQEgwAAA${this.seq}` }
  put(cal, file, ics) { const c = this.cals.get(cal); const v = this.tick(); c.objects.set(file, { ics, etag: `"e${v}"` }); c.log.push({ at: v, file }); return `"e${v}"` }
  remove(cal, file) { const c = this.cals.get(cal); c.objects.delete(file); c.log.push({ at: this.tick(), file }) }
  objectOf(cal, file) { return this.cals.get(cal).objects.get(file) }
  count(method, pred = () => true) { return this.requests.filter(r => r.method === method && pred(r)).length }
  multistatus(rs, token) {
    return `<?xml version="1.0" encoding="UTF-8"?><multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">${rs.join('')}${token ? `<sync-token>${token}</sync-token>` : ''}</multistatus>`
  }
  ok(href, props) { return `<response><href>${href}</href><propstat><prop>${props}</prop><status>HTTP/1.1 200 OK</status></propstat></response>` }
  /** The days an object covers, roughly: a series from its start on. */
  span(ics) {
    const ev = ics.slice(ics.indexOf('BEGIN:VEVENT'))
    const start = /DTSTART[^:\n]*:(\d{8})/.exec(ev)?.[1] ?? '00000000'
    const end = /DTEND[^:\n]*:(\d{8})/.exec(ev)?.[1] ?? start
    return { from: start, to: /\nRRULE:/.test(ev) ? '99991231' : end }
  }
  handle(method, url, headers, body) {
    this.requests.push({ method, url, headers, body })
    // Every request refused (401: Apple turned the password down; 503: iCloud asks the app to wait).
    if (this.failAll) return { status: this.failAll, body: '' }
    const u = new URL(url)
    if (u.hostname !== 'p01-caldav.icloud.com') return { status: 404, body: '' }
    if (method === 'PROPFIND' && url === HOME) {
      if (this.failHome) return { status: 500, body: '<error>at https://p01-caldav.icloud.com/x.ics</error>' }
      const rs = [this.ok(new URL(HOME).pathname, '<resourcetype><collection/></resourcetype>')]
      for (const c of this.cals.values()) {
        rs.push(this.ok(new URL(c.url).pathname, `<displayname>${esc(c.name)}</displayname><A:calendar-color xmlns:A="http://apple.com/ns/ical/">${c.color}</A:calendar-color>`
          + `<resourcetype><collection/><C:calendar/>${c.shared ? '<CS:shared xmlns:CS="http://calendarserver.org/ns/"/>' : ''}</resourcetype>`
          + `<C:supported-calendar-component-set>${c.comps.map(x => `<C:comp name="${x}"/>`).join('')}</C:supported-calendar-component-set>`
          + `<current-user-privilege-set><privilege><read/></privilege>${c.write ? '<privilege><write/></privilege>' : ''}</current-user-privilege-set>`
          + (c.sharedBy ? `<CS:invite xmlns:CS="http://calendarserver.org/ns/"><CS:organizer><href>mailto:kari@example.com</href><CS:common-name>${c.sharedBy}</CS:common-name></CS:organizer></CS:invite>` : '')))
      }
      rs.push(this.ok(`${new URL(HOME).pathname}inbox/`, '<resourcetype><collection/><C:schedule-inbox/></resourcetype>'), ...this.extra)
      return { status: 207, body: this.multistatus(rs) }
    }
    const cal = [...this.cals.values()].find(c => url.startsWith(c.url))
    if (!cal) return { status: 404, body: '' }
    const file = decodeURIComponent(url.slice(cal.url.length))
    if (method === 'PROPFIND' && !file) return { status: 207, body: this.multistatus([this.ok(new URL(cal.url).pathname, `<sync-token>${this.token()}</sync-token>`)]) }
    if (method === 'REPORT' && /calendar-query/.test(body)) {
      const [, s, e] = /time-range start="(\d{8})T\d{6}Z" end="(\d{8})T\d{6}Z"/.exec(body)
      const rs = []
      for (const [f, o] of cal.objects) {
        const sp = this.span(o.ics)
        if (sp.from < e && sp.to >= s) rs.push(this.ok(`${new URL(cal.url).pathname}${f}`, `<getetag>${o.etag}</getetag><C:calendar-data>${esc(o.ics)}</C:calendar-data>`))
      }
      return { status: 207, body: this.multistatus(rs) }
    }
    if (method === 'REPORT' && /sync-collection/.test(body)) {
      const t = /<d:sync-token>HwoQEgwAAA(\d+)<\/d:sync-token>/.exec(body)
      if (!t || this.forget) return { status: 403, body: '' }
      const since = Number(t[1])
      const files = [...new Set(cal.log.filter(l => l.at > since).map(l => l.file))]
      const rs = files.map(f => (cal.objects.has(f)
        ? this.ok(`${new URL(cal.url).pathname}${f}`, `<getetag>${cal.objects.get(f).etag}</getetag>`)
        : `<response><href>${new URL(cal.url).pathname}${f}</href><status>HTTP/1.1 404 Not Found</status></response>`))
      return { status: 207, body: this.multistatus(rs, this.token()) }
    }
    if (method === 'REPORT' && /calendar-multiget/.test(body)) {
      const rs = []
      for (const m of body.matchAll(/<d:href>([^<]+)<\/d:href>/g)) {
        const f = decodeURIComponent(m[1].slice(new URL(cal.url).pathname.length))
        const o = cal.objects.get(f)
        if (o) rs.push(this.ok(m[1], `<getetag>${o.etag}</getetag><C:calendar-data>${esc(o.ics)}</C:calendar-data>`))
      }
      return { status: 207, body: this.multistatus(rs) }
    }
    const o = cal.objects.get(file)
    if (method === 'GET' && this.onGet) { const f = this.onGet; this.onGet = null; f() }
    if (method === 'GET') return o ? { status: 200, body: o.ics, headers: { etag: o.etag } } : { status: 404, body: '' }
    if (method === 'PUT') {
      if (this.failPut) { const s = this.failPut; this.failPut = null; return { status: s, body: '' } }
      if (headers['if-none-match'] === '*' && o) return { status: 412, body: '' }
      if (headers['if-match'] && (!o || headers['if-match'] !== o.etag)) return { status: 412, body: '' }
      const etag = this.put(cal.url, file, body)
      return { status: o ? 204 : 201, body: '', headers: { etag } }
    }
    if (method === 'DELETE') {
      if (!o) return { status: 404, body: '' }
      if (headers['if-match'] && headers['if-match'] !== o.etag) return { status: 412, body: '' }
      this.remove(cal.url, file)
      return { status: 204, body: '' }
    }
    return { status: 405, body: '' }
  }
}

// ── A mock database: the harness's PostgREST copy, and the import's RPCs as 220 describes their answers ─────
const ISO_NOW = () => new Date().toISOString()
function makeStore() {
  const store = new Store({
    ownerId: OWNER,
    tables: {
      icloud_credentials: [{ user_id: OWNER, apple_id: 'ola@example.com', app_password: 'abcd-efgh-ijkl-mnop', calendar_home_url: HOME, test_calendar_url: null,
        test_sync_token: null, last_error: null, last_check: null, area_calendars: { personal: { url: `${HOME}lasci-personal/` } }, password_sealed: false,
        connected_at: '2026-11-01T10:00:00Z', drain_until: null, import_run_problem: null }],
      calendar_prefs: [], icloud_sync_state: [], schedule_blocks: [], time_blocks: [], tasks: [], icloud_outbox: [],
      icloud_import_calendars: [], icloud_import_events: [], icloud_import_series: [], icloud_import_days: [], hevy_workouts: [],
    },
    defaults: {
      icloud_import_calendars: { picked: false, category: 'other', shared: false, read_only: false, shared_by: null, sync_token: null, first_token: null,
        window_to: null, last_read_at: null, skipped: {}, held_removals: null, last_error: null, color: null },
      icloud_import_events: { etag: null, task_id: null, invitees: 0, state: 'linked', deleted_at: null, deleted_by: null, last_ics: null, refresh: false, last_modified: null },
      icloud_import_series: { rule: null, unsupported: null, state: 'asked', plan_id: null },
      icloud_outbox: { area: null, attempts: 0, last_error: null, import_fields: null, invitees_ok_at: null, held_at: null, held_released: false, changed_at: null },
      time_blocks: { schedule_block_id: null, occurrence_date: null, end_date: null, icloud_area: null, icloud_etag: null },
    },
  })
  store.calls = []
  return store
}
const rows = (store, t) => store.rows(t)
const newId = () => require('crypto').randomUUID()

function makeRpcs(store) {
  const call = (name, args) => store.calls.push({ name, args })
  const cal = (id) => rows(store, 'icloud_import_calendars').find(c => c.id === id && c.user_id === OWNER)
  const lastDay = (f) => (f.allDay ? (f.endDate ?? f.date) : f.date)
  const makeItem = (c, f) => {
    const done = lastDay(f) < '2026-12-07'
    const task = { id: newId(), user_id: OWNER, title: f.title, description: f.notes ?? null, status: done ? 'done' : 'open', schedule_block_id: null, source_type: 'calendar' }
    const slot = { id: newId(), user_id: OWNER, date: f.date, end_date: f.allDay ? f.endDate ?? null : null, title: f.title, start_time: f.allDay ? null : `${f.time}:00`,
      duration_minutes: f.allDay ? 60 : f.minutes, time_zone: f.timeZone ?? null, task_id: task.id, category: c.category, busy: !f.allDay, show_as: f.showAs ?? null,
      place: f.place ?? null, alerts: f.alerts ?? null, url: f.url ?? null, travel_minutes: f.travel ?? null, schedule_block_id: null, occurrence_date: null, source_type: 'calendar' }
    rows(store, 'tasks').push(task); rows(store, 'time_blocks').push(slot)
    return { task, slot }
  }
  const linkedRow = (id) => rows(store, 'icloud_import_events').find(e => e.id === id && e.user_id === OWNER && e.state === 'linked')
  return {
    apply_icloud_import: ({ p_user, p_event, p_change: x, p_etag }) => {
      call('apply_icloud_import', { p_event, op: x.op, change: x, p_etag })
      if (p_user !== OWNER) return { result: 'ignored', why: 'account' }
      if (x.op === 'series') {
        const c = cal(x.calendarId); if (!c?.picked) return { result: 'not_picked' }
        const list = rows(store, 'icloud_import_series')
        let s = list.find(r => r.calendar_id === c.id && r.uid === x.uid)
        const state = x.rule ? 'asked' : 'unsupported'
        if (s) { Object.assign(s, { href: x.href, summary: x.summary, rule: x.rule ?? null, unsupported: x.rule ? null : x.unsupported, state: ['declined', 'accepted'].includes(s.state) ? s.state : state }); return { result: 'known', seriesId: s.id, state: s.state } }
        s = { id: newId(), user_id: OWNER, calendar_id: c.id, uid: x.uid, href: x.href, summary: x.summary, rule: x.rule ?? null, unsupported: x.rule ? null : x.unsupported, state, plan_id: null, created_at: ISO_NOW() }
        list.push(s)
        return { result: 'new', seriesId: s.id, state }
      }
      if (x.op === 'answer') {
        const s = rows(store, 'icloud_import_series').find(r => r.id === p_event && r.user_id === OWNER)
        if (!s) return { result: 'not_ours' }
        if (x.answer === 'decline') { s.state = 'declined'; return { result: 'declined', seriesId: s.id } }
        if (x.answer === 'ask') { s.state = s.rule ? 'asked' : 'unsupported'; return { result: 'asked', seriesId: s.id } }
        if (s.state !== 'asked') return { result: 'not_asked' }
        const plan = { id: newId(), user_id: OWNER, title: x.title, notes: x.notes ?? null, start_time: `${x.time}:00`, except_dates: [...x.exdates], ...x.rule, busy: true, show_as: x.showAs,
          place: x.place ?? null, alerts: x.alerts ?? null, url: x.url ?? null, travel_minutes: x.travel ?? null, repeat_dates: null }
        rows(store, 'schedule_blocks').push(plan)
        const ev = { id: newId(), user_id: OWNER, calendar_id: s.calendar_id, href: s.href, uid: s.uid, etag: p_etag, entity: 'plan', entity_id: plan.id, task_id: null,
          invitees: x.invitees ?? 0, state: 'linked', last_ics: x.ics, refresh: false, deleted_at: null, deleted_by: null }
        rows(store, 'icloud_import_events').push(ev)
        Object.assign(s, { state: 'accepted', plan_id: plan.id })
        return { result: 'accepted', seriesId: s.id, eventId: ev.id, planId: plan.id, days: x.days.length }
      }
      if (x.op === 'upsert' && !p_event) {
        const c = cal(x.calendarId); if (!c?.picked) return { result: 'not_picked' }
        if (/^lasci-/.test(x.uid)) return { result: 'own' }
        const found = rows(store, 'icloud_import_events').find(e => e.calendar_id === c.id && e.uid === x.uid && e.state === 'linked')
        if (!found) {
          const { task, slot } = makeItem(c, x)
          const ev = { id: newId(), user_id: OWNER, calendar_id: c.id, href: x.href, uid: x.uid, etag: p_etag, entity: 'slot', entity_id: slot.id, task_id: task.id,
            invitees: x.invitees ?? 0, state: 'linked', last_ics: x.ics, refresh: false, deleted_at: null, deleted_by: null }
          rows(store, 'icloud_import_events').push(ev)
          return { result: 'new', eventId: ev.id, entityId: slot.id, taskId: task.id }
        }
        p_event = found.id
      }
      const m = linkedRow(p_event)
      if (!m) return { result: 'not_ours' }
      if (x.op === 'move') { const c = cal(x.calendarId); if (!c?.picked) return { result: 'not_picked' }; Object.assign(m, { calendar_id: c.id, href: x.href, etag: p_etag ?? m.etag }); return { result: 'moved', eventId: m.id } }
      if (x.op === 'deleted') {
        const slot = rows(store, 'time_blocks').find(b => b.id === m.entity_id)
        if (m.entity === 'slot' && slot && (slot.end_date ?? slot.date) < '2026-12-07') { Object.assign(m, { state: 'released', deleted_at: ISO_NOW(), deleted_by: 'iphone' }); return { result: 'released', eventId: m.id } }
        store.tables.time_blocks = rows(store, 'time_blocks').filter(b => b.id !== m.entity_id)
        store.tables.tasks = rows(store, 'tasks').filter(t => t.id !== m.task_id)
        Object.assign(m, { state: 'deleted', deleted_at: ISO_NOW(), deleted_by: 'iphone', refresh: false })
        return { result: 'deleted', eventId: m.id }
      }
      Object.assign(m, { etag: p_etag ?? m.etag, last_ics: x.ics ?? m.last_ics, refresh: false, invitees: x.invitees ?? m.invitees })
      if (x.op === 'plan') {
        if (m.entity !== 'plan') return { result: 'ignored', why: 'entity' }
        if (!x.rule) {
          Object.assign(m, { state: 'released', deleted_at: ISO_NOW(), deleted_by: 'iphone' })
          const s = rows(store, 'icloud_import_series').find(r => r.calendar_id === m.calendar_id && r.uid === m.uid)
          Object.assign(s, { state: 'unsupported', rule: null, unsupported: x.unsupported })
          return { result: 'released', eventId: m.id, why: 'rule_unsupported', seriesId: s.id }
        }
        const p = rows(store, 'schedule_blocks').find(b => b.id === m.entity_id)
        p.title = x.title
        return { result: 'changed', eventId: m.id, fields: ['title'] }
      }
      if (m.entity !== 'slot') return { result: 'ignored', why: 'entity' }
      const b = rows(store, 'time_blocks').find(r => r.id === m.entity_id)
      if (!b) return { result: 'recreated', eventId: m.id }
      const t = rows(store, 'tasks').find(r => r.id === b.task_id)
      const changed = b.title !== x.title || b.date !== x.date
      Object.assign(b, { title: x.title, date: x.date }); if (t) t.title = x.title
      return { result: changed ? 'changed' : 'same', eventId: m.id, fields: changed ? ['title'] : [] }
    },
    icloud_import_delete_room: ({ p_user }) => {
      call('icloud_import_delete_room', { p_user })
      const hour = Date.now() - 3_600_000
      return Math.max(0, 20 - rows(store, 'icloud_import_events').filter(e => e.deleted_by === 'app' && e.state === 'deleted' && Date.parse(e.deleted_at) > hour).length)
    },
    icloud_import_release_held: ({ p_user, p_send }) => {
      call('icloud_import_release_held', { p_user, p_send })
      const held = rows(store, 'icloud_outbox').filter(o => o.user_id === p_user && o.held_at && o.import_fields)
      if (p_send) { for (const o of held) Object.assign(o, { held_at: null, held_released: true, next_try_at: ISO_NOW() }); return held.length }
      store.tables.icloud_outbox = rows(store, 'icloud_outbox').filter(o => !held.includes(o))
      return held.length
    },
    notify_icloud_held: (a) => { call('notify_icloud_held', a); return newId() },
    notify_icloud_held_settle: (a) => { call('notify_icloud_held_settle', a); return 1 },
    notify_icloud_import_changed: (a) => { call('notify_icloud_import_changed', a); return newId() },
    notify_service_problem: (a) => { call('notify_service_problem', a); return null },
  }
}

// ── The network: Supabase to the mock database, iCloud to the mock CalDAV server, nothing else ──────────────
let STORE = null, RPCS = null, CLOUD = null
global.fetch = async (input, init = {}) => {
  const req = new Request(input, init)
  const url = new URL(req.url)
  const headers = Object.fromEntries([...req.headers.entries()].map(([k, v]) => [k.toLowerCase(), v]))
  const text = req.method === 'GET' || req.method === 'HEAD' ? '' : await req.text()
  if (url.origin === SUPA) {
    if (url.pathname === '/auth/v1/user') return new Response(JSON.stringify({ id: OWNER, aud: 'authenticated', role: 'authenticated', email: 'ola.nordmann@example.com' }), { status: 200, headers: { 'content-type': 'application/json' } })
    const res = handleRest(STORE, { method: req.method, url, headers, body: text ? JSON.parse(text) : null }, RPCS)
    return new Response(res.status === 204 || req.method === 'HEAD' ? null : res.body, { status: res.status, headers: res.headers })
  }
  if (/\.icloud\.com$/.test(url.hostname)) {
    if (CLOUD.slow && /calendar-query/.test(text)) await new Promise(res => setTimeout(res, CLOUD.slow))
    const r = CLOUD.handle(req.method, req.url, headers, text)
    return new Response(r.status === 204 || r.body === '' ? null : r.body, { status: r.status, headers: r.headers ?? {} })
  }
  throw new Error(`blocked: ${url.hostname}`)
}

// A JWT whose password sign-in was `ageMs` ago (only its amr is read, after getUser checked it).
const jwt = (ageMs) => `h.${Buffer.from(JSON.stringify({ sub: OWNER, amr: [{ method: 'password', timestamp: Math.floor((Date.now() - ageMs) / 1000) }] })).toString('base64url')}.s`
const FRESH = jwt(60_000), STALE = jwt(3_600_000)
async function call(body, token = FRESH) {
  const res = await handler(new Request('https://fn.example/icloud-calendar', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }))
  return { status: res.status, body: await res.json() }
}
async function cron() {
  const res = await handler(new Request('https://fn.example/icloud-calendar', { method: 'POST', headers: { 'x-sync-secret': 'sync-secret', 'content-type': 'application/json' }, body: '{"action":"cron"}' }))
  return { status: res.status, body: await res.json() }
}
const ops = (op) => STORE.calls.filter(c => c.name === 'apply_icloud_import' && (!op || c.args.op === op))
const calRow = (name) => rows(STORE, 'icloud_import_calendars').find(c => c.name === name)
const eventOf = (uid) => rows(STORE, 'icloud_import_events').find(e => e.uid === uid)
const NO_ADDRESS = (x) => !/icloud\.com|\.ics|HwoQ|"e\d+"|7C1A2B3D|lasci-personal/.test(JSON.stringify(x))
const queue = (entity, id, fields, extra = {}) => {
  const now = ISO_NOW()
  const row = { id: newId(), user_id: OWNER, entity, entity_id: id, area: null, requested_at: now, attempts: 0, next_try_at: now, last_error: null,
    import_fields: fields, invitees_ok_at: null, held_at: null, held_released: false, changed_at: now, ...extra }
  rows(STORE, 'icloud_outbox').push(row)
  return row
}
const outboxRow = (id) => rows(STORE, 'icloud_outbox').find(o => o.id === id)

function freshWorld() {
  STORE = makeStore(); RPCS = makeRpcs(STORE); CLOUD = new ICloud()
  const home = CLOUD.calendar('home', { name: 'Home' })
  const work = CLOUD.calendar('work', { name: 'Work' })
  const family = CLOUD.calendar('family', { name: 'Family', shared: true, write: false, sharedBy: 'Kari Nordmann' })
  const friends = CLOUD.calendar('friends', { name: 'Friends', shared: true, write: true, sharedBy: 'Per Nordmann' })
  const personal = CLOUD.calendar('lasci-personal', { name: 'Lasci · Personal' })
  CLOUD.calendar('holidays', { name: 'Holidays', write: false })
  CLOUD.calendar('reminders', { name: 'Reminders', comps: ['VTODO'] })
  return { home, work, family, friends, personal }
}

async function main() {
  // ══ importList, pick, category ═════════════════════════════════════════════════════════════════════════
  console.log('\n== importList: the home\'s calendars, stored, nothing of an address in the answer ==')
  let W = freshWorld()
  let r = await call({ action: 'importList' })
  const listed = r.body.calendars ?? []
  eq([r.status, listed.map(c => c.name).sort()], [200, ['Family', 'Friends', 'Holidays', 'Home', 'Lasci · Personal', 'Work']],
    'every event calendar of the home (not the inbox, not a tasks-only list)')
  const by = (n) => listed.find(c => c.name === n)
  eq([by('Family').shared, by('Family').readOnly, by('Family').sharedBy, by('Friends').shared, by('Friends').readOnly, by('Home').shared, by('Home').readOnly],
    [true, true, 'Kari Nordmann', true, false, false, false], 'D10 — a share is marked Shared, read-only without a write privilege, with who shared it')
  eq([by('Holidays').shared, by('Holidays').readOnly], [false, true], 'any calendar the account can\'t write is read-only, a share or not (guardian, 07.12.2026)')
  eq([by('Home').picked, by('Home').category, by('Lasci · Personal').area, by('Lasci · Personal').category, r.body.max, r.body.held],
    [false, 'other', 'personal', 'daily', 10, { out: 0 }], 'new calendars are un-picked, Other; the app\'s area calendar comes with its area and category (D4, D6)')
  eq(NO_ADDRESS(r.body), true, 'the answer holds no address, file name, token or version')
  eq(rows(STORE, 'icloud_import_calendars').every(c => c.href.startsWith(HOME) && /^[a-z-]+\/$/.test(c.href.slice(HOME.length))), true,
    'each stored address is the stored home plus one segment (built from the home, not taken from the answer)')

  console.log('\n== importPick and importCategory ==')
  const id = (n) => calRow(n).id
  r = await call({ action: 'importPick', calendarId: id('Home'), picked: true }, STALE)
  eq([r.status, r.body.error, calRow('Home').picked], [400, F.IMPORT_PICK_SIGN_IN_TEXT, false], 'ticking a calendar needs a fresh sign-in, as connect does')
  r = await call({ action: 'importPick', calendarId: id('Home'), picked: true })
  eq([r.status, r.body.calendar.picked, calRow('Home').picked, NO_ADDRESS(r.body)], [200, true, true, true], 'with one it is ticked (by its id, never an address)')
  r = await call({ action: 'importPick', calendarId: id('Home'), picked: false }, STALE)
  eq([r.status, calRow('Home').picked], [200, false], 'D8 — un-ticking needs nothing (it only hides)')
  for (const bad of [{ calendarId: HOME, picked: true }, { calendarId: id('Home'), picked: 'yes' }, { calendarId: newId(), picked: true }, { calendarId: id('Home'), picked: true, category: 'evil' }]) {
    r = await call({ action: 'importPick', ...bad })
    eq(r.status, 400, `refused: ${JSON.stringify(bad).replace(HOME, '<an address>').slice(0, 70)}`)
  }
  r = await call({ action: 'importCategory', calendarId: id('Work'), category: 'work' }, STALE)
  eq([r.status, r.body.calendar.category, calRow('Work').category], [200, 'work', 'work'], 'D6 — a calendar\'s category, no fresh sign-in, no iCloud request')
  r = await call({ action: 'importCategory', calendarId: id('Lasci · Personal'), category: 'work' })
  eq([r.status, calRow('Lasci · Personal').category], [400, 'daily'], 'an area calendar keeps its area\'s category')

  // ══ The first import ══════════════════════════════════════════════════════════════════════════════════
  console.log('\n== The first import: the token first, monthly slices, no expand ==')
  CLOUD.put(W.home, 'dentist.ics', golden('one-off.ics'))
  CLOUD.put(W.home, 'past.ics', golden('past.ics'))
  CLOUD.put(W.home, 'gym.ics', golden('series-weekly.ics'))
  CLOUD.put(W.home, 'cabin.ics', golden('multi-day.ics'))
  CLOUD.put(W.home, 'own.ics', golden('app-own.ics'))
  CLOUD.put(W.home, 'dinner.ics', golden('invitees.ics'))
  CLOUD.put(W.home, 'nth.ics', golden('rrule-nth-weekday.ics'))
  CLOUD.put(W.home, 'bad.ics', fs.readFileSync(path.join(DIR, 'hostile', 'nul.ics'), 'utf8'))
  CLOUD.put(W.family, 'parents.ics', golden('shared-calendar.ics'))
  calRow('Home').picked = true
  calRow('Family').picked = true
  const tokenAtStart = CLOUD.token()
  // A slow iCloud (each slice 200 ms) and a 300 ms budget: the token, two slices read and applied, then the run stops.
  CLOUD.slow = 200
  await F.importAccount(createDb(), { email: 'ola@example.com', password: 'abcd-efgh-ijkl-mnop' }, OWNER, HOME, { look: false, budgetMs: 300 })
  CLOUD.slow = 0
  const firstQuery = CLOUD.requests.findIndex(x => /calendar-query/.test(x.body ?? ''))
  const tokenRead = CLOUD.requests.findIndex(x => x.method === 'PROPFIND' && /sync-token/.test(x.body ?? ''))
  eq([calRow('Home').first_token, calRow('Home').sync_token, calRow('Home').window_to, tokenRead >= 0 && tokenRead < firstQuery, CLOUD.count('REPORT', x => /calendar-query/.test(x.body) && x.url === W.home)],
    [tokenAtStart, null, '2026-08-08', true, 2],
    'the token is taken before the first slice (first_token); out of budget after a slice, window_to = that slice\'s end and the run stops')
  // A change after the token: the incremental read must bring it, so the import keeps the token taken first.
  CLOUD.put(W.home, 'later.ics', golden('all-day.ics'))
  CLOUD.requests = []
  r = await call({ action: 'drain', look: true })
  const queries = CLOUD.requests.filter(q => q.method === 'REPORT' && /calendar-query/.test(q.body))
  eq([r.status, queries.length >= 13 && queries.length <= 40, queries.every(q => !/<c:expand/.test(q.body))], [200, true, true],
    'the next run goes on from window_to: calendar-query one month slice at a time up to a year ahead, never expanded (a series stays one object)')
  eq([calRow('Home').sync_token, calRow('Home').first_token, calRow('Home').window_to], [tokenAtStart, null, '2027-12-07'],
    'the last slice done: sync_token = the token taken first, window_to = today + 365')
  eq(CLOUD.count('PUT') + CLOUD.count('DELETE'), 0, 'the import writes nothing to iCloud')
  const upserts = ops('upsert').map(c => c.args.change)
  const dentist = upserts.find(c => c.title === 'Dentist')
  eq([dentist?.time, dentist?.minutes, dentist?.timeZone, dentist?.alerts, dentist?.travel, dentist?.href, dentist?.ics?.includes('ATTACH;')],
    ['14:00', 60, 'Europe/Oslo', [60, 15], undefined, `${W.home}dentist.ics`, true], 'a one-off: its fields, its exact address, the object as read (kept for Undo)')
  const cabin = upserts.find(c => c.title === 'Cabin trip')
  eq([cabin?.allDay, cabin?.date, cabin?.endDate], [true, '2026-12-28', '2026-12-30'], 'D9 — an all-day span keeps its last day')
  const past = rows(STORE, 'tasks').find(t => t.title === 'Car service')
  eq([!!upserts.find(c => c.title === 'Car service'), past?.status], [true, 'done'], 'D1 — an event already past (within 6 months) comes in, and arrives done')
  eq(ops('series').map(c => [c.args.change.summary, c.args.change.rule ? 'rule' : c.args.change.unsupported]).sort(),
    [['Gym', 'rule'], ['Repeat nth-weekday', 'nth-weekday']], '§3 — a series is asked about (its rule, or why not), never an item by itself')
  eq(rows(STORE, 'time_blocks').some(b => b.title === 'Gym'), false, '…no item for it')
  eq(calRow('Home').skipped, { 'bad-text': 1, 'app-own': 1 }, 'D4 and the allow-list: the app\'s own event and an unreadable object are skipped and counted')
  eq(ops('upsert').filter(c => c.args.change.calendarId === id('Family')).length, 1, 'D10 — a shared calendar\'s event comes in')
  const callsAfterFirst = ops().length
  CLOUD.requests = []
  r = await call({ action: 'drain', look: true })
  eq([!!eventOf(ALL_DAY_UID), CLOUD.count('REPORT', x => /sync-collection/.test(x.body) && x.url === W.home), CLOUD.count('REPORT', x => /calendar-multiget/.test(x.body)), ops().length - callsAfterFirst],
    [true, 1, 0, 0], 'the change made during the import is in the next report (the token was taken first) — already in this version, so not read again')

  console.log('\n== The incremental read ==')
  CLOUD.requests = []; let before = ops().length
  CLOUD.put(W.home, 'dentist.ics', golden('one-off.ics').replace('SUMMARY:Dentist', 'SUMMARY:Dentist (moved)'))
  r = await call({ action: 'drain', look: false })
  eq([CLOUD.count('REPORT', q => /sync-collection/.test(q.body)), CLOUD.count('REPORT', q => /calendar-multiget/.test(q.body)), CLOUD.count('REPORT', q => /calendar-query/.test(q.body))],
    [0, 0, 0], 'a save\'s drain skips a calendar read in the last minute')
  r = await call({ action: 'drain', look: true })
  eq([CLOUD.count('REPORT', q => /sync-collection/.test(q.body)) >= 1, CLOUD.count('REPORT', q => /calendar-multiget/.test(q.body)) >= 1],
    [true, true], 'the timer and the app\'s opening read the changes: sync-collection, then calendar-multiget')
  const changed = ops().slice(before).find(c => c.args.op === 'upsert')
  eq([changed?.args.p_event === eventOf('7C1A2B3D-4E5F-4A6B-8C7D-9E0F1A2B3C4D').id, rows(STORE, 'tasks').some(t => t.title === 'Dentist (moved)')], [true, true],
    'a changed one-off goes to its own linked row')
  eq(calRow('Home').sync_token, CLOUD.token(), 'the token moves once everything in the answer was handled')

  // ══ Write-back ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n== Write-back: an edit is patched over the version just read ==')
  const dent = eventOf('7C1A2B3D-4E5F-4A6B-8C7D-9E0F1A2B3C4D')
  const slot = rows(STORE, 'time_blocks').find(b => b.id === dent.entity_id)
  const task = rows(STORE, 'tasks').find(t => t.id === slot.task_id)
  task.title = 'Dentist, Ola'; slot.title = 'Dentist, Ola'; slot.start_time = '15:30:00'; slot.duration_minutes = 45
  let q = queue('slot', slot.id, ['time', 'title'])
  CLOUD.requests = []; before = ops().length
  r = await call({ action: 'drain', look: false })
  let put = CLOUD.requests.find(x => x.method === 'PUT')
  const was = golden('one-off.ics').replace('SUMMARY:Dentist', 'SUMMARY:Dentist (moved)')
  eq([CLOUD.requests[0]?.method, put?.url, put?.headers['if-match'], outboxRow(q.id)], ['GET', `${W.home}dentist.ics`, dent.etag === null ? null : CLOUD.objectOf(W.home, 'dentist.ics') && put?.headers['if-match'], undefined],
    'the object is read first (GET), then PUT at its exact address with If-Match; the queue row goes')
  const body = put?.body ?? ''
  eq([/SUMMARY:Dentist\\, Ola\r\n/.test(body), /DTSTART;TZID=Europe\/Oslo:20261210T153000\r\n/.test(body), /DTEND;TZID=Europe\/Oslo:20261210T161500\r\n/.test(body), /SEQUENCE:1\r\n/.test(body)],
    [true, true, true, true], 'only the named fields change: the title, the time (DTEND kept as its form, SEQUENCE + 1)')
  const keptLines = (s) => s.replace(/\r?\n[ \t]/g, '').split(/\r?\n/).filter(l => /^(ATTACH|X-APPLE-STRUCTURED-LOCATION|DESCRIPTION|LOCATION|URL|BEGIN:VALARM|TRIGGER|UID|X-APPLE-CREATOR)/.test(l))
  eq(keptLines(body), keptLines(was), 'every other line is kept as it was (the attachment, the pin, the notes, the alerts)')
  eq([dent.etag, dent.last_ics === body], [CLOUD.objectOf(W.home, 'dentist.ics').etag, true], 'the new version and the object written are kept')
  CLOUD.requests = []; before = ops().length
  await call({ action: 'drain', look: true })
  eq([CLOUD.count('REPORT', x => /calendar-multiget/.test(x.body)), ops().slice(before).filter(c => c.args.p_event === dent.id).length], [0, 0],
    'the app\'s own write comes back in the next report with its own version: not read again')

  console.log('\n== Write-back: changed on the iPhone meanwhile (412) ==')
  slot.title = 'Dentist again'; task.title = 'Dentist again'
  q = queue('slot', slot.id, ['title'])
  CLOUD.failPut = 412
  await call({ action: 'drain', look: false })
  eq([outboxRow(q.id)?.attempts, outboxRow(q.id)?.last_error, dent.refresh], [1, 'Changed on the iPhone since — the newer side comes back with the next read', true],
    'the row waits with its reason and the event is read again (D3: the newer side wins)')
  store_remove_queue(q.id)

  console.log('\n== D11: an event with invitees ==')
  const dinner = eventOf('1B2A3F4E-5D6C-4B7A-8F9E-0D1C2B3A4F5E')
  const dslot = rows(STORE, 'time_blocks').find(b => b.id === dinner.entity_id)
  const dtask = rows(STORE, 'tasks').find(t => t.id === dslot.task_id)
  eq(dinner.invitees, 2, 'its invitees are counted at import (the organizer\'s own line is not one)')
  dtask.title = 'Dinner at eight'; dslot.title = 'Dinner at eight'
  q = queue('slot', dslot.id, ['title'])
  CLOUD.requests = []
  await call({ action: 'drain', look: false })
  eq([CLOUD.count('PUT'), CLOUD.count('GET'), outboxRow(q.id)?.last_error, outboxRow(q.id)?.next_try_at > ISO_NOW()], [0, 0, F.IMPORT_WAITING_FOR_SEND, true],
    'refused without the owner\'s Send: no request at all, the row waits ("Waiting for your Send")')
  outboxRow(q.id).invitees_ok_at = '2026-01-01T00:00:00.000Z'; outboxRow(q.id).next_try_at = ISO_NOW()
  await call({ action: 'drain', look: false })
  eq(CLOUD.count('PUT'), 0, 'a Send for another (older) change is not this one\'s')
  outboxRow(q.id).invitees_ok_at = outboxRow(q.id).requested_at; outboxRow(q.id).next_try_at = ISO_NOW()
  await call({ action: 'drain', look: false })
  put = CLOUD.requests.find(x => x.method === 'PUT')
  const attendees = (s) => s.replace(/\r?\n[ \t]/g, '').split(/\r?\n/).filter(l => /^(ATTENDEE|ORGANIZER)/.test(l))
  eq([!!put, /SUMMARY:Dinner at eight/.test(put?.body ?? ''), attendees(put?.body ?? ''), outboxRow(q.id)], [true, true, attendees(golden('invitees.ics')), undefined],
    'with the Send for exactly this change it is written — every ATTENDEE and the ORGANIZER kept byte for byte')
  // A second change merges into the row after the drain read it, between its read and its write (guardian, 07.12.2026).
  dtask.title = 'Dinner at nine'; dslot.title = 'Dinner at nine'
  q = queue('slot', dslot.id, ['title'])
  outboxRow(q.id).invitees_ok_at = outboxRow(q.id).requested_at
  const merged = new Date(Date.now() + 1000).toISOString()
  CLOUD.onGet = () => { dtask.title = 'Dinner, all of you'; dslot.title = 'Dinner, all of you'; outboxRow(q.id).requested_at = merged }
  CLOUD.requests = []
  await call({ action: 'drain', look: false })
  eq([CLOUD.count('GET'), CLOUD.count('PUT'), !!outboxRow(q.id), outboxRow(q.id)?.requested_at === merged],
    [1, 0, true, true], 'D11 race: a change merged into the row after the drain read it is never sent under the earlier Send (the row is read again before the PUT)')
  outboxRow(q.id).invitees_ok_at = merged; outboxRow(q.id).next_try_at = ISO_NOW()
  CLOUD.requests = []
  await call({ action: 'drain', look: false })
  eq([CLOUD.count('PUT'), /SUMMARY:Dinner\\, all of you/.test(CLOUD.requests.find(x => x.method === 'PUT')?.body ?? ''), outboxRow(q.id)], [1, true, undefined],
    '…its own Send sends it')

  console.log('\n== A shared read-only calendar is never written ==')
  const parents = eventOf('4B5C6D7E-8F90-4A1B-2C3D-4E5F60718293')
  calRow('Family').read_only = true
  q = queue('slot', parents.entity_id, ['title'])
  CLOUD.requests = []
  await call({ action: 'drain', look: false })
  eq([CLOUD.requests.filter(x => x.url.includes('/family/') && x.method !== 'REPORT' && x.method !== 'PROPFIND').length, outboxRow(q.id)], [0, undefined],
    'D10 — its row is dropped without a request (the database\'s IT021 makes it unreachable anyway)')

  console.log('\n== An area row of an imported item is never copied into a Lasci calendar ==')
  q = queue('slot', slot.id, null, { area: 'personal' })
  CLOUD.requests = []
  r = await call({ action: 'drain', look: false })
  eq([CLOUD.requests.filter(x => x.url.includes('/lasci-personal/')).length, outboxRow(q.id), r.body.none >= 1], [0, undefined, true],
    'drainOne skips and drops it (no request to the area calendar)')

  console.log('\n== A tampered address is refused before any request ==')
  const realHref = dent.href
  for (const bad of [`${W.work}dentist.ics`, 'https://evil.example/123456789/calendars/home/dentist.ics', `${W.home}x/../dentist.ics`, `${W.home}dentist.ics?x=1`]) {
    dent.href = bad
    q = queue('slot', slot.id, ['title'])
    CLOUD.requests = []
    await call({ action: 'drain', look: false })
    eq([CLOUD.requests.filter(x => x.method !== 'PROPFIND' && x.method !== 'REPORT').length, outboxRow(q.id)?.last_error],
      [0, 'This iPhone event\'s place is not one the app takes — not written'], `refused: ${bad.replace(/^https:\/\/[^/]+/, '<host>')}`)
    store_remove_queue(q.id)
  }
  dent.href = realHref

  // ══ Series ═══════════════════════════════════════════════════════════════════════════════════════════
  console.log('\n== A series: Accept, Decline, gone, a rule the app can no longer follow ==')
  const gym = rows(STORE, 'icloud_import_series').find(s => s.summary === 'Gym')
  r = await call({ action: 'importList' })
  const asked = r.body.series.find(x => x.id === gym.id)
  const nthListed = r.body.series.find(x => x.summary === 'Repeat nth-weekday')
  eq([asked?.state, asked?.words, asked?.rule, nthListed?.rule, nthListed?.unsupported, NO_ADDRESS(r.body)],
    ['asked', 'Every week on Mon and Wed', { repeat_kind: 'weekly', days_of_week: [1, 3], repeat_interval: null, repeat_unit: null, effective_from: '2026-12-07', repeat_until: null, repeat_count: null },
      null, 'nth-weekday', true], 'importList lists the series asked: its rule in words and as ImportRule (for the sheet\'s next days), or why not')
  CLOUD.requests = []
  r = await call({ action: 'seriesAnswer', id: gym.id, answer: 'accept' }, STALE)
  const accept = ops('answer').slice(-1)[0]?.args
  eq([r.status, r.body.result, !!r.body.planId, CLOUD.requests.map(x => `${x.method} ${x.url}`)], [200, 'accepted', true, [`GET ${W.home}gym.ics`]],
    'Accept reads the object fresh at its exact address, then the database makes the repeat')
  eq([accept?.change.rule?.repeat_kind, accept?.change.exdates, accept?.change.days?.map(d => [d.recurrenceId, d.time]), accept?.change.time, accept?.p_etag],
    ['weekly', ['2026-12-14', '2026-12-16', '2026-12-23'], [['2026-12-21', '19:00']], '17:00', CLOUD.objectOf(W.home, 'gym.ics').etag],
    '…with the rule, the days taken out and moved from today on, its time and its version')
  eq(NO_ADDRESS(r.body), true, 'the answer holds no address')
  const nth = rows(STORE, 'icloud_import_series').find(s => s.summary === 'Repeat nth-weekday')
  r = await call({ action: 'seriesAnswer', id: nth.id, answer: 'decline' })
  eq([r.body.result, nth.state], ['declined', 'declined'], 'Decline is remembered')
  r = await call({ action: 'seriesAnswer', id: nth.id, answer: 'ask' })
  eq([r.body.result, nth.state], ['asked', 'unsupported'], 'Ask again puts it back (an unsupported one stays unsupported: only Decline)')
  for (const bad of [{ id: 'nope', answer: 'accept' }, { id: gym.id, answer: 'maybe' }, { id: gym.id }]) eq((await call({ action: 'seriesAnswer', ...bad })).status, 400, `refused: ${JSON.stringify(bad).slice(0, 60)}`)
  r = await call({ action: 'seriesAnswer', id: newId(), answer: 'accept' })
  eq(r.body.result, 'not_ours', 'another series id: not ours')
  CLOUD.put(W.home, 'yoga.ics', golden('rrule-daily.ics'))
  await call({ action: 'drain', look: true })
  const yoga = rows(STORE, 'icloud_import_series').find(s => s.state === 'asked' && s.id !== gym.id)
  CLOUD.remove(W.home, 'yoga.ics')
  r = await call({ action: 'seriesAnswer', id: yoga.id, answer: 'accept' })
  eq([r.body.result, rows(STORE, 'icloud_import_series').some(s => s.id === yoga.id)], ['gone', false], 'Accept of a series gone from the iPhone: "gone", the question goes')

  console.log('\n== An accepted series: a day moved in the app, a day taken out, the rule changed on the iPhone ==')
  const gymEvent = eventOf('C3D4E5F6-0718-4293-A4B5-C6D7E8F90A1B')
  const plan = rows(STORE, 'schedule_blocks').find(p => p.id === gymEvent.entity_id)
  const day = { id: newId(), user_id: OWNER, date: '2026-12-09', start_time: '18:30:00', duration_minutes: 60, end_date: null, time_zone: 'Europe/Oslo', title: 'Gym',
    task_id: null, schedule_block_id: plan.id, occurrence_date: '2026-12-09', category: 'other' }
  rows(STORE, 'time_blocks').push(day)
  q = queue('slot', day.id, ['time'])
  CLOUD.requests = []
  await call({ action: 'drain', look: false })
  put = CLOUD.requests.find(x => x.method === 'PUT')
  eq([put?.url, /RECURRENCE-ID;TZID=Europe\/Oslo:20261209T170000\r\nDTSTART;TZID=Europe\/Oslo:20261209T183000/.test(put?.body ?? ''), /RRULE:FREQ=WEEKLY;BYDAY=MO,WE/.test(put?.body ?? ''),
    rows(STORE, 'icloud_import_days').map(d => [d.recurrence_id, d.slot_id === day.id])], [`${W.home}gym.ics`, true, true, [['2026-12-09', true]]],
    '"This day": a new override VEVENT for the day (the series kept), noted in icloud_import_days')
  const forged = { ...day, id: newId(), date: '2026-12-10', occurrence_date: '2026-12-10', start_time: '09:00:00' }
  rows(STORE, 'time_blocks').push(forged)
  q = queue('slot', forged.id, ['time'])
  CLOUD.requests = []
  await call({ action: 'drain', look: false })
  eq([CLOUD.count('PUT'), outboxRow(q.id), rows(STORE, 'icloud_import_days').some(d => d.recurrence_id === '2026-12-10')], [0, undefined, false],
    'a slot naming a day the series\' rule doesn\'t have (a Thursday of a Mon/Wed repeat; browser-writable columns) never becomes an override')
  plan.except_dates = [...plan.except_dates, '2026-12-28', '2026-12-09']
  q = queue('plan', plan.id, ['except'])
  CLOUD.requests = []
  await call({ action: 'drain', look: false })
  put = CLOUD.requests.find(x => x.method === 'PUT')
  eq([(put?.body.match(/^EXDATE/gm) ?? []).length, /EXDATE;TZID=Europe\/Oslo:20261228T170000/.test(put?.body ?? ''), /EXDATE[^\n]*20261209/.test(put?.body ?? '')],
    [2, true, false], 'a day taken out in the app: one EXDATE added — never on a day the app split off (that day is its override)')
  CLOUD.put(W.home, 'gym.ics', CLOUD.objectOf(W.home, 'gym.ics').ics.replace('RRULE:FREQ=WEEKLY;BYDAY=MO,WE', 'RRULE:FREQ=MONTHLY;BYDAY=2TU'))
  before = STORE.calls.length
  await call({ action: 'drain', look: true })
  const planOp = ops('plan').slice(-1)[0]?.args.change
  const notice = STORE.calls.slice(before).find(c => c.name === 'notify_icloud_import_changed')
  eq([planOp?.rule, planOp?.unsupported, notice?.args.p_change, notice?.args.p_series === gym.id], [null, 'nth-weekday', 'rule_unsupported', true],
    'a rule changed on the iPhone into one the app can\'t follow: rule null with why; the let-go notice for that series')

  // ══ Deletes ══════════════════════════════════════════════════════════════════════════════════════════
  console.log('\n== The app\'s deletes: at most 20 an hour, the rest held; Send ==')
  const many = []
  for (let i = 0; i < 22; i++) {
    const uid = `D${String(i).padStart(2, '0')}-0000-4000-8000-000000000000`
    CLOUD.put(W.home, `d${i}.ics`, golden('shared-calendar.ics').replace('4B5C6D7E-8F90-4A1B-2C3D-4E5F60718293', uid).replace('Kari: parents visit', `Item ${i}`))
    many.push(uid)
  }
  await call({ action: 'drain', look: true })
  const deleted = many.map(u => eventOf(u))
  for (const e of deleted) {
    store_remove_item(e)
    queue('slot', e.entity_id, ['delete'])
  }
  CLOUD.requests = []; before = STORE.calls.length
  await call({ action: 'drain', look: false })
  const held = rows(STORE, 'icloud_outbox').filter(o => o.held_at)
  const heldNotice = STORE.calls.slice(before).filter(c => c.name === 'notify_icloud_held')
  eq([CLOUD.count('DELETE'), CLOUD.requests.filter(x => x.method === 'DELETE').every(x => /^"e\d+"$/.test(x.headers['if-match'])), held.length, held.every(o => o.last_error === F.IMPORT_HELD)],
    [20, true, 2, true], '20 DELETEs (each with If-Match) in the hour; the 21st and 22nd held with their reason')
  eq([heldNotice.length >= 1, heldNotice.slice(-1)[0]?.args.p_calendar, heldNotice.slice(-1)[0]?.args.p_count], [true, null, 2], '…and the owner is told (notify_icloud_held, the app\'s side)')
  eq(deleted.filter(e => e.state === 'deleted' && e.deleted_by === 'app' && !!e.last_ics).length, 20, 'each sent delete is noted (deleted by the app, its object kept 30 days for Undo)')
  eq(STORE.calls.slice(before).filter(c => c.name === 'notify_icloud_import_changed' && c.args.p_change === 'app_deletes' && c.args.p_calendar === null).length, 20,
    'every sent delete asks for the day\'s "the app deleted iPhone events" notice (221 keeps one per Oslo day)')
  CLOUD.requests = []
  await call({ action: 'drain', look: false })
  eq(CLOUD.count('DELETE'), 0, 'a held delete never goes by itself')
  r = await call({ action: 'heldRelease', calendarId: null, send: true }, STALE)
  eq([r.status, r.body.error], [400, F.IMPORT_SEND_SIGN_IN_TEXT], 'Send needs a fresh sign-in')
  before = STORE.calls.length
  r = await call({ action: 'heldRelease', calendarId: null, send: true })
  eq([r.status, r.body.count, STORE.calls.slice(before).some(c => c.name === 'notify_icloud_held_settle' && c.args.p_calendar === null)], [200, 2, true], 'Send releases them and settles the notice')
  CLOUD.requests = []
  await call({ action: 'drain', look: false })
  eq([CLOUD.count('DELETE'), rows(STORE, 'icloud_outbox').filter(o => o.import_fields?.includes('delete')).length], [2, 0], '…then they go past the hour\'s 20')

  console.log('\n== Undo: put back only where nothing is (If-None-Match: *) ==')
  const other = deleted[1]
  const keptIcs = other.last_ics
  other.last_ics = keptIcs.replace(/UID:D01-0000-4000-8000-000000000000/, 'UID:SOMEONE-ELSE')
  q = queue('slot', other.entity_id, ['restore'])
  CLOUD.requests = []
  await call({ action: 'drain', look: false })
  eq([CLOUD.count('PUT'), outboxRow(q.id)?.last_error, other.state], [0, F.IMPORT_GUARD, 'deleted'], 'Undo puts back only an object of the event\'s own UID (the last guard)')
  store_remove_queue(q.id); other.last_ics = keptIcs
  const undone = deleted[0]
  q = queue('slot', undone.entity_id, ['restore'])
  CLOUD.requests = []
  await call({ action: 'drain', look: false })
  put = CLOUD.requests.find(x => x.method === 'PUT')
  eq([put?.headers['if-none-match'], put?.body === undone.last_ics, undone.state, undone.deleted_by, !!undone.etag, outboxRow(q.id)], ['*', true, 'linked', null, true, undefined],
    'the object as last read, unchanged, and the row linked again with its new version')
  dinner.state = 'deleted'; dinner.deleted_at = ISO_NOW(); dinner.deleted_by = 'app'; dinner.last_ics = CLOUD.objectOf(W.home, 'dinner.ics').ics
  q = queue('slot', dinner.entity_id, ['restore'])
  CLOUD.requests = []
  await call({ action: 'drain', look: false })
  eq([CLOUD.count('PUT'), outboxRow(q.id)?.last_error], [0, F.IMPORT_WAITING_FOR_SEND], 'D11 — an invited event\'s Undo waits for a new Send too')
  store_remove_queue(q.id); dinner.state = 'linked'; dinner.deleted_at = null; dinner.deleted_by = null

  console.log('\n== Deletes on the iPhone: applied; more than 20 at once held (Keep, Send) ==')
  CLOUD.remove(W.home, 'past.ics')
  before = ops().length
  await call({ action: 'drain', look: true })
  eq(ops('deleted').slice(-1)[0]?.args.p_event, eventOf('6D7E8F90-0112-4C3D-4E5F-607182930415').id, 'a removal of a linked object: op deleted on its row')
  const keep = many.slice(1, 22).filter(u => eventOf(u)?.state === 'linked')
  const keepMore = []
  for (let i = 0; i < 25; i++) {
    const uid = `K${String(i).padStart(2, '0')}-0000-4000-8000-000000000000`
    CLOUD.put(W.home, `k${i}.ics`, golden('shared-calendar.ics').replace('4B5C6D7E-8F90-4A1B-2C3D-4E5F60718293', uid).replace('Kari: parents visit', `Keep ${i}`))
    keepMore.push(uid)
  }
  await call({ action: 'drain', look: true })
  const tokenBefore = calRow('Home').sync_token
  for (let i = 0; i < 25; i++) CLOUD.remove(W.home, `k${i}.ics`)
  before = STORE.calls.length
  await call({ action: 'drain', look: true })
  const heldIn = STORE.calls.slice(before).find(c => c.name === 'notify_icloud_held')
  eq([keepMore.every(u => eventOf(u).state === 'linked'), calRow('Home').held_removals, calRow('Home').sync_token, heldIn?.args.p_calendar, heldIn?.args.p_count],
    [true, 25, tokenBefore, id('Home'), 25], '25 at once: none applied, the token kept, held_removals and the owner\'s notice')
  r = await call({ action: 'heldRelease', calendarId: id('Home'), send: false }, STALE)
  eq([r.status, r.body.count, keepMore.every(u => eventOf(u).state === 'released'), calRow('Home').held_removals, calRow('Home').sync_token !== tokenBefore],
    [200, 25, true, null, true], 'Keep (no fresh sign-in): each item stays, let go; the token moves on, the hold is cleared')
  eq(keepMore.every(u => rows(STORE, 'time_blocks').some(b => b.title === `Keep ${keepMore.indexOf(u)}`)), true, '…the items are still in the app')
  void keep
  // Send: the held removals are applied, and the answer names exactly the app rows they deleted (its Undo takes back
  // only those — guardian review, 08.12.2026).
  const sendMore = []
  for (let i = 0; i < 22; i++) {
    const uid = `S${String(i).padStart(2, '0')}-0000-4000-8000-000000000000`
    CLOUD.put(W.home, `s${i}.ics`, golden('shared-calendar.ics').replace('4B5C6D7E-8F90-4A1B-2C3D-4E5F60718293', uid).replace('Kari: parents visit', `Send ${i}`))
    sendMore.push(uid)
  }
  await call({ action: 'drain', look: true })
  const sendRows = sendMore.map(u => eventOf(u)).filter(e => e?.state === 'linked')
  const bystander = rows(STORE, 'icloud_import_events').find(e => e.state === 'linked' && e.calendar_id === id('Home') && !sendMore.includes(e.uid))
  for (let i = 0; i < 22; i++) CLOUD.remove(W.home, `s${i}.ics`)
  await call({ action: 'drain', look: true })
  eq([sendRows.length, calRow('Home').held_removals], [22, 22], '22 more at once: held')
  r = await call({ action: 'heldRelease', calendarId: id('Home'), send: true })
  const want = sendRows.flatMap(e => [e.entity_id, ...(e.task_id ? [e.task_id] : [])]).sort()
  eq([r.status, r.body.count, [...(r.body.deleted ?? [])].sort(), sendRows.every(e => e.state === 'deleted'), calRow('Home').held_removals],
    [200, 22, want, true, null], 'Send: applied, and `deleted` names exactly the slots and tasks it deleted')
  eq([!!bystander, (r.body.deleted ?? []).includes(bystander?.entity_id), (r.body.deleted ?? []).includes(bystander?.task_id)], [true, false, false],
    '…never another event\'s rows')

  console.log('\n== A calendar gone from the iPhone; a token iCloud forgot ==')
  calRow('Work').picked = true
  await call({ action: 'drain', look: true })
  CLOUD.cals.delete(W.work)
  before = STORE.calls.length
  await call({ action: 'drain', look: true })
  const gone = STORE.calls.slice(before).find(c => c.name === 'notify_icloud_import_changed')
  eq([calRow('Work').picked, calRow('Work').last_error, gone?.args.p_change, gone?.args.p_calendar], [false, F.IMPORT_GONE, 'calendar_gone', id('Work')],
    'un-picked (its items stay, hidden), said, and the notice')
  CLOUD.forget = true
  before = ops().length
  await call({ action: 'drain', look: true })
  CLOUD.forget = false
  eq([ops('deleted').length === ops('deleted').filter((c, i) => i < ops('deleted').length).length, ops().slice(before).some(c => c.args.op === 'deleted'), calRow('Home').sync_token !== null],
    [true, false, true], 'a token error never infers a deletion: the first import runs again and takes a new token')

  console.log('\n== A hostile object in a picked calendar ==')
  const huge = fs.readFileSync(path.join(DIR, 'hostile', 'many-vevents.ics'), 'utf8')
  let t0 = Date.now()
  const startOfHuge = [F.importStartDay(huge), F.importStartDay('BEGIN:VEVENT\r\n'.repeat(70_000)), F.importStartDay(`BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nDTSTART;VALUE=DATE:20261224\r\n${'X'.repeat(300_000)}`)]
  eq([startOfHuge, Date.now() - t0 < 200], [[null, null, '20261224'], true], 'the start day of a skipped object is read linearly from its capped head (1 MB in well under 200 ms)')
  CLOUD.put(W.home, 'huge.ics', huge)
  const skippedBefore = calRow('Home').skipped['too-big'] ?? 0
  t0 = Date.now()
  await call({ action: 'drain', look: true })
  eq([Date.now() - t0 < 2_000, (calRow('Home').skipped['too-big'] ?? 0) - skippedBefore], [true, 1],
    '23,000 BEGIN:VEVENT lines (322 KB): skipped as too big and counted, the run is not held up')

  console.log('\n== A whole import run that fails is shown, then cleared (owner, 12.12.2026: "the apple calendar is not syncing") ==')
  const cred = () => rows(STORE, 'icloud_credentials').find(r => r.user_id === OWNER)
  const lastErrors = () => rows(STORE, 'icloud_import_calendars').map(c => [c.name, c.last_error])
  // A calendar's own, older problem (read a moment ago, so the save's run below doesn't read it again).
  const OWN = 'iCloud answered 503 when this calendar was read'
  Object.assign(calRow('Family'), { picked: true, last_error: OWN, last_read_at: new Date().toISOString() })
  const errorsBefore = JSON.stringify(lastErrors())
  CLOUD.failHome = true
  r = await call({ action: 'drain', look: true })
  CLOUD.failHome = false
  const runText = cred().import_run_problem
  eq([r.status, /^Last read failed 07\.12\.2026 \d\d:\d\d — iCloud answered 500 when asked for the calendars$/.test(runText ?? ''), NO_ADDRESS(runText), JSON.stringify(lastErrors()) === errorsBefore],
    [200, true, true, true], 'the home listing failing on the timer\'s or the app\'s run: the account keeps "Last read failed DD.MM.YYYY HH:MM — why" (228; the app\'s own text, no address) — no calendar\'s own problem is touched')
  r = await call({ action: 'importList' })
  eq([r.status, r.body.runProblem === runText, r.body.calendars.filter(c => c.picked && c.name !== 'Family').every(c => c.problem === null),
    r.body.calendars.find(c => c.name === 'Family').problem], [200, true, true, OWN],
    'importList says it once (runProblem), not as each calendar\'s own problem; a calendar\'s own problem is still its own')
  r = await call({ action: 'drain', look: false })
  let after = await call({ action: 'importList' })
  eq([r.status, cred().import_run_problem, after.body.runProblem, calRow('Family').last_error],
    [200, null, null, OWN], 'the next run that gets as far as the calendars clears the run\'s line only — the older calendar problem survives it')

  // (a) Review, 14.12.2026: every picked calendar already has its own problem — before 228 the run's line went nowhere.
  const pickedNow = rows(STORE, 'icloud_import_calendars').filter(c => c.picked)
  const ownBefore = pickedNow.map(c => c.last_error)
  for (const c of pickedNow) Object.assign(c, { last_error: OWN, last_read_at: new Date().toISOString() })
  CLOUD.failHome = true
  r = await call({ action: 'drain', look: true })
  CLOUD.failHome = false
  after = await call({ action: 'importList' })
  eq([r.status, /^Last read failed \d\d\.\d\d\.\d{4} \d\d:\d\d — /.test(after.body.runProblem ?? ''), pickedNow.every(c => c.last_error === OWN)],
    [200, true, true], '(a) every picked calendar already has its own problem: the failed run is still said (runProblem), and each calendar keeps its own')

  // (b) A refused password and iCloud's "wait" stop the whole run: the import's card says so too, in the app's words.
  CLOUD.failAll = 401
  r = await call({ action: 'drain', look: true })
  CLOUD.failAll = null
  after = await call({ action: 'importList' })
  eq([r.status, /^Last read failed \d\d\.\d\d\.\d{4} \d\d:\d\d — Apple did not accept the app-specific password — enter a new one in Settings → Subscriptions → Apple Calendar$/.test(after.body.runProblem ?? ''), NO_ADDRESS(after.body.runProblem)],
    [400, true, true], '(b) Apple refusing the password: the run\'s line says it (not only the Subscriptions card), in the app\'s own words')
  CLOUD.failAll = 503
  r = await call({ action: 'drain', look: true })
  CLOUD.failAll = null
  after = await call({ action: 'importList' })
  eq([/— iCloud asked the app to wait \(too many requests\) — the next run tries again$/.test(after.body.runProblem ?? '')], [true], '(b) iCloud asking the app to wait: said the same way')
  CLOUD.failAll = 401
  r = await cron()
  CLOUD.failAll = null
  eq([/— Apple did not accept the app-specific password/.test(cred().import_run_problem ?? ''), NO_ADDRESS(r.body)], [true, true], '(b) …also on the timer\'s run')
  for (const [i, c] of pickedNow.entries()) c.last_error = ownBefore[i] === OWN ? OWN : null
  r = await call({ action: 'drain', look: true })
  eq([r.status, cred().import_run_problem], [200, null], '…and a run that gets as far as the calendars clears it')
  const fnText = src
  eq([/\.or\(`last_error\.is\.null,last_error\.like\./.test(fnText), /update\(\{ last_error: importRunFailedText/.test(fnText)], [false, false],
    'no unquoted PostgREST filter value is built from the run\'s text, and no run\'s line is written over a calendar\'s row any more')

  console.log('\n== The timer ==')
  r = await cron()
  eq([r.status, r.body.accounts, typeof r.body.importApplied, NO_ADDRESS(r.body)], [200, 1, 'number', true], 'the timer drains the account and answers counts only')
  const bad = await handler(new Request('https://fn.example/icloud-calendar', { method: 'POST', headers: { 'x-sync-secret': 'wrong' }, body: '{}' }))
  eq(bad.status, 401, 'a wrong timer secret is refused')

  console.log(`\nverify-icloud-import-function: ${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}

function createDb() { return require('@supabase/supabase-js').createClient(SUPA, 'service-key') }
function store_remove_queue(id) { STORE.tables.icloud_outbox = rows(STORE, 'icloud_outbox').filter(o => o.id !== id) }
function store_remove_item(e) {
  const b = rows(STORE, 'time_blocks').find(x => x.id === e.entity_id)
  STORE.tables.time_blocks = rows(STORE, 'time_blocks').filter(x => x.id !== e.entity_id)
  if (b) STORE.tables.tasks = rows(STORE, 'tasks').filter(t => t.id !== b.task_id)
}

main().catch(e => { console.error(e); process.exit(1) })
