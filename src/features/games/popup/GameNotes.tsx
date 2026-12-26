import { useEffect, useRef, useState } from 'react'
import { useUpdateGame } from '../hooks/useGames'
import type { Game } from '../types'

/** Your own notes on a game, edited in place and saved when you leave the box (Media's personal-note convention). Keyed by the game. */
export function GameNotes({ game }: { game: Pick<Game, 'id' | 'play_notes'> }) {
  const update = useUpdateGame(`game-${game.id}`)
  const saved = game.play_notes ?? ''
  const [draft, setDraft] = useState(saved)
  // A save elsewhere replaces the draft only while it is untouched.
  const [base, setBase] = useState(saved)
  if (saved !== base) { setBase(saved); if (draft === base) setDraft(saved) }

  // Closing the popup with Back unmounts the box while it still has the focus, so no blur ever comes: an unsaved draft
  // is saved then too.
  const pending = useRef<{ id: string; text: string } | null>(null)
  const mutate = useRef(update.mutate)
  useEffect(() => { mutate.current = update.mutate })
  useEffect(() => {
    pending.current = draft.trim() !== saved.trim() ? { id: game.id, text: draft.trim() } : null
  }, [draft, saved, game.id])
  useEffect(() => () => {
    const p = pending.current
    if (p) mutate.current({ id: p.id, patch: { play_notes: p.text || null } })
  }, [])

  const commit = () => {
    const next = draft.trim()
    if (next === saved.trim()) return
    pending.current = null
    update.mutate({ id: game.id, patch: { play_notes: next || null } })
  }
  return (
    <section>
      <label htmlFor={`notes-${game.id}`} className="section-label mb-1.5 block">My notes</label>
      <textarea
        id={`notes-${game.id}`} value={draft} onChange={e => setDraft(e.target.value)} onBlur={commit} rows={draft.split('\n').length > 2 ? 5 : 2}
        placeholder="Where you are, what to try next…" title="Saved when you leave the box" className="input w-full resize-y"
      />
    </section>
  )
}
