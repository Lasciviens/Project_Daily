// Every generated copy in the edge functions is what its source says now: each scripts/sync-*.mjs with --check (a new one is found by
// itself). The Trakt block had stood two lines behind its source for days without a word (29.12.2026).
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = dirname(fileURLToPath(import.meta.url))
const syncs = readdirSync(dir).filter(f => /^sync-.*\.mjs$/.test(f)).sort()
let failed = 0
for (const file of syncs) {
  if (!readFileSync(join(dir, file), 'utf8').includes("'--check'")) { failed++; console.error(`  ✗ ${file} has no --check`); continue }
  const run = spawnSync(process.execPath, [join(dir, file), '--check'], { encoding: 'utf8' })
  if (run.status === 0) console.log(`  ✓ ${file}`)
  else { failed++; console.error(`  ✗ ${file}: ${(run.stderr || run.stdout).trim().split('\n')[0]}`) }
}
console.log(`\n${syncs.length - failed} passed, ${failed} failed`)
process.exit(failed || syncs.length < 9 ? 1 : 0)
