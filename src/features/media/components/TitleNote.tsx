import { useEffect, useRef, useState } from 'react'
import { noteSaved, unsavedText } from '../../../shared/utils/unsavedText'
import { TRAKT_NOTE_MAX } from '../trakt/traktNotes'

/**
 * Your private note on a title (also its Trakt note), saved when you leave the box — and when the popup closes over it: Back
 * unmounts a box that still has the focus, and no blur ever comes. Keyed by the library entry. A note that came in meanwhile
 * (a Trakt sync) shows only while nothing new was typed here, so a stale field never saves an old note over it.
 */
export function TitleNote({ id, stored, onSave }: { id: string; stored: string; /** Answers `true` once it is stored. */ onSave: (note: string | null) => Promise<boolean | undefined> }) {
  // Words whose save failed as the popup closed are still here (shared/utils/unsavedText).
  const [note, setNote] = useState(() => unsavedText(id, stored) ?? stored)
  const [seen, setSeen] = useState(stored)
  if (stored !== seen && (note === seen || note.trim() === stored.trim())) { setNote(stored); setSeen(stored) }

  // On its way: closing right after leaving the box doesn't send it twice.
  const sent = useRef<string | null>(null)
  useEffect(() => { sent.current = null }, [stored])
  const save = () => {
    const next = note.trim()
    // As stored again: words kept from a failed save were taken back by hand.
    if (next === stored.trim()) { noteSaved(id, true, '', ''); return }
    if (next === sent.current) return
    sent.current = next
    void onSave(next || null).then(ok => { noteSaved(id, !!ok, note, stored); if (!ok) sent.current = null })
  }
  const last = useRef(save)
  useEffect(() => { last.current = save })
  useEffect(() => () => { last.current() }, [])

  return (
    <div>
      <label htmlFor="media-note" className="field-label">Your note</label>
      <textarea
        id="media-note"
        value={note}
        onChange={e => setNote(e.target.value)}
        onBlur={save}
        placeholder="Private note"
        rows={2}
        className="input min-h-[56px] w-full resize-y py-2"
      />
      {/* The note is also the title's Trakt note; Trakt's limit is 500 characters (traktNotes.ts). */}
      {note.trim().length > TRAKT_NOTE_MAX && (
        <p className="mt-1 text-micro text-fg-muted">
          Trakt keeps notes up to {TRAKT_NOTE_MAX} characters: it gets the first {TRAKT_NOTE_MAX - 1} and “…”, the whole note stays here.
        </p>
      )}
    </div>
  )
}
