#!/usr/bin/env node
/* Verification — the pure decisions behind <PageBoard> (src/shared/ui/pageBoardRules.ts)
 * and the layouts declared with it (Home, Daily's four modes).
 * Run: node scripts/verify-page-board.cjs */
require('sucrase/register')
const B = require('../src/shared/ui/pageBoardRules')
const H = require('../src/features/home/pages/homeBoard')
const { HOME_BOARD, HOME_BOARD_SPLIT, HOME_SECTIONS, HOME_GLANCE, TILE_SECTIONS } = H
const D = require('../src/features/daily/dailyBoards')
let passed = 0, failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`) }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// Page content widths at the reference viewports: viewport − sidebar − 2 × gutter.
const W = {
  phone: 402 - 32,                 // 370
  tablet: 768 - 68 - 48,           // 652
  tablet1024: 1024 - 68 - 64,      // 892 (lg gutters start at 1024)
  laptop1280: 1280 - 232 - 64,     // 984
  laptop: 1469 - 232 - 64,         // 1173
  laptopRail: 1469 - 68 - 64,      // 1337 (sidebar collapsed)
  fhd: 1920 - 232 - 64,            // 1624
  monitor: 2450 - 232 - 64,        // 2154
  monitorRail: 2450 - 68 - 64,     // 2318
}

console.log('pageStepForWidth')
check('phone → 1', B.pageStepForWidth(W.phone) === 1)
check('tablet 768 → 1', B.pageStepForWidth(W.tablet) === 1)
check('tablet 1024 → 1', B.pageStepForWidth(W.tablet1024) === 1)
check('1280 laptop → 2 (two columns, as before the board)', B.pageStepForWidth(W.laptop1280) === 2)
check('1469 laptop → 2', B.pageStepForWidth(W.laptop) === 2)
check('1469 with the sidebar folded → 2', B.pageStepForWidth(W.laptopRail) === 2)
check('1920 → 3', B.pageStepForWidth(W.fhd) === 3)
check('2450 → 4', B.pageStepForWidth(W.monitor) === 4)
check('2450 with the sidebar folded → 4', B.pageStepForWidth(W.monitorRail) === 4)
check('boundary 60rem is step 2', B.pageStepForWidth(960) === 2 && B.pageStepForWidth(959) === 1)
check('boundary 100rem is step 3', B.pageStepForWidth(1600) === 3 && B.pageStepForWidth(1599) === 2)
check('boundary 128rem is step 4', B.pageStepForWidth(2048) === 4 && B.pageStepForWidth(2047) === 3)
check('a bigger root font scales the thresholds', B.pageStepForWidth(1173, 20) === 1)
check('0 / NaN / negative → 1', B.pageStepForWidth(0) === 1 && B.pageStepForWidth(NaN) === 1 && B.pageStepForWidth(-5) === 1)

console.log('board geometry')
check('widest board is 131rem', B.BOARD_MAX_REM === 131)
check('main keeps ≥ 35rem at every step threshold', [[960, 2], [1600, 3], [2048, 4]].every(([px, tracks]) =>
  B.columnWidthPx(px, { tracks, main: '56rem' }, 0, 1) >= 35 * 16))
check('1469: main 773px + one 384px side', B.columnWidthPx(W.laptop, { tracks: 2, main: '56rem' }, 0, 1) === 773
  && B.columnWidthPx(W.laptop, { tracks: 2, main: '56rem' }, 1, 1) === 384)
check('2450: main reaches its 56rem cap', B.columnWidthPx(W.monitor, { tracks: 4, main: '56rem' }, 0, 1) === 896)
check('2450: three spanned side tracks are 1184px', B.columnWidthPx(W.monitor, { tracks: 4, main: '56rem' }, 1, 3) === 1184)
const fill = (px, tracks, main) => B.columnWidthPx(px, { tracks, main }, 0, tracks)
check('2450, 4 tracks: at most one side track (24rem) left empty', W.monitor - fill(W.monitor, 4, '56rem') <= 384,
  `left ${W.monitor - fill(W.monitor, 4, '56rem')}px`)
check('1469, 2 tracks: nothing left empty', W.laptop - fill(W.laptop, 2, '56rem') === 0)
check('template: fixed side tracks after a capped main', B.boardTemplate(3) === 'minmax(0,56rem) repeat(2,24rem)')
check('template: page-set main cap', B.boardTemplate(2, '40rem') === 'minmax(0,40rem) repeat(1,24rem)')
check('template: one track is a plain column', B.boardTemplate(1) === 'minmax(0,1fr)')

console.log('resolveBoardLayout')
const L = { 1: ['a', 'b', 'c'], 3: { columns: [['a'], { stack: ['b'], sticky: true }, ['c']] } }
check('step 1 → the stack', eq(B.resolveBoardLayout(L, 1).columns[0].stack, ['a', 'b', 'c']) && B.resolveBoardLayout(L, 1).tracks === 1)
check('step 2 undeclared → falls back to step 1', B.resolveBoardLayout(L, 2).tracks === 1)
check('step 4 undeclared → falls back to step 3 (the page stops at 3)', B.resolveBoardLayout(L, 4).tracks === 3)
check('sticky and span are normalised', eq(B.resolveBoardLayout(L, 3).columns.map(c => [c.span, c.sticky]), [[1, false], [1, true], [1, false]]))
const R = { 1: ['a', 'b', 'c'], 2: { rows: [[['a'], ['b']], [{ stack: ['c'], span: 2 }]] } }
check('rows are normalised (spans default to 1, kept per row)', eq(B.resolveBoardLayout(R, 2).rows.map(r => r.map(c => [c.stack, c.span])), [[[['a'], 1], [['b'], 1]], [[['c'], 2]]]))
check('a layout without rows has none (columns, step 1)', B.resolveBoardLayout(L, 3).rows.length === 0 && B.resolveBoardLayout(L, 1).rows.length === 0)
check('PageBoard stretches every row cell to its row and grows its last section; columns keep their own height', (() => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../src/shared/ui/PageBoard.tsx'), 'utf8')
  return src.includes("const ROW_CELL = 'gap-4 self-stretch [&>:last-child]:grow'") && src.includes('className={ROW_CELL}')
    && src.includes('className="grid items-start gap-4"') && src.includes('sections={sections} className="gap-4"')
})())
check('the `fill` column option is gone (rows replaced it)', !('fill' in B.resolveBoardLayout(L, 3).columns[0])
  && !/\bfill\?:/.test(require('fs').readFileSync(require('path').join(__dirname, '../src/shared/ui/pageBoardRules.ts'), 'utf8')))
check('span below 1 is clamped', B.resolveBoardLayout({ 1: ['a'], 2: { columns: [{ stack: ['a'], span: 0 }, []] } }, 2).columns[0].span === 1)
check('main defaults to 56rem, a layout can lower it', B.resolveBoardLayout(L, 3).main === '56rem'
  && B.resolveBoardLayout({ 1: ['a'], 2: { main: '40rem', columns: [['a'], []] } }, 2).main === '40rem')
check('keysAt reads top → columns → bottom', eq(B.keysAt({ 1: ['x'], 2: { top: ['t'], columns: [['a'], ['b']], bottom: ['z'] } }, 2), ['t', 'a', 'b', 'z']))
check('keysAt reads rows top to bottom, each left to right', eq(B.keysAt({ 1: ['x'], 2: { top: ['t'], rows: [[['a'], ['b']], [['c', 'd'], ['e']]], bottom: ['z'] } }, 2), ['t', 'a', 'b', 'c', 'd', 'e', 'z']))

console.log('validateBoardLayouts')
check('a good layout has no problems', B.validateBoardLayouts(L, ['a', 'b', 'c']).length === 0)
check('columns must cover exactly the step', B.validateBoardLayouts({ 1: ['a'], 3: { columns: [['a'], ['b']] } }).some(p => /cover 2 tracks, expected 3/.test(p)))
check('a section placed twice is caught', B.validateBoardLayouts({ 1: ['a', 'a'] }).some(p => /placed twice/.test(p)))
check('an unknown section is caught', B.validateBoardLayouts({ 1: ['q'] }, ['a']).some(p => /unknown section "q"/.test(p)))
check('an empty wide step is caught', B.validateBoardLayouts({ 1: ['a'], 2: {} }).some(p => /nothing placed/.test(p)))
check('bands alone are a valid wide step', B.validateBoardLayouts({ 1: ['a', 'b'], 2: { top: ['a'], bottom: ['b'] } }).length === 0)
check('rows alone are a valid wide step', B.validateBoardLayouts(R, ['a', 'b', 'c']).length === 0)
check('each row must cover exactly the step', B.validateBoardLayouts({ 1: ['a', 'b', 'c'], 2: { rows: [[['a'], ['b']], [['c']]] } }).some(p => /row 2 covers 1 tracks, expected 2/.test(p)))
check('an empty row is caught', B.validateBoardLayouts({ 1: ['a'], 2: { rows: [[]] } }).some(p => /row 1 covers 0 tracks/.test(p)))
check('columns and rows together are caught', B.validateBoardLayouts({ 1: ['a', 'b', 'c'], 2: { columns: [['a'], ['b']], rows: [[{ stack: ['c'], span: 2 }]] } }).some(p => /columns and rows together/.test(p)))
check('a section placed twice across rows is caught', B.validateBoardLayouts({ 1: ['a', 'b'], 2: { rows: [[['a'], ['b']], [{ stack: ['a'], span: 2 }]] } }).some(p => /"a" placed twice/.test(p)))

console.log('Home layout')
check('Home layout is valid', B.validateBoardLayouts(HOME_BOARD, HOME_SECTIONS).length === 0, B.validateBoardLayouts(HOME_BOARD, HOME_SECTIONS).join('; '))
check('Home split layout is valid', B.validateBoardLayouts(HOME_BOARD_SPLIT, HOME_SECTIONS).length === 0, B.validateBoardLayouts(HOME_BOARD_SPLIT, HOME_SECTIONS).join('; '))
for (const [name, board] of [['', HOME_BOARD], ['split ', HOME_BOARD_SPLIT]]) {
  for (const s of [1, 2, 3, 4]) {
    const keys = B.keysAt(board, s)
    const glanceOk = Object.values(HOME_GLANCE).every(alts => alts.some(k => keys.includes(k)))
    check(`${name}step ${s}: brief, now/next, tasks, transit, news and all six glance widgets are reachable`,
      // `pair` and `tasks` render the one day card (the week strip and the day's list).
      ['brief', 'transit', 'news'].every(k => keys.includes(k))
        && (keys.includes('pair') || keys.includes('tasks')) && glanceOk)
    check(`${name}step ${s}: a widget never shows beside its own tile, and no tile shows twice`,
      !(keys.some(k => TILE_SECTIONS.includes(k)) && keys.some(k => HOME_GLANCE[k]))
        && !(keys.includes('tiles') && (keys.includes('weatherTile') || keys.includes('glanceRow'))))
  }
}
console.log('Home split laptop layout (owner, 08.10.2026: no hole between the columns; 14.10.2026 and 16.10.2026: cards that line up)')
check('split step 2: row 1 = brief + the weekly report card | transit; row 2 = week | tasks (pair) | weather (large) (owner, 16.10.2026)', (() => {
  const l = B.resolveBoardLayout(HOME_BOARD_SPLIT, 2)
  return eq(l.rows.map(r => r.map(c => [c.stack, c.span])), [[[['brief', 'report'], 1], [['transit'], 1]], [[['pair'], 1], [['weatherTile'], 1]]])
})())
check('split step 2: no independent column stacks — every card above the glance row is in a row, so tops and bottoms come from the grid, never from content heights',
  B.resolveBoardLayout(HOME_BOARD_SPLIT, 2).columns.length === 0)
check('split step 2: transit and the day card are in different rows, so a tall transit stretches only the brief',
  (rows => rows.findIndex(r => r.some(c => c.stack.includes('transit'))) !== rows.findIndex(r => r.some(c => c.stack.includes('pair'))))(B.resolveBoardLayout(HOME_BOARD_SPLIT, 2).rows))
check('split step 2: the glance row starts under both rows, then the year\'s goals, then news', eq(B.resolveBoardLayout(HOME_BOARD_SPLIT, 2).bottom, ['glanceRow', 'goals', 'news']))
check('HomePage.tsx: the day card stretches with its row cell (h-full), one card — never a second list of the day', (() => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../src/features/home/pages/HomePage.tsx'), 'utf8')
  const pair = src.slice(src.indexOf('function DayCardCell'), src.indexOf('function HomeNews'))
  const card = require('fs').readFileSync(require('path').join(__dirname, '../src/features/home/components/HomeDayCard.tsx'), 'utf8')
  return pair.includes('className="h-full"') && /<HomeDayCard day=\{day\} onDay=\{onDay\} \/>/.test(pair) && /card flex h-full flex-col/.test(card)
    && !/HomeHero|TodayTasksCard/.test(src)
})())
check('the glance row lies on the split board\'s own tracks (money · watched · books · games under main, training under the side)', (() => {
  const l = B.resolveBoardLayout(HOME_BOARD_SPLIT, 2)
  return H.GLANCE_ROW_TEMPLATE === B.boardTemplate(l.tracks, l.main, l.lead)
})())
check('HomePage.tsx: the row puts money, watched, books, games in the main track and the large training tile in the side track', (() => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../src/features/home/pages/HomePage.tsx'), 'utf8')
  const row = src.slice(src.indexOf('function GlanceRow'), src.indexOf('function HeroAndTasks'))
  const order = ['<CurrencyTile />', '<RecentMediaTile />', '<BooksTile />', '<GamesTile />', '<TrainingTile large />'].map(t => row.indexOf(t))
  return row.includes('gridTemplateColumns: GLANCE_ROW_TEMPLATE') && row.includes('className="grid gap-4"') && order.every((i, n) => i > 0 && (n === 0 || i > order[n - 1]))
    && src.includes('weatherTile: <WeatherTile large />')
})())
check('the split changes step 2 only', [1, 3, 4].every(s => JSON.stringify(B.resolveBoardLayout(HOME_BOARD_SPLIT, s)) === JSON.stringify(B.resolveBoardLayout(HOME_BOARD, s))))
check('a 1280px laptop (61.5rem: main 36.5rem, week and tasks stacked) keeps all six tiles beside them', H.homeBoardFor(61.5) === HOME_BOARD)
check('just below 69rem (main 43.9rem) still stacked → all six beside', H.homeBoardFor(68.9) === HOME_BOARD)
check('from 69rem (main 44rem, week and tasks side by side) the tiles split', H.homeBoardFor(69) === HOME_BOARD_SPLIT)
check('1469 / 1795 laptops and 1920 with the sidebar open (≈ 73.6 / 91.7 / 99.9rem) split', [73.6, 91.7, 99.9].every(w => H.homeBoardFor(w) === HOME_BOARD_SPLIT))
check('phones, tablets and the 3- and 4-column steps use the board as before', [30, 59.9, 100, 128, 150].every(w => H.homeBoardFor(w) === HOME_BOARD) && H.homeBoardFor(null) === HOME_BOARD)
console.log('Home tile groups (GLANCE_GROUP_GRID)')
const G = H.GLANCE_GROUP_GRID
const colsOf = cls => cls.split(' ').filter(c => /grid-cols-/.test(c))
check('row (money, watched, books, games): 2 across, one row of 4 from 40rem', eq(colsOf(G.row), ['grid-cols-2', '@[40rem]:grid-cols-4']))
check('row: the board\'s 1rem gap, so the four tiles\' edges line up with the week\'s and the tasks\' (gap-4)', G.row.split(' ').includes('gap-4'))
check('the split starts at a main track wide enough for the row of 4 (44rem ≥ 40rem)',
  H.PAIR_SIDE_BY_SIDE_REM >= Number(G.row.match(/@\[(\d+)rem\]:grid-cols-4/)[1]))
check('all six (phone, 1280 side column): 2 across, 3 from 36rem', eq(colsOf(G.all), ['grid-cols-2', '@[36rem]:grid-cols-3']))
check('a 24rem side column (1280) keeps the six 2 across', 24 < Number(G.all.match(/@\[(\d+)rem\]:grid-cols-3/)[1]))
check('HomePage.tsx lays the groups out with GLANCE_GROUP_GRID', (() => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../src/features/home/pages/HomePage.tsx'), 'utf8')
  return src.includes('GLANCE_GROUP_GRID.all') && src.includes('GLANCE_GROUP_GRID.row')
    && !/grid-cols-\d/.test(src.slice(src.indexOf('function GlanceTiles'), src.indexOf('function HeroAndTasks')))
})())
check('step 1 keeps the phone order (brief → the weekly report card, when there is one → the day card → transit → tiles → the year\'s goals, when there are any → news)', eq(HOME_BOARD[1], ['brief', 'report', 'tasks', 'transit', 'tiles', 'goals', 'news']))
check('step 2 (laptop) uses compact tiles, the owner\'s call', B.keysAt(HOME_BOARD, 2).includes('tiles'))
check('main column is brief → the weekly report card → (week | tasks side by side) from step 2 up', [2, 3, 4].every(s => eq(B.resolveBoardLayout(HOME_BOARD, s).columns[0].stack, ['brief', 'report', 'pair'])))
check('step 3: weather column ends with games, the page-card column with books', (() => {
  const c = B.resolveBoardLayout(HOME_BOARD, 3).columns
  return eq(c[1].stack, ['weather', 'transit', 'currency', 'games']) && eq(c[2].stack, ['training', 'media', 'books'])
})())
check('news is a full-width band under the columns from step 2 up (owner, 07.10.2026), never in a column',
  [2, 3, 4].every(s => {
    const l = B.resolveBoardLayout(HOME_BOARD, s)
    return eq(l.bottom, ['goals', 'news']) && l.columns.every(c => !c.stack.includes('news')) && H.newsIsBand(s)
  }) && !H.newsIsBand(1))
check('news is last on the phone (a list) and lists more headlines as the band widens',
  HOME_BOARD[1][HOME_BOARD[1].length - 1] === 'news' && H.newsRows(1) === 8 && H.newsRows(2) < H.newsRows(3) && H.newsRows(3) < H.newsRows(4))

console.log('Daily layouts')
for (const [name, board, known] of [['Day', D.DAY_BOARD, D.DAY_SECTIONS], ['Month', D.MONTH_BOARD, D.PICKER_SECTIONS], ['Tasks', D.TASKS_BOARD, D.TASK_SECTIONS], ['Diary', D.DIARY_BOARD, D.DIARY_SECTIONS]]) {
  const problems = B.validateBoardLayouts(board, known)
  check(`${name} layout is valid`, problems.length === 0, problems.join('; '))
}
for (const s of [1, 2, 3, 4]) {
  const keys = B.keysAt(D.DAY_BOARD, s)
  check(`Day step ${s}: schedule and glance board both shown`, keys.includes('hero') && keys.includes('glance'))
}
check('Day: the quick rail only where there is room (steps 3–4)', !B.keysAt(D.DAY_BOARD, 1).includes('rail') && !B.keysAt(D.DAY_BOARD, 2).includes('rail')
  && B.keysAt(D.DAY_BOARD, 3).includes('rail') && B.keysAt(D.DAY_BOARD, 4).includes('rail'))
check('Day step 4: the glance board sits beside the schedule (owner\'s call)', (() => {
  const l = B.resolveBoardLayout(D.DAY_BOARD, 4)
  return l.columns.length === 2 && l.columns[0].stack.includes('hero') && eq(l.columns[1].stack, ['glance']) && l.columns[1].span === 3
})())
// TodaySummary's own columns (36 / 55rem) at the width the board gives it — six cards, so never a fourth.
const glanceCols = (px) => px >= 55 * 16 ? 3 : px >= 36 * 16 ? 2 : 1
{
  const src = require('fs').readFileSync(require('path').join(__dirname, '../src/features/daily/components/TodaySummary.tsx'), 'utf8')
  check('glance board: no old Nutrition card on Personal (owner, 16.10.2026 — food is the summary band since 26.10.2026) and no fourth column', !/NutritionCard/.test(src) && !/grid-cols-4/.test(src))
}
check('glance board: 1 column on a phone', glanceCols(W.phone) === 1)
check('glance board: 2 on a 768 tablet and a landscape phone', glanceCols(W.tablet) === 2 && glanceCols(852 - 48) === 2)
check('glance board: 3 on a 1024 tablet', glanceCols(W.tablet1024) === 3)
check('glance board: 3 on a 1280 laptop', glanceCols(W.laptop1280) === 3)
check('glance board: 3 at 1469 (full width)', glanceCols(W.laptop) === 3)
check('glance board: 3 at 1920 (full width under hero + rail: six cards in two full rows)', glanceCols(W.fhd) === 3)
check('glance board: 3 beside the schedule at 2450', glanceCols(B.columnWidthPx(W.monitor, { tracks: 4, main: '56rem' }, 1, 3)) === 3)
check('glance heading hidden only where the board sits beside the hero (step 4)', [1, 2, 3].every(s => !D.glanceInColumn(s)) && D.glanceInColumn(4))
// DayHero's split: the day list's timed column | Anytime from a 54rem card; stacked below.
const heroSplits = (px) => px >= 54 * 16
check('hero: a landscape phone (804px card) stacks; a 1024 tablet (892px) splits', !heroSplits(852 - 48) && heroSplits(W.tablet1024))
check('hero: splits wherever the board places it from step 2 (full band at 1280, two tracks at 1920, main at 2450)',
  heroSplits(W.laptop1280) && heroSplits(B.columnWidthPx(W.fhd, { tracks: 3, main: '56rem' }, 0, 2)) && heroSplits(B.columnWidthPx(W.monitor, { tracks: 4, main: '56rem' }, 0, 1)))
for (const [name, board] of [['Month', D.MONTH_BOARD]]) {
  check(`${name}: the picker is always shown`, [1, 2, 3, 4].every(s => B.keysAt(board, s).includes('picker') || B.keysAt(board, s).includes('pair')))
  check(`${name}: steps 3–4 show the picked day AND upcoming together`, [3, 4].every(s => ['picked', 'upcoming'].every(k => B.keysAt(board, s).includes(k))))
  // owner, 25.11.2026: "i want Bigger calendar … It should be well visible." — the calendar takes the page's width.
  check(`${name}: the calendar's track has no cap (it takes what the side panes leave)`, [2, 3, 4].every(s => B.resolveBoardLayout(board, s).main === D.PICKER_MAIN) && parseFloat(D.PICKER_MAIN) >= 131)
  for (const [px, tracks, at] of [[W.laptop, 2, 1469], [1795 - 232 - 64, 2, 1795], [W.fhd, 3, 1920], [W.monitor, 3, 2450]]) {
    const cal = B.columnWidthPx(px, B.resolveBoardLayout(board, B.pageStepForWidth(px)), 0, 1)
    check(`${name} at ${at}: the board fills the page, the calendar is the rest (${Math.round(cal)}px ≥ 44rem)`,
      Math.abs(fill(px, tracks, D.PICKER_MAIN) - px) < 1 && cal >= 44 * 16)
  }
}
const groupsAt = (s) => B.keysAt(D.TASKS_BOARD, s).flatMap(k => D.TASK_SECTION_GROUPS[k])
for (const s of [1, 2, 3, 4]) {
  const g = groupsAt(s)
  check(`Tasks step ${s}: all six groups, each exactly once`, g.length === 6 && new Set(g).size === 6)
}
check('Tasks: groups read left to right by time from step 2', [2, 3, 4].every(s => eq(groupsAt(s), ['overdue', 'openNow', 'today', 'upcoming', 'noDate', 'done'])))

// The switcher is Today · Month · Tasks · Diary (owner, 23.11.2026: "“Yesterday” “Tomorrow” “Week” Remove those.").
// The open view is in the address since 26.12.2026 (the owner answered "Yes, stay there"; verify-open-tab.cjs).
{
  const fs = require('fs'), path = require('path')
  const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/^\s*\/\/.*$/gm, '')
  const daily = src('src/features/daily/pages/DailyPage.tsx')
  const opts = /const PERIODS[^=]*=\s*\[([\s\S]*?)\]/.exec(daily)
  const labels = opts ? [...opts[1].matchAll(/label:\s*'([^']+)'/g)].map(m => m[1]) : []
  check('Personal\'s switcher: Today · Month · Tasks · Diary, the same at every width', eq(labels, ['Today', 'Month', 'Tasks', 'Diary']) && !/PHONE_PERIODS|DESKTOP_PERIODS/.test(daily), labels.join(' · '))
  check('no Yesterday / Tomorrow / Week view left in Personal (modes, periods, the week board, the week card)',
    !/'yesterday'|'tomorrow'|'week'/.test(daily) && !/WeekWidget|WEEK_BOARD|WeekPicker/.test(daily) && D.WEEK_BOARD === undefined
      && !fs.existsSync(path.join(__dirname, '../src/features/daily/components/WeekWidget.tsx')))
  check('Personal keeps its view in the address alone: no ?tab= / ?mode= and nothing saved on the device to fall back from (a ?date= opens that day\'s Today view)',
    !/searchParams\.get\('(?:tab|mode)'\)/.test(daily) && !/useRemembered|localStorage/.test(daily) && /searchParams\.get\('date'\)/.test(daily) && !/setMode|useState<Mode>/.test(daily))
  // ?date=D&view=diary (Phase 3, the day story's notice) → that day's Diary; ?view= opens the switcher's own views, any other value the day view.
  const linkFn = /function modeFromLink\([^)]*\)[^{]*\{([\s\S]*?)\n\}/.exec(daily)
  check('?view= opens Month, Tasks or the Diary, one reader; any other value the day view',
    (daily.match(/modeFromLink\(/g) ?? []).length === 2 && !!linkFn && /view === 'month' \|\| view === 'tasks' \|\| view === 'diary' \? view : 'day'/.test(linkFn[1]))
  check('the Month card has no Google calendar choice any more (Google Calendar went, 25.11.2026)',
    !/CalendarFilter/.test(src('src/features/daily/components/MonthWidget.tsx')) && !fs.existsSync(path.join(__dirname, '../src/features/calendar/components/CalendarFilter.tsx')))
}

console.log('boardWidthRem (page headers stop where the board stops)')
check('one track → no cap', B.boardWidthRem(D.MONTH_BOARD, 1) === null && B.boardWidthRem(HOME_BOARD, 1) === null)
check('Month: the uncapped calendar + one side, + two sides at 1920 and 2450', B.boardWidthRem(D.MONTH_BOARD, 2) === parseFloat(D.PICKER_MAIN) + 25 && B.boardWidthRem(D.MONTH_BOARD, 4) === parseFloat(D.PICKER_MAIN) + 50)
check('Tasks: 42rem main → 67 / 92 / 117rem', B.boardWidthRem(D.TASKS_BOARD, 2) === 67 && B.boardWidthRem(D.TASKS_BOARD, 3) === 92 && B.boardWidthRem(D.TASKS_BOARD, 4) === 117)
check('Day at step 4 is the full 131rem board', B.boardWidthRem(D.DAY_BOARD, 4) === B.BOARD_MAX_REM)
check('a non-rem main cap gives no cap', B.boardWidthRem({ 1: ['a'], 2: { main: '50%', columns: [['a'], []] } }, 2) === null)

console.log('page headers are the page\'s width (owner, 23.11.2026: one width on every page)')
{
  const fs = require('fs'), path = require('path')
  const code = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/^\s*\/\/.*$/gm, '')
  const daily = code('src/features/daily/pages/DailyPage.tsx')
  check('Personal\'s header is the page\'s width on every section — the same as every page\'s (owner, 31.10.2026: "the layout should not move"; 23.11.2026: one width on every page)',
    !/sectionsWidthRem|headerRem|maxWidth/.test(daily) && !/boardWidthRem\(MODE_BOARD\[mode\]/.test(daily))
  check('Personal\'s day line shows in every section (the header keeps its height)', /subtitle=\{<span[^>]*><DayLine\b/.test(daily))
  const settings = code('src/features/settings/pages/SettingsPage.tsx')
  check('Settings\' header is the page\'s width on every tab', !/sectionsWidthRem|headerCap|maxWidth/.test(settings) && !/boardWidthRem\(BOARD\[tab\]/.test(settings))
  const developer = code('src/features/developer/pages/DeveloperPage.tsx')
  check('Developer\'s, Projects\' and Work\'s header band are the page\'s width too: no cap on any page\'s header (owner, 23.11.2026: "using the width same in every page")',
    !/sectionsWidthRem|headerCap|maxWidth/.test(developer) && !/headerCap|projectsHeaderCapRem|max-w-\[var\(--header-cap\)\]/.test(code('src/features/projects/pages/ProjectsPage.tsx'))
      && !/headerCap|workHeaderCapRem/.test(code('src/features/work/pages/WorkPage.tsx')))
}

console.log('early steps (a lowered main takes its next track as soon as it fits)')
{
  const lowered = { 1: ['a', 'b', 'c'], 2: { main: '42rem', columns: [['a'], ['b', 'c']] }, 3: { early: true, main: '42rem', columns: [['a'], ['b'], ['c']] } }
  check('an early step starts once main at its cap and its side tracks fit: 42 + 2 × 25 = 92rem', B.stepStartRem(lowered, 3) === 92)
  check('a step that isn\'t early starts at the page\'s threshold', B.stepStartRem(lowered, 2) === 60 && B.stepStartRem(HOME_BOARD, 3) === 100 && B.stepStartRem(HOME_BOARD, 4) === 128)
  check('the board steps early, the page doesn\'t', B.boardStepForWidth(92 * 16, lowered) === 3 && B.boardStepForWidth(92 * 16 - 1, lowered) === 2 && B.pageStepForWidth(92 * 16) === 2)
  check('a board without an early step steps with the page at every width', Object.values(W).concat([959, 960, 1599, 1600, 2047, 2048]).every(px =>
    [HOME_BOARD, D.MONTH_BOARD, D.TASKS_BOARD, D.DAY_BOARD].every(b => B.boardStepForWidth(px, b) === B.pageStepForWidth(px))))
  check('validate: early needs a main cap in rem', B.validateBoardLayouts({ 1: ['a'], 3: { early: true, main: '60%', columns: [['a'], [], []] } }).some(p => /early needs a main cap in rem/.test(p)))
  check('validate: early on a 56rem main gains nothing (106rem > 100rem) and is refused', B.validateBoardLayouts({ 1: ['a'], 3: { early: true, columns: [['a'], [], []] } }).some(p => /early starts no sooner/.test(p)))
  check('validate accepts an early step on a lowered main', B.validateBoardLayouts(lowered).length === 0)
  check('no header cap over a board that may already be wider than the page\'s step says', B.boardWidthRem(lowered, 2) === null && B.boardWidthRem(lowered, 3) === 92)
}

console.log('steady page headers (owner, 31.10.2026 and 03.11.2026: a section switch never reshapes, moves or resizes the bar)')
{
  const fs = require('fs'), path = require('path')
  const root = path.join(__dirname, '..')
  // Source without line and JSX comments, so a comment can't pass or fail a check.
  const code = f => fs.readFileSync(path.join(root, f), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  /** The page header's JSX: from `<PageHeader` to its `</PageHeader>`, or to the `/>` closing a self-closing one. */
  function headerOf(src) {
    const at = src.indexOf('<PageHeader')
    if (at < 0) return ''
    const indent = /([ \t]*)$/.exec(src.slice(0, at))[1]
    const ends = [src.indexOf('</PageHeader>', at), src.indexOf(`\n${indent}/>`, at)].filter(i => i >= 0)
    return src.slice(at, ends.length ? Math.min(...ends) : undefined)
  }
  const SWITCH = /role="tablist"|<SegmentedControl\b|<PageTabs\b|SectionTabs\b|className="pill-tab/
  // Every page whose header holds a section switch, and how its bar keeps one size, the same lines and the
  // same places in every section. A new one fails here until it is listed (and checked in a browser).
  const PAGES = {
    'src/features/books/pages/BooksPage.tsx': 'only the tabs',
    'src/features/daily/pages/DailyPage.tsx': 'the page\'s width on every section, a steady one-line title',
    'src/features/developer/pages/DeveloperPage.tsx': 'every tab is the same list + detail board',
    'src/features/football/pages/FootballPage.tsx': 'a filter: the same pills in every view',
    'src/features/games/test-game/page/GamesHeader.tsx': 'the tabs, ⋯ and Add game, the same on every screen',
    'src/features/health/pages/HealthPage.tsx': 'only the tabs (the range bar sits under the bar)',
    'src/features/media/pages/MediaPage.tsx': 'only the switch',
    'src/features/projects/pages/ProjectsPage.tsx': 'the page\'s width on every status, the counts on every status',
    'src/features/recipes/pages/RecipesPage.tsx': 'each tab\'s controls in one SteadySlot',
    'src/features/settings/pages/SettingsPage.tsx': 'the page\'s width on every tab',
    'src/features/shop/pages/ShopPage.tsx': 'Owned\'s own controls under the bar on a phone, in its row from a tablet',
    'src/features/training/pages/TrainingPage.tsx': 'the tabs\' own views in one SteadySlot after the tabs; on a phone the six tabs alone',
  }
  // Section-only header parts that are allowed, with why: they share a row that already has its height.
  const ALLOWED = {
    'src/features/shop/pages/ShopPage.tsx': [
      /\{view === 'owned' && !isPhone && ownedTabs\(false\)\}/g, // Things | Stats: the same height as the view switch beside it
      /\{view === 'owned' && !isPhone && ownedWays\}/g, // Owned's other ways in (two icons), at the right end of the same row
    ],
  }
  const pages = fs.readdirSync(path.join(root, 'src/features')).flatMap(feature => {
    const dir = path.join(root, 'src/features', feature, 'pages')
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.tsx')).map(f => `src/features/${feature}/pages/${f}`) : []
  }).concat('src/features/games/test-game/page/GamesHeader.tsx') // the Games page keeps its header beside the page
  const withSwitch = pages.filter(f => SWITCH.test(headerOf(code(f))))
  check('every page with a section switch in its header is listed (a new one: list it, check it at 402 / 1469 / 2450)',
    withSwitch.every(f => f in PAGES), withSwitch.filter(f => !(f in PAGES)).join(', '))
  check('every listed page still has its switch', Object.keys(PAGES).every(f => withSwitch.includes(f)), Object.keys(PAGES).filter(f => !withSwitch.includes(f)).join(', '))
  // A part rendered only for one section (`{tab === 'log' && …}`, `view === 'owned' ? <…> : …`) adds or drops a row.
  const SECTION_ONLY = /\{\s*\w+\s*[!=]==\s*'[\w-]+'\s*&&|\b\w+\s*[!=]==\s*'[\w-]+'\s*\?\s*</g
  for (const [f, how] of Object.entries(PAGES)) {
    const src = code(f)
    const name = path.basename(f, '.tsx')
    let header = headerOf(src)
    for (const re of ALLOWED[f] ?? []) header = header.replace(re, '')
    check(`${name} (${how}): its header width never comes from the open section's board`, !/boardWidthRem\(\s*\w+\[/.test(src))
    const only = header.match(SECTION_ONLY) ?? []
    check(`${name}: nothing in its header shows for one section only (a SteadySlot keeps its room on the others)`, only.length === 0, only.join(' · '))
  }
  const training = code('src/features/training/pages/TrainingPage.tsx')
  const trainingHeader = headerOf(training)
  check('Training: Log\'s and Library\'s views sit in one SteadySlot right after the tabs, Sync at the far right',
    /<PageTabs label="Training sections"[\s\S]*\{!phone && <SteadySlot[^>]*show=\{viewsShown\} items=\{views\}[\s\S]*\{!phone && <div className="ml-auto[^>]*><HevySyncButton/.test(trainingHeader) && /const views = \{\s+log:[\s\S]*?library:/.test(training) && /viewSlotOf\(tab\)/.test(training))
  check('Training: on a phone the bar is the tabs alone on every tab; Log and Library carry their views and Sync under it', /<\/PageHeader>\s+\{phone && viewsShown && \(\s+<div[^>]*>\{views\[viewsShown\]\}<HevySyncButton \/><\/div>/.test(training))
  const Tt = require('../src/features/training/pages/trainingTabs')
  check('Training: the views slot shows Log\'s and Library\'s views and stays empty on the other tabs', Tt.viewSlotOf('log') === 'log'
    && Tt.viewSlotOf('library') === 'library' && Tt.TRAINING_TABS.filter(t => t.id !== 'log' && t.id !== 'library').every(t => Tt.viewSlotOf(t.id) === null))
  const food = code('src/features/recipes/pages/RecipesPage.tsx')
  check('Food: every tab\'s controls in one SteadySlot (Today, Library, the rest), so a phone keeps its second row on every tab',
    /<SteadySlot[\s\S]*today:[\s\S]*library:[\s\S]*other:/.test(headerOf(food)) && !/max-sm:hidden'\)/.test(food) && !/phoneRowless/.test(food))
  const shop = code('src/features/shop/pages/ShopPage.tsx')
  // Step B (10.11.2026): the bar's one ⋯ (Stores and rules; Owned's other ways in) is on every view, so it never reshapes it.
  check('Shop: on a phone Owned\'s Things | Stats sit under the bar, never in it; the bar\'s one ⋯ is on every view',
    !/ownedTabs\(true\)/.test(headerOf(shop)) && /<\/PageHeader>\s*\{view === 'owned' && isPhone && \([\s\S]*ownedTabs\(true\)/.test(shop)
      && /<ShopNeedsALook[^>]*\/>\s*\{moreMenu\}/.test(headerOf(shop)))
  const projects = code('src/features/projects/pages/ProjectsPage.tsx')
  // While loading, the count is the one remembered from the last load (useRememberedCount, THEME.md §5).
  check('Projects: the open status keeps its count (a label that changed on a switch moved every tab)', !/s !== status/.test(projects))
  const slot = code('src/shared/ui/SteadySlot.tsx')
  check('SteadySlot: every item in one grid cell, the hidden ones invisible and inert (no focus, no screen reader)',
    /col-start-1 row-start-1/.test(slot) && /k !== show && 'invisible'/.test(slot) && /inert=\{k !== show\}/.test(slot))
  check('the shell keeps a stable scrollbar gutter with a mouse (a section too short to scroll no longer widens the page)',
    /\[@media\(pointer:fine\)\]:\[scrollbar-gutter:stable\]/.test(code('src/app/shell/AppShell.tsx')))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
