import { useRef, useState } from 'react'
import { entityModal } from './useEntityModal'

/** Whether a form holds something it didn't hold when it opened. `ready`: its data has arrived (what is there then is the start). */
export function useDirty(value: unknown, ready = true): boolean {
  const now = ready ? JSON.stringify(value) : null
  const [start, setStart] = useState(now)
  if (start === null && now !== null) setStart(now)
  return start !== null && now !== start
}

/**
 * Closing a form, one way everywhere (THEME §8): with nothing typed it closes; with unsaved changes ×, Cancel, a tap
 * outside, Escape, Back and a swipe down all ask first. Give the answer to `ModalShell onClose` and `FormFooter onCancel`:
 * `false` means it stayed open, and Back's entry goes back on top. After a save call the plain `onClose`.
 */
export function useGuardedClose(dirty: boolean, onClose: () => void, message = 'They are not saved yet.'): () => void | Promise<boolean> {
  const asking = useRef(false)
  return () => {
    if (!dirty) { onClose(); return }
    if (asking.current) return Promise.resolve(false)
    asking.current = true
    return entityModal.confirm({ title: 'Discard your changes?', message, confirmLabel: 'Discard', cancelLabel: 'Keep editing', destructive: true })
      .then(yes => { asking.current = false; if (yes) onClose(); return yes })
  }
}
