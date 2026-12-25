import { useState } from 'react'
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import { AlarmClock, ArrowUpRight, Check, ChevronDown, ChevronRight, MoreHorizontal, Undo2 } from 'lucide-react'
import { MetaLine, RowList, Skeleton, Truncate, cx } from '../../../shared/ui'
import { ModalShell } from '../../../shared/modals'
import { formatDate } from '../../../shared/utils/dateFormat'
import { NotificationList } from '../../notifications/components/NotificationList'
import { isUrgentLook, lookCount, lookLine, SNOOZE_DAYS, type Look, type LookThing, type RecordFact } from '../shopSuggestions'
import { LookIcon } from './lookIcon'
import { wrapLong } from './lookFacts'
import { isShownLink } from '../storeRows'
import { addDays } from '../ownModel'
import type { LookActions, LookState } from './NeedsALook'

// Needs a look's sheet: every row with its one action, and Snooze (a week, or until the day before its deadline) ·
// Got it behind ⋯; the Shop's unread notices after the urgent rows, as the bell's own list (`NotificationList` in its
// `shop` mode — owner, 27.11.2026: "the same notices list as the bell"). Its own chunk (`lazyPart` in NeedsALook.tsx):
// only the header's button and its count are in the Shop page's first download (owner, 23.11.2026; the 400 kB budget).

const ACTION: Record<Look['action'], string> = { open: 'Open', bought: 'Bought', value: 'Update', list: 'Show', claim: 'Claim' }

/** A failed read: one compact line, never "nothing needs a look". */
function LookFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <span className="text-body text-fg-muted">
      Couldn't load what needs a look.{' '}
      <button type="button" onClick={onRetry} className="font-semibold text-accent-600 hover:underline">Try again</button>
    </span>
  )
}

/**
 * The facts as one "a · b · c" line; where a price was read follows its price
 * as one piece ("2 990 NOK at elkjop.no") that only an overlong address breaks.
 */
function lookFacts(look: Look) {
  if (!look.where || !look.facts.length) return wrapLong(look.facts)
  const last = look.facts[look.facts.length - 1]
  return [...wrapLong(look.facts.slice(0, -1)), <span key="w">{last} <span className="whitespace-normal break-words">{look.where}</span></span>]
}

/** "Snooze a week", or "Snooze until 14.11.2026" when its deadline comes first — none for a row due tomorrow. */
function snoozeLabel(look: Look, today: string): string | null {
  if (!look.snoozeTo) return null
  return look.snoozeTo === addDays(today, SNOOZE_DAYS) ? 'Snooze a week' : `Snooze until ${formatDate(look.snoozeTo)}`
}

/** Snooze · Got it. */
function LookMenu({ look, today, onSnooze, onGotIt }: { look: Look; today: string; onSnooze: () => void; onGotIt: () => void }) {
  const snooze = snoozeLabel(look, today)
  return (
    <Menu as="div" className="shrink-0">
      <MenuButton className="icon-btn h-8 w-8 text-fg-muted [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" aria-label={`Snooze or put away: ${look.title}`} title="Snooze or put away">
        <MoreHorizontal aria-hidden className="h-[18px] w-[18px]" />
      </MenuButton>
      <MenuItems anchor="bottom end" transition
        className="menu w-52 [--anchor-gap:4px] transition duration-150 data-[closed]:scale-95 data-[closed]:opacity-0">
        {snooze && <MenuItem><button type="button" onClick={onSnooze} className="menu-item"><AlarmClock aria-hidden className="h-4 w-4" /> {snooze}</button></MenuItem>}
        <MenuItem><button type="button" onClick={onGotIt} className="menu-item"><Check aria-hidden className="h-4 w-4" /> Got it</button></MenuItem>
      </MenuItems>
    </Menu>
  )
}

/** One row: what, what is due and the money involved; its one action, and ⋯. */
function LookRow({ look, today, actions, onList }: { look: Look; today: string; actions: LookActions; onList: (look: Look) => void }) {
  const open = () => (look.action === 'list' ? onList(look) : actions.onOpen(look))
  const act = () => (look.action === 'bought' ? actions.onBought(look) : look.action === 'claim' ? actions.onClaim(look) : open())
  return (
    <li className="flex items-start gap-0.5">
      <button type="button" onClick={open} className="flex min-w-0 flex-1 items-start gap-2.5 rounded-row px-2 py-2 text-left transition-colors hover:bg-surface-hover">
        <LookIcon look={look} />
        <span className="min-w-0 flex-1">
          <Truncate as="span" className="block text-body font-medium text-fg">{look.title}</Truncate>
          <MetaLine as="span" className="block text-meta tabular-nums text-fg-muted" items={lookFacts(look)} />
        </span>
      </button>
      {/* The page a price match was read from (Prisjakt's offers): its whole address in the title, opened by the owner. */}
      {look.kind === 'price_match' && look.link && isShownLink(look.link) && (
        <a href={look.link} target="_blank" rel="noopener noreferrer" title={look.link} aria-label={`Open the offers: ${look.title}`}
          className="icon-btn mt-1 h-8 w-8 shrink-0 text-fg-muted [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11">
          <ArrowUpRight aria-hidden className="h-4 w-4" />
        </a>
      )}
      <span className="flex shrink-0 items-center pt-1">
        <button type="button" onClick={act} aria-label={`${ACTION[look.action]}: ${look.title}`}
          className={cx('btn-ghost btn-sm gap-1 px-2', look.action === 'bought' ? 'text-fg-2' : 'text-accent-600')}>
          {look.action === 'bought' && <Check aria-hidden className="h-4 w-4" />}
          {ACTION[look.action]}
        </button>
        <LookMenu look={look} today={today} onSnooze={() => actions.onSnooze(look)} onGotIt={() => actions.onGotIt(look)} />
      </span>
    </li>
  )
}

/** The things a counting row is about (tidy-up, a deal day): each opens its record. */
function ThingsSheet({ look, onClose, onOpenThing }: { look: Look; onClose: () => void; onOpenThing: (id: string, fact?: RecordFact) => void }) {
  return (
    <ModalShell open onClose={onClose} title={look.title} size="sm"
      subtitle={look.kind === 'deal_day' ? look.facts.slice(0, 2).join(' · ') : undefined}>
      <ul className="-mx-2 flex flex-col">
        {look.things.map((t: LookThing) => (
          <li key={t.id}>
            <button type="button" onClick={() => onOpenThing(t.id, t.fact)}
              className="flex min-h-[44px] w-full items-center gap-2 rounded-row px-2 py-1.5 text-left transition-colors hover:bg-surface-hover">
              <span className="min-w-0 flex-1">
                <Truncate as="span" className="block text-body text-fg">{t.title}</Truncate>
                <MetaLine as="span" className="block text-meta tabular-nums text-fg-muted" items={t.facts} />
              </span>
              <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-fg-faint" />
            </button>
          </li>
        ))}
      </ul>
    </ModalShell>
  )
}

/** The rows snoozed or put away, each with Show again — folded under one line. */
function HiddenLooks({ hidden, onShowAgain }: { hidden: readonly Look[]; onShowAgain: (look: Look) => void }) {
  const [open, setOpen] = useState(false)
  if (!hidden.length) return null
  return (
    <div className="mt-1">
      <button title={`Put away — ${hidden.length} snoozed or put away`} type="button" aria-expanded={open} onClick={() => setOpen(o => !o)}
        className="flex min-h-[36px] items-center gap-1 text-meta font-medium text-fg-muted transition-colors hover:text-fg-2">
        <ChevronDown aria-hidden className={cx('h-4 w-4 transition-transform', open && 'rotate-180')} />
        Put away · {hidden.length}
      </button>
      {open && (
        <RowList as="ul" className="-mx-2 flex flex-col">
          {hidden.map(l => (
            <li key={l.key} className="flex items-center gap-2 px-2 py-1">
              <Truncate as="span" className="min-w-0 flex-1 text-meta text-fg-muted">{l.title}</Truncate>
              <button type="button" onClick={() => onShowAgain(l)} aria-label={`Show again: ${l.title}`} className="btn-ghost btn-sm shrink-0 gap-1 px-2 text-accent-600">
                <Undo2 aria-hidden className="h-4 w-4" /> Show again
              </button>
            </li>
          ))}
        </RowList>
      )}
    </div>
  )
}

/** The rows, every one or the first `limit` and "N more" (in place); a counting row opens its list in a sheet. */
function LookList({ looks, hidden, limit, today, actions }: { looks: readonly Look[]; hidden: readonly Look[]; limit?: number; today: string; actions: LookActions }) {
  const [all, setAll] = useState(false)
  const [listing, setListing] = useState<Look | null>(null)
  const cut = limit != null && looks.length > limit
  const shown = cut && !all ? looks.slice(0, limit) : looks
  return (
    <>
      {looks.length > 0 && <RowList as="ul" scope={String(all)} className="-mx-2 flex flex-col">{shown.map(l => <LookRow key={l.key} look={l} today={today} actions={actions} onList={setListing} />)}</RowList>}
      {cut && (
        <button type="button" aria-expanded={all} onClick={() => setAll(a => !a)}
          className="mt-1 flex min-h-[36px] items-center gap-1 text-meta font-semibold text-accent-600 hover:underline">
          <ChevronDown aria-hidden className={cx('h-4 w-4 transition-transform', all && 'rotate-180')} />
          {all ? 'Show fewer' : `${looks.length - (limit as number)} more`}
        </button>
      )}
      <HiddenLooks hidden={hidden} onShowAgain={actions.onShowAgain} />
      {listing && <ThingsSheet look={listing} onClose={() => setListing(null)} onOpenThing={actions.onOpenThing} />}
    </>
  )
}

const NOTHING = 'Nothing needs a look right now.'

/** Every row of Needs a look in a sheet — opened from the header's button: the urgent rows, the notices, the rest. */
export function NeedsALookSheet({ open, onClose, looks, hidden, notices, loading, failed, onRetry, today, actions }: LookState & { open: boolean; onClose: () => void; actions: LookActions }) {
  const line = lookLine(looks)
  const { count } = lookCount(looks, notices)
  const urgent = looks.filter(isUrgentLook)
  const rest = looks.filter(l => !isUrgentLook(l))
  return (
    <ModalShell open={open} onClose={onClose} title="Needs a look"
      subtitle={failed ? undefined : count ? `${count} to look at${line.claim ? ` · ${line.claim}` : ''}` : undefined}>
      {loading
        ? <div aria-busy="true"><LookSkeleton rows={3} /></div>
        : failed
          ? <p className="py-1"><LookFailed onRetry={onRetry} /></p>
          : <>
            {!count && <p className="pb-1 text-body text-fg-muted">{NOTHING}</p>}
            <LookList looks={urgent} hidden={[]} today={today} actions={actions} />
            {/* A notice opens its thing: the sheet closes first, as a row's own action does. */}
            <NotificationList mode="shop" onDone={onClose} />
            <LookList looks={rest} hidden={hidden} today={today} actions={actions} />
          </>}
    </ModalShell>
  )
}

/** The sheet's loading copy at its rows' geometry. */
function LookSkeleton({ rows }: { rows: number }) {
  return (
    <ul aria-hidden className="flex flex-col">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-start gap-2.5 py-2">
          <Skeleton rounded="rounded-full" className="mt-0.5 h-7 w-7 shrink-0" />
          <span className="flex flex-1 flex-col gap-1.5 pt-0.5"><Skeleton className="h-3.5 w-3/5" /><Skeleton className="h-3 w-4/5" /></span>
        </li>
      ))}
    </ul>
  )
}
