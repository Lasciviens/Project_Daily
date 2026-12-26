import type { FormEvent, ReactNode, Ref } from 'react'
import { Plus } from 'lucide-react'
import { IconButton, cx } from '../ui'

/** Type a line and add it: a field and a round + beside it; Enter adds too. `extras`: other ways in (scan, ✨, the full screen), before the +. */
export function AddLine({ value, onChange, onAdd, label, placeholder, busy, disabled, extras, addLabel = 'Add', name, autoFocus, maxLength, inputRef, className, children }: {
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
  /** Under the line: what was read from it, a hint. */
  children?: ReactNode
}) {
  const submit = (e: FormEvent) => { e.preventDefault(); if (value.trim() && !busy && !disabled) onAdd() }
  return (
    <form onSubmit={submit} className={cx('flex flex-col gap-1.5', className)}>
      <div className="flex items-center gap-2">
        <input ref={inputRef} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} aria-label={label} name={name} autoFocus={autoFocus} maxLength={maxLength} autoComplete="off" enterKeyHint="done" className="input min-w-0 flex-1" />
        {extras}
        <IconButton type="submit" label={addLabel} bordered disabled={!value.trim() || busy || disabled}><Plus /></IconButton>
      </div>
      {children}
    </form>
  )
}
