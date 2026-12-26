import { useState, useEffect, useRef } from 'react'
import { usePsnTitleTrophies, usePsnTrophyGroups } from '../hooks/usePlayStation'
import type { PsnTrophy } from '../api/psnApi'
import { Truncate } from '../../../shared/ui/Truncate'
import { formatDate } from '../../../shared/utils/dateFormat'
import { TabTrack } from '../../../shared/components/TabTrack'
import { AwardRowsSkeleton } from './ProviderSkeletons'
import { FailedRead } from '../../../shared/components/FailedRead'
import { ProgressBar, SegmentedControl, type SegmentedOption } from '../../../shared/ui'

const SHOW: SegmentedOption<'all' | 'earned'>[] = [{ value: 'all', label: 'All' }, { value: 'earned', label: 'Earned', tip: 'Earned — only the ones you have' }]

// Trophy list for ONE trophy set, shared by the played-game modal and the
// trophy view. Two Sony endpoints are joined server-side on `trophyId` —
// the title's own definitions (name, icon, hidden flag; NO rarity on that
// endpoint) and the user's earned state (dates, rarity, PS5 partial
// progress). Neither is useful alone.
//
// LOADS ONLY WHEN SCROLLED INTO VIEW, same rule as the Steam achievement
// grid: this is the heaviest thing in the modal and it renders below the
// fold, so the popup must not wait on it.

const TYPE_ICON: Record<string, string> = {
  platinum: '🏆', gold: '🥇', silver: '🥈', bronze: '🥉',
}
// Sony's own rarity tiers (0-3), not thresholds we invented.
const RARITY_LABEL: Record<number, { text: string; cls: string }> = {
  0: { text: 'Ultra Rare', cls: 'text-purple-600 dark:text-purple-400' },
  1: { text: 'Very Rare', cls: 'text-blue-600 dark:text-blue-400' },
  2: { text: 'Rare', cls: 'text-teal-600 dark:text-teal-400' },
  3: { text: 'Common', cls: 'text-fg-muted' },
}

function TrophyRow({ t }: { t: PsnTrophy }) {
  const rarity = t.rarity != null ? RARITY_LABEL[t.rarity] : null
  return (
    <div className="group-box flex items-start gap-2.5 p-2">
      {t.trophyIconUrl
        ? <img src={t.trophyIconUrl} alt="" loading="lazy"
               className={`w-9 h-9 rounded flex-shrink-0 ${t.earned ? '' : 'opacity-45 grayscale'}`} />
        : <div className="w-9 h-9 rounded bg-surface-2 flex-shrink-0" />}
      <div className="min-w-0 flex-1">
        <p className={`text-meta font-semibold leading-snug ${t.earned ? 'text-fg' : 'text-fg-muted'}`}>
          <span className="mr-1">{TYPE_ICON[t.trophyType] ?? ''}</span>{t.trophyName}
        </p>
        {t.trophyDetail
          ? <Truncate as="p" lines={2} className="text-micro text-fg-muted leading-snug">{t.trophyDetail}</Truncate>
          : t.trophyHidden && !t.earned
            ? <p className="text-micro text-fg-faint italic">Hidden trophy</p>
            : null}
        <div className="flex items-center gap-2 mt-0.5 flex-wrap">
          {rarity && (
            <span className={`text-micro font-medium ${rarity.cls}`}>
              {rarity.text}{t.earnedRate != null ? ` · ${t.earnedRate.toFixed(1)}%` : ''}
            </span>
          )}
          {t.earned && t.earnedDateTime && (
            <span className="text-micro text-fg-muted">
              {formatDate(t.earnedDateTime)}
            </span>
          )}
          {/* PS5 progress trophies report partial completion — real in the
              response, absent from psn-api's own types. */}
          {!t.earned && t.progressRate != null && (
            <span className="text-micro text-accent-600">{t.progressRate}% progress</span>
          )}
          {t.trophyRewardName && (
            <span className="text-micro text-fg-muted">🎁 {t.trophyRewardName}</span>
          )}
        </div>
      </div>
    </div>
  )
}

export function PsnTrophyPanel({ npCommunicationId, npServiceName, hasGroups }: {
  npCommunicationId: string
  npServiceName?: string
  hasGroups?: boolean
}) {
  const [inView, setInView] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  const [showLocked, setShowLocked] = useState(true)
  const [group, setGroup] = useState<string>('all')

  useEffect(() => {
    const el = anchor.current
    if (inView || !el) return
    const io = new IntersectionObserver(
      entries => { if (entries.some(e => e.isIntersecting)) { setInView(true); io.disconnect() } },
      { rootMargin: '150px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [inView])

  const trophies = usePsnTitleTrophies(inView ? npCommunicationId : null, npServiceName)
  // DLC groups are a second call — only worth making when the title
  // actually has them (the trophy-title row already tells us).
  const groups = usePsnTrophyGroups(inView && hasGroups ? npCommunicationId : null, npServiceName)

  if (!inView) return <div ref={anchor} className="h-16" />
  if (trophies.isLoading) return <div ref={anchor}><AwardRowsSkeleton what="the trophies" /></div>
  if (trophies.error) return <div ref={anchor}><FailedRead what="the trophies" error={trophies.error} where="Games → PlayStation trophies" onRetry={() => { void trophies.refetch() }} retrying={trophies.isFetching} /></div>

  const all = trophies.data?.trophies ?? []
  if (!all.length) return <div ref={anchor}><p className="text-body text-fg-muted py-4">This game has no trophies.</p></div>

  const scoped = group === 'all' ? all : all.filter(t => t.trophyGroupId === group)
  const earned = scoped.filter(t => t.earned)
  const pct = scoped.length ? Math.round((earned.length / scoped.length) * 100) : 0
  // Earned first, then rarest-first — the rare ones are the interesting half.
  const sorted = [...scoped].sort((a, b) =>
    Number(b.earned) - Number(a.earned) || (a.earnedRate ?? 101) - (b.earnedRate ?? 101))
  const shown = showLocked ? sorted : sorted.filter(t => t.earned)
  const groupList = groups.data?.groups ?? []

  return (
    <div ref={anchor}>
      {groupList.length > 1 && (
        <TabTrack role="group" aria-label="Trophy group" className="mb-2">
          <button type="button" aria-pressed={group === 'all'} onClick={() => setGroup('all')} className="pill-tab">All</button>
          {groupList.map(g => (
            <button key={g.trophyGroupId} type="button" aria-pressed={group === g.trophyGroupId} onClick={() => setGroup(g.trophyGroupId)} className="pill-tab">
              {g.trophyGroupId === 'default' ? 'Base game' : g.trophyGroupName} <span className="tabular-nums">{g.progress}%</span>
            </button>
          ))}
        </TabTrack>
      )}

      <div className="flex items-center gap-3 mb-2 flex-wrap">
        <div className="flex-1 min-w-[140px]">
          <div className="flex items-baseline gap-2">
            <span className="text-body font-bold text-fg">{earned.length}/{scoped.length}</span>
            <span className="text-meta text-fg-muted">{pct}% complete</span>
          </div>
          <ProgressBar value={pct / 100} tone="success" label="Trophies earned" className="mt-1" />
        </div>
        <SegmentedControl size="sm" label="Show" value={showLocked ? 'all' : 'earned'} onChange={v => setShowLocked(v === 'all')} options={SHOW} />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-[360px] overflow-y-auto pr-1">
        {shown.map(t => <TrophyRow key={t.trophyId} t={t} />)}
      </div>
    </div>
  )
}
