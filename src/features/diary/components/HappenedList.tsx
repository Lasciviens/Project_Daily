import type { ReactNode } from 'react'
import { Truncate } from '../../../shared/ui'

/** One row of a day's "What happened": its time, a mark (an icon or an emoji) with what it says, a title and a
 *  short detail; `onOpen` makes the row a button that opens the thing. */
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
  onOpen?: () => void
  /** The button's description (its tooltip and accessible name), when the row opens something. */
  openTip?: string
}

/**
 * A day's "What happened" rows — time · mark · title · detail — the one list Personal → Diary and the picked day
 * beside Personal → Month draw them with (AGENTS.md: same job, one component; owner, 11.12.2026: "if there is a dot on
 * calendar it should also be on side so i see what i have done that day."). Each caller builds its own rows.
 */
export function HappenedList({ rows }: { rows: readonly HappenedListRow[] }) {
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
        return (
          <li key={r.key}>
            {r.onOpen ? (
              <button type="button" onClick={r.onOpen} title={r.openTip} aria-label={r.openTip}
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
