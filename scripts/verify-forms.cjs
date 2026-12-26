#!/usr/bin/env node
/* Verification — which key saves a form (shared/modals/submitKey). Run: node scripts/verify-forms.cjs */
require('sucrase/register')
const { isSubmitKey } = require('../src/shared/modals/submitKey')
let passed = 0, failed = 0
const eq = (got, want, name) => { if (got === want) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name} — ${got}, not ${want}`) } }
const press = (o = {}) => ({ key: 'Enter', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, isComposing: false, repeat: false, ...o })
const input = (o = {}) => ({ tag: 'INPUT', type: 'text', own: false, ...o }), area = { tag: 'TEXTAREA', type: '', own: false }

eq(isSubmitKey(press(), input()), true, 'Enter in a one-line field saves')
eq(['', 'number', 'url', 'email', 'search'].every(type => isSubmitKey(press(), input({ type }))), true, '…of every typing kind')
eq(isSubmitKey(press(), area), false, 'Enter in a multi-line field makes a new line')
eq(isSubmitKey(press({ ctrlKey: true }), area) && isSubmitKey(press({ metaKey: true }), area), true, 'Ctrl+Enter and Cmd+Enter save there')
eq(isSubmitKey(press(), input({ own: true })), false, 'an open list or an "add a line" field keeps its own Enter')
eq(isSubmitKey(press({ ctrlKey: true }), input({ own: true })), true, '…Ctrl+Enter still saves')
eq(['checkbox', 'radio', 'file', 'range', 'date'].some(type => isSubmitKey(press(), input({ type }))), false, 'never from a tick box, a file or a slider')
eq(isSubmitKey(press(), { tag: 'BUTTON', type: '', own: false }), false, 'Enter on a button presses the button')
eq(isSubmitKey(press({ isComposing: true }), input()) || isSubmitKey(press({ repeat: true }), input()) || isSubmitKey(press({ defaultPrevented: true }), input()), false, 'not while a letter is composed, held down, or handled already')
eq(isSubmitKey(press({ key: 'a' }), input()) || isSubmitKey(press({ shiftKey: true }), input()), false, 'no other key')

// A form open while its thing changes under it (a book's "Find", 26.12.2026).
{
  const { followBook } = require('../src/features/books/components/bookDetails.ts')
  const base = { title: 'Fjord', publisher: '', isbn: '', notes: '', subjects: ['sea'] }, found = { ...base, publisher: 'Fjord Press', isbn: '978', subjects: ['sea', 'boats'] }
  const typed = { ...base, notes: 'Mine', publisher: 'My own words' }
  eq(JSON.stringify(followBook(base, base, found)), JSON.stringify(found), 'untouched fields take what was found')
  eq(JSON.stringify(followBook(typed, base, found)), JSON.stringify({ ...found, notes: 'Mine', publisher: 'My own words' }), '…a typed one stays as typed')
}
{
  const fs = require('fs'), path = require('path'), src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
  eq(/querySelector<HTMLElement>\('\[data-autofocus\]'\)\?\.focus/.test(src('src/shared/modals/ModalShell.tsx')), true, 'the shared popup puts the cursor in the marked field, on touch too')
  const marked = ['projects/modals/ProjectEntityModals', 'projects/modals/ProjectEntryEntityModal', 'training/components/CreateExerciseModal', 'training/components/LogHevyWorkoutModal', 'training/components/CreateRoutineFolderModal', 'training/components/RoutineModals',
    'recipes/components/RecipeBuilder', 'recipes/components/RecipeModal', 'recipes/components/QuickGuessEditor', 'media/components/NewListDialog', 'media/components/CinemaVisitSheet', 'health/components/body/MeasurementFieldGrid', 'shop/components/stores/DealDaysList',
    'shop/components/ShopItemForm', 'supplements/components/WhatField', 'settings/components/SubscriptionSheet', 'games/components/AddGameModal']
  eq(marked.filter(f => !/data-autofocus/.test(src(`src/features/${f}.tsx`))).join(), '', 'every new form marks its first field')
  eq(/data-autofocus/.test(src('src/features/recipes/components/FoodSearchField.tsx')), false, '…the food logger does not: a keyboard would cover its pictures')
}

// One tap, one save (26.12.2026: two quick taps on a slow phone made two games).
{
  const fs = require('fs'), path = require('path'), src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
  const { countsAsTap, ONE_TAP_MS } = require('../src/shared/ui/oneTap.ts')
  eq([countsAsTap(null, 5), countsAsTap(1000, 1040), countsAsTap(1000, 1000 + ONE_TAP_MS - 1), countsAsTap(1000, 1000 + ONE_TAP_MS)].join(), 'true,false,false,true', 'the second of two hurried taps doesn\'t count, one after a moment does')
  const button = src('src/shared/ui/Button.tsx')
  eq(/const click = loading === undefined \? onClick : [\s\S]{0,80}if \(counts\(\)\) onClick\?\.\(e\); else e\.preventDefault\(\)/.test(button) && /onClick=\{click\}/.test(button), true, 'every button with work to show takes one tap at a time; any other counts each')
  eq(/if \(counts\(\)\) onSubmit\(\)/.test(src('src/shared/modals/ModalShell.tsx')), true, '…and so does Enter in a popup')
}
// A tap whose answer stands elsewhere brings it into sight; a button that can't work says why.
{
  const fs = require('fs'), path = require('path'), src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
  const stats = src('src/features/media/components/stats/MediaStatsView.tsx'), google = src('src/features/developer/components/ConnectionsTab.tsx')
  eq((stats.match(/setDrill\(/g) ?? []).length === 2 && /titles\.current\?\.scrollIntoView/.test(stats), true, 'Media → Stats: every tile and bar goes through show(), which brings the titles into sight')
  eq(/onClick=\{connect\}/.test(google) && /setError\(loaded \? null : /.test(google), true, 'Connect Google says so when Google\'s sign-in didn\'t load')
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
