#!/usr/bin/env node
// Copies the pure calendar modules the app's Apple Calendar events are built
// from into the icloud-calendar edge function, between the `// <icloud-shared>`
// and `// </icloud-shared>` markers — the sync-trakt-shared.mjs pattern. A
// deployed function cannot import from src/, so the event rules are written and
// verified ONCE in src/ (the same rules as Google's events) and reach the
// function only through this script.
//
// A second region, `// <icloud-import-shared>` … `// </icloud-import-shared>`, holds the rules of the iPhone
// calendars brought into the app (src/features/calendar/imports/icloudImportRules.ts, 07.12.2026). It uses the
// first region's names, so it is placed after it. Its names may not clash with any other top-level name in the
// function (checked here), and it may import only from the first region's files.
//
//   node scripts/sync-icloud-shared.mjs          # rewrite the region
//   node scripts/sync-icloud-shared.mjs --check  # exit 1 if stale

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCES = [
  'src/features/daily/recurrence.ts',
  'src/features/calendar/calendarEventRules.ts',
  'src/features/calendar/calendarSeries.ts',
  'src/features/calendar/areas/icloudEvents.ts',
]
const IMPORT_SOURCES = ['src/features/calendar/imports/icloudImportRules.ts']
const TARGET = 'supabase/functions/icloud-calendar/index.ts'
const OPEN = '// <icloud-shared>'
const CLOSE = '// </icloud-shared>'
const IMPORT_OPEN = '// <icloud-import-shared>'
const IMPORT_CLOSE = '// </icloud-import-shared>'
// Until the edge function's part places the import region's markers (after `// </icloud-shared>`), a missing pair
// is reported, not a failure. Set to true in the same change that places them.
const IMPORT_REGION_REQUIRED = false

// One scope in the function: a private one-line helper two files both declare
// (the same `pad`, `ISO_DAY`) is kept once; a name declared twice differently stops the copy.
const seen = new Map()
function transform(file) {
  const src = readFileSync(join(root, file), 'utf8')
  const out = []
  let inImport = false
  for (const line of src.split('\n')) {
    if (inImport) { if (/from\s+'[^']+'\s*$/.test(line)) inImport = false; continue }
    if (/^import\s/.test(line)) { if (!/from\s+'[^']+'\s*$/.test(line)) inImport = true; continue }
    const decl = line.match(/^(?:export )?const ([A-Za-z_$][\w$]*) = /)
    if (decl && !/^export /.test(line)) {
      const prev = seen.get(decl[1])
      if (prev === line) continue
      if (prev !== undefined) throw new Error(`${decl[1]} is declared differently in two copied files`)
      seen.set(decl[1], line)
    }
    out.push(line.replace(/^export (?=(async |function |const |type |interface |let ))/, ''))
  }
  return `// ── ${file} ──\n${out.join('\n').trim()}\n`
}

// The import region may only import from the first region's files (their names are in the function's scope).
for (const file of IMPORT_SOURCES) {
  const src = readFileSync(join(root, file), 'utf8')
  for (const m of src.matchAll(/^import[\s\S]*?from\s+'([^']+)'/gm)) {
    const resolved = join(dirname(file), m[1]).replace(/\\/g, '/')
    if (!SOURCES.some(s => s.replace(/\.ts$/, '') === resolved)) throw new Error(`${file} imports ${m[1]}, which is not in the function — only the first region's files`)
  }
}

// ESLint checks the modules in src/; the function uses only part of them.
const region = (open, close, files) => [
  open,
  '// GENERATED from src/ by scripts/sync-icloud-shared.mjs. Do not edit here — edit the source and re-run the script.',
  '/* eslint-disable @typescript-eslint/no-unused-vars -- the function uses only part of these modules (linted in src/) */',
  '',
  ...files.map(transform),
  '/* eslint-enable @typescript-eslint/no-unused-vars */',
  close,
].join('\n')
const block = region(OPEN, CLOSE, SOURCES)
const importBlock = region(IMPORT_OPEN, IMPORT_CLOSE, IMPORT_SOURCES)

/** Top-level names a text declares (function, const, let, class, type, interface; exported or not). */
const topNames = text => new Set([...text.matchAll(/^(?:export )?(?:async )?(?:function\*? |const |let |class |type |interface |enum )([A-Za-z_$][\w$]*)/gm)].map(m => m[1]))

const path = join(root, TARGET)
const text = readFileSync(path, 'utf8')
// Whole-line markers only, so a mention of the region in a comment never matches.
const find = (open, close) => {
  const o = text.search(new RegExp(`^${open.replace(/[/<>]/g, '\\$&')}$`, 'm'))
  const c = text.search(new RegExp(`^${close.replace(/[/<>]/g, '\\$&')}$`, 'm'))
  return { o, c }
}
const main = find(OPEN, CLOSE)
if (main.o < 0 || main.c < main.o) {
  console.error(`sync-icloud-shared: markers not found in ${TARGET}`)
  process.exit(1)
}
const imp = find(IMPORT_OPEN, IMPORT_CLOSE)
const hasImport = imp.o >= 0 && imp.c > imp.o
if (hasImport && imp.o < main.c) {
  console.error(`sync-icloud-shared: the ${IMPORT_OPEN} region must come after ${CLOSE}`)
  process.exit(1)
}
if (!hasImport && (imp.o >= 0 || imp.c >= 0)) {
  console.error(`sync-icloud-shared: only one of ${IMPORT_OPEN} / ${IMPORT_CLOSE} found in ${TARGET}`)
  process.exit(1)
}
if (!hasImport && IMPORT_REGION_REQUIRED) {
  console.error(`sync-icloud-shared: ${IMPORT_OPEN} markers not found in ${TARGET}`)
  process.exit(1)
}

// No name of the import region may clash with the first region's or the function's own.
{
  const outside = hasImport ? text.slice(0, main.o) + text.slice(main.c, imp.o) + text.slice(imp.c) : text.slice(0, main.o) + text.slice(main.c)
  const taken = new Set([...topNames(outside), ...topNames(block)])
  const clash = [...topNames(importBlock)].filter(n => taken.has(n))
  if (clash.length) {
    console.error(`sync-icloud-shared: the import region declares names the function already has: ${clash.join(', ')}`)
    process.exit(1)
  }
}

let next = text.slice(0, main.o) + block + text.slice(main.c + CLOSE.length)
if (hasImport) {
  const shift = next.length - text.length
  next = next.slice(0, imp.o + shift) + importBlock + next.slice(imp.c + shift + IMPORT_CLOSE.length)
}
const note = hasImport ? '' : ` (the ${IMPORT_OPEN} region is not placed yet — the edge function's part places it)`
if (process.argv.includes('--check')) {
  if (next !== text) {
    console.error('sync-icloud-shared: the copy in icloud-calendar is stale — run node scripts/sync-icloud-shared.mjs')
    process.exit(1)
  }
  console.log(`sync-icloud-shared: up to date${note}`)
} else {
  writeFileSync(path, next)
  console.log(`sync-icloud-shared: wrote ${SOURCES.length + (hasImport ? IMPORT_SOURCES.length : 0)} files into ${TARGET}${note}`)
}
