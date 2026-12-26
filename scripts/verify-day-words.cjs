#!/usr/bin/env node
/* Verification — how many days, in the same words on every page (shared/utils/dayWords; THEME §11).
 * Run: node scripts/verify-day-words.cjs */
require('sucrase/register')
const { daysAgo, inDays, dayName, upperFirst } = require('../src/shared/utils/dayWords')
let passed = 0, failed = 0
const eq = (got, want, name) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name} — ${JSON.stringify(got)}, not ${JSON.stringify(want)}`) } }

eq([-1, 0, 1, 2, 59].map(daysAgo), ['today', 'today', 'yesterday', '2 days ago', '59 days ago'], 'days, as long as a day matters')
eq([60, 91, 365, 729].map(daysAgo), ['2 months ago', '3 months ago', '12 months ago', '24 months ago'], 'from two months on, months: never "1 months"')
eq([730, 1100].map(daysAgo), ['2 years ago', '3 years ago'], 'from two years on, years')
eq([-3, 0, 1, 2, 30].map(inDays), ['today', 'today', 'tomorrow', 'in 2 days', 'in 30 days'], 'ahead')
eq([upperFirst(inDays(4)), upperFirst(daysAgo(1)), upperFirst('')], ['In 4 days', 'Yesterday', ''], 'at the start of a line')
const today = '2026-10-19'
eq([today, '2026-10-20', '2026-10-18', '2026-10-21'].map(d => dayName(d, today)), ['Today', 'Tomorrow', 'Yesterday', 'Wed 21.10.2026'], 'a day by name, else its weekday and date')
eq([dayName('2027-01-01', '2026-12-31'), dayName('2026-10-25', '2026-10-26'), dayName('2026-03-29', '2026-03-28')], ['Tomorrow', 'Yesterday', 'Tomorrow'], 'over the year and the clock change')

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
