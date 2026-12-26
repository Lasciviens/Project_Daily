import { Ban, Check, Clock3, EyeOff, ListVideo, Play, type LucideIcon } from 'lucide-react'
import { STATUS_TEXT, effectiveStatus, formatRating, platformInfo, ratingOf, type TgGame, type TgStatusFilter } from '../testGameModel'
import type { PlayStatus } from '../../types'

// Non-component helpers for TgStatusIcon and the game cards (a .tsx file may
// export only components).

/** A status's icon, on a cover and in Stats: the one Media and Books draw for the same state (never a plus, a cross or a heart). */
export const STATUS_ICON: Record<PlayStatus, LucideIcon> = {
  playing: Play, completed: Check, backlog: Clock3, wishlist: ListVideo, dropped: Ban, hidden: EyeOff,
}

export function statusLabel(status: string | null | undefined): string {
  if (!status) return 'No status'
  return STATUS_TEXT[status as TgStatusFilter] ?? status
}

/**
 * The status a card shows. A hidden row says so — explicitly hidden, or a
 * Steam/PlayStation app hidden automatically (whose stored status would read
 * like progress) — and no status at all reads as Backlog, as every count does.
 */
export function cardStatus(game: TgGame): { status: string; label: string } {
  if (game.hidden) return { status: 'hidden', label: game.play_status === 'hidden' ? 'Hidden' : 'Hidden · not a game' }
  const s = effectiveStatus(game)
  return { status: s, label: statusLabel(s) }
}

/** A cover's accessible name: what the tile shows (title, platform, status, rating), not the title alone. */
export function gameCardLabel(game: TgGame): string {
  const rating = ratingOf(game.rating)
  return `${game.title}, ${platformInfo(game.platformKey).name}, ${cardStatus(game).label}${rating != null ? `, rated ${formatRating(rating)} out of 10` : ''}`
}
