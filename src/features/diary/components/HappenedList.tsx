import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { NotebookPen, Sparkles } from 'lucide-react'
import { useEntityModal } from '../../../shared/modals'
import { Truncate } from '../../../shared/ui'
import { repeatDayRequest } from '../../daily/dayItems'
import type { HappenedOpen } from '../happenedOpen'
import { useLateGlide } from '../hooks/useLateGlide'
import { MealNameSheet } from '../../recipes/components/MealNameLine'
import { blockRem, DAY_PART_LABEL, groupByPart, spanLine, type DayPart, type RowSpan } from '../happenedTimeline'

/** What a kept line holds: one space that keeps the line's height. */
const NBSP = '\u00A0'

/** One row of a day's "What happened": its time, a mark (an icon or an emoji) with what it says, a title and a
 *  short detail; `open` makes the row a button that opens the thing. */
export interface HappenedListRow {
  key:     string
  /** "HH:MM"; '' or '—' when the thing has no time. */
  when:    string
  mark:    ReactNode
  /** What the mark says, read aloud in its place ("Watched"). */
  markLabel: string
  title:   string
  /** Lines the title may take before it is cut (a meal lists its foods: 2). */
  titleLines?: 1 | 2
  detail?: string | null
  open?: HappenedOpen | null
  /** The part of the day it is listed under (happenedTimeline.partOfMinute). */
  part:    DayPart
  /** A thing with a start and an end: a block whose height follows its length, "15:26–16:18 · 52m". */
  span?:   RowSpan | null
  /** Compared to usual: "40 min less than usual" (Diary only; dayCompare). */
  compare?: string | null
  /** The comparison's read hasn't answered and the row showed one last time: its line's room is kept (usualRoom). */
  compareRoom?: boolean
  /** The owner's own words about this row, shown as typed under it (a Check your day note). Several: a line each. */
  note?:   string | null
  /** A line under the title: a named meal's foods (Diary v2). */
  sub?:    string | null
  /** The title is the AI's name for the meal: ✨ before it. */
  aiNamed?: boolean
}

/** A line at the top of the list (dayCompare.dayHighlights) — or, `room`, the line kept for one whose read hasn't
 *  answered yet (usualRoom): no words, so the ones under it don't move when it lands. */
export type HappenedHighlight = { key: string; emoji: string; label: string; text: string; room?: false } | { key: string; room: true }

/**
 * A day's "What happened" — the one list Personal → Diary and the picked day beside Personal → Month draw it with
 * (AGENTS.md: same job, one component; owner, 11.12.2026: "if there is a dot on calendar it should also be on side so i
 * see what i have done that day."). Diary v2 (owner, 14.12.2026: "Highlights at top", "Notes on the right row",
 * "Grouped by part of day", "Better visuality... A training in example took 52 minutes show it like 16:26 to 15:18
 * vertically blocked.", "Design should be clean ok?"): the highlights first, then the rows under Morning / Day /
 * Evening (Night after midnight, All day last); a thing with a start and an end is a block as tall as it was long
 * (within a floor and a cap: happenedTimeline.blockRem), a moment a compact row on the same time column. Each caller
 * builds its own rows; the Month passes no highlights or comparisons (its list is what the Day plan has no row for).
 * `late`: lines or highlights may still land after the rows (the Diary's comparisons) — what then has to move glides
 * there (useLateGlide); with the room kept right nothing moves at all.
 */
export function HappenedList({ rows, highlights, late = false }: { rows: readonly HappenedListRow[]; highlights?: readonly HappenedHighlight[]; late?: boolean }) {
  const list = useRef<HTMLDivElement>(null)
  useLateGlide(list, late)
  const modal = useEntityModal()
  const navigate = useNavigate()
  const groups = useMemo(() => groupByPart(rows), [rows])
  // A meal's name: the rename popup Food uses (one component), opened in place.
  const [naming, setNaming] = useState<Extract<HappenedOpen, { kind: 'meal-name' }> | null>(null)
  const openThing = (o: HappenedOpen) => {
    switch (o.kind) {
      case 'media': return modal.open({ kind: 'media', tmdbId: o.tmdbId, mediaType: o.mediaType })
      case 'shop-item': return modal.open({ kind: 'shop-item', id: o.id })
      case 'workout': return modal.open({ kind: 'training-session', workoutId: o.id })
      case 'health-workout': return modal.open({ kind: 'health-workout', id: o.id })
      case 'task': return modal.open({ kind: 'task', id: o.id })
      case 'training-task': return modal.open({ kind: 'training-session', taskId: o.taskId })
      case 'plan-block': return modal.open({ kind: 'plan-block', blockId: o.blockId })
      case 'repeat-day': return modal.open(repeatDayRequest(o.id, o.date))
      case 'book': return modal.open({ kind: 'book', id: o.id })
      case 'page': return navigate(o.to)
      case 'meal-name': return setNaming(o)
    }
  }
  return (
    <div ref={list} className="relative flex flex-col gap-3">
      {highlights && highlights.length > 0 && (
        // Only kept lines yet: plain quiet room, no box — nothing shows and goes if no highlight comes.
        <ul data-part="highlights" aria-label="Highlights" aria-hidden={highlights.every(h => h.room) || undefined}
          className={`flex flex-col gap-1 rounded-row px-3 py-2 ${highlights.every(h => h.room) ? '' : 'bg-surface-2'}`}>
          {highlights.map(h => (h.room ? (
            // A kept line: the same mark box and one line of text, empty.
            <li key={h.key} aria-hidden className="flex min-w-0 items-start gap-2 text-body">
              <span className="h-5 w-4 shrink-0" />
              <span className="min-w-0 flex-1">{NBSP}</span>
            </li>
          ) : (
            <li key={h.key} className="flex min-w-0 items-start gap-2 text-body text-fg">
              <span role="img" aria-label={h.label} className="flex h-5 w-4 shrink-0 items-center justify-center text-meta">{h.emoji}</span>
              <Truncate className="min-w-0 flex-1 tabular-nums">{h.text}</Truncate>
            </li>
          )))}
        </ul>
      )}
      {groups.map(g => (
        <section key={g.part} data-part={`part:${g.part}`} aria-label={DAY_PART_LABEL[g.part]}>
          <h3 className="section-label mb-0.5">{DAY_PART_LABEL[g.part]}</h3>
          <ol className="flex flex-col">
            {g.rows.map(r => <Row key={r.key} row={r} onOpen={openThing} />)}
          </ol>
        </section>
      ))}
      {naming && <MealNameSheet day={naming.day} sitting={naming.sitting} name={naming.name} onClose={() => setNaming(null)} />}
    </div>
  )
}

function Row({ row: r, onOpen }: { row: HappenedListRow; onOpen: (o: HappenedOpen) => void }) {
  const head = (
    <span className="flex min-w-0 items-start gap-2">
      <span role="img" aria-label={r.markLabel} className="flex h-5 w-4 shrink-0 items-center justify-center text-meta text-fg-muted [&_svg]:h-4 [&_svg]:w-4">{r.mark}</span>
      {r.aiNamed && <Sparkles aria-label="Named by AI" className="mt-[0.1875rem] h-3.5 w-3.5 shrink-0 text-fg-muted" />}
      <Truncate lines={r.titleLines ?? 1} className="min-w-0 flex-1 text-body text-fg">{r.title}</Truncate>
      {r.detail && <span className="shrink-0 pt-px text-meta tabular-nums text-fg-muted">{r.detail}</span>}
    </span>
  )
  // Under the title, lined up with it (past the mark): the block's time range, the comparison, the owner's note.
  const under = (
    <>
      {r.sub && <Truncate lines={2} className="block pl-6 text-meta text-fg-muted">{r.sub}</Truncate>}
      {r.span && <span className="block pl-6 text-meta tabular-nums text-fg-muted">{spanLine(r.span)}</span>}
      {r.compare ? <span className="block pl-6 text-meta text-fg-muted">{r.compare}</span>
        : r.compareRoom ? <span aria-hidden className="block pl-6 text-meta">{NBSP}</span> : null}
      {r.note && (
        <span data-part={`note:${r.key}`} className="flex min-w-0 items-start gap-1.5 pl-6 pt-0.5 text-meta text-fg-2">
          <span role="img" aria-label="Your note" className="flex h-4 shrink-0 items-center text-fg-faint [&_svg]:h-3 [&_svg]:w-3"><NotebookPen /></span>
          <Truncate lines={3} className="block min-w-0 flex-1 whitespace-pre-line">{r.note}</Truncate>
        </span>
      )}
    </>
  )
  const body = r.span ? (
    // A block: as tall as the thing was long (a floor and a cap), a bar down its left side.
    <span className="flex min-w-0 flex-1 flex-col rounded-row border-l-[3px] border-line-strong bg-surface-2 py-1 pl-1.5 pr-2"
      style={{ minHeight: `${blockRem(r.span.minutes)}rem` }}>
      {head}
      {under}
    </span>
  ) : (
    // A row's mark and title line up with a block's (past its bar and padding).
    <span className="flex min-w-0 flex-1 flex-col pl-[calc(3px+0.375rem)]">
      {head}
      {under}
    </span>
  )
  const inner = (
    <>
      <span className={`w-[2.6rem] shrink-0 text-meta tabular-nums text-fg-muted ${r.span ? 'pt-[0.3125rem]' : 'pt-px'}`}>{r.when}</span>
      {body}
    </>
  )
  const open = r.open
  // The button's name keeps what the row says: the thing, its kind and its time ("Open The Archive · S2E6 — Watched an
  // episode at 21:00"), and a block its range.
  // A meal's row opens its name's popup: the button says so.
  const verb = r.open?.kind === 'meal-name' ? (r.open.name ? 'Rename' : 'Name the meal') : 'Open'
  const tip = `${verb} ${[r.title, r.detail].filter(Boolean).join(' · ')} — ${r.markLabel}${r.span ? ` ${spanLine(r.span)}` : r.when && r.when !== '—' ? ` at ${r.when}` : ''}`
  // Read aloud, the comparison and the note too (the name replaces what the button holds).
  const label = [tip, r.aiNamed ? 'Named by AI' : '', r.sub, r.compare, r.note ? `Your note: ${r.note}` : ''].filter(Boolean).join('. ')
  return (
    <li data-part={`row:${r.key}`}>
      {open ? (
        <button type="button" onClick={() => onOpen(open)} title={tip} aria-label={label}
          className="row-interactive -mx-1 flex w-[calc(100%+0.5rem)] min-w-0 items-start gap-2 rounded-control px-1 py-1 text-left transition-colors duration-100">
          {inner}
        </button>
      ) : (
        <div className="flex min-w-0 items-start gap-2 py-1">{inner}</div>
      )}
    </li>
  )
}
