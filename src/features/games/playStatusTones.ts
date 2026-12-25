import type { Tone } from '../../shared/ui/Tone'
import { stageTones, type Stage } from '../../shared/theme/stage'
import type { PlayStatus } from './types'

// A game's status on the shared stage scale (shared/theme/stage.ts). Every
// Games surface takes its status colours from here.
export const PLAY_STATUS_STAGE: Record<PlayStatus, Stage> = {
  backlog: 'idle', wishlist: 'planned', playing: 'active', completed: 'done', dropped: 'dropped', hidden: 'idle',
}

export const PLAY_STATUS_TONE: Record<PlayStatus, Tone> = stageTones(PLAY_STATUS_STAGE)
