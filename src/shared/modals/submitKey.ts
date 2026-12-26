// Which key press saves a form (ModalShell `onSubmit`): Enter in a one-line field, Ctrl/Cmd+Enter anywhere. Pure (scripts/verify-forms.cjs).

export interface KeyPress { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; defaultPrevented: boolean; isComposing: boolean; repeat: boolean }
/** The field it was pressed in. `own`: Enter means something else there (it picks from an open list, it adds a line). */
export interface PressedIn { tag: string; type: string; own: boolean }

const ONE_LINE = new Set(['', 'text', 'search', 'number', 'url', 'email', 'tel', 'password'])

export function isSubmitKey(e: KeyPress, at: PressedIn): boolean {
  if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.shiftKey) return false
  if (e.ctrlKey || e.metaKey) return true
  return at.tag === 'INPUT' && ONE_LINE.has(at.type) && !at.own
}

export function pressedIn(el: Element): PressedIn {
  return {
    tag: el.tagName, type: el.tagName === 'INPUT' ? (el.getAttribute('type') ?? '') : '',
    own: el.getAttribute('role') === 'combobox' || el.getAttribute('aria-expanded') === 'true' || el.closest('[data-own-enter]') !== null,
  }
}
