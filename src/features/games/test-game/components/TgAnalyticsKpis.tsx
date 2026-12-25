import type { ReactNode } from 'react'
import { CircleCheck, CirclePlay, Clock3, Gamepad2, Hourglass, LibraryBig, Star } from 'lucide-react'
import { StatTile } from '../../../../shared/ui'
import { formatPlaytime } from '../../api/playtimeFormat'
import type { TgaKpis, TgaTile } from './tgAnalyticsModel'
import { kpiPlaytime, plural } from './tgAnalyticsFormat'
import { backlogSub, completedSub, ownedShare, playedSub, playingSub } from './tgAnalyticsDrillCopy'
import { TgStars } from './TgStars'

/**
 * The headline row: six figures, each opening the list of games behind it. With fewer than three ratings an average says
 * nothing, so that slot shows how much of the view has recorded play instead.
 */
export function TgAnalyticsKpis({ k, windowed, ready, onOpen }: {
  k: TgaKpis
  windowed: boolean
  /** False while Steam and PlayStation are still being read: a count without them would tick up twice. */
  ready: boolean
  onOpen: (t: TgaTile) => void
}) {
  const tile = (kind: TgaTile, label: string, icon: ReactNode, value: ReactNode, hint: string, unit?: ReactNode) => (
    <li key={kind} className="min-w-0">
      <StatTile label={<>{label}<span className="sr-only"> (opens the games)</span></>} icon={icon} value={value} ready={ready} unit={unit} hint={hint} onClick={() => onOpen(kind)} className="h-full w-full !p-3 sm:!p-4" />
    </li>
  )
  return (
    <ul aria-label="Headline figures" className="grid grid-cols-2 gap-2 sm:gap-3 @[40rem]:grid-cols-3 @[62rem]:grid-cols-6">
      {tile('games', windowed ? 'Games played' : 'Games', <LibraryBig />, k.games, `on ${plural(k.platforms, 'platform')}`)}
      {tile('playing', 'Playing now', <CirclePlay />, k.playing, playingSub(k, windowed))}
      {tile('completed', windowed ? 'Finished' : 'Completed', <CircleCheck />, k.completed, completedSub(k, windowed), ownedShare(k, windowed))}
      {tile('playtime', 'Playtime', <Hourglass />,
        // Shortened to whole hours; the exact figure is its tooltip and heads the list it opens.
        k.playtimeSeconds > 0 ? <span title={formatPlaytime(k.playtimeSeconds / 60)}>{kpiPlaytime(k.playtimeSeconds)}</span> : '—',
        k.playedGames ? `lifetime · ${plural(k.playedGames, 'game')}` : 'No play time recorded')}
      {k.rated < 3
        ? tile('played', 'Played', <Gamepad2 />, k.played, playedSub(k))
        : tile('rating', 'Average rating', <Star />, k.avgStars != null ? k.avgStars.toFixed(1) : '—', `from ${plural(k.rated, 'rated game')}`,
          k.avgStars != null ? <TgStars stars={k.avgStars} size={12} /> : undefined)}
      {tile('backlog', 'Backlog', <Clock3 />, k.backlog, backlogSub(k, windowed))}
    </ul>
  )
}
