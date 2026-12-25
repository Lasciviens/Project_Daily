import { ChevronRight } from 'lucide-react'
import { SectionLabel } from '../../../shared/ui'
import { PagedStrip } from '../../../shared/ui/ScrollPager'
import type { useInYourLibrary } from '../hooks/useInYourLibrary'
import type { MediaType, OpenMediaDetail } from '../types'
import { PosterTile } from './PosterTile'

/** What of the words is already yours stands first among the results, and only there. Its button opens the library on all of it, with the same words. */
export function InYourLibrary({ strip, all, closest, type, onLibrary, onOpenDetail }: ReturnType<typeof useInYourLibrary> & { type: MediaType; onLibrary: () => void; onOpenDetail: OpenMediaDetail }) {
  if (strip.length === 0) return null
  const sequence = strip.map(i => ({ tmdbId: i.tmdbId, mediaType: type }))
  return (
    <div className="mb-3 border-b border-line pb-3">
      <div className="mb-1 flex items-center justify-between gap-2">
        <SectionLabel>In your library · {closest ? 'closest match' : all.toLocaleString('en-GB')}</SectionLabel>
        <button type="button" title="Library — open it with the same words" onClick={onLibrary} className="flex min-h-[32px] items-center text-meta font-semibold text-accent-600">Library<ChevronRight aria-hidden className="h-4 w-4" /></button>
      </div>
      <PagedStrip noun="titles" className="flex gap-2.5 pb-1">
        {strip.map(i => (
          <div key={i.tmdbId} className="w-20 shrink-0 self-start">
            <PosterTile compact posterPath={i.posterPath} title={i.title} meta={i.year == null ? undefined : String(i.year)} bucket={i.bucket} rewatch={i.rewatch} favorite={i.favorite} cinema={i.cinema}
              bookmark={type === 'movie' ? { tmdbId: i.tmdbId, title: i.title, posterPath: i.posterPath, releaseDate: i.releaseDate } : null}
              onOpen={() => onOpenDetail(i.tmdbId, type, sequence)} />
          </div>
        ))}
      </PagedStrip>
    </div>
  )
}
