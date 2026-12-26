import { useMemo, useState, type ReactNode } from 'react'
import { Check, ChevronRight, Search } from 'lucide-react'
import { coverCandidates, platformInfo, type TgGame } from '../../testGameModel'
import { GameThumb } from '../GameThumb'
import { isScraped, primaryVariant, scrapedId } from './tgScrapeModel'
import { romFileName } from '../../../scraper/ssPlan'
import { ModalShell } from '../../../../../shared/modals/ModalShell'
import { Button, Truncate, cx } from '../../../../../shared/ui'
import { PagedStrip } from '../../../../../shared/ui/ScrollPager'

type PickFilter = 'todo' | 'no_cover' | 'no_desc' | 'all'
const FILTERS: { key: PickFilter; label: string }[] = [
  { key: 'todo', label: 'Not scraped' },
  { key: 'no_cover', label: 'No cover' },
  { key: 'no_desc', label: 'No description' },
  { key: 'all', label: 'All' },
]
const SHOWN = 150

function matches(g: TgGame, f: PickFilter): boolean {
  if (f === 'todo') return !isScraped(g)
  if (f === 'no_cover') return coverCandidates(g).length === 0
  if (f === 'no_desc') return !g.description?.trim()
  return true
}

/** The game being scraped, the way to pick another, and (folded) the search
 *  that ran for it — one compact card on the phone. */
export function TgScrapeTarget({ games, target, loading, onPick, footer }: {
  games: TgGame[]
  target: TgGame | null
  loading: boolean
  onPick: (id: string | null) => void
  footer?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const p = primaryVariant(target)
  const file = romFileName(p?.esde_path)
  const prevId = target ? scrapedId(target) : null

  return (
    <>
      {target ? (
        <div className="card overflow-hidden">
          <div className="flex items-center gap-3 p-3">
            <GameThumb game={target} fit="contain" className="h-[72px] w-[54px]" />
            <div className="min-w-0 flex-1">
              <Truncate as="p" lines={2} className="text-lead font-semibold text-fg">{target.title}</Truncate>
              <Truncate as="p" className="mt-0.5 text-meta text-fg-muted">
                {`${platformInfo(target.platformKey).name}${file ? ` · ${file}` : ''}`}
              </Truncate>
              {prevId && (
                <p className="mt-0.5 inline-flex items-center gap-1 text-meta font-semibold text-success">
                  <Check className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden /> Matched before · #{prevId}
                </p>
              )}
            </div>
            <Button size="sm" className="shrink-0" title="Change — pick another game" onClick={() => setOpen(true)}>Change</Button>
          </div>
          {footer && <div className="border-t border-line">{footer}</div>}
        </div>
      ) : (
        <button type="button" onClick={() => setOpen(true)} disabled={loading} className="card-interactive flex w-full items-center gap-3 p-3 text-left sm:p-4">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-row bg-accent-50 text-accent-600"><Search className="h-5 w-5" aria-hidden /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-lead font-semibold text-fg">{loading ? 'Loading your library…' : 'Pick a game'}</span>
            <span className="block text-meta text-fg-muted">Its name and ROM file fill the search for you.</span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-fg-faint" aria-hidden />
        </button>
      )}
      {open && <GamePicker onClose={() => setOpen(false)} games={games} currentId={target?.id ?? null} onPick={(id) => { onPick(id); setOpen(false) }} />}
    </>
  )
}

function GamePicker({ onClose, games, currentId, onPick }: {
  onClose: () => void
  games: TgGame[]
  currentId: string | null
  onPick: (id: string) => void
}) {
  const [filter, setFilter] = useState<PickFilter>('todo')
  const [q, setQ] = useState('')
  const counts = useMemo(() => Object.fromEntries(FILTERS.map(f => [f.key, games.filter(g => matches(g, f.key)).length])) as Record<PickFilter, number>, [games])
  const needle = q.trim().toLowerCase()
  const hit = (g: TgGame) => g.title.toLowerCase().includes(needle) || platformInfo(g.platformKey).name.toLowerCase().includes(needle)
  const list = useMemo(() => games
    .filter(g => matches(g, filter))
    .filter(g => !needle || hit(g))
    .sort((a, b) => a.title.localeCompare(b.title)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [games, filter, needle])
  // A search that finds nothing under the active chip still finds the game
  // elsewhere — "No games match" for a game you own read as a bug.
  const elsewhere = useMemo(() => (needle && list.length === 0 ? games.filter(hit).sort((a, b) => a.title.localeCompare(b.title)).slice(0, 50) : []),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [games, needle, list.length])

  return (
    <ModalShell onClose={onClose} title="Pick a game" size="md">
      <div className="sticky top-0 z-[1] -mx-1 bg-surface px-1 pb-2">
        <label className="relative block">
          <span className="sr-only">Search your games</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" aria-hidden />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Title or platform" className="input !pl-9" autoComplete="off" />
        </label>
        <PagedStrip noun="filters" role="group" aria-label="Show" wrapClassName="mt-2" className="flex gap-1.5">
          {FILTERS.map(f => (
            <button key={f.key} type="button" data-tone="accent" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)} className="stage-option shrink-0 whitespace-nowrap">
              {f.label} <span className="font-medium tabular-nums">{counts[f.key].toLocaleString('en-GB')}</span>
            </button>
          ))}
        </PagedStrip>
      </div>
      {list.length === 0 && elsewhere.length > 0 && (
        <p className="pb-2 text-meta text-fg-muted">Nothing under “{FILTERS.find(f => f.key === filter)?.label}” — found in your whole library:</p>
      )}
      {list.length === 0 && elsewhere.length === 0 ? (
        <p className="py-10 text-center text-body text-fg-muted">No games match.</p>
      ) : (
        <ul className="flex flex-col">
          {(list.length ? list : elsewhere).slice(0, SHOWN).map(g => (
            <li key={g.id} className="[contain-intrinsic-size:auto_56px] [content-visibility:auto]">
              <button
                type="button" onClick={() => onPick(g.id)} aria-current={g.id === currentId ? 'true' : undefined}
                className={cx('row row-interactive min-h-[56px] w-full !px-2 py-1 text-left', g.id === currentId && 'bg-accent-50')}
              >
                <GameThumb game={g} className="h-12 w-9" />
                <span className="min-w-0 flex-1">
                  <Truncate className="text-body font-medium text-fg">{g.title}</Truncate>
                  <Truncate className="text-meta text-fg-muted">
                    {`${platformInfo(g.platformKey).name}${isScraped(g) ? ' · matched' : ''}${!g.description?.trim() ? ' · no description' : ''}`}
                  </Truncate>
                </span>
              </button>
            </li>
          ))}
          {list.length > SHOWN && <li className="py-3 text-center text-meta text-fg-muted">{list.length - SHOWN} more — type to narrow the list.</li>}
        </ul>
      )}
    </ModalShell>
  )
}
