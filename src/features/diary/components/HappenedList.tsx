import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useEntityModal } from '../../../shared/modals'
import { Truncate } from '../../../shared/ui'
import { repeatDayRequest } from '../../daily/dayItems'
import type { HappenedOpen } from '../happenedOpen'

/** One row of a day's "What happened": its time, a mark (an icon or an emoji) with what it says, a title and a
 *  short detail; `open` makes the row a button that opens the thing. */
export interface HappenedListRow {
  key:     string
  /** "HH:MM"; '' or '–' when the thing has no time. */
  when:    string
  mark:    ReactNode
  /** What the mark says, read aloud in its place ("Watched"). */
  markLabel: string
  title:   string
  /** Lines the title may take before it is cut (a meal lists its foods: 2). */
  titleLines?: 1 | 2
  detail?: string | null
  open?: HappenedOpen | null
}

/**
 * A day's "What happened" rows — time · mark · title · detail — the one list Personal → Diary and the picked day
 * beside Personal → Month draw them with (AGENTS.md: same job, one component; owner, 11.12.2026: "if there is a dot on
 * calendar it should also be on side so i see what i have done that day."). Each caller builds its own rows.
 */
export function HappenedList({ rows }: { rows: readonly HappenedListRow[] }) {
  const modal = useEntityModal()
  const navigate = useNavigate()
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
    }
  }
  return (
    <ol className="flex flex-col divide-y divide-line">
      {rows.map(r => {
        const inner = (
          <>
            <span className="w-[2.6rem] shrink-0 pt-px text-meta tabular-nums text-fg-muted">{r.when}</span>
            <span role="img" aria-label={r.markLabel} className="flex h-5 w-4 shrink-0 items-center justify-center text-meta text-fg-muted [&_svg]:h-4 [&_svg]:w-4">{r.mark}</span>
            <Truncate lines={r.titleLines ?? 1} className="min-w-0 flex-1 text-body text-fg">{r.title}</Truncate>
            {r.detail && <span className="shrink-0 pt-px text-meta tabular-nums text-fg-muted">{r.detail}</span>}
          </>
        )
        const open = r.open
        // The button's name keeps what the row says: the thing, its kind and its time ("Open The Archive · S2E6 —
        // Watched an episode at 21:00").
        const tip = `Open ${[r.title, r.detail].filter(Boolean).join(' · ')} — ${r.markLabel}${r.when && r.when !== '–' ? ` at ${r.when}` : ''}`
        return (
          <li key={r.key}>
            {open ? (
              <button type="button" onClick={() => openThing(open)} title={tip} aria-label={tip}
                className="row-interactive -mx-1 flex w-[calc(100%+0.5rem)] min-w-0 items-start gap-2 rounded-control px-1 py-1.5 text-left transition-colors duration-100">
                {inner}
              </button>
            ) : (
              <div className="flex min-w-0 items-start gap-2 py-1.5">{inner}</div>
            )}
          </li>
        )
      })}
    </ol>
  )
}
