import { useState, useEffect, useRef } from 'react'
import { useSteamAchievements } from '../hooks/useSteam'
import type { SteamAchievement } from '../api/steamApi'
import { Truncate } from '../../../shared/ui/Truncate'
import { formatDate } from '../../../shared/utils/dateFormat'
import { AwardRowsSkeleton } from './ProviderSkeletons'
import { FailedRead } from '../../../shared/components/FailedRead'
import { ProgressBar, SegmentedControl, type SegmentedOption } from '../../../shared/ui'

const SHOW: SegmentedOption<'all' | 'earned'>[] = [{ value: 'all', label: 'All' }, { value: 'earned', label: 'Earned', tip: 'Earned — only the ones you have' }]

// Achievement list for ONE game, shown inside the Steam detail modal.
// Three Steam endpoints feed this (unlock state + schema for icons/names +
// the keyless global-percentage call for rarity) — the edge function joins
// them so this component receives one flat list. Rarity is rendered as a
// plain percentage rather than a "rare/common" label: Steam publishes the
// number, not a tier, and inventing thresholds would overstate it.
//
// LOADS ONLY WHEN SCROLLED INTO VIEW. This is the heaviest thing in the
// modal (three Steam round trips, none of them cacheable in the DB since
// they carry the user's own unlock state) and it renders below the fold —
// firing it on open would make the whole popup feel slow for data the user
// may never scroll to. The instant part of the modal (art, title, playtime)
// comes from props and needs no network at all.

function rarityLabel(p: number | null): { text: string; cls: string } | null {
  if (p == null) return null
  if (p < 5)  return { text: `${p.toFixed(1)}% · ultra rare`, cls: 'text-purple-600 dark:text-purple-400' }
  if (p < 20) return { text: `${p.toFixed(1)}% · rare`,       cls: 'text-blue-600 dark:text-blue-400' }
  return { text: `${p.toFixed(0)}%`, cls: 'text-fg-muted' }
}

function AchievementRow({ a }: { a: SteamAchievement }) {
  const rarity = rarityLabel(a.globalPercent)
  const icon = a.achieved ? a.icon : (a.icongray ?? a.icon)
  return (
    <div className="group-box flex items-start gap-2.5 p-2">
      {icon
        ? <img src={icon} alt="" className={`w-9 h-9 rounded flex-shrink-0 ${a.achieved ? '' : 'opacity-45 grayscale'}`} />
        : <div className="w-9 h-9 rounded bg-surface-2 flex-shrink-0" />}
      <div className="min-w-0 flex-1">
        <p className={`text-meta font-semibold leading-snug ${a.achieved ? 'text-fg' : 'text-fg-muted'}`}>
          {a.displayName}
        </p>
        {a.description
          ? <Truncate as="p" lines={2} className="text-micro text-fg-muted leading-snug">{a.description}</Truncate>
          : a.hidden && !a.achieved
            ? <p className="text-micro text-fg-faint italic">Hidden achievement</p>
            : null}
        <div className="flex items-center gap-2 mt-0.5">
          {rarity && <span className={`text-micro font-medium ${rarity.cls}`}>{rarity.text}</span>}
          {a.achieved && a.unlocktime && (
            <span className="text-micro text-fg-muted">
              {formatDate(a.unlocktime * 1000)}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

export function SteamAchievementGrid({ appid }: { appid: number }) {
  const [inView, setInView] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  const [showLocked, setShowLocked] = useState(true)

  useEffect(() => {
    const el = anchor.current
    if (inView || !el) return
    const io = new IntersectionObserver(
      entries => { if (entries.some(e => e.isIntersecting)) { setInView(true); io.disconnect() } },
      { rootMargin: '150px' },   // start just before it reaches the viewport
    )
    io.observe(el)
    return () => io.disconnect()
  }, [inView])

  const { data, isLoading, isFetching, error, refetch } = useSteamAchievements(inView ? appid : null)

  if (!inView) return <div ref={anchor} className="h-16" />
  if (isLoading) return <div ref={anchor}><AwardRowsSkeleton what="the achievements" /></div>
  if (error) return <div ref={anchor}><FailedRead what="the achievements" error={error} where="Games → Steam achievements" onRetry={() => { void refetch() }} retrying={isFetching} /></div>

  const all = data?.achievements ?? []
  if (!all.length) {
    return <div ref={anchor}><p className="text-body text-fg-muted py-4">{data?.note ?? 'This game has no achievements.'}</p></div>
  }

  const unlocked = all.filter(a => a.achieved)
  const pct = Math.round((unlocked.length / all.length) * 100)
  // Unlocked first, then rarest-first within each group — the rare ones are
  // the interesting half of the list.
  const sorted = [...all].sort((a, b) =>
    Number(b.achieved) - Number(a.achieved) || (a.globalPercent ?? 101) - (b.globalPercent ?? 101))
  const shown = showLocked ? sorted : sorted.filter(a => a.achieved)

  return (
    <div ref={anchor}>
      <div className="flex items-center gap-3 mb-2 flex-wrap">
        <div className="flex-1 min-w-[140px]">
          <div className="flex items-baseline gap-2">
            <span className="text-body font-bold text-fg">{unlocked.length}/{all.length}</span>
            <span className="text-meta text-fg-muted">{pct}% complete</span>
          </div>
          <ProgressBar value={pct / 100} tone="success" label="Achievements earned" className="mt-1" />
        </div>
        <SegmentedControl size="sm" label="Show" value={showLocked ? 'all' : 'earned'} onChange={v => setShowLocked(v === 'all')} options={SHOW} />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-[360px] overflow-y-auto pr-1">
        {shown.map(a => <AchievementRow key={a.apiname} a={a} />)}
      </div>
    </div>
  )
}
