import { Bell, BellRing } from 'lucide-react'
import { cx } from '../../../shared/ui'
import { useSetSubscribed, useStopSubscription } from '../hooks/useFootball'
import type { FootballFollow } from '../types'

/** A followed team's "Subscribe": its coming matches go into your day by themselves (owner's word, 19.10.2026);
 *  turning it off takes the ones it added out again (useStopSubscription asks first). The tap shows at once. */
export function SubscribeToggle({ follow }: { follow: FootballFollow }) {
  const subscribe = useSetSubscribed()
  const stop = useStopSubscription()
  const on = follow.subscribed
  return (
    <button
      type="button"
      aria-pressed={on}
      // Until it is stored the matches it adds aren't known: turned off meanwhile, they would stay in the day.
      disabled={subscribe.isPending || stop.busy}
      onClick={() => (on ? void stop.unsubscribe(follow) : subscribe.mutate({ follow, on: true }))}
      title={on ? 'Its coming matches go into your day — tap to stop (they leave your day)' : 'Put its coming matches in your day'}
      className={cx('shrink-0 gap-1', on ? 'tone-pill' : 'chip')}
      data-tone={on ? 'info' : undefined}
    >
      {on ? <BellRing aria-hidden className="h-3.5 w-3.5" /> : <Bell aria-hidden className="h-3.5 w-3.5" />}
      {on ? 'Subscribed' : 'Subscribe'}
    </button>
  )
}
