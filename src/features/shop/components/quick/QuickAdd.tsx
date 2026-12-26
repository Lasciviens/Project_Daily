import { Suspense, useCallback, useId, useRef, useState } from 'react'
import { ScanBarcode, Sparkles } from 'lucide-react'
import { Card, IconButton, SwitchLine, Spinner } from '../../../../shared/ui'
import { AddLine } from '../../../../shared/components/AddLine'
import { toast } from '../../../../app/store'
import { BarcodeScanner } from '../../../recipes/components/BarcodeScanner'
import { useKeptWrite } from '../../../../shared/outbox'
import { qk } from '../../../../shared/query'
import { useScanAdd } from '../../hooks/useShop'
import { keptQuickAdd } from '../../keptShopWrites'
import { scanEan, scanMatch } from '../../groceryModel'
import { quickAddInput } from '../../shopModel'
import { useScanLookup } from '../../hooks/useGrocery'
import { useAddBatchToQuickList } from '../../hooks/useQuickBatch'
import { quickListSplit, quickReviewInputs, quickReviewRows } from '../../quickParseRules'
import { lazyPart } from '../../../../shared/utils/lazyPage'

// ✨ Sort out is its own chunk, loaded when it is first opened: the quick list's first download never carries it.
const QuickAiSheet = lazyPart('shop-quick-ai', () => import('./QuickAiSheet').then(m => m.QuickAiSheet))

/**
 * Always visible; only the item clears after Add, so a run of things for one
 * store goes in quickly ("Tape" is three taps). A scanned barcode adds its
 * product with its EAN, so it is priced at once, and its toast names it with
 * Undo. "No rush" is a quiet extra
 * that resets after each add — it is the exception, not the store's mode.
 */
export function QuickAdd({ stores }: { stores: readonly string[] }) {
  const id = useId()
  // Never lost (shared/outbox): typed without a connection it stands in the list and is stored later.
  const { mutate: addRow, isPending } = useKeptWrite(keptQuickAdd, { root: qk.shop.items(), waiting: v => `${v.title.trim()} added` })
  const batch = useAddBatchToQuickList()
  const lookUp = useScanLookup()
  const { add: addScanned } = useScanAdd()
  const [title, setTitle] = useState('')
  const [store, setStore] = useState('')
  const [noRush, setNoRush] = useState(false)
  const [scanOpen, setScanOpen] = useState(false)
  const [sortOpen, setSortOpen] = useState(false)
  const [looking, setLooking] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  function submit() {
    // "milk, bread, eggs" that code splits cleanly is three rows: the batch add (duplicates skipped and named, one Undo). No AI, no sheet; anything else is one row, as ever.
    const split = quickListSplit(title)
    if (split && navigator.onLine === false) {
      // The batch asks the database what is on the list already: without a connection each is a row of its own, kept like any other.
      for (const i of quickReviewInputs(quickReviewRows(split), store, noRush)) addRow({ title: i.title, store: i.platform ?? '', noRush })
      setTitle(''); setNoRush(false); input.current?.focus()
      return
    }
    if (split) {
      batch.mutate({ inputs: quickReviewInputs(quickReviewRows(split), store, noRush), what: 'from your text' }, {
        onSuccess: () => { setTitle(''); setNoRush(false); input.current?.focus() },
      })
      return
    }
    addRow({ title, store, noRush }, {
      onSuccess: () => { setTitle(''); setNoRush(false); input.current?.focus() },
    })
  }

  // Stable while the camera runs: BarcodeScanner restarts it whenever this changes.
  const onDetected = useCallback((code: string) => {
    setScanOpen(false)
    // Only an EAN (8–14 digits) is looked up; anything else never reaches Kassalapp.
    if (!scanEan(code)) { toast.warning('That isn’t a product barcode (EAN) — try the barcode on the pack'); return }
    setLooking(true)
    lookUp(code)
      .then(found => {
        // The answer must carry the scanned EAN (leading zeros aside), never just any product.
        const hit = scanMatch(found ? [found] : [], code)
        if (!hit) { toast.warning(`No product found for barcode ${code}`); return }
        // Named in its toast, with Undo: a scan adds a row the owner didn't type.
        return addScanned(`scan:${hit.ean}`, quickAddInput({ title: hit.name, store, noRush, ean: hit.ean, image: hit.image }))
          .then(added => { if (added) setNoRush(false) })
      })
      .catch((e: Error) => toast.error(e.message || `Couldn't look up barcode ${code}`))
      .finally(() => setLooking(false))
  }, [lookUp, addScanned, store, noRush])

  return (
    <Card>
      <p className="field-label">Add to the quick list</p>
      <AddLine className="max-w-md" inputRef={input} value={title} onChange={setTitle} onAdd={submit} busy={isPending || batch.isPending}
        label="Add to the quick list" placeholder="Milk, batteries…"
        extras={<>
          <IconButton bordered label="Scan a barcode" onClick={() => setScanOpen(true)} disabled={looking} aria-busy={looking || undefined}>
            {looking
              ? <Spinner />
              : <ScanBarcode aria-hidden />}
          </IconButton>
          <IconButton bordered label="Sort out a list with AI" onClick={() => setSortOpen(true)}>
            <Sparkles aria-hidden />
          </IconButton>
        </>}>
        <div className="flex items-center gap-2">
          <input list={`${id}-stores`} value={store} onChange={e => setStore(e.target.value)} aria-label="Store (optional)"
            placeholder="Store (optional)" title="Kept for the next item, so a run for one shop goes in quickly" className="input min-w-0 flex-1" />
          <SwitchLine dense on={noRush} onChange={setNoRush} label="No rush" tip="Sorted last in its store and left off Daily" className="shrink-0 !min-h-[44px]" />
        </div>
        <datalist id={`${id}-stores`}>{stores.map(s => <option key={s} value={s} />)}</datalist>
      </AddLine>
      {sortOpen && (
        <Suspense fallback={null}>
          <QuickAiSheet open initialText={title} store={store} noRush={noRush} onAdded={() => { setTitle(''); setNoRush(false) }} onClose={() => setSortOpen(false)} />
        </Suspense>
      )}
      <BarcodeScanner open={scanOpen} onClose={() => setScanOpen(false)} onDetected={onDetected} />
    </Card>
  )
}
