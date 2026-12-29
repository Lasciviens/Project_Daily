#!/usr/bin/env node
/*
 * Verification — the phone's brief is Home's brief (owner, 22.11.2026): phone-gateway carries a GENERATED copy of
 * src/features/home/briefRules.ts between its `// <brief-shared>` markers (scripts/sync-brief-shared.mjs). This
 * script checks that the copy is current, that the gateway's `brief` action never calls the model, and that the copy
 * and the source write the same brief for the same inputs.
 *
 *   node scripts/verify-brief-shared.cjs
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const sucrase = require('sucrase')

const root = path.join(__dirname, '..')
let ok = 0, bad = 0
const check = (name, cond, detail) => { if (cond) { ok++; console.log('  ✓', name) } else { bad++; console.log('  ✗', name, detail === undefined ? '' : String(JSON.stringify(detail)).slice(0, 400)) } }

let current = true, out = ''
try { out = execFileSync('node', ['scripts/sync-brief-shared.mjs', '--check'], { cwd: root, encoding: 'utf8' }) } catch (e) { current = false; out = String(e.stderr || e.message) }
check('the generated region of phone-gateway is current (sync-brief-shared.mjs --check)', current, out)

const gateway = fs.readFileSync(path.join(root, 'supabase/functions/phone-gateway/index.ts'), 'utf8')
const region = gateway.slice(gateway.search(/^\/\/ <brief-shared>$/m), gateway.search(/^\/\/ <\/brief-shared>$/m))
check('the region says it is GENERATED and names its source', /GENERATED from src\/features\/home\/briefRules\.ts/.test(region))
const brief = gateway.slice(gateway.indexOf("case 'brief': {"), gateway.indexOf("case 'brief': {") + 700)
check('the brief action builds its text with buildPhoneBrief and never calls askClaude (no AI, no cost)', /buildPhoneBrief\(userId\)/.test(brief) && !/askClaude/.test(brief.split('}')[0]))
check('askClaude takes only the job phone_ask', /async function askClaude\(job: 'phone_ask',/.test(gateway) && !/phone_brief/.test(gateway))

const load = (code) => {
  const js = sucrase.transform(code, { transforms: ['typescript'] }).code
  return new Function(`${js}\nreturn { buildDailyBrief }`)()
}
const source = fs.readFileSync(path.join(root, 'src/features/home/briefRules.ts'), 'utf8').replace(/^export /gm, '')
const fromSource = load(source)
const fromCopy = load(region)
const inputs = [
  { hour: 8, today: '2026-11-23' },
  { hour: 8.5, today: '2026-11-23', tasks: { open: [{ title: 'Pay rent', priority: 'high', overdue: true, dueTime: null }, { title: 'Call Ola', priority: 'low', overdue: false, dueTime: '14:00' }], doneToday: 2 } },
  { hour: 15, today: '2026-11-23', schedule: { next: { title: 'Dentist', startLabel: '16:00', startHour: 16, inProgress: false }, remainingCount: 2 }, training: { today: { title: 'Push', startTime: '18:00' }, next: null } },
  { hour: 22.5, today: '2026-11-23', failedReads: ['tasks'], nutrition: { kcal: 1800, kcalTarget: 2200, proteinG: 90, proteinTarget: 150, waterMl: 900, waterTarget: 2500 } },
]
check('the copy writes the same brief as the source for four inputs', inputs.every(i => JSON.stringify(fromSource.buildDailyBrief(i)) === JSON.stringify(fromCopy.buildDailyBrief(i))))

// Home's card on a phone words some lines shorter, beside their section's name (26.12.2026: BriefInput.labelled). The
// iPhone reads its brief on its own: the gateway never asks for the short words, and what it answers is word for word
// what it answered before them.
const T = (title, priority, overdue, dueTime = null) => ({ title, priority, overdue, dueTime })
const words = (i) => fromCopy.buildDailyBrief(i).sections.flatMap(s => s.lines.map(l => l.text))
const morning = {
  hour: 8.5, today: '2026-11-23', tasks: { open: [T('Pay rent', 'high', true), T('Call Ola', 'low', false, '14:00')], doneToday: 2 },
  training: { today: { title: 'Push', startTime: '18:00' }, next: null, weekSessions: 2, weekPlanned: 4 },
  nutrition: { kcal: 1035, kcalTarget: 2300, proteinG: 98, proteinTarget: 160 },
  watch: { next: { title: 'Harbour Lights', tmdbId: 1, season: 1, episode: 4, episodeTitle: 'The Pier' }, wishlist: [{ title: 'Midnight Kitchen', tmdbId: 2, mediaType: 'tv', releaseDate: '2021-03-01' }] },
}
const was = [
  '2 open tasks · 1 overdue · 1 high priority · 2 done', 'Start with “Pay rent” (overdue).', 'Training today at 18:00: Push', '2 of 4 sessions this week.',
  '1035 / 2300 kcal (1265 left) · protein 62 g to go.', 'Continue Harbour Lights: S01E04 “The Pier”', 'From your wishlist: Midnight Kitchen (2021, series)',
]
check('the iPhone\'s brief says word for word what it said before the card\'s short words', JSON.stringify(words(morning)) === JSON.stringify(was), words(morning))
const later = { hour: 15, today: '2026-11-23', tasks: { open: [T('Call Ola', 'low', false, '14:00')], doneToday: 0 }, nutrition: { kcal: 2500, kcalTarget: 2300, proteinG: 170, proteinTarget: 160 } }
check('…a task due today and a day over its calories too', JSON.stringify(words(later)) === JSON.stringify(['1 open task', 'Start with “Call Ola” (due 14:00).', '2500 kcal (200 over target) · protein target hit.']), words(later))
check('the gateway never asks for the short words', !/labelled/.test(gateway.replace(region, '')))
console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
