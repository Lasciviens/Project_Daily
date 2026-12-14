import { useLayoutEffect, useRef } from 'react'

/** A text box that grows with its text (the item screen's title and notes, the Diary's Your day): its height follows
 *  the text on every change, from the rows it starts with. */
export function useGrow(value: string) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    // + the border (an underline), which scrollHeight leaves out.
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
  }, [value])
  return ref
}
