#!/usr/bin/env node
/**
 * verify-esde-sync-device.cjs — runs the handheld sync's own tests
 * (scripts/esde-sync/test_board_sync.py, Python's built-in unittest) so they
 * run on every PR through scripts/run-all-verify.mjs.
 *
 * The tests use temporary folders, a fake card and a fake board: no network,
 * no device. Without python3 on the machine this prints a skip line and passes.
 *
 *   node scripts/verify-esde-sync-device.cjs
 */
const { spawnSync } = require('node:child_process')
const { join } = require('node:path')

const root = join(__dirname, '..')
const run = spawnSync('python3', ['-B', join('scripts', 'esde-sync', 'test_board_sync.py')], {
  cwd: root, encoding: 'utf8', timeout: 120_000,
})
if (run.error && run.error.code === 'ENOENT') {
  console.log('verify-esde-sync-device: skipped — python3 is not installed here (the tests need Python 3.9+)')
  process.exit(0)
}
const output = `${run.stdout ?? ''}${run.stderr ?? ''}`
const ran = output.match(/^Ran (\d+) tests?/m)
if (run.status !== 0 || !ran || !/^OK\b/m.test(output)) {
  console.log(output.trim().split('\n').slice(-40).join('\n'))
  console.log(`\nverify-esde-sync-device: FAILED${run.error ? ` (${run.error.message})` : ''}`)
  process.exit(1)
}
console.log(`verify-esde-sync-device: ${ran[1]} passed`)
