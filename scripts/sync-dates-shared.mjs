#!/usr/bin/env node
// Copies the pure day rules into the edge functions that say them (Deno can't import from src/), between the
// `// <dates-shared>` and `// </dates-shared>` markers — the sync-brief-shared.mjs pattern:
//   · Norway's public holidays (src/features/shop/norwayHolidays.ts) → push-send (the morning push's line) and phone-gateway
//     (the phone's brief);
//   · the important dates' rules (src/features/dates/dateRules.ts) → phone-gateway.
// Each file becomes one constant (`norwayHolidays`, `dateRules`), so its names never meet the function's own.
//
//   node scripts/sync-dates-shared.mjs          # rewrite the regions
//   node scripts/sync-dates-shared.mjs --check  # exit 1 if stale

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const HOLIDAYS = { source: 'src/features/shop/norwayHolidays.ts', name: 'norwayHolidays', gives: ['holidayLine'] }
const DATES = { source: 'src/features/dates/dateRules.ts', name: 'dateRules', gives: ['dateLine', 'datesOn'] }
const TARGETS = {
  'supabase/functions/push-send/index.ts': [HOLIDAYS],
  'supabase/functions/phone-gateway/index.ts': [HOLIDAYS, DATES],
}
const OPEN = '// <dates-shared>'
const CLOSE = '// </dates-shared>'

function part({ source, name, gives }) {
  const src = readFileSync(join(root, source), 'utf8')
  if (/^import\s/m.test(src)) { console.error(`${source} must stay import-free to be copied`); process.exit(2) }
  const body = src.split('\n').map(l => l.replace(/^export (?=(function |const |type |interface ))/, '')).join('\n').trim()
  for (const g of gives) if (!new RegExp(`^(function|const) ${g}\\b`, 'm').test(body)) { console.error(`${source}: no ${g}`); process.exit(2) }
  return [`// ${source}`, `const ${name} = (() => {`, ...body.split('\n').map(l => (l ? `  ${l}` : l)), `  return { ${gives.join(', ')} }`, '})()'].join('\n')
}

const check = process.argv.includes('--check')
let stale = false
for (const [target, parts] of Object.entries(TARGETS)) {
  const block = [
    OPEN,
    `// GENERATED from ${parts.map(p => p.source).join(' and ')} by scripts/sync-dates-shared.mjs.`,
    '// Do not edit here — edit the source and re-run the script.',
    '/* eslint-disable @typescript-eslint/no-unused-vars -- the function uses only part of these modules (linted in src/) */',
    ...parts.map(part),
    '/* eslint-enable @typescript-eslint/no-unused-vars */',
    CLOSE,
  ].join('\n')
  const path = join(root, target)
  const text = readFileSync(path, 'utf8')
  const a = text.search(/^\/\/ <dates-shared>$/m)
  const b = text.search(/^\/\/ <\/dates-shared>$/m)
  if (a < 0 || b < a) { console.error(`${target}: markers not found`); process.exit(2) }
  const next = text.slice(0, a) + block + text.slice(b + CLOSE.length)
  if (next === text) continue
  if (check) { stale = true; console.error(`${target}: shared region is stale — run node scripts/sync-dates-shared.mjs`) }
  else { writeFileSync(path, next); console.log(`${target}: updated`) }
}
if (stale) process.exit(1)
console.log('dates-shared: in sync')
