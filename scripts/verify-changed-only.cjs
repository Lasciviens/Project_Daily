// The owner's words are never lost or written over (29.12.2026).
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
check('a price and its currency go together: 120 typed over a kept "100 NOK" never becomes 120 of another device\'s EUR', eq(changedOnly({ title: 'Shelf', price: 120, currency: 'NOK' }, { ...opened, currency: 'NOK' }, ['price', 'currency']), { price: 120, currency: 'NOK' })
  && eq(changedOnly({ title: 'Shelves', price: 100, currency: 'NOK' }, { ...opened, currency: 'NOK' }, ['price', 'currency']), { title: 'Shelves' }))
check('lists and objects are compared by what is in them', eq(changedOnly({ labels: ['b', 'a'] }, opened), { labels: ['b', 'a'] }))

for (const [name, file, snapshots] of [
  ['project and phase', 'src/features/projects/modals/ProjectEntityModals.tsx', 2],
  ['wish', 'src/features/wishes/components/WishSheet.tsx', 1],
  ['Shop errand', 'src/features/shop/components/ShopItemSheet.tsx', 1],
]) {
  const s = src(file)
  check(`${name}: compared with the row as the window opened, never the live one`, (s.match(/const \[opened\] = useState\(/g) ?? []).length === snapshots && (s.match(/changedOnly\([\s\S]*?, opened[,)]/g) ?? []).length === snapshots)
}

// A box that saves itself, whose save failed as its popup closed (shared/utils/unsavedText).
const U = require('../src/shared/utils/unsavedText')
U.noteSaved('film', false, 'typed words', 'old note')
check('a failed save keeps the words for the next time the box opens', U.unsavedText('film', 'old note') === 'typed words' && U.unsavedText('other', '') === null)
check('…something newer stored since wins, and then they are gone', U.unsavedText('film', 'newer note') === null && U.unsavedText('film', 'old note') === null)
U.noteSaved('game', false, 'a', ''); U.noteSaved('game', true, 'a', '')
check('a save that succeeds lets them go', U.unsavedText('game', '') === null)
U.noteSaved('film', false, 'typed words', 'old note'); U.noteSaved('film', true, '', '')
check('the old words put back by hand: the kept ones go too, never saved later on their own', U.unsavedText('film', 'old note') === null
  && /if \(next === stored\.trim\(\)\) \{ noteSaved\(id, true, '', ''\); return \}/.test(src('src/features/media/components/TitleNote.tsx')) && /if \(next === saved\.trim\(\)\) \{ noteSaved\(game\.id, true, '', ''\); return \}/.test(src('src/features/games/popup/GameNotes.tsx')))
U.noteSaved('film', false, 'private', ''); U.forgetUnsavedText()
check('signing out empties it', U.unsavedText('film', '') === null && /forgetUnsavedText\(\)/.test(src('src/security/accountState.ts')))
check('Media\'s and Games\' own notes use it', ['src/features/media/components/TitleNote.tsx', 'src/features/games/popup/GameNotes.tsx'].every(f => /useState\(\(\) => unsavedText\(/.test(src(f)) && /noteSaved\(/.test(src(f))))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
