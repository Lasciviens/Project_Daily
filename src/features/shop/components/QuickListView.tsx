import { useMemo, useState } from 'react'
import { ListChecks } from 'lucide-react'
import { Rolling, Card, EmptyState, PageBoard, RowList, Skeleton } from '../../../shared/ui'
import { useTickHold } from '../../../shared/hooks/useTickHold'
import { inOldPlace } from '../hooks/useQuickList'
import { useQuickPrices } from '../hooks/useGrocery'
import { priceToday } from '../groceryModel'
import { boughtBefore, dueAgain } from '../buyAgainModel'
import { listOf, pickedUpOn, quickGroups, quickOpen, storeNames } from '../shopModel'
import { QUICK_BOARD } from '../shopBoard'
import { QuickAdd } from './quick/QuickAdd'
import { QuickRow, WishlistRow, type RowPrice } from './quick/QuickRows'
import { QuickBasketCard } from './quick/QuickBasketCard'
import { BoughtBeforeCard, PickedUpToday } from './quick/QuickExtras'
import { DueAgainCard } from './quick/DueAgainCard'
import { FindPriceSheet } from './quick/FindPriceSheet'
import type { ShopItem } from '../types'
import { useTodayStr } from '../../../shared/hooks/useToday'

/**
 * The quick list: errands and groceries by store, ticked off as you go. The
 * wishlist's errands and due deals join their store's group (ticking one
 * buys it); Buy again above the list suggests what your own ticks say is due;
 * a row matched to a product shows its picture and cheapest chain, and the
 * basket card says where the whole list is cheapest.
 */
export function QuickListView({ items, isLoading }: { items: ShopItem[]; isLoading: boolean }) {
  const today = useTodayStr()
  const open = useMemo(() => quickOpen(items), [items])
  // A row ticked a moment ago waits in its place, ticked, and only then can it be suggested again; every count is of the
  // real rows.
  const held = useTickHold()
  const placed = useMemo(() => inOldPlace(items, held), [items, held])
  const groups = useMemo(() => quickGroups(placed, today), [placed, today])
  const picked = useMemo(() => pickedUpOn(items, today), [items, today])
  const due = useMemo(() => dueAgain(placed, today), [placed, today])
  const again = useMemo(() => boughtBefore(placed, due), [placed, due])
  const storeList = useMemo(() => storeNames(items), [items])
  const [find, setFind] = useState<{ id: string; open: boolean } | null>(null)
  const findRow = find ? items.find(i => i.id === find.id) ?? null : null

  // One bulk call prices the rows and the basket, with each product's last 90 days. Rows picked up today stay in
  // it, so ticking milk off in the shop doesn't ask for a new one; a row's own sheet reads the same answer.
  const pricesQuery = useQuickPrices(items, today)
  const prices = useMemo(() => new Map((pricesQuery.data ?? []).map(p => [p.ean, p])), [pricesQuery.data])
  // Old prices stop counting by Oslo's calendar, not the phone's.
  const priceDay = priceToday()
  const rowPrice = (item: ShopItem): RowPrice | null =>
    !item.ean ? null
      : pricesQuery.isError ? { state: 'error' }
      : pricesQuery.isPending ? { state: 'loading' }
      : { state: 'ok', price: prices.get(item.ean), today: priceDay }

  const shown = groups.reduce((n, g) => n + g.items.length, 0)
  const findPrice = (id: string) => setFind({ id, open: true })

  // Buy again leads the list in the list's own box: it comes with the same read, so it takes the
  // skeleton's place instead of pushing a list that was already drawn.
  const list = isLoading ? (
    <div className="flex flex-col gap-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-11 w-full" />)}</div>
  ) : shown === 0 && picked.length === 0 ? (
    <div className="flex flex-col gap-4">
      {due.length > 0 && <DueAgainCard rows={due} />}
      <EmptyState bordered className="max-w-md" icon={<ListChecks />} title="Nothing to pick up"
        description="Add what you need — milk, batteries, a birthday card — or scan a barcode. Tick it off in the shop." />
    </div>
  ) : (
    <RowList className="@container flex flex-col gap-4">
      {due.length > 0 && <DueAgainCard key="due" rows={due} />}
      {shown === 0 && <p key="none" className="text-body text-fg-muted">Everything is picked up.</p>}
      {/* Stores A–Z read down each column (THEME W2), so a long store never leaves a hole beside it. */}
      <RowList key="stores" className="gap-4 empty:hidden @[40rem]:columns-2 @[72rem]:columns-3">
        {groups.map(store => (
          <Card key={store.key} padded={false} className="mb-4 break-inside-avoid">
            {store.title && (
              <div className="flex items-baseline gap-2 border-b border-line px-3.5 py-2">
                <h2 className="text-lead font-semibold text-fg">{store.title}</h2>
                <span className="count-badge"><Rolling>{store.items.filter(i => !held.has(i.id)).length}</Rolling></span>
              </div>
            )}
            <RowList as="ul" className="divide-y divide-line">
              {store.items.map(item => listOf(item) === 'quick'
                ? <QuickRow key={item.id} item={item} price={rowPrice(item)} onFindPrice={findPrice} />
                : <WishlistRow key={item.id} item={item} />)}
            </RowList>
          </Card>
        ))}
      </RowList>
      {picked.length > 0 && <PickedUpToday key="picked" items={picked} />}
    </RowList>
  )

  return (
    <>
      <PageBoard
        layout={QUICK_BOARD}
        stackGap="gap-4"
        sections={{
          add: <QuickAdd stores={storeList} />,
          // Nothing to compare until something is on the list.
          basket: !isLoading && open.length > 0 && (
            <QuickBasketCard rows={open} prices={prices} today={priceDay} loading={pricesQuery.isPending} error={pricesQuery.error}
              onRetry={() => void pricesQuery.refetch()} />
          ),
          // With the list, never before it: shown while it still loads, it was pushed down when the list landed.
          again: !isLoading && again.length > 0 && <BoughtBeforeCard rows={again} />,
          list,
        }}
      />
      <FindPriceSheet item={findRow} open={!!find?.open} current={findRow?.ean ? prices.get(findRow.ean) : undefined}
        onClose={() => setFind(f => f && { ...f, open: false })} />
    </>
  )
}
