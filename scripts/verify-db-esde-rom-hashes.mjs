// Runs migration 247's scenarios (a ROM file's size and hashes, as the Odin worked them out, on game_platforms) on a
// throwaway Postgres: the esde-sync-v2 base and seed (scripts/db-tests/esde-sync-v2), the real 089, 093, 144 and 240,
// then 247 twice (a re-run changes nothing). What it proves: the column takes exactly the shape esde-sync lets in and
// nothing else — also when that shape is broken by a missing key, a JSON null or a scalar — for every role; the sync's
// write of it touches no other column, records no play session and moves no baseline; the browser reads and writes its
// own rows only; Delete's Undo brings it back. What the function's own check lets in, the table takes, and the other
// way round (esdeRomHashes, src/features/games/api/esdeImportRules.ts).
//   VERIFY_DB_URL=postgresql://… node scripts/verify-db-esde-rom-hashes.mjs
// CI (PR check) passes its Postgres service as DEPLOY_TEST_DB_URL. With no database URL it runs the static checks and
// passes.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = f => join(root, 'supabase/migrations', f)
const mig247 = mig('247_esde_rom_hashes.sql')
const fail = msg => { console.error(`verify-db-esde-rom-hashes: ${msg}`); process.exit(1) }
const require = createRequire(import.meta.url)
require('sucrase/register')
const { esdeRomHashes } = require('../src/features/games/api/esdeImportRules.ts')

{
  const sql = readFileSync(mig247, 'utf8').replace(/--.*$/gm, '')
  const problems = []
  if (/^\s*(begin|commit|rollback|savepoint)\s*;/im.test(sql)) problems.push('a top-level BEGIN/COMMIT (the deploy runs it as one transaction)')
  if (/\b(drop (table|column|function|policy)|truncate|delete from|update public|insert into|grant|revoke|security definer)\b/i.test(sql)) problems.push('more than a column and its check')
  if (!/add column if not exists esde_rom_hashes jsonb;/.test(sql)) problems.push('no nullable esde_rom_hashes column')
  if (problems.length) fail(`migration 247 has ${problems.join('; ')}`)
}

const url = process.env.VERIFY_DB_URL || process.env.DEPLOY_TEST_DB_URL
if (!url) {
  console.log('verify-db-esde-rom-hashes: static checks passed; database scenarios skipped (no VERIFY_DB_URL / DEPLOY_TEST_DB_URL)')
  process.exit(0)
}

const base = join(root, 'scripts/db-tests/esde-sync-v2')
const db = `t247_${process.pid}`
const withDb = (u, name) => { const x = new URL(u); x.pathname = `/${name}`; return x.toString() }
const psql = (u, args) => execFileSync('psql', [u, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

let failed = null
const said = []
try {
  psql(url, ['-c', `create database ${db}`])
  const target = withDb(url, db)
  const run = (f, one) => { try { psql(target, [...(one ? ['--single-transaction'] : []), '-f', f]) } catch (e) { throw Object.assign(new Error(`${f} failed`), { stderr: e.stderr }) } }
  for (const f of [join(base, 'base.sql'), mig('089_games.sql'), mig('093_esde_sync_key.sql'), mig('144_delete_with_undo.sql'), join(base, 'seed.sql'), mig('240_esde_sync_v2.sql')]) run(f)
  const catalogue = () => psql(target, ['-At', '-c', `select string_agg(x, '|' order by x) from (
    select column_name || data_type || is_nullable as x from information_schema.columns where table_schema = 'public' and table_name = 'game_platforms'
    union all select conname || pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.game_platforms'::regclass
    union all select 'acl ' || coalesce(relacl::text, '') from pg_class where oid = 'public.game_platforms'::regclass) s`]).trim()
  run(mig247, true)
  const once = catalogue()
  run(mig247, true)
  if (catalogue() !== once) throw new Error('a second run of 247 changed the table')
  said.push('247 ran twice')

  const res = spawnSync('psql', [target, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(root, 'scripts/db-tests/esde-rom-hashes/scenarios.sql')], { encoding: 'utf8' })
  const passed = (res.stderr.match(/NOTICE: {2}ok {2}/g) || []).length
  if (res.status !== 0) throw Object.assign(new Error('scenarios.sql failed'), { stderr: res.stderr })
  if (passed < 50) throw new Error(`only ${passed} scenarios reported ok`)
  said.push(`${passed} scenarios passed`)

  // The function's check and the table's agree on every value tried: none is let in at the door and refused (a 500
  // for the device) by the table.
  const F = { size: 1, crc32: '0'.repeat(8), md5: '1'.repeat(32), sha1: '2'.repeat(40) }
  const Z = { ...F, content_size: 2, content_crc32: 'f'.repeat(8) }
  const values = [F, Z, { ...F, size: 0 }, { ...F, size: Number.MAX_SAFE_INTEGER }, { ...Z, content_size: 0 }, { ...F, size: 2.5 }, { ...F, crc32: 'A'.repeat(8) }, { ...F, crc32: 1 },
    { ...F, x: 1 }, { ...F, content_size: 2 }, { ...F, content_crc32: 'f'.repeat(8) }, { ...F, md5: '' }, { size: 1 }, {}, [], 'x', 5]
  for (const v of values) {
    const door = esdeRomHashes(v) !== 'invalid'
    const table = spawnSync('psql', [target, '-v', 'ON_ERROR_STOP=1', '-q', '-c', `update public.game_platforms set esde_rom_hashes = '${JSON.stringify(v)}'::jsonb where id = 'b0000000-0000-4000-8000-000000000002'`]).status === 0
    if (door !== table) throw new Error(`${JSON.stringify(v)}: the function says ${door ? 'yes' : 'no'}, the table ${table ? 'yes' : 'no'}`)
  }
  said.push(`the function and the table agree on ${values.length} values`)
} catch (e) {
  failed = `${e.message}\n${(e.stderr || '').toString().split('\n').filter(l => /FAIL|ERROR|LINE|CONTEXT|DETAIL/.test(l)).slice(0, 8).join('\n')}`
} finally {
  if (!process.env.KEEP_DB) try { psql(url, ['-c', `drop database if exists ${db}`]) } catch { /* best effort */ }
}
if (failed) { console.error(failed); process.exit(1) }
console.log(`verify-db-esde-rom-hashes: static checks passed; ${said.join('; ')}`)
