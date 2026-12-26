import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { RefreshCw, Unplug } from 'lucide-react'
import { useStravaStatus, useSyncStrava, useDisconnectStrava, useConnectStrava } from '../hooks/useTrainingSessions'
import { buildStravaOAuthUrl } from '../api/stravaApi'
import { Button, IconButton, Skeleton, Truncate, Spinner } from '../../../shared/ui'
import { toast } from '../../../app/store'
import { STRAVA_CALLBACK_KEYS, STRAVA_ORANGE, parseStravaCallback, takeStravaState } from '../stravaMeta'
import { askDisconnect } from '../../../shared/modals/askDisconnect'
import { StravaLogo } from './StravaIcons'

export function StravaWidget() {
  const { data: status, isLoading } = useStravaStatus()
  const sync       = useSyncStrava()
  const disconnect = useDisconnectStrava()
  const connect    = useConnectStrava()
  const connectWithCode = connect.mutate
  const [, setSearchParams] = useSearchParams()
  // StrictMode runs effects twice; a Strava code can be exchanged only once.
  const handledRef = useRef(false)

  // Finish the OAuth redirect. Strava sends the user back to
  // #/settings?tab=subscriptions (stravaApi's REDIRECT_URI — this widget only
  // renders on that tab, so the redirect and the exchange live together).
  useEffect(() => {
    if (handledRef.current) return
    const callback = parseStravaCallback(window.location.search, window.location.hash)
    if (!callback) return
    handledRef.current = true

    // Drop Strava's params without a reload: first a real query Strava may
    // have put before the hash, then the hash query (keeping ?tab=).
    if (window.location.search) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.hash)
    }
    setSearchParams(p => {
      for (const k of STRAVA_CALLBACK_KEYS) p.delete(k)
      return p
    }, { replace: true })

    if (callback.error) {
      toast.warning(callback.error === 'access_denied' ? 'Strava connection cancelled' : `Strava connection failed: ${callback.error}`)
      return
    }
    if (!takeStravaState(callback.state)) {
      toast.error('The Strava sign-in could not be verified. Press Connect Strava again.')
      return
    }
    if (callback.code) connectWithCode(callback.code)
  }, [connectWithCode, setSearchParams])

  if (isLoading || connect.isPending) {
    return (
      <div className="card flex min-h-[44px] items-center gap-2 px-3 py-2 text-meta text-fg-muted" aria-busy="true">
        {connect.isPending ? <><Spinner />Connecting to Strava…</> : <Skeleton className="h-4 w-40" />}
      </div>
    )
  }

  if (!status?.connected) {
    return (
      <a
        href="https://www.strava.com/oauth/authorize"
        onClick={e => { e.preventDefault(); window.location.assign(buildStravaOAuthUrl()) }}
        style={{ backgroundColor: STRAVA_ORANGE }}
        className="btn border border-transparent text-white hover:brightness-95"
      >
        <StravaLogo />
        Connect Strava
      </a>
    )
  }

  async function handleDisconnect() {
    if (await askDisconnect('Strava', 'The app stops importing, forgets its sign-in and asks Strava to forget it too; the activities already here stay. To go on later you sign in again.')) disconnect.mutate()
  }

  return (
    <div className="card flex items-center gap-3 py-2 pl-3 pr-1">
      {status.athlete_avatar && (
        <img src={status.athlete_avatar} alt={status.athlete_name ?? ''} className="h-7 w-7 shrink-0 rounded-full object-cover" />
      )}
      <div className="min-w-0">
        <Truncate as="p" className="text-body font-semibold text-fg">{status.athlete_name}</Truncate>
        <p className="flex items-center gap-1 text-micro font-medium" style={{ color: STRAVA_ORANGE }}>
          <StravaLogo size={10} /> Strava connected
        </p>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <Button size="sm" icon={<RefreshCw />} loading={sync.isPending} onClick={() => sync.mutate()}>Sync</Button>
        <IconButton
          label="Disconnect Strava"
          onClick={() => { void handleDisconnect() }}
          disabled={disconnect.isPending}
          className="text-fg-faint hover:!bg-danger-soft hover:!text-danger"
        >
          <Unplug />
        </IconButton>
      </div>
    </div>
  )
}
