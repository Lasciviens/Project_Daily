import { Fragment, type ReactNode } from 'react'
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import type { LucideIcon } from 'lucide-react'
import { Ban, CalendarCheck, CalendarPlus, Check, ListPlus, MoreHorizontal, Pencil, Sparkles, Trash2 } from 'lucide-react'
import { MetaLine, TonePill, Truncate, cx } from '../../../shared/ui'
import { Arrived } from '../../../shared/ui/Arrived'
import { formatDate } from '../../../shared/utils/dateFormat'
import { approxOther, currencyOf, priceLabel } from '../shopModel'
import { SHOP_PRIORITY_TONE } from '../shopMeta'
import { complete, type Amount } from '../ownModel'
import { beltOf, dealOn, initialsOf, isClean, readPrice, spanOf, tintOf, type PriceFacts } from '../wishTile'
import { mixedWords, watchNote } from '../watchWords'
import { SiteLink } from './shopKit'
import { imageOf, money, num, webUrl } from './shopFormat'
import { HistoryBar, PictureWell, TILE_ACTIONS, TILE_TITLE, TileLines } from './tileKit'
import type { ShopItem, ShopPriceWatch } from '../types'
import type { UsdRates } from '../../settings/subscriptionRules'
import type { Task } from '../../todo/types'

interface Props {
  item: ShopItem
  /** Its top category: the tint of a tile with no picture. */
  topId: string | null
  /** Its category's default picture, for a tile with no picture of its own (useCategoryPictures). */
  icon?: LucideIcon | null
  /** The task it was planned as, when loaded. */
  task?: Pick<Task, 'id' | 'due_date' | 'status'> | null
  today: string
  /** Today's rates, for "≈ 2 990 NOK" beside a price in another currency. */
  rates: UsdRates | null
  /** The link's last price read (shop-price). */
  watch?: ShopPriceWatch | null
  /** What its clean price history says (usePriceStats). */
  facts?: PriceFacts | null
  /** A planned sale's money towards it: what would still be needed. */
  afterSale?: { needed: Amount; from: string } | null
  onOpen: () => void
  onBought: () => void
  onPlan: () => void
  onOpenTask: () => void
  onMoveToQuick: () => void
  onDrop: () => void
  onDelete: () => void
}

/**
 * One wish as a picture tile: the picture (or its initials on the category's
 * tint), one belt, a two-line title, the price now with where it was read and
 * how it moved since the last read, the target, and today's place between the
 * lowest and highest seen. A check that read no price now says why in the
 * shared words (watchWords.watchNote): a refusal shows no price from the link. Bought is one tap; everything else is in ⋯. The
 * picture and the title open the record. Every tile is one size (owner, 24.11.2026): its lines are fixed (`TileLines`), each
 * cut at the end, never wrapped.
 */
export function WishTile({ item, topId, icon, task, today, rates, watch, facts, afterSale, onOpen, onBought, onPlan, onOpenTask, onMoveToQuick, onDrop, onDelete }: Props) {
  const read = watch && watch.url === item.url ? watch : null
  // A refused link (its site's terms or robots.txt) was never read: no price now, the row's own instead.
  const now = readPrice(item, read)
  // Why the last check read no price now, in the shared words — the site's own for a refusal.
  const note = read ? watchNote(item, read, today) : null
  const cur = currencyOf(item)
  const belt = beltOf(item, { watch: read, facts, today })
  const span = spanOf(facts)
  // Prisjakt's figures that may mix in used offers (mixed, or read before 188): ", new and used", never a belt.
  const mixed = !!now && !!read && !isClean(read) ? mixedWords(read) : ''
  const src = imageOf(item, read)
  const change = read && now && read.prev_low != null && read.prev_low !== now.amount ? now.amount - read.prev_low : null
  const deal = dealOn(item, today)
  const late = item.planned_date != null && item.planned_date < today && !item.wait_for_deal
  const taskDone = task?.status === 'done'
  const own = priceLabel(item)
  const shown = now ?? (item.price != null ? { amount: item.price, currency: cur } : null)
  const approx = shown && shown.currency !== 'NOK' ? approxOther(shown.amount, shown.currency, rates) : null
  // The price read from the link says where it was read; a typed price says where to buy it. The shop's address is cut
  // inside its link (its ↗ stays), a typed store at the end.
  const at = (word: string, what: ReactNode) => <><span className="shrink-0">{word}</span>{what}</>
  const where = now
    ? at(read?.source === 'prisjakt' ? 'on' : 'at', <SiteLink url={item.url} className="min-w-0">{read?.source === 'prisjakt' ? 'Prisjakt' : undefined}</SiteLink>)
    : webUrl(item.url) ? at('at', <SiteLink url={item.url} className="min-w-0" />)
      : item.platform ? at('at', <Truncate as="span" className="min-w-0">{item.platform}</Truncate>) : null
  const target = item.target_price == null ? null : now && now.currency !== cur ? money(item.target_price, cur) : num(item.target_price)
  // Every tile keeps one height: the price history has its own line, the notes share two lines (cut at the end, the whole in
  // the title and the record).
  const history = span && now && read && isClean(read) && now.currency === span.currency ? <HistoryBar now={now.amount} span={span} /> : null
  const sale = afterSale && complete(afterSale.needed) ? `After selling ${afterSale.from}: ${money(Math.max(0, afterSale.needed.nok))} more` : null
  const dealNote = item.wait_for_deal && item.deal_note ? item.deal_note : null
  const notes = [note && <span key="n" className={note.warn ? 'text-warn' : undefined}>{note.text}</span>, sale, dealNote].filter(Boolean)

  return (
    <div className="card flex flex-col p-1.5">
      <button type="button" onClick={onOpen} className="flex flex-col rounded-row text-left">
        <PictureWell srcs={src ? [src] : []} icon={icon} initials={initialsOf(item.title)} tint={tintOf(topId)} belt={belt}
          corner={item.priority !== 'medium' && (
            <TonePill tone={SHOP_PRIORITY_TONE[item.priority]}>{item.priority === 'high' ? 'High' : 'Low'}<span className="sr-only"> priority</span></TonePill>
          )} />
        <Truncate as="span" lines={2} className={TILE_TITLE}>
          {item.title}
          {item.source_type === 'ai' && <Sparkles aria-label="Added by the AI" className="ml-1 inline h-3.5 w-3.5 align-[-2px] text-fg-faint" />}
        </Truncate>
      </button>
      <TileLines
        price={<>
          <span className={cx('shrink-0 text-ui tabular-nums', now || own ? 'font-semibold text-fg' : 'text-fg-muted')}>
            {now ? <Arrived id={`price:${item.id}`} value={`${now.amount} ${now.currency}`} quiet={!(change != null && change < 0)}>{money(now.amount, now.currency)}</Arrived> : own ?? 'No price yet'}
          </span>
          {where}
          {item.region === 'TR' && <span className="shrink-0" title="Buy it in Turkey">🇹🇷</span>}
        </>}
        meta={<Truncate as="span" className="min-w-0 flex-1"><MetaLine as="span" items={[
          // What the price is first: a Prisjakt figure that may be a used one, and the NOK it comes to.
          mixed && mixed.replace(/^,\s*/, ''),
          approx && <span key="a" className="tabular-nums">{approx}</span>,
          change != null && (
            <span key="c" data-tone={change < 0 ? 'success' : 'warn'} className="tone-text" title={read?.prev_at ? `Since ${formatDate(read.prev_at)}` : undefined}>
              {change < 0 ? '↓' : '↑'} {num(Math.abs(change))}<span className="sr-only"> since the last read</span>
            </span>
          ),
          target != null && `target ${target}`,
          deal && belt !== 'deal' && 'Deal on',
          item.wait_for_deal && !deal && item.planned_date && `Deal from ${formatDate(item.planned_date)}`,
          item.planned_date && !item.wait_for_deal && <span key="b" className={late ? 'text-warn' : undefined}>Buy on {formatDate(item.planned_date)}</span>,
          item.task_id && (taskDone ? 'Plan done' : `Planned${task?.due_date ? ` ${formatDate(task.due_date)}` : ''}`),
          note && now && read && `read ${formatDate(read.last_ok_at ?? read.checked_at)}`,
          read && read.status === 'ok' && read.in_stock === false && <span key="s" className="text-warn">out of stock</span>,
        ]} /></Truncate>}
        history={history && <span className="min-w-0 flex-1">{history}</span>}
        notes={notes.length > 0 && (
          <Truncate as="span" lines={2} reveal="popover" className="min-w-0 flex-1">
            {notes.map((n, i) => <Fragment key={i}>{i > 0 && ' · '}{n}</Fragment>)}
          </Truncate>
        )} />

      <div className={TILE_ACTIONS}>
        <button type="button" onClick={onBought} className={cx('btn-ghost btn-sm min-w-0 flex-1 justify-center', taskDone && 'text-success')}>
          <Check aria-hidden className="h-4 w-4" /> Bought
        </button>
        <Menu as="div" className="shrink-0">
          <MenuButton className="icon-btn h-9 w-9 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" aria-label={`More for ${item.title}`} title="More">
            <MoreHorizontal aria-hidden className="h-[18px] w-[18px]" />
          </MenuButton>
          <MenuItems anchor="bottom end"
            className="menu w-56 [--anchor-gap:4px]">
            <MenuItem><button type="button" onClick={onOpen} title="Open and edit" className="menu-item"><Pencil aria-hidden className="h-4 w-4" /> Open</button></MenuItem>
            <MenuItem>
              {item.task_id
                ? <button type="button" onClick={onOpenTask} title="Planned — open the plan" className="menu-item"><CalendarCheck aria-hidden className="h-4 w-4" /> Planned</button>
                : <button type="button" onClick={onPlan} title="Plan it as a task" className="menu-item"><CalendarPlus aria-hidden className="h-4 w-4" /> Plan</button>}
            </MenuItem>
            <MenuItem><button type="button" onClick={onMoveToQuick} title="Quick list — move to the quick list" className="menu-item"><ListPlus aria-hidden className="h-4 w-4" /> Quick list</button></MenuItem>
            <MenuItem><button type="button" onClick={onDrop} title="Drop — not any more" className="menu-item"><Ban aria-hidden className="h-4 w-4" /> Drop</button></MenuItem>
            <div className="menu-sep" />
            <MenuItem><button type="button" onClick={onDelete} className="menu-item is-danger"><Trash2 aria-hidden className="h-4 w-4" /> Delete</button></MenuItem>
          </MenuItems>
        </Menu>
      </div>
    </div>
  )
}
