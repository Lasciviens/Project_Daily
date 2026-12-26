#!/usr/bin/env node
/* Verification — an app left open over midnight wakes up on the new day (26.12.2026: Home's day card, Food's plan and Books'
 * "Today" stayed on yesterday). Nothing draws a page again at midnight by itself, so a component or hook that draws with today
 * reads `useTodayStr()`, and a `useMemo` names the day among its inputs. Run: node scripts/verify-today.cjs */
require('sucrase/register')
const fs = require('fs'), path = require('path'), { execSync } = require('child_process')
const root = path.join(__dirname, '..')
let passed = 0, failed = 0
const check = (name, cond, detail) => { if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`) } }
const files = execSync("grep -rlE 'todayStr|isToday|new Date\\(\\)' src --include=*.tsx --include=*.ts", { cwd: root }).toString().trim().split('\n')

/** The lines of a component's or a hook's own body (two spaces in) that match. */
function bodyLines(file, re) {
  const lines = fs.readFileSync(path.join(root, file), 'utf8').split('\n')
  return lines.flatMap((l, i) => {
    if (!re.test(l)) return []
    let j = i
    while (j >= 0 && !/^(export )?(default )?(async )?(function|const) /.test(lines[j])) j--
    const name = /^(?:export )?(?:default )?(?:function|const) (\w+)/.exec(lines[j] ?? '')?.[1] ?? ''
    return /^([A-Z]\w*[a-z]|use[A-Z])/.test(name) ? [`${file}:${i + 1}`] : []
  })
}
const todays = files.flatMap(f => bodyLines(f, /^  const \w+ = (todayStr\(\)|localDay\(new Date\(\)\)|formatLocalDate\(new Date\(\)\)|new Date\(\)$)/))
check('no component or hook reads today once in its body', todays.length === 0, todays.join(', '))
const memos = files.flatMap(f => {
  const s = fs.readFileSync(path.join(root, f), 'utf8')
  return [...s.matchAll(/\buseMemo(?:<[^(]*>)?\(/g)].flatMap(m => {
    let i = m.index + m[0].length
    for (let depth = 1; i < s.length && depth; i++) depth += (s[i] === '(') - (s[i] === ')')
    return /(?<![\w.])todayStr\(\)/.test(s.slice(m.index, i)) ? [`${f}:${s.slice(0, m.index).split('\n').length}`] : []
  })
})
// Its inputs hold the minute (nowMs), so it is worked out again as the clock goes on.
const MINUTE = ['src/features/home/hooks/useTodayOverview.ts']
check('…nor inside a useMemo, which would keep yesterday\'s answer', memos.every(x => MINUTE.some(m => x.startsWith(m))), memos.join(', '))
check('the names it looks at: PTCoachTab and useDayTasks yes, a constant no', ['PTCoachTab', 'EODSummaryWidget', 'HomePage', 'useDayTasks'].every(n => /^([A-Z]\w*[a-z]|use[A-Z])/.test(n)) && !/^([A-Z]\w*[a-z]|use[A-Z])/.test('MAX_DAYS'))
const isToday = files.filter(f => /import \{[^}]*\bisToday\b[^}]*\} from 'date-fns'/.test(fs.readFileSync(path.join(root, f), 'utf8')))
check('…nor asks date-fns whether a day is today (its answer is kept too)', isToday.every(f => ['src/shared/utils/relativeTime.ts', 'src/app/shell/PullToRefreshIndicator.tsx'].includes(f)), isToday.join(', '))

// The one watch: told once per day, by the first look after midnight; quiet when nobody listens.
const on = {}, timers = new Set(); let now = '2026-12-26T23:59:00'
const RealDate = Date
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [now])) } static now() { return new RealDate(now).getTime() } }
globalThis.document = { addEventListener: (n, f) => { on[n] = f }, removeEventListener: n => { delete on[n] } }
globalThis.window = { addEventListener: (n, f) => { on[n] = f }, removeEventListener: n => { delete on[n] } }
globalThis.setInterval = f => { timers.add(f); return f }; globalThis.clearInterval = f => { timers.delete(f) }
const React = require('react'); let sub = null, read = null
React.useSyncExternalStore = (s, r) => { sub = s; read = r; return r() }
const { useTodayStr } = require('../src/shared/hooks/useToday.ts')
let told = 0
check('it answers today', useTodayStr() === '2026-12-26')
const off = sub(() => { told++ }), off2 = sub(() => { told++ })
on.focus(); check('nothing is told while the day is the same', told === 0)
now = '2026-12-27T07:30:00'; on.visibilitychange(); on.focus(); [...timers].forEach(f => f())
check('the first look on the new day tells everyone, once', told === 2 && read() === '2026-12-27')
off(); check('one watch for all', timers.size === 1); off2(); check('…and none when nobody listens', timers.size === 0 && Object.keys(on).length === 0)

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
