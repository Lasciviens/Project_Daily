import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { HiddenGenres } from './genres'
import type { TypePick } from './types'

// Per-device Media conveniences (localStorage `lasci.mediaPrefs`): the
// streaming services Discover's "My services" tab filters by, and the
// "What to watch?" length limit and its "My services" switch, the genres / languages Discover never shows, and what the
// All | Shows | Movies switch was last set to.
interface MediaPrefs {
  services: number[]
  tonightMax: 0 | 90 | 120
  tonightMine: boolean
  hideGenres: HiddenGenres
  hideLanguages: string[]
  /** null: never chosen here. Read it through `pickFrom`. */
  type: TypePick | null
  toggleService: (id: number) => void
  setTonightMax: (m: 0 | 90 | 120) => void
  setTonightMine: (on: boolean) => void
  setHidden: (genres: HiddenGenres, languages: string[]) => void
  setType: (type: TypePick) => void
}

export const useMediaPrefs = create<MediaPrefs>()(persist(set => ({
  services: [],
  tonightMax: 0,
  tonightMine: false,
  hideGenres: { movie: [], tv: [] },
  hideLanguages: [],
  type: null,
  setHidden: (hideGenres, hideLanguages) => set({ hideGenres, hideLanguages }),
  setType: type => set({ type }),
  toggleService: id => set(s => ({ services: s.services.includes(id) ? s.services.filter(x => x !== id) : [...s.services, id] })),
  setTonightMax: m => set({ tonightMax: m }),
  setTonightMine: on => set({ tonightMine: on }),
}), {
  name: 'lasci.mediaPrefs',
  version: 2,
  migrate: (old, v) => (v < 2 ? { ...(old as object), hideGenres: { movie: [], tv: [] }, hideLanguages: [] } : old) as MediaPrefs,
}))
