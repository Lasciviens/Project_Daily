import { useState } from 'react'
import { ChevronDown, RotateCcw } from 'lucide-react'
import { Rolling, Card, CardHeader, RowList, Tick, Truncate, cx } from '../../../../shared/ui'
import { useTickHold } from '../../../../shared/hooks/useTickHold'
import { useAddAgain, useUpdateShopItem } from '../../hooks/useShop'
import { buyAgainInput, type BuyAgain } from '../../shopModel'
import type { ShopItem } from '../../types'

/**
 * Things bought from this list before that no rhythm says are due (those are
 * Buy again, above the list) — one tap adds a fresh row with Undo (the old
 * ones stay as the record of earlier purchases, which is what ×N counts). The
 * new row keeps the product it was matched to, so its price comes back too.
 */
export function BoughtBeforeCard({ rows }: { rows: readonly BuyAgain[] }) {
  const { add, isSaving } = useAddAgain()
  return (
    <Card>
      <CardHeader title="Bought before" />
      <RowList className="flex flex-wrap content-start gap-1.5">
        {rows.map(r => (
          <button key={r.row.id} type="button" onClick={() => add(r.row.id, buyAgainInput(r))} aria-busy={isSaving(r.row.id) || undefined}
            title={`Put ${r.title} back on the quick list`}
            className="chip max-w-full gap-1 hover:bg-surface-hover">
            <RotateCcw aria-hidden className="h-3 w-3 shrink-0 text-fg-faint" />
            <Truncate as="span" className="min-w-0">{r.title}</Truncate>
            {r.count > 1 && <span className="shrink-0 text-fg-muted tabular-nums">×{r.count}</span>}
          </button>
        ))}
      </RowList>
    </Card>
  )
}

/** Ticked off today — kept in sight so a mis-tap is one tap to undo. It counts a tick at once; its row joins once it left the list. */
export function PickedUpToday({ items }: { items: readonly ShopItem[] }) {
  const update = useUpdateShopItem()
  const [open, setOpen] = useState(false)
  const held = useTickHold()
  return (
    <section className="max-w-2xl">
      <button title="Picked up today" type="button" aria-expanded={open} onClick={() => setOpen(o => !o)}
        className="flex min-h-[44px] items-center gap-1.5 text-body font-semibold text-fg-muted transition-colors hover:text-fg-2">
        <ChevronDown aria-hidden className={cx('h-4 w-4 transition-transform', open && 'rotate-180')} />
        Picked up <span className="count-badge"><Rolling>{items.length}</Rolling></span>
      </button>
      {open && (
        <RowList as="ul" className="mt-1 divide-y divide-line rounded-card border border-line bg-surface empty:hidden">
          {items.filter(i => !held.has(i.id)).map(item => (
            <li key={item.id} className="flex items-center gap-1 pr-1">
              <Tick shape="box" checked onToggle={() => update.mutate({ id: item.id, patch: { status: 'wishlist' }, quiet: true })}
                label={`Not picked up: ${item.title}`} title="Not picked up after all" />
              <Truncate as="span" className="min-w-0 flex-1 text-body text-fg-muted line-through">{item.title}</Truncate>
            </li>
          ))}
        </RowList>
      )}
    </section>
  )
}
