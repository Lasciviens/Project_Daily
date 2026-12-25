import type { EntityModalProps } from '../../../shared/modals/types'
import { PopupBackSteps } from '../../../shared/modals/PopupBackSteps'
import { usePopupSteps } from '../../../shared/modals/usePopupSteps'
import { MediaDetailModal } from '../components/MediaDetailModal'
import { useMovieEntryByTmdb } from '../hooks/useMovies'
import { useTVEntryByTmdb } from '../hooks/useTVSeries'
import type { MediaRef } from '../types'

const NONE: MediaRef[] = []
const same = (a: MediaRef, b: MediaRef) => a.tmdbId === b.tmdbId && a.mediaType === b.mediaType

/**
 * `media`: a movie or series detail by TMDB id. The user's own library entry
 * (status, rating, note, progress) is read live from the library lists, so any
 * page can open the same popup with nothing but the id. A title opened from
 * inside it (the franchise strip, "More like this") replaces the content in
 * this same popup, and Back steps through the titles in order.
 */
export function MediaEntityModal({ request, onClose }: EntityModalProps<'media'>) {
  // Previous / next walk the list the popup was opened from, in its on-screen
  // order; only on that list's own title (not one reached from "More like this").
  const steps = usePopupSteps<MediaRef>({ first: { tmdbId: request.tmdbId, mediaType: request.mediaType }, sequence: request.sequence ?? NONE, same, onClose })
  const { tmdbId, mediaType } = steps.current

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
        nav={steps.nav}
      />
    </>
  )
}
