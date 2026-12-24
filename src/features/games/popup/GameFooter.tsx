import { ListChecks, ListPlus, Pencil, WandSparkles } from 'lucide-react'
import { Button } from '../../../shared/ui'
import type { TgGame } from '../test-game/testGameModel'
import { GameMenu, type GameMenuActions } from './GameMenu'
import { useQueueToggle } from './useQueueToggle'

/** Add to queue (or its place in it) · Scrape, for a game ScreenScraper can know, else Edit · ⋯ */
export function GameFooter({ game, rank, onScrape, onEdit, ...menu }: {
  game: TgGame
  rank: number | null
  onScrape: () => void
} & GameMenuActions) {
  const { queued, position, toggle, busy } = useQueueToggle(game, rank)
  return (
    <div className="flex gap-2 sm:max-w-[30rem]">
      <Button
        variant={queued ? 'secondary' : 'primary'} className={`min-w-0 flex-[1.4] !px-3 ${queued ? '!border-accent-500 !text-accent-600' : ''}`} icon={queued ? <ListChecks /> : <ListPlus />}
        aria-pressed={queued} aria-busy={busy} title={queued ? 'In queue — tap to take it out of the Play Queue' : 'Add to the end of the Play Queue'} onClick={toggle}
      >
        <span className="truncate tabular-nums">{queued ? `In queue${position != null ? ` · #${position}` : ''}` : 'Add to queue'}</span>
      </Button>
      {game.library === 'retro'
        ? <Button className="flex-1 !px-3" icon={<WandSparkles />} tip={`Scrape ${game.title} on ScreenScraper`} onClick={onScrape}>Scrape</Button>
        : <Button className="flex-1 !px-3" icon={<Pencil />} tip={`Edit ${game.title}`} onClick={onEdit}>Edit</Button>}
      <GameMenu game={game} onEdit={onEdit} {...menu} />
    </div>
  )
}
