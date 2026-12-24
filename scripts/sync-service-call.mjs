#!/usr/bin/env node
// Copies the one helper for a call to an outside service (src/shared/net/serviceCall.ts, import-free) into every edge
// function that calls one, between the `// <service-call>` and `// </service-call>` markers — the
// sync-brief-shared.mjs pattern: a function carries no shared import, so the helper is written and verified once in
// src/ and reaches the functions only through this script. Which functions: every supabase/functions/*/index.ts that
// has the markers (scripts/verify-service-limits.cjs fails on a call that goes around the helper).
//
//   node scripts/sync-service-call.mjs          # rewrite the regions
//   node scripts/sync-service-call.mjs --check  # exit 1 if one is stale

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = 'src/shared/net/serviceCall.ts'
const OPEN = '// <service-call>'
const CLOSE = '// </service-call>'

const src = readFileSync(join(root, SOURCE), 'utf8')
if (/^import\s/m.test(src)) { console.error(`${SOURCE} must stay import-free to be copied`); process.exit(2) }
const code = src.split('\n')
  .map(line => line.replace(/^export (?=(async |function |const |type |interface |class ))/, ''))
  .join('\n')
  .trim()

const block = [
  OPEN,
  `// GENERATED from ${SOURCE} by scripts/sync-service-call.mjs.`,
  '// Do not edit here — edit the source and re-run the script.',
  '/* eslint-disable @typescript-eslint/no-unused-vars -- a function uses only part of this module (linted in src/) */',
  '',
  code,
  '',
  '/* eslint-enable @typescript-eslint/no-unused-vars */',
  CLOSE,
].join('\n')

const check = process.argv.includes('--check')
let targets = 0, stale = 0
for (const name of readdirSync(join(root, 'supabase/functions')).sort()) {
  const path = join(root, 'supabase/functions', name, 'index.ts')
  if (!existsSync(path)) continue
  const text = readFileSync(path, 'utf8')
  // Whole-line markers only, so a mention of the region in a comment never matches.
  const a = text.search(/^\/\/ <service-call>$/m)
  const b = text.search(/^\/\/ <\/service-call>$/m)
  if (a < 0 && b < 0) continue
  if (a < 0 || b < a) { console.error(`${name}: one of the service-call markers is missing`); process.exit(2) }
  targets++
  const next = text.slice(0, a) + block + text.slice(b + CLOSE.length)
  if (next === text) continue
  stale++
  if (check) console.error(`${name}: the service-call region is stale — run node scripts/sync-service-call.mjs`)
  else { writeFileSync(path, next); console.log(`${name}: updated`) }
}
if (!targets) { console.error('no function has the service-call markers'); process.exit(2) }
console.log(stale ? `${stale} of ${targets} functions ${check ? 'stale' : 'updated'}` : `already in sync (${targets} functions)`)
if (check && stale) process.exit(1)
