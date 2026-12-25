#!/usr/bin/env node
/*
 * Verification — the screenscraper-sync edge function's own handler, run for real with Node's type stripping, a fake
 * ScreenScraper (every request it gets is recorded; nothing leaves this process) and a fake database that really
 * filters: a ROM is looked up by the hashes the Odin stored for it (247), in one request where the name took one, never
 * with a sure match fewer than the name alone gave; a batch takes no hash from the browser and checks the stored ones
 * again; a hash proves a file only when ScreenScraper's own list of the game's dumps has it too; the first refusal stops
 * the call and only that call, and is never read out of a broken JSON answer; what was not decided waits; this app's blocked name; and
 * ScreenScraper's server status, passed on from the answers that carry it.
 *
 *   Run:  node scripts/verify-screenscraper-sync-edge.cjs      (Node 22.13+ for node:module's stripTypeScriptTypes)
 */
require('sucrase/register')
const fs = require('node:fs')
const path = require('node:path')
const { stripTypeScriptTypes } = require('node:module')

const REPO = path.join(__dirname, '..')
let ok = 0, bad = 0
const check = (n, c, d) => { if (c) { ok++; console.log('  ✓', n) } else { bad++; console.log('  ✗', n, d === undefined ? '' : JSON.stringify(d)) } }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
/** The same keys and values, whatever their order. */
const alike = (a, b) => same(Object.entries(a).sort(), Object.entries(b).sort())

const USER = '00000000-0000-0000-0000-000000000001', OTHER = '00000000-0000-0000-0000-000000000002'
const uid = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const env = {
  SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only-key', HEVY_USER_ID: USER,
  SCREENSCRAPER_DEVID: 'made-up-dev', SCREENSCRAPER_DEVPASSWORD: 'made-up-dev-pass', SCREENSCRAPER_SSID: 'made-up-member', SCREENSCRAPER_SSPASSWORD: 'made-up-member-pass',
}
const H = { size: 749652, crc32: '50abc90a', md5: 'a'.repeat(32), sha1: 'b'.repeat(40) }
const ZIP = { ...H, content_size: 1048576, content_crc32: '7b905383' }

// ── The database ──
let db, dbLog = [], missingHashes = false
const fresh = () => ({
  screenscraper_systems: [{ id: 1, name: 'Megadrive', retropie_names: ['genesis', 'megadrive'] }, { id: 4, name: 'Super Nintendo', retropie_names: ['snes'] }],
  screenscraper_prefs: [], scrape_decisions: [], game_scrape_records: [], games: [], game_platforms: [],
})
/** One made-up game with its variant. */
function game(n, o = {}, p = {}) {
  db.games.push({ id: uid(n), user_id: USER, title: `Game ${n} (World)`, library: 'retro', ss_jeu_id: null, provider_data: {}, media: {}, needs_review: false, description: null, ...o })
  db.game_platforms.push({ id: uid(500 + n), user_id: USER, game_id: uid(n), is_primary_variant: true, esde_system: 'genesis', esde_path: `./Game ${n} (World).md`, esde_rom_hashes: null, esde_assets: {}, ...p })
  return uid(n)
}
function from(table) {
  const q = { table, op: 'select', cols: '*', filters: [], one: false, patch: null }
  const matches = r => q.filters.every(([op, c, v]) => (op === 'eq' ? r[c] === v : op === 'in' ? v.includes(r[c]) : true))
  const run = () => {
    dbLog.push(q)
    if (missingHashes && q.op === 'select' && q.cols.includes('esde_rom_hashes')) return { data: null, error: { code: '42703', message: 'column does not exist' } }
    const rows = db[table] ?? (db[table] = [])
    let data = null
    if (q.op === 'select') data = rows.filter(matches)
    if (q.op === 'insert') { data = [].concat(q.rows).map((r, i) => ({ id: uid(9000 + rows.length + i), created_at: new Date().toISOString(), ...r })); rows.push(...data) }
    if (q.op === 'update') for (const r of rows.filter(matches)) Object.assign(r, q.patch)
    if (q.op === 'upsert') rows.push({ ...q.rows })
    return { data: q.one ? data?.[0] ?? null : data, error: null, count: data?.length ?? 0 }
  }
  const b = {
    select(c) { if (q.op === 'select') q.cols = c ?? '*'; return b },
    insert(r) { q.op = 'insert'; q.rows = r; return b }, update(p) { q.op = 'update'; q.patch = p; return b },
    upsert(r) { q.op = 'upsert'; q.rows = r; return b }, delete() { q.op = 'delete'; return b },
    eq(c, v) { q.filters.push(['eq', c, v]); return b }, in(c, v) { q.filters.push(['in', c, v]); return b },
    is() { return b }, not() { return b }, order() { return b }, limit() { return b }, range() { return b },
    maybeSingle() { q.one = true; return b },
    then(res, rej) { return Promise.resolve().then(run).then(res, rej) },
  }
  return b
}
const client = {
  from, rpc: async () => ({ data: [], error: null }),
  auth: { getUser: async t => ({ data: { user: t === 'owner' ? { id: USER } : null }, error: null }) },
}

// ── ScreenScraper ──
let asked = []       // every request but the status call: { file, params }
let ask              // params, file → { status?, body? } or an object (a jeu)
let statusAnswer     // what ssuserInfos.php says
let servers          // `response.serveurs` of every good answer
const USER_BLOCK = { niveau: '10', maxthreads: '7', requeststoday: '100', maxrequestsperday: '100000', requestskotoday: '0', maxrequestskoperday: '10000' }
const good = payload => ({ status: 200, body: JSON.stringify({ header: {}, response: { ...(servers === undefined ? {} : { serveurs: servers }), ssuser: USER_BLOCK, ...payload } }) })
// A game's answer: its matched dump, and that dump in their list of the game's known ones (`roms: …` in `o` says otherwise).
const jeu = (id, rom, system = 1, o = {}) => ({
  roms: rom ? [{ id: '1', romfilename: 'Another Dump.md', romcrc: '99999999' }, rom] : [], id: String(id), noms: [{ region: 'ss', text: `Entry ${id}` }], systeme: { id: String(system), text: system === 1 ? 'Megadrive' : 'Super Nintendo' }, medias: [], rom, ...o })
const NOT_FOUND = { status: 404, body: 'Erreur : Rom/Iso/Dossier non trouvée !' }
async function fakeFetch(url) {
  const u = new URL(url)
  const file = u.pathname.split('/').pop()
  const params = Object.fromEntries(u.searchParams)
  for (const k of ['devid', 'devpassword', 'ssid', 'sspassword', 'softname', 'output']) delete params[k]
  if (u.origin !== 'https://api.screenscraper.fr') throw new Error(`asked ${u.origin}`)
  if (file === 'ssuserInfos.php') { const a = statusAnswer ?? good({}); return new Response(a.body, { status: a.status }) }
  asked.push({ file, params })
  await new Promise(r => setImmediate(r))
  let a = await ask(params, file)
  if (a === 'dead') throw new TypeError('network')
  if (a && !('body' in a)) a = good(file === 'jeuRecherche.php' ? { jeux: [a] } : { jeu: a })
  return new Response(a.body, { status: a.status })
}

let handler
const source = fs.readFileSync(path.join(REPO, 'supabase/functions/screenscraper-sync/index.ts'), 'utf8').replace(/^import .*createClient.*$/m, '')
// The function's own pauses (a busy answer waits 1.5 s) take no time here.
const now = { shift: 0 }
class Clock extends Date { static now() { return Date.now() + now.shift } }
new Function('Deno', 'createClient', 'fetch', 'setTimeout', 'Date', stripTypeScriptTypes(source))(
  { env: { get: k => env[k] }, serve: fn => { handler = fn } }, () => client, fakeFetch, fn => setImmediate(fn), Clock)

async function call(body, token = 'owner') {
  asked = []; dbLog = []
  const res = await handler(new Request('https://test.invalid/f', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }))
  return { status: res.status, json: await res.json() }
}
const find = ids => call({ action: 'find_batch', game_ids: ids })
const reset = () => { db = fresh(); servers = undefined; statusAnswer = undefined; missingHashes = false; now.shift = 0; ask = () => NOT_FOUND }

;(async () => {
  console.log('1. A lookup asks with the hashes the Odin stored')
  {
    reset()
    const id = game(1, {}, { esde_rom_hashes: H })
    ask = () => jeu(77, { romfilename: 'Another Name.md', romcrc: '50ABC90A', romsize: '749652' })
    const r = await find([id])
    check('one request, as today: hash, name, size and system together', asked.length === 1 && asked[0].file === 'jeuInfos.php' && alike(asked[0].params, {
      romtype: 'rom', romnom: 'Game 1 (World).md', romtaille: '749652', systemeid: '1', crc: H.crc32, md5: H.md5, sha1: H.sha1 }), asked)
    const x = r.json.results[0]
    check('the answer carries that CRC: found by hash, sure under any file name', x.outcome === 'match' && x.basis === 'hash' && same(x.candidate.matched_by, ['hash']) && same(x.candidate.flags, []), x)
    const read = dbLog.find(q => q.table === 'game_platforms')
    check('the hashes are read from the owner\'s own row', same(read.filters, [['eq', 'user_id', USER], ['in', 'game_id', [id]]]))

    ask = () => jeu(77, { romfilename: 'game 1 (world).zip', romcrc: 'ffffffff', romsize: '1' })
    const n = (await find([id])).json.results[0]
    check('their dump of the same name has another size and CRC: still a sure name match, still one request', n.basis === 'filename' && asked.length === 1)

    db.game_platforms[0].esde_rom_hashes = null
    await find([id])
    check('a file without hashes is asked for exactly as before', asked.length === 1 && same(asked[0].params, { romtype: 'rom', romnom: 'Game 1 (World).md', systemeid: '1' }), asked)
  }

  console.log('2. Never a sure match fewer than the name alone gives')
  {
    reset()
    const id = game(1, {}, { esde_rom_hashes: ZIP, esde_path: './Renamed.zip' })
    ask = p => jeu(p.crc === ZIP.content_crc32 ? 77 : 5, { romfilename: 'Real Name (World).md', romcrc: p.crc === ZIP.content_crc32 ? ZIP.content_crc32 : 'ffffffff' })
    let x = (await find([id])).json.results[0]
    check('a renamed ZIP: the file as it is first (all three hashes), then the file inside it — found by hash',
      x.basis === 'hash' && x.candidate.jeu_id === '77' && same(asked.map(a => [a.params.crc, a.params.romtaille, !!a.params.md5]), [[ZIP.crc32, '749652', true], [ZIP.content_crc32, '1048576', false]]), asked)
    ask = () => jeu(5, { romfilename: 'Real Name (World).md', romcrc: ZIP.content_crc32.toUpperCase() })
    x = (await find([id])).json.results[0]
    check('an answer that carries the inner file\'s CRC proves the file, whichever hash was asked with', x.basis === 'hash' && asked.length === 1)

    ask = p => (p.crc ? jeu(5, { romfilename: 'Some Guess.md', romcrc: 'ffffffff' }) : jeu(9, { romfilename: 'Renamed.zip' }))
    x = (await find([id])).json.results[0]
    check('neither hash found it, the name alone does: asked last, exactly as before, and sure', x.basis === 'filename' && x.candidate.jeu_id === '9' && asked.length === 3
      && same(asked[2].params, { romtype: 'rom', romnom: 'Renamed.zip', systemeid: '1' }), asked)
    ask = p => (p.crc ? NOT_FOUND : jeu(9, { romfilename: 'Renamed.zip' }))
    check('the same when the hashes are unknown to them (404)', (await find([id])).json.results[0].basis === 'filename')
    ask = p => (p.crc ? { status: 400, body: 'Champs obligatoires' } : jeu(9, { romfilename: 'Renamed.zip' }))
    check('…or a request with a hash is turned down (400)', (await find([id])).json.results[0].basis === 'filename')
    ask = p => (p.crc ? { status: 400, body: 'Champs obligatoires' } : NOT_FOUND)
    x = (await find([id])).json.results[0]
    check('…and when the name is unknown too, it is "no match" as before, not an error', x.outcome === 'no_match' && db.scrape_decisions.at(-1)?.decision === 'no_match', x)

    ask = p => (p.crc ? jeu(6, { romfilename: 'Renamed.zip', romcrc: p.crc }, 4) : jeu(9, { romfilename: 'Renamed.zip' }))
    x = (await find([id])).json.results[0]
    check('a hash filed under another system is not enough: the name on the game\'s own system wins', x.basis === 'filename' && x.candidate.jeu_id === '9')
    ask = p => (p.crc ? jeu(6, { romfilename: 'Renamed.zip', romcrc: p.crc }, 4) : NOT_FOUND)
    x = (await find([id])).json.results[0]
    check('…and alone it is found by hash but marked, so Fix all leaves it for a tap (also an older app)', x.basis === 'hash' && same(x.candidate.flags, ['system not confirmed']))
    db.game_platforms[0].esde_system = 'nosuch'
    ask = p => jeu(6, { romfilename: 'x.md', romcrc: p.crc }, 4)
    x = (await find([id])).json.results[0]
    check('a game whose system is not known: marked too', x.basis === 'hash' && same(x.candidate.flags, ['system not confirmed']))
    ask = () => jeu(6, { romfilename: 'Renamed.zip', romcrc: 'ffffffff', rommd5: 'e'.repeat(32), romsha1: 'f'.repeat(40) }, 4)
    x = (await find([id])).json.results[0]
    check('…and another console\'s file of the same name proves nothing then: a guess, which waits for a tap', x.basis === 'filename_guess' && same(x.candidate.matched_by, ['filename_guess']))
    const sv = await call({ action: 'apply_batch', run_id: uid(801), items: [{ game_id: id, jeu_id: '6', system: null, rom_filename: 'Renamed.zip', matched_by: ['filename_guess'] }] })
    check('…also in a save: the entry is not taken for this file', sv.json.results[0].verified_rom === false && !db.game_platforms[0].rom_status)
    db.games[0].ss_jeu_id = null; db.games[0].provider_data = {}; db.scrape_decisions = []

    db.game_platforms[0].esde_system = 'genesis'
    ask = p => (p.crc === ZIP.crc32 ? jeu(5, { romfilename: 'Some Guess.md' }) : { status: 429, body: '' })
    x = (await find([id])).json.results[0]
    check('busy after a guess: not passed off as their answer — an error, to be asked again', x.outcome === 'error' && /busy/.test(x.reason) && !x.waiting, x)
    ask = p => (p.crc === ZIP.crc32 ? jeu(6, { romfilename: 'x.md', romcrc: p.crc }, 4) : { status: 429, body: '' })
    x = (await find([id])).json.results[0]
    check('busy after a hash match under another system: that proof is kept, and waits for a tap', x.outcome === 'match' && x.basis === 'hash' && same(x.candidate.flags, ['system not confirmed']))
    ask = p => (p.crc === ZIP.crc32 ? jeu(6, { romfilename: 'x.md', romcrc: p.crc }, 4) : { status: 430, body: 'Votre quota de scrape est dépassé' })
    {
      const r = (await find([id])).json
      check('…and so it is when the next request is refused; the refusal still stops the call', r.results[0].basis === 'hash' && !r.results[0].waiting && r.stopped.kind === 'quota')
    }
    ask = () => 'dead'
    x = (await find([id])).json.results[0]
    check('no connection: the hashes are not tried one after the other (one ROM request, one by name)', x.outcome === 'error' && same(asked.map(a => a.file), ['jeuInfos.php', 'jeuRecherche.php']))
  }

  console.log('2b. What a hash proves (does their `rom` repeat the hash it was asked with? nobody has seen — so it proves nothing alone)')
  {
    reset()
    const id = game(1, {}, { esde_rom_hashes: H, esde_path: './Renamed.md' })
    const mine = { romfilename: 'Real (World).md', romcrc: H.crc32, rommd5: H.md5, romsha1: H.sha1, romsize: '749652' }
    const other = { romfilename: 'Real (World).md', romcrc: 'ffffffff', rommd5: 'e'.repeat(32), romsha1: 'f'.repeat(40), romsize: '9' }
    const basis = async (rom, roms) => { ask = () => jeu(77, rom, 1, { roms }); return (await find([id])).json.results[0].basis }
    check('the hash in `rom` and in their list of the game\'s dumps: sure', await basis(mine, [other, mine]) === 'hash')
    check('only echoed in `rom`, missing from the list: not sure', await basis(mine, [other]) === 'filename_guess')
    check('no list at all: no proof by hash', await basis(mine, undefined) === 'filename_guess')
    check('in the list, but `rom` is another dump: that answer is not about this file', await basis(other, [other, mine]) === 'filename_guess')
    check('…far down a long list it counts too (no cap)', await basis(mine, [...Array.from({ length: 700 }, () => other), mine]) === 'hash')
    check('an echo does not cost the name: verified by name as before', await basis({ ...mine, romfilename: 'Renamed.md' }, [other]) === 'filename')
    check('the same CRC with another SHA1 is another file', await basis({ ...mine, romsha1: 'f'.repeat(40) }, [{ ...mine, romsha1: 'f'.repeat(40) }]) === 'filename_guess')
    check('the same CRC and nothing stronger, but another size: another file', await basis({ romfilename: 'x.md', romcrc: H.crc32, romsize: '5' }, [{ romcrc: H.crc32, romsize: '5' }]) === 'filename_guess')
  }

  console.log('3. The stored hashes are input: checked again before use')
  {
    for (const [label, v] of [
      ['a parameter smuggled into a hash', { ...H, crc32: '50abc90a&ssid=x' }], ['a CRC of seven characters', { ...H, crc32: '50abc90' }], ['a size as text', { ...H, size: '749652' }],
      ['a size of zero (everybody\'s empty file)', { ...H, size: 0 }], ['a missing SHA1', { size: 1, crc32: H.crc32, md5: H.md5 }], ['a list', [H]], ['text', 'x'], ['an object as a hash', { ...H, md5: { toString: 1 } }],
    ]) {
      reset()
      const id = game(1, {}, { esde_rom_hashes: v })
      ask = () => jeu(9, { romfilename: 'Game 1 (World).md' })
      const x = (await find([id])).json.results[0]
      check(`${label}: no hash is sent, the name finds it as before`, x.basis === 'filename' && asked.length === 1 && !asked[0].params.crc && !asked[0].params.romtaille, asked)
    }
    reset()
    const id = game(1, {}, { esde_rom_hashes: { ...ZIP, content_crc32: 'zz' } })
    ask = () => NOT_FOUND
    await find([id])
    check('a bad CRC for the inner file: the file\'s own hashes still count', same(asked.filter(a => a.file === 'jeuInfos.php').map(a => a.params.crc), [H.crc32, undefined]))
    missingHashes = true
    ask = () => jeu(9, { romfilename: 'Game 1 (World).md' })
    check('before migration 247 (no such column) the lookup works as it did', (await find([id])).json.results[0].basis === 'filename')
    missingHashes = false
    db.games[0].user_id = OTHER; db.game_platforms[0].user_id = OTHER
    check('another account\'s game is no game', same((await find([id])).json.results, []) && asked.length === 0)
  }

  console.log('4. A save proves the file the same way')
  {
    reset()
    const id = game(1, {}, { esde_rom_hashes: ZIP, esde_path: './Renamed.zip' })
    ask = p => jeu(p.gameid ?? (p.crc === ZIP.content_crc32 ? 77 : 5), p.gameid ? undefined : { romfilename: 'Real (World).md', romcrc: p.crc === ZIP.content_crc32 ? ZIP.content_crc32 : 'ffffffff', regions: { regions_shortname: ['wor'] } }, 1, { synopsis: [{ langue: 'en', text: 'Words.' }] })
    const save = items => call({ action: 'apply_batch', items, run_id: uid(800) })
    const item = { game_id: id, jeu_id: '77', system: 1, rom_filename: 'Renamed.zip', matched_by: ['hash'] }
    let r = await save([item])
    check('Fix all\'s save finds the chosen entry by the stored hash', r.json.results[0].outcome === 'applied' && r.json.results[0].verified_rom === true && asked.every(a => !a.params.gameid), r.json)
    check('…and records what it proved', db.games[0].provider_data.verified_rom === true && db.game_platforms[0].region === 'wor' && db.game_platforms[0].rom_status === 'verified')
    reset(); game(1, {}, { esde_rom_hashes: null, esde_path: './Renamed.zip' })
    ask = p => jeu(77, p.gameid ? undefined : { romfilename: 'Guess.md', romcrc: 'ffffffff' })
    r = await save([{ ...item, rom: ZIP, crc: H.crc32, md5: H.md5, size: 5 }])
    check('hashes in the browser\'s item are never used', r.json.results[0].outcome === 'applied' && r.json.results[0].verified_rom === false && asked.every(a => !a.params.crc && !a.params.md5 && !a.params.romtaille), asked)
    reset(); game(1, {}, { esde_rom_hashes: ZIP, esde_path: './Another File.zip' })
    await save([item])
    check('the row\'s hashes belong to the row\'s file: not sent beside another file name', asked.every(a => !a.params.crc))
    reset(); game(1, {}, { esde_rom_hashes: H })
    ask = () => jeu(77, { romfilename: 'Game 1 (World).zip', romcrc: 'ffffffff', romsize: '3' })
    r = await save([{ ...item, rom_filename: 'Game 1 (World).md', matched_by: ['filename'] }])
    check('a verified name stays verified when their size and CRC differ', r.json.results[0].verified_rom === true && asked.length === 1)
  }

  console.log('5. One game')
  {
    reset()
    const id = game(1, {}, { esde_rom_hashes: ZIP, esde_path: './Renamed.zip' })
    ask = p => (p.recherche ? jeu(5) : jeu(p.crc === ZIP.content_crc32 ? 77 : 5, { romfilename: 'Real.md', romcrc: p.crc === ZIP.content_crc32 ? ZIP.content_crc32 : 'ffffffff' }))
    const form = { filename: 'Renamed.zip', size: H.size, crc: H.crc32, md5: H.md5, sha1: H.sha1, serial: null }
    let r = await call({ action: 'search', game_id: id, name: 'Game 1', system: 'genesis', rom: form, use_name: true, use_rom: true })
    check('the form\'s filled-in hashes find what Fix all finds (the inner file\'s hash is tried too)', r.json.candidates[0].jeu_id === '77' && same(r.json.candidates[0].matched_by, ['hash']), r.json.outcomes)
    {
      ask = p => jeu(6, { romfilename: 'x.md', romcrc: p.crc ?? 'ffffffff' }, 4)
      const flags = async system => (await call({ action: 'search', game_id: id, name: '', system, rom: form, use_name: false, use_rom: true })).json.candidates[0].flags
      check('a hash on another system than the form names is marked here too; with "Any system" there is nothing to confirm', same(await flags('genesis'), ['system not confirmed']) && same(await flags(null), []) && same(await flags('snes'), []))
      ask = p => (p.recherche ? jeu(5) : jeu(5, { romfilename: 'Real.md', romcrc: 'ffffffff' }))
    }
    r = await call({ action: 'search', game_id: id, name: '', system: 'genesis', rom: { ...form, crc: 'deadbeef', md5: null, sha1: null }, use_name: false, use_rom: true })
    check('a hash typed by hand is asked as typed, once, and a CRC that differs from theirs is no match', asked.length === 1 && asked[0].params.crc === 'deadbeef' && r.json.candidates[0].matched_by[0] === 'filename_guess')
    r = await call({ action: 'search', game_id: id, name: '', system: 'genesis', rom: { filename: 'Renamed.zip' }, use_name: false, use_rom: true })
    check('with the hash fields emptied, the name alone', asked.length === 1 && !asked[0].params.crc)
    db.games[0].user_id = OTHER; db.game_platforms[0].user_id = OTHER
    await call({ action: 'search', game_id: id, name: '', system: 'genesis', rom: form, use_name: false, use_rom: true })
    check('another account\'s game id adds nothing', asked.every(a => a.params.crc !== ZIP.content_crc32))
    reset(); game(1, {}, { esde_rom_hashes: H })
    ask = () => jeu(77, { romfilename: 'x.md', romcrc: H.crc32 })
    r = await call({ action: 'apply', game_id: uid(1), jeu_id: '77', system: 'genesis', rom: { filename: 'Game 1 (World).md' }, fields: {}, media: [], matched_by: ['name'] })
    check('its save uses the stored hashes when the form sent none', r.json.result.verified_rom === true && asked[0].params.crc === H.crc32)
  }

  console.log('6. The first refusal stops the call')
  const REFUSALS = [
    ['quota', { status: 430, body: 'Votre quota de scrape est dépassé pour aujourd\'hui !' }], ['ko_quota', { status: 431, body: 'Faite du tri dans vos fichiers roms et repassez demain !' }],
    ['closed', { status: 423, body: 'L\'API est totalement fermée (serveur en maintenance)' }], ['login', { status: 200, body: 'Erreur de login : Vérifier les identifiants utilisateurs !' }],
    ['blocked', { status: 426, body: 'Le logiciel de scrape utilisé a été blacklisté (non conforme / version obsolète)' }],
  ]
  for (const [kind, answer] of REFUSALS) {
    reset()
    const ids = Array.from({ length: 10 }, (_, i) => game(i + 1, {}, { esde_rom_hashes: H }))
    let n = 0
    ask = p => (++n <= 4 ? jeu(77, { romfilename: p.romnom }) : answer)
    const r = await find(ids)
    const res = r.json.results
    const waits = res.filter(x => x.waiting)
    check(`${kind}: four games were answered, the refusals still out come in, nothing else is sent`, asked.length >= 5 && asked.length <= 7 && res.length === 10 && res.filter(x => x.outcome === 'match').length === 4 && waits.length === 6, { asked: asked.length })
    check(`${kind}: the answer says so, and the rest waits (an older app reads errors with the reason, as before)`, r.json.status === 'ok' && r.json.stopped.kind === kind && r.json.stopped.message.length > 20
      && waits.every(x => x.outcome === 'error' && x.reason === r.json.stopped.message))
    check(`${kind}: a game that waits is not journaled as unknown`, db.scrape_decisions.length === 0)
    ask = p => jeu(77, { romfilename: p.romnom })
    const again = await find(ids.slice(0, 2))
    check(`${kind}: the next call starts clean`, !again.json.stopped && again.json.results.every(x => x.outcome === 'match'))
  }
  {
    reset()
    const ids = Array.from({ length: 4 }, (_, i) => game(i + 1))
    ask = p => (p.recherche ? jeu(1) : { status: 426, body: '' })
    asked = []
    const r = await find(ids)
    check('426 is never asked again, and no name search follows it', asked.length === 3 && asked.every(a => a.file === 'jeuInfos.php') && r.json.results.every(x => x.waiting))
    check('…with a plain message', r.json.stopped.message === "ScreenScraper has blocked this app's software name, so nothing more was asked. Trying again won't help until ScreenScraper lifts the block.")
    let busy = 0
    ask = p => (++busy === 1 ? { status: 429, body: '' } : jeu(1, { romfilename: p.romnom }))
    const b = await find(ids.slice(0, 1))
    check('busy keeps its one retry', asked.length === 2 && b.json.results[0].basis === 'filename' && !b.json.stopped)
    ask = () => ({ status: 429, body: '' })
    const bb = await find(ids.slice(0, 1))
    check('…and busy twice is an error for that game, not a stop', !bb.json.stopped && bb.json.results[0].outcome === 'error' && !bb.json.results[0].waiting)
    statusAnswer = { status: 423, body: 'API totalement fermé' }
    ask = p => jeu(1, { romfilename: p.romnom })
    const s = await find(ids)
    check('refused at the very first question (the status call): no lookup is sent at all', asked.length === 0 && s.json.stopped.kind === 'closed' && s.json.results.length === 4 && s.json.results.every(x => x.waiting))
    statusAnswer = { status: 500, body: 'oops' }
    check('a status call that merely failed refuses nothing', (await find(ids)).json.results.every(x => x.outcome === 'match'))
    statusAnswer = undefined
    // A cut-off or broken JSON answer is a game's own words, never ScreenScraper's no.
    for (const [label, body] of [['"ferme" and "closed" in a synopsis', '{"header":{},"response":{"jeu":{"id":"7","synopsis":[{"langue":"fr","text":"La ferme est closed, quota de carottes'],
      ['a game named "Blacklist"', '\ufeff\n {"header":{},"response":{"jeu":{"id":"7","noms":[{"region":"wor","text":"Blacklist"}],}}'],
      ['a notice before the JSON', '<br /><b>Notice</b>: x {"header":{},"response":{"jeu":{"noms":[{"text":"Erreur de login"']]) {
      ask = p => (/Game 1 /.test(p.romnom ?? p.recherche) || p.recherche === 'Game 1' ? { status: 200, body } : jeu(1, { romfilename: p.romnom }))
      const r = (await find(ids)).json
      check(`${label}, broken: that one game\'s error, the others are answered and nothing is stopped`, !r.stopped && r.results.filter(x => x.outcome === 'match').length === 3
        && r.results.filter(x => x.outcome === 'error' && !x.waiting).length === 1, r.stopped ?? r.results.map(x => x.outcome))
    }
    now.shift = 0
    ask = async p => { now.shift += 61_000; return jeu(1, { romfilename: p.romnom }) }
    const slow = await find(ids)
    check('a round that takes too long starts no further game: it waits, and nothing says "stopped"', slow.json.results.filter(x => x.outcome === 'match').length === 3 && slow.json.results.filter(x => x.waiting).length === 1 && !slow.json.stopped)
  }
  {
    // Two requests share the module: one's refusal must not stop the other.
    reset()
    const a = Array.from({ length: 6 }, (_, i) => game(i + 1)), b = Array.from({ length: 6 }, (_, i) => game(i + 21))
    ask = p => (Number(/Game (\d+)/.exec(p.romnom ?? p.recherche)[1]) < 20 ? { status: 430, body: 'quota' } : jeu(1, { romfilename: p.romnom }))
    const [x, y] = await Promise.all([find(a), find(b)])
    check('the marker belongs to one call: another one running beside it finishes', x.json.stopped?.kind === 'quota' && !y.json.stopped && y.json.results.every(r => r.outcome === 'match'))
  }
  {
    reset()
    const ids = Array.from({ length: 5 }, (_, i) => game(i + 1))
    ask = p => (/Game [12] /.test(p.romnom ?? '') ? jeu(70 + Number(/Game (\d)/.exec(p.romnom)[1]), { romfilename: p.romnom }, 1, { synopsis: [{ langue: 'en', text: 'Words.' }] }) : { status: 430, body: 'Votre quota de scrape est dépassé' })
    const r = await call({ action: 'apply_batch', run_id: uid(800), items: ids.map((id, i) => ({ game_id: id, jeu_id: String(71 + i), system: 1, rom_filename: `Game ${i + 1} (World).md`, matched_by: ['filename'] })) })
    const out = r.json.results
    check('saves: two went through, the third was refused, the last two were never sent', same(out.map(x => x.outcome), ['applied', 'applied', 'error', 'error', 'error']) && asked.length === 3, asked.length)
    check('…those three wait with the reason, and nothing was written for them', out.slice(2).every(x => x.waiting === true && x.reason === r.json.stopped.message) && r.json.stopped.kind === 'quota'
      && db.games.slice(2).every(g => !g.ss_jeu_id && g.description === null) && db.scrape_decisions.length === 2)
    const one = await call({ action: 'apply', game_id: ids[4], jeu_id: '75', system: 1, rom: { filename: 'Game 5 (World).md' }, fields: {}, media: [], matched_by: ['filename'] })
    check('One game\'s save refused: said in its result, nothing written', one.json.result.outcome === 'error' && /allowance/.test(one.json.result.reason) && !db.games[4].ss_jeu_id)
    ask = async p => { now.shift += 61_000; return jeu(70 + Number(/Game (\d)/.exec(p.romnom)[1]), { romfilename: p.romnom }) }
    now.shift = 0
    for (const g of db.games) { g.ss_jeu_id = null; g.provider_data = {} }
    const slow = await call({ action: 'apply_batch', run_id: uid(802), items: ids.map((id, i) => ({ game_id: id, jeu_id: String(71 + i), system: 1, rom_filename: `Game ${i + 1} (World).md`, matched_by: ['filename'] })) })
    check('a save round starts no further save after 60 s: the rest comes back as not started', slow.json.results.length === 1 && slow.json.results[0].outcome === 'applied' && same(slow.json.not_started, ids.slice(1)) && !slow.json.stopped, slow.json)
    now.shift = 0
    ask = () => ({ status: 430, body: 'Votre quota de scrape est dépassé' })
    const s = await call({ action: 'search', name: 'Something', system: 'genesis', jeu_id: '5', rom: { filename: 'a.md', serial: 'X' }, use_name: true, use_rom: true })
    check('One game\'s search refused: each refusal still out is told, the rest is "not asked"', s.json.stopped.kind === 'quota' && asked.length === 3 && s.json.outcomes.filter(o => o.status === 'skipped' && o.message === 'not asked').length === 1, s.json.outcomes)
  }

  for (const [kind, answer] of [['blocked', { status: 426, body: '' }], ['closed', { status: 423, body: 'API totalement fermé' }]]) {
    reset()
    const id = game(1, {}, { esde_rom_hashes: H })
    statusAnswer = answer
    const s = await call({ action: 'search', game_id: id, name: 'Game 1', system: 'genesis', rom: { filename: 'Game 1 (World).md', crc: H.crc32 }, use_name: true, use_rom: true })
    check(`One game with the status call refused (${kind}): no lookup is sent, and the answer says why instead of "nothing found"`, asked.length === 0 && s.json.stopped.kind === kind && s.json.stopped.message.length > 20
      && s.json.candidates.length === 0 && s.json.outcomes.every(o => o.status === 'skipped' && o.message === 'not asked'), s.json)
  }

  console.log('7. Their server status, from the answers that carry it')
  {
    reset()
    const id = game(1)
    ask = p => jeu(1, { romfilename: p.romnom })
    const say = async s => { servers = s; return (await find([id])).json }
    check('all is well: ok, and no request was made for it', same((await say({ cpu1: '12', cpu2: '30', cpu3: '8', closefornomember: '0', closeforleecher: '0' })).servers, { state: 'ok', cpu: 30 }) && asked.length === 1)
    check('over their own 60 % line: busy', same((await say({ cpu1: '61.4', closefornomember: '0' })).servers, { state: 'busy', cpu: 61 }))
    check('60 % is not over it', (await say({ cpu1: 60, cpu2: 1 })).servers.state === 'ok')
    check('guests shut out: busy', (await say({ cpu1: '10', closefornomember: '1' })).servers.state === 'busy')
    check('every member thread taken: busy', (await say({ cpu1: '10', threadformember: '500', maxthreadformember: '500' })).servers.state === 'busy')
    check('closed to accounts that only take: closed', same((await say({ cpu1: '95', closeforleecher: '1', closefornomember: '1' })).servers, { state: 'closed', cpu: 95 }))
    for (const [label, s] of [['no block', undefined], ['null', null], ['text', 'busy'], ['a list', [1]], ['an empty block', {}], ['odd values', { cpu1: 'n/a', cpu2: -4, cpu3: 1e9, closeforleecher: 'yes', closefornomember: 2, threadformember: {}, maxthreadformember: '0' }]]) {
      const j = await say(s)
      check(`${label}: unknown, and the lookup is untouched`, j.servers === undefined && j.results[0].basis === 'filename', j.servers)
    }
    servers = { cpu1: '99' }
    const st = await call({ action: 'status' })
    check('the status action passes it on too', st.json.servers.state === 'busy' && st.json.account.threads === 7)
  }

  console.log('8. The door, and what leaves it')
  {
    reset()
    const id = game(1, {}, { esde_rom_hashes: H })
    check('no session: 401, nothing asked', (await call({ action: 'find_batch', game_ids: [id] }, 'nobody')).status === 401 && asked.length === 0)
    ask = p => jeu(1, { romfilename: p.romnom, retroachievement: '1', netplay: '1' }, 1, { medias: [{ type: 'box-2D', parent: 'jeu', region: 'us', format: 'png', url: `https://x.screenscraper.fr/api2/mediaJeu.php?devid=${env.SCREENSCRAPER_DEVID}&devpassword=${env.SCREENSCRAPER_DEVPASSWORD}&ssid=${env.SCREENSCRAPER_SSID}&sspassword=${env.SCREENSCRAPER_SSPASSWORD}&media=box-2D(us)` }] })
    const r = await find([id])
    const text = JSON.stringify(r.json)
    check('no credential and no address in the answer', [env.SCREENSCRAPER_DEVID, env.SCREENSCRAPER_DEVPASSWORD, env.SCREENSCRAPER_SSID, env.SCREENSCRAPER_SSPASSWORD, 'screenscraper.fr'].every(s => !text.includes(s)))
    check('a dump for RetroAchievements or netplay is no warning: it stays a sure match', same(r.json.results[0].candidate.flags, []) && same(r.json.results[0].candidate.rom.flags, ['netplay', 'retroachievement']))
  }

  console.log(`\n${ok} passed, ${bad} failed`)
  process.exit(bad ? 1 : 0)
})().catch(e => { console.error(e); process.exit(1) })
