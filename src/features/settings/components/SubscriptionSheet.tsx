import { useState } from 'react'
import { ModalShell, useDirty, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { Button, FormFooter, SwitchLine } from '../../../shared/ui'
import { DateInput } from '../../../shared/components/DateInput'
import { useDeleteSubscription, useSaveSubscription } from '../hooks/useSubscriptions'
import {
  BILLING_CYCLES, KNOWN_SERVICES, formatDay, nextRenewalDay, normalizeCurrency, priceFromText, serviceKey, SUBSCRIPTION_CURRENCIES,
  type BillingCycle, type Requirement, type ServiceSubscription, type SubscriptionInput,
} from '../subscriptionRules'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { Select } from '../../../shared/components/Select'
import { SegmentedControl } from '../../../shared/components/SegmentedControl'

const CYCLE_LABEL: Record<BillingCycle, string> = { monthly: 'Monthly', yearly: 'Yearly', weekly: 'Weekly', once: 'One-off', free: 'Free' }

function initialInput(sub: ServiceSubscription | null, service?: string): SubscriptionInput {
  if (sub) {
    const { service: s, name, account, plan, price, currency, billing_cycle, renews_on, requirement, notes, active } = sub
    // Folded (try → TRY, TL → TRY) so an existing row lands on its dropdown option.
    return { service: s, name, account, plan, price, currency: normalizeCurrency(currency), billing_cycle, renews_on, requirement, notes, active }
  }
  return {
    service: service ?? '', name: null, account: null, plan: null, price: null, currency: 'NOK',
    billing_cycle: 'monthly', renews_on: null, requirement: 'info', notes: null, active: true,
  }
}

const blank = (v: string) => (v.trim() === '' ? null : v.trim())

/** Add or edit one subscription. `sub` edits; `service` prefills a new one. */
export function SubscriptionSheet({ open, sub, service, onClose }: {
  open: boolean; sub: ServiceSubscription | null; service?: string; onClose: () => void
}) {
  const save = useSaveSubscription()
  const remove = useDeleteSubscription()
  const [form, setForm] = useState<SubscriptionInput>(() => initialInput(sub, service))
  const [priceText, setPriceText] = useState(sub?.price != null ? String(sub.price) : '')
  const set = <K extends keyof SubscriptionInput>(k: K, v: SubscriptionInput[K]) => setForm(f => ({ ...f, [k]: v }))
  const price = priceFromText(priceText)
  const priceBad = price === undefined
  const noService = form.service.trim() === ''
  // A row saved earlier in another currency keeps its own option, so opening
  // and saving it never changes the currency behind the user's back.
  const currencyOptions: string[] = (SUBSCRIPTION_CURRENCIES as readonly string[]).includes(form.currency)
    ? [...SUBSCRIPTION_CURRENCIES] : [...SUBSCRIPTION_CURRENCIES, form.currency]
  // The stored day stays as typed; its notice counts to the next one the cycle gives (254).
  const today = useTodayStr()
  const next = form.active ? nextRenewalDay(form.renews_on, form.billing_cycle, today) : null
  const busy = save.isPending || remove.busy
  const dirty = useDirty([form, priceText])
  const close = useGuardedClose(dirty && !busy, onClose)
  const problem = useFormProblem(noService ? 'Give it a name' : priceBad ? 'Not a price — write it like 1\u00a0299,00' : null)

  async function submit() {
    if (busy) return
    if (sub && !dirty) { onClose(); return }
    if (!problem.check() || price === undefined) return
    const input: SubscriptionInput = {
      ...form,
      // A known service by its key; the owner's own name as typed.
      service: KNOWN_SERVICES.some(k => k.key === serviceKey(form.service)) ? serviceKey(form.service) : form.service.trim(),
      price,
      currency: normalizeCurrency(form.currency),
      name: blank(form.name ?? ''), account: blank(form.account ?? ''), plan: blank(form.plan ?? ''), notes: blank(form.notes ?? ''),
      renews_on: form.renews_on || null,
    }
    try { await save.mutateAsync({ id: sub?.id, input }) } catch { return }
    onClose()
  }

  async function handleDelete() {
    if (!sub) return
    const result = await remove.run([sub.id], { title: sub.name ? `Delete “${sub.name}”?` : 'Delete this subscription?', done: 'Subscription deleted' })
    if (result === 'deleted' || result === 'gone') onClose()
  }

  return (
    <ModalShell
      open={open}
      onClose={close}
      onSubmit={() => { void submit() }}
      size="sm"
      dismissible={!busy}
      title={sub ? 'Edit subscription' : 'New subscription'}
      footer={
        <FormFooter onCancel={close} busy={busy} problem={problem.shown} onDelete={sub ? () => { void handleDelete() } : undefined} deleteLabel="Delete subscription">
          <Button variant="primary" loading={save.isPending} onClick={() => { void submit() }}>{sub ? 'Save' : 'Add'}</Button>
        </FormFooter>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="field-label">Service</span>
          <input list="subscription-services" value={form.service} onChange={e => set('service', e.target.value)} className="input w-full" placeholder="e.g. hevy, netflix" autoFocus={!sub} data-autofocus={!sub || undefined} aria-invalid={!!problem.shown && noService} />
          <datalist id="subscription-services">
            {KNOWN_SERVICES.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
          </datalist>
        </label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="field-label">Plan</span>
            <input value={form.plan ?? ''} onChange={e => set('plan', e.target.value)} className="input w-full" placeholder="e.g. Pro" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="field-label">Account</span>
            <input value={form.account ?? ''} onChange={e => set('account', e.target.value)} className="input w-full" placeholder="username or email" />
          </label>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
          <label className="flex flex-col gap-1">
            <span className="field-label">Price</span>
            <input inputMode="decimal" value={priceText} onChange={e => setPriceText(e.target.value.replace(/[^0-9.,]/g, ''))} className="input w-full" placeholder="0"
              aria-invalid={!!problem.shown && priceBad} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="field-label">Currency</span>
            <Select value={form.currency} onChange={e => set('currency', e.target.value)} className="select w-full min-h-[44px]">
              {currencyOptions.map(c => <option key={c} value={c}>{c}</option>)}
            </Select>
          </label>
        </div>
        <div>
          <p className="field-label">Billing</p>
          <SegmentedControl fullWidth fit size="sm" label="Billing" value={form.billing_cycle} onChange={v => set('billing_cycle', v)}
            options={BILLING_CYCLES.map(c => ({ value: c, label: CYCLE_LABEL[c] }))} />
        </div>
        <div>
          <span className="field-label">Renews on</span>
          <DateInput optional value={form.renews_on ?? ''} onChange={v => set('renews_on', v || null)} aria-label="Renews on" className="input w-[10rem] tabular-nums" />
          {next && next !== form.renews_on && <p className="mt-1 text-meta tabular-nums text-fg-muted">Next one {formatDay(next)}</p>}
        </div>
        <div>
          <p className="field-label">Does the integration need it?</p>
          <SegmentedControl<Requirement> fit size="sm" label="Does the integration need it?" value={form.requirement} onChange={v => set('requirement', v)}
            options={[{ value: 'required', label: 'Required', tip: 'Required for the integration' }, { value: 'info', label: 'Info only' }]} />
        </div>
        <label className="flex flex-col gap-1">
          <span className="field-label">Notes</span>
          <textarea value={form.notes ?? ''} onChange={e => set('notes', e.target.value)} rows={2} className="input w-full py-2" />
        </label>
        <SwitchLine on={form.active} onChange={on => set('active', on)} label="Active" />
      </div>
    </ModalShell>
  )
}
