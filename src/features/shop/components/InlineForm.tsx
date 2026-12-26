import type { ReactNode } from 'react'
import { useFormProblem } from '../../../shared/modals'
import { Button, FormFooter, cx } from '../../../shared/ui'
import { useRowKeys } from './rowKeys'
import { useHoldUnsaved } from './unsavedRows'

/**
 * A row being added or changed inside a popup (an extra cost, a noted ad, a quote, a new price, a link): Enter saves it, Escape
 * closes only it, what is missing is said after the tap, and the popup asks before it closes over something typed here.
 */
export function InlineForm({ dirty, problem, busy, onSave, onCancel, saveLabel = 'Add', saveTip, note, className, children }: {
  /** Something is typed. */
  dirty: boolean
  /** Why it can't be saved yet. */
  problem: string | null
  busy?: boolean
  onSave: () => void
  onCancel: () => void
  saveLabel?: string
  saveTip?: string
  note?: ReactNode
  className?: string
  /** `asked`: saved too early, so the field that is missing is marked. */
  children: (asked: boolean) => ReactNode
}) {
  useHoldUnsaved(dirty)
  const asked = useFormProblem(problem)
  const save = () => { if (!busy && asked.check()) onSave() }
  const onKeyDown = useRowKeys(save, onCancel)
  return (
    <div data-own-enter="" onKeyDown={onKeyDown} className={cx('flex flex-col gap-2', className)}>
      {children(!!asked.shown)}
      <FormFooter small onCancel={onCancel} busy={busy} note={note} problem={asked.shown}>
        <Button size="sm" variant="primary" loading={busy} onClick={save} tip={saveTip}>{saveLabel}</Button>
      </FormFooter>
    </div>
  )
}
