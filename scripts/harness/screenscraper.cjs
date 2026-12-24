'use strict'
// The `screenscraper-sync` edge function as the harness plays it, for Games' Scrape screens (Fix → Not scraped, ⋯ → Scrape one)
// (supabase/functions/screenscraper-sync/index.ts). ScreenScraper itself is never asked: a test says what each
// made-up game's lookup and save answer, and the mock keeps the function's own limits — at most 10 games a lookup
// call, at most 5 a save call, the day's allowance with its floor, the storage budget, the journal
// (`scrape_decisions`) and Undo.
//
//   const { screenScraperMock, screenScraperMedia } = require('./scripts/harness/screenscraper.cjs')
//   const ss = screenScraperMock({ entries: { [gameId]: 'name' }, allowance: 5000 })
//   installMocks(context, { functions: { 'screenscraper-sync': ss, 'screenscraper-media': screenScraperMedia } })
//   ss.calls          every call it answered: { action, ids }
//   ss.state          { left, breakNextSave, copiesLeft, reach, started, refuse, servers }: change it mid-test (the
//                     allowance runs out, a call breaks, ScreenScraper refuses after n games, its servers are busy)
//
// A game's entry (default 'file'):
//   'file'         found by its exact file (verified) — saved by Fix all by itself
//   'hash'         found by a hash of its file, a dump that works with RetroAchievements
//   'name'         found by name only            'previous'   its earlier match, by id
//   'guess'        ScreenScraper's file name guess   'hack'    found by file, flagged as a hack
//   'none'         ScreenScraper does not know it    'unmatchable'  nothing to search with
//   'error'        the lookup fails                  'file:fail'    found by file, the save is refused
//
// Kept in step with the real function by hand: the shapes are ssApi.ts's (FindResult, ApplyResult, UndoResponse).

const zlib = require('node:zlib')
const { randomUUID } = require('node:crypto')

const reply = (status, body) => ({ status, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) })

// A solid-colour PNG, so a candidate's cover is something to look at in a screenshot.
function png(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = buf => { let c = 0xffffffff; for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body))
    return Buffer.concat([len, body, sum])
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())])
  const raw = Buffer.concat(Array.from({ length: h }, () => row))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const COVER = png(30, 42, [86, 112, 168])

/** The `screenscraper-media` proxy: every file is one small cover. */
const screenScraperMedia = () => ({ status: 200, headers: { 'content-type': 'image/png', 'cache-control': 'no-store' }, body: COVER })

const FLOOR = 300
const SYSTEM = { id: 4, name: 'Super Nintendo' }
const fileOf = p => (typeof p === 'string' ? p.split('/').pop() : null)
const cleanTitle = t => String(t ?? '').replace(/\s*[([][^)\]]*[)\]]/g, '').trim()

function screenScraperMock(opts = {}) {
  const entries = opts.entries ?? {}
  const state = {
    left: opts.allowance ?? 20000,
    /** Stored copies the budget still has room for (Infinity: never full). */
    copiesLeft: opts.copies ?? Infinity,
    /** The next save call breaks off without an answer (after doing its work, as a lost connection would). */
    breakNextSave: false,
    /** Games a save call reaches before its deadline (the rest come back as not started). */
    reach: opts.reach ?? 5,
    saves: 0,
    /** Every game a save really started on, in order (a game twice here was sent twice). */
    started: [],
    /** ScreenScraper refuses: { kind, message, after }: `after` games of the next call are still answered, the rest wait. */
    refuse: null,
    /** What the function says about ScreenScraper's servers ({ state, cpu }), beside every answer. */
    servers: opts.servers ?? null,
  }
  const calls = []
  const kindOf = id => entries[id] ?? 'file'
  const jeuOf = g => String(1000 + (parseInt(String(g.id).slice(-6), 10) || 0))

  /** Their record of a game's own file, for a match by hash. */
  const dump = g => ({
    id: '9001', filename: `${g.title}.sfc`, size: 1048576, crc: '7b905383', md5: 'a'.repeat(32), sha1: 'b'.repeat(40), serial: null, type: 'rom', support_type: null,
    disc: null, discs: null, regions: ['eu'], languages: ['en'], flags: ['best', 'retroachievement'], clone_of: null,
  })

  const candidate = (g, by, flags = [], jeu = jeuOf(g)) => ({
    jeu_id: jeu, rom_id: null, system: SYSTEM, publisher_id: null, developer_id: null, matched_by: by,
    values: { title: `${cleanTitle(g.title)} (ScreenScraper)`, release_year: 1994, description: `A made-up description of ${cleanTitle(g.title)}.` },
    names: [], synopses: [], dates: [], classifications: [], genres: [], modes: [], families: [], numbers: [], themes: [], styles: [],
    note20: null, top_staff: false, not_a_game: false, rotation: null, resolution: null, clone_of: null, rom: by[0] === 'hash' ? dump(g) : null, roms: [], roms_total: 0,
    hacks_total: 0, actions_total: 0, controls: null, colours: null, tips: [], hacks: [], actions: [], flags,
    media: [{ type: 'box-2D', region: 'eu', support: null, format: 'png', size: 40000, crc: null, md5: null, sha1: null, token: 'box-2D(eu)', ep: 'img' }],
    extra_media: [], media_sig: 'mocksignaturemocksignature012345', media_exp: Math.floor(Date.now() / 1000) + 7 * 86400,
  })

  const waiting = id => ({ game_id: id, outcome: 'error', reason: state.refuse.message, waiting: true })
  /** What every answer says beside its own: a refusal that ended it, and the servers' status. */
  const said = () => ({ ...(state.refuse ? { stopped: { kind: state.refuse.kind, message: state.refuse.message } } : {}), ...(state.servers ? { servers: state.servers } : {}) })

  const refused = () => (state.left < FLOOR
    ? { status: 'quota_exhausted', remaining_today: Math.max(0, state.left), message: `Only ${Math.max(0, state.left)} ScreenScraper requests left today — keeping the last ${FLOOR} for the handheld.` }
    : null)

  const variantOf = (store, g) => store.rows('game_platforms').filter(p => p.game_id === g.id).sort((a, b) => Number(b.is_primary_variant) - Number(a.is_primary_variant))[0]

  function findOne(store, id, runId) {
    const g = store.rows('games').find(x => x.id === id)
    if (!g) return null
    const file = fileOf(variantOf(store, g)?.esde_path)
    const base = { game_id: id, rom_filename: file, system: SYSTEM }
    const kind = String(kindOf(id)).split(':')[0]
    state.left -= kind === 'file' || kind === 'hash' || kind === 'previous' ? 1 : 2
    if (kind === 'error') return { game_id: id, outcome: 'error', reason: 'ScreenScraper is busy — try again later' }
    if (kind === 'unmatchable') {
      store.rows('scrape_decisions').push({ id: randomUUID(), user_id: g.user_id, run_id: runId, game_id: id, decision: 'unmatchable', matched_title: null, created_at: new Date().toISOString(), written_values: null })
      return { game_id: id, outcome: 'unmatchable', reason: 'ScreenScraper needs at least 4 letters to search by name ("the" does not count).' }
    }
    if (kind === 'none') {
      store.rows('scrape_decisions').push({ id: randomUUID(), user_id: g.user_id, run_id: runId, game_id: id, decision: 'no_match', matched_title: null, created_at: new Date().toISOString(), written_values: null })
      return { game_id: id, outcome: 'no_match', basis: 'filename' }
    }
    const by = kind === 'name' ? ['name'] : kind === 'hash' ? ['hash'] : kind === 'previous' ? ['previous'] : kind === 'guess' ? ['filename_guess'] : ['filename']
    // A previous match is the entry the game already points at.
    const jeu = kind === 'previous' ? String(g.ss_jeu_id ?? g.external_ref ?? jeuOf(g)) : jeuOf(g)
    return { ...base, outcome: 'match', basis: by[0], candidate: candidate(g, by, kind === 'hack' ? ['hack'] : [], jeu) }
  }

  function applyOne(store, it, runId) {
    const g = store.rows('games').find(x => x.id === it.game_id)
    if (!g) return { game_id: it.game_id, outcome: 'error', reason: 'game not found' }
    state.left -= 3
    state.started.push(g.id)
    if (String(kindOf(g.id)).endsWith(':fail')) return { game_id: g.id, outcome: 'error', reason: 'the journal refused the save — nothing was written' }
    const prior = { description: g.description, release_year: g.release_year, primary_cover_url: g.primary_cover_url, ss_jeu_id: g.ss_jeu_id, ss_scraped_at: g.ss_scraped_at }
    const written = []
    if (!g.description) { g.description = `A made-up description of ${cleanTitle(g.title)}.`; written.push('description') }
    if (!g.release_year) { g.release_year = 1994; written.push('release_year') }
    const media = []
    if (!g.primary_cover_url) {
      if (state.copiesLeft > 0) {
        state.copiesLeft--
        g.primary_cover_url = `https://mock.supabase.co/storage/v1/object/public/game-media/${g.id}/box-2D.png`
        written.push('cover')
        media.push({ type: 'box-2D', mode: 'store', ok: true, bytes: 40000, token: 'box-2D(eu)' })
      } else media.push({ type: 'box-2D', mode: 'on_demand', ok: true, token: 'box-2D(eu)', reason: 'kept online instead of copied: over your storage budget' })
    }
    g.ss_jeu_id = String(it.jeu_id)
    g.ss_scraped_at = new Date().toISOString()
    g.updated_at = g.ss_scraped_at
    state.saves++
    store.rows('scrape_decisions').push({
      id: randomUUID(), user_id: g.user_id, run_id: runId, game_id: g.id, decision: 'applied', matched_title: `${cleanTitle(g.title)} (ScreenScraper)`,
      created_at: g.ss_scraped_at, written_values: { fields: written }, prior_values: prior,
    })
    return { game_id: g.id, outcome: 'applied', matched_title: `${cleanTitle(g.title)} (ScreenScraper)`, verified_rom: false, written, skipped: [], media, bytes_stored: media.some(m => m.mode === 'store') ? 40000 : 0, remaining_today: state.left }
  }

  function undo(store, runId, gameIds) {
    const journal = store.rows('scrape_decisions')
    const reverted = []
    const skipped = []
    for (const row of journal.filter(r => r.run_id === runId && r.decision === 'applied' && (!gameIds || gameIds.includes(r.game_id)))) {
      if (journal.some(u => u.decision === 'undone' && u.written_values?.undid === row.id)) { skipped.push({ game_id: row.game_id, reason: 'already undone' }); continue }
      const g = store.rows('games').find(x => x.id === row.game_id)
      if (!g) continue
      Object.assign(g, row.prior_values, { updated_at: new Date().toISOString() })
      journal.push({ id: randomUUID(), user_id: g.user_id, run_id: runId, game_id: g.id, decision: 'undone', matched_title: row.matched_title, created_at: new Date().toISOString(), written_values: { undid: row.id } })
      reverted.push(g.id)
    }
    return { status: 'ok', reverted: reverted.length, reverted_ids: reverted, skipped }
  }

  const fn = ({ body, store }) => {
    const action = String(body?.action ?? 'status')
    if (!store.tables.scrape_decisions) store.tables.scrape_decisions = []
    const retro = store.rows('games').filter(g => g.library === 'retro')
    switch (action) {
      case 'status':
        calls.push({ action })
        return {
          status: 'ok', account: { level: '1', premium: true, threads: 7, used: 20000 - state.left, max: 20000, ko_used: 0, ko_max: 2000 }, remaining_today: Math.max(0, state.left),
          storage: { total: 0, groups: [], budget_mb: 800, hard_cap_mb: 850 },
          library: { retro: retro.length, scraped: retro.filter(g => g.ss_jeu_id).length, missing_cover: retro.filter(g => !g.primary_cover_url).length, missing_description: retro.filter(g => !g.description).length },
          systems_known: 1,
        }
      case 'storage':
        return { status: 'ok', storage: { total: 0, groups: [], budget_mb: 800, hard_cap_mb: 850 } }
      case 'sign':
        return { status: 'ok', signatures: (body.items ?? []).map(i => ({ jeu_id: String(i.jeu_id), system_id: Number(i.system_id), sig: 'mocksignaturemocksignature012345', exp: Math.floor(Date.now() / 1000) + 7 * 86400 })) }
      case 'find_batch': {
        const ids = (Array.isArray(body.game_ids) ? body.game_ids.map(String) : []).slice(0, 10)
        calls.push({ action, ids })
        if (!ids.length) return reply(400, { error: 'find_batch needs game_ids' })
        const no = refused()
        if (no) return no
        const runId = randomUUID()
        const reach = state.refuse?.after ?? ids.length
        return { status: 'ok', results: ids.map((id, i) => (i < reach ? findOne(store, id, runId) : waiting(id))).filter(Boolean), requests: ids.length, remaining_today: Math.max(0, state.left), ...said() }
      }
      case 'apply_batch': {
        const items = (Array.isArray(body.items) ? body.items : []).slice(0, 5)
        calls.push({ action, ids: items.map(i => String(i.game_id)) })
        if (!items.length) return reply(400, { error: 'apply_batch needs items' })
        const no = refused()
        if (no) return no
        const runId = typeof body.run_id === 'string' ? body.run_id : randomUUID()
        const until = state.refuse?.after ?? items.length
        const results = items.slice(0, state.reach).map((it, i) => (i < until ? applyOne(store, it, runId) : waiting(String(it.game_id))))
        const notStarted = items.slice(state.reach).map(i => String(i.game_id))
        if (state.breakNextSave) { state.breakNextSave = false; return reply(504, { error: 'The connection was lost before the save answered' }) }
        return { status: 'ok', run_id: runId, results, not_started: notStarted, requests: results.length * 3, remaining_today: Math.max(0, state.left), ...said() }
      }
      case 'apply': {
        // One game's own save (the review): one game, the entry the owner chose.
        calls.push({ action, ids: [String(body.game_id)] })
        const no = refused()
        if (no) return no
        const runId = typeof body.run_id === 'string' ? body.run_id : randomUUID()
        return { status: 'ok', run_id: runId, result: applyOne(store, { game_id: String(body.game_id), jeu_id: String(body.jeu_id) }, runId), requests: 3 }
      }
      case 'undo': {
        const gameIds = Array.isArray(body.game_ids) && body.game_ids.length ? body.game_ids.map(String) : null
        calls.push({ action, ids: gameIds ?? [] })
        return undo(store, String(body.run_id ?? ''), gameIds)
      }
      case 'search': {
        calls.push({ action, rom: body.rom ?? null, game: body.game_id ?? null })
        const no = refused()
        if (no) return no
        // Refused at the status call: no lookup was sent.
        if (state.refuse && !state.refuse.after) return { status: 'ok', candidates: [], outcomes: ['filename', 'name'].map(kind => ({ kind, status: 'skipped', count: 0, message: 'not asked' })), system: SYSTEM, requests: 1, remaining_today: null, ...said() }
        state.left -= 2
        const g = retro.find(x => cleanTitle(x.title) === String(body.name ?? '')) ?? retro[0]
        const byHash = !!g && kindOf(g.id) === 'hash' && !!body.rom?.crc
        const first = g ? candidate(g, byHash ? ['hash', 'name'] : ['name']) : null
        const more = g ? [2, 3].map(n => ({ ...candidate(g, ['name']), jeu_id: String(Number(jeuOf(g)) + 5000 * n), values: { title: `${cleanTitle(g.title)} ${n === 2 ? 'II' : '(Prototype)'}`, release_year: 1993 + n } })) : []
        return { status: 'ok', candidates: first ? [first, ...more] : [], outcomes: [...(byHash ? [{ kind: 'hash', status: 'ok', count: 1 }] : []), { kind: 'name', status: 'ok', count: first ? 3 : 0 }], system: SYSTEM, requests: 2, remaining_today: Math.max(0, state.left), ...said() }
      }
      case 'candidate':
        return { status: 'not_found', error: 'ScreenScraper has no such entry' }
      case 'cleanup':
        return { status: 'ok', files: 0, bytes: 0, dry_run: body.dry_run === true }
      default:
        return reply(400, { error: `Unknown action "${action}"` })
    }
  }
  fn.calls = calls
  fn.state = state
  return fn
}

module.exports = { screenScraperMock, screenScraperMedia }
