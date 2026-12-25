#!/usr/bin/env node
/* Verification — the shared controls in motion (THEME.md §7 "Shared controls"): tabs slide, buttons hold still while they
 * save, sections open, menus unfold from their button, numbers roll and bars follow.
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
  check('the highlight lies behind the words of the whole row, which holds it in', /\.seg, :has\(> \.pill-tab\), :has\(> \.slide-tab\) \{ isolation: isolate; \}/.test(css) && /content: ''; position: absolute; inset: 0; z-index: -1; border-radius: inherit;/.test(css))
  check('the chosen tab has no fill of its own: it would stand still while the highlight travels', /\.pill-tab:is\(\[aria-pressed='true'\], \[aria-selected='true'\]\) \{ @apply bg-transparent text-on-accent; \}/.test(css)
    && app.every(([, s]) => !/slide-tab[\s\S]{0,260}bg-accent-500/.test(s)))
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
  // Media's two: their files are another session's until PR #716 is merged; the engine leaves their own fade alone.
  check('no menu outside Games has an entrance of its own', own.every(f => /\/(AddToListMenu|SelectionBar)\.tsx$/.test(f)), own)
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
  check('up when it grew, down when it shrank', R.rollsUp('98', '104') && !R.rollsUp('1.50', '1.25'))
  const r = code('src/shared/ui/Rolling.tsx')
  check('the text on screen is always the real one, at once; the rolling copy is not read out', /\{text\}<\/span>/.test(r) && /over\.setAttribute\('aria-hidden', 'true'\)/.test(engine))
  check('another day\'s number is another number, not a change', /was\.of === of/.test(r) && ['daily/components/summary/WaterTracker', 'daily/components/summary/FoodBand', 'recipes/components/FoodTodayTab'].every(f => !/<Rolling>/.test(code(`src/features/${f}.tsx`))))
  check('the 0 shown until the read has answered never rolls to the real number', /of=\{data == null \? null : date\}/.test(code('src/features/daily/components/summary/WaterTracker.tsx')) && /of=\{nut \? date : null\}/.test(code('src/features/recipes/components/FoodTodayTab.tsx')))
  check('bars ease to their new length', /\.bar-fill \{ transition: width 400ms/.test(css) && app.filter(([, s]) => /\bbar-fill\b/.test(s)).length >= 14)
}

console.log('\n5. Loading and Reduce Motion')
{
  const users = all.filter(([, s]) => /from '[^']*controlMotionEngine'|import\('[^']*controlMotionEngine'\)/.test(s)).map(([f]) => f)
  check('the engine is loaded after the page, by its one door', users.length === 1 && users[0] === 'src/shared/ui/controlMotion.ts' && /import\('\.\/controlMotionEngine'\)/.test(code(users[0])), users)
  check('…first of the shell\'s own parts; without it every control works as before', /SHELL_PARTS = \[\.\.\.CONTROL_MOTION_PARTS,/.test(code('src/app/shell/shellParts.ts')) && /engine\?\.roll/.test(code('src/shared/ui/controlMotion.ts')))
  check('Reduce Motion: tabs, sections, menus and numbers stand still', (engine.match(/reduced\(\)/g) ?? []).length >= 5)
  check('every move is under half a second', [R.SLIDE_MS, R.TAB_FADE_MS, R.SECTION_MS, R.PANEL_IN_MS, R.ROLL_MS].every(ms => ms >= 150 && ms < 500))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
