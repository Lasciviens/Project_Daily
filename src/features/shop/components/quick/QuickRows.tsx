import { useState } from 'react'
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import { Hourglass, MoreHorizontal, Pencil, Search, Trash2, Zap } from 'lucide-react'
import { MetaLine, Skeleton, Struck, Tick, TonePill, Truncate, cx } from '../../../../shared/ui'
import { useEntityModal } from '../../../../shared/modals'
import { formatDate } from '../../../../shared/utils/dateFormat'
import { formatMoney } from '../../../settings/subscriptionRules'
import { useDeleteShopItems, useUpdateShopItem } from '../../hooks/useShop'
import { useShopTick } from '../../hooks/useQuickList'
import { chainName, chainPrices, cheapestStore, priceStory, storyMark, webPicture, type GroceryPrice } from '../../groceryModel'
import { currencyOf, isNoRush, priceLabel } from '../../shopModel'
import type { ShopItem } from '../../types'

/**
 * A matched row's price: still loading, unavailable (the basket says why), or
 * read (none = no chain sells it now) — judged on Oslo's `today`
 * (`priceToday`), as a price not checked in 14 days no longer counts.
 */
export type RowPrice = { state: 'loading' } | { state: 'error' } | { state: 'ok'; price: GroceryPrice | undefined; today: string }

const TITLE = 'block text-body font-medium leading-5'
// pt-3 centres the first line on the 44px tick and ⋯ beside it.
const OPEN = 'min-h-[44px] min-w-0 flex-1 pb-2 pt-3 text-left'
const FACTS = 'mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1'
const MENU_ICON = 'h-4 w-4'

/**
 * A row's product picture, small at the row's end: its own picture link
 * (Kassalapp's, saved when the product was matched and the row had none),
 * only a web link (`webPicture`) — and nothing at all without one or when it
 * fails to load: never a stock photo or a placeholder taking a row's room.
 * The well's colour shows through a product photo's white ground.
 */
export function RowPicture({ src, className }: { src: string | null | undefined; className?: string }) {
  const link = webPicture(src)
  const [failed, setFailed] = useState<string | null>(null)
  if (!link || failed === link) return null
  return (
    <span className={cx('grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-row bg-well', className)}>
      <img src={link} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(link)}
        className="h-full w-full object-contain p-0.5 mix-blend-multiply" />
    </span>
  )
}

/**
 * The cheapest chain's price as a quiet chip; every chain on hover. After it, at most one small mark from the last
 * 90 days (`priceStory`): "90-day low", "Below usual" or "Above usual" — its meaning and the usual price in its
 * tooltip (a long press on touch), the figures in the row's own sheet. No mark for a usual or unmoved price.
 */
function PriceFact({ price }: { price: RowPrice }) {
  if (price.state === 'loading') return <Skeleton rounded="rounded-full" className="h-[18px] w-28" />
  if (price.state === 'error') return null
  const best = cheapestStore(price.price, price.today)
  if (!best) return <span className="text-meta text-fg-muted" title="No chain Kassalapp follows has a price for this product now">No chain price</span>
  const all = chainPrices(price.price, price.today).map(c => `${c.chain} ${formatMoney(c.price, 'NOK')}`).join(' · ')
  const story = priceStory(price.price, price.today)
  const mark = story && storyMark(story)
  return (
    <>
      <span className="chip tabular-nums" title={`Cheapest now — ${all}`}>{formatMoney(best.price, 'NOK')} · {chainName(best)}</span>
      {story && mark && (
        <span className="inline-flex shrink-0" title={`${mark.tip} — usually ${formatMoney(story.usual, 'NOK')}`}>
          <TonePill tone={mark.tone}>{mark.label}</TonePill>
        </span>
      )}
    </>
  )
}

/** A quick-list row: tick it off in the shop (it waits a moment, ticked: useShopTick); ⋯ holds No rush, the price lookup, Edit and Delete. */
export function QuickRow({ item, price, onFindPrice }: { item: ShopItem; price: RowPrice | null; onFindPrice: (id: string) => void }) {
  const modal = useEntityModal()
  const update = useUpdateShopItem()
  const remove = useDeleteShopItems()
  const tick = useShopTick(item)
  const noRush = isNoRush(item)
  const showPrice = price != null && price.state !== 'error'
  const open = () => modal.open({ kind: 'shop-item', id: item.id })

  return (
    <li className="flex items-start gap-1 pr-1">
      <Tick shape="box" {...tick} label={`${tick.checked ? 'Not picked up:' : 'Picked up'} ${item.title}`} title="Picked up" />
      <button type="button" onClick={open} className={OPEN}>
        <Truncate as="span" fullText={item.title} className={cx(TITLE, 'transition-colors duration-200', tick.checked ? 'text-fg-faint' : noRush ? 'text-fg-2' : 'text-fg')}>
          <Struck done={tick.checked} now={tick.justDone}>{item.title}</Struck>
        </Truncate>
        {(noRush || showPrice || item.notes) && (
          <span className={FACTS}>
            {noRush && (
              <span className="inline-flex shrink-0 items-center gap-1 text-meta font-medium text-fg-muted">
                <Hourglass aria-hidden className="h-3 w-3" /> No rush
              </span>
            )}
            {showPrice && <PriceFact price={price} />}
            {item.notes && <Truncate as="span" className="min-w-0 text-meta text-fg-muted">{item.notes}</Truncate>}
          </span>
        )}
      </button>
      {/* mt-1 centres the 36px picture on the 44px tick beside it. */}
      <RowPicture src={item.image_url} className="mt-1" />
      <Menu as="div" className="shrink-0">
        <MenuButton className="icon-btn text-fg-muted" aria-label={`More for ${item.title}`} title="More">
          <MoreHorizontal aria-hidden className="h-[18px] w-[18px]" />
        </MenuButton>
        <MenuItems anchor="bottom end" transition
          className="menu w-52 [--anchor-gap:4px] transition duration-150 data-[closed]:scale-95 data-[closed]:opacity-0">
          <MenuItem>
            <button type="button" className="menu-item" onClick={() => update.mutate({ id: item.id, patch: { priority: noRush ? 'medium' : 'low' }, quiet: true })}>
              {noRush ? <><Zap aria-hidden className={MENU_ICON} /> Needed soon</> : <><Hourglass aria-hidden className={MENU_ICON} /> No rush</>}
            </button>
          </MenuItem>
          <MenuItem>
            <button type="button" className="menu-item" onClick={() => onFindPrice(item.id)}>
              <Search aria-hidden className={MENU_ICON} /> {item.ean ? 'Change product' : 'Find price'}
            </button>
          </MenuItem>
          <MenuItem>
            <button type="button" className="menu-item" onClick={open}><Pencil aria-hidden className={MENU_ICON} /> Edit</button>
          </MenuItem>
          <div className="menu-sep" />
          <MenuItem>
            <button type="button" className="menu-item is-danger" onClick={() => void remove.run(item)}>
              <Trash2 aria-hidden className={MENU_ICON} /> Delete
            </button>
          </MenuItem>
        </MenuItems>
      </Menu>
    </li>
  )
}

/**
 * A wishlist row shown on the quick list too (an errand, or a deal from its
 * day): it never changes list, and ticking it buys it — it becomes one of
 * your things (one-tap Bought with Add details + Undo).
 */
export function WishlistRow({ item }: { item: ShopItem }) {
  const modal = useEntityModal()
  const tick = useShopTick(item, id => modal.open({ kind: 'shop-item', id }))
  const deal = !!item.wait_for_deal
  const target = item.target_price != null ? `Target ${formatMoney(item.target_price, currencyOf(item))}` : null
  return (
    <li className="flex items-start gap-1 pr-3">
      <Tick shape="box" {...tick} label={`${tick.checked ? 'Not bought:' : 'Bought'} ${item.title}`} title="Bought — it becomes one of your things" />
      <button type="button" onClick={() => modal.open({ kind: 'shop-item', id: item.id })} className={OPEN}>
        <Truncate as="span" fullText={item.title} className={cx(TITLE, 'transition-colors duration-200', tick.checked ? 'text-fg-faint' : 'text-fg')}>
          <Struck done={tick.checked} now={tick.justDone}>{item.title}</Struck>
        </Truncate>
        <span className={FACTS}>
          <TonePill tone="highlight" className="shrink-0">From the wishlist</TonePill>
          <MetaLine as="span" className="text-meta text-fg-muted tabular-nums"
            items={deal ? [item.planned_date && `Deal from ${formatDate(item.planned_date)}`, target] : [priceLabel(item)]} />
        </span>
        {deal && item.deal_note && <Truncate as="span" className="mt-1 block text-meta text-fg-muted">{item.deal_note}</Truncate>}
      </button>
    </li>
  )
}
