import { create } from 'zustand'

// The notice a push landed on (21.12.2026: a film or TV notice's push opens the notification center on its row, open;
// owner: "those should show more info when clicked (takes me to notification center)"). The shell's landing
// (useNoticeLanding) puts its id here when the address is /notifications?notice=<uuid>, and the center's page reads it
// (useNoticeFocusLanding). Kept in memory only — an id the address carried and the landing checked as a uuid, never
// stored on the device — and let go when its list is left, so a later visit opens nothing.
interface NoticeFocusState {
  id: string | null
  focus: (id: string) => void
  /** Let go of the notice (only that one, when an id is given: a newer landing stays). */
  clear: (id?: string) => void
}

export const useNoticeFocus = create<NoticeFocusState>(set => ({
  id: null,
  focus: id => set({ id }),
  clear: id => set(s => (id && s.id !== id ? s : { id: null })),
}))
