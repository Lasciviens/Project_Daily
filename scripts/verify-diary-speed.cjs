#!/usr/bin/env node
/*
 * Verification — how Personal → Diary loads (owner, 22.12.2026: "Diary still takes long time to load. Dont we have
 * the whole data already? What does it processing so much? Research for fixing those loading times."; the owner
 * picked the lead's fix "A + B + C"):
 *   A  the list shows once the day's own reads have answered — never held by the comparisons' reads; their lines
 *      land in the room the device remembers (src/features/diary/usualRoom.ts);
 *   B  a day's dose facts are two reads side by side, asked only by an account that has schedules;
 *   C  the day before the shown one is read ahead, unless the device holds it, when the shown day has landed and the page is quiet, only
 *      with the hooks' own exported query options and ranges (diaryDayReads.ts, diaryRanges.ts, readAheadRules.ts).
 * Runs the real modules through sucrase under Europe/Oslo; the reads module and the dose read run against stand-ins
 * for the hooks and the database client.
 *
 *   Run:  node scripts/verify-diary-speed.cjs
 */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const Module = require('module')
const R = require('../src/features/diary/usualRoom')
const A = require('../src/features/diary/readAheadRules')
const G = require('../src/features/diary/diaryRanges')
const C = require('../src/features/diary/dayCompare')
const { buildDiary, diaryHighlights } = require('../src/features/diary/diaryTimeline')
const { COMPARE } = C

let passed = 0, failed = 0
function eq(got, want, name) {
  const key = v => JSON.stringify(v, (_k, x) => (x instanceof Set ? [...x] : x))
  const g = key(got), w = key(want)
  if (g === w) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name} — got ${g}, want ${w}`) }
}
const ok = (cond, name) => eq(!!cond, true, name)
const root = path.join(__dirname, '..')
const src = p => fs.readFileSync(path.join(root, p), 'utf8')
/** A file's code: no comments (a rule is checked in what runs, never in what is said about it). */
const code = p => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
const nextTask = () => new Promise(r => setTimeout(r, 0))
const wait = ms => new Promise(r => setTimeout(r, ms))

async function main() {
  // ── A1. The room kept for the lines that land late (usualRoom.ts) ───────────────────────────────────────────────
  console.log('\nA · the list waits for the day\'s own reads; the comparisons\' lines land in kept room')
  const ALL = ['nights', 'steps', 'workouts', 'workDays']
  const row = (key, kind, compare = null) => ({ key, kind, compare })
  const landedRows = [row('sleep', 'sleep', '40 min less than usual'), row('food:1', 'food'), row('training:a', 'training'), row('training:b', 'training', '12 min longer than usual'),
    row('training:c', 'training', '20 min shorter than usual'), row('work:wk', 'work', 'in 40 min later than usual'), row('health', 'health', 'most this week')]
  const bare = landedRows.map(r => ({ ...r, compare: null }))
  const hl = kinds => kinds.map((kind, i) => ({ key: `${kind}:${i}`, kind }))
  const shown = R.usualLinesShown(landedRows, hl(['steps-best', 'started']))
  eq(shown, 1 + 2 + 4 + 16 + 32, 'a landed day is one number: a bit for the night, the health row, the job\'s day, each of the first two workouts with a comparison, and each highlight that needs the weeks before (a first time is not one)')
  ok(Number.isInteger(shown) && shown <= 255 && R.usualLinesShown(landedRows, hl(['steps-best', 'sleep-longest', 'work-long', 'started'])) <= 255, '…never more than the layout memory holds as a number (≤ 400)')
  eq(R.usualLinesShown(bare, []), 0, 'a day with none of them is 0')
  eq(R.usualRoom(shown, bare, [], ALL), { rows: ['sleep', 'health', 'work:wk', 'training:b'], highlights: ['steps-best'] },
    'while every comparison\'s read is on its way: a line is kept under exactly the rows that showed one (the second workout, not the first; a third keeps none), and one for the highlight')
  eq(R.usualRoom(shown, bare, [], []), { rows: [], highlights: [] }, 'nothing is kept once every read has answered (a day that changed leaves no empty line)')
  eq(R.usualRoom(undefined, bare, [], ALL), { rows: [], highlights: [] }, 'a first visit keeps nothing (THEME.md §5: a part only some data shows keeps no room on a first visit)')
  eq([0, -1, 2.5, 256, 4000, NaN].map(n => R.usualRoom(n, bare, [], ALL).rows.size + R.usualRoom(n, bare, [], ALL).highlights.length), [0, 0, 0, 0, 0, 0],
    'a remembered number that is not one of ours keeps nothing (the device\'s storage is input)')
  eq(R.usualRoom(shown, bare, [], ['steps']), { rows: ['health'], highlights: ['steps-best'] }, 'each line waits for its own read only: with the steps still coming, the health row\'s line and the steps highlight')
  eq(R.usualRoom(shown, bare, [], ['nights', 'workouts', 'workDays']), { rows: ['sleep', 'work:wk', 'training:b'], highlights: [] }, '…and the rest once the steps are in')
  eq(R.usualRoom(shown, bare.map(r => (r.key === 'sleep' ? { ...r, compare: '40 min less than usual' } : r)), [], ALL).rows.has('sleep'), false, 'a row that has its comparison keeps no second line')
  eq(R.usualRoom(shown, bare.filter(r => r.kind !== 'work'), [], ALL).rows, ['sleep', 'health', 'training:b'], 'a row that is not there today keeps none')
  const allHl = R.usualLinesShown([], hl(['steps-best', 'sleep-longest', 'work-long']))
  eq(R.usualRoom(allHl, [], hl(['work-long']), ALL).highlights, ['steps-best', 'sleep-longest'], 'a highlight already there (a work day of 9 hours is long on its own) keeps no line')
  eq(R.usualRoom(allHl, [], hl(['started', 'started', 'started']), ALL).highlights, ['steps-best'], 'never more lines than the box holds (4), and never in place of a highlight that is there')
  eq(R.usualRoom(allHl, [], hl(['started', 'started', 'started', 'started']), ALL).highlights, [], '…a full box keeps none')
  eq(R.highlightLines(hl(['work-long', 'started']), ['sleep-longest', 'steps-best']).map(l => `${l.kind}${l.room ? ' (kept)' : ''}`),
    ['steps-best (kept)', 'sleep-longest (kept)', 'work-long', 'started'], 'a kept line stands where its highlight will (the highlights\' own order), so the ones already there don\'t move when it lands')
  eq(R.highlightLines(hl(['steps-best', 'started']), ['work-long']).map(l => `${l.kind}${l.room ? ' (kept)' : ''}`), ['steps-best', 'work-long (kept)', 'started'], '…also between two that are there')
  eq(R.highlightLines(hl(['started', 'started']), []).map(l => [l.key, l.room]), [['started:0', false], ['started:1', false]], 'with nothing kept the highlights are as they were, in their order')

  // The same day built twice by the real rules — with nothing of the weeks before, then with all of it: what the
  // device kept is exactly what lands.
  {
    const DAY = '2026-10-28'
    const base = { day: DAY, meals: [], workouts: [], watches: [], reading: [], bookTitles: new Map(), tasksDone: [], planned: [], lastPlayed: null }
    const st = (date, value) => ({ date, value })
    const steps = ['01', '02', '05', '06', '07', '08', '09', '12', '13', '14', '26', '27'].map(d => st(`2026-10-${d}`, 6000))
    const nights = ['01', '02', '03', '04', '05', '06', '07', '08'].map(d => ({ date: `2026-10-${d}`, total: 7 }))
    const hw = (id, date, minutes) => ({ id, title: 'Lower B', routine_id: 'r1', start_time: `${date}T16:00:00Z`, minutes })
    const sessions = [hw('a', '2026-10-07', 50), hw('b', '2026-10-14', 52), hw('c', '2026-10-21', 54)]
    const wd = (date, inT, outT) => ({ schedule_block_id: 'wk', occurrence_date: date, status: 'done', details: { category: 'work', where: 'office', in: inT, out: outT } })
    const workDays = ['2026-10-14', '2026-10-15', '2026-10-20', '2026-10-21', '2026-10-22'].map(d => wd(d, '08:00', '15:00'))
    const plan = { id: 'wk', title: 'Acme', category: 'work', is_job: true, start_time: '08:00:00', days_of_week: [3] }
    const done = { id: 'wt', title: 'Acme', completed_at: null, schedule_block_id: 'wk', occurrence_date: DAY, status: 'done', details: { category: 'work', where: 'office', in: '08:00', out: '16:30' } }
    const input = { ...base, today: '2026-11-05', readingFrom: '2026-07-01',
      health: { steps: 15210, activeKcal: null, restingHr: null, hrv: null }, sleep: { total: 8.67, bed: '22:30', wake: '07:10', manual: false },
      repeats: [plan], repeatDays: [done], tasksDone: [done],
      workouts: [{ id: 'w', title: 'Lower B', routine_id: 'r1', start_time: '2026-10-28T17:30:00Z', minutes: 75 }],
      reading: [{ book_id: 'b1', started_at: '2026-10-28T20:00:00Z', duration_seconds: 1200 }], bookTitles: new Map([['b1', 'Dune']]) }
    const full = { ...input, history: { steps, nights, workouts: sessions, workDays } }
    const rowsFull = buildDiary(full), hlFull = diaryHighlights(full)
    const rowsBare = buildDiary({ ...input, history: {} }), hlBare = diaryHighlights({ ...input, history: {} })
    eq(rowsBare.map(r => r.key), rowsFull.map(r => r.key), 'the comparisons\' reads change no row and no order: the same rows with and without them (so the list can show before they land)')
    eq(rowsBare.every(r => !r.compare) && hlBare.every(h => h.kind === 'started'), true, '…without them no row says "than usual" and only a first time is a highlight (never a guess)')
    eq(rowsFull.filter(r => r.compare).map(r => r.kind), ['sleep', 'work', 'training', 'health'], 'with them the night, the job\'s day, the workout and the health row each carry a comparison')
    const room = R.usualRoom(R.usualLinesShown(rowsFull, hlFull), rowsBare, hlBare, ALL)
    eq([...room.rows].sort(), rowsFull.filter(r => r.compare).map(r => r.key).sort(), 'the room kept on the next visit is exactly the rows whose comparison lands')
    eq(R.highlightLines(hlBare, room.highlights).map(l => l.kind), hlFull.map(h => h.kind), '…and the highlights box holds its final lines in their final order from the start')
    eq(R.highlightLines(hlBare, room.highlights).filter(l => !l.room).map(l => l.key), hlBare.map(h => h.key), '…with every highlight that is already there still shown')
  }

  // ── A2. The gate in the hook and the card ───────────────────────────────────────────────────────────────────────
  {
    const hook = code('src/features/diary/hooks/useDiaryDay.ts')
    const sources = /const sources: DiarySource\[\] = \[([\s\S]*?)\n {2}\]/.exec(hook)?.[1] ?? ''
    const loading = [...sources.matchAll(/loading: ([\s\S]*?),\s*\n?\s*failed:/g)].map(m => m[1])
    eq(loading.length, 11, 'the list names its 11 sources')
    eq(loading.filter(l => /nightsQ|stepsQ|pastWorkouts|pastTasks/.test(l)), [], 'no source\'s loading counts a comparison\'s read (the nights, the month\'s steps, 8 weeks of workouts, 6 weeks of tasks): the list never waits for them')
    eq(['nightsQ.isError', 'stepsQ.isError', 'pastWorkouts.isError', 'pastTasks.isError'].filter(f => !sources.includes(f)), [], '…a failed one is still named under its feature, as before')
    ok(/const held = \(q: \{ isLoading: boolean; isPlaceholderData: boolean \}\) => q\.isLoading \|\| q\.isPlaceholderData/.test(hook), 'a read that keeps the last range\'s answer has not answered for this day until that is gone')
    eq(['sleep', 'steps', 'energy', 'rhr', 'hrv', 'weight', 'appleWorkouts', 'workouts', 'activitiesQ'].filter(q => !new RegExp(`held\\(${q}\\)`).test(sources)), [],
      '…every day read that does so is held: Health\'s windows, the weight, the Watch\'s workouts, Hevy\'s and Strava\'s day (a row never shows the day before\'s number)')
    ok(/const nightsWait = held\(nightsQ\), stepsWait = held\(stepsQ\), workoutsWait = held\(pastWorkouts\), workWait = pastTasks\.isLoading/.test(hook)
      && /return \{ rows, highlights, summary, sources, waiting \}/.test(hook), 'the comparisons\' reads still on their way are named apart (`waiting`)')
    ok(/nights: nightsQ\.data && !nightsQ\.isPlaceholderData \? nightsQ\.data\.nights : null/.test(hook) && /steps: stepsQ\.data && !stepsQ\.isPlaceholderData \? stepsQ\.data : null/.test(hook)
      && /workouts: pastWorkouts\.data && !pastWorkouts\.isPlaceholderData/.test(hook) && /workDays: pastTasks\.data \?\? null/.test(hook),
      'a comparison\'s read that has not answered for this day is passed as null: its rule says nothing (never the day before\'s)')
    ok(/const r = useMemo\(\(\) => diaryDayRanges\(day, today\), \[day, today\]\)/.test(hook) && /const win = r\.win\b/.test(hook) && /useStravaActivities\(r\.activities\)/.test(hook)
      && /useSleepData\(r\.sleepFrom, r\.usualTo\)/.test(hook) && /useHealthDaily\('step_count', r\.stepsFrom, r\.usualTo\)/.test(hook)
      && /useHevyWorkoutsRange\(r\.workoutsFrom, day\)/.test(hook) && /tasksByMonthQuery\(r\.workFrom, r\.workTo\)/.test(hook), 'the hook asks with the shared ranges (diaryRanges)')
    const checks = code('src/features/diary/hooks/useDayCheckFacts.ts')
    ok(/const r = useMemo\(\(\) => dayCheckRanges\(day, today\), \[day, today\]\)/.test(checks) && /useSleepData\(r\.sleepFrom, day\)/.test(checks)
      && /useHevyWorkoutsRange\(r\.workoutsFrom, r\.workoutsTo, \{ enabled: past \}\)/.test(checks) && /useStravaActivities\(r\.activities, \{ enabled: past \}\)/.test(checks), '…and so does Check your day')

    const view = code('src/features/diary/components/DiaryView.tsx')
    ok(/const \{ rows, highlights, summary, sources, waiting \} = useDiaryDay\(day\)\s+const loading = sources\.some\(x => x\.loading\)/.test(view), 'the card\'s loading is its sources\' alone')
    ok(/\{loading \? \(\s*<div className="flex flex-col gap-2">/.test(view) && !/waiting\.length[^\n]*\? \(\s*<div/.test(view), '…and only that shows the loading bars: the rows are drawn while comparisons are still coming')
    ok(/const landed = !loading && waiting\.length === 0/.test(view) && /const room = useUsualRoom\(day, rows, highlights, waiting, landed && !failed\.length\)/.test(view),
      'the day\'s late lines are learned only once the whole day has landed and nothing failed')
    ok(/<KeepRoom ids=\{\[`diary-timeline:\$\{day\}`, 'diary-timeline'\]\} loading=\{loading\} first=\{33\} remember=\{landed && !failed\.length\}>/.test(view),
      'the card keeps its last height while the day\'s reads come, and learns it only with the comparisons in')
    ok(/compareRoom: room\.rows\.has\(r\.key\)/.test(view) && /highlights=\{highlightLines\(highlights, room\.highlights\)\}/.test(view), 'the kept lines go to the one list')
    const list = code('src/features/diary/components/HappenedList.tsx')
    ok(/\{r\.compare \? <span className="block pl-6 text-meta text-fg-muted">\{r\.compare\}<\/span>\s+: r\.compareRoom \? <span aria-hidden className="block pl-6 text-meta">\{NBSP\}<\/span> : null\}/.test(list),
      'a kept comparison line is the comparison\'s own line, empty and not read aloud — the same height')
    ok(/h\.room \? \(\s*<li key=\{h\.key\} aria-hidden className="flex min-w-0 items-start gap-2 text-body">\s*<span className="h-5 w-4 shrink-0" \/>\s*<span className="min-w-0 flex-1">\{NBSP\}<\/span>/.test(list),
      '…and a kept highlight line the highlight\'s own line, empty')
    const month = code('src/features/daily/components/MonthDayHappened.tsx')
    ok(!/compareRoom|highlightLines|useUsualRoom/.test(month), 'the Month\'s picked day keeps no such room (it has no comparisons)')
    const hookRoom = code('src/features/diary/hooks/useUsualRoom.ts')
    ok(/const key = `diary-usual:\$\{day\}`/.test(hookRoom) && /if \(landed && \(shown > 0 \|\| rememberedLayout\(key\) !== undefined\)\) rememberLayout\(key, shown\)/.test(hookRoom),
      'the memory is the app\'s layout memory, one short key per day; a day with no late line is not written, only corrected')
    ok(/forgetLayouts/.test(src('src/security/accountState.ts')), '…and it goes at sign-out with the rest of the layout memory')
  }

  // ── B. A day's dose facts: two reads side by side; only an account with schedules asks ──────────────────────────
  console.log('\nB · the supplements\' reads')
  {
    /** A database client whose answers are given by hand: every read notes its table and waits for `answer(table)`. */
    function fakeClient() {
      const asked = [], waiting = new Map()
      const from = table => {
        const q = { table, ranges: [] }
        const builder = new Proxy({}, {
          get(_t, name) {
            if (name === 'then') return (res, rej) => { asked.push(table); return new Promise(r => { const list = waiting.get(table) ?? []; list.push(r); waiting.set(table, list) }).then(res, rej) }
            return (...args) => { if (name === 'range') q.ranges.push(args); return builder }
          },
        })
        return builder
      }
      const answer = (table, value) => { const list = waiting.get(table) ?? []; const r = list.shift(); if (!r) throw new Error(`nothing asked of ${table}`); r(value) }
      return { supabase: { from }, asked, answer }
    }
    function loadApi(client) {
      const load = Module._load
      Module._load = function (request, parent, isMain) {
        if (/integrations\/supabase\/client$/.test(request)) return { supabase: client.supabase }
        if (/shared\/utils\/requireUser$/.test(request)) return { requireUser: async () => ({ id: 'u' }) }
        return load.call(this, request, parent, isMain)
      }
      const file = require.resolve('../src/features/supplements/api/supplementsApi.ts')
      delete require.cache[file]
      try { return require(file) } finally { Module._load = load; delete require.cache[file] }
    }
    const takenRow = { id: 'e1', supplement_schedule_id: 's1', date: '2026-12-21', dose_time: '08:00:00', created_at: '2026-12-21T07:05:00Z', calories: 0 }
    const stateRow = { schedule_id: 's1', dose_date: '2026-12-21', dose_time: '20:00:00', skipped_at: '2026-12-21T21:00:00Z', snoozed_until: null, last_reminded_at: null, reminders_sent: 1 }
    {
      const c = fakeClient(); const api = loadApi(c)
      const read = api.fetchDoseFacts('2026-12-21', '2026-12-21')
      await nextTask()
      eq([...c.asked].sort(), ['food_log_entries', 'supplement_dose_state'], 'both reads are out before either has answered: one round trip, not two')
      c.answer('supplement_dose_state', { data: [stateRow], error: null })
      c.answer('food_log_entries', { data: [takenRow, { ...takenRow, id: 'e2', dose_time: null }], error: null })
      const facts = await read
      eq([facts.taken.map(t => t.id), facts.states.map(s => `${s.schedule_id} ${s.dose_time} ${s.reminders_sent}`)], [['e1'], ['s1 20:00:00 1']], 'the answer is the same as before: the taken lines with a dose time, and the states')
    }
    {
      const c = fakeClient(); const api = loadApi(c)
      const read = api.fetchDoseFacts('2026-12-01', '2026-12-21')
      await nextTask()
      c.answer('food_log_entries', { data: Array.from({ length: 1000 }, (_, i) => ({ ...takenRow, id: `p${i}` })), error: null })
      await nextTask(); await nextTask()
      eq(c.asked.filter(t => t === 'food_log_entries').length, 2, 'a full page of taken lines asks for the next one, as before')
      c.answer('food_log_entries', { data: [takenRow], error: null }); c.answer('supplement_dose_state', { data: [], error: null })
      eq((await read).taken.length, 1001, '…and every page is in the answer')
    }
    {
      const c = fakeClient(); const api = loadApi(c)
      const read = api.fetchDoseFacts('2026-12-21', '2026-12-21'); await nextTask()
      c.answer('food_log_entries', { data: null, error: { code: '42703', message: 'column food_log_entries.supplement_schedule_id does not exist' } })
      c.answer('supplement_dose_state', { data: null, error: { code: '500', message: 'boom' } })
      eq(await read, { taken: [], states: [] }, 'before migration 160 (no such column) the answer is empty, whatever the states\' read says — as before')
    }
    {
      const c = fakeClient(); const api = loadApi(c)
      const read = api.fetchDoseFacts('2026-12-21', '2026-12-21'); await nextTask()
      c.answer('supplement_dose_state', { data: null, error: { code: '42P01', message: 'relation "supplement_dose_state" does not exist' } })
      c.answer('food_log_entries', { data: [takenRow], error: null })
      eq(await read, { taken: [{ id: 'e1', supplement_schedule_id: 's1', date: '2026-12-21', dose_time: '08:00:00', created_at: '2026-12-21T07:05:00Z', calories: 0 }], states: [] }, 'a missing states table reads as no states, as before')
    }
    {
      const c = fakeClient(); const api = loadApi(c)
      const boom = { code: '57014', message: 'canceling statement due to statement timeout' }
      // Each read's outcome is taken at once, so the only rejection left unhandled would be one inside the read itself.
      const outcome = p => p.then(value => ({ status: 'fulfilled', value }), reason => ({ status: 'rejected', reason }))
      const unhandled = []
      const note = e => unhandled.push(e)
      process.on('unhandledRejection', note)
      const a = outcome(api.fetchDoseFacts('2026-12-21', '2026-12-21')); await nextTask()
      c.answer('supplement_dose_state', { data: [], error: null }); c.answer('food_log_entries', { data: null, error: boom })
      const b = outcome(api.fetchDoseFacts('2026-12-21', '2026-12-21')); await nextTask()
      c.answer('supplement_dose_state', { data: null, error: boom }); c.answer('food_log_entries', { data: [takenRow], error: null })
      const both = outcome(api.fetchDoseFacts('2026-12-21', '2026-12-21')); await nextTask()
      c.answer('supplement_dose_state', { data: null, error: boom }); c.answer('food_log_entries', { data: null, error: boom })
      const [ra, rb, rc] = await Promise.all([a, b, both])
      await wait(20)
      process.off('unhandledRejection', note)
      eq([ra.status, ra.reason === boom, rb.status, rb.reason === boom, rc.status], ['rejected', true, 'rejected', true, 'rejected'], 'a failed read of either kind fails the facts with its own error, never an empty answer')
      eq(unhandled.length, 0, '…and when both fail, the second failure is nobody\'s unhandled error')
    }
    const hooks = code('src/features/supplements/hooks/useSupplements.ts')
    ok(/const facts = useDoseFacts\(date, date, \(schedules\.data\?\.length \?\? 0\) > 0\)/.test(hooks), 'the day\'s facts are asked only with schedules known and not empty: an account with none never asks for them')
    ok(/export const doseFactsQuery = \(from: string, to: string\) => queryOptions\(\{\s+queryKey: qk\.supplements\.facts\(from, to\),\s+queryFn: \(\) => fetchDoseFacts\(from, to\),\s+staleTime: STALE\.live,/.test(hooks)
      && /return useQuery\(\{ \.\.\.doseFactsQuery\(from, to\), enabled \}\)/.test(hooks) && /return useQuery\(supplementSchedulesQuery\(\)\)/.test(hooks), 'the hooks read with their exported options (one copy of each key and read)')
    const users = ['src/features/supplements/components/SupplementDosesCard.tsx', 'src/features/supplements/modals/SupplementDoseEntityModal.tsx', 'src/features/diary/hooks/useDayCheckFacts.ts', 'src/features/diary/hooks/useDiaryDay.ts']
    eq(users.filter(f => !/useSupplementDoses\(/.test(code(f))), [], 'every way to a day\'s doses is the one hook: Food\'s card, the dose popup, Check your day, the Diary')
  }

  // ── C. The day before is read ahead ─────────────────────────────────────────────────────────────────────────────
  console.log('\nC · the day before the shown one is read ahead')
  eq([A.readAheadDay('2026-12-22'), A.readAheadDay('2026-12-01'), A.readAheadDay('2027-01-01'), A.readAheadDay('2028-03-01')], ['2026-12-21', '2026-11-30', '2026-12-31', '2028-02-29'], 'the day read ahead is the day before the shown one')
  const U = '00000000-0000-4000-8000-00000000a001', OTHER = '00000000-0000-4000-8000-00000000b002'
  eq([A.mayReadAhead({ storedUser: U, answersOwner: U }), A.mayReadAhead({ storedUser: null, answersOwner: null }), A.mayReadAhead({ storedUser: U, answersOwner: null }),
    A.mayReadAhead({ storedUser: null, answersOwner: U }), A.mayReadAhead({ storedUser: OTHER, answersOwner: U }), A.mayReadAhead({ storedUser: '', answersOwner: '' })],
  [true, false, false, false, false, false], 'only signed in — never signed out (also with a stored session left behind), and never into another account\'s memory')

  // The ranges, by the real rules.
  {
    const T = '2026-12-22'
    const r = G.diaryDayRanges('2026-12-21', T)
    eq([r.win.from, r.win.to, r.win.fetchFrom], ['2026-12-21', '2026-12-21', '2026-12-20'], 'Health\'s Day window reads the day and the one before it')
    eq([r.sleepFrom, r.stepsFrom, r.usualTo], ['2026-11-23', '2026-12-01', T], 'sleep from 28 nights before, steps from the month\'s first; a month still running ends today')
    eq([r.workoutsFrom, r.workFrom, r.workTo], ['2026-10-26', '2026-11-09', '2026-12-20'], 'Hevy\'s 8 weeks before; the job\'s 6 weeks, up to the day before')
    eq([COMPARE.sleepDays, COMPARE.workoutDays, COMPARE.workDays], [28, 56, 42], '…the comparisons\' own numbers (dayCompare)')
    eq([r.activities.limit, new Date(r.activities.from).getTime() < new Date(r.activities.to).getTime(), new Date(r.activities.from).toISOString() === r.activities.from], [20, true, true], 'Strava\'s local day as two instants, at most 20')
    const old = G.diaryDayRanges('2026-10-01', T)
    eq([old.sleepFrom, old.stepsFrom, old.usualTo], ['2026-09-03', '2026-09-28', '2026-10-31'], 'a month\'s first day: sleep from 28 nights before, steps from its week\'s Monday (in the month before), to the month\'s end')
    const last = G.diaryDayRanges('2026-11-30', T)
    eq([last.sleepFrom, last.stepsFrom, last.usualTo], ['2026-11-01', '2026-11-01', '2026-12-06'], 'a month\'s last day: sleep from the month\'s first, to the end of its week (in the next month)')
    const c = G.dayCheckRanges('2026-12-21', T)
    eq([c.sleepFrom, c.workoutsTo <= T, c.workoutsFrom < '2026-12-21', c.activities], ['2026-11-23', true, true, r.activities], 'Check your day: Health\'s 28-day baseline, the days a session may have been done on (never past today), the same Strava day')
    eq(G.dayCheckRanges('2026-12-10', T).workoutsTo > '2026-12-10' && G.dayCheckRanges('2026-12-10', T).workoutsTo < T, true, '…an older day\'s window ends at its late end')
  }

  // The reads module, run with stand-ins for the hooks' options functions: what it asks for which day.
  {
    function loadReads() {
      const load = Module._load
      Module._load = function (request, parent, isMain) {
        if (/\/hooks\/use\w+$/.test(request)) return new Proxy({}, { get: (_t, name) => (name === '__esModule' ? true : (...args) => ({ queryKey: [String(name), ...args] })) })
        return load.call(this, request, parent, isMain)
      }
      const file = require.resolve('../src/features/diary/diaryDayReads.ts')
      delete require.cache[file]
      try { return require(file) } finally { Module._load = load; delete require.cache[file] }
    }
    const reads = loadReads()
    const ask = (fn, ...args) => { const asked = []; fn({ prefetchQuery: o => { asked.push(o.queryKey); return Promise.resolve() } }, ...args); return asked }
    const names = list => list.map(k => k[0])
    const T = '2026-12-22', D = '2026-12-21'
    const day = ask(reads.startDiaryDayReads, D, T)
    const r = G.diaryDayRanges(D, T), c = G.dayCheckRanges(D, T)
    eq(day, [
      ['dayNutritionQuery', D], ['waterDayQuery', D], ['dayTasksQuery', D, T], ['timeBlocksQuery', D], ['spanBlocksQuery', D],
      ['hevyWorkoutsRangeQuery', D, D], ['stravaActivitiesQuery', r.activities], ['trainingBlocksQuery', D, D], ['trainingDayTasksQuery', D, D],
      ['sleepSeriesQuery', '2026-12-20', D],
      ['healthMetricSeriesQuery', 'step_count', '2026-12-20', D], ['healthMetricSeriesQuery', 'active_energy', '2026-12-20', D], ['healthMetricSeriesQuery', 'basal_energy_burned', '2026-12-20', D],
      ['healthMetricSeriesQuery', 'resting_heart_rate', '2026-12-20', D], ['healthMetricSeriesQuery', 'heart_rate_variability', '2026-12-20', D],
      ['latestBodyweightQuery', D], ['healthWorkoutSummariesQuery', D, D], ['lastPlayedQuery', D], ['shopItemsSpentQuery', D, D], ['shopCostsSpentQuery', D, D], ['diaryChecksQuery', D, D],
      ['sleepSeriesQuery', r.sleepFrom, r.usualTo], ['healthMetricSeriesQuery', 'step_count', r.stepsFrom, r.usualTo], ['hevyWorkoutsRangeQuery', r.workoutsFrom, D], ['tasksByMonthQuery', r.workFrom, r.workTo],
      ['diaryEntryQuery', D], ['mealNamesQuery', D, D], ['watchesBetweenQuery', D, D],
      ['dayStoryQuery', D],
      ['sleepSeriesQuery', c.sleepFrom, D], ['hevyWorkoutsRangeQuery', c.workoutsFrom, c.workoutsTo],
    ], 'yesterday: the day\'s own reads, the comparisons\' weeks, the words, the meals\' names, the header line\'s watches, the day\'s notes, and Check your day\'s own two')
    eq(new Set(day.map(k => JSON.stringify(k))).size, day.length, '…each asked once')
    ok(!names(day).includes('doseFactsQuery') && !names(day).includes('supplementSchedulesQuery'), '…never the doses (their own start, below) and nothing that does not change with the day')
    const todays = names(ask(reads.startDiaryDayReads, T, T))
    ok(!todays.includes('dayStoryQuery') && todays.filter(n => n === 'sleepSeriesQuery').length === 3 && todays.filter(n => n === 'hevyWorkoutsRangeQuery').length === 2,
      'today (the day before tomorrow): no notes (only a day that is over has any) and no sessions window for Check your day; its sleep baseline still')
    const old = names(ask(reads.startDiaryDayReads, '2026-12-01', T))
    ok(old.includes('dayStoryQuery') && old.filter(n => n === 'sleepSeriesQuery').length === 2 && old.filter(n => n === 'hevyWorkoutsRangeQuery').length === 2, 'a day Check your day no longer asks about (over 7 days back): none of its own reads')
    eq(ask(reads.startDiaryDoseReads, D), [['doseFactsQuery', D, D]], 'the doses\' facts of the day are a start of their own')
    eq(Object.keys(reads).sort(), ['startDiaryDayReads', 'startDiaryDoseReads'], 'the module starts reads and nothing else')
  }

  // The module's own text: only the hooks' exported options (verify-start-reads holds it to the same rules as the
  // start's reads modules — it is one of them by its name), and where it may be started from.
  {
    const file = 'src/features/diary/diaryDayReads.ts'
    const text = code(file)
    ok(/Reads\.ts$/.test(file) && /const isReadsFile = f => \/\\\/startReads\\\.ts\$\/\.test\(f\) \|\| \/Reads\\\.ts\$\/\.test\(f\)/.test(src('scripts/verify-start-reads.cjs')),
      'verify-start-reads checks this module too: every prefetchQuery asks with a …Query function exported by a hooks module, built with queryOptions and a key from qk, that its hook reads with as well')
    ok(/const READ_AHEAD = \{ 'src\/features\/diary\/diaryDayReads\.ts': 'src\/features\/diary\/hooks\/useDiaryReadAhead\.ts' \}/.test(src('scripts/verify-start-reads.cjs')), '…and names its one caller that is no reads module')
    ok(!/queryKey|queryFn|\bqk\b|supabase|useQuery|queryOptions|staleTime|\bSTALE\b|getQueryData|setQueryData|\bfetchQuery\b/.test(text), 'no key, read, stale time or cache access of its own')
    eq([...text.matchAll(/\bqc\.(\w+)/g)].map(m => m[1]).filter(n => n !== 'prefetchQuery'), [], 'the only thing it does with the client is prefetchQuery')
    ok(!/readAheadDay|startDiaryDayReads\(qc|addDaysIso/.test(text.replace(/export function startDiaryDayReads\(qc/, '')), 'it reads the one day it is given: no day before that one, no call to itself (no chain of days)')
    ok(/if \(day < today\) \{\s+void qc\.prefetchQuery\(dayStoryQuery\(day\)\)\s+\}/.test(text) && /const past = day < today/.test(code('src/features/diary/components/DayStoryCard.tsx'))
      && /useDayStory\(day, past\)/.test(code('src/features/diary/components/DayStoryCard.tsx')), 'the notes are read ahead behind the card\'s own rule (a day that is over)')
    ok(/if \(isCheckDay\(day, today\)\) \{/.test(text) && /if \(!isCheckDay\(day, today\)\) return null/.test(code('src/features/diary/components/DiaryChecksCard.tsx')), '…and Check your day\'s reads behind the card\'s (isCheckDay)')
    const importers = []
    const walk = dir => { for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) { const p = `${dir}/${e.name}`; if (e.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e.name) && /diaryDayReads'/.test(code(p))) importers.push(p) } }
    walk('src')
    eq(importers, ['src/features/diary/hooks/useDiaryReadAhead.ts'], 'only the read-ahead hook starts it')
  }

  // The hook: when it runs.
  {
    const hook = code('src/features/diary/hooks/useDiaryReadAhead.ts')
    ok(/useEffect\(\(\) => \{\s+if \(!landed\) return\s+return whenQuiet\(qc, \(\) => \{/.test(hook) && /\}, \[qc, day, landed\]\)/.test(hook),
      'nothing before the shown day has landed; then it waits until no read has been running for a moment, and a day change or leaving the Diary cancels the wait')
    ok(/if \(qc\.isFetching\(\) > 0\) return\s+if \(!mayReadAhead\(\{ storedUser: storedSessionUserId\(\), answersOwner: answersOwner\(\) \}\)\) return/.test(hook),
      'at the moment of reading: never beside a read still running (the wait\'s time limit), never signed out')
    ok(/const before = readAheadDay\(day\)/.test(hook) && (hook.match(/startDiaryDayReads\(/g) ?? []).length === 1 && /startDiaryDayReads\(qc, before, todayStr\(\)\)/.test(hook), 'one day: the day before the shown one')
    ok(/const before = readAheadDay\(day\)\s+if \(qc\.getQueryData\(diaryEntryQuery\(before\)\.queryKey\) !== undefined\) return\s+startDiaryDayReads\(/.test(hook),
      'a day whose words are in memory (read ahead or visited before) is not read ahead again: coming back to the shown day asks nothing')
    ok(!/\bnew (Set|Map)\b|localStorage|sessionStorage/.test(hook), '…with no memory of its own: the answers in memory are the record, and they go at sign-out')
    ok(/if \(qc\.getQueryData\(supplementSchedulesQuery\(\)\.queryKey\)\?\.length\) startDiaryDoseReads\(qc, before\)/.test(hook), 'the doses\' facts only for an account whose schedules are known and not empty (the hook\'s own rule): one with none never asks')
    const view = code('src/features/diary/components/DiaryView.tsx')
    ok(/useDiaryReadAhead\(day, landed\)/.test(view), 'the Diary\'s list starts it, with "the whole day has landed"')
    const users = []
    const walk = dir => { for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) { const p = `${dir}/${e.name}`; if (e.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e.name) && /useDiaryReadAhead\(/.test(code(p)) && !/hooks\/useDiaryReadAhead\.ts$/.test(p)) users.push(p) } }
    walk('src')
    eq(users, ['src/features/diary/components/DiaryView.tsx'], '…and nothing else does')
  }

  // The quiet wait itself (shared/utils/whenIdle.whenQuiet), with a stand-in for the query client.
  {
    const { whenQuiet } = require('../src/shared/utils/whenIdle.ts')
    const client = () => { const subs = new Set(); let fetching = 0; return { isFetching: () => fetching, getQueryCache: () => ({ subscribe: fn => { subs.add(fn); return () => subs.delete(fn) } }), set: n => { fetching = n; for (const fn of [...subs]) fn() }, subs } }
    {
      const qc = client(); let ran = 0
      qc.set(2)
      whenQuiet(qc, () => { ran++ })
      await wait(650)
      eq(ran, 0, 'while a read is running it does not run')
      qc.set(0); await wait(250); qc.set(1); await wait(400); qc.set(0)
      await wait(350)
      eq(ran, 0, 'a quiet moment cut short by the next read does not count (reads that wait for an answer start a moment later)')
      await wait(300)
      eq([ran, qc.subs.size], [1, 0], 'it runs once, after half a second with no read, and stops watching')
      qc.set(1); qc.set(0); await wait(600)
      eq(ran, 1, '…never a second time')
    }
    {
      const qc = client(); let ran = 0
      const cancel = whenQuiet(qc, () => { ran++ })
      await wait(200); cancel(); await wait(500)
      eq([ran, qc.subs.size], [0, 0], 'cancelled (the day changed, the Diary closed) it never runs')
    }
    {
      const qc = client(); let ran = 0
      qc.set(1)
      whenQuiet(qc, () => { ran++ }, 300)
      await wait(450)
      eq(ran, 1, 'at its time limit it runs for a page that keeps reading — the read-ahead then checks for itself and asks nothing')
    }
    const idle = code('src/shared/utils/whenIdle.ts')
    ok(/export function whenSettled\(qc: QueryClient, run: \(\) => void, maxWaitMs = 10_000\): \(\) => void \{\s+let cancelIdle: \(\(\) => void\) \| null = null\s+const cancelQuiet = whenQuiet\(qc, \(\) => \{ cancelIdle = whenIdle\(run\) \}, maxWaitMs\)/.test(idle),
      'whenSettled is the same quiet wait followed by the idle one, as before (the shell\'s background loading)')
  }

  console.log(`\nverify-diary-speed: ${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}

main().catch(e => { console.error(e); process.exit(1) })
