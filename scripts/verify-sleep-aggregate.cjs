// Verification for healthAggregate.ts's sleep functions, run through sucrase
// against the REAL module (no mocks) — this repo ships no unit-test framework,
// see AGENTS.md → Workflow.
//
// Why this exists: sleep aggregation is the most bug-prone code in the Health
// feature — four real, live-confirmed bugs have been fixed in it (the Safari
// date-parse divergence, manual entries being shadowed by Watch data, naive
// summing of overlapping re-reports, and the session-identity bug this script
// was written for) — and until now it had NO coverage at all. Every assertion
// below is a bug that actually happened or a guarantee one of those fixes
// depends on.
//
//   node scripts/verify-sleep-aggregate.cjs

require('sucrase/register')
const {
  computeSleepSummary,
  extractSleepSessions,
  estimateSleepStageProportions,
  sleepStageShares,
  manualNightKeys,
  sleepSourcesByNight,
  keptSleepSessionRows,
} = require('../src/features/health/healthAggregate.ts')

let passed = 0
const failures = []
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) passed++
  else failures.push(`${label}\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`)
}
const round = (n) => Math.round(n * 100) / 100

// Health Auto Export's own local-time-with-offset format. Never ISO here — the
// whole point is that the parser has to cope with what HAE actually sends.
const at = (day, clock) => `2026-07-${day} ${clock} +0200`

function session(opts) {
  const { day = '17', start, end, total, core = 0, rem = 0, deep = 0, awake = 0,
          source = "Owner's Apple Watch", date = `2026-07-${day}` } = opts
  return {
    id: `${start}-${source}`, metric_name: 'sleep_analysis', date, source,
    recorded_at: start,
    value: { sleepStart: start, sleepEnd: end, totalSleep: total, core, rem, deep, awake },
  }
}

// A raw per-segment row — the shape HAE sends with "Summarize" OFF.
function segment(stage, qty, { date = '2026-07-17', source = "Owner's Apple Watch" } = {}) {
  return { id: `${stage}-${qty}-${source}`, metric_name: 'sleep_analysis', date, source,
           recorded_at: `${date}T00:00:00Z`, value: { value: stage, qty } }
}

// ─── §1 Session identity — the bug this script was written for ───────────────
// A partial "Since Last Sync" delivery and the complete re-export of the SAME
// night share a sleepStart. They are NOT the same session and must not be
// deduped by arrival order; the longer one has to win either way round.
//
// Reachable in production because `recorded_at` for sleep is the session's own
// sleepStart, so the (user_id, metric_name, recorded_at, source) unique key
// lets a same-start pair coexist whenever `source` differs — which is exactly
// what the pre-canonicalizeSource rows still in the table look like.
{
  const partial  = session({ start: at('17', '02:00:51'), end: at('17', '05:00:00'), total: 3.00, core: 1.8, rem: 0.6, deep: 0.6, source: "Owner's Apple Watch" })
  const complete = session({ start: at('17', '02:00:51'), end: at('17', '07:27:08'), total: 4.94, core: 3.0, rem: 1.0, deep: 0.94, source: "Owner's Apple Watch|Owner's Apple Watch" })

  check('§1.1 same start, partial listed first → keeps the longer session',
    round(computeSleepSummary([partial, complete])[0].total), 4.94)
  check('§1.2 same start, complete listed first → identical answer',
    round(computeSleepSummary([complete, partial])[0].total), 4.94)
  check('§1.3 stage totals come from the kept session, not a blend',
    computeSleepSummary([partial, complete]).map(n => [round(n.core), round(n.rem), round(n.deep)])[0], [3, 1, 0.94])
  check('§1.4 the two orders agree on every field, not just the total',
    computeSleepSummary([partial, complete]), computeSleepSummary([complete, partial]))
}

// A genuinely identical session delivered under two row keys must still
// collapse — that is what the dedup is FOR, and the §1 fix must not lose it.
{
  const a = session({ start: at('17', '02:00:51'), end: at('17', '07:27:08'), total: 4.94, core: 3.0, source: "Owner's Apple Watch" })
  const b = session({ start: at('17', '02:00:51'), end: at('17', '07:27:08'), total: 4.94, core: 3.0, source: "Owner's Apple Watch|Owner's Apple Watch" })
  check('§1.5 byte-identical session under two sources counts once',
    round(computeSleepSummary([a, b])[0].total), 4.94)
  check('§1.6 …and its stages are not doubled either',
    round(computeSleepSummary([a, b])[0].core), 3)
}

// ─── §2 Overlap merge — distinct starts ──────────────────────────────────────
// The live 2026-07-17 case: a 4.94h session and its 3.34h subset. Summing them
// showed 8.28h for what was really 4.94h of sleep.
{
  const outer = session({ start: at('17', '02:00:00'), end: at('17', '07:27:00'), total: 4.94 })
  const inner = session({ start: at('17', '03:36:00'), end: at('17', '07:27:00'), total: 3.34 })
  check('§2.1 overlapping sessions keep the longest, not the sum',
    round(computeSleepSummary([outer, inner])[0].total), 4.94)
  check('§2.2 …and order still does not matter',
    round(computeSleepSummary([inner, outer])[0].total), 4.94)
}

// Non-overlapping sessions in one night are REAL — an interrupted night or a
// nap. They must be summed, which is the case the overlap merge must not eat.
{
  const first  = session({ start: at('16', '22:00:00'), end: at('17', '01:00:00'), total: 3.0 })
  const second = session({ start: at('17', '02:30:00'), end: at('17', '07:00:00'), total: 4.5 })
  check('§2.3 disjoint sessions in one night are summed',
    round(computeSleepSummary([first, second])[0].total), 7.5)
  check('§2.4 both survive as separate intervals on the timeline',
    extractSleepSessions([first, second], '2026-07-17').length, 2)
}

// ─── §2b Edge overlap is NOT a duplicate ─────────────────────────────────────
// The bug this section exists for, reported as "Health sleep is far lower than
// Apple Health". Waking briefly makes Apple count the awake stretch at the edge
// of BOTH blocks, so two genuinely different parts of one night overlap by a
// few minutes. The old "any overlap ⇒ keep the longest" rule deleted the
// smaller block: 4.10h + 4.35h with five minutes of edge overlap reported
// 4.35h where Apple showed 8.45h.
{
  const before = session({ start: at('19', '23:10:00'), end: at('20', '03:20:00'), total: 4.10, core: 2.5, rem: 0.8, deep: 0.8 })
  const after  = session({ start: at('20', '03:15:00'), end: at('20', '07:40:00'), total: 4.35, core: 2.6, rem: 0.9, deep: 0.85 })
  check('§2b.1 five minutes of edge overlap does not delete a block',
    round(computeSleepSummary([before, after])[0].total), 8.45)
  check('§2b.2 …and the order of the two rows does not change it',
    round(computeSleepSummary([after, before])[0].total), 8.45)
  check('§2b.3 stages are summed across both blocks',
    round(computeSleepSummary([before, after])[0].deep), 1.65)
  check('§2b.4 both blocks survive onto the session timeline',
    extractSleepSessions([before, after], '2026-07-20').length, 2)
  check('§2b.5 …in chronological order, not ranked order',
    extractSleepSessions([before, after], '2026-07-20').map(s => s.totalSleep), [4.10, 4.35])
}

// The containment rule has to keep working in the other direction, or the fix
// above just trades an under-report for a double-count.
{
  const full   = session({ start: at('17', '02:00:00'), end: at('17', '07:00:00'), total: 5.0 })
  // A subset sharing the END — the other half of the partial-delivery shape.
  const subset = session({ start: at('17', '05:00:00'), end: at('17', '07:00:00'), total: 2.0 })
  check('§2b.6 a fully contained subset is still dropped, not summed',
    round(computeSleepSummary([full, subset])[0].total), 5)

  // 30 min of a 60 min session lies inside the other: 50%, well under the
  // containment bar, so it is real sleep and is kept.
  const a = session({ start: at('17', '01:00:00'), end: at('17', '02:00:00'), total: 1.0 })
  const b = session({ start: at('17', '01:30:00'), end: at('17', '06:00:00'), total: 4.5 })
  check('§2b.7 a half-overlapping session is kept, not treated as a duplicate',
    round(computeSleepSummary([a, b])[0].total), 5.5)
}

// Sessions whose timestamps cannot be parsed can't be proven to overlap, so
// they are kept rather than silently dropped.
{
  const timed   = session({ start: at('17', '02:00:00'), end: at('17', '06:00:00'), total: 4.0 })
  const untimed = { id: 'u', metric_name: 'sleep_analysis', date: '2026-07-17', source: 'manual-ish',
                    recorded_at: '2026-07-17T00:00:00Z', value: { totalSleep: 1.5 } }
  check('§2.5 an unparseable-time session is kept, never dropped',
    round(computeSleepSummary([timed, untimed])[0].total), 5.5)
}

// ─── §3 The Safari / JavaScriptCore parse divergence ─────────────────────────
// V8 parses "2026-07-17 02:00:51 +0200" directly; JSC returns Invalid Date.
// When it did, overlapping sessions read as "untimed" and were summed, so one
// night showed ~14h on an iPhone and 8.6h on desktop for the same rows. The
// normalization must make both engines agree, which is observable here as the
// overlap merge firing at all on HAE's space-separated format.
{
  const outer = session({ start: at('17', '02:00:51'), end: at('17', '07:27:08'), total: 4.94 })
  const inner = session({ start: at('17', '03:36:00'), end: at('17', '07:27:08'), total: 3.34 })
  check('§3.1 HAE\'s space-separated local format is parsed, so overlap is detected',
    round(computeSleepSummary([outer, inner])[0].total), 4.94)
  check('§3.2 …confirmed by the interval extractor seeing ONE window',
    extractSleepSessions([outer, inner], '2026-07-17').length, 1)
  const sess = extractSleepSessions([outer, inner], '2026-07-17')[0]
  check('§3.3 the parsed window is the real one, in the right order',
    sess.endMs > sess.startMs && Number.isFinite(sess.startMs), true)
}

// ─── §4 Night attribution ────────────────────────────────────────────────────
// A night belongs to the day you WOKE UP (Apple's convention), derived from the
// session's own sleepEnd rather than the ingest-stamped `date` — otherwise an
// interrupted night split across two rows lands on two different chart bars.
{
  const beforeMidnight = session({ start: at('16', '22:30:00'), end: at('17', '01:30:00'), total: 3.0, date: '2026-07-16' })
  const afterMidnight  = session({ start: at('17', '02:30:00'), end: at('17', '07:00:00'), total: 4.5, date: '2026-07-17' })
  const nights = computeSleepSummary([beforeMidnight, afterMidnight])
  check('§4.1 one interrupted night stays ONE night, keyed on the wake day',
    nights.map(n => n.date), ['2026-07-17'])
  check('§4.2 …carrying both sessions',
    round(nights[0].total), 7.5)
}

// A row with no parseable offset keeps its stored date rather than guessing.
{
  const noOffset = { id: 'n', metric_name: 'sleep_analysis', date: '2026-07-19', source: 'w',
                     recorded_at: '2026-07-19T00:00:00Z',
                     value: { sleepStart: '2026-07-19 01:00:00', sleepEnd: '2026-07-19 08:00:00', totalSleep: 7 } }
  check('§4.3 a sleepEnd without an offset falls back to the stored date',
    computeSleepSummary([noOffset])[0].date, '2026-07-19')
}

// ─── §5 Manual entries win ───────────────────────────────────────────────────
// A manual entry is a deliberate correction for that night. The bug this
// guards: any Watch row for the date used to win unconditionally, so a manual
// backfill silently never appeared.
{
  const watch  = session({ start: at('17', '02:00:00'), end: at('17', '06:00:00'), total: 4.0 })
  const manual = session({ start: at('17', '23:00:00'), end: at('17', '07:30:00'), total: 8.0, source: 'manual' })
  check('§5.1 a manual entry replaces the Watch data for that night',
    round(computeSleepSummary([watch, manual])[0].total), 8)
  check('§5.2 …and is not summed with it',
    computeSleepSummary([watch, manual]).length, 1)
}

// ─── §6 Raw per-segment rows ("Summarize" OFF) ───────────────────────────────
{
  const pts = [segment('Core', 3.5), segment('REM', 1.2), segment('Deep', 0.8), segment('Awake', 0.4)]
  const n = computeSleepSummary(pts)[0]
  check('§6.1 stage segments sum into the night total', round(n.total), 5.5)
  check('§6.2 Awake is tracked separately…', round(n.awake), 0.4)
  check('§6.3 …and deliberately excluded from total sleep',
    round(n.core + n.rem + n.deep), round(n.total))
  check('§6.4 an unrecognised stage name is ignored rather than counted',
    round(computeSleepSummary([...pts, segment('Nonsense', 99)])[0].total), 5.5)
}

// Awake must not inflate the total on the pre-aggregated path either.
{
  const s = session({ start: at('17', '02:00:00'), end: at('17', '08:00:00'), total: 5.5, core: 3.5, rem: 1.2, deep: 0.8, awake: 0.5 })
  const n = computeSleepSummary([s])[0]
  check('§6.5 pre-aggregated: awake is reported but not added to total',
    [round(n.total), round(n.awake)], [5.5, 0.5])
}

// ─── §7 Stage proportions for manual backfill ────────────────────────────────
{
  const summaries = [
    { date: '2026-07-17', deep: 1, core: 2, rem: 1, awake: 0, total: 4 },
    { date: '2026-07-18', deep: 2, core: 4, rem: 2, awake: 0, total: 8 },
  ]
  const p = estimateSleepStageProportions(summaries)
  check('§7.1 proportions are the mean of per-night shares',
    [round(p.deep), round(p.core), round(p.rem)], [0.25, 0.5, 0.25])
  check('§7.2 …and sum to 1', round(p.deep + p.core + p.rem), 1)
  check('§7.3 nights with no stage data give null rather than NaN',
    estimateSleepStageProportions([{ date: 'x', deep: 0, core: 0, rem: 0, awake: 1, total: 0 }]), null)
}

// ─── §8 Degenerate input ─────────────────────────────────────────────────────
check('§8.1 no points → no nights', computeSleepSummary([]), [])
check('§8.2 a night with only Awake time still reports',
  computeSleepSummary([segment('Awake', 0.3)]).length, 1)
check('§8.3 extractSleepSessions on an unknown night → empty',
  extractSleepSessions([session({ start: at('17', '02:00:00'), end: at('17', '06:00:00'), total: 4 })], '2026-01-01'), [])

// ─── §9 Stage bar shares (H-05) ──────────────────────────────────────────────
// The bar used to divide every stage, Awake included, by total SLEEP: core 4,
// rem 1.5, deep 1, awake 0.8 drew 112% and clipped the Awake segment.
{
  const night = { date: '2026-07-17', core: 4, rem: 1.5, deep: 1, awake: 0.8, total: 6.5 }
  const shares = sleepStageShares(night)
  check('§9.1 the shares add up to 100%', round(shares.reduce((a, s) => a + s.pct, 0)), 100)
  check('§9.2 Awake is a share of the time in the sleep window',
    round(shares.find(s => s.key === 'awake').pct), round(0.8 / 7.3 * 100))
  check('§9.3 no unstaged share when the stages make up the total',
    shares.find(s => s.key === 'unstaged').hours, 0)
  // Apple's plain "Asleep" (no stage) counts in total sleep but in no stage.
  const plain = { date: 'x', core: 2, rem: 0, deep: 0, awake: 0, total: 5 }
  const p = sleepStageShares(plain)
  check('§9.4 unstaged sleep gets its own share, so the bar is still whole',
    [round(p.find(s => s.key === 'unstaged').hours), round(p.reduce((a, s) => a + s.pct, 0))], [3, 100])
  check('§9.5 an empty night gives 0% everywhere, never NaN',
    sleepStageShares({ date: 'x', core: 0, rem: 0, deep: 0, awake: 0, total: 0 }).every(s => s.pct === 0), true)
}

// ─── §10 Manual nights and per-night sources (H-20) ──────────────────────────
// The sources map was keyed by the stored `date` while the bars use the wake
// day; a night whose session was stored under the previous date got its
// "Manual"/source label on the wrong bar.
{
  const watch = session({ start: at('16', '23:00:00'), end: at('17', '06:30:00'), total: 7, date: '2026-07-16' })
  const sources = sleepSourcesByNight([watch])
  check('§10.1 sources are keyed by the wake day', [...sources.keys()], ['2026-07-17'])
  const manual = segment('Core', 5, { date: '2026-07-18', source: 'manual' })
  check('§10.2 manual nights are listed by their night key', [...manualNightKeys([watch, manual])], ['2026-07-18'])
  check('§10.3 a manual row is labelled Manual', [...sleepSourcesByNight([manual]).get('2026-07-18')], ['Manual'])
}

// ─── §11 "Since Last Sync" fragments (2026-09-27) ────────────────────────────
// The regular automation re-summarises a night on every run from a window that
// starts ~6 h before its previous run, so one night arrives as a chain of rows
// sharing ONE sleepEnd with later and later starts (synthetic values, the shape
// of the live rows). The most complete row must win and nothing may be summed.
{
  const full  = session({ start: at('16', '01:05:00'), end: at('16', '08:30:00'), total: 7.2, core: 4, rem: 2, deep: 1.2, date: '2026-07-16' })
  const frag1 = session({ start: at('16', '03:10:00'), end: at('16', '08:30:00'), total: 5.1, core: 3, rem: 1.6, deep: 0.5, date: '2026-07-16' })
  const frag2 = session({ start: at('16', '08:05:00'), end: at('16', '08:30:00'), total: 0.4, core: 0.4, date: '2026-07-16' })
  check('§11.1 the complete row wins over its fragment chain',
    computeSleepSummary([frag2, frag1, full]).map(n => [n.date, round(n.total), round(n.core)]), [['2026-07-16', 7.2, 4]])
  check('§11.2 keptSleepSessionRows returns only the complete row, with its original strings',
    keptSleepSessionRows([frag1, full, frag2], '2026-07-16').map(p => p.value.sleepStart), [at('16', '01:05:00')])
  check('§11.3 a cut night (fragments only) keeps the EARLIEST fragment, never the latest, never a sum',
    round(computeSleepSummary([frag2, frag1])[0].total), 5.1)

  // Two exporters: a 27-minute fragment overhangs the full night by 3 minutes
  // (89.6% inside it). Summing added its whole 0.46 h; < 15 min of its own ⇒ duplicate.
  const other = session({ start: at('15', '23:42:00'), end: at('16', '07:25:00'), total: 7.48, source: 'Other exporter', date: '2026-07-16' })
  const hang  = session({ start: at('16', '07:00:26'), end: at('16', '07:27:52'), total: 0.46, date: '2026-07-16' })
  check('§11.4 a fragment with < 15 min outside the night is a duplicate', round(computeSleepSummary([other, hang])[0].total), 7.48)
  const tail  = session({ start: at('16', '06:50:00'), end: at('16', '07:45:00'), total: 0.5, date: '2026-07-16' })
  check('§11.5 a block with 20 min of its own outside the night is kept', round(computeSleepSummary([other, tail])[0].total), 7.98)
}

// ─── A night added by hand can be taken back (29.12.2026) ────────────────────
// manualSleepApi against a small stand-in for health_metrics: the unique key, select, upsert and delete.
const Module = require('module')
let rows = []
const KEY = r => [r.user_id, r.metric_name, new Date(r.recorded_at).getTime(), r.source].join('|')
const table = () => {
  const where = []
  let act = () => rows.filter(r => where.every(f => f(r)))
  const q = {
    select: () => q,
    eq: (c, v) => { where.push(r => r[c] === v); return q },
    in: (c, vs) => { where.push(r => vs.includes(r[c])); return q },
    delete: () => { act = () => { const gone = rows.filter(r => where.every(f => f(r))); rows = rows.filter(r => !gone.includes(r)); return gone }; return q },
    upsert: next => {
      act = () => [].concat(next).map(n => {
        const i = rows.findIndex(r => KEY(r) === KEY(n))
        const row = { id: n.id ?? rows[i]?.id ?? `n${rows.length + 1}`, ...n }
        if (i >= 0) rows[i] = row; else rows.push(row)
        return row
      })
      return q
    },
    then: (res, rej) => Promise.resolve({ data: structuredClone(act()), error: null }).then(res, rej),
  }
  return q
}
const load = Module._load
Module._load = function (request) {
  if (/integrations\/supabase\/client$/.test(request)) return { supabase: { from: table } }
  if (/shared\/utils\/requireUser$/.test(request)) return { requireUser: async () => ({ id: 'u' }) }
  return load.apply(this, arguments)
}
const manualNight = async () => {
  const M = require('../src/features/health/api/manualSleepApi.ts')
  const watch = { id: 'w', user_id: 'u', metric_name: 'sleep_analysis', date: '2026-07-17', recorded_at: '2026-07-17T05:00:00Z', source: 'Watch', value: { totalSleep: 7 } }
  rows = [watch]
  const hours = () => round(rows.filter(r => r.source === 'manual').reduce((a, r) => a + r.value.qty, 0))
  const first = await M.upsertManualSleepEntry({ date: '2026-07-17', totalHours: 8, stageProportions: null })
  check('manual night: added beside the Watch\'s own row', [rows.length, hours()], [4, 8])
  await M.undoManualSleep(first)
  check('manual night: Undo leaves exactly the Watch\'s row', rows, [watch])
  await M.upsertManualSleepEntry({ date: '2026-07-17', totalHours: 8, stageProportions: null })
  const before = structuredClone(rows)
  const fixed = await M.upsertManualSleepEntry({ date: '2026-07-17', totalHours: 6.25, stageProportions: null })
  check('manual night: a correction writes over the same rows', [rows.length, hours()], [4, 6.25])
  await M.undoManualSleep(fixed)
  check('manual night: its Undo puts the earlier entry back as it was', rows.map(r => [r.id, r.value]), before.map(r => [r.id, r.value]))
  // Entered in Oslo, corrected in Istanbul: the rows' local hour is another one.
  const zone = process.env.TZ
  process.env.TZ = 'Europe/Istanbul'
  const abroad = await M.upsertManualSleepEntry({ date: '2026-07-17', totalHours: 7.5, stageProportions: null })
  check('manual night: corrected in another time zone it is still one night', [rows.length, hours()], [4, 7.5])
  await M.undoManualSleep(abroad)
  check('manual night: …and Undo brings the earlier entry back', [rows.length, hours()], [4, 8])
  if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone
  const form = require('fs').readFileSync(require('path').join(__dirname, '../src/features/health/components/ManualSleepForm.tsx'), 'utf8')
  check('manual night: "7,5" is 7.5 (a text field through sanitizeDecimal, never type="number")', [/type="number"/.test(form), /setHours\(sanitizeDecimal\(e\.target\.value\)\)/.test(form)], [false, true])
  const hooks = require('fs').readFileSync(require('path').join(__dirname, '../src/features/health/hooks/useAddManualSleep.ts'), 'utf8')
  check('manual night: Remove goes through the shared delete (asks, then Undo)', /useRowsDelete\(\{ table: 'health_metrics'/.test(hooks), true)
}

manualNight().then(() => {
// ─── Report ──────────────────────────────────────────────────────────────────
console.log(`\n${passed} passed, ${failures.length} failed`)
if (failures.length) {
  console.log('\nFailures:')
  for (const f of failures) console.log(`  ✗ ${f}`)
  process.exit(1)
}
console.log('All sleep aggregation assertions hold.\n')
}).catch(err => { console.error(err); process.exit(1) })
