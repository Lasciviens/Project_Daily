import { useMemo, useState } from 'react'
import { ErrorNotice } from '../../../shared/components/ErrorNotice'
import { useDebouncedValue } from '../../../shared/hooks/useDebouncedValue'
import { ModalShell, useFormProblem } from '../../../shared/modals'
import { ListSearch } from '../../../shared/components/ListBar'
import { Button, EmptyLine, FormFooter, Skeleton } from '../../../shared/ui'
import { Truncate } from '../../../shared/ui/Truncate'
import { Poster } from '../../../integrations/tmdb/Poster'
import { useSearchTitles } from '../hooks/useTMDB'
import type { TMDBSearchMovie, TMDBSearchTV } from '../types'
import type { ManualMatch, MatchKind } from './traktMatchApi'
import { useSaveTraktMatch } from './useTraktMatch'

// Picks the TMDB title for one Trakt title that has no TMDB id (docs/features/media.md → Trakt matching): a title + year
// search through TMDB, a short list with poster, year and overview, and Save. Everything TMDB sends is shown as text.

export interface MatchTarget { kind: MatchKind; trakt_id: number; title: string; year: number | null; previous: ManualMatch | null; /** The TMDB title the old pick points at (Change). */ previousName?: string }

const nameOf = (r: TMDBSearchMovie | TMDBSearchTV) => ('title' in r ? r.title : r.name)
const yearOf = (r: TMDBSearchMovie | TMDBSearchTV) => {
  const d = 'release_date' in r ? r.release_date : r.first_air_date
  return d ? Number(d.slice(0, 4)) || null : null
}

function Pick({ r, selected, onSelect }: { r: TMDBSearchMovie | TMDBSearchTV; selected: boolean; onSelect: () => void }) {
  const year = yearOf(r)
  return (
    <button
      type="button" onClick={onSelect} aria-pressed={selected}
      className={`flex w-full items-start gap-3 rounded-control border px-2 py-2 text-left ${selected ? 'border-accent bg-surface-2' : 'border-line'}`}
    >
      <Poster path={r.poster_path} size="w92" className="h-16 w-11 shrink-0 rounded-control" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Truncate className="text-ui font-semibold text-fg">{`${nameOf(r)}${year ? ` (${year})` : ''}`}</Truncate>
        {r.overview ? <Truncate lines={2} className="text-meta text-fg-2">{r.overview}</Truncate> : <span className="text-meta text-fg-muted">No description</span>}
      </span>
    </button>
  )
}

export function TraktMatchSheet({ target, onClose }: { target: MatchTarget | null; onClose: () => void }) {
  return target && <Sheet key={`${target.kind}:${target.trakt_id}`} target={target} onClose={onClose} />
}

function Sheet({ target, onClose }: { target: MatchTarget; onClose: () => void }) {
  const [text, setText] = useState(target.title)
  const [selected, setSelected] = useState<number | null>(null)
  const q = useDebouncedValue(text, 400)
  const type = target.kind === 'movie' ? 'movie' : 'tv'
  const search = useSearchTitles(type, q)
  const save = useSaveTraktMatch()
  const results = useMemo(() => {
    const all = (search.data?.pages ?? []).flatMap(p => (Array.isArray(p.results) ? p.results : []))
    // The year Trakt gave comes first; the rest keep TMDB's order.
    if (target.year == null) return all
    return [...all].sort((a, b) => Number(yearOf(b) === target.year) - Number(yearOf(a) === target.year))
  }, [search.data, target.year])
  const shown = results.slice(0, 8)
  const picked = results.find(r => r.id === selected) ?? null

  const problem = useFormProblem(picked ? null : 'Pick a title')

  const submit = async () => {
    if (!problem.check() || !picked) return
    try {
      await save.mutateAsync({ kind: target.kind, trakt_id: target.trakt_id, tmdb_id: picked.id, pickTitle: nameOf(picked), previous: target.previous })
      onClose()
    } catch { /* toasted by the hook */ }
  }

  return (
    <ModalShell onClose={onClose} dismissible={!save.isPending} title={target.previous ? 'Change match' : 'Pick the match'} subtitle={`${target.title}${target.year ? ` (${target.year})` : ''} on Trakt`} size="md"
      footer={(
        <FormFooter onCancel={onClose} busy={save.isPending} problem={problem.shown}>
          <Button variant="primary" onClick={() => { void submit() }} loading={save.isPending}>Save</Button>
        </FormFooter>
      )}>
      <div className="flex flex-col gap-3">
        {target.previous && target.previousName && (
          <p className="rounded-control bg-surface-2 px-3 py-2 text-meta text-fg" data-tone="warn">
            {target.previousName} may leave your library at the next sync, because Trakt doesn't know it by that name. Your watches stay on Trakt.
          </p>
        )}
        <ListSearch autoFocus slash={false} name="trakt-match" label="Search TMDB by title" placeholder={`Search a ${target.kind === 'movie' ? 'movie' : 'show'} on TMDB`}
          value={text} onChange={words => { setText(words); setSelected(null) }} className="w-full" />
        {search.isError && <ErrorNotice where="Settings → Trakt → pick a match" title="TMDB search failed." error={search.error} onRetry={() => search.refetch()} />}
        {search.isLoading && <div className="flex flex-col gap-2"><Skeleton className="h-[72px]" /><Skeleton className="h-[72px]" /></div>}
        {!search.isLoading && !search.isError && q.trim() && shown.length === 0 && <EmptyLine action={<Button size="sm" tip="Clear the search" onClick={() => { setText(''); setSelected(null) }}>Clear</Button>}>No {target.kind === 'movie' ? 'movies' : 'shows'} match</EmptyLine>}
        <div className="flex flex-col gap-2">
          {shown.map(r => <Pick key={r.id} r={r} selected={r.id === selected} onSelect={() => setSelected(r.id)} />)}
        </div>
      </div>
    </ModalShell>
  )
}
