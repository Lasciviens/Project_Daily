import { useMemo, useState } from 'react'
import { ChevronDown, Plus, ShoppingBag, Undo2 } from 'lucide-react'
import { Rolling, Button, EmptyState, PageBoard, RowList, Skeleton, cx } from '../../../shared/ui'
import { useEntityModal } from '../../../shared/modals'
import { todayStr } from '../../../shared/utils/dateUtils'
import { useRememberedFlag } from '../../../shared/hooks/useLayoutMemory'
import { useTasksByIds } from '../../todo/hooks/useTodos'
import { usePlanThis } from '../../items/usePlanThis'
import { useFoldedFilters } from '../hooks/useFoldedFilters'
import { useBuyNow, useDeleteShopItems, useShopItems, useUpdateShopItem } from '../hooks/useShop'
import { useShopRates } from '../hooks/useShopRates'
import { useShopLinks, useShopMoney } from '../hooks/useShopMoney'
import { useShopWatches } from '../hooks/useShopPrices'
import { usePriceStats } from '../hooks/useShopSignals'
import { useCategoryPictures } from '../hooks/useCategoryPictures'
import {
  NO_FILTERS, categoryPath, droppedItems, filterWishlist, filtersActive, groupByCategory, listOf, modelsByWish, sortItems, totalsIn, totalsLabel,
  type CategoryGroup, type ShopSort, type WishlistFilters,
} from '../shopModel'
import { cashNeeded, chainsOf } from '../chainModel'
import { TILE_GRID, factsOf, watchedWishIds, type TileLayout } from '../wishTile'
import type { Amount } from '../ownModel'
import { CategorySection, FoldAll } from './CategorySection'
import { useCollapsedGroups } from '../hooks/useCollapsedGroups'
import { WISHLIST_BOARD } from '../shopBoard'
import { ShopFilters } from './ShopFilters'
import { GeneralWishTile } from './GeneralWishTile'
import { WishTile } from './WishTile'
import { PictureBlocks, PictureCategories, TileSkeleton } from './tileKit'
import { WishlistSummaryLine } from './WishlistSummaryLine'
import type { ShopCategory, ShopItem } from '../types'


/**
 * The wishlist: what to buy someday as picture tiles, by category, with a
 * one-line summary above them and "Needs a look" beside them (one line on a
 * phone). The tiles wait for the price histories and the default pictures,
 * so nothing appears under a drawn tile.
 */
export function WishlistView({ items, categories, isLoading }: { items: ShopItem[]; categories: ShopCategory[]; isLoading: boolean }) {
  const modal = useEntityModal()
  const update = useUpdateShopItem()
  const remove = useDeleteShopItems()
  const today = todayStr()
  const folded = useFoldedFilters()
  const [filters, setFilters] = useState<WishlistFilters>(NO_FILTERS)
  const [sort, setSort] = useState<ShopSort>('priority')
  const [showDropped, setShowDropped] = useState(false)

  const all = useMemo(() => items.filter(i => listOf(i) === 'wishlist' && i.status === 'wishlist' && !i.option_for), [items])
  const { rates, date: ratesDate, failed } = useShopRates(true)
  const watchQ = useShopWatches()
  const watches = useMemo(() => new Map((watchQ.data ?? []).map(w => [w.item_id, w])), [watchQ.data])
  // The linked wishes' clean price histories, in one call shared with Needs a look: each tile's belt and bar.
  const stats = usePriceStats(useMemo(() => watchedWishIds(items), [items]))
  const factOf = (id: string) => { const s = stats.byId.get(id); return s ? factsOf(s) : null }
  const pictures = useCategoryPictures()
  const itemsQ = useShopItems()
  const models = useMemo(() => modelsByWish(items), [items])
  const { ctx } = useShopMoney()
  const { data: links = [] } = useShopLinks()
  const buy = useBuyNow(id => modal.open({ kind: 'shop-just-bought', id }), { thenDetails: true })
  // "After selling X": the plans towards each wish, projected at "Could sell for".
  const afterSale = useMemo(() => {
    const out = new Map<string, { needed: Amount; from: string }>()
    if (!links.length) return out
    for (const c of chainsOf(items, links, ctx, { project: true })) {
      for (const n of c.nodes) {
        if (!n.projected || n.item.status !== 'wishlist') continue
        const need = cashNeeded(c, n.id)
        const from = c.edges.filter(e => e.used && e.to === n.id).map(e => c.nodes.find(x => x.id === e.from)?.item.title).filter(Boolean)
        if (need) out.set(n.id, { needed: need.needed, from: from.join(' and ') })
      }
    }
    return out
  }, [items, links, ctx])
  const shown = useMemo(() => sortItems(filterWishlist(items, categories, filters), sort, rates), [items, categories, filters, sort, rates])
  const groups = useMemo(() => groupByCategory(shown, categories), [shown, categories])
  const dropped = useMemo(() => droppedItems(items), [items])
  const totals = totalsIn(shown, 'NOK', rates, models, watches)
  const fold = useCollapsedGroups('wishlist')
  // What the tiles show: a filter or a sort is another list, never tiles leaving.
  const scope = JSON.stringify([filters, sort])

  // From every open row, sorted — a new filter or sort must not refetch the tasks.
  const taskIds = useMemo(() => [...new Set(all.map(i => i.task_id).filter((id): id is string => !!id))].sort(), [all])
  const { data: tasks = [] } = useTasksByIds(taskIds)
  const taskById = new Map(tasks.map(t => [t.id, t]))

  // THE Plan helper: its open plan, or a new one linked to the thing (one save, 210).
  const planThis = usePlanThis()
  const plan = (item: ShopItem) => { void planThis({ kind: 'shop_item', id: item.id, title: item.title, plannedDate: item.planned_date, notes: item.notes }) }

  const topOf = (item: ShopItem) => categoryPath(item.category_id, categories).topId
  // A category's default picture (shopTaxonomy): the tile's face when it has no picture of its own.
  const iconOf = (item: ShopItem) => {
    const path = categoryPath(item.category_id, categories)
    return path.topId && pictures.pictureFor ? pictures.pictureFor(path.topName, path.subName) : null
  }
  const tile = (item: ShopItem) => item.kind === 'general' ? (
    <GeneralWishTile
      key={item.id}
      wish={item}
      models={models.get(item.id) ?? []}
      watches={watches}
      rates={rates}
      topId={topOf(item)}
      icon={iconOf(item)}
      today={today}
      onOpen={() => modal.open({ kind: 'shop-item', id: item.id })}
      onAddModel={() => modal.open({ kind: 'shop-model', wishId: item.id })}
    />
  ) : (
    <WishTile
      key={item.id}
      item={item}
      topId={topOf(item)}
      icon={iconOf(item)}
      task={item.task_id ? taskById.get(item.task_id) ?? null : null}
      today={today}
      rates={rates}
      watch={watches.get(item.id) ?? null}
      facts={factOf(item.id)}
      afterSale={afterSale.get(item.id) ?? null}
      onOpen={() => modal.open({ kind: 'shop-item', id: item.id })}
      onBought={() => buy(item)}
      onPlan={() => plan(item)}
      onOpenTask={() => { if (item.task_id) modal.open({ kind: 'task', id: item.task_id }) }}
      onMoveToQuick={() => update.mutate({ id: item.id, patch: { list: 'quick' } })}
      onDrop={() => update.mutate({ id: item.id, patch: { status: 'dropped' } })}
      onDelete={() => void remove.run(item)}
    />
  )

  // Owned's Big pictures' own layout (`PictureCategories`, `PictureBlocks`): categories that fit in one row share a line,
  // each subcategory a block of tiles packed side by side, so no strip of the width stays empty.
  const section = (group: CategoryGroup, tiles?: TileLayout) => {
    const t = totalsIn(group.items, 'NOK', rates, models, watches)
    return (
      <CategorySection key={group.key} group={group} collapsed={fold.collapsed.has(group.key)} onToggle={() => fold.toggle(group.key)}
        aside={(t.amount > 0 || t.unconverted.length > 0) ? totalsLabel(t) : undefined} card={tile}
        body={id => <PictureBlocks id={id} subs={group.subs} card={tile} layout={tiles} scope={scope} />} />
    )
  }

  // The loading copy and the list are keyed apart (THEME §5).
  const tilesLoading = isLoading || watchQ.isLoading || stats.loading || !pictures.ready
  // The filter bar stays while the list loads only where it showed last time (an empty
  // wishlist has none: arriving or leaving, the bar moved the list and the rail).
  const showFilters = useRememberedFlag('shop:wishFilters', all.length > 0, !isLoading && !itemsQ.isError, true)
  const groupsSection = tilesLoading ? (
    <div key="loading" aria-busy="true" className="flex flex-col gap-4">
      <Skeleton className="h-4 w-72 max-w-full" />
      <section className="flex flex-col gap-2">
        <span className="flex min-h-[44px] items-center"><Skeleton className="h-5 w-44" /></span>
        <div className={TILE_GRID}>{Array.from({ length: 6 }).map((_, i) => <TileSkeleton key={i} />)}</div>
      </section>
    </div>
  ) : all.length === 0 && dropped.length === 0 ? (
    <EmptyState bordered className="max-w-md" icon={<ShoppingBag />} title="Nothing on the wishlist yet"
      description="Things you want to buy someday — with a price, where to buy them and when."
      action={<Button icon={<Plus />} onClick={() => modal.open({ kind: 'shop-item', defaults: { list: 'wishlist' } })} tip="Add to the wishlist">Add</Button>} />
  ) : (
    <div key="list" className="flex flex-col gap-4">
      {all.length > 0 && (
        <WishlistSummaryLine of={`${scope}|${!!rates}|${watches.size}`} totals={totals} shown={shown.length} all={all.length} filtered={filtersActive(filters)}
          rates={rates} ratesDate={ratesDate} failed={failed} />
      )}
      {shown.length === 0 && all.length > 0 && (
        <p className="text-body text-fg-muted">
          Nothing matches these filters.{' '}
          <button type="button" onClick={() => setFilters(NO_FILTERS)} className="inline-flex min-h-[44px] items-center font-semibold text-accent-600 hover:underline">Clear filters</button>
        </p>
      )}
      <PictureCategories scope={scope} items={groups.map(g => ({ key: g.key, blocks: g.subs.map(s => s.items.length) }))} render={(i, tiles) => section(groups[i], tiles)} />
      {dropped.length > 0 && (
        <section>
          <button title="Dropped — not any more" type="button" aria-expanded={showDropped} onClick={() => setShowDropped(s => !s)}
            className="flex min-h-[44px] items-center gap-1.5 text-body font-semibold text-fg-muted transition-colors hover:text-fg-2">
            <ChevronDown aria-hidden className={cx('h-4 w-4 transition-transform', showDropped && 'rotate-180')} />
            Dropped <span className="count-badge"><Rolling>{dropped.length}</Rolling></span>
          </button>
          {showDropped && (
            <RowList as="ul" className="mt-1 flex max-w-2xl flex-col divide-y divide-line rounded-card border border-line bg-surface">
              {dropped.map(item => (
                <li key={item.id} className="flex items-center gap-2 py-1 pl-3 pr-1">
                  <button type="button" onClick={() => modal.open({ kind: 'shop-item', id: item.id })} className="min-h-[44px] min-w-0 flex-1 text-left text-body text-fg-2">
                    {item.title}
                    {listOf(item) === 'quick' && <span className="ml-1.5 text-meta text-fg-muted">· quick list</span>}
                  </button>
                  <Button size="sm" variant="ghost" icon={<Undo2 />} onClick={() => update.mutate({ id: item.id, patch: { status: 'wishlist' } })}>Put back</Button>
                </li>
              ))}
            </RowList>
          )}
        </section>
      )}
    </div>
  )

  return (
    <PageBoard
      layout={WISHLIST_BOARD}
      stackGap="gap-4"
      sections={{
        filters: showFilters && (
          <ShopFilters filters={filters} onChange={setFilters} sort={sort} onSort={setSort} categories={categories} collapsible={folded}
            fold={<FoldAll keys={groups.map(g => g.key)} collapsed={fold.collapsed} onSet={fold.setAll} pending={tilesLoading} />} />
        ),
        groups: groupsSection,
      }}
    />
  )
}
