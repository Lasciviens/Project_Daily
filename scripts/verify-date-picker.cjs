#!/usr/bin/env node
/* Verification — every date and time is picked in the one date picker (owner, 26.12.2026, with a picture: "Second attachment
 * is showing how all date selection should look like. Go through all dates and do exact like this"; THEME §3). Static: no
 * screen brings its own, and the picker has the picture's parts. How it behaves was tried in a browser. Run: node scripts/verify-date-picker.cjs */
const fs = require('fs'), path = require('path'), root = path.join(__dirname, '..')
let passed = 0, failed = 0
const check = (name, ok, extra) => { if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${extra === undefined ? '' : ` — ${JSON.stringify(extra)}`}`) } }
const walk = d => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []))
const code = f => fs.readFileSync(path.join(root, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
const files = walk('src').map(f => [f, code(f)]), using = re => files.filter(([, s]) => re.test(s)).map(([f]) => f).sort()
const C = 'src/shared/components/', same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

console.log('One date picker')
check('no native date or time field', using(/type=(["'{]+)(date|time|datetime-local|month|week)\b/).length === 0, using(/type=(["'{]+)(date|time|datetime-local|month|week)\b/))
check('the month is drawn by the panel, and by a repeat\'s own dates (several at once)', same(using(/<DateCalendar\b/), [`${C}DatePanel.tsx`, `${C}plan-modal/fields.tsx`]), using(/<DateCalendar\b/))
check('the wheel only by the panel', same(using(/<TimeWheel\b/), [`${C}DatePanel.tsx`]), using(/<TimeWheel\b/))
check('the panel by its pop-up, and by the sheet that asks for nothing else', same(using(/<DatePanel\b/), ['src/features/media/components/WatchedWhenSheet.tsx', `${C}DatePopover.tsx`]), using(/<DatePanel\b/))
const lists = /label=("Minutes?"|\{`[^`]*minutes?`\})/i
check('no lists of hours and minutes beside each other but the Kobo\'s own (KOReader counts −1 to 24 and every minute)', same(using(lists), ['src/features/books/components/kobo/ListEditors.tsx', `${C}plan-modal/TimeWheel.tsx`]), using(lists))
check('one bar to step through days: nobody pairs "Previous day" and "Next day" with a calendar of its own', using(/aria-label="Previous day"[\s\S]*DateCalendar/).length === 0)

console.log('\nThe picture\'s parts')
const cal = code(`${C}DateCalendar.tsx`), panel = code(`${C}DatePanel.tsx`), pop = code(`${C}DatePopover.tsx`), input = code(`${C}DateInput.tsx`)
check('the month\'s name first, then ‹ ›', cal.indexOf('{monthName(view)}\n') > 0 && cal.indexOf('{monthName(view)}\n') < cal.indexOf('{arrow(-1)}{arrow(1)}'))
check('MON to SUN, and only the month\'s own days', /\['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'\]/.test(cal) && /\.filter\(c => c\.inMonth\)/.test(cal) && /uppercase/.test(cal))
check('the picked day a filled circle in the text colour, today tinted: the marks every week and month page shares', /dayCircle\(\{ chosen: isSelected, today: ok && c\.date === today \}/.test(cal) && /chosen \? 'bg-fg font-semibold text-surface' : today \? 'bg-accent-50 font-semibold text-accent-600'/.test(code('src/shared/ui/dayMark.ts')))
check('Time with its chip, Reset, ✓, in that order', panel.indexOf('>Time</span>') > 0 && panel.indexOf('>Time</span>') < panel.indexOf('>Reset</button>') && panel.indexOf('>Reset</button>') < panel.indexOf('<Check '))
check('the field: its icon first, then the date', input.lastIndexOf('<CalendarDays') > 0 && /<CalendarDays className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden \/>\s*<span/.test(input))
check('what is shown is DD.MM.YYYY and HH:MM', /formatDate\(date\)/.test(input) && /`\$\{formatDate\(v\.date\)\} \$\{v\.time\}`/.test(code(`${C}TimeField.tsx`)))

console.log('\nWhat a pick does')
check('it is the value when the panel closes, never when its field goes away with the sheet', /useEffect\(\(\) => \{\s*if \(open\) return[\s\S]*?if \(d && !live && !same\(d, v\)\) change\(d\)/.test(pop) && !/return \(\) => \{[^}]*change\(/.test(pop))
check('Back closes the panel alone and keeps the pick', /useHistoryDismiss\(open, close\)/.test(pop))
check('…and a page\'s day bar hands it over once the picker\'s own history entry is gone', /whenHistorySettled\(\(\) => onPick\(v\.date\)\)/.test(code(`${C}DateNav.tsx`)))
check('Esc takes it back, also where every pick is the value at once', /e\.key === 'Escape'\) \{ if \(live && draft\) onChange\(opened\); setDraft\(null\) \}/.test(pop) && (pop.match(/onKeyDown=\{onEsc\}/g) ?? []).length === 2)
check('the month and the wheel load after the page, before a tap', /lazyPart\('date-panel', \(\) => import\('\.\/DatePanel'\)/.test(pop) && /useIdlePreload\(PANEL\)/.test(pop))
check('Reset empties only a field that may be empty', /const back = optional \? empty : opened/.test(pop))
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
