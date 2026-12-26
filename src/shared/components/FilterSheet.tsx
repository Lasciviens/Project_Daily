import type { ReactNode } from 'react'
import { ModalShell } from '../modals/ModalShell'
import { Button, cx } from '../ui'
import { num } from '../utils/number'

export interface ChipChoice {
  value: string
  /** The chip's words, when they are not the value itself. */
  label?: string
  /** What short words stand for ("< 90 min"): the tooltip, a long press and a screen reader say it. */
  tip?: string
  /** How many of the list's titles it would leave; absent where nothing is counted (a list that comes in pages). */
  count?: number
}

const CHIP = 'pill-tab !gap-1.5 !px-3 border border-line [&[aria-pressed=true]]:border-transparent'

/** One kind of filter: chips to tick, several at once. `all`: a first chip that clears them, lit while nothing is picked. */
export function FilterChips({ label, all, onClear, options, picked, onToggle, children }: {
  label: string
  all?: string
  onClear?: () => void
  options: readonly ChipChoice[]
  picked: readonly string[]
  onToggle: (value: string) => void
  /** Under the chips: what they don't say (a credit, titles nobody checked yet). */
  children?: ReactNode
}) {
  return (
    <section>
      <h3 className="section-label mb-2">{label}</h3>
      <div role="group" aria-label={label} className="flex flex-wrap gap-2">
        {all && <button type="button" aria-pressed={picked.length === 0} onClick={onClear} className={CHIP}>{all}</button>}
        {options.map(o => (
          <button key={o.value} type="button" aria-pressed={picked.includes(o.value)} title={o.tip} aria-label={o.tip && (o.count === undefined ? o.tip : `${o.tip}, ${o.count}`)} onClick={() => onToggle(o.value)} className={cx(CHIP, o.count === 0 && !picked.includes(o.value) && 'opacity-50')}>
            {o.label ?? o.value}{o.count !== undefined && <span className="font-medium tabular-nums">{num(o.count)}</span>}
          </button>
        ))}
      </div>
      {children}
    </section>
  )
}

/** A long list's filters that have no place in its bar (Games' library, Media's). They act at once; the button only closes. */
export function FilterSheet({ shown, picked, resetTip, onReset, onClose, children }: {
  /** How many rows the filters leave now; absent where nothing is counted ("Done"). */
  shown?: number
  /** Something is picked: Reset shows. */
  picked: boolean
  resetTip: string
  onReset: () => void
  onClose: () => void
  children: ReactNode
}) {
  return (
    <ModalShell
      onClose={onClose} title="Filters"
      headerActions={picked && <Button size="sm" variant="ghost" tip={resetTip} onClick={onReset}>Reset</Button>}
      footer={<Button variant="primary" block onClick={onClose}>{shown === undefined ? 'Done' : `Show ${num(shown)}`}</Button>}
    >
      <div className="flex flex-col gap-5">{children}</div>
    </ModalShell>
  )
}
