#!/usr/bin/env node
/*
 * Verification — dropdowns, app-wide (owner, 28.11.2026: "İ loved the dropdown from "Show"/"Movie" selecting... I
 * almodt want everything to use that type dropdown.." — "Also make sure it is on design md so this is our default from
 * now on"; THEME §8 → Dropdowns, .claude/rules/ui.md → Dropdowns). Every dropdown or choice list in new or changed UI
 * is the shared field list: FieldOptions for a search, FieldSelect for plain choices. This script holds the rule to
 * what exists today: a raw ComboboxOptions / ListboxOptions or a native <select> only in today's files (THEME's
 * migration backlog) — a new file with one fails; a file that moves comes off its list. The item screen itself has no
 * raw list at all (verify-item-screen §13).
 * Run: node scripts/verify-dropdowns.cjs
 */
const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')

const root = path.join(__dirname, '..')
let passed = 0, failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`) }
}
const filesWith = re => execSync(`grep -rlE '${re}' src --include=*.tsx || true`, { cwd: root }).toString().trim().split('\n').filter(Boolean).sort()

/** The shared field list itself. */
const SHARED = ['src/shared/components/FieldOptions.tsx', 'src/shared/components/FieldSelect.tsx']

/** Today's raw Headless UI choice lists (THEME §8's backlog). */
const RAW_LISTS = [
  'src/features/devRequests/components/PropertyPills.tsx',
  'src/features/home/components/CurrencyConverter.tsx',
  'src/features/home/components/ruter/StopSearchInput.tsx', 'src/features/recipes/components/AssignMealModal.tsx',
  'src/features/recipes/components/RecipeModalFoodLink.tsx',
  'src/features/recipes/components/foodLogKit.tsx', 'src/features/supplements/components/WhatField.tsx',
  'src/features/training/components/ExerciseProgressChart.tsx', 'src/features/training/components/RelativeStrengthChart.tsx',
  'src/features/training/components/RoutineFormParts.tsx', 'src/shared/components/CommandPalette.tsx',
]

/** `Select`, which every plain list is since 25.12.2026: the browser's own only until its list's code is there. */
const SELECT = 'src/shared/components/Select.tsx'

/** The native selects left. plan-modal/fields.tsx's ChipSelect serves the sheets outside the item screen (the supplements'
 *  schedule, Food's amount rows): the select lies unseen over a chip. */
const NATIVE_SELECTS = [
  SELECT,
  'src/shared/components/plan-modal/fields.tsx',
]

const lists = filesWith('<(ComboboxOptions|ListboxOptions)\\b')
const newLists = lists.filter(f => !RAW_LISTS.includes(f) && !SHARED.includes(f))
check('no new raw ComboboxOptions / ListboxOptions (new code uses FieldOptions / FieldSelect)', newLists.length === 0, newLists.join(', '))
const goneLists = RAW_LISTS.filter(f => !lists.includes(f))
check('…a file that moved to the field list comes off the backlog (here and in THEME)', goneLists.length === 0, goneLists.join(', '))

const selects = filesWith('<select\\b')
const newSelects = selects.filter(f => !NATIVE_SELECTS.includes(f))
check('no new native <select> (new code uses Select or FieldSelect)', newSelects.length === 0, newSelects.join(', '))
const goneSelects = NATIVE_SELECTS.filter(f => !selects.includes(f))
check('…a file whose selects moved comes off the list', goneSelects.length === 0, goneSelects.join(', '))

const own = fs.readFileSync(path.join(root, SELECT), 'utf8'), menu = fs.readFileSync(path.join(root, 'src/shared/components/SelectMenu.tsx'), 'utf8')
check('Select opens the shared field list; without its code (offline) it stays the browser\'s own, never a reload card',
  /<FieldSelectList button=\{button\}/.test(menu) && /return ready \? <SELECT_PART \{\.\.\.props\} \/> : <select ref=\{own\} \{\.\.\.props\} \/>/.test(own) && /setReady\(SELECT_PART\.isLoaded\(\)\)/.test(own) && !/Suspense/.test(own))
check('…its name comes from its label without the button\'s own words, and carries the choice', /querySelectorAll\('button, input, select'\)\.forEach\(el => el\.remove\(\)\)/.test(menu) && /aria-label=\{name \? `\$\{name\}: \$\{shown\?\.label \?\? ''\}`/.test(menu))

check('…as wide as its longest choice, dimmed when it is off, and one in use is never swapped under the finger', /className="invisible h-0 overflow-hidden whitespace-nowrap">\{longest\}/.test(menu)
  && /\.select-button:disabled \{ opacity: 0\.6;/.test(fs.readFileSync(path.join(root, 'src/index.css'), 'utf8')) && /document\.activeElement === own\.current\) own\.current\.addEventListener\('blur', swap, \{ once: true \}\)/.test(own))
const field = fs.readFileSync(path.join(root, 'src/shared/components/FieldSelect.tsx'), 'utf8')
check('Back closes an open list in a popup, not the popup', /useHistoryDismiss\(inPopup, \(\) => \{ list\.current\?\.dispatchEvent\(new KeyboardEvent\('keydown', \{ key: 'Escape'/.test(field))
const rowMenu = fs.readFileSync(path.join(root, 'src/shared/ui/RowMenu.tsx'), 'utf8'), bell = fs.readFileSync(path.join(root, 'src/features/notifications/components/NotificationBell.tsx'), 'utf8')
check('Back closes an open ⋯ (every one: MoreButton) and the bell\'s list, never the page under them', /useHistoryDismiss\(open, \(\) => \{ if \(list\) document\.getElementById\(list\)\?\.dispatchEvent/.test(rowMenu) && /rest\['aria-expanded'\]\) === 'true'/.test(rowMenu) && /useHistoryDismiss\(true, close\)/.test(bell))
const TYPING = ['src/shared/list/shortcutKeys.ts', 'src/features/media/components/TitleHero.tsx', 'src/features/games/popup/GamePopup.tsx', 'src/features/shop/components/record/RecordBody.tsx']
check('what looks for a drop-down (keys, the first field of a fact) knows the glass one too', TYPING.every(f => /select-button/.test(fs.readFileSync(path.join(root, f), 'utf8'))))

const theme = fs.readFileSync(path.join(root, 'docs/design/THEME.md'), 'utf8')
const ui = fs.readFileSync(path.join(root, '.claude/rules/ui.md'), 'utf8')
check('THEME makes it the default, quoting the owner, and names every raw list of the backlog',
  theme.includes('Also make sure it is on design md so this is our default from now on') && theme.includes('I almodt want everything to use that type dropdown')
  && RAW_LISTS.every(f => theme.includes(path.basename(f, '.tsx'))), RAW_LISTS.filter(f => !theme.includes(path.basename(f, '.tsx'))).join(', '))
check('…ui.md carries the rule, and says this script checks it', /FieldSelect/.test(ui) && /verify-dropdowns/.test(ui))

{
  // A search's list measures its room (and may scroll the screen up to its field) only while it is open: a closed one that did
  // opened every item with a time scrolled down to its labels (26.12.2026).
  const src = fs.readFileSync(path.join(root, SHARED[0]), 'utf8'), list = src.slice(src.indexOf('export function FieldOptions'))
  check('a closed search list never moves the screen', /<ComboboxOptions[\s\S]*?>\s*<Room field=\{field\} gap=\{gap\} onRoom=\{setRoom\} \/>/.test(list) && !/useOptionsRoom\(/.test(list) && (src.match(/useOptionsRoom\(/g) ?? []).length === 1)
}

console.log(`\nverify-dropdowns: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
