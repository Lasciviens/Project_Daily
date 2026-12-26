import { Skeleton, TonePill } from '../../../../shared/ui'
import { formatDate } from '../../../../shared/utils/dateFormat'
import { formatMoney } from '../../../settings/subscriptionRules'
import { useShopItems } from '../../hooks/useShop'
import { quickPriceEans, useQuickPrices } from '../../hooks/useGrocery'
import { KassalQuotaError } from '../../kassalQuota'
import { cheapestStore, chainName, priceStory, priceToday, storyMark, type PriceStory } from '../../groceryModel'
import type { ShopItem } from '../../types'
import { FailedRead } from '../../../../shared/components/FailedRead'
import { useTodayStr } from '../../../../shared/hooks/useToday'

const nok = (n: number) => formatMoney(n, 'NOK')

/** The window's three figures, and the day and chain of the lowest one. */
function Figures({ story }: { story: PriceStory }) {
  const cells: [string, string][] = [['Usual', nok(story.usual)], ['Lowest', nok(story.low.price)], ['Highest', nok(story.high)]]
  return (
    <>
      <dl className="mt-2 grid grid-cols-3 gap-2">
        {cells.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-meta text-fg-muted">{label}</dt>
            <dd className="text-body tabular-nums text-fg">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1 break-words text-meta tabular-nums text-fg-muted">
        Last {story.days} days · lowest on {formatDate(story.low.day)}{story.low.chain ? ` at ${story.low.chain}` : ''}
      </p>
    </>
  )
}

/**
 * A matched quick-list row's price in its own sheet: the cheapest chain now with the row's mark, and what the last
 * 90 days were — the usual, lowest and highest price, and the day and chain of the lowest. It reads the quick
 * list's own bulk answer (`useQuickPrices`: the same rows, the same cache entry), so opening a row asks Kassalapp
 * nothing the list has not asked this hour, and never asks a failed read again. Nothing for a row without a
 * product, or one the list no longer prices (picked up on an earlier day).
 */
export function QuickPriceLines({ item }: { item: ShopItem }) {
  const today = useTodayStr()
  const { data: items = [] } = useShopItems()
  const prices = useQuickPrices(items, today, { reader: true })
  if (!item.ean || !quickPriceEans(items, today).includes(item.ean)) return null

  const priceDay = priceToday()
  const price = prices.data?.find(p => p.ean === item.ean)
  const best = cheapestStore(price, priceDay)
  const story = priceStory(price, priceDay)
  const mark = story && storyMark(story)

  return (
    <section aria-label="Price" className="rounded-row border border-line bg-surface-2 px-3 py-2">
      {prices.isPending ? (
        // One line: what every outcome shows at least (THEME §5).
        <div aria-busy><Skeleton className="h-5 w-40" /></div>
      ) : prices.isError ? (
        prices.error instanceof KassalQuotaError ? <p className="break-words text-meta text-fg-muted">{prices.error.message}</p>
          : <FailedRead what="the prices" error={prices.error} retrying={prices.isFetching} onRetry={() => void prices.refetch()} />
      ) : !best ? (
        <p className="text-meta text-fg-muted">No chain Kassalapp follows has a price for this product now.</p>
      ) : (
        <>
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-body text-fg">
            <span className="min-w-0 break-words tabular-nums"><span className="font-semibold">{nok(best.price)}</span> at {chainName(best)}</span>
            {mark && <TonePill tone={mark.tone} className="shrink-0">{mark.label}</TonePill>}
          </p>
          {!story ? <p className="mt-1 text-meta text-fg-muted">Not enough price history yet.</p>
            : story.trend === 'steady' ? <p className="mt-1 text-meta tabular-nums text-fg-muted">Same price for {story.days} days.</p>
            : <Figures story={story} />}
        </>
      )}
    </section>
  )
}
