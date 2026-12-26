import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { SELECT_PART } from './selectPart'

export type SelectProps = Omit<ComponentProps<'select'>, 'value' | 'onChange' | 'multiple' | 'size' | 'ref'> & {
  value: string | number
  onChange: (e: { target: { value: string } }) => void
}

/**
 * THE drop-down of a few choices (THEME §8, Dropdowns), written like the browser's own: `<Select value onChange><option>…`.
 * It opens the app's glass list, FieldSelect's. Until that code is there — or when it can't be loaded, offline — it is the
 * browser's own select, which looks the same closed.
 */
export function Select(props: SelectProps) {
  const [ready, setReady] = useState(SELECT_PART.isLoaded)
  const own = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    if (ready) return
    let here = true
    const swap = () => { if (here) setReady(SELECT_PART.isLoaded()) }
    // Never under a finger or the keyboard: one in use is swapped once it is left.
    void SELECT_PART.preload().then(() => {
      if (own.current && document.activeElement === own.current) own.current.addEventListener('blur', swap, { once: true })
      else swap()
    })
    return () => { here = false }
  }, [ready])
  return ready ? <SELECT_PART {...props} /> : <select ref={own} {...props} />
}
