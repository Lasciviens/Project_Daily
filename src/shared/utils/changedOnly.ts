/**
 * Of what an edit window would save, only what differs from the row it was opened with. The window may have opened on this
 * device's kept copy, hours old: the fields nobody touched must not put that copy over what another device wrote since
 * (29.12.2026). `opened` is the row as it was then, never the live one. `together`: fields that mean something only side by side (a
 * price and its currency): one changed, all of them go. Pure (scripts/verify-changed-only.cjs).
 */
export function changedOnly<P extends object>(patch: P, opened: object, together: readonly (keyof P)[] = []): Partial<P> {
  const was = opened as Record<string, unknown>
  const changed = new Set(Object.entries(patch).filter(([key, value]) => JSON.stringify(value ?? null) !== JSON.stringify(was[key] ?? null)).map(([key]) => key))
  if (together.some(key => changed.has(String(key)))) for (const key of together) changed.add(String(key))
  return Object.fromEntries(Object.entries(patch).filter(([key]) => changed.has(key))) as Partial<P>
}
