import { Bookmark, BookmarkCheck } from 'lucide-react'
import { Button, IconButton } from '../../../shared/ui'
import { haptic } from '../../../shared/utils/haptics'
import { todayStr } from '../../../shared/utils/dateUtils'
import { BOOKMARK_TIP, BOOKMARKED_TIP, showBookmarkToggle, type BookmarkFilm } from '../bookmarks/bookmarkRules'
import { useAddBookmark, useBookmarkIndex, useBookmarkStates, useRemoveBookmark } from '../bookmarks/useBookmarks'

/**
 * THE bookmark of a film for the weekly report (owner, 03.12.2026) — the same toggle on the film's page (`look="button"`),
 * on its cover (`look="cover"`) and on a list row (`look="icon"`: Coming soon, What's new), shown only while the film isn't out yet (or is bookmarked, so it can be taken off).
 * On: "Bookmarked · Undo". Off: "Bookmark removed · Undo" (a toggle, so it doesn't ask; the Bookmarked list asks).
 */
export function BookmarkToggle({ film, look }: { film: BookmarkFilm; look: 'button' | 'cover' | 'icon' }) {
  const { index, ready } = useBookmarkIndex()
  // The page also knows the Norwegian cinema date the daily check stored (a film out abroad but not here yet).
  const state = useBookmarkStates([film.tmdbId], look === 'button')
  const norwayDate = film.norwayDate ?? state.data?.[0]?.no_cinema_date ?? null
  const add = useAddBookmark()
  const remove = useRemoveBookmark()
  const row = index.get(film.tmdbId)
  if (!showBookmarkToggle({ ...film, norwayDate }, !!row, todayStr())) return null

  const busy = !ready || add.isPending || remove.busy
  const toggle = () => {
    haptic('light')
    if (row) void remove.run([row.id], { ask: false, title: 'Remove this bookmark?', done: 'Bookmark removed' })
    else add.mutate(film)
  }

  if (look === 'button') {
    return (
      // Icon-only on phones (as Remove), so it never pushes the row's next button to a second line.
      <Button size="sm" variant={row ? 'primary' : 'ghost'} icon={row ? <BookmarkCheck /> : <Bookmark />} aria-pressed={!!row} className="max-sm:px-2.5"
        disabled={busy} loading={add.isPending} onClick={toggle} tip={row ? BOOKMARKED_TIP : BOOKMARK_TIP}>
        <span className="max-sm:sr-only">{row ? 'Bookmarked' : 'Bookmark'}</span>
      </Button>
    )
  }
  if (look === 'icon') {
    return (
      <IconButton size="sm" label={row ? BOOKMARKED_TIP : BOOKMARK_TIP} aria-pressed={!!row} disabled={busy} onClick={toggle}
        className={row ? 'text-accent-600' : 'text-fg-muted'}>
        {row ? <BookmarkCheck /> : <Bookmark />}
      </IconButton>
    )
  }
  return (
    <button type="button" aria-pressed={!!row} disabled={busy} onClick={toggle}
      aria-label={row ? BOOKMARKED_TIP : BOOKMARK_TIP} title={row ? BOOKMARKED_TIP : BOOKMARK_TIP}
      className={`press-feedback grid h-7 w-7 place-items-center rounded-full shadow transition-colors disabled:opacity-60 ${row ? 'bg-accent-500 text-on-accent' : 'bg-scrim/65 text-white hover:bg-scrim/80'}`}>
      {row ? <BookmarkCheck aria-hidden className="h-3.5 w-3.5" /> : <Bookmark aria-hidden className="h-3.5 w-3.5" />}
    </button>
  )
}
