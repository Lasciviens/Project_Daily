import { useCallback, useState, type ComponentProps } from 'react'
import { ModalShell } from '../../../shared/modals/ModalShell'
import { Button, Skeleton as Bone } from '../../../shared/ui'
import { useNextEpisode } from '../hooks/useNextEpisode'
import { useMovieFull, useTVFull } from '../hooks/useTMDB'
import { useTitleScroll, type TitlePlaces } from '../hooks/useTitleScroll'
import { opensWhereYouWere } from '../showPlace'
import type { MediaPopupRef, MediaType, OpenMediaDetail, UserMovieEntry, UserTVEntry } from '../types'
import { MediaDetailBody } from './MediaDetailBody'
import { PersonHero, PersonPage, type PersonPlaces } from './PersonPage'
import { TitleHero } from './TitleHero'

interface Props extends MediaPopupRef {
  userEntry?: UserMovieEntry | UserTVEntry | null
  onClose: () => void
  onRemoved?: () => void
  onOpenDetail?: OpenMediaDetail
  /** Somebody in the cast, the director, a creator. */
  onOpenPerson?: (id: number) => void
  /** Shown when something was opened inside this popup: back to the one before. */
  onBack?: () => void
  /** Previous / next title of the list this popup was opened from. */
  nav?: ComponentProps<typeof TitleHero>['nav']
  /** Where each person's and each title's page of this popup was left; `place` is this one's. */
  places: PersonPlaces
  titlePlaces: TitlePlaces
  place: string
}

function Skeleton() {
  return (
    <div className="flex gap-4 p-5">
      <Bone rounded="rounded-card" className="aspect-[2/3] w-32 shrink-0" />
      <div className="flex-1 space-y-3">
        <Bone className="h-4 w-3/4" />
        <Bone className="h-3 w-full" />
        <Bone className="h-3 w-5/6" />
        <Bone className="h-3 w-2/3" />
      </div>
    </div>
  )
}

/** What the header's title is about: your controls, TMDB's facts, the episodes. A show you are watching opens at its next episode (showPlace.ts). */
function TitlePage({ tmdbId, mediaType, userEntry, onRemoved, onOpenDetail, onOpenPerson, titlePlaces, place, onUp }: Pick<Props, 'tmdbId' | 'userEntry' | 'onRemoved' | 'onOpenDetail' | 'onOpenPerson' | 'titlePlaces' | 'place'> & {
  mediaType: MediaType
  /** The header's way back up, while the page is down at an episode. */
  onUp: (up: (() => void) | null) => void
}) {
  const { root, scroll } = useTitleScroll(titlePlaces, place, onUp)
  // Asked beside the title itself, not after it: the episode list waits for it.
  const show = mediaType === 'tv' && userEntry && 'tv_series' in userEntry && opensWhereYouWere(userEntry.status) ? userEntry : null
  useNextEpisode(show?.id ?? null, show ? tmdbId : null, show?.tv_series.number_of_episodes ?? null)
  const movieQ = useMovieFull(mediaType === 'movie' ? tmdbId : null)
  const tvQ    = useTVFull(mediaType === 'tv' ? tmdbId : null)
  const query = mediaType === 'movie' ? movieQ : tvQ
  const detail = query.data
  return (
    <div ref={root}>
      {query.isError ? (
        <div className="flex flex-col items-start gap-3 p-5">
          <p className="text-body text-fg-2">Couldn't load this title from TMDB.</p>
          {query.error instanceof Error && <p className="text-meta text-fg-muted">{query.error.message}</p>}
          <Button size="sm" onClick={() => { void query.refetch() }}>Try again</Button>
        </div>
      ) : !detail ? (
        <Skeleton />
      ) : (
        <MediaDetailBody
          key={`${mediaType}-${tmdbId}`}
          detail={detail}
          mediaType={mediaType}
          userEntry={userEntry}
          onRemoved={onRemoved}
          onOpenDetail={onOpenDetail}
          onOpenPerson={onOpenPerson}
          scroll={scroll}
        />
      )}
    </div>
  )
}

/**
 * The popup of a film, a show or a person: one sheet for all three (Back steps through what was opened inside it, so the
 * sheet itself stays). The hero is the header; ModalShell floats its close button over it. Phones: bottom sheet; sm+:
 * centered dialog.
 */
export function MediaDetailModal({ tmdbId, mediaType, userEntry, onClose, onRemoved, onOpenDetail, onOpenPerson, onBack, nav, places, titlePlaces, place }: Props) {
  const person = mediaType === 'person'
  const [up, setUp] = useState<(() => void) | null>(null)
  const onUp = useCallback((to: (() => void) | null) => setUp(() => to), [])
  return (
    <ModalShell
      onClose={onClose} size="xl" bodyClassName="" ariaLabel={person ? 'Person' : undefined}
      hero={person ? <PersonHero id={tmdbId} onBack={onBack} /> : <TitleHero tmdbId={tmdbId} mediaType={mediaType} userEntry={userEntry} onBack={onBack} onUp={up ?? undefined} nav={nav} />}
    >
      {person
        ? <PersonPage key={place} id={tmdbId} places={places} place={place} onOpenDetail={onOpenDetail} />
        : <TitlePage key={place} titlePlaces={titlePlaces} place={place} onUp={onUp} tmdbId={tmdbId} mediaType={mediaType} userEntry={userEntry} onRemoved={onRemoved} onOpenDetail={onOpenDetail} onOpenPerson={onOpenPerson} />}
    </ModalShell>
  )
}
