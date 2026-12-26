import { useState } from 'react'
import { Pencil, Sparkles } from 'lucide-react'
import { ModalShell, useDirty, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { Button, FormFooter, IconButton, Truncate, cx } from '../../../shared/ui'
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
      <IconButton label={label} onClick={() => setOpen(true)} className="ml-auto text-fg-faint hover:!text-fg"><Pencil /></IconButton>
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

  const close = useGuardedClose(useDirty(text) && !rename.isPending, onClose)
  const problem = useFormProblem(typed === null ? `One line of at most ${MEAL_NAME_MAX} characters.` : null)

  async function submit() {
    if (rename.isPending || !problem.check() || typed === null) return
    if (unchanged) { onClose(); return }
    try {
      await rename.mutateAsync({ day, sitting, name: typed, aiName })
      onClose()
    } catch { /* the hook toasted it */ }
  }

  return (
    <ModalShell compact size="sm" onClose={close} onSubmit={() => { void submit() }} dismissible={!rename.isPending} title={name ? 'Rename meal' : 'Name meal'}
      footer={
        <FormFooter small onCancel={close} busy={rename.isPending} problem={problem.shown}
          note={name?.source === 'owner' && aiName
            ? <Button size="sm" variant="ghost" onClick={() => setText('')} tip={`Use the AI’s name: ${aiName}`}>AI’s name</Button> : undefined}>
          <Button size="sm" variant="primary" onClick={() => { void submit() }} loading={rename.isPending}>Save</Button>
        </FormFooter>
      }
    >
      <input value={text} onChange={e => setText(e.target.value)} maxLength={MEAL_NAME_MAX} placeholder={aiName ?? 'Taco night'} aria-label="Meal name" autoFocus
        aria-invalid={!!problem.shown} className="input w-full" />
      <p className="mt-1.5 text-meta text-fg-muted">{aiName ? 'Empty: the AI’s name again.' : 'Empty: no name.'}</p>
    </ModalShell>
  )
}
