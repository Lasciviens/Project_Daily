import { useEffect, useMemo } from 'react'
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import { ChevronUp, Heart, Trash2 } from 'lucide-react'
import { useToastStore } from '../../../app/store'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { useHistoryDismiss } from '../../../shared/hooks/useHistoryDismiss'
import { dialogIsOpen } from '../../../shared/list/shortcutKeys'
import { Button, ToneDot, cx } from '../../../shared/ui'
import { useMovies } from '../hooks/useMovies'
import { clearResult, useManyRunning, useManyTitles, type ManyTitle } from '../hooks/useManyTitles'
import { useTVSeries } from '../hooks/useTVSeries'
import { useWatchedWhenPrompt } from '../hooks/useWatchedWhenPrompt'
import { BUCKET_LABEL, BUCKET_TONE, MOST_TITLES } from '../libraryModel'
import { libraryKey } from '../listModel'
import { AddToListMenu } from './AddToListMenu'

const STATUSES = ['wishlist', 'watching', 'paused', 'completed', 'dropped'] as const
const n = (x: number) => x.toLocaleString('en-GB')

/**
 * What to do with the ticked titles, along the bottom of the library: how many (and how many of them the filters, the
 * search or the other type have off the screen), All, Done, and the actions. Each goes through useManyTitles.
 */
export function SelectionBar({ picked, shown, onAll, onNone, onDone, onSettle }: {
  picked: ReadonlySet<string>
  /** The titles the library shows now, in its order. */
  shown: readonly string[]
  onAll: (keys: readonly string[]) => void; onNone: (keys: readonly string[]) => void; onDone: () => void
  /** An action ended: it dealt with these. */
  onSettle: (keys: readonly string[]) => void
}) {
  useHistoryDismiss(true, onDone)
  useEffect(() => {
    // The search box takes its own Esc, an open menu or popup too.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !dialogIsOpen(e.target)) { e.preventDefault(); onDone() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onDone])
  const { data: movies } = useMovies()
  const { data: shows } = useTVSeries()
  const titles = useMemo(() => {
    const out: ManyTitle[] = []
    for (const e of movies ?? []) { const key = libraryKey('movie', e.movie.tmdb_id); if (picked.has(key)) out.push({ key, type: 'movie', tmdb: e.movie.tmdb_id, title: e.movie.title, entry: e }) }
    for (const e of shows ?? []) { const key = libraryKey('tv', e.tv_series.tmdb_id); if (picked.has(key)) out.push({ key, type: 'tv', tmdb: e.tv_series.tmdb_id, title: e.tv_series.title, entry: e }) }
    return out
  }, [movies, shows, picked])
  const { ask, dialog } = useWatchedWhenPrompt()
  const many = useManyTitles({ ask, onDone: onSettle })
  const running = useManyRunning()
  // A message (how far a run is, its Undo) stands at the bottom too: the bar makes room. On a phone the page ends 16px over the tab bar.
  const phone = useBreakpoint() === 'phone'
  const toasting = useToastStore(s => s.toasts.length > 0)

  const here = shown.filter(k => picked.has(k)).length, away = titles.length - here
  const everything = shown.length > 0 && here === Math.min(shown.length, MOST_TITLES)
  const none = titles.length === 0, off = none || running
  const favorites = !none && titles.every(t => t.entry.is_favorite)
  // Paused is a show's own status.
  const statuses = STATUSES.filter(s => s !== 'paused' || (!none && titles.every(t => t.type === 'tv')))
  return (
    <div
      role="toolbar" aria-label="Selected titles" style={{ bottom: phone ? (toasting ? '4.75rem' : '-0.5rem') : toasting ? '5.5rem' : '1rem' }}
      className="sticky z-20 flex flex-col gap-1.5 rounded-card border border-line-strong bg-surface p-2 shadow-menu transition-all duration-200 mx-auto w-full @[40rem]:w-auto @[40rem]:flex-row @[40rem]:items-center"
    >
      {dialog}
      <div className="flex min-w-0 items-center gap-1 pl-1.5">
        <p aria-live="polite" className="min-w-0 flex-1 whitespace-nowrap text-body font-semibold tabular-nums text-fg">
          {n(titles.length)} selected{away > 0 && <span className="font-normal text-fg-muted"> · {n(away)} not shown</span>}
        </p>
        <Button size="sm" variant="ghost" disabled={shown.length === 0 || running} tip={everything ? 'None of what is shown' : shown.length > MOST_TITLES ? `All of what is shown, up to ${MOST_TITLES}` : 'All of what is shown'} onClick={() => (everything ? onNone(shown) : onAll(shown))}>{everything ? 'None' : 'All'}</Button>
        <Button size="sm" variant="ghost" onClick={onDone} tip="Done selecting">Done</Button>
      </div>
      <div className="flex items-center gap-1.5">
        <Menu>
          <MenuButton className="btn-secondary btn-sm min-w-0 flex-1" disabled={off} title="Status for all of them">Status <ChevronUp aria-hidden className="h-4 w-4 text-fg-faint" /></MenuButton>
          <MenuItems anchor={{ to: 'top start', gap: 6, padding: 12 }} transition className="menu w-44 transition duration-150 ease-out data-[closed]:opacity-0">
            {statuses.map(s => (
              <MenuItem key={s}>
                <button type="button" className="menu-item" onClick={() => { void many.setStatus(titles, s, BUCKET_LABEL[s]) }}><ToneDot tone={BUCKET_TONE[s]} /> {BUCKET_LABEL[s]}</button>
              </MenuItem>
            ))}
          </MenuItems>
        </Menu>
        <Button size="sm" disabled={off} icon={<Heart className={cx(favorites && 'fill-current text-danger')} />} tip={favorites ? 'Favorite — take all of them off' : 'Favorite — all of them'} onClick={() => { void many.setFavorite(titles, !favorites) }} />
        <AddToListMenu items={titles.map(t => ({ type: t.type === 'movie' ? 'movie' : 'show', tmdb: t.tmdb, title: t.title }))} queue disabled={off} onPick={clearResult} onAdded={() => onSettle(titles.map(t => t.key))} />
        <Button size="sm" variant="ghost" disabled={off} className="text-danger" icon={<Trash2 />} tip="Remove from the library" onClick={() => { void many.remove(titles) }}><span className="hidden @[26rem]:inline">Remove</span></Button>
      </div>
    </div>
  )
}
