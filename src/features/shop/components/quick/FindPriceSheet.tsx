import { useState } from 'react'
import { Check } from 'lucide-react'
import { ModalShell } from '../../../../shared/modals'
import { Button, EmptyLine, MetaLine, Skeleton, Truncate } from '../../../../shared/ui'
import { useDebouncedValue } from '../../../../shared/hooks/useDebouncedValue'
import { formatMoney } from '../../../settings/subscriptionRules'
import { useUpdateShopItem } from '../../hooks/useShop'
import { SEARCH_MIN_CHARS, useGrocerySearch, useScanLookup } from '../../hooks/useGrocery'
import { KassalQuotaError } from '../../kassalQuota'
import { chainName, matchPatch, scanMatch, unmatchPatch, type GroceryHit, type GroceryPrice } from '../../groceryModel'
import { ItemThumb } from '../shopKit'
import type { ShopItem, UpdateShopItemInput } from '../../types'
import { ListSearch } from '../../../../shared/components/ListBar'
import { FailedRead } from '../../../../shared/components/FailedRead'

interface Props {
  item: ShopItem | null
  open: boolean
  /** The row's current product, when it has one (its name). */
  current?: GroceryPrice
  onClose: () => void
}

/**
 * "Find a price": pick the product a quick-list row is (Kassalapp's search),
 * so it is priced at every chain. Saves the EAN — and the picture when the
 * row has none, or had only the old product's (`matchPatch`) — quietly; the
 * row's picture and price chip are the confirmation. The old product's
 * picture is known from the search when it shows that product, else from a
 * lookup by its EAN at the tap (the scan's, cached an hour) — so Change
 * product never keeps the old product's picture (cleanup, 11.11.2026).
 */
export function FindPriceSheet({ item, open, current, onClose }: Props) {
  return (
    <ModalShell open={open && item != null} onClose={onClose} size="sm"
      title={item?.ean ? 'Change product' : 'Find a price'} subtitle={item?.title}>
      {item && <FindPriceBody key={item.id} item={item} current={current} onDone={onClose} />}
    </ModalShell>
  )
}

function FindPriceBody({ item, current, onDone }: { item: ShopItem; current?: GroceryPrice; onDone: () => void }) {
  const update = useUpdateShopItem()
  const lookUp = useScanLookup()
  const [query, setQuery] = useState(item.title)
  const [busy, setBusy] = useState(false)
  const q = useDebouncedValue(query.trim(), 350)
  const search = useGrocerySearch(q)
  const hits = search.data ?? []
  /**
   * The row's product until now: a picture that is exactly its picture came with that match. Only asked for when
   * the row has a picture; a lookup that fails or finds nothing keeps the picture (it may be the owner's own).
   */
  async function oldProduct(): Promise<GroceryHit | null> {
    if (!item.ean || !item.image_url) return null
    const shown = hits.find(h => h.ean === item.ean)
    if (shown) return shown
    // Only an answer that carries the row's EAN (leading zeros aside) is that product.
    try { const found = await lookUp(item.ean); return scanMatch(found ? [found] : [], item.ean) } catch { return null }
  }
  async function save(patchOf: (was: GroceryHit | null) => UpdateShopItemInput) {
    if (busy) return
    setBusy(true)
    const was = await oldProduct()
    update.mutate({ id: item.id, patch: patchOf(was), quiet: true })
    onDone()
  }
  const pick = (hit: GroceryHit) => void save(was => matchPatch(item, hit, was))
  const unmatch = () => void save(was => unmatchPatch(item, was))

  const results = q.length < SEARCH_MIN_CHARS ? <p className="text-body text-fg-muted">Type at least three letters.</p>
    : search.isError ? (
      // The month's quota is used up: asking again is no answer, so there is no button.
      search.error instanceof KassalQuotaError ? <p className="text-body text-danger">{search.error.message}</p>
        : <FailedRead what="the search results" error={search.error} retrying={search.isFetching} onRetry={() => void search.refetch()} />
    )
    : search.isPending ? (
      <div className="flex flex-col gap-2" aria-busy>{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} rounded="rounded-row" className="h-14 w-full" />)}</div>
    )
    : hits.length === 0 ? <EmptyLine action={<Button size="sm" tip="Clear the search" onClick={() => setQuery('')}>Clear</Button>}>No products match</EmptyLine>
    : (
      <ul className="-mx-2 flex flex-col">
        {hits.map(hit => {
          const now = hit.ean === item.ean
          return (
            <li key={hit.ean}>
              <button type="button" onClick={() => pick(hit)} aria-current={now || undefined} disabled={busy}
                className="row row-interactive w-full gap-3 px-2 py-1.5 text-left aria-[current]:bg-accent-50">
                <ItemThumb src={hit.image} size="sm" />
                <span className="min-w-0 flex-1">
                  <Truncate as="span" lines={2} className="block text-body font-medium leading-snug text-fg">{hit.name}</Truncate>
                  <MetaLine as="span" className="block text-meta text-fg-muted tabular-nums" items={[
                    hit.brand,
                    hit.price != null && `${formatMoney(hit.price, 'NOK')}${hit.store ? ` at ${chainName({ code: hit.store, name: hit.store })}` : ''}`,
                  ]} />
                </span>
                {now && <Check aria-label="The product now" className="h-4 w-4 shrink-0 text-accent-600" />}
              </button>
            </li>
          )
        })}
      </ul>
    )

  return (
    <div className="flex flex-col gap-3">
      <div>
        <ListSearch value={query} onChange={setQuery} label="Search products" placeholder="Search products" name="find-price" autoFocus slash={false} className="max-w-md" />
        <p className="mt-1.5 text-meta text-fg-muted">Pick the product you buy — its price is then compared across the chains.</p>
      </div>
      {item.ean && (
        <div className="flex items-center gap-2 rounded-row border border-line bg-surface-2 py-1 pl-3 pr-1">
          <Truncate as="span" className="min-w-0 flex-1 text-meta text-fg-2">{`Now: ${current?.name && current.name !== item.ean ? current.name : `EAN ${item.ean}`}`}</Truncate>
          <Button variant="ghost" size="sm" onClick={unmatch} disabled={busy}>Remove match</Button>
        </div>
      )}
      {results}
    </div>
  )
}
