import { useSyncExternalStore } from 'react'

function watch(tell: () => void): () => void {
  window.addEventListener('online', tell)
  window.addEventListener('offline', tell)
  return () => {
    window.removeEventListener('online', tell)
    window.removeEventListener('offline', tell)
  }
}

/** False while the browser knows it has no connection; true is only "maybe" (a line can be up and lead nowhere). */
export const useOnline = (): boolean => useSyncExternalStore(watch, () => navigator.onLine !== false)
