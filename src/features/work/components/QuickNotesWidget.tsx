import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { FailedRead } from '../../../shared/components/FailedRead'
import { Button } from '../../../shared/ui'
import { useSaveWorkNote, useWorkNote } from '../hooks/useWork'
import { afterSave, shownNote, typeNote, type TypedNote } from '../workNote'

/** Typing pauses this long before the words save by themselves. */
const AUTOSAVE_MS = 1500

// Autosaving scratchpad (rendered inside WorkSidebar's rail card). The box shows what is typed, else the note as the
// server last answered (another device's too); a save goes over the version typed on, never over a newer one (workNote).
// A pending edit is flushed on unmount. Failures are toasted + logged by the mutation hook.
export default function QuickNotesWidget() {
  const note = useWorkNote()
  const { mutateAsync, isPending } = useSaveWorkNote()
  const [typed, setTyped] = useState<TypedNote | null>(null)
  const [saved, setSaved] = useState(false)
  // A failed save waits for the next change or Try again instead of trying again by itself.
  const [failed, setFailed] = useState<string | null>(null)
  const stuck = typed != null && !isPending && failed === typed.text
  const canSave = typed != null && !isPending && !stuck

  // The save on its way and its words: one at a time, so a second never reads the first as another device's.
  const flight = useRef<{ sent: string; done: ReturnType<typeof mutateAsync> } | null>(null)
  // What a save without an answer sent: it may be stored all the same (workNote.storeNote).
  const unanswered = useRef<string | null>(null)
  const save = useCallback((words: TypedNote) => {
    setFailed(null)
    const done = mutateAsync({ ...words, sent: unanswered.current })
    flight.current = { sent: words.text, done }
    done.then(({ row }) => { unanswered.current = null; setTyped(now => afterSave(now, words.text, row)); setSaved(true) }, () => { unanswered.current = words.text; setFailed(words.text) })
      .finally(() => { flight.current = null })
  }, [mutateAsync])

  useEffect(() => {
    if (!canSave || !typed) return
    const timer = setTimeout(() => save(typed), AUTOSAVE_MS)
    return () => clearTimeout(timer)
  }, [canSave, typed, save])

  const latest = useRef({ typed, save })
  useEffect(() => { latest.current = { typed, save } })
  // Leaving with words that wait: they are sent now, after the save on its way (an unmount can't await).
  useEffect(() => () => {
    const { typed: words, save: send } = latest.current
    const going = flight.current
    if (!words || words.text === going?.sent) return
    if (!going) { send(words); return }
    void going.done.then(({ row }) => afterSave(words, going.sent, row), () => words).then(left => { if (left) send(left) })
  }, [])

  const status = isPending ? 'Saving…' : typed ? 'Not saved' : saved ? 'Saved' : ''
  const missing = note.data === undefined
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex min-h-4 items-center gap-2 self-end text-meta text-fg-muted" aria-live="polite">
        {status}
        {stuck && typed && <Button size="sm" icon={<RefreshCw />} tip="Try again — save your notes again" onClick={() => save(typed)}>Try again</Button>}
      </span>
      {note.isError && missing && <FailedRead what="your notes" onRetry={() => { void note.refetch() }} retrying={note.isFetching} />}
      <textarea
        value={shownNote(typed, note.data)}
        onChange={e => { const text = e.target.value; setTyped(now => typeNote(now, text, note.data ?? null)) }}
        onBlur={() => { if (canSave && typed) save(typed) }}
        // Never over notes that didn't load: a save would replace them.
        disabled={missing}
        placeholder="Jot something down"
        aria-label="Work notes"
        className="input min-h-[8rem] resize-y"
      />
    </div>
  )
}
