#!/usr/bin/env node
/* Verification — one look per job (owner, 26.12.2026: "same thing with different visuals they should look identical in order to
 * have consistency all around the app", "Look for more and fix them all"; THEME §5). Static: a job that has a shared component
 * is not drawn a second time by hand. A look of its own stands in `own` below, with the reason. Run: node scripts/verify-one-look.mjs */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const walk = d => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx$/.test(e.name) ? [`${d}/${e.name}`] : []))
const files = walk('src').map(f => [f, fs.readFileSync(path.join(root, f), 'utf8').replace(/\{?\/\*[\s\S]*?\*\/\}?/g, '').replace(/(^|\s)\/\/.*$/gm, '$1')])
let passed = 0, failed = 0

/** `re` stands only in the job's own component and in `own` (file → why). An `own` that no longer needs its place fails too. */
function job(name, re, home, own = {}) {
  const at = files.filter(([, s]) => re.test(s)).map(([f]) => f)
  const extra = at.filter(f => !home.includes(f) && !(f in own)), stale = Object.keys(own).filter(f => !at.includes(f))
  if (extra.length + stale.length === 0) { passed++; console.log(`  ✓ ${name}`); return }
  failed++
  console.log(`  ✗ ${name}`)
  for (const f of extra) console.log(`      by hand: ${f}`)
  for (const f of stale) console.log(`      named here, but it no longer has its own look: ${f}`)
}
const UI = 'src/shared/ui/', C = 'src/shared/components/'

console.log('One look per job')
job('opens and closes in place: FoldArrow, never a › that turns', /-?rotate-90/, [`${UI}FoldArrow.tsx`], {
  [`${C}plan-modal/ItemRows.tsx`]: 'a settings-style row whose editor opens under it (THEME §8)',
  'src/features/settings/components/CalendarTab.tsx': 'the same kind of row',
  [`${C}DateCalendar.tsx`]: 'the month\'s ›, from the owner\'s own picture of the date picker',
})
job('…never the browser\'s own <details>', /<details\b/, [])
job('how far something is: ProgressBar', /role="progressbar"/, [`${UI}ProgressBar.tsx`])
job('the ⋯: RowMenu or MoreButton', /\bMoreHorizontal\b/, [`${UI}RowMenu.tsx`])
job('ask for the newest: RefreshButton', /RefreshCw[^/]*animate-spin/, [`${UI}RefreshButton.tsx`])
job('search over a list: ListSearch', /<Search\b[^>]*\babsolute\b/, [`${C}ListBar.tsx`])
job('filters: FiltersButton', /<SlidersHorizontal\b/, [`${C}ListBar.tsx`])
job('the order of a list: SortPick', /<ArrowDownUp\b|<ArrowUpDown\b/, [`${C}ListBar.tsx`])
job('edit: Pencil', /\b(PencilLine|SquarePen|Edit2|Edit3|FilePen)\b/, [])
job('Save, Cancel, Delete: FormFooter, never stacked bars', /flex-col-reverse/, [])
job('your rating: StarRating', />★<|text-2xl text-star/, [`${C}StarRating.tsx`])
job('a number with − and +: Stepper', /<Minus\b/, [`${UI}Stepper.tsx`])
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
