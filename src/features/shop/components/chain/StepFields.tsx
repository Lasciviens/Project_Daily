import { useState } from 'react'
import { DateInput } from '../../../../shared/components/DateInput'
import { formatDate } from '../../../../shared/utils/dateFormat'
import { DecimalInput } from '../../../recipes/components/foodLogKit'
import { complete, DISPOSAL_LABEL, type Amount } from '../../ownModel'
import { LEAVE_WAYS, takesMoney, type DraftStep, type ProblemField, type StepProblem } from '../../chainDraft'
import { MoneyEditor, Toggle } from '../shopEditors'
import { money } from '../shopFormat'
import { ChoiceChips, StoreNameField } from '../shopPickers'
import type { ShopCurrency } from '../../types'

export type SetStep = (patch: Partial<DraftStep>) => void

export function Problem({ problems, field }: { problems: readonly StepProblem[]; field: ProblemField }) {
  const p = problems.find(x => x.field === field)
  return p ? <p className="mt-1 text-meta text-danger">{p.message}</p> : null
}

/**
 * An amount in another currency in NOK at its own day's rate: Norges Bank's
 * (looked up as you type) or one typed by hand — never today's rate.
 */
export function NokLine({ amount, currency, day, typed, onTyped, loading, label }: {
  amount: Amount | null
  currency: ShopCurrency
  day: string
  typed: number | null
  onTyped: (rate: number | null) => void
  loading: boolean
  label: string
}) {
  const [typing, setTyping] = useState(typed != null)
  if (currency === 'NOK' || !amount || amount.missing) return null
  return (
    <div className="mt-1 flex flex-col gap-1 text-meta text-fg-muted">
      <p className="tabular-nums">
        {complete(amount)
          ? <>= {money(amount.nok)} <span className="text-fg-muted">· {typed != null ? 'your rate' : `Norges Bank's rate of ${formatDate(day)}`}</span></>
          : !day ? 'In NOK once the day is set'
          : loading ? 'Looking up Norges Bank\'s rate of that day…'
          : 'NOK rate missing — Norges Bank\'s rate for that day hasn\'t come in'}
        {!typing && (
          <button type="button" onClick={() => setTyping(true)} className="ml-2 inline-flex items-center font-semibold text-accent-600 hover:underline [@media(pointer:coarse)]:min-h-[44px]">
            Type rate
          </button>
        )}
      </p>
      {typing && (
        <label className="flex flex-wrap items-center gap-2">
          <span>1 {currency} =</span>
          <DecimalInput value={typed} onValue={onTyped} placeholder="Norges Bank's" aria-label={`${label}: NOK per ${currency}`} className="input w-[8rem] tabular-nums" />
          <span>NOK</span>
        </label>
      )}
    </div>
  )
}

/** The purchase: what was paid and when (the next thing is often bought the day the last one sold). */
export function StepBuy({ s, set, paid, problems, sameDay, today, loading }: {
  s: DraftStep
  set: SetStep
  paid: Amount | null
  problems: readonly StepProblem[]
  /** The day the thing before it left — offered as this one's purchase day. */
  sameDay: string | null
  today: string
  loading: boolean
}) {
  return (
    <div className="grid grid-cols-1 gap-3 @[30rem]:grid-cols-2">
      <div>
        <span className="field-label">Paid</span>
        <MoneyEditor label="Paid" amount={s.price} currency={s.currency} onAmount={price => set({ price })} onCurrency={currency => set({ currency })} />
        <NokLine amount={paid} currency={s.currency} day={s.boughtOn} typed={s.rate} onTyped={rate => set({ rate })} loading={loading} label="Paid" />
      </div>
      <div>
        <span className="field-label">Bought on</span>
        <div className="flex flex-wrap items-center gap-2">
          <DateInput optional value={s.boughtOn} onChange={boughtOn => set({ boughtOn })} max={today} aria-label="Bought on" className="input w-[10rem] tabular-nums" />
          {sameDay && sameDay !== s.boughtOn && (
            <button type="button" onClick={() => set({ boughtOn: sameDay })} className="chip tabular-nums hover:bg-surface-hover" title="Sale day · — the day it sold">
              Sale day · {formatDate(sameDay)}
            </button>
          )}
        </div>
        <Problem problems={problems} field="boughtOn" />
      </div>
    </div>
  )
}

const LEAVE_OPTIONS = LEAVE_WAYS.map(h => ({ value: h, label: DISPOSAL_LABEL[h] }))
/** Where a thing went when it was sold or traded in: a marketplace, a refurbisher or a shop. */
const WENT_TO = ['marketplace', 'refurbisher', 'shop'] as const

/** How it left (sold, traded in, given away…), or — still yours — what it could sell for. */
export function StepLeave({ s, set, got, problems, today, loading }: {
  s: DraftStep
  set: SetStep
  got: Amount | null
  problems: readonly StepProblem[]
  today: string
  loading: boolean
}) {
  const gotCurrency = s.gotCurrency ?? s.currency
  const toLabel = s.disposal === 'given' ? 'Given to' : s.disposal === 'traded_in' ? 'Traded in at' : s.disposal === 'sold' ? 'Sold to' : 'To'
  return (
    <div className="flex flex-col gap-2">
      <Toggle checked={s.left} onChange={left => set({ left })}>It left me — sold, traded in, given away…</Toggle>
      {s.left ? (
        <div className="flex flex-col gap-3 rounded-row border border-line bg-surface-2 p-3">
          <ChoiceChips label="How it left" value={s.disposal} options={LEAVE_OPTIONS} onChange={disposal => set({ disposal })} />
          <div className="grid grid-cols-1 gap-3 @[30rem]:grid-cols-2">
            <div>
              <span className="field-label">On</span>
              <DateInput optional value={s.leftOn} onChange={leftOn => set({ leftOn })} min={s.boughtOn || undefined} max={today} aria-label="Left on" className="input w-[10rem] tabular-nums" />
              <Problem problems={problems} field="leftOn" />
            </div>
            <div>
              <span className="field-label">{toLabel} <span className="font-normal text-fg-muted">(optional)</span></span>
              {s.disposal === 'sold' || s.disposal === 'traded_in'
                ? <StoreNameField label={toLabel} kinds={WENT_TO} value={s.soldTo} onChange={soldTo => set({ soldTo })} className="max-w-md" />
                : <input value={s.soldTo} onChange={e => set({ soldTo: e.target.value })} aria-label={toLabel} placeholder={s.disposal === 'given' ? 'A friend…' : 'FINN, a friend…'} className="input max-w-md" />}
            </div>
          </div>
          {takesMoney(s.disposal) && (
            <div>
              <span className="field-label">Got</span>
              <MoneyEditor label="Got" amount={s.got} currency={gotCurrency} onAmount={v => set({ got: v })} onCurrency={c => set({ gotCurrency: c })} />
              <NokLine amount={got} currency={gotCurrency} day={s.leftOn} typed={s.gotRate} onTyped={gotRate => set({ gotRate })} loading={loading} label="Got" />
              {s.got == null && <p className="mt-1 text-meta text-fg-muted">Without an amount the result stays Unknown.</p>}
            </div>
          )}
        </div>
      ) : (
        <div>
          <span className="field-label">Could sell for <span className="font-normal normal-case tracking-normal text-fg-muted">(optional — shows what the whole chain would come to)</span></span>
          <MoneyEditor label="Could sell for" amount={s.valueNow} currency={s.valueCurrency ?? s.currency} onAmount={valueNow => set({ valueNow })} onCurrency={valueCurrency => set({ valueCurrency })} />
        </div>
      )}
    </div>
  )
}
