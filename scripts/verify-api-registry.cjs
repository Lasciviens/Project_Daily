#!/usr/bin/env node
/*
 * Verification — Settings → APIs registry (src/features/settings/apiRegistry.ts)
 * against the real module through sucrase: unique ids, https docs links, app
 * paths, DD.MM.YYYY dates, known categories, `sinceFrom` files that exist,
 * no secret VALUES, and the search/filter helpers.
 *
 *   Run:  node scripts/verify-api-registry.cjs
 */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const R = require('../src/features/settings/apiRegistry')

let passed = 0
let failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`) }
}
const list = R.API_REGISTRY
const bad = (pred) => list.filter(pred).map(e => e.id).join(', ')

console.log('\nshape')
check('has entries', list.length >= 25, String(list.length))
{
  const ids = list.map(e => e.id)
  check('ids are unique', new Set(ids).size === ids.length)
}
check('every docsUrl is https', !bad(e => !/^https:\/\/\S+$/.test(e.docsUrl)), bad(e => !/^https:\/\//.test(e.docsUrl)))
check('every extra docs link is https', !bad(e => (e.moreDocs ?? []).some(d => !/^https:\/\//.test(d.url))))
check('every entry is used somewhere', !bad(e => e.usedIn.length === 0))
check('every usedIn path starts with /', !bad(e => e.usedIn.some(u => !u.path.startsWith('/'))), bad(e => e.usedIn.some(u => !u.path.startsWith('/'))))
check('since is DD.MM.YYYY', !bad(e => !/^\d{2}\.\d{2}\.\d{4}$/.test(e.since)), bad(e => !/^\d{2}\.\d{2}\.\d{4}$/.test(e.since)))
check('since is a real calendar date', !bad(e => {
  const [d, m, y] = e.since.split('.').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCDate() !== d || dt.getUTCMonth() !== m - 1
}))
check('category is known', !bad(e => !R.API_CATEGORIES.includes(e.category)))
check('transports / auth / direction have labels', !bad(e =>
  e.transports.length === 0 || e.transports.some(t => !R.TRANSPORT_LABEL[t]) || !R.AUTH_LABEL[e.auth] || !R.DIRECTION_LABEL[e.direction]))
check('purpose and cadence are filled', !bad(e => !e.purpose.trim() || !e.cadence.trim() || !e.connection.trim()))
check('sinceFrom file exists in the repo', !bad(e => !fs.existsSync(path.join(__dirname, '..', e.sinceFrom))), bad(e => !fs.existsSync(path.join(__dirname, '..', e.sinceFrom))))
check('edge functions exist in supabase/functions', !bad(e => (e.edgeFunctions ?? []).some(f => !fs.existsSync(path.join(__dirname, '..', 'supabase/functions', f)))),
  bad(e => (e.edgeFunctions ?? []).some(f => !fs.existsSync(path.join(__dirname, '..', 'supabase/functions', f)))))
check('secrets are names, never values', !bad(e => (e.secrets ?? []).some(s => !/^[A-Z][A-Z0-9_]+( \(.+\))?$/.test(s))), bad(e => (e.secrets ?? []).some(s => !/^[A-Z][A-Z0-9_]+( \(.+\))?$/.test(s))))
check('migration numbers are three digits', !bad(e => (e.migrations ?? []).some(m => !/^\d{3}$/.test(m))))
check('history-start entries carry the history-start date', !bad(e => e.sinceIsHistoryStart && e.since !== '04.06.2026'))

console.log('\nnotices the providers\' terms ask for')
{
  const tmdb = list.find(e => e.id === 'tmdb')
  // TMDB's API terms of use, "3. Attribution" (read 22.12.2026): the sentence as written, with one word from its own list.
  const words = ['website', 'program', 'service', 'application', 'product']
  check('TMDB\'s card carries the terms\' notice word for word, with one of the terms\' own words for the app',
    words.some(w => tmdb?.notice === `This ${w} uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.`), tmdb?.notice)
  check('…and asks for TMDB\'s logo beside it', tmdb?.noticeLogo === 'tmdb')
  const card = fs.readFileSync(path.join(__dirname, '..', 'src/features/settings/components/ApiCard.tsx'), 'utf8')
  const details = card.indexOf('function ApiDetails')
  check('the card shows a notice on the card itself, never only behind Details', card.indexOf('{api.notice && (') > 0 && card.indexOf('{api.notice && (') < details && !card.slice(details).includes('api.notice'))
  check('the logo is drawn from TMDB\'s own file, smaller than the text beside it and named for screen readers', /import tmdbLogo from '\.\.\/\.\.\/\.\.\/assets\/marks\/tmdb\.svg\?no-inline'/.test(card) && /api\.noticeLogo === 'tmdb' && <img src=\{tmdbLogo\} alt="TMDB"/.test(card) && /h-2\.5 w-auto/.test(card))
  const logo = fs.readFileSync(path.join(__dirname, '..', 'src/assets/marks/tmdb.svg'))
  // TMDB names its logo files by their SHA-256 (…/logos/v2/blue_short-8e7b30f7….svg on themoviedb.org/about/logos-attribution).
  check('the logo file is TMDB\'s "Primary short" logo, byte for byte (never redrawn or recoloured)', require('crypto').createHash('sha256').update(logo).digest('hex') === '8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c')
  check('…and holds no script or outside address', !/<script|\son[a-z]+=|href=|url\(\s*['"]?https?:/i.test(logo.toString('utf8')))
  check('a notice is plain text: one sentence, no markup or link', !bad(e => e.notice !== undefined && (!e.notice.trim() || /[<>]|https?:\/\//.test(e.notice) || e.notice.length > 200)))
}

console.log('\nsearch + filter')
check('empty query matches all', R.filterApis(list, [], '').length === list.length)
check('category filter narrows', R.filterApis(list, ['Games'], '').every(e => e.category === 'Games') && R.filterApis(list, ['Games'], '').length >= 4)
check('several categories union', R.filterApis(list, ['Games', 'Food'], '').length === R.filterApis(list, ['Games'], '').length + R.filterApis(list, ['Food'], '').length)
check('search by edge function', R.filterApis(list, [], 'phone-gateway').some(e => e.id === 'phone-gateway'))
check('search by secret name', R.filterApis(list, [], 'steam_api_key').some(e => e.id === 'steam-web'))
check('search is word-AND and case-insensitive', R.filterApis(list, [], 'GOOGLE tasks').some(e => e.id === 'google-tasks') && R.filterApis(list, [], 'zzz nothing').length === 0)
check('search folds accents', R.matchesQuery({ ...list[0], name: 'Türkçe', provider: '', purpose: '', connection: '', usedIn: [] }, 'turkce'))
check('category counts sum to the list', R.categoryCounts(list).reduce((n, c) => n + c.count, 0) === list.length)

console.log('\nsince vs git (needs the full history)')
{
  const { execFileSync } = require('child_process')
  const root = path.join(__dirname, '..')
  const gitDate = (file) => {
    try {
      const out = execFileSync('git', ['log', '--diff-filter=A', '--follow', '--format=%ad', '--date=short', '--', file], { cwd: root, encoding: 'utf8' }).trim().split('\n').pop()
      if (!/^\d{4}-\d{2}-\d{2}$/.test(out)) return null
      const [y, m, d] = out.split('-'); return `${d}.${m}.${y}`
    } catch { return null }
  }
  let shallow = true
  try { shallow = execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: root, encoding: 'utf8' }).trim() !== 'false' } catch { /* no git */ }
  // A shallow clone dates every file to its newest commit, so only full history counts.
  const dated = shallow ? [] : list.map(e => [e, gitDate(e.sinceFrom)]).filter(([, g]) => g)
  if (dated.length === 0) console.log('  (no full git history — skipped)')
  else {
    const off = dated.filter(([e, g]) => e.since !== g).map(([e, g]) => `${e.id}: ${e.since} ≠ ${g}`)
    check('since equals the first git commit of sinceFrom', off.length === 0, off.join('; '))
    const firstDay = execFileSync('git', ['log', '--reverse', '--format=%ad', '--date=short'], { cwd: root, encoding: 'utf8' }).split('\n')[0].split('-').reverse().join('.')
    const early = list.filter(e => e.since === firstDay && !e.sinceIsHistoryStart).map(e => e.id)
    const late = list.filter(e => e.sinceIsHistoryStart && e.since !== firstDay).map(e => e.id)
    check('"or earlier" exactly on the day the history starts', early.length === 0 && late.length === 0, [...early, ...late].join(', '))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
