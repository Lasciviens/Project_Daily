import { useState } from 'react'
import { PenLine, Sparkles } from 'lucide-react'
import { ModalShell } from '../../../shared/modals/ModalShell'
import { Button, IconButton, Truncate, cx } from '../../../shared/ui'
import { useRenameMeal } from '../hooks/useMealNames'
import { typedMealName, type MealName } from '../mealNames'
import { MEAL_NAME_MAX } from '../../daily/mealSittings'

// A meal sitting's name (migration 229): the night's AI names it from how its foods go together (✨), the owner can
// rename it (their words, saved as typed; the AI never writes over them). The one name line and the one rename popup
// for every screen that lists a sitting's foods under its name (Food · Today; the Diary's meal rows).

/** "✨ Chicken in crème fraîche sauce with rice  ✎" — the sitting's time first when the meal has more than one. */
export function MealNameLine({ day, sitting, time, name, className }: { day: string; sitting: string; time?: string; name: MealName | null; className?: string }) {
  const [open, setOpen] = useState(false)
  const shown = name?.name ?? null
  const label = shown ? `Rename ${shown}` : 'Name this meal'
  return (
    <div className={cx('flex min-h-[36px] items-center gap-1.5', className)}>
      {time && <span className="shrink-0 text-meta tabular-nums text-fg-muted" title="When it was eaten">{time}</span>}
      {name?.source === 'ai' && <Sparkles aria-label="Named by AI" className="h-3.5 w-3.5 shrink-0 text-fg-muted" />}
      {shown ? <Truncate className="font-medium text-fg">{shown}</Truncate> : <span className="text-meta text-fg-faint">No name</span>}
      <IconButton label={label} onClick={() => setOpen(true)} className="ml-auto text-fg-faint hover:!text-fg"><PenLine /></IconButton>
      {open && <MealNameSheet day={day} sitting={sitting} name={name} onClose={() => setOpen(false)} />}
    </div>
  )
}

/** Rename: the owner's own name, or empty for the AI's name again ("Use the AI's name"). */
export function MealNameSheet({ day, sitting, name, onClose }: { day: string; sitting: string; name: MealName | null; onClose: () => void }) {
  const rename = useRenameMeal()
  const [text, setText] = useState(name?.source === 'owner' ? name.name : name?.name ?? '')
  const typed = typedMealName(text)
  const aiName = name?.aiName ?? null
  // Nothing to save: empty while there is no name of the owner's, or the name already shown (the AI's kept as the AI's).
  const unchanged = typed === '' ? name?.source !== 'owner' : typed === name?.name

  async function submit() {
    if (typed === null) return
    if (unchanged) { onClose(); return }
    try {
      await rename.mutateAsync({ day, sitting, name: typed, aiName })
      onClose()
    } catch { /* the hook toasted it */ }
  }

  return (
    <ModalShell compact size="sm" onClose={onClose} dismissible={!rename.isPending} title={name ? 'Rename meal' : 'Name meal'}
      footer={
        <div className="flex items-center justify-end gap-2">
          {name?.source === 'owner' && aiName && (
            <Button size="sm" variant="ghost" className="mr-auto" onClick={() => setText('')} tip={`Use the AI’s name: ${aiName}`}>AI’s name</Button>
          )}
          <Button size="sm" variant="ghost" onClick={onClose} disabled={rename.isPending}>Cancel</Button>
          <Button size="sm" variant="primary" onClick={() => { void submit() }} loading={rename.isPending} disabled={typed === null}>Save</Button>
        </div>
      }
    >
      <form onSubmit={e => { e.preventDefault(); void submit() }}>
        <input value={text} onChange={e => setText(e.target.value)} maxLength={MEAL_NAME_MAX} placeholder={aiName ?? 'Taco night'} aria-label="Meal name" autoFocus
          className="input w-full" />
        <p className={cx('mt-1.5 text-meta', typed === null ? 'text-danger' : 'text-fg-muted')}>
          {typed === null ? `One line of at most ${MEAL_NAME_MAX} characters.` : aiName ? 'Empty: the AI’s name again.' : 'Empty: no name.'}
        </p>
      </form>
    </ModalShell>
  )
}
