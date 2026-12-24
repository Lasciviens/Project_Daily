import type { ReactNode } from 'react'
import { Clapperboard, Gamepad2, NotebookPen, ShoppingBag } from 'lucide-react'
import { Card } from '../../../shared/ui'
import { useConnectionWatch } from '../hooks/useConnectionWatch'
import type { Watched } from '../connectionWatch'
import { LastWorked } from './LastWorked'

// The watched connections without a card of their own: there is nothing to sign in to, set or subscribe to, only
// whether they still work (248). The day notes are Claude's one nightly job: the Anthropic card is about its key.
// Read-only; a line only for what is set up, and no card when none is.
const LINES: readonly { connection: Watched; name: string; text: string; icon: ReactNode }[] = [
  { connection: 'odin', name: 'Odin 3', text: 'Sends its games and playtime.', icon: <Gamepad2 /> },
  { connection: 'anthropic', name: 'Day notes', text: 'Written by Claude each night.', icon: <NotebookPen /> },
  { connection: 'tmdb', name: 'Film and TV news', text: 'Looks at TMDB once a day.', icon: <Clapperboard /> },
  { connection: 'shop_prices', name: 'Shop prices', text: 'Reads the wishlist’s links once a day.', icon: <ShoppingBag /> },
]

export function WatchedCard() {
  const { data } = useConnectionWatch()
  const lines = LINES.filter(l => data?.some(w => w.connection === l.connection))
  if (!lines.length) return null
  return (
    <Card>
      <p className="text-lead font-semibold text-fg">Runs by itself</p>
      <ul className="mt-1 divide-y divide-line">
        {lines.map(l => (
          <li key={l.connection} data-connection={l.connection} className="flex min-w-0 scroll-mt-16 items-start gap-3 py-2.5 last:pb-0">
            <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-control bg-surface-2 text-fg-2 [&_svg]:h-[18px] [&_svg]:w-[18px]">{l.icon}</span>
            <div className="min-w-0 flex-1">
              <p className="text-body font-semibold text-fg">{l.name}</p>
              <p className="text-meta text-fg-2">{l.text}</p>
              <LastWorked connection={l.connection} />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  )
}
