#!/usr/bin/env node
/*
 * Verification — the Diary's Notes card (Diary v2; the day story's card of Phase 3, part C, rewritten): src/features/diary/
 * dayStoryRules.ts (reading the database's and the `claude` function's answers — the notes, a story written before, the
 * owner's words placed on rows —, the card's state for a day, its lines and buttons, the cost line),
 * the never-kept query root, the card drawn as plain text (no dangerouslySetInnerHTML, no link), the card's place on
 * the Diary board, the `?view=diary` link into Daily, and the harness's own copy of `story_make`.
 *
 *   node scripts/verify-day-story-ui.cjs
 */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const R = require('../src/features/diary/dayStoryRules.ts')
const P = require('../src/shared/query/persistRules.ts')
const D = require('../src/features/daily/dailyBoards.ts')
const prices = require('../supabase/claude-src/prices.ts')

let ok = 0, bad = 0
const check = (name, cond, detail) => { if (cond) { ok++; console.log('  ✓', name) } else { bad++; console.log('  ✗', name, detail === undefined ? '' : String(JSON.stringify(detail)).slice(0, 400)) } }
const J = JSON.stringify
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
const code = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const ID = 'a1ca5700-0000-4000-8000-000000000001'
const CALL = 'a1ca5800-0000-4000-8000-000000000001'
const ROW = {
  id: ID, user_id: 'x', day: '2026-12-12', made_by: 'schedule', status: 'ready', failure: null, content: 'Woke at 07:10.\n\nWent to work.',
  previous_content: null, previous_ready_at: null, facts: { sent_text: '<day>12.12.2026</day>' }, call_id: CALL,
  created_at: '2026-12-13T03:20:00Z', ready_at: '2026-12-13T05:12:00Z', pushed_at: null,
}

console.log('Reading a row where it enters')
check('readDayStory keeps a good row and drops what is not one (no id, a bad or unreal day, an unknown status, not an object)',
  R.readDayStory(ROW)?.id === ID && R.readDayStory({ ...ROW, id: 'x' }) === null && R.readDayStory({ ...ROW, day: '12.12.2026' }) === null
    && R.readDayStory({ ...ROW, day: '2026-02-30' }) === null && R.readDayStory({ ...ROW, status: 'done' }) === null && R.readDayStory(null) === null && R.readDayStory('x') === null)
check('every status of the table reads: queued, ready, failed, skipped', ['queued', 'ready', 'failed', 'skipped'].every(s => R.readDayStory({ ...ROW, status: s })?.status === s))
check('texts are cut to what the table holds (4000, failure 300); a blank text is none; a ready row with no text has none',
  R.readDayStory({ ...ROW, content: 'x'.repeat(5000) }).content.length === 4000 && R.readDayStory({ ...ROW, failure: 'y'.repeat(400) }).failure.length === 300
    && R.readDayStory({ ...ROW, content: '   ' }).content === null && R.readDayStory({ ...ROW, previous_content: 'z'.repeat(5000) }).previous_content.length === 4000)
check('a made_by that is not "app" is the schedule; a call id that is not a uuid is none; facts that are not an object are empty; a bad time is none',
  R.readDayStory({ ...ROW, made_by: 'robot' }).made_by === 'schedule' && R.readDayStory({ ...ROW, call_id: '../x' }).call_id === null
    && J(R.readDayStory({ ...ROW, facts: [1] }).facts) === '{}' && R.readDayStory({ ...ROW, ready_at: 'soon' }).ready_at === null)
check('readDayStories of an answer that is not a list is empty, and drops bad rows', R.readDayStories(null).length === 0 && R.readDayStories({}).length === 0 && R.readDayStories([ROW, 5, null]).length === 1)
check('the columns asked for never include batch_id, claimed_at or push_due (the database refuses those to the browser), and never *',
  !/batch_id|claimed_at|push_due/.test(R.DAY_STORY_COLUMNS) && !/select\('\*'\)/.test(read('src/features/diary/api/dayStoryApi.ts'))
    && !/batch_id|claimed_at|push_due/.test(code('src/features/diary/api/dayStoryApi.ts')))
check('the plan\'s browser columns are all asked for (226\'s grant, but user_id which the card needs not)',
  ['id', 'day', 'made_by', 'status', 'failure', 'content', 'previous_content', 'previous_ready_at', 'facts', 'call_id', 'created_at', 'ready_at', 'pushed_at'].every(c => R.DAY_STORY_COLUMNS.split(', ').includes(c)))
const api = code('src/features/diary/api/dayStoryApi.ts')
check('a missing table (42P01 / PGRST205, before 226) reads as "no table": the card shows nothing; a list reads empty',
  /'42P01'/.test(api) && /'PGRST205'/.test(api) && /return \{ table: false, story: null \}/.test(api) && /if \(isMissing\(error\)\) return \[\]/.test(api))
check('Write asks the function for story_make with the day, and anyway: true only when asked (Write anyway)', /functions\.invoke\('claude', \{ body: \{ action: 'story_make', day, \.\.\.\(anyway \? \{ anyway: true \} : \{\}\) \} \}\)/.test(api)
  && /export async function writeDayStory\(day: string, anyway = false\)/.test(api))

console.log('The card\'s state for a day')
const T = '2026-12-13'
check('today, a future day and a day past 30 back with no story: no card', R.dayStoryView(T, T, null) === 'hidden' && R.dayStoryView('2026-12-14', T, null) === 'hidden' && R.dayStoryView('2026-11-12', T, null) === 'hidden')
check('a past day in reach with no story: Write (yesterday and 30 days back)', R.dayStoryView('2026-12-12', T, null) === 'none' && R.dayStoryView('2026-11-13', T, null) === 'none')
check('a story shows by its own status, also an older one; a row of another day is not this day\'s',
  R.dayStoryView('2026-12-12', T, R.readDayStory(ROW)) === 'ready' && R.dayStoryView('2026-10-01', T, R.readDayStory({ ...ROW, day: '2026-10-01', status: 'failed' })) === 'failed'
    && R.dayStoryView('2026-12-11', T, R.readDayStory(ROW)) === 'none')
check('storyWritable: [today − 30, today − 1] only, across a month and a year end', R.storyWritable('2026-12-12', T) && !R.storyWritable(T, T) && R.storyWritable('2026-11-13', T) && !R.storyWritable('2026-11-12', T)
  && R.storyWritable('2026-12-31', '2027-01-01') && !R.storyWritable('x', T) && !R.storyWritable('2026-12-12', 'x'))

console.log('What the card says')
const ready = R.readDayStory(ROW)
check('ready: "Written 13.12.2026 06:12 · ≈ $0.0003" — DD.MM.YYYY HH:MM (Oslo) and the ledger row\'s cost', R.dayStorySubtitle('ready', ready, 0.000254) === 'Written 13.12.2026 06:12 · ≈ $0.0003', R.dayStorySubtitle('ready', ready, 0.000254))
check('ready with no known cost: only when it was written', R.dayStorySubtitle('ready', ready, null) === 'Written 13.12.2026 06:12' && R.dayStorySubtitle('ready', ready, undefined) === 'Written 13.12.2026 06:12')
check('queued says it is being written and when; failed, skipped and none say so in a few words; "written each night" only for yesterday (the timer writes no older day)',
  R.dayStorySubtitle('queued', null, null) === 'Writing… usually within an hour' && R.dayStorySubtitle('failed', null, null) === 'Not written' && R.dayStorySubtitle('skipped', null, null) === 'Skipped'
    && R.dayStorySubtitle('none', null, null, true) === 'Not written yet · written each night' && R.dayStorySubtitle('none', null, null, false) === 'Not written' && R.dayStorySubtitle('none', null, null) === 'Not written')
check('Rewrite\'s tip says "from the latest data", and that the meal names are written again too', R.dayStoryButton('ready').tip.startsWith('Rewrite — write the notes and the meal names again from the latest data'))
check('the note: a failed day says its reason (or a plain sentence), a skipped one "Too little recorded for notes."; others none',
  R.dayStoryNote('failed', R.readDayStory({ ...ROW, status: 'failed', failure: 'Expired.' })) === 'Expired.' && /could not be written/.test(R.dayStoryNote('failed', null))
    && R.dayStoryNote('skipped', null) === 'Too little recorded for notes.' && R.dayStoryNote('ready', ready) === null && R.dayStoryNote('queued', null) === null)
const buttons = ['ready', 'failed', 'skipped', 'none'].map(v => [v, R.dayStoryButton(v)])
check('the buttons: Rewrite (ready), Try again (failed), Write anyway (skipped, owner 13.12.2026), Write (none); none while it is written or hidden',
  J(buttons.map(([, b]) => b.label)) === J(['Rewrite', 'Try again', 'Write anyway', 'Write']) && R.dayStoryButton('queued') === null && R.dayStoryButton('hidden') === null)
check('every button is 1–2 words, its tip starts with its own word and says the most it can cost', buttons.every(([, b]) => b.label.split(/\s+/).length <= 2 && b.tip.startsWith(b.label) && b.tip.includes(R.STORY_WORST_TEXT)))
const worst = prices.worstCostOf('claude-haiku-5-5', 16000, 4000, 'batch')
check('the most it can cost is worked out from prices.ts (worstCostOf at the batch price, ≤ 14 000 characters, 2 000 out) and never below it',
  R.STORY_WORST_USD >= worst && R.STORY_WORST_TEXT === `≈ $${R.STORY_WORST_USD}${' at most'}`, { worst, held: R.STORY_WORST_USD })
check('the toast after Write: "Notes queued · ready within the hour"; an already queued day is said, not an error',
  R.storyMakeMessage({ ok: true, queued: true, story_id: ID, day: '2026-12-12' }).message === 'Notes queued · ready within the hour' && R.storyMakeMessage({ ok: true, queued: true }).ok
    && R.storyMakeMessage({ ok: true, queued: false, skipped: 'already_queued' }).ok && /Already being written/.test(R.storyMakeMessage({ ok: true, queued: false, skipped: 'already_queued' }).message))
check('a refusal is the function\'s own sentence (cut at 300); an unknown skip or answer is plain words, never ok',
  R.storyMakeMessage({ ok: false, reason: 'off', message: 'All AI is switched off.' }).message === 'All AI is switched off.' && R.storyMakeMessage({ ok: false, message: 'm'.repeat(400) }).message.length === 300
    && R.storyMakeMessage({ ok: true, queued: false, skipped: 'what' }).ok === false && R.storyMakeMessage('x').ok === false && R.storyMakeMessage({ ok: true }).ok === false
    && R.storyMakeMessage({ ok: false, queued: false, reason: 'busy', message: 'At most 5 stories a day can be written from the app. Try again tomorrow.', day: '2026-12-12' }).message === 'At most 5 stories a day can be written from the app. Try again tomorrow.')
// Part A's own list of skips (supabase/claude-src/types.ts StoryMakeReply): each one has a sentence, none falls to "Nothing was queued."
const skips = (/skipped: ((?:'[a-z_]+'(?: \| )?)+)/.exec(read('supabase/claude-src/types.ts').slice(read('supabase/claude-src/types.ts').indexOf('export type StoryMakeReply')))?.[1] ?? '').match(/[a-z_]+/g) ?? []
check('every skip part A answers has its sentence (too_little and already_queued are results, the timer\'s three are plain refusals)',
  J(skips) === J(['not_the_time', 'waiting_for_sync', 'already_made', 'already_queued', 'too_little']) && skips.every(k => R.storyMakeMessage({ ok: true, queued: false, skipped: k, day: '2026-12-12' }).message !== 'Nothing was queued.')
    && R.storyMakeMessage({ ok: true, queued: false, skipped: 'too_little' }).ok && /Write anyway/.test(R.storyMakeMessage({ ok: true, queued: false, skipped: 'too_little' }).message)
    && ['not_the_time', 'waiting_for_sync', 'already_made'].every(k => !R.storyMakeMessage({ ok: true, queued: false, skipped: k }).ok), skips)
const batchSrc = read('supabase/claude-src/day-story-batch.ts')
check('the skipped note is the function\'s own sentence (the failure it saves on a thin day)', /export const TOO_LITTLE = 'Too little recorded for notes\.'/.test(batchSrc) && R.dayStoryNote('skipped', null) === 'Too little recorded for notes.')

console.log('Diary v2: the notes, a story written before, the owner\'s words placed on rows')
{
  const notesRow = R.readDayStory({ ...ROW, content: 'Good sleep after a short night before.\r\nProtein well under the target again.\n\n  \nThird workout this week.', facts: { shape: 'notes' } })
  check('a Diary v2 row is notes (facts.shape), one a line, blank lines dropped, at most 6; a story written before is not notes (kept, shown as paragraphs)',
    R.isNotes(notesRow) && J(R.dayNotes(notesRow.content)) === J(['Good sleep after a short night before.', 'Protein well under the target again.', 'Third workout this week.']) && R.dayNotes('a\nb\nc\nd\ne\nf\ng\nh').length === 6
      && !R.isNotes(R.readDayStory(ROW)) && R.dayNotes(null).length === 0 && R.dayNotes(5).length === 0 && J(R.dayNotes('<img src=x onerror=alert(1)>')) === J(['<img src=x onerror=alert(1)>']))
  const P = [{ row: 'training:w1', text: 'gym was hard' }, { row: 'food:dinner:18:30', text: 'mixed the crème fraîche in' }, { row: 'training:w1', text: 'new best' }]
  check('placements read where they enter: a Diary row key and the owner\'s words; a bad key, a hidden mark, a long or empty text, more than 8, not a list — dropped',
    J(R.readPlacements(P)) === J(P) && R.readPlacements([{ row: 'training:w 1', text: 'x' }, { row: 'Sleep', text: 'x' }, { row: 'sleep', text: 'a\u202eb' }, { row: 'sleep', text: 'x'.repeat(301) }, { row: 'sleep', text: '  ' }, { row: 'sleep' }, null, 'x']).length === 0
      && R.readPlacements(Array.from({ length: 12 }, () => ({ row: 'sleep', text: 'tired' }))).length === 8 && R.readPlacements({ row: 'sleep', text: 'x' }).length === 0 && R.readPlacements(null).length === 0
      && J(R.readPlacements([{ row: 'sleep', text: '  tired ' }])) === J([{ row: 'sleep', text: 'tired' }]))
  check('…every row reads them (a row of 226 with none has [])', J(R.readDayStory({ ...ROW, placements: P }).placements) === J(P) && J(R.readDayStory(ROW).placements) === J([]))
  const thinQ = R.readDayStory({ ...ROW, status: 'queued', content: null, facts: { meals_only: true, short: true } })
  const thinDone = R.readDayStory({ ...ROW, status: 'skipped', content: null, facts: { meals_only: true, short: true, named: 2 } })
  check('a thin day with eaten meals: "Naming the meals…" while queued (no button), then skipped — "The meals were named." — with Write anyway for the notes',
    R.dayStorySubtitle('queued', thinQ, null) === 'Naming the meals… usually within an hour' && R.dayStoryNote('queued', thinQ) === 'Too little recorded for notes.' && R.dayStoryButton('queued') === null
      && R.dayStoryNote('skipped', thinDone) === 'Too little recorded for notes. The meals were named.' && R.dayStoryButton('skipped').label === 'Write anyway' && R.storyAnyway('skipped', thinDone)
      && R.dayStoryNote('skipped', R.readDayStory({ ...ROW, status: 'skipped', facts: {} })) === 'Too little recorded for notes.')
  check('placementsByRow: the owner\'s words by the Diary row they are about (a row\'s note), in order', J([...R.placementsByRow({ placements: P }).entries()]) === J([['training:w1', ['gym was hard', 'new best']], ['food:dinner:18:30', ['mixed the crème fraîche in']]]) && R.placementsByRow(null).size === 0)
  check('the columns ask for placements, with 226\'s alone to fall back on before 229 runs (42703 / PGRST204 naming placements)', R.DAY_STORY_COLUMNS === `${R.DAY_STORY_COLUMNS_226}, placements` && /isMissingPlacements/.test(api) && /'42703'/.test(api) && /ask\(DAY_STORY_COLUMNS_226\)/.test(api))
}
const N_ = '\u00a0'
check('storyParagraphs: split on blank lines (one or more, Windows line ends too), a paragraph\'s own line breaks joined; a tag stays a string (drawn as text)',
  J(R.storyParagraphs('A.\r\n\r\n\r\n\r\nB one\nB two.  \n')) === J(['A.', 'B one B two.']) && J(R.storyParagraphs('<img src=x onerror=alert(1)>')) === J(['<img src=x onerror=alert(1)>'])
    && R.storyParagraphs(null).length === 0 && R.storyParagraphs(5).length === 0 && R.storyParagraphs('  \n\n ').length === 0)
check('a number keeps its thousands and its unit on one line (no-break spaces: 7 h 12 min, 512 kcal, 100 kg, 142 g, 2 200); other words stay free',
  R.storyParagraphs('Asleep 7 h 12 min, ate 1 933 kcal of 2 200 kcal, 142 g protein, top set 100 kg × 5, 12 345 678 steps, 2 hours, at 07:10 5 dogs')[0]
    === `Asleep 7${N_}h${N_}12${N_}min, ate 1${N_}933${N_}kcal of 2${N_}200${N_}kcal, 142${N_}g protein, top set 100${N_}kg × 5, 12${N_}345${N_}678 steps, 2 hours, at 07:10 5 dogs`, R.storyParagraphs('Asleep 7 h 12 min, 2 hours')[0])
check('Text sent is the saved text, cut at 20 000; none is empty; Earlier version names when', R.storySentText({ sent_text: '<day>x</day>' }) === '<day>x</day>' && R.storySentText({ sent_text: 'x'.repeat(30000) }).length === 20000
  && R.storySentText({}) === '' && R.storySentText({ sent_text: 5 }) === '' && R.earlierLabel({ previous_ready_at: '2026-12-12T04:02:00Z' }) === 'Earlier version · 12.12.2026 05:02' && R.earlierLabel({ previous_ready_at: null }) === 'Earlier version')
check('Batches\' day label: "Sat 12.12.2026"', R.storyDayLabel('2026-12-12') === 'Sat 12.12.2026' && R.storyDayLabel('x') === 'x')
check('every status has a label and a tone', ['queued', 'ready', 'failed', 'skipped'].every(s => R.STORY_STATUS_LABEL[s] && R.STORY_STATUS_TONE[s]))

console.log('A rewrite keeps the story; Write anyway stays anyway; a retry costs both tries (review, 14.12.2026)')
{
  const kept = R.readDayStory({ ...ROW, status: 'queued', content: 'The good story.' })
  const failedKept = R.readDayStory({ ...ROW, status: 'failed', content: 'The good story.', failure: 'The model declined to write this story.' })
  const skippedKept = R.readDayStory({ ...ROW, status: 'skipped', content: 'The good story.' })
  check('a rewrite being written, failed or skipped keeps the earlier story\'s text on the row, and the line says what happened',
    kept.content === 'The good story.' && R.dayStorySubtitle('queued', kept, null) === 'Rewriting… usually within an hour'
      && R.dayStorySubtitle('failed', failedKept, null) === 'Written 13.12.2026 06:12 · the rewrite failed' && R.dayStorySubtitle('skipped', skippedKept, null) === 'Written 13.12.2026 06:12 · the rewrite was skipped'
      && R.storyParagraphs(failedKept.content).length === 1 && R.dayStoryNote('failed', failedKept) === 'The model declined to write this story.',
    [R.dayStorySubtitle('failed', failedKept, null)])
  const short = R.readDayStory({ ...ROW, facts: { short: true } })
  check('Write anyway sends anyway; so do Rewrite and Try again of a story written short (facts.short) — never of a full one',
    R.storyAnyway('skipped', null) && R.storyAnyway('ready', short) && R.storyAnyway('failed', { ...short, status: 'failed' }) && !R.storyAnyway('ready', R.readDayStory(ROW)) && !R.storyAnyway('none', null))
  const A = 'a1ca5800-0000-4000-8000-0000000000aa'
  const retried = R.readDayStory({ ...ROW, facts: { earlier_call_ids: [A, '../evil', 5, CALL] } })
  check('a retried story\'s cost is both tries: its own ok row plus the earlier, billed one (ids checked, no repeats)',
    J(R.storyCallIds(retried)) === J([CALL, A]) && Math.abs(R.storyCostUsd(retried, { [CALL]: { outcome: 'ok', cost_usd: 0.0003 }, [A]: { outcome: 'invalid', cost_usd: 0.0002 } }) - 0.0005) < 1e-12
      && R.storyCostUsd(retried, { [CALL]: { outcome: 'pending', cost_usd: 0.002 } }) === null && R.storyCostUsd(R.readDayStory({ ...ROW, call_id: null }), {}) === null)
  check('the card asks the ledger for every try\'s row and shows the sum', /useDayStoryCosts\(mode === 'card' && view === 'ready' \? storyCallIds\(story\) : \[\]\)/.test(code('src/features/diary/components/DayStoryCard.tsx')) && /const costUsd = storyCostUsd\(story, cost\.data\)/.test(code('src/features/diary/components/DayStoryCard.tsx')))
}

console.log('The device copy, the screen, the board, the link')
const keys = read('src/shared/query/keys.ts')
check('the stories have their own root "ai-day-stories", never kept on the device (the owner\'s day, written out)',
  P.NEVER_KEPT.has('ai-day-stories') && /aiDayStories: \{\s*all: \['ai-day-stories'\] as const/.test(keys) && !P.keepsQuery({ queryKey: ['ai-day-stories', 'day', '2026-12-12'], status: 'success', dataUpdatedAt: Date.now() }, Date.now()))
check('every query key of the stories is under that root', [...keys.matchAll(/aiDayStories: \{([\s\S]*?)\n {2}\},/g)].every(m => [...m[1].matchAll(/\['([^']+)'/g)].every(k => k[1] === 'ai-day-stories')))
const card = code('src/features/diary/components/DayStoryCard.tsx'), batches = code('src/features/developer/components/ai/AiBatches.tsx')
const diaryFiles = fs.readdirSync(path.join(__dirname, '../src/features/diary'), { recursive: true }).filter(f => /\.tsx?$/.test(f)).map(f => `src/features/diary/${f}`)
check('nothing in the Diary or Batches draws HTML: no dangerouslySetInnerHTML, innerHTML or a link in the card',
  [...diaryFiles, 'src/features/developer/components/ai/AiBatches.tsx'].every(f => !/dangerouslySetInnerHTML|innerHTML/.test(read(f))) && !/<a\s|href=/.test(card))
check('the notes are shown whole, one short line each (plain text in a list); a story written before as plain paragraphs; never a clamp or Truncate',
  /const lines = notes \? dayNotes\(story\?\.content\) : \[\]/.test(card) && /\{lines\.map\(\(l, i\) => \(/.test(card) && /<li key=\{i\} className="flex gap-2 break-words">/.test(card)
    && /\{paragraphs\.map\(\(p, i\) => <p key=\{i\} className="break-words">\{p\}<\/p>\)\}/.test(card) && /const paragraphs = notes \? \[\] : storyParagraphs\(story\?\.content\)/.test(card) && !/Truncate|line-clamp|whitespace-pre/.test(card))
check('the Diary card has no "Text sent" (Batches only)', !/Text sent|storySentText|sent_text/.test(card) && /Text sent/.test(batches))
check('the card is "Day notes" (never confused with a row\'s note), marked ✨ (Sparkles), and says what it cost from the ledger row; "written each night" only for yesterday', /icon=\{<Sparkles \/>\} title="Day notes"/.test(card) && !/Your day’s story/.test(card) && /useDayStoryCosts\(/.test(card) && /dayStorySubtitle\(view, story, costUsd, day === shiftDay\(today, -1\)\)/.test(card))
check('opening the screen never writes: the one write is a button\'s onClick, in the one body every way in renders', (card.match(/write\.mutate\(/g) ?? []).length === 1 && /onClick=\{\(\) => write\.mutate\(\{ day, anyway: storyAnyway\(view, story\) \}\)\}/.test(card)
  && !/write\.mutate|useWriteDayStory/.test(batches))
check('the refresh icon only on Rewrite and Try again (never Write or Write anyway)', /icon=\{view === 'ready' \|\| view === 'failed' \? <RefreshCw \/> : undefined\}/.test(card) && (card.match(/<RefreshCw/g) ?? []).length === 1)
check('the button is off while all AI or the job is switched off; no card on today (no read either)',
  /ai_enabled === false/.test(card) && /j\.job === DAY_STORY_JOB && j\.enabled === false/.test(card) && /const past = day < today/.test(card) && /useDayStory\(day, past\)/.test(card))
check('a missing table shows nothing; a failed read is one line with Try again', /read\.data\?\.table === true/.test(card) && /<FailedRead what="the day notes" onRetry=\{onRetry\}/.test(card))
const hook = code('src/features/diary/hooks/useWriteDayStory.ts'), readHook = code('src/features/diary/hooks/useDayStory.ts')
check('Write goes through useMutationWithFeedback (its answer is the toast), logPayload false, refreshing the stories and the ledger',
  /useMutationWithFeedback\(/.test(hook) && /successMessage: \(message: string\) => message/.test(hook) && /logPayload: false/.test(hook) && /invalidates: \['aiDayStories'\]/.test(hook)
    && /aiDayStories: \[qk\.aiDayStories\.all, qk\.aiCalls\.all, qk\.claude\.usageAll, qk\.mealNames\.all\]/.test(read('src/shared/query/invalidate.ts')))
check('while a story is written the card asks again every minute', R.STORY_POLL_MS === 60000 && /refetchInterval: q => \(q\.state\.data\?\.story\?\.status === 'queued' \? STORY_POLL_MS : false\)/.test(readHook))
check('same job, one component: an opened Batches row renders the Diary card\'s own body (mode="row": no header), Text sent its own extra',
  /useDayStories\(\)/.test(batches) && /<DayStoryBody mode="row" day=\{story\.day\} today=\{today\} story=\{story\} extra=/.test(batches) && /storyDayLabel\(story\.day\)/.test(batches) && /aria-label="Day notes"/.test(batches)
    && !/storyParagraphs|whitespace-pre-line|dayStoryButton/.test(batches) && /export function DayStoryBody\(/.test(card) && /if \(mode === 'row'\) return body/.test(card) && /shown \? <DayStoryBody day=\{day\} today=\{today\} story=\{story\} \/>/.test(card))
const at1 = JSON.stringify(D.DIARY_BOARD[1]), at2 = JSON.stringify(D.DIARY_BOARD[2])
check('the Day notes card is one section of the Diary board: on a phone right after Check your day (near the top: owner-critic, 14.12.2026), on a laptop in the side column',
  D.DIARY_SECTIONS.includes('story') && at1 === J(['checks', 'story', 'timeline', 'entry']) && at2.includes('"story"') && /story: <DayStoryCard day=\{day\} \/>/.test(code('src/features/diary/components/DiaryView.tsx')))
const daily = code('src/features/daily/pages/DailyPage.tsx')
check('?date=D&view=diary opens that day\'s Diary (first load and while open); a value that is no view is the day view',
  /const mode = modeFromLink\(searchParams\.get\('view'\)\)/.test(daily) && /view === 'diary' \? view : 'day'/.test(daily) && /useState<Date>\(\(\) => dateFromParam\(dateParam\) \?\? new Date\(\)\)/.test(daily)
    && /const link = searchParams\.toString\(\)/.test(daily) && /if \(seen !== link\) \{[\s\S]*?if \(d\) setViewDate\(d\)/.test(daily))
// Part B's notice kind: its link is the one this page reads.
const N = require('../src/features/notifications/notificationKinds.ts')
const route = N.noticeRoute({ kind: 'day_story_ready', due_on: '2026-12-12', link_id: null, link_kind: null, subject_tmdb: null, subject_media: null })
check('the notice day_story_ready is a kind, in the app by default, and opens /daily?date=D&view=diary — the link this page reads',
  N.NOTICE_KINDS.some(k => k.kind === 'day_story_ready' && k.defaultChannel === 'in_app') && route === '/daily?date=2026-12-12&view=diary', route)

console.log('The harness\'s story_make')
const { claudeMock, dayStoryRows } = require('./harness/claude.cjs')
const { osloDay, osloInstant, addDays } = require('./harness/seed.cjs')
const today = osloDay(new Date())
const seeded = dayStoryRows(today, 'owner', osloInstant)
check('the seed has notes in every status a day apart from yesterday, a day with none, a rewrite with its earlier text (a story written before), and a story written before Diary v2, kept',
  J(seeded.stories.map(s => s.status)) === J(['ready', 'queued', 'skipped', 'failed', 'ready', 'ready']) && R.isNotes(R.readDayStory(seeded.stories[0])) && !R.isNotes(R.readDayStory(seeded.stories[5])) && R.readDayStory(seeded.stories[0]).placements.length === 2 && !seeded.stories.some(s => s.day === addDays(today, -5))
    && seeded.stories.some(s => s.made_by === 'app' && s.previous_content) && seeded.stories.every(s => s.call_id === null || seeded.calls.some(c => c.id === s.call_id)))
check('the seeded stories read through the app\'s own reader', R.readDayStories(seeded.stories).length === seeded.stories.length)
const store = { ownerId: 'owner', tables: { ai_day_stories: JSON.parse(J(seeded.stories)), ai_calls: [] } }
const mock = claudeMock()
const ask = (day, s = store, m = mock, anyway) => m({ body: { action: 'story_make', day, ...(anyway ? { anyway: true } : {}) }, store: s })
const q1 = ask(addDays(today, -1))
check('a ready day is queued again: { ok, queued, story_id, day }; as remakeStory, the good text stays on the row until the new one is ready (review, 14.12.2026)', q1.ok === true && q1.queued === true && q1.day === addDays(today, -1) && q1.story_id === seeded.stories[0].id
  && store.tables.ai_day_stories[0].status === 'queued' && store.tables.ai_day_stories[0].content === seeded.stories[0].content && store.tables.ai_calls.length === 1
  && !/export async function remakeStory[\s\S]*?content: null[\s\S]*?\n}/.test(read('supabase/claude-src/day-story-store.ts')))
check('the seeded sent text names the job as the server does (Job "…"), never "My job"', !seeded.stories.some(s => /My job/.test(s.facts.sent_text ?? '')) && /\(Job "Job Demo"\)/.test(seeded.stories[0].facts.sent_text)
  && /name = `Job \$\{quoted\(job\.title\)\}`/.test(read('supabase/claude-src/day-facts.ts')))
check('an already queued day answers already_queued and spends nothing', ask(addDays(today, -2)).skipped === 'already_queued' && store.tables.ai_calls.length === 1)
check('a day with none gets a new row; today and 31 days back are refused', ask(addDays(today, -5)).queued === true && store.tables.ai_day_stories.length === 7 && ask(today).ok === false && ask(addDays(today, -31)).ok === false)
check('all AI off refuses it in part A\'s shape (queued: false, reason, message)', (r => r.ok === false && r.queued === false && r.reason === 'off' && /switched off/.test(r.message))(ask(addDays(today, -3), { ownerId: 'o', tables: { ai_settings: [{ ai_enabled: false }] } })))
const thin = ask(addDays(today, -3))
check('a thin (skipped) day without anyway answers too_little and spends nothing; with anyway: true it is queued', thin.ok === true && thin.queued === false && thin.skipped === 'too_little' && store.tables.ai_calls.length === 2
  && ask(addDays(today, -3), store, mock, true).queued === true && store.tables.ai_calls.length === 3)
const capped = { ownerId: 'o', tables: { ai_day_stories: [], ai_calls: Array.from({ length: 5 }, () => ({ job: 'day_story', caller: 'app', created_at: new Date().toISOString() })) } }
check('the sixth Write of a day is refused with part A\'s sentence', (r => r.ok === false && r.reason === 'busy' && /At most 5 stories a day/.test(r.message))(ask(addDays(today, -1), capped)))
mock({ body: { action: 'report_check' }, store })
check('report_check reads the queued notes back as ready (the owner\'s words placed), the earlier text kept only when it changed', store.tables.ai_day_stories.every(s => s.status !== 'queued') && store.tables.ai_day_stories[0].content === seeded.stories[0].content && store.tables.ai_day_stories.every(s => s.status !== 'ready' || Array.isArray(s.placements)))
{
  const { RPCS } = require('./harness/rpc.cjs')
  const st = { ownerId: 'owner', tables: { meal_names: [{ id: 'n1', day: '2026-12-12', sitting: 'food:dinner:18:30', name: 'Salmon with potatoes', source: 'ai', ai_name: 'Salmon with potatoes' }] } }
  const b1 = RPCS.meal_name_set({ p_day: '2026-12-12', p_sitting: 'food:dinner:18:30', p_name: ' Laks med poteter ' }, st)
  const after1 = { ...st.tables.meal_names[0] }
  const b2 = RPCS.meal_name_set({ p_day: '2026-12-12', p_sitting: 'food:dinner:18:30', p_name: '' }, st)
  check('the harness\'s meal_name_set is 229\'s: the owner\'s name as typed (trimmed), the name before answered, "" puts the AI\'s back',
    J(b1) === J({ name: 'Salmon with potatoes', source: 'ai' }) && after1.name === 'Laks med poteter' && after1.source === 'owner' && J(b2) === J({ name: 'Laks med poteter', source: 'owner' }) && st.tables.meal_names[0].name === 'Salmon with potatoes' && st.tables.meal_names[0].source === 'ai')
}

console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
