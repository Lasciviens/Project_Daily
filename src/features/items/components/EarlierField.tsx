// A title field that offers earlier items while it is typed (256; owner, 26.12.2026: "when I start to type bring similar cases
// so I can easily pick that") — the item screen's title and the quick adds. The list is the shared field list (FieldOptions),
// under the field and under what was read from it (`below`). It only offers: Enter adds what is typed, Tab goes on, Home and
// End move in the text — a line is taken only by a tap, or by Enter once ↓ has chosen it.
import { useLayoutEffect, useState, type ComponentProps, type KeyboardEvent, type RefObject } from 'react'
import { Combobox, ComboboxInput, ComboboxOption } from '@headlessui/react'
import { CircleDashed, History } from 'lucide-react'
import { FieldOptions } from '../../../shared/components/FieldOptions'
import { cx, Truncate } from '../../../shared/ui'
import { afterDoneText } from '../../todo/afterDone'
import { earlierWhen, type EarlierItem } from '../earlierItems'
import { useEarlierItems } from '../useEarlierItems'

type Field = HTMLInputElement | HTMLTextAreaElement
/** Keys the open list would take for itself: they stay the field's until ↓ has chosen a line. */
const FIELD_KEYS = new Set(['Enter', 'Tab', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp'])
const GAP = 6

type Props = {
  /** The text, and the title in it (what is looked for). */
  value: string
  title: string
  onChange: (text: string) => void
  onPick: (item: EarlierItem) => void
  field: RefObject<Field | null>
  /** What stands right under the field and must stay readable (the Read as line). */
  below?: RefObject<HTMLElement | null>
  /** Off: the plain field. */
  off?: boolean
} & Omit<ComponentProps<'input'>, 'value' | 'title' | 'onChange' | 'ref'> & { as?: 'input' | 'textarea'; rows?: number }

export function EarlierField({ value, title, onChange, onPick, field, below, off = false, as = 'input', ...rest }: Props) {
  const found = useEarlierItems(off ? '' : title)
  const [chosen, setChosen] = useState(false)
  const [gap, setGap] = useState(GAP)
  const shown = found.length > 0
  // The list opens under the line below the field, however many rows that takes.
  useLayoutEffect(() => {
    if (!shown) return
    const f = field.current?.getBoundingClientRect(), b = below?.current?.getBoundingClientRect()
    setGap(f && b && b.height > 0 ? Math.max(GAP, Math.round(b.bottom - f.bottom) + GAP) : GAP)
  }, [shown, value, field, below])

  function keys(e: KeyboardEvent<Field>) {
    if (e.key === 'ArrowDown' && !chosen && shown) {
      // The first ↓ chooses the first line; the list moves on from there.
      setChosen(true)
      if (field.current?.getAttribute('aria-expanded') === 'true') { e.preventDefault(); e.stopPropagation() }
    } else if (!chosen && FIELD_KEYS.has(e.key)) e.stopPropagation()
    // A title of several lines is still one line of text.
    if (e.key === 'Enter' && as === 'textarea' && !(chosen && shown)) e.preventDefault()
  }
  return (
    <Combobox<EarlierItem | null> value={null} onChange={e => { setChosen(false); if (e) onPick(e) }} onClose={() => setChosen(false)}>
      <ComboboxInput
        {...rest} as={as} ref={field as RefObject<HTMLInputElement>} value={value} displayValue={() => value} autoComplete="off"
        onChange={e => { setChosen(false); onChange(e.target.value) }} onKeyDownCapture={keys}
      />
      {shown && (
        <FieldOptions field={field} align="start" gap={gap} className="w-[var(--input-width)] min-w-[16rem] max-w-[calc(100vw-1.5rem)]">
          {found.map(e => {
            const Mark = e.open ? CircleDashed : History
            return (
              <ComboboxOption key={e.taskId} value={e} className={({ focus }) => cx('menu-item cursor-pointer hover:bg-surface-hover', chosen && focus && 'bg-surface-hover')}>
                <Mark aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <bdi className="min-w-0"><Truncate>{e.title}</Truncate></bdi>
                  <span className="min-w-0 text-meta tabular-nums text-fg-muted"><Truncate>{[earlierWhen(e), ...(e.repeatAfter ? [afterDoneText(e.repeatAfter)] : [])].join(' · ')}</Truncate></span>
                </span>
              </ComboboxOption>
            )
          })}
        </FieldOptions>
      )}
    </Combobox>
  )
}
