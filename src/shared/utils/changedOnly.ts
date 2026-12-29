/**
 * Of what an edit window would save, only what differs from the row it was opened with. The window may have opened on this
 * device's kept copy, hours old: the fields nobody touched must not put that copy over what another device wrote since
 * (29.12.2026). `opened` is the row as it was then, never the live one. Pure (scripts/verify-changed-only.cjs).
 */
export function changedOnly<P extends object>(patch: P, opened: object): Partial<P> {
  const was = opened as Record<string, unknown>
  return Object.fromEntries(Object.entries(patch).filter(([key, value]) => JSON.stringify(value ?? null) !== JSON.stringify(was[key] ?? null))) as Partial<P>
}
