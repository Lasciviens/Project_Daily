import { useEffect, useState, useSyncExternalStore } from 'react'
import { useMutationState } from '@tanstack/react-query'
import { outboxState, watchOutbox } from '../outbox/door'
import { lineOf, type Line } from '../outbox/rules'
import { databaseOnBreak, watchBreak } from '../net/dbBreak'
import { renewalTrouble, watchRenewal } from '../net/renewal'
import { cx } from '../ui'

/** How long "Back online" stays, and how long it takes to leave. */
const BACK_MS = 2200
const LEAVE_MS = 200

/**
 * The one line about the connection (THEME §7 "Back online"; its words: shared/outbox/rules.lineOf). Offline: that ticks and
 * logs are kept on this device, and how many wait — with "Keep the app open" only for a change that would be lost with it.
 * Back, or a start with something left to send: the same pill turns green, says it, and leaves. A change that fails says
 * so itself. It stands under the page's bar and lets every tap through: Search, Ask AI and Requests are most wanted offline.
 */
export function OfflineBanner() {
  const [state, setState] = useState<'online' | 'offline' | 'back' | 'waiting' | 'leaving'>(() => (typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online'))
  const box = useSyncExternalStore(watchOutbox, outboxState)
  const resting = useSyncExternalStore(watchBreak, databaseOnBreak), renewing = useSyncExternalStore(watchRenewal, renewalTrouble)
  const spoken = resting || renewing
  const paused = useMutationState({ filters: { status: 'pending', predicate: m => m.state.isPaused }, select: m => m.mutationId })
  // What waited in memory when the connection came back: only these are counted, never a tap made since.
  const [held, setHeld] = useState<number[]>([])
  if (state === 'offline' && held.join() !== paused.join()) setHeld(paused)
  const ends = useMutationState({ filters: { predicate: m => held.includes(m.mutationId) }, select: m => m.state.status })
  const sending = state === 'offline' ? 0 : ends.filter(e => e === 'pending').length + box.sending
  const stored = ends.length > 0 && ends.every(e => e === 'success') ? ends.length : 0
  // Something left from before the start, or a dead line the browser calls online: the line comes by itself.
  if (state === 'online' && box.kept + box.loose > 0 && (box.sending > 0 || box.unreached)) setState('waiting')

  useEffect(() => {
    const goOnline = () => setState(s => (s === 'offline' ? 'back' : s))
    const goOffline = () => setState('offline')
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => { window.removeEventListener('online', goOnline); window.removeEventListener('offline', goOffline) }
  }, [])
  // It stays while something is still being sent.
  const settled = (state === 'back' || state === 'waiting') && sending === 0 && !(box.unreached && box.kept > 0)
  useEffect(() => {
    if (!settled) return
    const id = window.setTimeout(() => setState('leaving'), BACK_MS)
    return () => window.clearTimeout(id)
  }, [settled])
  useEffect(() => {
    if (state !== 'leaving') return
    const id = window.setTimeout(() => setState('online'), LEAVE_MS)
    return () => window.clearTimeout(id)
  }, [state])

  const now = lineOf({ online: state !== 'offline', back: state === 'back', kept: box.kept, paused: paused.length + box.loose, sending, saved: stored + box.saved, unreached: box.unreached })
  // While it leaves it says what it said.
  const [last, setLast] = useState<Line | null>(null)
  if (state !== 'leaving' && now?.text !== last?.text) setLast(now)
  const line = state === 'leaving' ? last : now
  if (state === 'online' || !line) return null
  const good = line.tone === 'success'
  // Online, but the server or the database gives no answer: the line over the page says it, with what is kept (ReadTrouble).
  if (!good && state !== 'offline' && spoken) return null
  return (
    <div
      role="status"
      data-tone={line.tone}
      className={cx('pointer-events-none fixed left-1/2 top-[calc(env(safe-area-inset-top)+var(--app-header-h)+0.25rem)] z-toast flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-full border px-3.5 py-2 text-meta font-medium shadow-menu transition-[background-color,border-color,color,opacity] duration-200',
        good ? 'tone-solid border-transparent' : 'border-line-strong bg-surface text-fg', state === 'leaving' && 'opacity-0')}
    >
      {!good && <span className="tone-dot" aria-hidden />}
      {line.text}
    </div>
  )
}
