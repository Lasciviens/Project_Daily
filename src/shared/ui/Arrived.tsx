import { useEffect, useRef, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { whenSeen } from './controlMotion'

/** A save of the owner's own this short a while ago is where the new value comes from: nothing arrived by itself. */
const OWN_MS = 10_000

/**
 * A value that comes in by itself — a weigh-in, a workout, a price — and is another one than the last time it was looked at
 * on this device: a soft tint that fades (THEME §7 "What came in by itself"). `value`: what is compared, null while it is
 * not read yet. `quiet`: a change that is no news (a price that went up). The work is arrivedMemory.ts, loaded after the page.
 */
export function Arrived({ id, value, quiet = false, children }: { id: string; value: string | null; quiet?: boolean; children: ReactNode }) {
  const qc = useQueryClient()
  const el = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (value === null || !el.current) return
    return whenSeen(el.current, id, value, () => !quiet && !qc.getMutationCache().getAll().some(m => Date.now() - m.state.submittedAt < OWN_MS))
  }, [id, value, quiet, qc])
  return <span ref={el}>{children}</span>
}
