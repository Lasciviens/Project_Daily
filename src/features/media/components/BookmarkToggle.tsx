import { Bookmark, BookmarkCheck } from 'lucide-react'
import { useUnsaved } from '../../../shared/query/useUnsaved'
import { cx, Button, IconButton } from '../../../shared/ui'
import { haptic } from '../../../shared/utils/haptics'
import { todayStr } from '../../../shared/utils/dateUtils'
import { BOOKMARK_TIP, BOOKMARKED_TIP, showBookmarkToggle, type BookmarkFilm } from '../bookmarks/bookmarkRules'
import { useBookmarkStates, useToggleBookmark } from '../bookmarks/useBookmarks'

/**
 * THE bookmark of a film for the weekly report (owner, 03.12.2026) — the same toggle on the film's page (`look="button"`),
 * on its cover (`look="cover"`) and on a list row (`look="icon"`: Coming soon, What's new), shown only while the film isn't out yet (or is bookmarked, so it can be taken off).
 * The tap shows at once. On: "Bookmarked · Undo". Off: "Bookmark removed · Undo" (a toggle, so it doesn't ask; the Bookmarked list asks).
 */
export function BookmarkToggle({ film, look }: { film: BookmarkFilm; look: 'button' | 'cover' | 'icon' }) {
  const { stored, on, ready, toggle: change } = useToggleBookmark(film)
  const unsaved = useUnsaved<{ tmdb_id?: number; tmdbId?: number }>(['media_bookmark_add', 'media_bookmark_remove'], v => (v?.tmdbId ?? v?.tmdb_id) === film.tmdbId)
  // The page also knows the Norwegian cinema date the daily check stored (a film out abroad but not here yet).
  const state = useBookmarkStates([film.tmdbId], look === 'button')
  const norwayDate = film.norwayDate ?? state.data?.[0]?.no_cinema_date ?? null
  if (!showBookmarkToggle({ ...film, norwayDate }, stored || on, todayStr())) return null

  const toggle = () => { haptic('light'); change() }
  const late = unsaved && 'is-unsaved'

  if (look === 'button') {
    return (
      // Icon-only on phones (as Remove), so it never pushes the row's next button to a second line.
      <Button size="sm" variant={on ? 'primary' : 'ghost'} icon={on ? <BookmarkCheck className={cx(late)} /> : <Bookmark className={cx(late)} />} aria-pressed={on} data-pop="" className="max-sm:px-2.5"
        disabled={!ready} onClick={toggle} tip={on ? BOOKMARKED_TIP : BOOKMARK_TIP}>
        <span className="max-sm:sr-only">{on ? 'Bookmarked' : 'Bookmark'}</span>
      </Button>
    )
  }
  if (look === 'icon') {
    return (
      <IconButton size="sm" label={on ? BOOKMARKED_TIP : BOOKMARK_TIP} aria-pressed={on} data-pop="" disabled={!ready} onClick={toggle}
        className={on ? 'text-accent-600' : 'text-fg-muted'}>
        {on ? <BookmarkCheck className={cx(late)} /> : <Bookmark className={cx(late)} />}
      </IconButton>
    )
  }
  return (
    <button type="button" aria-pressed={on} data-pop="" disabled={!ready} onClick={toggle}
      aria-label={on ? BOOKMARKED_TIP : BOOKMARK_TIP} title={on ? BOOKMARKED_TIP : BOOKMARK_TIP}
      className={`press-feedback grid h-7 w-7 place-items-center rounded-full shadow transition-colors disabled:opacity-60 ${on ? 'bg-accent-500 text-on-accent' : 'bg-scrim/65 text-white hover:bg-scrim/80'}`}>
      {on ? <BookmarkCheck aria-hidden className={cx('h-3.5 w-3.5', late)} /> : <Bookmark aria-hidden className={cx('h-3.5 w-3.5', late)} />}
    </button>
  )
}
