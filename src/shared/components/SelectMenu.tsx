import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react'
import { Listbox, ListboxButton } from '@headlessui/react'
import { ChevronsUpDown } from 'lucide-react'
import { cx, Truncate } from '../ui'
import { FieldSelectList, type FieldChoice } from './FieldSelect'
import type { SelectProps } from './Select'

/** From this many on the list takes the room it finds and scrolls (FieldSelect `long`). */
const LONG_FROM = 9

const textOf = (node: ReactNode): string =>
  Children.toArray(node).map(n => (typeof n === 'string' || typeof n === 'number' ? String(n) : isValidElement<{ children?: ReactNode }>(n) ? textOf(n.props.children) : '')).join('')

/** The `<option>`s (and `<optgroup>`s) as the list's choices, in fragments and arrays too. */
function choicesOf(children: ReactNode, group?: string): FieldChoice<string>[] {
  return Children.toArray(children).flatMap((n): FieldChoice<string>[] => {
    if (!isValidElement<{ value?: string | number; label?: string; disabled?: boolean; hidden?: boolean; children?: ReactNode }>(n)) return []
    if (n.type === 'option') {
      const label = n.props.label ?? textOf(n.props.children)
      return n.props.hidden ? [] : [{ value: String(n.props.value ?? label), label, disabled: n.props.disabled, group }]
    }
    return choicesOf(n.props.children, n.type === 'optgroup' ? n.props.label : group)
  })
}

/** `Select`'s list, once its code is there. */
export function SelectMenu({ value, onChange, children, className, id, disabled, title, autoFocus, 'aria-label': label, ...rest }: SelectProps) {
  const options = choicesOf(children)
  const shown = options.find(o => o.value === String(value)) ?? (String(value) === '' ? options[0] : undefined)
  const longest = options.reduce((l, o) => (o.label.length > l.length ? o.label : l), '')
  const button = useRef<HTMLButtonElement>(null)
  // Named by its <label>, as the browser's select is — around it or by htmlFor, without the words of the button itself.
  const [named, setNamed] = useState('')
  useEffect(() => {
    const own = button.current?.labels?.[0]?.cloneNode(true) as HTMLElement | undefined
    own?.querySelectorAll('button, input, select').forEach(el => el.remove())
    if (!label) setNamed(own?.textContent?.trim() ?? '')
  }, [label])
  const name = label ?? named
  return (
    <Listbox value={String(value)} onChange={(v: string) => onChange({ target: { value: v } })} disabled={disabled}>
      {({ open }) => (
        <>
          <ListboxButton ref={button} id={id} title={title} autoFocus={autoFocus} data-no-drag={(rest as Record<string, unknown>)['data-no-drag'] as string | undefined}
            aria-label={name ? `${name}: ${shown?.label ?? ''}` : undefined} className={cx(className, 'select-button')}>
            <span className="grid min-w-0 flex-1 text-left">
              <Truncate>{shown?.label || ' '}</Truncate>
              {/* As wide as its longest choice, like the browser's own: a pick never moves what stands beside it. */}
              <span aria-hidden className="invisible h-0 overflow-hidden whitespace-nowrap">{longest}</span>
            </span>
            <ChevronsUpDown aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />
          </ListboxButton>
          {open && <FieldSelectList button={button} label={name || 'Choices'} options={options} align="start" long={options.length >= LONG_FROM} className="!min-w-[max(var(--button-width),9rem)]" />}
        </>
      )}
    </Listbox>
  )
}
