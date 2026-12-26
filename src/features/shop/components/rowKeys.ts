import { useEffect, useRef, type KeyboardEvent } from 'react'
import { isSubmitKey, pressedIn } from '../../../shared/modals/submitKey'

/**
 * The keys of a small form inside a popup (its box carries `data-own-enter`): Enter in a one-line field saves it, Ctrl/Cmd+Enter
 * from anywhere in it, Escape closes only it. A date is written out by its own Enter first, and one that isn't whole waits.
 */
export function useRowKeys(onSave: () => void, onCancel: () => void): (e: KeyboardEvent) => void {
  const save = useRef(onSave)
  useEffect(() => { save.current = onSave })
  return e => {
    const field = e.target as HTMLElement
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onCancel(); return }
    const press = { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, repeat: e.repeat, defaultPrevented: e.defaultPrevented, isComposing: e.nativeEvent.isComposing }
    if (!isSubmitKey(press, { ...pressedIn(field), own: field.getAttribute('aria-expanded') === 'true' })) return
    e.preventDefault()
    const wasBad = field.getAttribute('aria-invalid') === 'true'
    setTimeout(() => { if (wasBad || field.getAttribute('aria-invalid') !== 'true') save.current() })
  }
}
