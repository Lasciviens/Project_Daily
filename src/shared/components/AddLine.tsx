import type { FormEvent, InputHTMLAttributes, ReactNode, Ref } from 'react'
import { Plus } from 'lucide-react'
import { IconButton, cx } from '../ui'

/** What the field of the line needs, for a caller that draws its own (`field`). */
export type AddLineField = Pick<InputHTMLAttributes<HTMLInputElement>, 'placeholder' | 'aria-label' | 'name' | 'autoFocus' | 'maxLength' | 'enterKeyHint' | 'className'>

/** Type a line and add it: a field and a round + beside it; Enter adds too. `extras`: other ways in (scan, ✨, the full screen), before the +. */
export function AddLine({ value, onChange, onAdd, label, placeholder, busy, disabled, extras, addLabel = 'Add', name, autoFocus, maxLength, inputRef, className, field, children }: {
  value: string
  onChange: (value: string) => void
  onAdd: () => void
  /** The field's name for a screen reader. */
  label: string
  placeholder: string
  /** An add is on its way. */
  busy?: boolean
  /** It can't be added yet, though something is typed. */
  disabled?: boolean
  extras?: ReactNode
  /** The +'s tip: "Add goal". */
  addLabel?: string
  name?: string
  autoFocus?: boolean
  maxLength?: number
  className?: string
  /** The field, for a screen that puts the cursor back in it after an add. */
  inputRef?: Ref<HTMLInputElement>
  /** Draws the field itself (one that offers earlier items while it is typed); the plain one when left out. */
  field?: (props: AddLineField) => ReactNode
  /** Under the line: what was read from it, a hint. */
  children?: ReactNode
}) {
  const submit = (e: FormEvent) => { e.preventDefault(); if (value.trim() && !busy && !disabled) onAdd() }
  const own: AddLineField = { placeholder, 'aria-label': label, name, autoFocus, maxLength, enterKeyHint: 'done', className: 'input min-w-0 flex-1' }
  return (
    <form onSubmit={submit} className={cx('flex flex-col gap-1.5', className)}>
      <div className="flex items-center gap-2">
        {field ? field(own) : <input ref={inputRef} value={value} onChange={e => onChange(e.target.value)} autoComplete="off" {...own} />}
        {extras}
        <IconButton type="submit" label={addLabel} bordered disabled={!value.trim() || busy || disabled}><Plus /></IconButton>
      </div>
      {children}
    </form>
  )
}
