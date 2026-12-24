import { useState, type ReactNode } from 'react'
import { Menu, MenuButton, MenuItem, MenuItems, MenuSeparator } from '@headlessui/react'
import { Award, CalendarPlus, Ellipsis, Flag, FlagOff, Gamepad2, Layers, Pencil, Trash2, Trophy } from 'lucide-react'
import { cx } from '../../../shared/ui'
import { usePlanThis } from '../../items/usePlanThis'
import { useUpdateGame } from '../hooks/useGames'
import { useSteamLaunch } from '../test-game/components/tgSteamLaunch'
import type { TgGame } from '../test-game/testGameModel'
import { GameDelete } from './GameDelete'

export interface GameMenuActions {
  onEdit: () => void
  onPlatforms: () => void
  /** Steam's achievements and store page, PlayStation's trophies. */
  onProvider: () => void
  /** The game was deleted: nothing is left to show. */
  onDeleted: () => void
}

/** One line; `tip` is its full words and starts with its own. */
function Line({ icon, label, tip, danger, onClick }: { icon: ReactNode; label: string; tip: string; danger?: boolean; onClick: () => void }) {
  return (
    <MenuItem>
      <button type="button" title={tip} aria-label={tip} onClick={onClick} className={cx('menu-item data-[focus]:bg-surface-hover', danger && 'is-danger')}>
        <span aria-hidden className="shrink-0 [&_svg]:h-4 [&_svg]:w-4">{icon}</span>{label}
      </button>
    </MenuItem>
  )
}

/** The popup's ⋯: what is done to a game now and then. Its status, Hide and the queue are in the popup itself. */
export function GameMenu({ game, onEdit, onPlatforms, onProvider, onDeleted }: { game: TgGame } & GameMenuActions) {
  const [deleting, setDeleting] = useState(false)
  const update = useUpdateGame(`game-${game.id}`)
  const launch = useSteamLaunch(game)
  // THE Plan helper (items/usePlanThis): the game's open plan, or a new one linked to the game.
  const plan = usePlanThis()
  return (
    <>
      <Menu>
        <MenuButton aria-label={`More for ${game.title}`} title="More" className="icon-btn-bordered shrink-0 data-[open]:bg-surface-hover">
          <Ellipsis aria-hidden className="h-[18px] w-[18px]" />
        </MenuButton>
        <MenuItems anchor={{ to: 'top end', gap: 8, padding: 12 }} transition className="menu w-52 transition duration-100 ease-out data-[closed]:scale-95 data-[closed]:opacity-0">
          <Line icon={<Pencil />} label="Edit" tip="Edit its details" onClick={onEdit} />
          <Line icon={<CalendarPlus />} label="Plan" tip="Plan a session in the calendar" onClick={() => { void plan({ kind: 'game', id: game.id, title: game.title }) }} />
          {launch && <Line icon={<Gamepad2 />} label="Launch" tip="Launch on Steam" onClick={launch} />}
          {game.library === 'steam' && game.steamAppId != null && <Line icon={<Award />} label="Achievements" tip="Achievements and the Steam store page" onClick={onProvider} />}
          {game.library === 'playstation' && <Line icon={<Trophy />} label="Trophies" tip="Trophies on PlayStation" onClick={onProvider} />}
          {/* Steam and PlayStation games have no platform rows of their own. */}
          {game.library === 'retro' && <Line icon={<Layers />} label="Platforms" tip="Platforms — add, change or remove its copies" onClick={onPlatforms} />}
          <Line
            icon={game.needs_review ? <FlagOff /> : <Flag />} label={game.needs_review ? 'Clear flag' : 'Flag'}
            tip={game.needs_review ? 'Clear flag — nothing left to review here' : 'Flag it for review (Fix → Needs review)'}
            onClick={() => update.mutate({ id: game.id, patch: { needs_review: !game.needs_review } })}
          />
          <MenuSeparator className="menu-sep" />
          <Line icon={<Trash2 />} label="Delete" tip="Delete this game" danger onClick={() => setDeleting(true)} />
        </MenuItems>
      </Menu>
      <GameDelete game={game} open={deleting} onClose={() => setDeleting(false)} onDeleted={onDeleted} />
    </>
  )
}
