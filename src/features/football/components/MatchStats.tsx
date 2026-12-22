import { cx, useChartColors } from '../../../shared/ui'
import type { FbStat, FbStatKey } from '../footballMatchDetail'

/** Lines where the larger number is the side that did more of the play; a foul or a card is no lead. */
const LEADS: ReadonlySet<FbStatKey> = new Set(['possession', 'shots', 'onTarget', 'corners'])

/**
 * The match's team statistics as one two-sided comparison (the match popup): home's number, what it
 * counts, away's number — the sides sit as the clubs do above it. Possession, when ESPN has it, is the
 * first line with one bar split between the two.
 */
export function MatchStats({ stats, home, away }: { stats: readonly FbStat[]; home: string; away: string }) {
  const c = useChartColors()
  const number = (s: FbStat, side: 'home' | 'away') => {
    const lead = LEADS.has(s.key) && s[side] > s[side === 'home' ? 'away' : 'home']
    return (
      <span className={cx('text-body tabular-nums', side === 'away' && 'text-right', lead ? 'font-semibold text-fg' : 'text-fg-2')}>
        {s[side]}{s.key === 'possession' ? '%' : ''}
      </span>
    )
  }
  return (
    <ul aria-label={`Match stats: ${home} first, then ${away}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1">
      {stats.map(s => (
        <li key={s.key} className="contents">
          {number(s, 'home')}
          <span className="text-center text-meta text-fg-muted">{s.label}</span>
          {number(s, 'away')}
          {s.key === 'possession' && (
            <span aria-hidden className="col-span-3 mb-1 flex h-1.5 gap-0.5">
              <span className="origin-left rounded-full motion-safe:animate-barGrowX motion-safe:transition-[width] motion-safe:duration-500" style={{ width: `${s.home}%`, background: c.series[0] }} />
              <span className="min-w-0 flex-1 origin-right rounded-full motion-safe:animate-barGrowX" style={{ background: c.series[1] }} />
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}
