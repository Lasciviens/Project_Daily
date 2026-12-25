import { useRef } from 'react'
import type { EntityModalProps } from '../../../shared/modals/types'
import { PopupBackSteps } from '../../../shared/modals/PopupBackSteps'
import { usePopupSteps } from '../../../shared/modals/usePopupSteps'
import { MediaDetailModal } from '../components/MediaDetailModal'
import type { PersonPlace } from '../components/PersonPage'
import type { TitlePlace } from '../hooks/useTitleScroll'
import { useMovieEntryByTmdb } from '../hooks/useMovies'
import { useTVEntryByTmdb } from '../hooks/useTVSeries'
import type { MediaPopupRef, MediaRef } from '../types'

const NONE: MediaRef[] = []
const same = (a: MediaPopupRef, b: MediaPopupRef) => a.tmdbId === b.tmdbId && a.mediaType === b.mediaType

/**
 * `media`: a movie or series detail by TMDB id, or a person's page. The user's own library entry
 * (status, rating, note, progress) is read live from the library lists, so any
 * page can open the same popup with nothing but the id. A title or a person opened from
 * inside it (the franchise strip, "More like this", the cast, a person's films) replaces the content in
 * this same popup, and Back steps through them in order.
 */
export function MediaEntityModal({ request, onClose }: EntityModalProps<'media'>) {
  // Previous / next walk the list the popup was opened from, in its on-screen
  // order; only on that list's own title (not one reached from "More like this").
  const steps = usePopupSteps<MediaPopupRef>({ first: { tmdbId: request.tmdbId, mediaType: request.mediaType }, sequence: request.sequence ?? NONE, same, onClose })
  const { tmdbId, mediaType } = steps.current
  // What a person's page was left on (its tabs, how far down): Back from one of their titles finds it so.
  const places = useRef(new Map<string, PersonPlace>())
  // …and a title's (how far down, a show's season), for Back from a person or another title.
  const titlePlaces = useRef(new Map<string, TitlePlace>())
  // Walking the list opens each title anew.
  const anew = (step: (() => void) | undefined) => step && (() => { titlePlaces.current.clear(); step() })

  const movie = useMovieEntryByTmdb(tmdbId, mediaType === 'movie')
  const tv = useTVEntryByTmdb(tmdbId, mediaType === 'tv')
  const userEntry = mediaType === 'movie' ? movie.data : tv.data

  return (
    <>
      <PopupBackSteps count={steps.inner} onBack={steps.onStepBack} />
      <MediaDetailModal
        tmdbId={tmdbId}
        mediaType={mediaType}
        userEntry={userEntry ?? null}
        onClose={steps.close}
        onBack={steps.onBack}
        // Adding keeps the popup on the title. Removing the title the popup was
        // opened for closes it; on a title reached inside, it stays.
        onRemoved={steps.inner > 0 ? undefined : steps.close}
        onOpenDetail={(id, type) => steps.open({ tmdbId: id, mediaType: type })}
        onOpenPerson={id => steps.open({ tmdbId: id, mediaType: 'person' })}
        nav={steps.nav && { ...steps.nav, onPrev: anew(steps.nav.onPrev), onNext: anew(steps.nav.onNext) }}
        places={places}
        titlePlaces={titlePlaces}
        place={`${steps.inner}:${mediaType}:${tmdbId}`}
      />
    </>
  )
}
