import { useRef } from 'react'
import { ErrorBoundary } from '../../../../shared/components/ErrorBoundary'
import { FailedRead } from '../../../../shared/components/FailedRead'
import { isPsnReauthRequired } from '../../api/psnApi'
import { usePsnStatus, usePsnTitles } from '../../hooks/usePlayStation'
import type { TgaLibrary } from './tgAnalyticsModel'
import { useSeenOnce } from './tgAnalyticsTrophiesSeen'
import { TgAnalyticsCard } from './TgAnalyticsCard'
import { TgAnalyticsTrophiesBody, TgAnalyticsTrophiesSkeleton } from './TgAnalyticsTrophiesBody'

/** A refused sign-in is said as such: trying again alone won't help. */
const SIGN_IN = 'Sony stopped accepting the stored PlayStation session. Renew it in Settings → Subscriptions, then try again.'

/**
 * The card itself. The trophy-set list is a Sony round trip the rest of the
 * tab doesn't need, so it only starts once the card is scrolled near —
 * until then (and while it loads) the card shows its skeleton.
 */
function TrophyCard({ className }: { className: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const seen = useSeenOnce(ref)
  const q = usePsnTitles(seen)
  return (
    <TgAnalyticsCard label="PlayStation trophies" meta="whole account" className={className}>
      <div ref={ref} className="flex flex-1 flex-col">
        <ErrorBoundary label="PlayStation trophies" action="games_analytics_trophies">
          {!seen || q.isPending ? <TgAnalyticsTrophiesSkeleton />
            : q.isError ? <FailedRead what="your trophies from PlayStation" title={isPsnReauthRequired(q.error) ? SIGN_IN : undefined} onRetry={() => { void q.refetch() }} retrying={q.isFetching} />
            : <TgAnalyticsTrophiesBody titles={q.data} />}
        </ErrorBoundary>
      </div>
    </TgAnalyticsCard>
  )
}

/** Only a connected account gets a card: no connection, or a status still being checked, renders nothing. */
function Connected({ className }: { className: string }) {
  const status = usePsnStatus()
  return status.data?.connected ? <TrophyCard className={className} /> : null
}

/** PlayStation trophies, for the All and PlayStation libraries only. */
export function TgAnalyticsTrophies({ library, className = '' }: { library: TgaLibrary; className?: string }) {
  if (library !== 'all' && library !== 'playstation') return null
  return <Connected className={className} />
}
