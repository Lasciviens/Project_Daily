import { HeadingLink } from '../../../shared/components/HeadingLink'
import { SectionLabel } from '../../../shared/ui'
import { PagedStrip } from '../../../shared/ui/ScrollPager'
import type { useInYourLibrary } from '../hooks/useInYourLibrary'
import { kindMark } from '../typePick'
import type { OpenMediaDetail, TypePick } from '../types'
import { PosterTile } from './PosterTile'
import { num } from '../../../shared/utils/number'

/** What of the words is already yours stands first among the results, and only there. Its button opens the library on all of it, with the same words. */
export function InYourLibrary({ strip, all, closest, type, onLibrary, onOpenDetail }: ReturnType<typeof useInYourLibrary> & { type: TypePick; onLibrary: () => void; onOpenDetail: OpenMediaDetail }) {
  if (strip.length === 0) return null
  const sequence = strip.map(i => ({ tmdbId: i.tmdbId, mediaType: i.mediaType }))
  return (
    <div className="mb-3 border-b border-line pb-3">
      <div className="-mb-0.5 -mr-1.5 -mt-1.5 flex items-center justify-between gap-2">
        <SectionLabel>In your library · {closest ? 'closest match' : num(all)}</SectionLabel>
        <HeadingLink tip="Library — open it with the same words" onClick={onLibrary}>Library</HeadingLink>
      </div>
      <PagedStrip noun="titles" className="flex gap-2.5 pb-1">
        {strip.map(i => (
          <div key={`${i.mediaType}:${i.tmdbId}`} className="w-20 shrink-0 self-start">
            <PosterTile compact posterPath={i.posterPath} title={i.title} meta={[kindMark(i.mediaType, type === 'all'), i.year].filter(Boolean).join(' · ') || undefined} bucket={i.bucket} rewatch={i.rewatch} favorite={i.favorite} cinema={i.cinema}
              bookmark={i.mediaType === 'movie' ? { tmdbId: i.tmdbId, title: i.title, posterPath: i.posterPath, releaseDate: i.releaseDate } : null}
              onOpen={() => onOpenDetail(i.tmdbId, i.mediaType, sequence)} />
          </div>
        ))}
      </PagedStrip>
    </div>
  )
}
