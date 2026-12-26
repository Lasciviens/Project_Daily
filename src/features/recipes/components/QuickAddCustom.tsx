import { useState } from 'react'
import { Zap } from 'lucide-react'
import { useFormProblem } from '../../../shared/modals'
import { Button, Truncate } from '../../../shared/ui'
import { sanitizeDecimal } from './foodLogUtils'
import { parseQuickAdd } from '../foodSearch'
import { ownEnter, useTellTyped } from '../../../shared/modals/ownEnter'

export interface QuickAddValues {
  title:     string
  calories:  number | null
  protein_g: number | null
  carbs_g:   number | null
  fat_g:     number | null
}

interface Props {
  query:  string
  busy:   boolean
  onLog:  (v: QuickAddValues) => void
  /** Something is typed in it beyond what the search read: closing the logger asks first. */
  onTyped?: (typed: boolean) => void
}

// A one-off diary line (custom_title + typed macros) — the common case for a
// meal eaten out ("Kebab ~700 kcal") that should never become a library
// ingredient. "kebab 700 kcal" opens it filled in (one tap on Log); a bare
// "kebab 700" pre-fills kcal too but waits for the user to open and check it.
export function QuickAddCustom({ query, busy, onLog, onTyped }: Props) {
  const parsed = parseQuickAdd(query)
  const [open, setOpen] = useState(parsed.kcal != null)
  const [title, setTitle] = useState(parsed.title)
  const guess = parsed.kcal ?? parsed.amount
  const [kcal, setKcal] = useState(guess != null ? String(guess) : '')
  const [prot, setProt] = useState('')
  const [carb, setCarb] = useState('')
  const [fat, setFat] = useState('')
  // The name or kcal changed by hand (what the search read into them doesn't count as typed here).
  const [byHand, setByHand] = useState(false)

  // Follow the search box while the user keeps typing (adjust-during-render).
  const [seenQuery, setSeenQuery] = useState(query)
  if (query !== seenQuery) {
    setSeenQuery(query)
    setTitle(parsed.title)
    setByHand(false)
    if (guess != null) setKcal(String(guess))
    if (parsed.kcal != null) setOpen(true)
  }

  const num = (s: string) => (s === '' ? null : Number(s))
  useTellTyped(open && (byHand || prot !== '' || carb !== '' || fat !== ''), onTyped)
  const problem = useFormProblem(!title.trim() ? 'Give it a name' : null)
  const log = () => {
    if (busy || !problem.check()) return
    onLog({ title: title.trim(), calories: num(kcal), protein_g: num(prot), carbs_g: num(carb), fat_g: num(fat) })
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="row row-interactive min-h-[52px] px-1 text-left">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-accent-50 text-accent-600"><Zap className="h-4 w-4" aria-hidden /></span>
        <span className="min-w-0 flex-1">
          <Truncate className="text-body font-medium text-accent-700">{`Quick add “${parsed.title}”`}</Truncate>
          <span className="block text-meta text-fg-muted">A one-off line with just calories — no food saved</span>
        </span>
      </button>
    )
  }

  return (
    <div {...ownEnter(log, () => setOpen(false))} className="my-1 flex flex-col gap-2 rounded-card border border-accent-500/25 bg-accent-50 p-3">
      <p className="flex items-center gap-1.5 text-meta font-semibold text-accent-700"><Zap className="h-3.5 w-3.5" aria-hidden /> Quick add · one-off</p>
      <input value={title} onChange={e => { setTitle(e.target.value); setByHand(true) }} placeholder="What did you eat?" aria-label="Title" aria-invalid={!!problem.shown} className="input" />
      <div className="grid grid-cols-4 gap-1.5">
        {[
          { v: kcal, set: (v: string) => { setKcal(v); setByHand(true) }, ph: 'kcal' },
          { v: prot, set: setProt, ph: 'Protein' },
          { v: carb, set: setCarb, ph: 'Carbs' },
          { v: fat,  set: setFat,  ph: 'Fat' },
        ].map(m => (
          <input key={m.ph} value={m.v} onChange={e => m.set(sanitizeDecimal(e.target.value))} inputMode="decimal"
            placeholder={m.ph} aria-label={m.ph === 'kcal' ? 'Calories' : `${m.ph} (g)`} className="input px-2 tabular-nums" />
        ))}
      </div>
      {problem.shown && <p role="alert" className="text-meta font-medium text-danger">{problem.shown}</p>}
      <div className="flex gap-2">
        <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        <Button variant="primary" block loading={busy} onClick={log}>
          Log{kcal ? ` ${Math.round(Number(kcal))} kcal` : ''}
        </Button>
      </div>
    </div>
  )
}
