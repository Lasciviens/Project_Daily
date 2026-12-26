#!/usr/bin/env node
/* Verification — a number with − and + (shared/ui/Stepper): a typed number is kept as typed or refused, never swapped for
 * another one in silence (review of the one-look PR, 26.12.2026). Run: node scripts/verify-stepper.cjs */
require('sucrase/register')
const fs = require('fs'), path = require('path'), root = path.join(__dirname, '..')
const { readTyped, stepTo } = require('../src/shared/ui/stepperRules')
let passed = 0, failed = 0
const eq = (got, want, name) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name} — ${JSON.stringify(got)}, not ${JSON.stringify(want)}`) } }
const whole = { min: 0, max: 9999, decimals: 0 }, times = { min: 1, max: 999, decimals: 0 }, food = { min: 0, max: 9999, decimals: 2 }

console.log('What is typed')
eq(readTyped('2300', whole), { is: 'number', value: 2300 }, 'a whole number')
eq([readTyped('72,5', whole), readTyped('72.4', whole)], [{ is: 'number', value: 73 }, { is: 'number', value: 72 }], 'a decimal in a whole field is rounded, never read as 725')
eq([readTyped('1,5', food), readTyped('0.25', food)], [{ is: 'number', value: 1.5 }, { is: 'number', value: 0.25 }], 'comma and point are the same')
eq([readTyped('', food), readTyped(' ', food), readTyped(',', food)], [{ is: 'empty' }, { is: 'empty' }, { is: 'empty' }], 'nothing yet')
eq([readTyped('0', times), readTyped('1000', times)], [{ is: 'off', value: 0 }, { is: 'off', value: 1000 }], 'outside the range it is refused with its own value, not turned into 1 or 999')
eq(readTyped('1,2,3', food), { is: 'empty' }, 'two commas are no number')

console.log('\n− and +')
eq([stepTo(-5, whole), stepTo(1005, times), stepTo(0.1 + 0.2, food)], [0, 999, 0.3], 'stay in the range, without 0.30000000000000004')

console.log('\nWhere it is used')
const code = f => fs.readFileSync(path.join(root, f), 'utf8')
const has = (name, ok) => eq(!!ok, true, name)
has('End Repeat gets the typed number as it is and says why it can\'t be (0 or 1000 times)', /<Stepper inRow raw label="Times" invalid=\{!!problem\}/.test(code('src/shared/components/plan-modal/EndRepeatRows.tsx')) && /count: n \?\? 0/.test(code('src/shared/components/plan-modal/EndRepeatRows.tsx')))
has('an emptied calorie, protein or water target is 0, as before', (code('src/features/daily/components/DayTargetsEditor.tsx').match(/<Stepper emptyIs=\{0\} label="(Calorie|Protein|Water) target"/g) ?? []).length === 3)
has('a number is shown with a point, as everywhere else', !/replace\('\.', ','\)/.test(code('src/shared/ui/Stepper.tsx')))
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
