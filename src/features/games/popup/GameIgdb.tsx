import { useMemo } from 'react'
import { ExternalLink } from 'lucide-react'
import { useEntityModal } from '../../../shared/modals'
import { Button, Truncate } from '../../../shared/ui'
import { formatDate } from '../../../shared/utils/dateFormat'
import { formatLength, igdbPageUrl } from '../igdb/igdbMatch'
import { useIgdbData, useUnlinkIgdb } from '../igdb/useIgdb'
import type { DetailRow } from '../test-game/components/tgDetailFieldsModel'
import { playSeconds, type TgGame } from '../test-game/testGameModel'
import { Rows } from './GameFacts'
import { GameText } from './GameText'

const n = (v: number) => v.toLocaleString('en-GB')

function Tile({ label, value, sub, title }: { label: string; value: string; sub?: string; title: string }) {
  return (
    <div title={title} className="min-w-0 rounded-control bg-surface-2 px-2 py-1.5">
      <Truncate className="text-micro text-fg-muted">{label}</Truncate>
      <span className="block text-lead font-bold tabular-nums text-fg">{value}</span>
      {sub && <Truncate className="text-micro text-fg-muted">{sub}</Truncate>}
    </div>
  )
}

const score = (v: number | null | undefined) => (v != null ? String(Math.round(v)) : '—')

/**
 * How long the game takes, what IGDB's members and critics score it, what IGDB knows that the library doesn't (themes,
 * modes, franchise, engine, similar games) and the way to its page — or to finding it.
 */
export function GameIgdb({ game, games, onOpen, onFind }: {
  game: TgGame
  games: readonly TgGame[]
  /** Opens a game of the library ("In library"). */
  onOpen: (id: string) => void
  /** Goes to ⋯ → IGDB on this game. */
  onFind: () => void
}) {
  const matched = game.igdb_id != null
  const d = useIgdbData(matched ? game.id : null).data
  const unlink = useUnlinkIgdb()
  const modal = useEntityModal()
  const owned = useMemo(() => {
    const m = new Map<number, TgGame>()
    for (const g of games) if (g.igdb_id != null && g.id !== game.id && !m.has(g.igdb_id)) m.set(g.igdb_id, g)
    return m
  }, [games, game.id])
  if (!matched) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-body text-fg-muted">IGDB adds how long it takes, what members and critics score it, and a link to its page.</p>
        <Button size="sm" tip="Find — look for it on IGDB" onClick={onFind}>Find</Button>
      </div>
    )
  }

  const main = formatLength(game.ttb_main_seconds), extra = formatLength(game.ttb_extra_seconds), full = formatLength(game.ttb_full_seconds)
  const played = playSeconds(game), target = game.ttb_extra_seconds || game.ttb_main_seconds
  const page = igdbPageUrl(game)
  const about = !game.description?.trim() && d?.summary ? d.summary : null
  const facts: DetailRow[] = !d ? [] : [
    { label: 'First released', value: d.released ? formatDate(d.released) : '' },
    { label: 'Type', value: d.type && !/main/i.test(d.type) ? d.type : '' },
    { label: 'Themes', value: d.themes.join(', ') },
    { label: 'Modes', value: d.modes.join(', ') },
    { label: 'Perspective', value: d.perspectives.join(', ') },
    { label: 'Franchise', value: [...new Set([...d.franchises, ...d.collections])].join(', ') },
    { label: 'Engine', value: d.engines.join(', ') },
    { label: 'Developer', value: d.developers.join(', ') },
    { label: 'Publisher', value: d.publishers.join(', ') },
    { label: 'Released on', value: d.platforms.join(', ') },
    { label: 'Followers', value: d.hypes ? `${n(d.hypes)} before release` : '' },
  ].filter(r => r.value !== '')
  const remove = async () => {
    if (await modal.confirm({ title: 'Remove the IGDB match?', message: 'Its length, scores and IGDB facts are cleared from this game. Nothing else changes.', confirmLabel: 'Remove', destructive: true })) unlink.mutate(game.id)
  }

  return (
    <div className="flex flex-col gap-3.5">
      <section>
        <h4 className="section-label mb-1">How long to beat</h4>
        {main || extra || full ? (
          <>
            <div className="grid grid-cols-3 gap-1.5">
              <Tile label="Main story" value={main ?? '—'} title="To the credits, without spending much time on extras" />
              <Tile label="+ Extras" value={extra ?? '—'} title="Story plus some side content" />
              <Tile label="100 %" value={full ?? '—'} title="Everything the game has" />
            </div>
            <p className="mt-1 text-meta text-fg-muted">
              {game.ttb_count ? `Averages from ${n(game.ttb_count)} IGDB member${game.ttb_count === 1 ? '' : 's'}.` : 'Averages from IGDB members.'}
              {played && target ? ` You've played ${formatLength(played)} of about ${formatLength(target)}.` : ''}
            </p>
          </>
        ) : <p className="text-body text-fg-muted">IGDB has no length for this game yet.</p>}
      </section>
      {(game.igdb_total_rating != null || game.igdb_rating != null || game.igdb_critic_rating != null) && (
        <section>
          <h4 className="section-label mb-1">Scores, out of 100</h4>
          <div className="grid grid-cols-3 gap-1.5">
            <Tile label="Members" value={score(game.igdb_rating)} sub={game.igdb_rating_count ? `${n(game.igdb_rating_count)} ratings` : undefined} title="Average of IGDB members' ratings" />
            <Tile label="Critics" value={score(game.igdb_critic_rating)} sub={game.igdb_critic_count ? `${n(game.igdb_critic_count)} reviews` : undefined} title="Average of press reviews IGDB collected" />
            <Tile label="Overall" value={score(game.igdb_total_rating)} sub={game.igdb_total_count ? `${n(game.igdb_total_count)} in all` : undefined} title="Members and critics together" />
          </div>
        </section>
      )}
      {facts.length > 0 && <Rows rows={facts} />}
      {about && <GameText text={about} label="About, from IGDB" />}
      {d && d.similar.length > 0 && (
        <section>
          <h4 className="section-label mb-0.5">Similar games</h4>
          <ul className="flex flex-col">
            {d.similar.map(s => {
              const mine = owned.get(s.id)
              return (
                <li key={s.id} className="flex min-h-[32px] items-center gap-2 text-body text-fg-2 [@media(pointer:coarse)]:min-h-[44px]">
                  <Truncate className="min-w-0 flex-1">{s.name}</Truncate>
                  {mine ? (
                    <button type="button" data-tone="success" onClick={() => onOpen(mine.id)} title="In library — open it" className="tone-text shrink-0 font-semibold">In library</button>
                  ) : s.slug ? (
                    <a href={`https://www.igdb.com/games/${s.slug}`} target="_blank" rel="noreferrer" aria-label={`${s.name} on IGDB`} className="inline-flex shrink-0 items-center gap-1 text-fg-muted">IGDB <ExternalLink className="h-3 w-3" aria-hidden /></a>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </section>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {page && <a href={page} target="_blank" rel="noreferrer" title="Open on IGDB" className="btn-secondary btn-sm">Open <ExternalLink className="h-3.5 w-3.5" aria-hidden /></a>}
        <Button size="sm" tip="Change the match — pick another IGDB game" onClick={onFind}>Change</Button>
        <Button size="sm" variant="ghost" tip="Remove the IGDB match" disabled={unlink.isPending} onClick={() => { void remove() }}>Remove</Button>
        {game.igdb_fetched_at && <span className="text-meta text-fg-muted">Updated {formatDate(game.igdb_fetched_at)}</span>}
      </div>
    </div>
  )
}
