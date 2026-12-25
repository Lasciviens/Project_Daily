import { ExternalLink } from 'lucide-react'
import { tmdbMovieUrl, tmdbTVUrl } from '../../../integrations/tmdb/client'
import { FollowMenu } from './FollowMenu'
import { SimilarRow } from './SimilarRow'
import type { TitleScroll } from '../hooks/useTitleScroll'
import { EpisodesPanel } from './EpisodesPanel'
import { MediaDetailInfo } from './MediaDetailInfo'
import { MediaLibraryControls } from './MediaLibraryControls'
import { MediaScoresRow } from './MediaScoresRow'
import { CollectionListButton } from './CollectionListButton'
import type { TMDBMovieFull, TMDBTVFull, UserMovieEntry, UserTVEntry, MediaType, OpenMediaDetail } from '../types'

interface Props {
  detail: TMDBMovieFull | TMDBTVFull
  mediaType: MediaType
  userEntry?: UserMovieEntry | UserTVEntry | null
  onRemoved?: () => void
  onOpenDetail?: OpenMediaDetail
  onOpenPerson?: (id: number) => void
  scroll: TitleScroll
}

export function MediaDetailBody({ detail, mediaType, userEntry, onRemoved, onOpenDetail, onOpenPerson, scroll }: Props) {
  const isMovie = mediaType === 'movie'
  const tv = !isMovie ? (detail as TMDBTVFull) : null
  const tvEntry = !isMovie && userEntry ? (userEntry as UserTVEntry) : null
  const stored = userEntry ? ('movie' in userEntry ? userEntry.movie : (userEntry as UserTVEntry).tv_series) : null

  const controls = <MediaLibraryControls detail={detail} isMovie={isMovie} userEntry={userEntry} onRemoved={onRemoved} />

  // Phones: one column — facts, your controls, episodes, similar.
  // md+: your controls in a narrow left rail (what you act on sits
  // high, never pushed under the episode list), the TMDB facts, episodes and similar on the right.
  // Each is there once: the page goes to an episode by itself, and there is one to go to.
  return (
    <div className="grid grid-cols-1 gap-5 p-4 sm:p-5 md:grid-cols-[15rem_minmax(0,1fr)]" style={{ gridTemplateRows: 'auto auto 1fr' }}>
      {/* md+: the rail stays put while the facts and episodes scroll. It is
          as tall as the popup's scroll area at most (88dvh − the hero, TitleHero's HERO_H and HERO_MOST −
          padding) and scrolls inside itself when the controls are longer. */}
      <aside className="scroll-y order-2 flex min-w-0 flex-col gap-4 md:order-1 md:row-span-3 md:sticky md:top-5 md:max-h-[calc(88dvh-min(14rem,36dvh)-2.5rem)] md:self-start md:overflow-y-auto md:overscroll-contain md:pr-1">
        {/* The title's outward links (the poster is in the header — tap it to see it big). */}
        <div className="flex flex-wrap gap-1">
          <FollowMenu detail={detail} isMovie={isMovie} />
          <a href={isMovie ? tmdbMovieUrl(detail.id) : tmdbTVUrl(detail.id)} target="_blank" rel="noopener noreferrer" className="btn-ghost btn-sm" aria-label="Open on TMDB">
            TMDB <ExternalLink aria-hidden className="h-3.5 w-3.5" />
          </a>
        </div>
        <div className="border-t border-line pt-4 md:border-t-0 md:pt-0">{controls}</div>
      </aside>

      <div className="order-1 min-w-0 md:order-2 md:col-start-2">
        <MediaDetailInfo
          detail={detail}
          isMovie={isMovie}
          onOpenPerson={onOpenPerson}
          afterMeta={<>
            <MediaScoresRow mediaType={mediaType} tmdbId={detail.id} stored={stored} />
            {isMovie && <CollectionListButton movie={detail as TMDBMovieFull} onOpenDetail={onOpenDetail} />}
          </>}
        />
      </div>
      {tv && tvEntry && (tv.seasons?.length ?? 0) > 0 && <div className="order-3 min-w-0 md:col-start-2"><EpisodesPanel tv={tv} entry={tvEntry} scroll={scroll} /></div>}
      <div className="order-4 min-w-0 md:col-start-2">
        <SimilarRow tmdbId={detail.id} mediaType={mediaType} onOpenDetail={(id, type) => onOpenDetail?.(id, type)} />
      </div>
    </div>
  )
}
