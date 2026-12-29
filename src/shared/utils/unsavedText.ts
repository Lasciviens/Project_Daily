/**
 * Words typed into a box that saves itself, whose save failed as its popup closed: kept in memory until one succeeds, so the box shows
 * them again when it is opened next. `base` is what was stored then: something newer stored since wins. Signing out empties it
 * (security/accountState.ts). Pure but for the map — scripts/verify-changed-only.cjs.
 */
const kept = new Map<string, { text: string; base: string }>()

export const unsavedText = (key: string, stored: string): string | null => {
  const k = kept.get(key)
  if (k && k.base !== stored) kept.delete(key)
  return k && k.base === stored ? k.text : null
}
/** A save's end: failed keeps the words, stored lets them go. */
export function noteSaved(key: string, ok: boolean, text: string, base: string): void {
  if (ok) kept.delete(key); else kept.set(key, { text, base })
}
export const forgetUnsavedText = (): void => kept.clear()
