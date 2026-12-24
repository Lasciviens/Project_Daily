#!/usr/bin/env node
/*
 * Verification — trakt-api reads every page (supabase/functions/trakt-api/index.ts). After 01.02.2027 Trakt answers
 * ratings and playback with the first page only (100 items without a `limit`, 250 at most;
 * https://github.com/trakt/trakt-api/discussions/1116), so each list read goes through `getAll`. The function's own
 * `get` and `getAll` run here, as they are in the function (TypeScript stripped), against a stand-in Trakt.
 *
 * Run: node scripts/verify-trakt-paging.cjs
 */
const fs = require('node:fs')
const path = require('node:path')
const { transform } = require('sucrase')

const src = fs.readFileSync(path.join(__dirname, '..', 'supabase/functions/trakt-api/index.ts'), 'utf8')
let passed = 0, failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`) }
}

// The shared helper's region (generated; verify-service-limits), then the function's own request layer.
const region = src.slice(src.indexOf('// <service-call>'), src.indexOf('// </service-call>'))
const a = src.indexOf('const TRAKT_CALL_MS'), z = src.indexOf('const sleep = ')
const block = a > 0 && z > a ? `${region}\n${src.slice(a, z)}` : ''
check('the function has get and getAll', /async function get\(/.test(block) && /async function getAll\(/.test(block))

/** A stand-in Trakt: `answer(url)` → { status?, rows, pages? } ; `pages` undefined leaves the paging headers out. */
function trakt(answer) {
  const asked = []
  class TraktError extends Error { constructor(status, message) { super(message); this.status = status } }
  const fetch = async (url, init) => {
    asked.push({ url, headers: init?.headers ?? {} })
    const r = answer(new URL(url))
    const headers = new Map(r.pages === undefined ? [] : [['x-pagination-page-count', String(r.pages)]])
    return new Response(JSON.stringify(r.rows), { status: r.status ?? 200, headers: Object.fromEntries(headers) })
  }
  const fn = new Function('fetch', 'API', 'AUTH', 'headers', 'TraktError', 'traktFailure', `${transform(block, { transforms: ['typescript'] }).code}\nreturn { get, getAll }`)(
    fetch, 'https://api.trakt.tv', 'https://auth.trakt.tv', token => ({ Authorization: `Bearer ${token.bearer}` }), TraktError, (p, status) => new TraktError(status, `failed ${p}`))
  return { ...fn, asked }
}
const TOK = { bearer: 'tok', until: Infinity }
const rowsOf = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ id: from + i + 1 }))
const queryOf = u => Object.fromEntries(new URL(u).searchParams.entries())

async function main() {
  console.log('\n1 · getAll reads every page')
  {
    // Paged, as after 01.02.2027: 620 paused items, 250 a page.
    const t = trakt(u => { const page = Number(u.searchParams.get('page')), limit = Number(u.searchParams.get('limit')); return { rows: rowsOf(Math.min(limit, 620 - (page - 1) * limit), (page - 1) * limit), pages: Math.ceil(620 / limit) } })
    const all = await t.getAll('/sync/playback/movies', TOK)
    check('620 items come back whole from a paged address: three requests, pages 1 to 3, 250 a page', all.length === 620 && all[0].id === 1 && all[619].id === 620 && t.asked.length === 3 && t.asked.map(r => queryOf(r.url).page).join() === '1,2,3' && t.asked.every(r => queryOf(r.url).limit === '250' && new URL(r.url).pathname === '/sync/playback/movies'), t.asked.map(r => r.url))
    check('…the token only as a Bearer header', t.asked.every(r => r.headers.Authorization === 'Bearer tok' && !r.url.includes('tok')))
  }
  {
    // Today's answer where paging is optional: everything at once, no X-Pagination headers.
    const t = trakt(() => ({ rows: rowsOf(130) }))
    const all = await t.getAll('/users/me/lists', TOK)
    check('an address that answers with no paging headers is one page: one request, every row kept', all.length === 130 && t.asked.length === 1 && queryOf(t.asked[0].url).page === '1' && queryOf(t.asked[0].url).limit === '250')
  }
  {
    const t = trakt(u => ({ rows: Number(u.searchParams.get('page')) === 1 ? rowsOf(100) : rowsOf(20, 100), pages: 2 }))
    const all = await t.getAll('/sync/watched/shows?extended=progress', TOK, 100)
    check('a path that already has a question mark keeps it; the limit a caller names is sent', all.length === 120 && t.asked.every(r => queryOf(r.url).extended === 'progress' && queryOf(r.url).limit === '100') && t.asked.length === 2)
  }
  {
    const t = trakt(() => ({ rows: [], pages: 1 }))
    check('no items: an empty list, one request', (await t.getAll('/sync/playback', TOK)).length === 0 && t.asked.length === 1)
  }
  {
    const t = trakt(() => ({ rows: rowsOf(1), pages: 201 }))
    const e = await t.getAll('/sync/playback', TOK).then(() => null, x => x.message)
    check('more than 200 pages is an error, never a part of the list', /more than the 200 the sync reads/.test(e ?? '') && t.asked.length === 1, e)
  }
  {
    const t = trakt(u => (Number(u.searchParams.get('page')) === 2 ? { status: 404, rows: {} } : { rows: rowsOf(250), pages: 3 }))
    const e = await t.getAll('/sync/playback', TOK).then(() => null, x => x.message)
    check('a page that fails fails the whole read (no half list)', typeof e === 'string' && t.asked.length === 2, e)
  }
  {
    const t = trakt(u => (Number(u.searchParams.get('page')) === 2 ? { rows: [], pages: 3 } : { rows: rowsOf(250), pages: 3 }))
    const e = await t.getAll('/sync/ratings/movies', TOK).then(() => null, x => x.message)
    check('a page Trakt counts that comes back empty fails the whole read too', /left out page 2 of 3/.test(e ?? ''), e)
    for (const [what, rows] of [['null', null], ['an object', {}], ['a text', 'x']]) {
      const o = trakt(() => ({ rows }))
      check(`an answer that is ${what}, not a list, is an error, never "nothing there"`, /not a list/.test(await o.getAll('/sync/watched/movies', TOK).then(() => '', x => x.message)))
    }
  }

  console.log('\n2 · Every list read of the function goes through getAll')
  check('Continue watching in the account read: both playback addresses page by page', /optional\('Continue watching', getAll\('\/sync\/playback\/movies', token\)\)/.test(src) && /optional\('Continue watching', getAll\('\/sync\/playback\/episodes', token\)\)/.test(src))
  check('the live Continue watching read (readPlayback) pages too', /async function readPlayback\(token: Access\) \{\s*(\/\/[^\n]*\n\s*)*const rows = await getAll\('\/sync\/playback', token\)/.test(src))
  check('the personal lists (readMyLists) page too', /async function readMyLists\(token: Access\) \{\s*(\/\/[^\n]*\n\s*)*return \(await getAll\('\/users\/me\/lists', token\)\)\.map\(mapList\)/.test(src))
  check('ratings are still read page by page', /getAll\('\/sync\/ratings\/movies', token\)/.test(src) && /getAll\('\/sync\/ratings\/shows', token\)/.test(src))
  const single = [...src.matchAll(/(?<![A-Za-z])get\((`[^`]*`|'[^']*')/g)].map(m => m[1])
  check('no playback, ratings or list-of-lists address is read with a single get any more', !single.some(p => /\/sync\/playback|\/sync\/ratings|\/ratings\/|^'\/users\/me\/lists'$/.test(p)), single.filter(p => /playback|ratings|users\/me\/lists'/.test(p)))
  check('removing one paused item is still its own DELETE by id', /await del\(`\/sync\/playback\/\$\{id\}`, accessToken\)/.test(src))

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
main().catch(e => { console.error(e); process.exit(1) })
