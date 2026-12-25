import { cx } from '../../../../shared/ui'
import type { TgGame } from '../testGameModel'
import { NoCover } from './NoCover'
import { TgCover } from './TgCover'

/** A game's cover at a small size, in a box the caller sizes (`h-14 w-10`): cut to fill it, or whole in it (`fit="contain"`). */
export function GameThumb({ game, fit = 'cover', className }: { game: TgGame; fit?: 'cover' | 'contain'; className?: string }) {
  return (
    <span className={cx('relative block shrink-0 overflow-hidden rounded-md bg-surface-2', className)}>
      <TgCover game={game} mode={fit} empty={<NoCover game={game} />} />
    </span>
  )
}
