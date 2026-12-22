// The room a day's "What happened" keeps for the lines that land after its rows (owner, 22.12.2026: "Diary still takes
// long time to load. Dont we have the whole data already? What does it processing so much?" — the owner picked the
// lead's fix "A + B + C"; A, in the lead's words: "Rows show as soon as the day's own data is in (the 'than usual'
// lines fill in a moment later, in space kept for them)"). The rows wait for the day's own reads only; a "than usual"
// line and a highlight that needs the weeks before (dayCompare) arrive with their own reads. So nothing under them
// moves, the device remembers which of those lines a day showed when it last landed (one number per day in the layout
// memory, shared/hooks/useLayoutMemory) and keeps exactly their room while their reads are on the way. A day seen for
// the first time keeps the room of the day that landed last (as KeepRoom keeps any day's height) — less the lines
// this day cannot get at all (`cannotLand`). A guess that was wrong is not a jump: the room that stays empty closes,
// and a line nobody kept room for opens, with what stands under it gliding to its place (hooks/useLateGlide). Pure —
// scripts/verify-diary-speed.cjs runs it. The slots and the rules below are the builder's decisions (22.12.2026), not
// the owner's words.

import { HIGHLIGHT_RANK, MAX_HIGHLIGHTS, type HighlightKind } from './dayCompare'

/** A read the comparisons wait for (DiaryHistory's fields). */
export type UsualRead = 'nights' | 'steps' | 'workouts' | 'workDays'

/** The kinds of row that carry a "than usual" line (diaryTimeline.buildDiary), each with the read it waits for. */
const ROW_READ = { sleep: 'nights', health: 'steps', work: 'workDays', training: 'workouts' } as const satisfies Record<string, UsualRead>
type UsualRowKind = keyof typeof ROW_READ

/** The highlights that need the weeks before, each with its read (a first time reads only the day; a work day of 9
 *  hours is long on its own, an hour over its usual length needs the job's logged days). */
const HIGHLIGHT_READ = { 'steps-best': 'steps', 'sleep-longest': 'nights', 'work-long': 'workDays' } as const satisfies Partial<Record<HighlightKind, UsualRead>>
type UsualHighlightKind = keyof typeof HIGHLIGHT_READ

/**
 * The lines that can land late, each one bit of the day's remembered number: the night, the health row, the job's
 * day, the day's first two Hevy workouts (in the list's order), then the three highlights. Eight bits — at most 255,
 * inside what the layout memory holds as a number; a third workout's comparison keeps no room.
 */
const ROW_SLOTS: readonly { kind: UsualRowKind; nth: number }[] = [
  { kind: 'sleep', nth: 0 }, { kind: 'health', nth: 0 }, { kind: 'work', nth: 0 }, { kind: 'training', nth: 0 }, { kind: 'training', nth: 1 },
]
const HIGHLIGHT_SLOTS: readonly UsualHighlightKind[] = ['steps-best', 'sleep-longest', 'work-long']

interface RoomRow { key: string; kind: string; compare?: string | null; span?: unknown }
interface RoomHighlight { kind: HighlightKind }

/** The shown day and the device's day: a rule that never speaks on a day still running keeps no room there. */
export interface RoomDay { day: string; today: string }

/**
 * A line the day's own rows already rule out, whatever the weeks before say (dayCompare's rules) — no room is kept
 * for it, also when another day's memory says there was one: the steps are compared only on a day that is over; the
 * job's day only with both times logged (its row is a block then); a highlight needs its row — the steps of a day
 * that is over, a night, a job's day with both times.
 */
function cannotLand(line: UsualRowKind | UsualHighlightKind, rows: readonly RoomRow[], when: RoomDay | undefined): boolean {
  const running = !!when && when.day >= when.today
  const has = (kind: UsualRowKind) => rows.some(r => r.kind === kind)
  const loggedJob = rows.some(r => r.kind === 'work' && !!r.span)
  switch (line) {
    case 'health': case 'steps-best': return running || !has('health')
    case 'sleep': case 'sleep-longest': return !has('sleep')
    case 'work': case 'work-long': return !loggedJob
    case 'training': return !has('training')
  }
}

/** Each slot's row of this list (the nth row of its kind), or undefined. */
function slotRows<R extends RoomRow>(rows: readonly R[]): (R | undefined)[] {
  return ROW_SLOTS.map(s => rows.filter(r => r.kind === s.kind)[s.nth])
}

/** What the device remembers of a day once all of it has landed: which of the late lines it showed. */
export function usualLinesShown(rows: readonly RoomRow[], highlights: readonly RoomHighlight[]): number {
  let n = 0
  slotRows(rows).forEach((r, i) => { if (r?.compare) n |= 1 << i })
  HIGHLIGHT_SLOTS.forEach((kind, i) => { if (highlights.some(h => h.kind === kind)) n |= 1 << (ROW_SLOTS.length + i) })
  return n
}

export interface UsualRoom {
  /** The keys of the rows to keep a "than usual" line's room under. */
  rows: ReadonlySet<string>
  /** The highlights to keep a line for, by kind. */
  highlights: readonly HighlightKind[]
}

const NO_ROOM: UsualRoom = { rows: new Set(), highlights: [] }

/**
 * The room to keep now, from `remembered` — the day's own number, or on its first visit the last landed day's: a
 * line under each row that showed a comparison then, has none yet, can still get one (`cannotLand`) and whose read is
 * still `waiting`; a line for each highlight the same way — never more lines than the box holds (MAX_HIGHLIGHTS), and
 * never in place of a highlight that is already there. Nothing once every read has answered, and nothing for a number
 * that is not one of ours (the device's storage is input).
 */
export function usualRoom(remembered: number | undefined, rows: readonly RoomRow[], highlights: readonly RoomHighlight[], waiting: readonly UsualRead[], when?: RoomDay): UsualRoom {
  if (!waiting.length || remembered == null || !Number.isInteger(remembered) || remembered <= 0 || remembered >= 1 << (ROW_SLOTS.length + HIGHLIGHT_SLOTS.length)) return NO_ROOM
  const had = (bit: number) => (remembered & (1 << bit)) !== 0
  const keys = new Set<string>()
  slotRows(rows).forEach((r, i) => {
    const kind = ROW_SLOTS[i].kind
    if (r && !r.compare && had(i) && waiting.includes(ROW_READ[kind]) && !cannotLand(kind, kind === 'work' ? [r] : rows, when)) keys.add(r.key)
  })
  const free = Math.max(0, MAX_HIGHLIGHTS - highlights.length)
  const kinds = HIGHLIGHT_SLOTS
    .filter((kind, i) => had(ROW_SLOTS.length + i) && waiting.includes(HIGHLIGHT_READ[kind]) && !highlights.some(h => h.kind === kind) && !cannotLand(kind, rows, when))
    .slice(0, free)
  return keys.size || kinds.length ? { rows: keys, highlights: kinds } : NO_ROOM
}

/** A line of the highlights box: a highlight, or the room kept for one still on its way (`room`). */
export type HighlightLine<H extends RoomHighlight> = (H & { room?: false }) | { key: string; kind: HighlightKind; room: true }

/** The box's lines in the order they will stand in (dayCompare.HIGHLIGHT_RANK): each kept line where its highlight
 *  lands, so the ones already there don't move when it does. */
export function highlightLines<H extends RoomHighlight & { key: string }>(highlights: readonly H[], room: readonly HighlightKind[]): HighlightLine<H>[] {
  const lines: HighlightLine<H>[] = [
    ...highlights.map(h => ({ ...h, room: false as const })),
    ...room.map(kind => ({ key: `room:${kind}`, kind, room: true as const })),
  ]
  return lines
    .map((line, i) => ({ line, i }))
    .sort((a, b) => HIGHLIGHT_RANK.indexOf(a.line.kind) - HIGHLIGHT_RANK.indexOf(b.line.kind) || a.i - b.i)
    .map(x => x.line)
}
