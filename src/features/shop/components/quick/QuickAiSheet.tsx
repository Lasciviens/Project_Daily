import { useMemo, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { ModalShell, useGuardedClose } from '../../../../shared/modals'
import { FormFooter, Button } from '../../../../shared/ui'
import { costNote } from '../../../ai/claude/featureRules'
import { useClaudeDescribe } from '../../../ai/claude/hooks/useClaude'
import { useAddBatchToQuickList } from '../../hooks/useQuickBatch'
import { useQuickParse } from '../../hooks/useQuickParse'
import {
  planQuickText, QUICK_AMOUNT_MAX, QUICK_LIMITS, quickReviewInputs, quickReviewRows, quickTextProblem, quickWorstCost,
  type QuickReviewRow,
} from '../../quickParseRules'

interface Props {
  open: boolean
  /** What was already typed in the quick-add field. */
  initialText: string
  /** The store and "No rush" the quick-add card holds: they go with every row, as with its own Add. */
  store: string
  noRush: boolean
  /** Runs after a successful Add (the card clears its field). */
  onAdded?: () => void
  onClose: () => void
}

/** The most dollars shown as a price: "up to ≈ $0.004". */
const upTo = (usd: number) => `up to ${costNote(usd)}`

type Source = { kind: 'code' } | { kind: 'ai'; costUsd: number | null }

/**
 * ✨ Sort out (owner, 23.11.2026: "I should be able to write things there and the ai will resolve and polish it to
 * separate items"). Write or paste, tap, review every item (all ticked, name and amount editable), "Add N". Code splits a
 * text that already has commas or lines; only the rest is sent to the AI, with its worst-case cost on the button and its
 * real cost after. Nothing is written until Add, which is the quick list's own batch add: titles already on the list are
 * left out and named, and one Undo takes the whole batch off.
 */
export function QuickAiSheet({ open, initialText, store, noRush, onAdded, onClose }: Props) {
  const describe = useClaudeDescribe()
  const parse = useQuickParse()
  const add = useAddBatchToQuickList()
  const [text, setText] = useState(initialText)
  const [rows, setRows] = useState<QuickReviewRow[] | null>(null)
  /** The rows as code made them: "Check spelling with AI" starts over, so it waits until nothing was changed by hand. */
  const [base, setBase] = useState<QuickReviewRow[] | null>(null)
  /** The rows as they came, to tell what was changed by hand. */
  const [sorted, setSorted] = useState<QuickReviewRow[] | null>(null)
  const [source, setSource] = useState<Source | null>(null)
  const [dropped, setDropped] = useState(0)
  const [said, setSaid] = useState('')

  const problem = text.trim() ? quickTextProblem(text) : null
  const plan = useMemo(() => (text.trim() && !problem ? planQuickText(text) : null), [text, problem])

  // The most one call could cost, from the job's own prices.
  const worst = useMemo(() => {
    const about = describe.data
    const job = about?.jobs.find(j => j.name === 'quick_list_parse')
    const price = about?.prices.models.find(m => m.model === job?.defaults.model)
    if (!about || !job || !price) return null
    return quickWorstCost(
      { longPromptOverTokens: about.prices.longPromptOverTokens, longPromptMultiplier: about.prices.longPromptMultiplier, model: price },
      job.instructions.length, text, job.defaults.maxOutputTokens,
    )
  }, [describe.data, text])

  function sortWithAi() {
    if (parse.isPending || problem || !text.trim()) return
    setSaid('')
    parse.mutate({ text }, {
      onSuccess: r => {
        setSource({ kind: 'ai', costUsd: r.costUsd })
        const made = quickReviewRows(r.items)
        setRows(made); setSorted(made)
        setBase(null)
        setDropped(r.dropped)
        if (r.items.length === 0) setSaid('No items found in that text.')
      },
    })
  }

  function go() {
    if (!plan || problem) return
    if (plan.kind === 'code') {
      const made = quickReviewRows(plan.items)
      setSource({ kind: 'code' }); setRows(made); setSorted(made); setBase(made); setDropped(0); setSaid('')
      return
    }
    if (plan.kind === 'ai') sortWithAi()
  }

  const ticked = rows ? quickReviewInputs(rows, store, noRush) : []
  const change = (key: number, patch: Partial<QuickReviewRow>) => setRows(rs => rs && rs.map(r => (r.key === key ? { ...r, ...patch } : r)))
  const touched = !!rows && !!base && rows.some((r, i) => !r.on || r.name !== base[i]?.name || r.amount !== base[i]?.amount)
  function save() {
    if (!ticked.length) return
    add.mutate({ inputs: ticked, what: 'from your text' }, { onSuccess: () => { onAdded?.(); onClose() } })
  }

  const busy = parse.isPending || add.isPending
  const costKnown = worst !== null
  const canGo = !!plan && (plan.kind === 'code' || (plan.kind === 'ai' && costKnown))
  // What came from the quick-add field is still there after closing; the rest is only here.
  const close = useGuardedClose((text.trim() !== initialText.trim() || (!!rows && !!sorted && JSON.stringify(rows) !== JSON.stringify(sorted))) && !busy, onClose)

  const writing = rows === null
  // One line under the field: only what the button does not already say (its price is on it).
  const hint = problem ? null
    : !plan ? 'Write or paste it as it comes. Your own words and language stay as they are.'
    : plan.kind === 'code' ? `Splits on its own — no AI, no cost. ${plan.items.length} ${plan.items.length === 1 ? 'item' : 'items'}.`
    : plan.kind === 'toomany' ? `That is more than ${QUICK_LIMITS.items} items — add them in two rounds.`
    : plan.kind === 'empty' ? 'Nothing to add in that text.'
    : costKnown ? null
    : describe.isError ? 'The cost could not be worked out — try again later.' : 'Working out the cost…'
  return (
    <ModalShell open={open} onClose={close} onSubmit={rows !== null ? save : canGo ? go : undefined} title="Sort out a list" size="sm" dismissible={!busy}
      footer={
        <FormFooter onCancel={writing ? close : undefined} busy={busy}>
          {writing ? (
            <>
              <Button variant="primary" icon={plan?.kind === 'ai' ? <Sparkles /> : undefined} onClick={go} loading={parse.isPending} disabled={!canGo}>
                {plan?.kind === 'code' ? 'Split' : worst !== null ? `Sort out · ${upTo(worst)}` : 'Sort out'}
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={() => { setRows(null); setSorted(null); setSource(null); setBase(null) }} disabled={busy} tip="Edit the text again">Edit text</Button>
              <Button variant="primary" onClick={save} loading={add.isPending} disabled={ticked.length === 0}>
                Add {ticked.length}
              </Button>
            </>
          )}
        </FormFooter>
      }>
      {writing ? (
        <div className="flex flex-col gap-2">
          <label htmlFor="quick-ai-text" className="field-label">What do you need?</label>
          <textarea id="quick-ai-text" value={text} onChange={e => setText(e.target.value)} rows={3} maxLength={QUICK_LIMITS.text}
            autoFocus data-autofocus placeholder="melk brød 2x egg, tomatoes and some cheese for pizza" className="input resize-y" />
          {(problem || hint) && (
            <p role="status" className="text-meta text-fg-muted">{problem ? <span className="text-danger">{problem}</span> : hint}</p>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <p role="status" className="text-meta text-fg-muted">
            {source?.kind === 'ai'
              ? `Sorted by AI${source.costUsd !== null ? ` · ${costNote(source.costUsd)}` : ''}`
              : 'Split by the app, no AI'}
            {dropped > 0 && ` · ${dropped} left out (not your words)`}
          </p>
          {said && <p className="text-body text-fg-muted">{said}</p>}
          {rows.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {rows.map(r => (
                <li key={r.key} className="flex items-center gap-2">
                  <input type="checkbox" checked={r.on} onChange={e => change(r.key, { on: e.target.checked })} aria-label={`Add ${r.name || 'this item'}`}
                    />
                  <input value={r.name} onChange={e => change(r.key, { name: e.target.value })} maxLength={QUICK_LIMITS.name} aria-label={`Name of item ${r.key + 1}`}
                    className="input input-sm min-w-0 flex-1" />
                  <input value={r.amount} onChange={e => change(r.key, { amount: e.target.value })} maxLength={QUICK_AMOUNT_MAX} aria-label={`Amount of item ${r.key + 1}`}
                    placeholder="Amount" className="input input-sm w-20 shrink-0" />
                </li>
              ))}
            </ul>
          )}
          {source?.kind === 'code' && rows.length > 0 && (
            <div className="pt-1">
              <Button size="sm" variant="ghost" icon={<Sparkles />} onClick={sortWithAi} loading={parse.isPending} disabled={!costKnown || touched} tip="Spelling — check it with AI"
                title={touched ? 'You changed the list: the AI would start over. Put it back, or add first.' : 'The app kept your words as typed; the AI also fixes obvious typos.'}>
                {costKnown ? `Spelling · ${upTo(worst)}` : 'Spelling'}
              </Button>
            </div>
          )}
        </div>
      )}
    </ModalShell>
  )
}
