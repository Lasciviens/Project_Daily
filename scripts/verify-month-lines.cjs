#!/usr/bin/env node
/*
 * Verification — Personal → Month's lines under the dates
 * (src/features/daily/monthLines.ts, owner 25.11.2026: "Text under dates about
 * the insight. I want to see overview on my month." + "some checkbox to hide or
 * show categories"): the lines per kind per day — an emoji and a name (owner,
 * 11.12.2026: "small emojis please and better naming") — each from its
 * feature's own rule (Training's session states, Shop's spent, the year
 * review's watches), the phone's emoji marks, the picked day's What happened,
 * the kinds hidden and shown, the stored choice, and that the month reads each
 * kind once — never one read per day. Runs the real modules through sucrase.
 *
 *   Run:  node scripts/verify-month-lines.cjs
 */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const M = require('../src/features/daily/monthLines')
const H = require('../src/features/daily/monthHappened')

let passed = 0, failed = 0
function eq(got, want, name) {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name} — got ${g}, want ${w}`) }
}
const ok = (cond, name) => eq(!!cond, true, name)
const known = nok => ({ nok, missing: 0, pending: 0 })

console.log('The kinds')
eq(M.MONTH_KINDS, ['dates', 'tasks', 'training', 'plans', 'media', 'money'], 'six kinds, in the order their lines stand')
eq(M.MONTH_KINDS.map(k => M.MONTH_KIND[k].label), ['Dates', 'Tasks', 'Training', 'Plans', 'Media', 'Money'], 'each checkbox is one word')
ok(M.MONTH_KINDS.every(k => M.MONTH_KIND[k].tip.startsWith(M.MONTH_KIND[k].label)), 'each tooltip starts with its own word (short buttons)')
eq(new Set(M.MONTH_KINDS.map(k => M.MONTH_KIND[k].tint)).size, 6, 'each kind its own tint')
ok(M.MONTH_KIND.plans.tint === 6 && M.MONTH_KIND.training.tint === 2, "Plans is the slate, clearly apart from Training's violet (the plum read as the same purple)")
eq(M.MONTH_KINDS.map(k => M.MONTH_KIND[k].emoji), ['🎂', '📋', '🏋️', '🗓️', '🎬📺', '💸'], 'each kind its emoji (owner, 11.12.2026: "small emojis please") — the key on its checkbox (Media: 🎬 a film, 📺 an episode)')

console.log('Names, not counts (owner, 11.12.2026)')
eq(M.stripLeadEmoji('📺 Severance S2E11'), 'Severance S2E11', 'a title that starts with an emoji (an episode plan, planThis.ts) loses it: the line has its own')
eq(M.stripLeadEmoji('🏋️ Lower A'), 'Lower A', '…an emoji with its variation selector too')
eq(M.stripLeadEmoji('🎬🍿 Dune'), '🍿 Dune', '…only one')
eq(M.stripLeadEmoji('Lower A 💪'), 'Lower A 💪', '…never one inside the title')
eq(M.stripLeadEmoji('📺'), '📺', '…and never the whole title')
eq(M.episodeCode(2, 11), 'S2E11', 'an episode reads S2E11 — the owner\'s way, no leading zeros')
eq(M.episodeCode(1, 3), 'S1E3', '…S1E3, never S01E03')
eq(M.episodeCode(null, 3), null, '…none without a season')
eq(M.tasksText(3, 0), '3 open', 'tasks: "3 open"')
eq(M.tasksText(3, 2), '3 open · 2 done', 'tasks: open and done')
eq(M.tasksText(0, 1, 2, 1), '1 done · 2 missed · 1 cancelled', 'tasks: a past day keeps its record — missed and cancelled are said (owner-critic, 25.11.2026)')
eq(M.tasksText(0, 0), null, 'tasks: nothing → no line')
{
  const one = (state) => M.tasksLine({ open: state === 'open' ? 1 : 0, done: state === 'done' ? 1 : 0, missed: state === 'missed' ? 1 : 0, cancelled: state === 'cancelled' ? 1 : 0 }, [{ title: 'Job Power', state }])
  eq(['open', 'done', 'missed', 'cancelled'].map(k => one(k).text), ['Job Power', 'Job Power · Done', 'Job Power · Missed', 'Job Power · Cancelled'], 'tasks: one task by its name — open no word, else Done / Missed / Cancelled')
  eq(one('missed').emoji, '📋', '…led by the Tasks emoji')
  const several = M.tasksLine({ open: 2, done: 1, missed: 1, cancelled: 0 }, [{ title: 'A', state: 'open' }, { title: 'B', state: 'open' }, { title: 'C', state: 'done' }, { title: 'D', state: 'missed' }])
  eq([several.text, several.said], ['2 open · 1 done · 1 missed', 'A, B, C · Done, D · Missed'], 'tasks: several by their counts; the day\'s button names every one')
  eq(M.tasksLine({ open: 0, done: 0 }), null, 'tasks: none → no line')
}
{
  const plan = (state, o = {}) => ({ kind: 'plan', title: 'Lower A', state, ...o })
  const line = (...things) => M.trainingLine(things)?.text
  eq(line({ kind: 'workout', title: 'Lower A' }), 'Lower A ✓', 'training: a workout done → "Lower A ✓"')
  eq(line({ kind: 'workout', title: 'Lower A' }, { kind: 'workout', title: 'Run club' }), 'Lower A ✓ +1', '…two workouts: "+1"')
  eq(line(plan('upcoming')), 'Lower A', 'training: planned (upcoming) → its name, never "Planned" (owner: "what is planned? no one knows before clicking")')
  eq(line(plan('today')), 'Lower A', '…planned today → its name')
  eq(line(plan('now')), 'Lower A', '…on now → its name')
  eq(line(plan('pending')), 'Lower A · Still open', 'training: pending → "· Still open" (SESSION_LABEL)')
  eq(line(plan('missed')), 'Lower A · Missed', 'training: missed → "· Missed" (SESSION_LABEL, never a warn tone: a line has none)')
  eq(line(plan('skipped')), 'Lower A · Skipped', 'training: skipped → "· Skipped"')
  eq(line(plan('done')), 'Lower A ✓', 'training: a plan done by hand or by a Strava activity → "✓"')
  eq(line(plan('done', { elsewhere: { date: '2026-11-26', shift: 2 } })), 'Lower A ✓ +2d', 'training: done on another day → "✓ +2d" (shiftShort)')
  eq(line(plan('done', { elsewhere: { date: '2026-11-22', shift: -2 } })), 'Lower A ✓ −2d', '…two days early → "✓ −2d"')
  eq(line({ kind: 'activity', title: 'Morning Run' }), 'Morning Run ✓', 'training: a Strava-only day gets a line by the activity\'s name — done: ✓')
  eq(line(plan('skipped', { title: 'Upper B' }), plan('missed'), { kind: 'workout', title: 'Run club' }), 'Run club ✓ +2', 'training: what was done leads, then the day-mark order; "+N" for the rest')
  eq(line(plan('upcoming', { title: '🏋️ Upper A' })), 'Upper A', 'training: a title\'s own emoji is dropped')
  eq(M.trainingLine([plan('done', { elsewhere: { date: '2026-11-26', shift: 2 } }), plan('missed', { title: 'Upper B' })]).said,
    'Upper B · Missed, Lower A · Done 26.11.2026 · 2 days late', 'training: the day\'s button says every session in Training\'s own words (doneWord)')
  eq(M.trainingLine([]), null, 'training: nothing → no line')
  eq(M.trainingLine([plan('upcoming')]).emoji, '🏋️', '…led by the Training emoji')
}
eq(M.plansLine(['Dentist']), { emoji: '🗓️', name: 'Dentist', tail: '', text: 'Dentist', said: 'Dentist' }, 'plans: the slot by its title')
eq(M.plansLine(['📺 Severance S2E11', 'Dentist', 'Haircut']).text, 'Severance S2E11 +2', 'plans: the first slot, "+N" for the rest; a title\'s emoji dropped')
eq(M.plansLine([]), null, 'plans: nothing → no line')
{
  const film = (title, at) => ({ kind: 'movie', title, at, tmdbId: 1 })
  const ep = (title, s, e, at) => ({ kind: 'episode', title, season: s, episode: e, at, tmdbId: 2 })
  eq(M.mediaLine([film('Dune', '2026-11-03T20:00:00Z')]), { emoji: '🎬', name: 'Dune', tail: '', text: 'Dune', said: 'Dune' }, 'media: a film by its name — never "1 film" (owner, 11.12.2026)')
  eq(M.mediaLine([ep('Severance', 2, 11, '2026-11-03T20:00:00Z')]), { emoji: '📺', name: 'Severance', tail: 'S2E11', text: 'Severance S2E11', said: 'Severance S2E11' }, 'media: an episode → "📺 Severance S2E11"')
  const many = M.mediaLine([ep('Severance', 2, 11, '2026-11-03T20:00:00Z'), ep('Severance', 2, 12, '2026-11-03T21:00:00Z'), film('Dune', '2026-11-03T23:00:00Z')])
  eq([many.emoji, many.text, many.said], ['🎬', 'Dune +2', 'Dune, Severance S2E11, Severance S2E12'], 'media: several — a film first, "+N" for the rest; the button names every one')
  eq(M.mediaLine([ep('Severance', 2, 11, '2026-11-03T20:00:00Z'), ep('Severance', 2, 12, '2026-11-03T21:00:00Z'), ep('Severance', 2, 13, '2026-11-03T22:00:00Z')]).text,
    'Severance S2E13 +2', 'media: only episodes — the latest leads ("📺 Severance S2E11 +2", the owner\'s choice)')
  eq(M.mediaLine([{ kind: 'episode', title: null, season: null, episode: null, at: '2026-11-03T20:00:00Z' }]).text, 'A show', 'media: a watch whose title is not known still shows, never a blank')
  eq(M.mediaLine([]), null, 'media: nothing → no line')
}
eq(M.moneyText(known(3290)), '3 290 NOK', "money: Shop's wording")
eq(M.moneyText({ nok: 0, missing: 1, pending: 0 }), 'Amount unknown', 'money: a price missing is never 0')
eq(M.moneyText(undefined), null, 'money: nothing spent → no line')
eq(M.moneyLine(known(3290), ['Desk lamp', 'Desk lamp · Wall mount']), { emoji: '💸', name: '3 290 NOK', tail: '', text: '3 290 NOK', said: '3 290 NOK — Desk lamp, Desk lamp · Wall mount' }, 'money: "💸 3 290 NOK"; the button names what it was spent on')

console.log('Per day')
{
  const p = M.plansByDay([
    { date: '2026-11-03', category: 'personal', title: 'Haircut', start_time: '15:00:00' },
    { date: '2026-11-03', category: 'work', title: 'Stand-up', start_time: '09:00:00' },
    { date: '2026-11-03', category: 'training', title: 'Lower A', start_time: '07:00:00' },
    { date: '2026-11-04', category: 'personal', title: 'Dentist', start_time: null },
    { date: '2026-11-04', category: 'personal', task_id: 'task-1', title: 'Call', start_time: '08:00:00' },
  ])
  eq(p.get('2026-11-03'), { titles: ['Stand-up', 'Haircut'] }, "the day's slots by title, by start; a training slot is the training line's")
  eq(p.get('2026-11-04'), { titles: ['Dentist'] }, "a timed task's slot is the Tasks line's, never named twice (owner-critic, 25.11.2026)")
  eq(p.has('2026-11-06'), false, 'a day with nothing has no entry')
  const hook = require('fs').readFileSync(require('path').join(__dirname, '../src/features/daily/hooks/useMonthLines.ts'), 'utf8')
  eq(/useCalendar|calendar\/hooks/.test(hook), false, 'the month reads no Google Calendar events')
}
{
  const w = M.mediaByDay([
    { day: '2026-11-03', kind: 'movie' }, { day: '2026-11-03', kind: 'episode' }, { day: '2026-11-03', kind: 'episode' },
    { day: '2026-11-04', kind: 'episode' },
  ])
  eq(w.get('2026-11-03').length, 3, 'every watch on its own day')
  eq(w.get('2026-11-04').length, 1, 'another day')
}
{
  const m = M.moneyByDay([
    { day: '2026-11-03', kind: 'bought', amount: known(1000) },
    { day: '2026-11-03', kind: 'cost', amount: known(200) },
    { day: '2026-11-03', kind: 'sold', amount: known(5000) },
    { day: '2026-11-04', kind: 'refund', amount: known(300) },
    { day: '2026-11-05', kind: 'sold', amount: known(700) },
  ])
  eq(m.get('2026-11-03'), known(1200), 'spent = purchases + costs; a sale is money in, not spent')
  eq(m.get('2026-11-04'), known(-300), 'a refund takes off')
  eq(m.has('2026-11-05'), false, 'a day with only a sale has no money line')
  eq(M.moneyText(m.get('2026-11-04')), '−300 NOK', 'a refund day reads as minus')
}

console.log('The phone\'s marks and the room a day keeps')
{
  const facts = { tasks: { open: 2, done: 1, missed: 1, cancelled: 0 }, training: [{ kind: 'plan', title: 'Lower A', state: 'upcoming' }], plans: { titles: ['Haircut'] },
    media: [{ kind: 'episode', title: 'Severance', season: 2, episode: 11, at: '2026-11-03T20:00:00Z' }], money: known(500) }
  eq(M.dayMarks(M.shownSlots(M.dayLines(facts), [])).map(m => m.emoji), ['📋', '🏋️', '🗓️', '📺', '💸'], 'a phone\'s day: one emoji per kind with something, in the kinds\' order — the line\'s own (📺 for an episode)')
  eq(M.dayMarks(M.shownSlots(M.dayLines(facts), ['plans', 'money'])).map(m => m.kind), ['tasks', 'training', 'media'], '…a hidden kind has no mark')
  eq(M.dayMarks(M.shownSlots(M.dayLines({}), [])), [], 'nothing that day: no marks')
  const day = (n) => M.shownSlots(M.dayLines({ tasks: { open: n >= 1 ? 1 : 0, done: 0 }, plans: n >= 2 ? { titles: ['Haircut'] } : undefined, media: n >= 3 ? [{ kind: 'movie', title: 'Dune', at: '2026-11-03T20:00:00Z' }] : undefined }), [])
  eq(M.monthLineRoom([day(0), day(2), day(1)], true), 2, 'a day keeps room for the most lines any day of the month has')
  eq(M.monthLineRoom([day(3)], false), 3, '…3 lines until every read answered')
  eq(M.monthLineRoom([day(1)], false, Infinity, 2), 2, '…while reads are coming: the room the month took last time on this device')
  eq(M.monthLineRoom([day(3)], false, Infinity, 2), 3, '…or more, once the lines already shown need it (never cut)')
  eq(M.monthLineRoom([day(0)], true), 0, 'an empty month keeps no line room')
  const counts = M.tasksLine({ open: 0, done: 1, missed: 2, cancelled: 1 })
  const long = [{ kind: 'tasks', line: counts }, { kind: 'plans', line: M.plansLine(['Haircut']) }, { kind: 'media', line: M.mediaLine([{ kind: 'movie', title: 'The Extraordinarily Long Voyage', at: '2026-11-03T20:00:00Z' }]) }]
  eq([M.lineRows(counts, 16), M.lineRows(M.plansLine(['Haircut']), 16)], [2, 1], 'a counts line longer than the day wraps once (1469), a short one keeps one row')
  eq(M.lineFit(long[2].line, 16), { form: 'line', text: 'The Extraordinarily Long Voyage', rows: 1 }, '…a name with no tail is cut on its one line')
  eq(M.monthLineRoom([long], true, 16), 4, "the room counts a wrapped counts line's two rows")
  eq(M.monthLineRoom([long], true, 40), 3, '…and one row where the day is wide enough (1795)')
}

console.log('The tail is never cut (owner-critic, 11.12.2026: a cut "· Missed" read as open)')
{
  const missed = M.tasksLine({ open: 0, done: 0, missed: 1 }, [{ title: 'Stretch and foam roll', state: 'missed' }])
  eq([missed.name, missed.tail, missed.counts], ['Stretch and foam roll', '· Missed', '1 missed'], 'a line keeps its name and its tail apart; one task carries its counts form')
  eq(M.lineFit(missed, 30), { form: 'line', text: 'Stretch and foam roll · Missed', rows: 1 }, 'room for both: one row')
  eq(M.lineFit(missed, 16), { form: 'line', text: 'Stretch and foam roll · Missed', rows: 1 }, 'the name cut, the tail whole: at least 6 characters of name beside "· Missed" (16 wide)')
  eq(M.lineFit(missed, 12), { form: 'counts', text: '1 missed', rows: 1 }, 'too narrow to name it with its word: one task falls back to the counts — never an open-looking name (1469)')
  const ep = M.mediaLine([1, 2, 3].map(n => ({ kind: 'episode', title: 'Severance', season: 2, episode: 10 + n, at: `2026-11-03T2${n}:00:00Z` })))
  eq([ep.name, ep.tail], ['Severance', 'S2E13 +2'], 'media: the show is the name, "S2E13 +2" the tail')
  eq(M.lineFit(ep, 18), { form: 'line', text: 'Severance S2E13 +2', rows: 1 }, '…fits: one row')
  eq(M.lineFit(ep, 12), { form: 'wrap', text: 'Severance S2E13 +2', rows: 2 }, '…too narrow: the tail whole on a second row (S2E11 shows on the laptop too)')
  eq(M.lineRows(ep, 12), 2, '…and the room counts it')
  eq(M.lineFit(M.trainingLine([{ kind: 'plan', title: 'Lower A', state: 'missed' }]), 12), { form: 'wrap', text: 'Lower A · Missed', rows: 2 }, 'training: "Lower A · Missed" — the state word on its own row when the day is narrow')
  eq(M.lineFit(M.plansLine(['Dentist']), 4), { form: 'line', text: 'Dentist', rows: 1 }, 'a line with no tail never wraps')
  eq(M.MIN_NAME_CHARS, 6, 'at least 6 characters of a name beside its tail')
}

console.log('Each kind shows as it lands, under the ones above it')
{
  const all = { dates: true, tasks: true, training: true, plans: true, media: true, money: true }
  eq(M.landedKinds(all, []), ['dates', 'tasks', 'training', 'plans', 'media', 'money'], 'every kind answered: every line')
  eq(M.landedKinds({ ...all, training: false }, []), ['dates', 'tasks'], 'Training still reading: Dates and Tasks show; Plans, Media and Money wait under it (a line never lands above one shown)')
  eq(M.landedKinds({ ...all, training: false }, ['training']), ['dates', 'tasks', 'plans', 'media', 'money'], 'a hidden kind never holds the others back')
  eq(M.landedKinds({ ...all, dates: false }, []), [], 'the top kind still reading: nothing yet')
}

console.log('Tasks on a calendar day: only the ones with a time (owner, 07.12.2026)')
{
  const TODAY = '2026-12-07'
  const t = (id, o = {}) => ({ id, status: 'open', due_date: null, due_time: null, completed_at: null, ...o })
  const tasks = [
    t('timed', { due_date: '2026-12-08', due_time: '08:00:00' }),
    t('anytime', { due_date: '2026-12-07' }),                                  // Kitchen Scale: dated, no time
    t('undated'),
    t('overdue', { due_date: '2026-12-01' }),                                  // open, no time, before today
    t('overdueTimed', { due_date: '2026-12-02', due_time: '16:00:00' }),     // open, timed, before today: today's ANYTIME row
    t('doneUntimed', { due_date: '2026-12-03', status: 'done', completed_at: '2026-12-03T10:00:00+01:00' }),
    t('doneTimed', { due_date: '2026-12-04', due_time: '09:00:00', status: 'done', completed_at: '2026-12-05T10:00:00+01:00' }),
    t('repeatDay', { due_date: '2026-12-09', schedule_block_id: 'gym', occurrence_date: '2026-12-09' }),
    t('allDayRepeat', { due_date: '2026-12-09', schedule_block_id: 'chores', occurrence_date: '2026-12-09' }),
    t('missedDay', { due_date: '2026-12-06', schedule_block_id: 'gym', occurrence_date: '2026-12-06', status: 'cancelled', closed_reason: 'missed', completed_at: '2026-12-06T23:59:59+01:00' }),
  ]
  const slotTask = t('slotted', { due_date: '2026-12-10' })
  const slots = [
    { date: '2026-12-10', start_time: '16:00:00', task: slotTask },          // Magic 16:00
    { date: '2026-12-11', start_time: null, task: t('allDaySlot', { due_date: '2026-12-11' }) },
    { date: '2026-12-12', start_time: '10:00:00', task: null },              // a slot with no task: the Plans line's
    { date: '2026-12-08', start_time: '08:00:00', task: tasks[0] },          // the same task by its slot and its time: once
  ]
  const plans = new Map([['gym', '07:00:00']])
  const timed = M.timedEntriesByDay(tasks, slots, plans)
  const byDay = new Map([...timed].map(([day, list]) => [day, list.map(e => e.task)]))
  const ids = day => (byDay.get(day) ?? []).map(x => x.id)
  eq(ids('2026-12-08'), ['timed'], 'a due time on its day counts there — once, with its slot at the same time')
  eq(ids('2026-12-10'), ['slotted'], 'a slot with a start counts its task on the slot\'s day')
  eq(ids('2026-12-07'), [], 'a dated task with no time (anytime) counts on no day — the Day plan\'s ANYTIME list only')
  ok(![...byDay.values()].flat().some(x => ['anytime', 'undated', 'overdue', 'doneUntimed', 'allDaySlot', 'allDayRepeat'].includes(x.id)),
    'no time, no count: undated, overdue, done without a time, a slot or a repeat with no time')
  eq(ids('2026-12-09'), ['repeatDay'], 'a repeat\'s day with a time counts on its day (the repeat\'s time); an all-day repeat\'s does not')
  const count = day => M.calendarTaskCounts(byDay.get(day) ?? [], day, TODAY)
  eq(count('2026-12-08'), { open: 1, done: 0, missed: 0, cancelled: 0, skipped: 0 }, 'open with a time: 1 open')
  eq(count('2026-12-02'), { open: 0, done: 0, missed: 0, cancelled: 0, skipped: 0 }, 'an overdue timed task counts neither on its old day (carried to today) nor today (no time there) — never twice')
  eq(count('2026-12-04'), { open: 0, done: 1, missed: 0, cancelled: 0, skipped: 0 }, 'done with a time: done on its timed day, as its row shows')
  eq(count('2026-12-06'), { open: 0, done: 0, missed: 1, cancelled: 0, skipped: 0 }, 'a repeat\'s day closed as missed on its day')
  eq(M.calendarTaskCounts([t('r', { due_date: '2026-12-05', schedule_block_id: 'gym', occurrence_date: '2026-12-05' })], '2026-12-05', TODAY), { open: 0, done: 0, missed: 1, cancelled: 0, skipped: 0 }, 'a past repeat\'s day left open is missed, never carried')
  eq(M.calendarTaskCounts([t('c', { due_date: '2026-12-08', due_time: '08:00:00', status: 'cancelled', completed_at: '2026-12-01T10:00:00+01:00' })], '2026-12-08', TODAY), { open: 0, done: 0, missed: 0, cancelled: 1, skipped: 0 }, 'cancelled on another day: still its timed day\'s — one rule with done (the calendar shows the plan\'s day)')
  // A repeat's day skipped (Skip this day, On leave): Skipped, by dayItems.repeatState — never Cancelled.
  const sk = t('s', { title: 'Job Power', due_date: '2026-12-05', due_time: '08:00:00', schedule_block_id: 'job', occurrence_date: '2026-12-05', status: 'cancelled', closed_reason: null, completed_at: '2026-12-05T06:00:00+01:00' })
  eq(M.calendarTaskCounts([sk], '2026-12-05', TODAY), { open: 0, done: 0, missed: 0, cancelled: 0, skipped: 1 }, 'a repeat\'s day skipped counts as skipped, never cancelled')
  eq(M.tasksLine(M.calendarTaskCounts([sk], '2026-12-05', TODAY), M.taskStatesOn([sk], '2026-12-05', TODAY))?.text, 'Job Power · Skipped', '…and its line names it "Job Power · Skipped"')
  eq(M.tasksText(1, 0, 0, 1, 2), '1 open · 2 skipped · 1 cancelled', 'the counts say skipped apart from cancelled')
  eq(M.calendarTaskCounts([t('m', { due_date: '2026-12-05', due_time: '07:00:00', schedule_block_id: 'gym', occurrence_date: '2026-12-05', status: 'cancelled', closed_reason: 'missed', completed_at: '2026-12-06T03:00:00+01:00' })], '2026-12-05', TODAY), { open: 0, done: 0, missed: 1, cancelled: 0, skipped: 0 }, 'missed: on its timed day too, whenever it was closed')
  {
    // A tick patches the range's own row; the slot's embedded copy is the old state until the slots are read again.
    const ticked = t('slotted', { due_date: '2026-12-10', status: 'done', completed_at: '2026-12-07T09:00:00+01:00' })
    const fresh = M.timedEntriesByDay([ticked], [{ date: '2026-12-10', start_time: '16:00:00', task: slotTask }], new Map())
    eq(M.calendarTaskCounts(fresh.get('2026-12-10').map(e => e.task), '2026-12-10', TODAY), { open: 0, done: 1, missed: 0, cancelled: 0, skipped: 0 }, 'a slot\'s task is the range read\'s row when it has it: a tick shows at once')
    eq(M.timedEntriesByDay([], [{ date: '2026-12-10', start_time: '16:00:00', task: slotTask }], new Map()).get('2026-12-10')[0].task.status, 'open', '…the slot\'s own copy only for a task outside the range read')
  }

  // Personal → Month's Upcoming list beside the calendar (owner, 07.12.2026, asked whether it drops Kitchen Scale and
  // Huawei tartı ilan finn — today, no time — too: "Yes, drop them there too"): the same timed entries, open, today on.
  const times = day => (timed.get(day) ?? []).map(e => [e.task.id, e.time])
  eq(times('2026-12-08'), [['timed', '08:00:00']], 'each timed task carries its time: one entry for its slot and its due time at the same time')
  eq(times('2026-12-10'), [['slotted', '16:00:00']], '…a slotted task the slot\'s start')
  eq(times('2026-12-09'), [['repeatDay', '07:00:00']], '…a repeat\'s day the repeat\'s time')
  eq(M.timedEntriesByDay([t('two', { due_date: '2026-12-08', due_time: '18:00:00' })], [{ date: '2026-12-08', start_time: '09:30:00', task: t('two') }], new Map()).get('2026-12-08').map(e => e.time), ['09:30:00'],
    'a task on one day by its slot and a later due time: once, at the earliest')
  const up = M.upcomingTimed(new Map([...timed, ['2026-12-07', [{ task: t('late', { due_date: '2026-12-07', due_time: '20:00:00' }), time: '20:00:00' }, { task: t('early', { due_date: '2026-12-07', due_time: '06:00:00' }), time: '06:00:00' }, { task: t('shut', { due_date: '2026-12-07', due_time: '05:00:00', status: 'done', completed_at: '2026-12-07T05:10:00+01:00' }), time: '05:00:00' }]]]), TODAY)
  eq(up.map(([day, list]) => [day, list.map(e => e.task.id)]), [['2026-12-07', ['early', 'late']], ['2026-12-08', ['timed']], ['2026-12-09', ['repeatDay']], ['2026-12-10', ['slotted']]],
    'Upcoming: from today on, day by day, each day by time; only open tasks with a time')
  ok(!up.flatMap(([, list]) => list).some(e => ['anytime', 'undated', 'overdue', 'overdueTimed', 'allDaySlot', 'allDayRepeat'].includes(e.task.id)),
    'Upcoming lists no anytime task (Kitchen Scale under today), no undated or overdue one, no slot or repeat with no time')
  eq(M.upcomingTimed(new Map([['2026-12-07', [{ task: t('gone', { status: 'done' }), time: '09:00:00' }]]]), TODAY), [], 'a day with nothing open to come has no heading')
}

console.log('Training counts once')
{
  const session = { source_type: 'training_session', hevy_routine_id: null }
  const routine = { source_type: 'manual', hevy_routine_id: 'r1' }
  const chore = { source_type: 'manual', hevy_routine_id: null }
  eq([M.onTasksLine(session, true), M.onTasksLine(routine, true), M.onTasksLine(chore, true)], [false, false, true], 'Training shown: a training session is its line\'s, not Tasks\'')
  eq([M.onTasksLine(session, false), M.onTasksLine(routine, false)], [true, true], 'Training hidden: it counts under Tasks again')
}

console.log('Dates (254): the day\'s important dates, by name')
{
  const day = '2026-12-31'
  const on = [{ name: 'Ola Nordmann', kind: 'birthday', month: 12, day: 31, year: 1986 }, { name: 'Our wedding', kind: 'anniversary', month: 12, day: 31, year: null }]
  const l = M.dayLines({ dates: { on, day } }).dates
  eq([l.emoji, l.text, l.said], ['🎂', 'Ola Nordmann +1', 'Ola Nordmann turns 40, Our wedding'], 'the first by name with its own emoji, "+N" for the rest; the button reads each with its years')
  eq(M.dayLines({ dates: { on: on.slice(1), day } }).dates.text, 'Our wedding', 'one: its name')
  eq(M.dayLines({ dates: { on: [], day } }).dates, null, 'none that day: no line')
  eq(M.dayAccessibleName('Thursday 31.12.2026', M.shownSlots(M.dayLines({ dates: { on, day } }), [])), 'Thursday 31.12.2026 — Dates: Ola Nordmann turns 40, Our wedding', 'the day reads it aloud')
}

console.log('Hiding and showing')
{
  const lines = M.dayLines({ tasks: { open: 1, done: 0, names: [{ title: 'Job Power', state: 'open' }] }, training: [{ kind: 'workout', title: 'Lower A' }],
    media: [{ kind: 'episode', title: 'Severance', season: 2, episode: 11, at: '2026-11-03T20:00:00Z' }, { kind: 'movie', title: 'Dune', at: '2026-11-03T22:00:00Z' }] })
  eq(Object.fromEntries(Object.entries(lines).map(([k, l]) => [k, l && `${l.emoji} ${l.text}`])),
    { dates: null, tasks: '📋 Job Power', training: '🏋️ Lower A ✓', plans: null, media: '🎬 Dune +1', money: null }, 'one line per kind, an emoji and a name; a kind not read is null')
  eq(M.shownSlots(lines, []).map(s => s.kind), ['dates', 'tasks', 'training', 'plans', 'media', 'money'], 'every kind has its slot, empty ones kept (the room never changes with the data)')
  eq(M.shownSlots(lines, ['training', 'money']).map(s => [s.kind, s.line?.text ?? null]), [['dates', null], ['tasks', 'Job Power'], ['plans', null], ['media', 'Dune +1']], 'a hidden kind has no slot and no line')
  eq(M.shownSlots(lines, [...M.MONTH_KINDS]), [], 'all hidden: no lines')
  const name = M.dayAccessibleName('Wednesday 25.11.2026', M.shownSlots(lines, ['training']))
  eq(name, 'Wednesday 25.11.2026 — Tasks: Job Power; Media: Dune, Severance S2E11', 'the button reads the date, then every name of each shown kind')
  ok(!/\p{Extended_Pictographic}/u.test(name), '…with no emoji')
  eq(M.dayAccessibleName('Wednesday 25.11.2026', M.shownSlots(M.dayLines({}), [])), 'Wednesday 25.11.2026', 'an empty day reads just the date')
}
eq(M.toggleHidden([], 'money'), ['money'], 'hide one')
eq(M.toggleHidden(['money', 'tasks'], 'training'), ['tasks', 'training', 'money'], 'hidden kinds stay in the kinds order')
eq(M.toggleHidden(['money'], 'money'), [], 'show it again')
eq(M.hiddenOf(JSON.stringify(['money', 'media'])), ['media', 'money'], 'the stored choice reads back')
eq(M.hiddenOf('not json'), [], 'a broken value shows every kind')
eq(M.hiddenOf(JSON.stringify(['money', 'weather', 3])), ['money'], 'an unknown kind is dropped')
eq(M.hiddenOf(null), [], 'nothing stored: every kind shows')

console.log('The picked day\'s What happened (owner, 11.12.2026: "if there is a dot on calendar it should also be on side")')
{
  const rows = H.happenedRows({
    watches: [
      { kind: 'episode', title: 'Severance', season: 2, episode: 11, at: '2026-11-03T20:15:00+01:00', tmdbId: 95396 },
      { kind: 'movie', title: 'Dune', at: '2026-11-03T22:40:00+01:00', tmdbId: 438631 },
      { kind: 'movie', title: null, at: '2026-11-03T23:10:00+01:00', tmdbId: null },
    ],
    money: [
      { key: 'b:1', id: 'item-1', kind: 'bought', label: null, amount: known(3290), title: 'Desk lamp' },
      { key: 'c:2', id: 'item-1', kind: 'cost', label: 'Wall mount', amount: known(200), title: 'Desk lamp' },
      { key: 'g:3', id: 'item-2', kind: 'refund', label: null, amount: known(300), title: 'Kettle' },
      { key: 'g:4', id: 'item-3', kind: 'sold', label: null, amount: known(900), title: 'Old phone' },
    ],
    workouts: [{ id: 'w1', title: 'Lower A', start_time: '2026-11-03T07:05:00+01:00', minutes: 52 }],
    activities: [{ id: 'a1', title: 'Morning Run', start_date: '2026-11-03T06:10:00+01:00', minutes: 31 }],
  })
  eq(rows.map(r => [r.when, r.emoji, r.title, r.detail]), [
    ['06:10', '🏃', 'Morning Run', null],
    ['07:05', '🏋️', 'Lower A', null],
    ['20:15', '📺', 'Severance', 'S2E11'],
    ['22:40', '🎬', 'Dune', null],
    ['23:10', '🎬', 'A film', null],
    ['', '💸', 'Desk lamp', '3 290 NOK'],
    ['', '💸', 'Desk lamp · Wall mount', '200 NOK'],
    ['', '💸', 'Kettle · Refund', '−300 NOK'],
  ], 'time · emoji · name · detail, by time; every watch (S2E11), every purchase, cost and refund the cell counts (never a sale), the workouts and activities no plan covered; money (a day, no time) last')
  eq(rows.map(r => r.open), [null, { kind: 'workout', id: 'w1' }, { kind: 'media', tmdbId: 95396, mediaType: 'tv' }, { kind: 'media', tmdbId: 438631, mediaType: 'movie' }, null,
    { kind: 'shop-item', id: 'item-1' }, { kind: 'shop-item', id: 'item-1' }, { kind: 'shop-item', id: 'item-2' }],
    'each row opens its thing: the show or film by TMDB id, the Shop thing, the workout\'s session (a Strava activity and a watch with no id open nothing)')
  eq(rows.map(r => r.span), [{ from: '06:10', to: '06:41', minutes: 31 }, { from: '07:05', to: '07:57', minutes: 52 }, null, null, null, null, null, null],
    'a workout and an activity are blocks from their start for their minutes (the Diary\'s rule: the minutes move to the block\'s line)')
  eq(rows.map(r => r.part), ['morning', 'morning', 'evening', 'evening', 'evening', 'allday', 'allday', 'allday'], 'each row carries its part of the day (the Diary\'s boundaries); money is All day')
  eq(H.happenedRows({}), [], 'nothing that day: no rows')
  eq(H.moneyName({ kind: 'cost', label: null, title: 'Desk lamp' }), 'Desk lamp · Cost', 'a cost with no label is "Cost"')
}

console.log('Reads: once per month, never per day; the choice is per device and cleared at sign-out')
{
  const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
  const hook = src('src/features/daily/hooks/useMonthLines.ts')
  const widget = src('src/features/daily/components/MonthWidget.tsx')
  const reads = ["useHevyWorkoutsRange(from, to, { enabled: on('training') })", "useStravaActivities(strava, { enabled: on('training') })", "useTrainingPlansByDate(from, to, { enabled: on('training') })",
    "usePlanContext({ enabled: on('training') })", "useTimeBlocksRange(from, to, { enabled: on('plans') })", "useWatchesBetween(from, to, { enabled: on('media') })", "useShopSpentBetween(from, to, { enabled: on('money') })"]
  ok(reads.every(r => hook.includes(r)), 'each kind is one ranged read in useMonthLines, and a hidden kind reads nothing')
  ok(!/useShopItems\(|useShopCosts\(|useYearReview|useMovies|useTVSeries/.test(hook) && !/useWatchingGlance|useYearReview/.test(src('src/features/daily/components/summary/DayLine.tsx')), 'the month never reads a whole library or every shop row (owner, 07.12.2026: "it takes so long time to load the month why?")')
  const watchApi = src('src/features/media/api/watchesApi.ts')
  const ranged = watchApi.slice(watchApi.indexOf('export async function fetchWatchesInRange'))
  {
    // The names (owner, 11.12.2026: "write the name there with emoji. if its a series; then show series name and S2E11"):
    // each read takes only the named title columns — a film's or show's title and TMDB id, an episode's season and
    // number — never TMDB's whole answer (metadata_json, tens of KB a title: the month's slow load, 07.12.2026).
    const selects = [...ranged.slice(0, ranged.indexOf('\n}\n')).matchAll(/\.select\('([^']*)'\)/g)].map(m => m[1])
    const allowed = new Set(['kind', 'watched_at', 'repeat_count', 'season_number', 'episode_number', 'id', 'title', 'tmdb_id'])
    const columns = sel => sel.replace(/[a-z_]+:/g, '').replace(/[a-z_]+\(/g, ',').replace(/\)/g, ',').split(',').map(c => c.trim()).filter(Boolean)
    eq(selects, [
      'kind, watched_at, season_number, episode_number, movie:user_movie_entries(movie:movies(title, tmdb_id)), tv_series(title, tmdb_id)',
      'watched_at, repeat_count, watches:media_watches(id), movie:movies(title, tmdb_id)',
      'watched_at, repeat_count, season_number, episode_number, watches:media_watches(id), tv_series(title, tmdb_id)',
    ], 'the Media line reads the month\'s watches (media_watches by watched_at) and the dated films and episodes with no watch rows, each with its title')
    ok(selects.every(sel => columns(sel).every(c => allowed.has(c))) && !/metadata_json|\*/.test(ranged.slice(0, ranged.indexOf('\n}\n'))),
      '…only the named title columns, never metadata_json or a whole row')
    ok(/from\('media_watches'\)\s*\.select\('[^']*'\)\.gte\('watched_at', fromIso\)\.lte\('watched_at', toIso\)/.test(ranged), '…in the month only')
  }
  const shopApi = src('src/features/shop/api/shopApi.ts')
  ok(/fetchShopItemsSpentBetween[\s\S]{0,600}\.eq\('status', 'bought'\)[\s\S]{0,300}disposed_on\.gte/.test(shopApi) && /fetchShopCostsSpentBetween[\s\S]{0,400}\.gte\('spent_on', from\)/.test(shopApi), "the Money line reads the month's bought or gone things and costs")
  ok(/useNeighbourMonths\(neighbour\(subMonths\(viewDate, 1\)\), neighbour\(addMonths\(viewDate, 1\)\), hidden, allLanded\)/.test(widget), 'the month before and after are read once this month has landed, so the arrows switch at once')
  ok(!/days\.(map|forEach)\([^)]*use[A-Z]/.test(widget) && !/factsOf[\s\S]{0,200}useQuery/.test(hook), 'no hook is called per day')
  const calendarHook = src('src/features/daily/hooks/useCalendarTasks.ts')
  const strip = src('src/features/daily/components/WeekStrip.tsx')
  ok(/useTasksByMonth\(monthStart, monthEnd, \{ enabled: !hidden\.includes\('tasks'\) \}\)/.test(widget) && /useCalendarTasks\(fromStr, toStr, tasksQ\.data, \{ withoutTraining: trainingShown/.test(widget)
    && /useCalendarTasks\(formatLocalDate\(weekStart\), formatLocalDate\(weekEnd\), tasks\)/.test(strip) && /calendar\.countsOn\(d\)\.open/.test(strip) && /openCount\(d\)/.test(strip),
    'the month and the week strip count through one rule (useCalendarTasks) over their one task read')
  ok(/timedEntriesByDay\(/.test(calendarHook) && /calendarTaskCounts\(/.test(calendarHook) && /open: c\.open \+ repeats\.toDoOn\(day\), missed: c\.missed \+ repeats\.missedOn\(day\)/.test(calendarHook),
    'a day counts its tasks with a time plus the repeat days with a time to do, or missed')
  ok(/t\.start_time != null && \(!withoutTraining \|\| t\.category !== 'training'\)/.test(src('src/features/daily/hooks/useSchedule.ts')), 'a repeat with no time (an all-day series) counts on no calendar day')
  ok(/onTasksLine\(t, withoutTraining\)/.test(calendarHook) && /onTasksLine\(s\.task, withoutTraining\)/.test(calendarHook),
    'while Training is shown, its sessions and training repeats stay off the Tasks line (open, done, missed, cancelled and the header count)')
  ok(/monthDays\.reduce\(\(n, day\) => n \+ calendar\.countsOn\(day\)\.open, 0\)/.test(widget), 'the "N open" pill follows the same rule: the open tasks with a time on the month\'s days')
  ok(!/\.status\s*===\s*'done'/.test(widget), 'no hand-written done check (taskRules.countTasks)')
  const keyHook = src('src/features/daily/hooks/useMonthKinds.ts')
  const key = /MONTH_KINDS_KEY = '([^']+)'/.exec(keyHook)?.[1]
  ok(key && src('src/security/accountState.ts').includes(`'${key}'`), `the stored choice (${key}) is cleared at sign-out`)
  ok(/<Checkbox\b/.test(widget) && /from '\.\.\/\.\.\/\.\.\/shared\/ui'/.test(widget), 'the checkboxes are the shared primitive')
  ok(!/CalendarFilter/.test(widget), "the Month card's header has no Google calendar filter (Google Calendar went, 25.11.2026)")
  ok(/missedOn: \(day: string\) => \(day < today \? repeatDaysOn\(templates, day, asTasks\) : 0\)/.test(src('src/features/daily/hooks/useSchedule.ts')),
    'missed = repeat days closed as missed (or left open) on their day + past repeat days with no task')
  {
    const api = src('src/features/todo/api/tasksApi.ts')
    const byMonth = api.slice(api.indexOf('export async function fetchTasksByMonth'), api.indexOf('export async function fetchTasksByMonth') + 400)
    ok(!/neq\('status', 'cancelled'\)/.test(byMonth), "the month's task read keeps cancelled tasks (missed and cancelled are counted; a closed repeat day is not counted twice)")
  }
  ok(/workouts\.isError \|\| activities\.isError \|\| plans\.isError/.test(hook), 'a failed Strava read names Training as not loaded')
  ok(/const lineRoom = allLanded \? roomSoFar : Math\.min\(monthLineRoom\(\[\.\.\.monthSlots\.values\(\)\], false, charsPerLine, before\)/.test(widget)
    && /useRememberedCount\(`\$\{monthRoomKey\(phone\)\}:lines`/.test(widget) && /<LineText line=\{line\} charsPerLine=\{charsPerLine\} \/>/.test(widget) && /<Truncate className="min-w-0">\{line\.name\}<\/Truncate>\s*\{tail\}/.test(widget) && /<span className="shrink-0 whitespace-nowrap">\{line\.tail\}<\/span>/.test(widget) && /!inMonth && 'self-start'/.test(widget),
    'each day keeps the month\'s most lines (while reads come: the room it took last time); a day of another month is its number only')
  ok(/landedKinds\(\{ tasks:/.test(widget) && /shownSlots\(dayLines\(facts\), MONTH_KINDS\.filter\(k => !landed\.includes\(k\)\)/.test(widget), 'each kind\'s line shows as soon as it and the kinds above it have landed')
  ok(/names: calendar\.namesOn\(dateStr\)/.test(widget) && /taskStatesOn\(/.test(calendarHook) && /calendarTaskCounts\(\[t\], day, today, lastDayOf\)/.test(src('src/features/daily/monthLines.ts')),
    'a task\'s word (Done, Missed, Cancelled) comes from the one count rule (calendarTaskCounts), never a status check of its own')
  ok(/text-meta text-fg-2" style=\{\{ minHeight: `\$\{room\}rem` \}\}/.test(widget) && !/text-micro'\)/.test(widget), 'the lines are 12px at every grid width (no 11px step)')
  ok(/<DayMarks slots=\{allLanded \? slots : \[\]\}/.test(widget) && !/DayDots|DayCounts|tint-dot/.test(widget) && /const marks = dayMarks\(slots\)/.test(widget) && /marks\.map\(m =>/.test(widget),
    'a phone shows the kinds\' emoji marks, no names (owner, 11.12.2026: "Emoji marks"); the wide grid an emoji in place of the tint dot')
  ok(/useRememberedCount\(`\$\{monthRoomKey\(phone\)\}:marks`, rowsNow, allLanded && !withLines && !failed\.length,/.test(widget)
      && /const countRows: 1 \| 2 = \(allLanded \? rowsNow : rowsBefore\) >= 2 \? 2 : 1/.test(widget)
      && /const rowsNow = narrowMarks && marksAtMost > 3 \? 2 : 1/.test(widget),
    'the phone marks\' room: the busiest day decides once landed, remembered on this device before (no shift when the marks come)')
  ok(/marks\.length === 4 && 'w-7'/.test(widget), 'four marks sit 2 × 2, never three and a lone one')
  ok(/mark=\{MONTH_KIND\[k\]\.emoji\}/.test(widget), 'each checkbox carries its kind\'s emoji: the key')
  {
    const page = src('src/features/daily/pages/DailyPage.tsx')
    const side = src('src/features/daily/components/MonthDayHappened.tsx')
    const section = page.slice(page.indexOf('function MonthSection'), page.indexOf('function DayCardHeader'))
    ok(/const \{ hidden, toggle \} = useMonthKinds\(\)/.test(section) && /<MonthWidget big hidden=\{hidden\} onToggle=\{toggle\}/.test(section) && !/useMonthKinds\(/.test(widget),
      'the kinds\' choice is kept by the Month tab (MonthSection): the calendar and the picked day follow the same checkboxes')
    ok(/<MonthDayHappened date=\{date\} hidden=\{hidden\} \/>/.test(page.slice(page.indexOf('function PickedDay'))) && /lazyPart\('daily-month-day'/.test(page),
      'the picked day lists What happened after its Day plan, loaded apart from Daily\'s first download')
    ok(/useMonthLines\(from, to, hidden\)/.test(side) && !/useQuery|use[A-Z]\w*Range\(|useWatchesBetween|useShopSpentBetween/.test(side),
      '…from the month\'s own reads (the same keys: no read of its own, never one per day)')
    ok(/<HappenedList rows=/.test(side) && /<HappenedList highlights=\{highlightLines\(highlights, room\.highlights\)\} rows=/.test(src('src/features/diary/components/DiaryView.tsx')) && !/<ol\b/.test(src('src/features/diary/components/DiaryView.tsx')),
      'the Diary\'s What happened and the picked day\'s render through the one row list (HappenedList)')
    ok(/<FailedRead what=\{failed\.map\([^\n]*onRetry=\{retry\}/.test(side), '…a failed read is one compact line with Try again')
    ok(/<KeepRoom ids="dailyMonthDay"/.test(side), '…and it keeps the room the part took last time while the reads come, under one key (never one per picked day)')
    ok(/const shown = shownActivities\(data\)/.test(hook) && (hook.match(/shown\.map\(/g) || []).length === 2
        && JSON.stringify(H.shownActivities({ openPlans: [{ session: { doneBy: 'activity' } }, { session: { doneBy: 'activity' } }], activities: ['a', 'b'] })) === '["b"]'
        && JSON.stringify(H.shownActivities({ openPlans: [{ session: { doneBy: 'workout' } }], activities: ['a'] })) === '["a"]',
      'a plan an activity closed stands for it: that activity is left out of the line and of What happened alike (each thing once) — at most one a day, since any activity that day covers every plan (shownActivities, the Diary\'s rule too)')
    ok(/export const CARDIO_EMOJI = '🏃'/.test(src('src/features/daily/monthLines.ts')) && /emoji: CARDIO_EMOJI, what: 'Trained on Strava'/.test(src('src/features/daily/monthHappened.ts')),
      'one mark rule on the Month and the Diary: 🏃 for cardio (a Strava activity), 🏋️ for strength (a Hevy workout)')
    ok(M.wrapName('The Lighthouse Keeper', 'S1E2 +1', 9) === 'The Ligh…' && M.wrapName('The Lighthouse Keeper', 'S1E2 +1', 14) === 'The Lighthouse Kee…' && M.wrapName('Dune', '✓', 9) === 'Dune'
        && /const name = wrapName\(line\.name, line\.tail, charsPerLine\)/.test(widget) && /<span className="whitespace-nowrap">\{glued \? `\$\{name\.slice\(cut \+ 1\)\}\\u00a0` : ''\}\{line\.tail\}<\/span>/.test(widget)
        && !/'flex-col' : 'gap-1'/.test(widget),
      'a name too long for one row takes two, its ending whole at the end of the last — never a one-line name with the ending alone under it')
    ok(/const withLines = \(gridWidth \?\? 0\) >= 34/.test(widget), 'names or marks by the grid\'s own width (a phone held sideways shows names), never the phone breakpoint')
    const list = src('src/features/diary/components/HappenedList.tsx')
    ok(/modal\.open\(\{ kind: 'media'/.test(list) && /kind: 'training-session', workoutId/.test(list) && /open: r\.open/.test(src('src/features/diary/components/DiaryView.tsx')),
      'the one list opens what a row names, for the Diary and the Month alike')
    ok(/aria-label=\{label\}/.test(list) && /const label = \[tip, r\.aiNamed \? 'Named by AI' : '', r\.sub, r\.compare/.test(list) && /r\.markLabel/.test(list.slice(list.indexOf('const tip'))), '…its button\'s name keeps the row\'s kind and time (and, read aloud, its comparison and note)')
  }
  ok(!/min-h-\[44px\]/.test(widget) && !/pointer:coarse/.test(src('src/shared/ui/Checkbox.tsx')), 'no 44px touch step on the day buttons or the checkboxes')
  ok(/title=\{name\}/.test(widget) && /aria-label=\{name\}/.test(widget), 'a day\'s button shows its lines in words on hover (title) and reads them aloud')
  ok(widget.indexOf('role="alert"') > 0 && widget.indexOf('role="alert"') < widget.indexOf('<KindPicker'), 'a failed read sits in the header row (the grid never moves)')
  ok(/<KeepRoom ids=\{monthRoomKey\(phone\)\}/.test(widget) && /rememberedLayout\(monthRoomKey\(phone\)\)/.test(src('src/features/daily/pages/DailyPage.tsx')), 'the lazy month\'s fallback keeps the height the card took last time')
  {
    const page = src('src/features/daily/pages/DailyPage.tsx')
    const upcoming = page.slice(page.indexOf('function UpcomingActivities'))
    ok(/const \{ timed \} = useCalendarTasks\(todayStr, formatLocalDate\(end\), tasks\)/.test(upcoming) && /upcomingTimed\(timed, todayStr\)/.test(upcoming) && !/due_time|isOpenTask|\.filter\(/.test(upcoming),
      'the Month tab\'s Upcoming lists through the calendar\'s one rule (useCalendarTasks → upcomingTimed), never a second filter of its own')
    ok((page.match(/<UpcomingActivities /g) ?? []).length === 2 && page.indexOf('<UpcomingActivities ') > page.indexOf('function MonthSection'), 'Upcoming is the Month tab\'s only')
  }
  ok(/const NO_CAP = '200rem'/.test(src('src/features/daily/dailyBoards.ts')) && /export const PICKER_MAIN = NO_CAP/.test(src('src/features/daily/dailyBoards.ts')), 'the calendar\'s "no cap" width is named')
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
