#!/usr/bin/env node
/* Verification — the four motion effects of THEME.md §7 each have ONE shared mechanism, each is off
 * under Reduce Motion, and each falls back to what the app did before where the browser can't do it:
 *   1. a popup grows out of the card that opened it   src/shared/modals/popupGrow.ts → popupGrowEngine.ts (+ popupGrowRules.ts, popupGrow.css)
 *   2. a chart draws itself in once                    src/shared/components/charts/useChartDrawIn.ts (+ chartDrawRules.ts)
 *   3. a headline number counts up                     src/shared/ui/AnimatedNumber.tsx (StatTile uses it)
 *   4. rows rise in as they scroll onto the screen     .scroll-rise in src/index.css
 * The pure rules run here through sucrase; the other checks read the source. What the browser really
 * draws is looked at with Playwright on the harness (frames mid-animation, and reducedMotion: 'reduce').
 * Run: node scripts/verify-motion-effects.cjs */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const root = path.join(__dirname, '..')
const code = (f) => fs.readFileSync(path.join(root, f), 'utf8')
let passed = 0, failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`) }
}

/** Every .ts/.tsx file under src, as paths from the repo root. */
function sources(dir = 'src') {
  const out = []
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`
    if (e.isDirectory()) out.push(...sources(p))
    else if (/\.tsx?$/.test(e.name)) out.push(p)
  }
  return out
}
const SRC = sources()
const using = (re) => SRC.filter(f => re.test(code(f)))

/** The at-rules (`@media …`, `@supports …`, `@layer …`) a position in a stylesheet sits inside, outermost first. */
function enclosing(css, index) {
  const stack = []
  let start = 0
  for (let i = 0; i < index; i++) {
    const ch = css[i]
    if (ch === '/' && css[i + 1] === '*') { i = css.indexOf('*/', i + 2) + 1; if (i <= 0) break; start = i + 1; continue }
    if (ch === '{') { stack.push(css.slice(start, i).trim()); start = i + 1 }
    else if (ch === '}') { stack.pop(); start = i + 1 }
    else if (ch === ';') start = i + 1
  }
  return stack.filter(s => s.startsWith('@'))
}
/** Every place a selector text occurs as (part of) a rule's selector, with the rule's body. */
function rules(css, selector) {
  const out = []
  let at = -1
  while ((at = css.indexOf(selector, at + 1)) !== -1) {
    const open = css.indexOf('{', at)
    const semi = css.indexOf(';', at)
    if (open === -1 || (semi !== -1 && semi < open)) continue // inside a declaration or a comment, not a selector
    const lineStart = css.lastIndexOf('\n', at) + 1
    if (/^\s*(\/\*|\*|\/\/)/.test(css.slice(lineStart, at + 1)) || css.lastIndexOf('/*', at) > css.lastIndexOf('*/', at)) continue
    out.push({ at, around: enclosing(css, at), body: css.slice(open + 1, css.indexOf('}', open)) })
  }
  return out
}

const css = code('src/index.css')

// ─────────────────────────────────────────────────────────────────────────────
console.log('1. A popup grows out of the card that opened it — the rules')
const G = require('../src/shared/modals/popupGrowRules')
const VIEW = { width: 402, height: 874 }
const BOX = { left: 20, top: 300, width: 110, height: 165 }
const base = { api: true, motion: true, visible: true, origin: BOX, viewport: VIEW }
check('a press opens the popup it was made for', G.pressOpens('media', 12))
check('a confirm never grows out of the button that asked', !G.pressOpens('confirm', 12))
check('an open long after the press is not that press\'s (a notice landing, a timer)', !G.pressOpens('media', G.GROW_PRESS_MS + 1))
check('the press window is short — one handler, or a brief await in it', G.GROW_PRESS_MS > 0 && G.GROW_PRESS_MS <= 500, String(G.GROW_PRESS_MS))
check('a box partly on screen counts', G.boxOnScreen({ left: -50, top: 800, width: 110, height: 165 }, VIEW))
check('a box above, below or beside the screen does not', !G.boxOnScreen({ ...BOX, top: -200 }, VIEW) && !G.boxOnScreen({ ...BOX, top: 900 }, VIEW) && !G.boxOnScreen({ ...BOX, left: 500 }, VIEW))
check('a box with no size (hidden) does not', !G.boxOnScreen({ ...BOX, width: 0 }, VIEW) && !G.boxOnScreen(null, VIEW))
check('grows: the browser can, motion is on, the host renders it, the origin is on screen', G.mayGrow({ ...base, hostRendered: true, ageMs: 80 }))
check('no View Transitions → the usual enter animation', !G.mayGrow({ ...base, api: false, hostRendered: true, ageMs: 80 }))
check('Reduce Motion → the usual (near-instant) enter', !G.mayGrow({ ...base, motion: false, hostRendered: true, ageMs: 80 }))
check('a hidden tab → no transition', !G.mayGrow({ ...base, visible: false, hostRendered: true, ageMs: 80 }))
check('a controlled popup (it has a leave transition of its own) never grows', !G.mayGrow({ ...base, hostRendered: false, ageMs: 80 }))
check('its code took too long to load → the usual enter animation', !G.mayGrow({ ...base, hostRendered: true, ageMs: G.GROW_CLAIM_MS + 1 }))
check('the origin left the page → the usual enter animation', !G.mayGrow({ ...base, origin: null, hostRendered: true, ageMs: 80 }))
const closing = { ...base, panelOnPage: true, dragged: false, browserAnimated: false }
check('shrinks back: both ends on the page', G.mayShrink(closing))
check('closed by dragging the sheet down → it closes as before', !G.mayShrink({ ...closing, dragged: true }))
check('a Back the browser already animated (the iPhone\'s edge swipe) → no second animation', !G.mayShrink({ ...closing, browserAnimated: true }))
check('the origin scrolled away or is gone → it closes as before', !G.mayShrink({ ...closing, origin: null }) && !G.mayShrink({ ...closing, origin: { ...BOX, top: 2000 } }))
check('Reduce Motion or no View Transitions → it closes as before', !G.mayShrink({ ...closing, motion: false }) && !G.mayShrink({ ...closing, api: false }))

// Many popups show a loading shell, then the real one (EntityModalPending, or a shell of their own): the second
// ModalShell of the same popup is simply there — its own enter would be a second animation on top of the grow.
check('the shell that takes the place of the popup\'s first one skips its own enter', G.takesPlace({ opened: true, hadPanel: true, oldPanelOnPage: false }))
check('the popup\'s first shell is not a replacement', !G.takesPlace({ opened: false, hadPanel: false, oldPanelOnPage: false }) && !G.takesPlace({ opened: true, hadPanel: false, oldPanelOnPage: false }))
check('a sheet opened from inside the popup keeps its own enter (the popup\'s panel is still there)', !G.takesPlace({ opened: true, hadPanel: true, oldPanelOnPage: true }))

console.log('1. … and its one mechanism')
const gate = code('src/shared/modals/popupGrow.ts')
const grow = code('src/shared/modals/popupGrowEngine.ts')
const growCss = code('src/shared/modals/popupGrow.css')
const shell = code('src/shared/modals/ModalShell.tsx')
const store = code('src/shared/modals/modalStore.ts')
check('the modal store notes the origin of every open and closes through the shrink', /notePopupOrigin\(request\)/.test(store) && /closeWithShrink\(entry\.request,/.test(store))
check('ModalShell asks usePopupGrow, only for a popup the host renders (no `open` prop)', /usePopupGrow\(openProp === undefined, rootEl, panelEl\)/.test(shell))
check('a grown popup never runs Headless UI\'s enter transition too (backdrop and panel)',
  (shell.match(/transition=\{!grow\.grows\}/g) ?? []).length === 2 && !/<Dialog(Panel|Backdrop)[^>]*\n\s*transition\n/.test(shell))
check('a drag-to-close is marked, so it never shrinks back', /const closeByDrag = \(\) => \{ grow\.dragged\(\); return close\(\) \}/.test(shell) && /useSheetDrag\([^)]*closeByDrag\)/.test(shell))
check('the engine checks Reduce Motion and that the browser has View Transitions',
  /prefers-reduced-motion: reduce/.test(grow) && /typeof document\.startViewTransition === 'function'/.test(grow))
check('the popup waits see-through, never hidden (a hidden popup could not take focus)', /root\.style\.opacity = '0'/.test(grow) && !/style\.visibility/.test(grow))
check('the engine settles a replacing shell before its first paint, until Headless UI has finished its enter',
  /if \(panel && takesPlace\(\{ opened, hadPanel: rec\.panel != null, oldPanelOnPage: !!rec\.panel\?\.isConnected \}\)\) settleInPlace\(root, panel\)/.test(grow)
    && /el\.setAttribute\(SETTLED, ''\)/.test(grow) && /hasAttribute\('data-closed'\) \|\| el\.hasAttribute\('data-enter'\)/.test(grow) && /el\.removeAttribute\(SETTLED\)/.test(grow))
check('a first shell that did not grow still counts as opened (a later shell never grows out of the card)', /else rec\.phase = 'open'/.test(grow))
const settled = rules(growCss, '[data-popup-settled]')
check('popupGrow.css holds a settled panel and backdrop open, with no transition',
  settled.length === 1 && /transition:\s*none\s*!important/.test(settled[0].body) && /transform:\s*none\s*!important/.test(settled[0].body) && /opacity:\s*1\s*!important/.test(settled[0].body)
    && /const SETTLED = 'data-popup-settled'/.test(grow))
const namers = using(/viewTransitionName|view-transition-name/).filter(f => f !== 'src/shared/modals/popupGrowEngine.ts')
check('no other file gives an element a view-transition name in code', namers.length === 0, namers.join(', '))
check('an origin is the one attribute the engine looks for', G.POPUP_ORIGIN_ATTR === 'data-popup-origin' && /`\[\$\{POPUP_ORIGIN_ATTR\}\]`/.test(grow))
// Speed first: the engine and its CSS are no part of the first download.
check('the gate loads the engine with a dynamic import, and ModalHost asks for it once the page has drawn (useIdlePreload)',
  /import\('\.\/popupGrowEngine'\)/.test(gate) && /export const POPUP_GROW_PARTS = \[\{ preload: load \}\]/.test(gate) && /useIdlePreload\(POPUP_GROW_PARTS\)/.test(code('src/shared/modals/ModalHost.tsx')))
check('without the engine a popup opens and closes as before', /if \(engine\) engine\.noteOrigin\(request\)\s*\n\s*else void load\(\)/.test(gate) && /if \(engine\) engine\.closeWithShrink\(request, apply\)\s*\n\s*else apply\(\)/.test(gate) && /!!engine && hostRendered/.test(gate))
const staticEngine = SRC.filter(f => /from '[^']*popupGrowEngine'|import '[^']*popupGrowEngine'/.test(code(f)))
check('nothing imports the engine statically (it would join the first download)', staticEngine.length === 0, staticEngine.join(', '))
check('the engine brings its own CSS; index.css carries none of it', /import '\.\/popupGrow\.css'/.test(grow) && !/popup-grow/.test(css))
const origins = using(/data-popup-origin=/).filter(f => /\.tsx$/.test(f))
check('the origins: the book cover, Shop\'s picture, the Food library card and every interactive Card',
  ['src/features/books/components/BookCover.tsx', 'src/features/shop/components/tileKit.tsx', 'src/features/recipes/components/LibraryCard.tsx', 'src/shared/ui/Card.tsx']
    .every(f => origins.includes(f)), origins.join(', '))
// Every way in: a cover inside a control that opens the title popup is an origin, in grids and in rows.
const mediaCovers = using(/posterUrl\(|<Poster\b/).filter(f => /\.tsx$/.test(f) && /kind: 'media'|onOpenDetail\(|onOpen\b|openMedia\(/.test(code(f))
  && !/TitleHero|NotificationList|NoticeMediaPanel|TraktMatchSheet|DiscoverFilters|TitleWatchFacts|PosterLightbox/.test(f))
// PosterTile's cover is CoverTile's (shared with Games), an origin unless the caller says no.
const coverTile = code('src/shared/ui/CoverTile.tsx')
check('CoverTile\'s cover is an origin by default, and PosterTile keeps it',
  /popupOrigin = true/.test(coverTile) && /data-popup-origin=\{popupOrigin \? '' : undefined\}/.test(coverTile)
    && /<CoverTile\b/.test(code('src/features/media/components/PosterTile.tsx')) && !/popupOrigin/.test(code('src/features/media/components/PosterTile.tsx')))
const unmarked = mediaCovers.filter(f => !origins.includes(f) && !/<CoverTile\b/.test(code(f)))
check(`every media cover that opens the title popup is an origin (${mediaCovers.length} files)`, mediaCovers.length >= 10 && unmarked.length === 0, unmarked.join(', '))
const growRules = rules(growCss, `::view-transition-group(${G.POPUP_GROW_NAME})`)
check('popupGrow.css styles the same name the code gives', growRules.length >= 1, G.POPUP_GROW_NAME)
check('…outside every @layer (Tailwind deletes ::view-transition-* inside one)', !/@layer/.test(growCss.replace(/\/\*[\s\S]*?\*\//g, '')))
check('…and switches it off under Reduce Motion', growRules.some(r => r.around.some(a => /prefers-reduced-motion: reduce/.test(a)) && /animation:\s*none\s*!important/.test(r.body)))
check('while a popup grows, the shell\'s chrome gives up its own names (the scrim then dims it with the page)',
  /html\[data-popup-grow\] :is\(\.vt-pin-header, \.vt-pin-topbar, \.vt-pin-sidebar, \.vt-pin-tabbar, \.vt-pin-composer\)\s*\{\s*view-transition-name:\s*none;/.test(growCss)
    && ['.vt-pin-header', '.vt-pin-topbar', '.vt-pin-sidebar', '.vt-pin-tabbar', '.vt-pin-composer'].every(c => css.includes(`${c} `) || css.includes(`${c}  `)))

// ─────────────────────────────────────────────────────────────────────────────
console.log('2. A chart draws itself in once — the rules')
const C = require('../src/shared/components/charts/chartDrawRules')
const drawing = { motion: true, ready: true, seen: true, drawn: false, morph: false }
check('draws: motion on, data there, on screen, not drawn yet', C.chartAnimates(drawing))
check('Reduce Motion → never', !C.chartAnimates({ ...drawing, motion: false }) && !C.chartAnimates({ ...drawing, motion: false, morph: true }))
check('no data yet → the draw waits for it', !C.chartAnimates({ ...drawing, ready: false }))
check('below the fold → static until it comes on screen', !C.chartAnimates({ ...drawing, seen: false }))
check('after its one draw → static (a data refresh, a tooltip, a re-render never animate)', !C.chartAnimates({ ...drawing, drawn: true }))
check('`morph` keeps a chart easing to a new range after the draw (the Games analytics columns)', C.chartAnimates({ ...drawing, drawn: true, morph: true }))
check('the draw takes about 400–600 ms', C.CHART_DRAW_MS >= 400 && C.CHART_DRAW_MS <= 600, String(C.CHART_DRAW_MS))
check('the chart goes static only after the draw is over', C.CHART_SETTLE_MS > C.CHART_DRAW_MS)
const on = C.drawInProps(true), off = C.drawInProps(false)
check('the series props: active or not, no delay, the draw\'s duration', on.isAnimationActive === true && off.isAnimationActive === false && on.animationBegin === 0 && on.animationDuration === C.CHART_DRAW_MS)
check('the curve is spelled out (recharts\' own "ease-out" is an ease-in-out)', /^cubic-bezier\(/.test(on.animationEasing))
check('a chart on screen is in view; one below the fold is not', C.boxInView({ top: 300, bottom: 440, left: 0, right: 400 }, VIEW) && !C.boxInView({ top: 900, bottom: 1040, left: 0, right: 400 }, VIEW))

console.log('2. … and its one mechanism')
const hook = code('src/shared/components/charts/useChartDrawIn.ts')
check('the hook asks useMotion (Reduce Motion) and decides through chartAnimates', /useMotion\(\)/.test(hook) && /chartAnimates\(\{ motion, ready, seen, drawn, morph \}\)/.test(hook))
check('a chart below the fold waits for an IntersectionObserver, watched once the page has drawn (not in the commit)',
  /new IntersectionObserver\(/.test(hook) && /window\.setTimeout\(\(\) => io\.observe\(el\), WATCH_AFTER_MS\)/.test(hook) && C.CHART_WATCH_AFTER_MS >= 100 && C.CHART_WATCH_AFTER_MS <= 1000)

/** The opening tag that starts at `at` (`<Bar …>` or `<Bar … />`), braces and all. */
function openingTag(src, at) {
  let depth = 0
  for (let i = at; i < src.length; i++) {
    const ch = src[i]
    if (ch === '{') depth++
    else if (ch === '}') depth--
    else if (ch === '>' && depth === 0) return src.slice(at, i + 1)
  }
  return src.slice(at)
}
const SERIES = /<(Bar|Line|Area|Pie|Radar|RadialBar|Scatter|Funnel)\b(?![A-Za-z])/g
const chartFiles = using(/from 'recharts'/).filter(f => /<ResponsiveContainer\b/.test(code(f)))
check('every recharts chart is found (12 files)', chartFiles.length === 12, `${chartFiles.length}: ${chartFiles.join(', ')}`)
const seriesElsewhere = using(/from 'recharts'/).filter(f => !chartFiles.includes(f) && SERIES.test(code(f)))
check('no chart series outside those files', seriesElsewhere.length === 0, seriesElsewhere.join(', '))
let seriesCount = 0
for (const f of chartFiles) {
  const src = code(f)
  const name = path.basename(f)
  // The series variables this file takes from the hook: `series: draw`.
  const vars = [...src.matchAll(/series: (\w+) \} = useChartDrawIn\(/g)].map(m => m[1])
  const tags = [...src.matchAll(SERIES)].map(m => openingTag(src, m.index))
  seriesCount += tags.length
  check(`${name}: takes its draw from useChartDrawIn`, vars.length >= 1)
  const own = tags.filter(t => !vars.some(v => t.includes(`{...${v}}`)) && !/isAnimationActive=\{false\}/.test(t))
  check(`${name}: every series spreads the shared draw (or is plainly static)`, tags.length > 0 && own.length === 0, own.map(t => t.slice(0, 60)).join(' | '))
  const stray = tags.filter(t => /animationDuration=|animationEasing=|animationBegin=|isAnimationActive=\{(?!false\})/.test(t))
  check(`${name}: no series decides its own animation`, stray.length === 0, stray.map(t => t.slice(0, 60)).join(' | '))
  check(`${name}: the chart's box carries the hook's key and ref`, vars.every(v => src.includes(`key={${v}Key} ref={${v}Ref}`)))
}
check('series checked', seriesCount >= 20, String(seriesCount))
// The one draw is never spent on an empty chart: each chart file either mounts its chart only with data, or
// tells the hook when its first value is there (`ready`), or keeps easing after the draw (`morph`).
const CHART_DATA = {
  'BarLineChart.tsx': [/useChartDrawIn\(\{ ready: data\.some\(p => typeof p\[dataKey\] === 'number'\) \}\)/, '`ready`: a first value'],
  'HealthTrendChart.tsx': [/useChartDrawIn\(\{ ready: data\.some\(p => series\.some\(s => typeof p\[s\.key\] === 'number'\)\) \}\)/, '`ready`: a first value (sections mount it on an empty axis while loading)'],
  'AiCostChart.tsx': [/useChartDrawIn\(\)/, 'mounted by AiOverview only with calls', 'src/features/developer/components/ai/AiOverview.tsx', /usage\.isLoading[\s\S]{0,200}totals\.calls === 0[\s\S]{0,260}: <AiCostChart days=\{days\} \/>/],
  'MoneyChart.tsx': [/if \(empty\) return </, 'no chart for months with nothing in them'],
  'RecoveryLoadPanel.tsx': [/if \(isLoading\) return <Skeleton[\s\S]{0,80}if \(weeks\.length === 0\)/, 'skeleton while loading, a text when empty'],
  'RelativeStrengthChart.tsx': [/chartData\.length < MIN_POINTS \?/, 'no chart under the minimum of points'],
  'TrainingConsistencyCalendar.tsx': [/if \(isLoading\) return <Skeleton[\s\S]{0,80}if \(weeks\.length === 0\)/, 'skeleton while loading, a text when empty'],
  'WeeklySetsPerMuscleChart.tsx': [/chartData\.every\(w => w\.sets === 0\) \?/, 'no sparkline for a muscle with no sets'],
  'WeeklyVolumeChart.tsx': [/if \(isLoading\) return <Skeleton[\s\S]{0,80}if \(chartData\.length === 0\)/, 'skeleton while loading, a text when empty'],
  'ExerciseTrendChart.tsx': [/shown\.length < 2 \?/, 'no chart under two sessions'],
  'TgAnalyticsColumns.tsx': [/useChartDrawIn\(\{ morph: true \}\)/, '`morph`, and its cards mount it only with games to count'],
  'TgAnalyticsActivityChart.tsx': [/useChartDrawIn\(\{ morph: true \}\)/, '`morph`, and its card mounts it only with sessions'],
}
check('every chart file has its answer (12)', chartFiles.every(f => path.basename(f) in CHART_DATA) && Object.keys(CHART_DATA).length === chartFiles.length)
for (const f of chartFiles) {
  const [re, why, elsewhere, elsewhereRe] = CHART_DATA[path.basename(f)] ?? [/$^/, 'unknown']
  check(`${path.basename(f)}: the draw waits for data — ${why}`, re.test(code(f)) && (!elsewhere || elsewhereRe.test(code(elsewhere))))
}

// ─────────────────────────────────────────────────────────────────────────────
console.log('3. A headline number counts up')
const num = code('src/shared/ui/AnimatedNumber.tsx')
const tile = code('src/shared/ui/StatTile.tsx')
check('AnimatedNumber asks useMotion and shows the plain value without it', /const motion = useMotion\(\)/.test(num) && /if \(!motion \|\| !finite\) return <span/.test(num))
check('it keeps the room of the wider end, so the text beside it never moves', /widerText\(/.test(num) && /invisible \[grid-area:1\/1\]/.test(num))
check('StatTile counts a whole number up through AnimatedNumber, and shows anything else as given',
  /typeof value === 'number' && Number\.isInteger\(value\) \? <CountedFigure value=\{value\} ready=\{ready\} \/> : value/.test(tile))
check('StatTile takes `ready` (default true) and hands it to AnimatedNumber', /ready\?: boolean/.test(tile) && /className, ready = true \}: StatTileProps/.test(tile) && /<AnimatedNumber value=\{value\} ready=\{ready\} \/>/.test(tile))
check('until its first real value a counted tile keeps only the room — never a placeholder, never a count to one',
  /const \[real, setReal\] = useState\(ready\)/.test(tile) && /return real \? <AnimatedNumber[^:]*: <span className="invisible">\{value\}<\/span>/.test(tile))
// Every caller of StatTile: its tiles render only once their numbers are real, or say `ready`. A new caller is
// looked at and added here.
const TILE_CALLERS = {
  'src/features/ai/components/WeeklyReportView.tsx': [/value=\{t\.value\}/, 'its values are text (ReportTile.value: string), never counted'],
  'src/features/developer/components/ai/AiOverview.tsx': [/value=\{loading \? <Wait/, 'its values are text, a skeleton while they load, never counted'],
  'src/features/books/components/stats/StatsKpis.tsx': [/label="Streak"[^\n]*ready=\{streakReady\}[\s\S]*label="Finished"[^\n]*ready=\{booksReady\}/, 'the two tiles that depend on a second read say `ready`'],
  'src/features/games/components/PsnGameModal.tsx': [/label="Total playtime" value=\{minutes > 0 \? formatPlaytime\(minutes\) : '—'\}/, 'its values are text, never counted'],
  'src/features/games/components/SteamGameModal.tsx': [/label="Total" value=\{formatPlaytime\(game\.playtime_forever\)\}/, 'its values are text, never counted'],
  'src/features/games/popup/GameIgdb.tsx': [/label: string; value: string;/, 'its values are text (a length, a score, —), never counted'],
  'src/features/games/test-game/components/TgAnalyticsHiddenTitles.tsx': [/value=\{fmtInt\(hidden\.explicit\)\}/, 'its values are text: they grow once more when Steam and PlayStation arrive'],
  'src/features/media/components/stats/StatsParts.tsx': [/value=\{String\(s\.mine\)\}/, 'an average as text, never counted'],
  'src/features/daily/components/DayQuickRail.tsx': [/value=\{overview\.tasks\.open\} ready=\{!overview\.isLoading\}[^\n]*\n[^\n]*value=\{overview\.tasks\.done\} ready=\{!overview\.isLoading\}/, 'the day\'s two counts wait for its reads'],
  'src/features/games/test-game/components/TgAnalyticsKpis.tsx': [/value=\{value\} ready=\{ready\}/, 'they hold their place until Steam and PlayStation are read'],
  'src/features/health/components/BodyCompStatGrid.tsx': [/value=\{value\.toFixed\(meta\.decimals\)\}/, 'its values are text, never counted'],
  'src/features/health/components/body/HevyMeasurementsCard.tsx': [/value=\{<>\{fmt\(l\.value\)\}<\/>\}/, 'shown as given, never counted'],
  'src/features/health/components/workout/WorkoutStat.tsx': [/value=\{<>\{value\}<\/>\}/, 'shown as given, never counted'],
  'src/features/health/goal/EnergyGrid.tsx': [/value=\{<>\{value\}<\/>\}/, 'shown as given, never counted'],
  'src/features/recipes/components/EditFoodLogModal.tsx': [/value=\{String\(Math\.round\(nextExact\[t\.key\]\)\)\}/, 'its values are text (worked out from the entry), never counted'],
  'src/features/recipes/components/RecipeDetail.tsx': [/value=\{num\(t\.v \?\? 0\)\}/, 'its values are text from the recipe, never counted'],
  'src/features/shop/components/record/RecordStrip.tsx': [/value=\{children\}/, 'its values are amounts in words (AmountText, money), never a bare number that counts'],
  'src/features/media/components/stats/MediaStatsView.tsx': [/if \(loading\) return <Skeleton/, 'tiles only after the year review is read'],
  'src/features/shop/components/stats/StatsTiles.tsx': [/value=\{owned\.things\}/, 'rendered by ShopStatsView after its items are read'],
  'src/features/training/components/StravaTab.tsx': [/\{activities\.length > 0 && \(/, 'tiles only when there are activities'],
  'src/features/training/components/log/SessionStat.tsx': [/value=\{<>\{value\}<\/>\}/, 'shown as given, never counted'],
}
const tileCallers = using(/<StatTile\b/).filter(f => f !== 'src/shared/ui/StatTile.tsx')
check(`every StatTile caller is known (${Object.keys(TILE_CALLERS).length} files)`, tileCallers.length === Object.keys(TILE_CALLERS).length && tileCallers.every(f => f in TILE_CALLERS), tileCallers.join(', '))
for (const [f, [re, why]] of Object.entries(TILE_CALLERS)) check(`${path.basename(f)}: no placeholder number while loading — ${why}`, re.test(code(f)))
check('Books\' tiles show after the reading events are read; the streak waits for the Kobo\'s sync and the saved goal, Finished for the library',
  /if \(events\.isLoading\) return <SkeletonCard \/>/.test(code('src/features/books/components/StatsTab.tsx'))
    && /streakReady=\{!sync\.isLoading && !settings\.isPlaceholderData\} booksReady=\{!booksLoading\}/.test(code('src/features/books/components/StatsTab.tsx')))
check('Games\' tiles wait for the libraries of the view: all of them, or the retro one alone', /ready=\{!lib\.providersLoading \|\| library === 'retro'\}/.test(code('src/features/games/test-game/components/TgAnalyticsView.tsx')))
check('Shop\'s tiles show after the items are read', /if \(isLoading\) return <StatsSkeleton \/>/.test(code('src/features/shop/components/stats/ShopStatsView.tsx')))
const counters = using(/<AnimatedNumber\b/).filter(f => f !== 'src/shared/ui/AnimatedNumber.tsx')
check('the count-up is the one AnimatedNumber everywhere (no second counter)', counters.length >= 10 && using(/requestAnimationFrame\(step\)/).every(f => /AnimatedNumber|ProgressRing/.test(f)), `${counters.length} files`)

// ─────────────────────────────────────────────────────────────────────────────
console.log('4. Rows rise in as they scroll onto the screen')
const rise = rules(css, '.scroll-rise > ')
check('the class has its rule', rise.length === 1, String(rise.length))
check('every rule sits inside @supports (animation-timeline: view()) — a browser without it shows the list as before',
  rise.length > 0 && rise.every(r => r.around.some(a => /^@supports \(animation-timeline: view\(\)\)$/.test(a))), rise.map(r => r.around.join(' > ')).join(' || '))
check('…and inside prefers-reduced-motion: no-preference — under Reduce Motion the rule does not exist',
  rise.length > 0 && rise.every(r => r.around.some(a => /prefers-reduced-motion: no-preference/.test(a))))
check('…and outside every @layer', rise.every(r => !r.around.some(a => a.startsWith('@layer'))))
const main = rise.find(r => /animation:\s*scroll-rise/.test(r.body))
check('the scroll drives it: animation-timeline: view(), set after the shorthand (which would reset it)',
  !!main && /animation-timeline:\s*view\(/.test(main.body) && main.body.indexOf('animation-timeline') > main.body.indexOf('animation:'))
check('`backwards`, not `both` or `forwards`: a row that is in is let go', !!main && /animation:\s*scroll-rise[^;]*\bbackwards\b/.test(main.body) && !/\b(both|forwards)\b/.test(main.body))
check('a short range at the entering edge', !!main && /animation-range:\s*entry 0px entry \d+px/.test(main.body))
check('a list\'s first rows only: every waiting row is a layer of its own, so the count is capped',
  rise.every(r => /\.scroll-rise > :nth-child\(-n \+ \d+\)\s*$/.test(css.slice(r.at, css.indexOf('{', r.at)).trim())))
const frames = /@keyframes scroll-rise\s*\{\s*from\s*\{([^}]*)\}\s*\}/.exec(css)
const props = frames ? frames[1].split(';').map(d => d.split(':')[0].trim()).filter(Boolean) : []
check('only transform and opacity move (the layout never does)', props.length === 2 && props.includes('opacity') && props.includes('transform'), props.join(', '))
const edge = rules(css, 'main[data-app-scroller] {').find(r => /--scroll-rise-edge:/.test(r.body))
check('on the phone the range starts at the tab bar\'s top edge, for the page\'s own scroller only',
  !!main && /view\(block 0px var\(--scroll-rise-edge, 0px\)\)/.test(main.body) && !!edge
    && edge.around.some(a => /max-width: 767px/.test(a) && /pointer: coarse/.test(a) && /max-height: 499px/.test(a))
    && /--scroll-rise-edge:\s*calc\(var\(--app-tabbar-h\) \+ env\(safe-area-inset-bottom\)\)/.test(edge.body)
    && edge.around.some(a => /^@supports \(animation-timeline: view\(\)\)$/.test(a)))
const lists = using(/scroll-rise/)
const windowed = using(/useGridWindow[<(]/).filter(f => /\.tsx$/.test(f)), bare = f => code(f).replace(/\/\*[\s\S]*?\*\//g, '')
check('a list that keeps only the rows around the screen in the page (Games, Media\'s library) goes without it: its first 48 children are always those rows, so all of them would animate all the time (measured 24.12.2026)',
  ['src/features/games/test-game/page/GameGrid.tsx', 'src/features/media/components/LibraryGrid.tsx'].every(f => windowed.includes(f))
    && windowed.every(f => !/scroll-rise|\b(POSTER_GRID|DISCOVER_GRID)\b/.test(bare(f))) && !/scroll-rise/.test(/POSTER_COLUMNS = '[^']*'/.exec(code('src/features/media/components/PosterTile.tsx'))?.[0] ?? 'scroll-rise'), windowed.join(', '))
check('the long lists use the one class: media covers, Shop\'s pictures, the Books grids, the notification center',
  ['src/features/media/components/PosterTile.tsx', 'src/features/shop/components/tileKit.tsx', 'src/features/books/components/LibraryTab.tsx',
    'src/features/books/components/library/FacetView.tsx', 'src/features/notifications/components/NotificationList.tsx'].every(f => lists.includes(f)), lists.join(', '))
// Both classes set the children's `animation`: on one list the cascade would be lost. A list can get the class
// through a shared constant (POSTER_GRID), so those names count as the class too.
const riseNames = new Set()
for (let grew = true; grew;) {
  grew = false
  for (const f of SRC) for (const m of code(f).matchAll(/(?:export )?const (\w+) = ([`'"])([^\n]*)\2/g)) {
    const has = /scroll-rise/.test(m[3]) || [...riseNames].some(n => new RegExp(`\\$\\{${n}\\}`).test(m[3]))
    if (has && !riseNames.has(m[1])) { riseNames.add(m[1]); grew = true }
  }
}
check('the class constants that carry .scroll-rise are found (the poster grids)', riseNames.has('POSTER_GRID') && riseNames.has('DISCOVER_GRID'), [...riseNames].join(', '))
const riseRe = new RegExp(`scroll-rise|\\b(?:${[...riseNames].join('|')})\\b`)
const both = SRC.flatMap(f => code(f).split('\n').map((line, i) => (riseRe.test(line) && /stagger-in/.test(line) ? `${f}:${i + 1}` : null)).filter(Boolean))
check('never together with .stagger-in on one list, directly or through a class constant (both set the children\'s animation)', both.length === 0, both.join(', '))
check('index.css says so where the rule is', /Don't combine with\s+\.stagger-in on one element/.test(css))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
