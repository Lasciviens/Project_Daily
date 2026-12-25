import { DialogTitle } from '@headlessui/react'
import { ModalShell } from '../../../shared/modals/ModalShell'
import { Button } from '../../../shared/ui'
import { useDeleteGame } from '../hooks/useGames'
import { useDetailState } from '../test-game/components/TgDetailState'
import type { TgGame } from '../test-game/testGameModel'

/** What brings a deleted game back: its sync adds the row again, without the owner's status, rating and notes. */
function syncOf(g: TgGame): string | null {
  if (g.library === 'steam') return 'your next Steam import'
  if (g.library === 'playstation') return 'your next PlayStation import'
  return g.platforms.some(p => !!p.esde_path) ? 'the handheld’s next ES-DE sync' : null
}

/** Asks before a game is deleted. For one a sync would only bring back, Hide is the answer that keeps it out. */
export function GameDelete({ game, open, onClose, onDeleted }: { game: TgGame; open: boolean; onClose: () => void; onDeleted: () => void }) {
  const del = useDeleteGame()
  const { hiddenByStatus, setStatus } = useDetailState(game)
  const sync = syncOf(game)
  const hideInstead = sync != null && !hiddenByStatus
  const remove = async () => {
    onClose()
    const result = await del.run([game.id], { title: '', ask: false, done: `Deleted ${game.title}` })
    if (result === 'deleted' || result === 'gone') onDeleted()
  }
  return (
    <ModalShell
      open={open} onClose={onClose} size="xs" layer="confirm" bodyClassName="px-5 pb-2 pt-3 sm:pt-5"
      footer={(
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            <Button block onClick={onClose}>Cancel</Button>
            {hideInstead
              ? <Button block variant="primary" tip="Hide instead of deleting" onClick={() => { setStatus('hidden'); onClose() }}>Hide instead</Button>
              : <Button block variant="danger" onClick={() => { void remove() }}>Delete</Button>}
          </div>
          {hideInstead && <Button block variant="ghost" className="!text-danger" onClick={() => { void remove() }}>Delete anyway</Button>}
        </div>
      )}
    >
      <DialogTitle as="h2" className="break-words text-title font-semibold text-fg">{`Delete “${game.title}”?`}</DialogTitle>
      <p className="mt-1.5 text-body text-fg-muted">
        {hideInstead
          ? `It would come back: ${sync} adds it again as a new entry, without your status, rating or notes. Hide keeps it out of your library and remembers everything.`
          : sync
            ? `${sync[0].toUpperCase()}${sync.slice(1)} adds it back as a new entry, without your status, rating or notes.`
            : 'The game and all its platform entries leave your library. Undo brings them back, but not its ScreenScraper history.'}
      </p>
    </ModalShell>
  )
}
