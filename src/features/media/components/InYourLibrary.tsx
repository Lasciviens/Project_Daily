import { useDeferredValue, useMemo } from 'react'
import { ChevronRight } from 'lucide-react'
import { SectionLabel } from '../../../shared/ui'
import { PagedStrip } from '../../../shared/ui/ScrollPager'
import { useLibraryIndex } from '../hooks/useLibraryIndex'
import { searchLibrary } from '../librarySearch'
import type { MediaType, OpenMediaDetail } from '../types'
import { PosterTile } from './PosterTile'

/** More than a strip is for: the library has them all, one tap away. */
const STRIP = 12

/**
 * What of the words is already yours, first among the results: from the library on this device, so it stands there while
 * TMDB is asked. Its button opens the library with the same words.
 */
export function InYourLibrary({ words, type, onLibrary, onOpenDetail }: { words: string; type: MediaType; onLibrary: () => void; onOpenDetail: OpenMediaDetail }) {
  const index = useLibraryIndex()
  const asked = useDeferredValue(words)
  const mine = useMemo(() => searchLibrary([...index.values()].filter(i => i.mediaType === type), asked), [index, type, asked])
  if (!asked.trim() || mine.length === 0) return null
  const strip = mine.slice(0, STRIP), sequence = strip.map(i => ({ tmdbId: i.tmdbId, mediaType: type }))
  return (
    <div className="mb-3 border-b border-line pb-3">
      <div className="mb-1 flex items-center justify-between gap-2">
        <SectionLabel>In your library · {mine.length.toLocaleString('en-GB')}</SectionLabel>
        <button type="button" title="Library — open it with the same words" onClick={onLibrary} className="flex min-h-[32px] items-center text-meta font-semibold text-accent-600">Library<ChevronRight aria-hidden className="h-4 w-4" /></button>
      </div>
      <PagedStrip noun="titles" className="flex gap-2.5 pb-1">
        {strip.map(i => (
          <div key={i.tmdbId} className="w-20 shrink-0 self-start">
            <PosterTile compact posterPath={i.posterPath} title={i.title} meta={i.year == null ? undefined : String(i.year)} bucket={i.bucket} favorite={i.favorite} cinema={i.cinema}
              bookmark={type === 'movie' ? { tmdbId: i.tmdbId, title: i.title, posterPath: i.posterPath, releaseDate: i.releaseDate } : null}
              onOpen={() => onOpenDetail(i.tmdbId, type, sequence)} />
          </div>
        ))}
      </PagedStrip>
    </div>
  )
}
