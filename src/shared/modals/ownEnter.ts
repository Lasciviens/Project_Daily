import type { KeyboardEvent } from 'react'
import { isSubmitKey, pressedIn } from './submitKey'

/**
 * A small add form inside a popup or a card (THEME §8): Enter and Ctrl/Cmd+Enter save IT, never the popup around it, and
 * Escape folds it, never the popup. Spread on the box around its fields. `line`: Enter only adds a line of the form around it, so
 * Ctrl/Cmd+Enter goes on to that form.
 */
export function ownEnter(onSave: () => void, onEscape?: () => void, line = false) {
  return {
    'data-own-enter': '',
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      const el = e.target as Element
      // React bubbles a key from a popup or list opened out of the box: only what is drawn in it counts.
      if (e.defaultPrevented || !e.currentTarget.contains(el) || (line && (e.ctrlKey || e.metaKey))) return
      const at = pressedIn(el)
      const listOpen = el.getAttribute('aria-expanded') === 'true'
      if (e.key === 'Escape' && onEscape && !listOpen) { e.preventDefault(); onEscape(); return }
      const key = { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, repeat: e.repeat, defaultPrevented: e.defaultPrevented, isComposing: e.nativeEvent.isComposing }
      if (!isSubmitKey(key, { ...at, own: listOpen || el.getAttribute('role') === 'combobox' })) return
      e.preventDefault()
      onSave()
    },
  }
}
