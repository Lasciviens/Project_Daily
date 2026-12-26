import { useEffect, useMemo, useRef } from 'react'
import { Check, Images, X } from 'lucide-react'
import { platformInfo, type TgGame } from '../../testGameModel'
import { useTestGameStore } from '../../testGameStore'
import { Button, Truncate } from '../../../../../shared/ui'
import { GameThumb } from '../GameThumb'
import { TgPair } from './TgPair'
import { TgBasisBadges, TgChip, TgFlagChips, TgSsMedia } from './TgScrapeParts'
import { queueActions } from './useScrapeQueue'
import { useScrapeQueueStore } from './tgScrapeQueueStore'
import { PICKS_SHOWN, handBusy, isHeld, pickCoverRef, type QueuePick } from './tgScrapeQueueModel'

/**
 * What a Fix all run found but is not sure of: the owner's cover beside theirs, and one tap — Accept saves it with the
 * run's next save, Others opens the game with every result, None leaves it as it is and is not asked again.
 */
export function FixAllPicks({ games, onOpenGame }: { games: TgGame[]; onOpenGame: (id: string) => void }) {
  const queue = useScrapeQueueStore(s => s.queue)
  const disabled = useTestGameStore(s => handBusy(s.scrapeBatch.inFlight, queue))
  const byId = useMemo(() => new Map(games.map(g => [g.id, g])), [games])
  const root = useRef<HTMLElement>(null)
  const picks = queue?.picks ?? []

  // The card's Pick brings this list to the top of the screen, once.
  const asked = useTestGameStore(s => s.picksAsked)
  const clear = useTestGameStore(s => s.clearPicksAsked)
  useEffect(() => {
    if (!asked) return
    clear()
    requestAnimationFrame(() => root.current?.scrollIntoView({ block: 'start' }))
  }, [asked, clear])

  if (!queue || !picks.length) return null
  const waiting = picks.filter(p => !p.accepted).length
  return (
    <section ref={root} aria-label="Waiting for your pick" className="flex scroll-mt-3 flex-col gap-2">
      <h2 className="section-label flex items-center gap-2 px-1">Waiting for your pick<span className="count-badge">{waiting}</span></h2>
      <ul className="grid grid-cols-1 gap-3 @[44rem]/page:grid-cols-2 @[76rem]/page:grid-cols-3">
        {picks.slice(0, PICKS_SHOWN).map(p => (
          <PickCard
            key={p.game_id} pick={p} game={byId.get(p.game_id) ?? null} disabled={disabled} held={isHeld(queue)}
            onAccept={() => queueActions.accept(p.game_id)} onReject={() => queueActions.reject(p.game_id)} onOthers={() => onOpenGame(p.game_id)}
          />
        ))}
      </ul>
      {picks.length > PICKS_SHOWN && <p className="px-1 text-meta text-fg-muted">Showing {PICKS_SHOWN} of {picks.length} — the next ones follow as you answer.</p>}
    </section>
  )
}

function PickCard({ pick, game, disabled, held, onAccept, onReject, onOthers }: {
  pick: QueuePick; game: TgGame | null; disabled: boolean
  /** ScreenScraper refuses: an accepted pick is saved on Resume. */
  held: boolean
  onAccept: () => void; onReject: () => void; onOthers: () => void
}) {
  const { candidate, entry } = pickCoverRef(pick)
  const name = game?.title ?? 'this game'
  const what = [pick.title, pick.system_name, pick.year].filter(Boolean).join(', ')
  return (
    <li className="card flex flex-col gap-3 p-4 sm:p-5">
      <TgPair
        yours={{
          cover: game && <GameThumb game={game} fit="contain" className="h-full w-full !rounded-md" />,
          text: <><Truncate lines={2} className="text-body font-semibold text-fg">{name}</Truncate>{game && <Truncate className="text-meta text-fg-muted">{platformInfo(game.platformKey).name}</Truncate>}</>,
        }}
        theirs={{
          cover: <TgSsMedia candidate={candidate} entry={entry} width={320} alt={`${pick.title} cover`} className="h-full w-full overflow-hidden rounded-md" />,
          text: <><Truncate lines={2} className="text-body font-semibold text-fg">{pick.title}</Truncate><Truncate className="text-meta text-fg-muted">{[pick.system_name, pick.year].filter(Boolean).join(' · ') || '—'}</Truncate></>,
        }}
      />
      <div className="mt-auto flex flex-wrap items-center gap-1.5">
        <TgBasisBadges basis={pick.matched_by} />
        {pick.system != null && pick.candidate_system != null && pick.candidate_system !== pick.system && <TgChip>another system</TgChip>}
        <TgFlagChips flags={pick.replaces ? [...pick.flags, 'replaces its match'] : pick.flags} />
      </div>
      {pick.accepted ? (
        <p className="grid min-h-[36px] place-items-center text-body font-semibold text-fg-muted [@media(pointer:coarse)]:min-h-[44px]">{held ? 'Accepted — saved on Resume' : 'Saving…'}</p>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          <Button size="sm" icon={<Check className="text-success" />} disabled={disabled} onClick={onAccept} title={`Accept — save ${what} to ${name}${pick.replaces ? ', in place of the entry it is matched to now' : ''}`} aria-label={`Accept: save ${what} to ${name}`}>Accept</Button>
          <Button size="sm" icon={<Images />} disabled={!game} onClick={onOthers} title={`Others — see the other ScreenScraper results for ${name} (pauses the run)`} aria-label={`Others: see the other ScreenScraper results for ${name}`}>Others</Button>
          <Button size="sm" icon={<X />} onClick={onReject} title={`None of these — leave ${name} as it is and don’t ask again`} aria-label={`None of these for ${name}`}>None</Button>
        </div>
      )}
    </li>
  )
}
