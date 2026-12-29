// The open tab of Personal and Food is in the address (owner, 26.12.2026, answering whether these two should stay on the open tab
// too: "Yes, stay there"), so a reload and Back land on it; the first tab leaves none, and the plain address stays plain.
//   node scripts/verify-open-tab.cjs
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const assert = require('assert')
const { tabAddress } = require('../src/shared/utils/tabAddress.ts')
const { readsPageOf } = require('../src/app/startReadsRules.ts')

let n = 0
const check = (name, ok, detail = '') => { assert.ok(ok, detail ? `${name} — ${detail}` : name); n++ }
const code = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const TODAY = '2026-12-26'
const personal = (now, tab, day = TODAY) => tabAddress(new URLSearchParams(now), 'view', tab, day, TODAY).toString()
const food = (now, tab, day = TODAY) => tabAddress(new URLSearchParams(now), 'tab', tab, day, TODAY, 'food').toString()
for (const [name, got, want] of [
  ['a tab is written', personal('', 'tasks'), 'view=tasks'],
  ['another one takes its place', personal('view=tasks', 'month'), 'view=month'],
  ['the first one leaves the address plain', personal('view=month', null), ''],
  ['a day picked by hand is not written', personal('', 'diary', '2026-12-20'), 'view=diary'],
  ['a linked day stays while it is the day shown', personal('date=2026-12-20&view=diary', 'month', '2026-12-20'), 'date=2026-12-20&view=month'],
  ['…and goes once another day is shown', personal('date=2026-12-20&view=diary', 'month', '2026-12-21'), 'view=month'],
  ['Today drops a linked day', personal('date=2026-12-20&view=diary', null, TODAY), ''],
  ['a link to today is not kept: tomorrow it would be yesterday', personal('date=2026-12-26', 'tasks'), 'view=tasks'],
  ['Food: a tab is written', food('', 'library'), 'tab=library'],
  ['Food: Today leaves the address plain', food('tab=library', null), ''],
  ['Food: a tapped tab ends "open this food"', food('food=abc', null), ''],
  ['Food: …also on the way to another tab', food('food=abc', 'plan'), 'tab=plan'],
  ['Food: a linked day stays while it is shown', food('date=2026-12-20', 'plan', '2026-12-20'), 'date=2026-12-20&tab=plan'],
]) check(`${name}: "${want}"`, got === want, got)
const before = new URLSearchParams('view=tasks')
tabAddress(before, 'view', null, TODAY, TODAY)
check('the router\'s own address is left as it is', before.toString() === 'view=tasks')

// The first tab's address starts the page's first reads (openedPageReads.ts); another tab's doesn't.
check('the plain addresses start their page\'s reads, a tab\'s none', readsPageOf(`#/daily?${personal('view=tasks', null)}`.replace(/\?$/, '')) === 'daily' && readsPageOf(`#/recipes?${food('tab=plan', null)}`.replace(/\?$/, '')) === 'recipes'
  && readsPageOf('#/daily?view=tasks') === null && readsPageOf('#/recipes?tab=plan') === null)

const daily = code('src/features/daily/pages/DailyPage.tsx'), recipes = code('src/features/recipes/pages/RecipesPage.tsx')
check('Personal\'s view is read from the address and written in place of the last one, with its day in one step', /const mode = modeFromLink\(searchParams\.get\('view'\)\)/.test(daily)
  && /startTransition\(\(\) => \{\s*setViewDate\(date\)\s*setSeen\(to\.toString\(\)\)\s*setSearchParams\(to, \{ replace: true \}\)/.test(daily))
check('Food\'s tab too; ?food= alone opens Foods, a dose link its day on Today', /const tab = tabOf\(params\)/.test(recipes) && /params\.get\('food'\) \? 'ingredients' : 'today'/.test(recipes)
  && /setParams\(tabAddress\(params, 'tab', next === 'today' \? null : next, foodDate, today, 'food'\), \{ replace: true \}\)/.test(recipes) && /useDoseLink\(setFoodDate\)/.test(recipes) && !/useState<Tab>/.test(recipes))
check('a linked day leaves Food\'s address with the first step to another one, so a reload never logs to it again', (recipes.match(/pickDay\(/g) ?? []).length === 3 && /onPick=\{pickDay\}/.test(recipes) && /if \(params\.get\('date'\)\) setParams\(tabAddress\(params, 'tab', tab === 'today' \? null : tab, day, today\), \{ replace: true \}\)/.test(recipes))
check('the bar opens the plain addresses', /id: 'daily'[^}]*path: '\/daily'/.test(code('src/app/navigation.ts')) && /id: 'food'[^}]*path: '\/recipes'/.test(code('src/app/navigation.ts')))

console.log(`verify-open-tab: ${n} checks passed`)
