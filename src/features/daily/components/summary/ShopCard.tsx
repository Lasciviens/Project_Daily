import { ShoppingCart } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Cell, Fig } from './cellKit'
import { HeadingLink } from '../../../../shared/components/HeadingLink'
import { RowList, Struck, Tick, Truncate, cx } from '../../../../shared/ui'
import { useTickHold } from '../../../../shared/hooks/useTickHold'
import { useEntityModal } from '../../../../shared/modals'
import { useQuickToPickUp, useShopTick } from '../../../shop/hooks/useQuickList'
import type { ShopQuickRow } from '../../../shop/api/shopApi'
import { REGION_FLAG } from '../../../shop/shopMeta'
import { LOOK } from '../../../../shared/look'

/** How many quick-list rows the cell lists before "+N more". */
const SHOWN = 6

// Only what you put on the quick list to pick up next time (owner, 16.10.2026:
// "this should only show something I have added as buy next time"; answer
// 18.10.2026: "Quick list items only"): quick-list rows (not No rush),
// wishlist errands and deals due at their store — the Shop page's own
// `quickDue` + `quickFromWishlist`, over a narrow read of just those rows
// (`useQuickToPickUp`). A tick buys it, with Undo; the row waits a moment,
// ticked, and a tap meanwhile takes it back (`useShopTick`).
// Wishlist plans for the day and top-wishlist hints are no longer shown here.
export function ShopCard({ date }: { date: string }) {
  const { data: quick, isPending } = useQuickToPickUp(date)
  const held = useTickHold()
  // A row ticked a moment ago waits in its place: the next one comes in under it, then it leaves.
  const waiting = quick?.filter(i => held.has(i.id)).length ?? 0
  const more = (quick?.length ?? 0) - waiting - SHOWN
  const scope = isPending ? 'loading' : date

  return (
    <Cell icon={<ShoppingCart />} title="Shopping" action={<HeadingLink to="/shop?view=quick">Quick list</HeadingLink>}
      figures={isPending ? undefined : !quick?.length ? 'Nothing on the list' : <><Fig>{quick.length}</Fig> to pick up</>}>

      <RowList scope={scope}>
        <RowList as="ul" key="rows" scope={scope} className="flex flex-col">
          {quick?.slice(0, SHOWN + waiting).map(i => <PickUpRow key={i.id} item={i} />)}
        </RowList>
        {!quick?.length && <p key="none" className="text-body text-fg-muted">Nothing on the quick list.</p>}
      </RowList>

      {more > 0 && (
        <Link to="/shop?view=quick" className="flex min-h-[36px] items-center text-meta font-medium text-accent-600 hover:underline">
          +{more} more on the quick list
        </Link>
      )}
    </Cell>
  )
}

function PickUpRow({ item }: { item: ShopQuickRow }) {
  const modal = useEntityModal()
  const tick = useShopTick(item, id => modal.open({ kind: 'shop-item', id }))
  return (
    <li className="flex items-center gap-1">
      <Tick shape="box" className={LOOK === 'a' ? '-ml-1.5 h-8 w-8' : undefined} {...tick} label={`${tick.checked ? 'Not picked up:' : 'Picked up'} ${item.title}`} title="Picked up" />
      <Truncate as="p" fullText={item.title} className={cx('min-w-0 flex-1 text-body transition-colors duration-200', tick.checked ? 'text-fg-faint' : 'text-fg')}>
        {item.region && <span className="mr-1">{REGION_FLAG[item.region]}</span>}<Struck done={tick.checked} now={tick.justDone}>{item.title}</Struck>
      </Truncate>
    </li>
  )
}
