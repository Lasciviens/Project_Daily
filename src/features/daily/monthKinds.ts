// Personal → Month's kinds and the device's choice of them — apart from the lines (monthLines.ts), so the page can
// keep the choice (MonthSection: the calendar and the picked day's What happened follow the same checkboxes)
// without loading the lines' code.

/** The kinds, in the order their lines stand in every day. */
export const MONTH_KINDS = ['dates', 'tasks', 'training', 'plans', 'media', 'money'] as const
export type MonthKind = typeof MONTH_KINDS[number]

// Stored as the HIDDEN kinds, so a kind added later shows by default.

/** The stored text as hidden kinds; anything else (an old or hand-edited value) is none hidden. */
export function hiddenOf(raw: string | null): MonthKind[] {
  if (!raw) return []
  try {
    const v: unknown = JSON.parse(raw)
    if (!Array.isArray(v)) return []
    return MONTH_KINDS.filter(k => v.includes(k))
  } catch {
    return []
  }
}

/** Show or hide one kind; the list stays in MONTH_KINDS' order with no repeats. */
export function toggleHidden(hidden: readonly MonthKind[], kind: MonthKind): MonthKind[] {
  const next = hidden.includes(kind) ? hidden.filter(k => k !== kind) : [...hidden, kind]
  return MONTH_KINDS.filter(k => next.includes(k))
}
