// What an edit window sends: only what was changed in it, so a window opened on an hours-old kept copy never writes that copy
// over what another device wrote since (29.12.2026). src/shared/utils/changedOnly.ts against made-up rows, and its callers.
const fs = require('fs')
const path = require('path')
require('sucrase/register')
const { changedOnly } = require('../src/shared/utils/changedOnly')

let passed = 0, failed = 0
const check = (name, ok, got) => { if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.error(`  ✗ ${name}${got === undefined ? '' : ` — ${JSON.stringify(got)}`}`) } }
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')

const opened = { id: '1', title: 'Shelf', notes: null, priority: 'low', labels: ['a', 'b'], price: 100, untouched: 'x' }
check('only the changed fields go', eq(changedOnly({ title: 'Shelf', notes: 'Oak', priority: 'low' }, opened), { notes: 'Oak' }))
check('nothing changed: nothing goes', eq(changedOnly({ title: 'Shelf', notes: null, labels: ['a', 'b'], price: 100 }, opened), {}))
check('a cleared field goes as null; a missing one and null are the same', eq(changedOnly({ price: null, notes: undefined, link: null }, opened), { price: null }))
check('lists and objects are compared by what is in them', eq(changedOnly({ labels: ['b', 'a'] }, opened), { labels: ['b', 'a'] }))

for (const [name, file, snapshots] of [
  ['project and phase', 'src/features/projects/modals/ProjectEntityModals.tsx', 2],
  ['wish', 'src/features/wishes/components/WishSheet.tsx', 1],
  ['Shop errand', 'src/features/shop/components/ShopItemSheet.tsx', 1],
]) {
  const s = src(file)
  check(`${name}: compared with the row as the window opened, never the live one`, (s.match(/const \[opened\] = useState\(/g) ?? []).length === snapshots && (s.match(/changedOnly\([\s\S]*?, opened\)/g) ?? []).length === snapshots)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
