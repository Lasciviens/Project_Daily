import { useEffect, useState } from 'react'
import { useMutationState } from '@tanstack/react-query'
import { cx } from '../ui'

/** How long "Back online" stays, and how long it takes to leave. */
const BACK_MS = 2200
const LEAVE_MS = 200

const changes = (n: number) => `${n} change${n === 1 ? '' : 's'}`

/**
 * The one line about the connection (THEME §7 "Back online"). Offline: that nothing is saved now, and how many changes wait
 * on this device. Back: the same pill turns green, says it, and what waited is sent; then it leaves. A change that fails
 * says so itself.
 */
export function OfflineBanner() {
  const [state, setState] = useState<'online' | 'offline' | 'back' | 'leaving'>(() => (typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online'))
  const paused = useMutationState({ filters: { status: 'pending', predicate: m => m.state.isPaused }, select: m => m.mutationId })
  // What waited when the connection came back: only these are counted, never a tap made since.
  const [held, setHeld] = useState<number[]>([])
  if (state === 'offline' && held.join() !== paused.join()) setHeld(paused)
  const ends = useMutationState({ filters: { predicate: m => held.includes(m.mutationId) }, select: m => m.state.status })
  const sending = state === 'offline' ? 0 : ends.filter(e => e === 'pending').length
  const allSaved = ends.length > 0 && ends.every(e => e === 'success')

  useEffect(() => {
    const goOnline = () => setState(s => (s === 'offline' ? 'back' : s))
    const goOffline = () => setState('offline')
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => { window.removeEventListener('online', goOnline); window.removeEventListener('offline', goOffline) }
  }, [])
  // It stays while something is still being sent.
  const settled = state === 'back' && sending === 0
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

  if (state === 'online') return null
  const back = state !== 'offline'
  return (
    <div
      role="status"
      data-tone={back ? 'success' : 'danger'}
      className={cx('fixed left-1/2 top-[calc(env(safe-area-inset-top)+0.5rem)] z-toast flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-full border px-3.5 py-2 text-meta font-medium shadow-menu transition-[background-color,border-color,color,opacity] duration-200',
        back ? 'tone-solid border-transparent' : 'border-line-strong bg-surface text-fg', state === 'leaving' && 'opacity-0')}
    >
      {!back && <span className="tone-dot" aria-hidden />}
      {back ? (sending > 0 ? `Back online — saving ${changes(sending)}` : allSaved ? `Back online — ${changes(ends.length)} saved` : 'Back online')
        : paused.length > 0 ? `You're offline — ${changes(paused.length)} waiting. Keep the app open`
        : "You're offline — changes won't save until you reconnect"}
    </div>
  )
}
