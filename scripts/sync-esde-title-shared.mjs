#!/usr/bin/env node
// Copies the title rule and the "which game gets this file" plan (src/features/games/api/esdeTitleMatch.ts, between
// its `// <esde-title-match>` markers) into the esde-sync edge function, between the same markers — the
// sync-brief-shared.mjs pattern. The Duplicates list and the handheld sync decide "the same game" by ONE rule, written
// and verified once in src/ (scripts/verify-esde-title-match.cjs, which also runs the function's copy).
//
//   node scripts/sync-esde-title-shared.mjs          # rewrite the region
//   node scripts/sync-esde-title-shared.mjs --check  # exit 1 if stale

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = 'src/features/games/api/esdeTitleMatch.ts'
const TARGET = 'supabase/functions/esde-sync/index.ts'
const OPEN = '// <esde-title-match>'
const CLOSE = '// </esde-title-match>'

const between = (text, file) => {
  const a = text.search(/^\/\/ <esde-title-match>$/m)
  const b = text.search(/^\/\/ <\/esde-title-match>$/m)
  if (a < 0 || b < 0 || b < a) { console.error(`${file}: markers not found`); process.exit(2) }
  return [a, b]
}

const src = readFileSync(join(root, SOURCE), 'utf8')
if (/^import\s/m.test(src)) { console.error(`${SOURCE} must stay import-free to be copied`); process.exit(2) }
const [sa, sb] = between(src, SOURCE)
const body = src.slice(sa + OPEN.length, sb).split('\n')
  .map(line => line.replace(/^export (?=(async |function |const |type |interface |let ))/, ''))
  .join('\n').trim()

const block = [
  OPEN,
  `// GENERATED from ${SOURCE} by scripts/sync-esde-title-shared.mjs.`,
  '// Do not edit here — edit the source and re-run the script.',
  body,
  CLOSE,
].join('\n')

const path = join(root, TARGET)
const text = readFileSync(path, 'utf8')
const [a, b] = between(text, TARGET)
const next = text.slice(0, a) + block + text.slice(b + CLOSE.length)
if (next === text) { console.log('already in sync'); process.exit(0) }
if (process.argv.includes('--check')) { console.error(`${TARGET}: the <esde-title-match> region is stale — run node scripts/sync-esde-title-shared.mjs`); process.exit(1) }
writeFileSync(path, next)
console.log(`${TARGET}: updated`)
