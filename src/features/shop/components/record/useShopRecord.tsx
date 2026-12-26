import type { RecordFact } from '../../shopSuggestions'
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { Ban, CalendarCheck, CalendarClock, CalendarPlus, Check, HandCoins, ListPlus, ListX, Plus, ShieldAlert, Sparkles, TriangleAlert, Undo2 } from 'lucide-react'
import { useEntityModal, useFormProblem, useGuardedClose } from '../../../../shared/modals'
import type { Tone } from '../../../../shared/ui'
import { toast } from '../../../../app/store'
import { useBuyNow, useDeleteShopItems, useShopCategories, useShopItems, useUpdateShopItem } from '../../hooks/useShop'
import { useFillRatesNow, useShopLinks, useShopMoney, useUndoSale } from '../../hooks/useShopMoney'
import { useQuietCheck, useWatchMap } from '../../hooks/useShopPrices'
import { useSaveCategory } from './useSaveCategory'
import { categoryPath, listOf } from '../../shopModel'
import { useOpenPlan, usePlanThis } from '../../../items/usePlanThis'
import type { ShopPlanPurpose } from '../../../items/planThis'
import { DISPOSAL_LABEL, isPossession } from '../../ownModel'
import { formatDate } from '../../../../shared/utils/dateFormat'
import { chainFor } from '../../chainModel'
import { recordState } from './recordState'
import { useUnsavedRows } from '../../../../shared/modals/unsavedRows'
import { factProblem, patchOf, useRecordDraft, type RecordDraftApi } from './useRecordDraft'
import type { ShopDisposal, ShopItem } from '../../types'
import { useTodayStr } from '../../../../shared/hooks/useToday'

/** One of the record's actions; `more` ones sit behind ⋯ where the record is narrow (a phone). */
export interface RecordAction {
  key: string
  /** The button's own words: 1–2 words, or none for an icon (owner, 24.11.2026: short buttons). */
  label: string
  icon: ReactNode; onClick: () => void; primary?: boolean; ghost?: boolean; more?: boolean
  /** An icon button: the tip (or the label) is its accessible name and its title. */
  iconOnly?: boolean
  /** The full description: its accessible name, a hover's title, a long press's bubble on touch, and its line behind ⋯. */
  tip?: string
}

/** What Undo takes back, in words, for the confirm. */
const UNDO_WORD: Record<ShopDisposal, string> = {
  sold: 'the sale', traded_in: 'the trade-in', given: 'giving it away', returned: 'the return', broken: 'what happened to it', lost: 'what happened to it', other: 'what happened to it',
}

export const STATE_PILL: Record<string, { label: string; tone: Tone }> = {
  buy: { label: 'To buy', tone: 'info' }, general: { label: 'A wish · any model', tone: 'info' }, mine: { label: 'Mine', tone: 'success' },
  gone: { label: 'Sold or gone', tone: 'neutral' }, returned: { label: 'Returned', tone: 'neutral' }, dropped: { label: 'Not any more', tone: 'neutral' },
  fulfilled: { label: 'Fulfilled', tone: 'success' }, notKept: { label: 'Not mine to keep', tone: 'neutral' },
}

/**
 * A record's state and behaviour, the popup's: the live row's neighbours (its chain,
 * accessories, models, the things it can belong to), the draft of its facts
 * (Save only when something changed; closing with changes asks first), and
 * its one row of actions.
 */
export function useShopRecord(item: ShopItem, openFact: RecordFact | undefined, onClose: () => void, openSection?: 'money' | 'purchase') {
  const modal = useEntityModal()
  const planThis = usePlanThis()
  const openPlan = useOpenPlan('shop_item', item.id).data
  const today = useTodayStr()
  const { data: items = [] } = useShopItems()
  const { data: categories = [] } = useShopCategories()
  const { ctx, costs } = useShopMoney()
  const { data: links = [] } = useShopLinks()
  const watches = useWatchMap()
  const update = useUpdateShopItem()
  const saveCategory = useSaveCategory()
  const check = useQuietCheck()
  const remove = useDeleteShopItems()
  const undoSale = useUndoSale()
  const fillNow = useFillRatesNow()
  // Bought on a wish opens the record's own Purchase editor in place (owner, 24.11.2026: one screen — never a second popup on
  // top); the Just bought popup is only for the ways in that have no record open (a tile, Needs a look, Daily).
  const [purchaseEditing, setPurchaseEditing] = useState(openSection === 'purchase')
  // The in-place Purchase editor's unsaved edits: closing asks about them too.
  const [purchaseDirty, setPurchaseDirty] = useState(false)
  const buy = useBuyNow(() => setPurchaseEditing(true), { thenDetails: true })
  // A model bought from this general wish: its own record takes this one's place, its Purchase open (never a popup on top).
  const buyModelNow = useBuyNow(id => { onClose(); modal.open({ kind: 'shop-item', id, section: 'purchase' }) }, { thenDetails: true })
  const draft = useRecordDraft(item, openFact ?? null)
  // A cost, an ad, a quote, a price or a link typed in the record and not added yet.
  const rows = useUnsavedRows()
  const missing = factProblem({ ...item, ...draft.draft }, item)
  const problem = useFormProblem(missing?.words ?? null)
  const d: RecordDraftApi = { ...draft, wrong: problem.shown ? missing?.fact ?? null : null }
  const state = recordState(item)
  const owned = state === 'mine' || state === 'gone'
  const chain = useMemo(() => (owned || (state === 'other' && item.status === 'bought') ? chainFor(item.id, items, links, ctx) : null), [owned, state, item, items, links, ctx])
  const accessories = useMemo(() => items.filter(i => i.accessory_of === item.id), [items, item.id])
  const models = useMemo(() => (state === 'general' ? items.filter(i => i.option_for === item.id) : []), [state, items, item.id])
  // It can move under another thing unless it has accessories or money links of its own (one level; a link never starts at an accessory).
  const parents = useMemo(() => (owned && item.kind !== 'general' && !accessories.length && !links.some(l => l.from_id === item.id || l.to_id === item.id)
    ? items.filter(c => isPossession(c) && !c.accessory_of && c.id !== item.id).sort((a, b) => a.title.localeCompare(b.title))
    : undefined), [owned, item, accessories.length, links, items])
  const parent = item.accessory_of ? items.find(i => i.id === item.accessory_of) ?? null : item.option_for ? items.find(i => i.id === item.option_for) ?? null : null
  const pillKey = item.status === 'dropped' ? 'dropped' : item.status === 'fulfilled' ? 'fulfilled' : item.disposal === 'returned' ? 'returned' : item.status === 'bought' && item.kept === false ? 'notKept' : state
  // A thing that left wears its disposal word as a ribbon on its picture instead (owner, 23.11.2026: the pill blocked the title).
  const pill = item.disposal ? null : STATE_PILL[pillKey] ?? STATE_PILL.buy
  const path = categoryPath(item.category_id, categories)
  const subtitle = [path.topId ? [path.topName, path.subName].filter(Boolean).join(' › ') : null, item.disposal ? DISPOSAL_LABEL[item.disposal] : null].filter(Boolean).join(' · ') || undefined

  /** The parts of the body that hear of the record's own Save (the saved row): OpenAutofill's 📷✨ learning report. */
  const [afterSave, setAfterSave] = useState<((row: ShopItem) => void) | null>(null)
  /** Listens to the record's own Save; answers the function that stops listening. */
  const onSaved = useCallback((fn: (row: ShopItem) => void) => { setAfterSave(() => fn); return () => setAfterSave(null) }, [])
  async function save(): Promise<boolean> {
    if (!d.dirty) return true
    // A missing name, a new category's name, a link that is none: said in the footer, that fact opened.
    if (!problem.check()) { if (missing) d.setEditing(missing.fact); return false }
    const patch = patchOf(item, d.draft)
    let saved: ShopItem
    try {
      // A suggested or new category picked in the record is made now, with the save.
      if (patch.category_id !== undefined) patch.category_id = await saveCategory.resolve(patch.category_id, d.draft, categories)
      saved = await update.mutateAsync({ id: item.id, patch, quiet: true })
    } catch { return false }
    // What a part of the body learns from this Save (📷✨ reports what was kept): only the record's own Save, never another write.
    afterSave?.(saved)
    // A changed link is checked once, like a new wish's (the check reuses the last hour's read).
    if (patch.url && listOf(item) !== 'quick') check([item.id])
    toast.success(`${saved.title} saved`)
    d.discard()
    if ('currency' in patch || 'bought_at' in patch || 'fx_nok' in patch || 'sale_currency' in patch || 'disposed_on' in patch || 'price' in patch) fillNow()
    return true
  }
  const then = (fn: () => void) => async () => { if (await save()) fn() }

  /** The footer's Save: closes, unless something typed in another part of the record would go with it. */
  async function saveAndClose() { if (await save() && !rows.unsaved) onClose() }
  /** × and Back: asks first when something is not saved. */
  const close = useGuardedClose(d.dirty || purchaseDirty || rows.unsaved, onClose)
  /** The footer's Discard: the facts go back, the record stays. */
  const discard = useGuardedClose(d.dirty, d.discard)

  async function del() {
    const r = await remove.run(item)
    if (r === 'deleted' || r === 'gone') onClose()
  }

  // THE Plan helper (usePlanThis): the thing's open plan, or a new one linked to it — to buy it, or a date of a thing
  // you own (return by, complain by). While it has an open plan, one chip "Planned 28.11.2026" opens it instead.
  const plan = (purpose: ShopPlanPurpose = 'buy', due?: string | null) => {
    void planThis({ kind: 'shop_item', id: item.id, title: item.title, plannedDate: item.planned_date, notes: item.notes, purpose, due })
  }
  const planned: RecordAction | null = openPlan
    ? { key: 'planned', label: openPlan.day ? `Planned ${formatDate(openPlan.day)}` : 'Planned', tip: `Planned${openPlan.day ? ` ${formatDate(openPlan.day)}` : ''} — open “${openPlan.title}”`, icon: <CalendarCheck />,
        onClick: () => modal.open({ kind: 'task', id: openPlan.taskId }) }
    : null

  // One row of actions. Where the record is narrow it keeps one line: the first ones as buttons, the rest behind ⋯.
  const actions: RecordAction[] = []
  if (state === 'buy') {
    actions.push({ key: 'bought', label: 'Bought', tip: 'Bought — fill in how and where', icon: <Check />, primary: true, onClick: then(() => buy(item)) })
    actions.push(planned ?? { key: 'plan', label: 'Plan', tip: 'Plan it — a task in the calendar', icon: <CalendarPlus />, onClick: then(() => plan()) })
    if (!item.option_for && !item.accessory_of) {
      actions.push({ key: 'errand', label: 'Errand', tip: item.errand ? 'Errand — off the errand list' : 'Errand — on the next one', icon: item.errand ? <ListX /> : <ListPlus />, iconOnly: true, ghost: true, more: true,
        onClick: then(() => update.mutate({ id: item.id, patch: { errand: !item.errand }, quiet: true })) })
    }
    actions.push({ key: 'drop', label: 'Drop', tip: item.option_for ? 'Drop — not chosen' : 'Drop — not any more', icon: <Ban />, iconOnly: true, ghost: true, more: true, onClick: then(() => update.mutate({ id: item.id, patch: { status: 'dropped' } })) })
  }
  if (state === 'general' && item.status === 'wishlist') {
    actions.push({ key: 'model', label: 'Model', tip: 'Model — add one', icon: <Plus />, primary: true, onClick: () => modal.open({ kind: 'shop-model', wishId: item.id }) })
    actions.push({ key: 'drop', label: 'Drop', tip: 'Drop — not any more', icon: <Ban />, iconOnly: true, ghost: true, more: true, onClick: then(() => update.mutate({ id: item.id, patch: { status: 'dropped' } })) })
  }
  if (state === 'mine') {
    actions.push({ key: 'sell', label: 'Sell', tip: 'Sell or give away', icon: <HandCoins />, primary: true, onClick: then(() => modal.open({ kind: 'shop-sell', id: item.id })) })
    if (!item.accessory_of) actions.push({ key: 'acc', label: 'Accessory', tip: 'Accessory — add one', icon: <Plus />, onClick: () => modal.open({ kind: 'shop-accessory', itemId: item.id }) })
    // A date of a thing you own, planned (owner, 26.11.2026): return by, complain by — while that day is still ahead.
    if (planned) actions.push({ ...planned, more: true })
    else {
      if (item.return_by && item.return_by >= today) {
        actions.push({ key: 'returnBy', label: 'Return by', tip: `Return by ${formatDate(item.return_by)} — plan it`, icon: <CalendarClock />, more: true, onClick: then(() => plan('return', item.return_by)) })
      }
      if (item.warranty_until && item.warranty_until >= today) {
        actions.push({ key: 'complainBy', label: 'Complain by', tip: `Complain by ${formatDate(item.warranty_until)} — plan it`, icon: <ShieldAlert />, more: true, onClick: then(() => plan('complain', item.warranty_until)) })
      }
    }
    actions.push({ key: 'wrong', label: 'Problem', tip: 'Problem — something\'s wrong: complain or claim money back', icon: <TriangleAlert />, iconOnly: true, ghost: true, more: true, onClick: then(() => modal.open({ kind: 'shop-complaint', id: item.id })) })
  }
  if (state !== 'general') actions.push({ key: 'tidy', label: 'Tidy', tip: 'Tidy up info with AI — name, brand, model, category', icon: <Sparkles />, iconOnly: true, ghost: true, more: true, onClick: () => modal.open({ kind: 'shop-tidy', ids: [item.id] }) })
  if (state === 'gone' || item.disposal === 'returned') {
    // Asks first (owner, 23.11.2026): an icon is easy to hit by mistake, and the sale's money goes with it.
    const what = item.disposal ? UNDO_WORD[item.disposal] : 'this'
    actions.push({ key: 'undo', label: 'Undo', tip: 'Undo — still mine', icon: <Undo2 />, iconOnly: true, onClick: () => {
      void modal.confirm({
        title: 'Still yours?',
        message: `This takes back ${what}${item.disposed_on ? ` on ${formatDate(item.disposed_on)}` : ''}.`,
        confirmLabel: 'Yes, still mine',
      }).then(ok => { if (ok) undoSale.mutate(item.id) })
    } })
  }
  if (item.status === 'dropped') actions.push({ key: 'back', label: 'Put back', tip: 'Put back on the wishlist', icon: <Undo2 />, onClick: () => update.mutate({ id: item.id, patch: { status: 'wishlist' } }) })

  return {
    item, today, items, categories, ctx, costs, links, watches, d, state, owned, chain, accessories, models, parents, parent,
    pill, subtitle, actions, save, saveAndClose, discard, problem: problem.shown, hold: rows.hold, onSaved, close, del, saving: update.isPending, buy: () => buy(item),
    purchaseEditing, setPurchaseEditing, purchaseDirty, setPurchaseDirty,
    /**
     * A model of this general wish bought, the record's own way (critic, 24.11.2026): the wish's draft is saved first, as Bought
     * does — a failed save stops it, so no edit is lost — then the model's record takes this one's place with its Purchase open.
     */
    buyModel: (model: ShopItem) => { void then(() => buyModelNow(model))() },
  }
}

export type ShopRecordModel = ReturnType<typeof useShopRecord>
