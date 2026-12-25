import { useLayoutEffect, useRef } from 'react'
import { rollDigits } from './controlMotion'

/**
 * A number the owner's tap (or a sync) changes while it is on screen: the digits that changed roll over (THEME §7). At rest
 * it is plain text, and it never moves when a page opens. `children` is the finished text ("1.25", "1 681 kcal").
 * `of`: what it is the number of (a day, a filter): another one is another number, not a change. Null while the read has not
 * answered yet: the 0 shown until then never rolls to the real number.
 */
export function Rolling({ children, of }: { children: string | number; of?: string | null }) {
  const text = String(children)
  const el = useRef<HTMLSpanElement>(null)
  const last = useRef({ text, of })
  useLayoutEffect(() => {
    const was = last.current
    last.current = { text, of }
    if (el.current && was.text !== text && was.of === of) rollDigits(el.current, was.text, text)
  }, [text, of])
  return <span ref={el} className="relative tabular-nums">{text}</span>
}
