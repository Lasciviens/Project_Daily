import { useEffect, useId, useState, type ReactNode } from 'react'
import { Check, ExternalLink, Search } from 'lucide-react'
import { platformInfo, type TgGame } from '../../testGameModel'
import { useIgdbBatch, type IgdbRowState } from '../../../igdb/igdbBatchStore'
import { decideMatch, formatLength, igdbPageUrl, rankCandidates, searchQuery, type ScoredCandidate } from '../../../igdb/igdbMatch'
import { useIgdbSearch } from '../../../igdb/useIgdb'
import { matchTarget } from '../../../igdb/useIgdbRunner'
import { GameThumb } from '../GameThumb'
import { TgIgdbCandidate, type IgdbOurs } from './TgIgdbCandidate'
import { isIgdbMatched } from './tgIgdbModel'
import { Button, Truncate } from '../../../../../shared/ui'

const ours = (g: TgGame): IgdbOurs => ({ title: g.title, platform: platformInfo(g.platformKey).name || g.platformKey, year: g.release_year })

function lengthLine(g: TgGame): string | null {
  const parts = [
    formatLength(g.ttb_main_seconds) && `${formatLength(g.ttb_main_seconds)} to finish`,
    formatLength(g.ttb_full_seconds) && `${formatLength(g.ttb_full_seconds)} for 100 %`,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

/** One library game on the IGDB page. */
export function TgIgdbRow({ game: g, row, ticked, tickRoom, busy, open, onToggle, onLookUp, onSavePick }: {
  game: TgGame
  row: IgdbRowState | undefined
  ticked: boolean
  /** Another row has a tick box: this one keeps its room, so the covers line up. */
  tickRoom: boolean
  busy: boolean
  open: boolean
  onToggle: () => void
  onLookUp: () => void
  onSavePick: (c: ScoredCandidate, match?: 'picked' | 'exact') => Promise<boolean>
}) {
  const set = useIgdbBatch(s => s.set)
  const d = row?.decision
  const matched = isIgdbMatched(g)
  const tickId = useId()
  const tickable = !!row?.pick && !row.saved && !busy && !matched
  const Row = tickable ? 'label' : 'div'
  const page = igdbPageUrl(g)

  let status: ReactNode
  if (row?.saved) status = <span className="flex items-center gap-1 text-meta font-semibold text-success"><Check className="h-3.5 w-3.5" aria-hidden /> Saved{row.saved.name ? ` · ${row.saved.name}` : ''}</span>
  else if (matched) status = <Truncate lines={2} className="text-meta text-fg-muted">{`Matched${g.igdb_match === 'steam' ? ' by Steam id' : ''} · ${lengthLine(g) ?? 'no length on IGDB'}${g.igdb_total_rating != null ? ` · score ${Math.round(g.igdb_total_rating)}` : ''}`}</Truncate>
  else if (row?.error) status = <Truncate className="text-meta text-danger">{`${row.error} — try again`}</Truncate>
  else if (busy) status = <span className="text-meta text-fg-muted">Looking up…</span>
  else if (!d) status = <span className="text-meta text-fg-muted">Not looked up</span>
  else if (d.status === 'none') status = <span className="text-meta text-fg-muted">No match on IGDB yet — Find again, or search by hand</span>

  return (
    <li className="flex flex-col gap-2 px-2.5 py-2 sm:px-3">
      <div className="flex items-center gap-2">
        <Row className={`flex min-w-0 flex-1 items-center gap-3 ${tickable ? 'cursor-pointer' : ''}`}>
          {tickable ? (
            <input id={tickId} type="checkbox" checked={ticked} onChange={e => set({ ticked: { ...useIgdbBatch.getState().ticked, [g.id]: e.target.checked } })}
              aria-label={`Save ${row?.pick?.name ?? 'match'} for ${g.title}`} className="h-5 w-5 shrink-0 accent-accent-500" />
          ) : tickRoom && <span aria-hidden className="w-5 shrink-0" />}
          <GameThumb game={g} fit="contain" className="h-12 w-9" />
          <span className="min-w-0 flex-1">
            <Truncate className="text-body font-semibold">{g.title}</Truncate>
            <Truncate className="text-meta text-fg-muted">{[platformInfo(g.platformKey).name, g.release_year].filter(Boolean).join(' · ')}</Truncate>
            {status}
            {row?.saveError && <span className="block text-meta text-danger">{row.saveError}</span>}
          </span>
        </Row>
        <div className="flex shrink-0 items-center gap-1.5">
          {page && (matched || row?.saved) && (
            <a href={page} target="_blank" rel="noreferrer" className="icon-btn-bordered" title="Open on IGDB" aria-label={`Open ${g.title} on IGDB`}><ExternalLink aria-hidden className="h-4 w-4" /></a>
          )}
          {(!d || d.status === 'none') && !matched && !row?.saved && (
            <Button size="sm" onClick={onLookUp} loading={busy}>{d ? 'Find again' : 'Find'}</Button>
          )}
          {!open && !matched && !row?.saved && (d?.candidates.length ?? 0) < 2
            ? <Button size="sm" icon={<Search />} tip={`Search IGDB for ${g.title}`} aria-expanded={open} onClick={onToggle} />
            : <Button size="sm" aria-expanded={open} onClick={onToggle}>{open ? 'Close' : matched || row?.saved ? 'Change' : `Results · ${d?.candidates.length ?? 0}`}</Button>}
        </div>
      </div>
      {/* The best result under the game, across the row (in the title's column a phone left it 130px). Opened, it heads the results instead. */}
      {!open && !matched && !row?.saved && row?.pick && d?.status !== 'none' && (
        <label htmlFor={tickable ? tickId : undefined} className={`flex rounded-row bg-surface-2 p-2 ${tickable ? 'cursor-pointer' : ''}`}><TgIgdbCandidate c={row.pick} ours={ours(g)} /></label>
      )}
      {open && (
        <TgIgdbPicker game={g} row={row} onPick={async (c, match) => {
          // Picking a result saves it at once — from the lookup's results or a
          // hand search alike (a pick that only moved the tick read as "found
          // it, but it doesn't match"). An exact hand-search result saves by
          // itself, like an exact result of Match N games.
          if (await onSavePick(c, match)) onToggle()
        }} />
      )}
    </li>
  )
}

function TgIgdbPicker({ game, row, onPick }: { game: TgGame; row: IgdbRowState | undefined; onPick: (c: ScoredCandidate, match?: 'picked' | 'exact') => void }) {
  const [text, setText] = useState(() => searchQuery(game.title))
  const [query, setQuery] = useState('')
  const search = useIgdbSearch(query)
  const found = search.data ? rankCandidates(matchTarget(game), search.data) : null
  // A hand search is a fresh lookup: the row stops saying "No match" and
  // offers its best result (To review); an exact best result saves at once.
  const patchRows = useIgdbBatch(s => s.patchRows)
  useEffect(() => {
    if (!search.data || !query || row?.saved || isIgdbMatched(game)) return
    const d = decideMatch(matchTarget(game), null, search.data)
    if (!d.best) return
    patchRows({ [game.id]: { decision: d, pick: d.best, error: undefined } })
    if (d.status === 'exact') onPick(d.best, 'exact')
    // Only when a new search answers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.data, query])
  const list = found ?? row?.decision?.candidates ?? []
  return (
    <div className="flex flex-col gap-2 rounded-row bg-surface-2 p-2">
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); setQuery(text) }}>
        <input value={text} onChange={e => setText(e.target.value)} aria-label="Search IGDB"
          className="input min-w-0 flex-1" />
        <Button type="submit" icon={<Search />} loading={search.isFetching} disabled={text.trim().length < 2} className="shrink-0">Search</Button>
      </form>
      {search.error && <p className="text-meta text-danger">{(search.error as Error).message}</p>}
      {found && found.length === 0 && <p className="text-meta text-fg-muted">Nothing on IGDB for “{query}”.</p>}
      <ul className="flex flex-col gap-1">
        {list.slice(0, 8).map(c => (
          <li key={c.id} className="flex flex-col gap-2 rounded-control bg-surface p-2 sm:flex-row sm:items-center">
            <span className="min-w-0 flex-1"><TgIgdbCandidate c={c} ours={ours(game)} /></span>
            <Button size="sm" variant="primary" onClick={() => onPick(c)} className="shrink-0 self-end sm:self-auto">Save match</Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
