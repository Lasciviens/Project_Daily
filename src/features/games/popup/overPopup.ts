import type { CSSProperties } from 'react'

/** The layer of a full-screen viewer opened from a popup at `depth` (ModalShell's own scale): over that popup, under the next. */
export const overPopup = (depth: number): CSSProperties => ({ zIndex: `calc(var(--z-modal) + ${depth * 10 + 5})` as unknown as number })
