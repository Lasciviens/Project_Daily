import { Link } from 'react-router-dom'
import { CalendarPlus, Gamepad2 } from 'lucide-react'
import { Cell, Fig } from './cellKit'
import { FailedRead } from '../../../../shared/components/FailedRead'
import { HeadingLink } from '../../../../shared/components/HeadingLink'
import { Truncate, cx } from '../../../../shared/ui'
import { LOOK } from '../../../../shared/look'
import { useLastPlayed, usePlayQueue } from '../../../games/hooks/useGameLibrary'
import { formatDate } from '../../../../shared/utils/dateFormat'
import { usePlanThis } from '../../../items/usePlanThis'
import type { QueueGame } from '../../../games/types'

// What to play — the top of the Play Queue, with "plan a session for this day"
// without leaving Daily. Queue order itself is managed on /games.
export function GamesCard({ date }: { date: string }) {
  const { data: queue = [], isError, isLoading } = usePlayQueue()
  // The game played last, up to the shown day (any library; one row).
  const { data: last } = useLastPlayed(date)
  const planThis = usePlanThis()
  const top = queue.slice(0, 3)

  const plan = (g: QueueGame) => { void planThis({ kind: 'game', id: g.id, title: g.title, date }) }

  return (
    <Cell icon={<Gamepad2 />} title="Play next" action={<HeadingLink to="/games">Queue</HeadingLink>}
      figures={isLoading ? undefined : top.length === 0 ? 'Queue is empty' : <Fig>{top[0].title}</Fig>}>
      {last && <Truncate as="p" className="-mt-1 text-meta tabular-nums text-fg-muted">Last played {formatDate(last.last_played_at)} · {last.title}</Truncate>}

      {isError ? <FailedRead what="your games" /> : top.length === 0 ? (
        <Link to="/games" className="flex min-h-[44px] items-center text-body text-fg-muted hover:text-accent-600">Play queue is empty — add games</Link>
      ) : (
        <ul className={cx('flex flex-col', LOOK === 'a' ? 'gap-1' : 'gap-1.5')}>
          {top.map((g, i) => (
            <li key={g.id} className="flex items-center gap-2.5">
              {g.primary_cover_url ? (
                <img src={g.primary_cover_url} alt="" className={cx('shrink-0 rounded-[6px] border border-line object-cover', LOOK === 'a' ? 'h-8 w-6' : 'h-10 w-8')} />
              ) : (
                <div className={cx('grid shrink-0 place-items-center rounded-[6px] bg-surface-2 text-fg-faint', LOOK === 'a' ? 'h-8 w-6' : 'h-10 w-8')}>
                  <Gamepad2 className="h-4 w-4" aria-hidden />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <Truncate as="p" fullText={`${i + 1}. ${g.title}`} className="text-body font-semibold text-fg">
                  <span className="mr-1 font-normal tabular-nums text-fg-muted">{i + 1}.</span>{g.title}
                </Truncate>
                {g.series_name && <Truncate as="p" className="text-meta text-fg-muted">{g.series_name}</Truncate>}
              </div>
              <button
                type="button"
                onClick={() => plan(g)}
                aria-label={`Plan a session of ${g.title}`}
                className={cx('icon-btn-bordered shrink-0 [&_svg]:h-4 [&_svg]:w-4', LOOK === 'a' && '!h-8 !w-8')}
              >
                <CalendarPlus aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Cell>
  )
}
