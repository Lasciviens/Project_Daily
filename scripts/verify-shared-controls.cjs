#!/usr/bin/env node
/* Verification — the shared controls in motion (THEME.md §7 "Shared controls"): tabs slide, buttons hold still while they
 * save, sections open, menus unfold from their button, numbers roll and bars follow; the glass switch; steps with a direction,
 * the quiet finish, the copy button, what came in by itself.
 *   src/shared/ui/controlMotionRules.ts (pure) · controlMotionEngine.ts · controlMotion.ts · Rolling.tsx · Button.tsx
 * What the browser draws is looked at with Playwright on the harness. Run: node scripts/verify-shared-controls.cjs */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const root = path.join(__dirname, '..')
const code = f => fs.readFileSync(path.join(root, f), 'utf8')
let passed = 0, failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`) }
}
const sources = (dir = 'src') => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(e => {
  const p = `${dir}/${e.name}`
  return e.isDirectory() ? sources(p) : /\.tsx?$/.test(e.name) ? [p] : []
})
const all = sources().map(f => [f, code(f)])
const app = all.filter(([f]) => !f.includes('/games/'))
const R = require('../src/shared/ui/controlMotionRules.ts')
const css = code('src/index.css'), engine = code('src/shared/ui/controlMotionEngine.ts')

console.log('\n1. Tabs')
{
  const off = { on: false, wasOn: true }, on = { on: true, wasOn: false }, same = { on: true, wasOn: true }
  check('one off, one on: the highlight goes from the first to the second', R.slideOf([on, off])?.from === off && R.slideOf([off, on, same])?.to === on)
  check('a filter switched on or off by itself never slides', R.slideOf([on]) === null && R.slideOf([off]) === null && R.slideOf([]) === null)
  check('several on or off at once (Clear all) never slide', R.slideOf([off, { ...off }, on]) === null && R.slideOf([off, on, { ...on }]) === null)
  const GLASS = ':is(.seg-btn, .tab-track > .pill-tab, .tabbar-item)'
  check('one glass pill for the switch, a page\'s tabs and the phone\'s tab bar, behind the words of the whole row, which holds it in', css.includes(`${GLASS}:is([aria-selected='true'], [aria-pressed='true'], [aria-checked='true'], [aria-current='page'])::before {`)
    && css.includes(`${GLASS}[data-lift]`) && /const GLASS = '\.seg-btn, \.tab-track > \.pill-tab, \.tabbar-item'/.test(engine)
    && /\.seg \{[\s\S]{0,260}?isolation: isolate;/.test(css) && /\.tab-track \{[\s\S]{0,160}?isolation: isolate;/.test(css) && /:has\(> \.slide-tab\) \{ isolation: isolate; \}/.test(css))
  check('the chosen tab has no fill of its own: it would stand still while the highlight travels', /\.tab-track > \.pill-tab:is\(\[aria-pressed='true'\], \[aria-selected='true'\]\) \{ @apply [^;]*bg-transparent/.test(css)
    && app.every(([, s]) => !/slide-tab[\s\S]{0,260}bg-accent-500/.test(s)))
  // Pills that switch by themselves (several at once, or on and off again) stay outside a track.
  const ALONE = ['FilterSheet', 'WorkedMuscles', 'LibraryTabFilters', 'MediaSearchResults', 'CinemaVisits', 'ApisTab', 'QuaySavePanel', 'BodyMeasurementForm', 'KoboSettingsCard', 'ImportantDateSheet']
  const nameOf = f => f.replace(/"/g, '').split('/').pop().replace('.tsx', '')
  const loose = app.filter(([, s]) => /[ '"`]pill-tab/.test(s) && !/<TabTrack/.test(s)).map(([f]) => nameOf(f)).filter(n => !ALONE.includes(n))
  check('a row of pills that is one choice is a TabTrack; only pills that switch by themselves stand alone', loose.length === 0, loose.join(', '))
  const trackSrc = code('src/shared/components/TabTrack.tsx')
  check('…the track is written in one place, and where its tabs fit a finger drags the pill', app.every(([f, s]) => /^(TabTrack|controlMotionEngine)/.test(nameOf(f)) || !/tab-track/.test(s))
    && /toggleAttribute\('data-fits', el\.scrollWidth <= el\.clientWidth \+ 1\)/.test(trackSrc) && /\.tab-track\[data-fits\] \{ touch-action: pan-y; \}/.test(css))
  const solid = css.slice(css.indexOf('@media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {')).split('\n}\n')[0]
  check('the glass and the panes are solid, without glows, where the device asks for less see-through or more contrast', /:root \{ --glass: 255 255 255 \/ 0\.98;/.test(solid) && (solid.match(/--pane-top: \d+ \d+ \d+;/g) ?? []).length === 2 && (solid.match(/--glow-a: 0 0 0 \/ 0/g) ?? []).length === 2)
}

console.log('\n1a. Words on a tint, boxes, yes/no (THEME §4 "The Apple look")')
{
  // sRGB contrast of a token's colour on a ground, the tint (ink-500 at `well`) laid over it.
  const block = theme => css.slice(css.indexOf(theme), css.indexOf('}', css.indexOf(theme)))
  const light = block(':root {'), token = (n, src) => (src.match(new RegExp(`--${n}:\\s*(\\d+) (\\d+) (\\d+)`)) ?? []).slice(1).map(Number)
  const lum = c => { const f = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2] }
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
  const over = (c, g, a) => c.map((v, i) => v * a + g[i] * (1 - a))
  const tw = fs.readFileSync(path.join(root, 'tailwind.config.js'), 'utf8'), fg2 = token(tw.match(/fg: \{[\s\S]*?\b2:\s*rgb\('([\w-]+)'\)/)?.[1] ?? 'ink-700', light)
  const well = Number(light.match(/--seg-well: ([\d.]+)/)?.[1]), worst = ratio(fg2, over(token('ink-500', light), token('canvas', light), well))
  check(`an unselected tab's words are dark enough on their track, also on the grey page (${worst.toFixed(1)} : 1, at least 4.5)`, worst >= 4.5)
  check('…and they are that colour, in the switch and in a tab track', /\.seg-btn \{\s*@apply [^;]*text-fg-2/.test(css) && /\.tab-track > \.pill-tab, [^{]*\{ @apply [^;]*text-fg-2/.test(css)
    && app.every(([, s]) => !/pill-tab[\s\S]{0,400}opacity-70/.test(s)))
  check('a panel to read in lets almost nothing through', /\.glass-text \{ background-color: rgb\(var\(--glass-text\)\); \}/.test(css) && Number(light.match(/--glass-text: [\d ]+\/ ([\d.]+)/)?.[1]) >= 0.94)
  const TICKS = ['Checkbox', 'HapticInput', 'CurrentProgramPicker', 'ReleaseReminderButton', 'DiscoverFilters', 'ReceiptChainBlock', 'ReceiptLines', 'RuleSheet', 'ScopeChecklist', 'SellSheet', 'QuickAiSheet', 'shopEditors',
    'HandoverChecklist', 'FactList', 'ShopTidyModal', 'TgExcludedPlatformsDialog', 'ScrapeByHand', 'TgIgdbRow', 'DevRequestCard']
  const boxes = all.filter(([, s]) => /type="checkbox"/.test(s)).map(([f]) => f.replace(/"/g, '').split('/').pop().replace('.tsx', ''))
  check('a checkbox only ticks things in a list; a yes/no is a SwitchLine', boxes.every(n => TICKS.includes(n)), boxes.filter(n => !TICKS.includes(n)).join(', '))
  const line = code('src/shared/ui/SwitchLine.tsx')
  check('a tap on a switch line\'s words reaches the switch, not a help bubble among them', /<label htmlFor=\{id\}/.test(line) && /<Switch id=\{id\}/.test(line) && /<input ref=\{input\} id=\{id\}/.test(code('src/shared/ui/HapticInput.tsx')))
  check('a box in a card or a popup is a tint, not a line (.group-box)', /\.group-box \{ @apply rounded-row border border-transparent; background-color: rgb\(var\(--pane-in\)\); \}/.test(css))
  const pane = css.slice(css.indexOf("[class~='card'], [class~='card-interactive'] {"), css.indexOf('.bg-pane-solid'))
  check('a card is a pane: lit, without a grey outline, and never blurred (a blur per card makes scrolling heavy)', /--pane-top/.test(pane) && /border border-transparent/.test(pane) && !/backdrop-filter/.test(pane) && !/border-line/.test(pane.slice(0, 700)))
  check('what sticks, floats or is lifted inside a pane is solid', /\[class~='sticky'\], \[class~='absolute'\], \[class~='fixed'\], \[class~='shadow-menu'\]/.test(pane) && /--box: rgb\(var\(--pane-solid\)\)/.test(pane))
  check('…by a value, never by a background rule: a hover, a tone or a chosen colour must win inside a card', !/\[class~='bg-surface(-2)?'\][^{]*\{[^}]*background-color/.test(pane))
  check('popups and drawers are the same pane, the coloured ground stands still on the shell', /'panel-pane relative/.test(fs.readFileSync(require('path').join(__dirname, '..', 'src/shared/modals/ModalShell.tsx'), 'utf8')) && /'panel-pane fixed/.test(fs.readFileSync(require('path').join(__dirname, '..', 'src/shared/modals/SideDrawer.tsx'), 'utf8')) && /className="page-ground flex h-full overflow-hidden"/.test(fs.readFileSync(require('path').join(__dirname, '..', 'src/app/shell/AppShell.tsx'), 'utf8')))
}

console.log('\n1b. The tap first, the view after it (useViewTap)')
{
  const hook = code('src/shared/hooks/useViewTap.ts'), seg = code('src/shared/components/SegmentedControl.tsx')
  check('the tapped tab lights at once and the view is drawn behind it; the open tab again is plain', /start\(\(\) => \{ show\(next\); onPick\(next\) \}\)/.test(hook) && /if \(Object\.is\(next, value\) && !coming\) \{ onPick\(next\); return \}/.test(hook))
  check('only where a tab row says it switches a view: a value in a form is set plainly', /const lit = view \? tap\.shown : value/.test(seg) && /\(view \? tap\.pick : onChange\)\(option\.value\)/.test(seg))
  const views = all.filter(([, s]) => /<SegmentedControl(<[^>]*>)?\s+view\b/.test(s)).map(([f]) => f)
  check('no form, popup or sheet takes it', views.length >= 10 && views.every(f => !/(Form|Modal|Modals|Sheet|Editor|Fields?)\.tsx$|\/modals\//.test(f)), views)
  const pages = all.filter(([f, s]) => /\/pages\/\w+Page\.tsx$/.test(f) && /role="tablist"|<SegmentedControl/.test(s))
  const plain = pages.filter(([, s]) => /role="tablist"/.test(s) || [...s.matchAll(/<SegmentedControl(<[^>]*>)?\s+(\w+)/g)].some(m => m[2] !== 'view')).map(([f]) => f)
  check('every page\'s own tabs answer the tap first: PageTabs, HealthSectionTabs or a tab row with `view`', plain.length === 0 && ['training/pages/TrainingPage', 'books/pages/BooksPage', 'settings/pages/SettingsPage', 'developer/pages/DeveloperPage'].every(f => /<PageTabs /.test(code(`src/features/${f}.tsx`))) && ['src/shared/components/PageTabs.tsx', 'src/features/health/components/overview/SectionPanel.tsx'].every(f => /useViewTap\(value, onChange\)/.test(code(f))), plain)
  check('the section fades in when it is there, not at the tap', /if \(!rowOf\(move\.to\.el\)\?\.hasAttribute\(COMING\)\) sectionComes\(move\.to\.el\)/.test(engine) && /r\.attributeName === COMING && r\.oldValue !== null && isEl\(r\.target\) && !r\.target\.hasAttribute\(COMING\)/.test(engine) && /data-coming=\{tap\.coming \|\| undefined\}/.test(seg))
  const nav = code('src/app/shell/useNavClick.ts')
  check('a tapped page lights up in the bottom bar and the side menu before the page is drawn, and no link stays lit for a page that never came', /head\(to\)\n    go\(to/.test(nav) && /setTimeout\(\(\) => head\(null\), 10_000\)/.test(nav) && ['BottomTabBar', 'AppSidebar'].every(f => /isActive\(e, shown\)/.test(code(`src/app/shell/${f}.tsx`))))
}

console.log('\n2. Buttons')
{
  const b = code('src/shared/ui/Button.tsx')
  check('busy keeps the words (see-through) and lays the spinner over them: the same width', /loading \? <><span data-out="" className="btn-wait [^"]*">\{inside\}<\/span><span aria-hidden className="btn-wait absolute inset-0/.test(b))
  check('only after 150 ms: a quick save shows no spinner', /\.btn-wait \{ animation: btn-wait 100ms ease-out 150ms both; \}/.test(css))
  check('…under Reduce Motion too, and the button is not dimmed while it is busy', /\.btn-wait \{ animation-delay: 150ms !important; \}/.test(css) && /\.btn\[aria-busy='true'\] \{ opacity: 1; \}/.test(css))
  const bad = app.flatMap(([f, s]) => [...s.matchAll(/<Button\b(?:(?!<\/Button>)[\s\S]){0,600}?loading=(?:(?!<\/Button>)[\s\S])*?<\/Button>/g)].filter(m => /\? *'[^']*…'/.test(m[0].slice(m[0].indexOf('loading=')))).map(() => f))
  check('no button changes its words while it is busy ("Saving…")', bad.length === 0, bad)
}

console.log('\n3. Sections and menus')
{
  check('a menu below its button unfolds down, one above it up', R.panelFolded('bottom end').clip === 'inset(-40px -40px 100% -40px)' && R.panelFolded('top start').clip === 'inset(100% -40px -40px -40px)' && R.panelFolded('').shift === '0 -6px')
  check('it goes faster than it comes', R.PANEL_OUT_MS < R.PANEL_IN_MS && R.PANEL_IN_MS <= 220)
  const own = app.filter(([f, s]) => /<(MenuItems|PopoverPanel|ListboxOptions|ComboboxOptions)\b[^>]*\banchor[\s\S]{0,260}?data-\[closed\]/.test(s)).map(([f]) => f)
  check('no menu outside Games has an entrance of its own', own.length === 0, own)
  // Headless UI skips a handler of ours on its own parts once the event is `defaultPrevented`, which a finger's tap on a
  // MenuButton is: the row around a ⋯ opened instead of the menu (found 25.12.2026).
  const parts = 'Menu|MenuButton|MenuItems|Popover|PopoverButton|PopoverPanel|Listbox|ListboxButton|ListboxOptions'
  const leaky = all.filter(([, s]) => new RegExp(`<(${parts})\\b[^\\n]*onClick=\\{e => e\\.stopPropagation\\(\\)\\}`).test(s)).map(([f]) => f)
  check('a tap on a menu in a tappable row is stopped by a plain element, never on Headless UI\'s own part', leaky.length === 0, leaky)
  check('a menu or a search field is no section', /const HEADING = '\[aria-expanded\]:not\(\[aria-haspopup\]\):not\(\[role="combobox"\]\):not\(input\):not\(\[id\^="headlessui-popover-button"\]\)'/.test(engine))
  check('…nor is a popover: its panel, or anything a panel is drawn in, is never put back as a section', /!n\.matches\(PORTALS\) && !n\.querySelector\(PORTALS\)/.test(engine) && /const PORTALS = `#\$\{PORTAL\}, \[data-headlessui-portal\]`/.test(engine))
  check('a panel opened inside a popup unfolds too (it is drawn in the popup), and leaves in the popup\'s own layer', /inRoot\.observe\(root, \{ childList: true, subtree: true \}\)/.test(engine) && /into\.closest\('\[role="dialog"\]'\)/.test(engine))
  check('a popup that closes is no panel, though one was open in it', /n\.matches\('\[role="dialog"\]'\) \|\| n\.querySelector\('\[role="dialog"\]'\)\) return null/.test(engine))
  check('what is on its way out takes no tap and is not read out', /copy\.inert = true/.test(engine) && /copy\.setAttribute\('aria-hidden', 'true'\)/.test(engine) && /markLeaving\(el\)/.test(code('src/shared/ui/listMotionEngine.ts')))
}

console.log('\n4. Numbers and bars')
{
  const rolls = (a, b) => R.rollCells(a, b)?.map(c => (c.rolls ? `${c.was}>${c.now}` : c.now)).join(' ')
  check('only the digits that changed roll', rolls('1.25', '1.50') === '1 . 2>5 5>0', rolls('1.25', '1.50'))
  check('places line up from the right', rolls('98', '104') === '>1 9>0 8>4' && rolls('104', '98') === '1> 0>9 4>8', [rolls('98', '104'), rolls('104', '98')])
  check('a space between thousands keeps its room', rolls('1 681', '1 931')?.includes('\u00a0'), rolls('1 681', '1 931'))
  check('no number before or after ("—"): nothing rolls, nor for the same one', R.rollCells('—', '82') === null && R.rollCells('82', '—') === null && R.rollCells('5', '5') === null)
  check('up when it grew, down when it shrank, below zero too', R.rollsUp('98', '104') && !R.rollsUp('1.50', '1.25') && !R.rollsUp('−2', '−5'))
  check('the space between thousands stays while it rolls', R.rollCells('1\u00a0035', '1\u00a0265').map(c => c.now).join('') === '1\u00a0265' && R.rollCells('998', '1\u00a0035').map(c => c.now).join('') === '1\u00a0035' && R.rollCells('1\u00a0035', '998').map(c => c.was).join('') === '1\u00a0035')
  const r = code('src/shared/ui/Rolling.tsx')
  check('the text on screen is always the real one, at once; the rolling copy is not read out', /\{text\}<\/span>/.test(r) && /over\.setAttribute\('aria-hidden', 'true'\)/.test(engine))
  check('another day\'s number is another number, not a change', /was\.of === of/.test(r) && ['daily/components/summary/WaterTracker', 'daily/components/summary/FoodBand', 'recipes/components/FoodTodayTab'].every(f => !/<Rolling>/.test(code(`src/features/${f}.tsx`))))
  check('the 0 shown until the read has answered never rolls to the real number', /of=\{data == null \? null : date\}/.test(code('src/features/daily/components/summary/WaterTracker.tsx')) && /of=\{nut \? date : null\}/.test(code('src/features/recipes/components/FoodTodayTab.tsx')))
  check('bars ease to their new length', /\.bar-fill \{ transition: width 400ms/.test(css) && /bar-fill/.test(code('src/shared/ui/ProgressBar.tsx')) && app.filter(([, s]) => /\bbar-fill\b|<ProgressBar\b/.test(s)).length >= 14)
}

console.log('\n5. Loading and Reduce Motion')
{
  const users = all.filter(([, s]) => /from '[^']*controlMotionEngine'|import\('[^']*controlMotionEngine'\)/.test(s)).map(([f]) => f)
  check('the engine is loaded after the page, by its one door', users.length === 1 && users[0] === 'src/shared/ui/controlMotion.ts' && /import\('\.\/controlMotionEngine'\)/.test(code(users[0])), users)
  check('…first of the shell\'s own parts; without it every control works as before', /SHELL_PARTS = \[\.\.\.CONTROL_MOTION_PARTS,/.test(code('src/app/shell/shellParts.ts')) && /engine\?\.roll/.test(code('src/shared/ui/controlMotion.ts')))
  check('Reduce Motion: tabs, sections, menus and numbers stand still', (engine.match(/reduced\(\)/g) ?? []).length >= 5)
  check('every move is under half a second', [R.SLIDE_MS, R.TAB_FADE_MS, R.SECTION_MS, R.PANEL_IN_MS, R.ROLL_MS].every(ms => ms >= 150 && ms < 500))
}

console.log('\n6. The glass switch')
{
  const w = [{ left: 0, right: 60 }, { left: 60, right: 100 }, { left: 100, right: 180 }]
  const at = x => { const d = R.dragged(x, w); return [Math.round(d.left), Math.round(d.right), d.over].join() }
  check('the pill is under the finger, as wide as what it lies on', at(30) === '0,60,0' && at(80) === '60,100,1' && at(140) === '100,180,2', [at(30), at(80), at(140)])
  check('between two it is between their widths, and belongs to the nearer', at(54) === '29,79,0' && at(58).endsWith(',1'), [at(54), at(58)])
  check('never past the ends of the row', at(-90) === '0,60,0' && at(900) === '100,180,2')
  check('one shared look: nothing else draws a grey track of its own', app.every(([f, s]) => f.endsWith('SettingsMenu.tsx') ? !/bg-surface-2 p-\[3px\]/.test(s) : true) && /className=\{cx\('seg'/.test(code('src/shared/components/SettingsMenu.tsx')))
  check('sideways is the switch\'s, up and down is the page\'s', /\.seg \{[\s\S]{0,300}?touch-action: pan-y;/.test(css))
  check('the end of a drag is no tap on where it began', /performance\.now\(\) - dragEnded < 80/.test(engine) && /pointercancel/.test(engine))
  check('no hover colour is left on a phone', /@media \(hover: hover\) \{ \.seg-btn:hover:not\(:disabled\)/.test(css) && !/seg-btn[^`'"]*hover:text-fg/.test(all.map(([, s]) => s).join('\n')))
}

console.log('\n7. Steps, finish, copy, what came in')
{
  check('a later day comes from the right, an earlier one from the left', R.stepOf('2026-12-25', '2026-12-26') === 1 && R.stepOf('2026-12-25', '2026-12-18') === -1 && R.stepOf('9', '10') === 1 && R.stepOf('2026-12', '2027-01') === 1)
  check('another section or period is no step, nor is a first drawing', R.stepOf('overview:week:2026-12-21', 'overview:month:2026-12-01') === 0 && R.stepOf('sleep:day:2026-12-25', 'overview:day:2026-12-24') === 0 && R.stepOf(null, '3') === 0 && R.stepOf('3', '3') === 0)
  const steps = app.filter(([, s]) => /data-step-view=/.test(s)).length
  check('every day, week, month and page stepper says what it shows', steps >= 14, steps)
  const done = code('src/shared/ui/DoneMark.tsx')
  check('the finish ✓ draws once, only when it got finished here: another day starts over', /seen\.of === of \? seen\.open \|\| \(of !== null && !done\) : of !== null && !done/.test(done) && /open && 'motion-check-pop'/.test(done))
  check('…and never because the real goal came in after a guessed one', /data == null \|\| !isLoaded \? null : date/.test(code('src/features/daily/components/summary/WaterTracker.tsx')) && /nut && \w+ \? date : null/.test(code('src/features/recipes/components/FoodTodayTab.tsx')))
  check('…nor is the day\'s first task done forgotten when it is also the last', /<DoneMark done=\{allDone\}[^\n]*\/>\n\s*\{counts\.done > 0 &&/.test(code('src/features/daily/components/DayAgenda.tsx')))
  check('an icon swells only when it was just tapped, never as its read lands', /el === tapped\.el && performance\.now\(\) - tapped\.at < 1500/.test(engine))
  check('a weigh-in of an older day is no news', /hero\.anchor < hero\.today \? null/.test(code('src/features/health/components/overview/HealthHero.tsx')))
  check('…and waits for the read', ['daily/components/DayAgenda', 'daily/components/summary/WaterTracker', 'recipes/components/FoodTodayTab', 'supplements/components/SupplementDosesCard', 'media/components/EpisodesPanel'].every(f => /<DoneMark [^\n]*of=\{[^\n]*?(\? null|: null)/.test(code(`src/features/${f}.tsx`))))
  const clip = all.filter(([f, s]) => /clipboard\.writeText/.test(s) && !f.endsWith('utils/clipboard.ts')).map(([f]) => f)
  check('one copy button: nobody else writes to the clipboard', clip.length === 0, clip)
  const mem = code('src/shared/ui/arrivedMemory.ts')
  check('what was last seen is kept as a mark, never the value, and goes at sign-out', /m\.set\(id, mark\)/.test(mem) && /removeItem\('lasci\.lastSeen'\)/.test(code('src/security/accountState.ts')) && /const STORE_KEY = 'lasci\.lastSeen'/.test(mem))
  global.localStorage = { d: {}, getItem(k) { return this.d[k] ?? null }, setItem(k, v) { this.d[k] = v } }
  const M = require('../src/shared/ui/arrivedMemory.ts')
  check('a first look is no news, another value is, the same one is not', M.seeNow('weight', '80.4') === false && M.seeNow('weight', '80.1') === true && M.seeNow('weight', '80.1') === false && !/80/.test(JSON.stringify(global.localStorage.d).replace(/\d{6,}/g, '')))
  // The words are shared/outbox/rules.lineOf's (verify-outbox reads each of them).
  const off = code('src/shared/components/OfflineBanner.tsx') + code('src/shared/outbox/rules.ts')
  check('offline says how many changes wait, and back online what became of them', /m\.state\.isPaused/.test(off) && /Keep the app open/.test(off) && /'Back online — '/.test(off) && /saving \$\{changes\(s\.sending\)\}/.test(off) && /lineOf\(\{/.test(off) && /held\.includes\(m\.mutationId\)/.test(off) && /e === 'success'/.test(off))
}

{
  // A row's ⋯ is a plain button until its first tap: its keys are its own, or Enter would open the row behind it.
  const menu = code('src/shared/ui/RowMenu.tsx'), rows = ['src/features/daily/components/DayAgendaRows.tsx', 'src/features/todo/components/ToDoItemActions.tsx'].map(code)
  check('a day\'s rows and the To do rows build their menu at the first tap', rows.every(r => /<RowMenu className=(?:"[^"]*"|\{cx\('shrink-0', className\)\}|\{box\})>\{\(\) => \(/.test(r) && !/<MenuButton/.test(r)) && /built\s*\? <Menu>/.test(menu))
  check('…opened by that tap, and by the keys a menu button has, which go no further than the button', /if \(built\) button\.current\?\.click\(\)/.test(menu) && /\['Enter', ' ', 'ArrowDown', 'ArrowUp'\]/.test(menu) && /e\.preventDefault\(\); e\.stopPropagation\(\); setBuilt\(true\)/.test(menu) && /aria-haspopup="menu"/.test(menu))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
