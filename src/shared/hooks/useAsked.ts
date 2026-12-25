import { useEffect, useRef, useState } from 'react'

/** After the write is stored, the lists read it back; past this the read value wins, whatever it says. */
const CATCH_UP_MS = 5000

/**
 * One control's answer on the tap, for a value that is not a plain cached row (a repeat's day, a dose, a session): what
 * was asked shows at once and stays until the value read says the same — never back to the old one while the lists read
 * again. The write fails → the old value is back (the mutation's toast says why). `saving` while it is on its way.
 * Where the value IS a cached row, use the mutation's own `instant` instead: every screen then shows it.
 */
export function useAsked<T>(real: T): { shown: T; saving: boolean; ask: (value: T, write: Promise<unknown>) => void } {
  const [asked, setAsked] = useState<{ value: T; stored: boolean } | null>(null)
  const turn = useRef(0)
  if (asked?.stored && Object.is(asked.value, real)) setAsked(null)
  const stored = asked?.stored === true
  useEffect(() => {
    if (!stored) return
    const id = setTimeout(() => setAsked(null), CATCH_UP_MS)
    return () => clearTimeout(id)
  }, [stored])
  const ask = (value: T, write: Promise<unknown>) => {
    const mine = ++turn.current
    setAsked({ value, stored: false })
    write.then(
      () => { if (mine === turn.current) setAsked({ value, stored: true }) },
      () => { if (mine === turn.current) setAsked(null) },
    )
  }
  return { shown: asked ? asked.value : real, saving: asked?.stored === false, ask }
}
