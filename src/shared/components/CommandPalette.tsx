import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Combobox, ComboboxInput, ComboboxOptions, ComboboxOption } from '@headlessui/react'
import {
  Apple, BookOpen, Cake, Circle, Clapperboard, CornerDownLeft, Dumbbell, FolderKanban, Gamepad2, History, ListChecks, NotebookPen, Plus, Repeat, Search, ShoppingBag, SquarePen, Star, Target, Tv,
  UtensilsCrossed, X, type LucideIcon,
} from 'lucide-react'
import { NAV } from '../../app/navigation'
import { useTasksBySection } from '../../features/todo/hooks/useTodos'
import { useAppSearch } from '../../features/search/useAppSearch'
import { asked, GROUP_LABEL, groupRows, knownTasks, namesPage, SEARCH_FROM, type SearchKind, type SearchRow } from '../../features/search/searchRules'
import { parseQuickAdd } from '../../features/items/quickAdd'
import { readAsParts } from '../../features/items/sheetRules'
import { useQuickAdd } from '../../features/items/useQuickAdd'
import { earlierLine, likeEarlier, pickedLine, stillLike, type EarlierItem } from '../../features/items/earlierItems'
import { useEarlierItems } from '../../features/items/useEarlierItems'
import { LikeLine } from '../../features/items/components/LikeLine'
import { useEntityModal } from '../modals'
import { Truncate } from '../ui'
import { FailedRead } from './FailedRead'
import { useKeyboardInset } from '../hooks/useKeyboardInset'
import { useTodayStr } from '../hooks/useToday'

// The ⌘K palette's body (CommandBar.tsx): its own module, loaded in idle time
// after start or when the palette first opens, so the shell's first download
// carries neither the Combobox nor the task reads.

// ─── Types ────────────────────────────────────────────────────────────────────

type NavItem = { kind: 'nav'; id: string; label: string; icon: LucideIcon; path: string; terms: string }
type FoundItem = { kind: 'found'; row: SearchRow }
type CreateItem = { kind: 'create'; id: 'create-task'; label: string; query: string }
type OpenItem = { kind: 'open'; id: 'open-item'; label: string; query: string }
type LikeItem = { kind: 'like'; earlier: EarlierItem }
type ResultItem = NavItem | FoundItem | CreateItem | OpenItem | LikeItem

// "Go to" targets come from the one navigation registry (src/app/navigation.ts).
const NAV_ITEMS: NavItem[] = NAV.map(e => ({
  kind: 'nav', id: e.id, label: e.label, icon: e.icon, path: e.path,
  terms: [e.label, ...(e.keywords ?? [])].join(' ').toLowerCase(),
}))

const KIND_ICON: Record<SearchKind, LucideIcon> = {
  task: ListChecks, session: Dumbbell, repeat: Repeat, movie: Clapperboard, tv: Tv, book: BookOpen, game: Gamepad2, recipe: UtensilsCrossed, food: Apple,
  shop: ShoppingBag, project: FolderKanban, wish: Star, date: Cake, goal: Target, diary: NotebookPen,
}

// `scroll-mt-16`: a row reached with ↑ stops under the field, not behind it.
const OPTION = 'flex min-h-[44px] scroll-mt-16 cursor-pointer items-center gap-3 rounded-row px-3 text-body text-fg-2 data-[focus]:bg-surface-hover data-[focus]:text-fg'

/** A row's icon, on its tile. */
function Tile({ icon: Icon, accent }: { icon: LucideIcon; accent?: boolean }) {
  return (
    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-control ${accent ? 'bg-accent-50 text-accent-600' : 'bg-surface-2 text-fg-2'}`}>
      <Icon className="h-4 w-4" strokeWidth={accent ? 2.2 : 2} aria-hidden />
    </span>
  )
}

/** A thing that was found: its name over a line of facts. */
function Found({ row }: { row: SearchRow }) {
  return (
    <ComboboxOption value={{ kind: 'found', row } as FoundItem} className={`${OPTION} py-1`}>
      <Tile icon={KIND_ICON[row.kind]} />
      <span className="min-w-0 flex-1">
        <Truncate className="font-medium">{row.title}</Truncate>
        {row.line && <Truncate className="text-meta text-fg-muted">{row.line}</Truncate>}
      </span>
    </ComboboxOption>
  )
}

/** Search everything, jump to a page, or quick-add — mounted only while the palette is open, so its query and task reads reset with it. */
export function CommandPalette({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const modal = useEntityModal()
  // "add …" is a quick add (step 3 of the item screen plan): read as the item screen's title reads it, added at once
  // through the one item save — or taken to the item screen.
  const today = useTodayStr()
  const [query, setQuery] = useState('')
  // An earlier item picked under "add …" (256), and whether the words are taken as they are (its title would be read).
  const [picked, setPicked] = useState<{ item: EarlierItem; keepText: boolean } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // The sheet reaches under a phone's keyboard: its last rows can be scrolled up over it.
  const keyboard = useKeyboardInset()

  // Headless UI's Dialog skips initial focus on touch devices (so a keyboard
  // doesn't pop up unasked). The palette was opened by an explicit tap on
  // Search, so typing should go straight into the field there too.
  useEffect(() => {
    const id = window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 60)
    return () => window.clearTimeout(id)
  }, [])

  const todayTasks = useTasksBySection('today', true)
  const inboxTasks = useTasksBySection('inbox', true)

  const deviceTasks = useMemo(() => [...new Map([...(todayTasks.data ?? []), ...(inboxTasks.data ?? [])].map(t => [t.id, t])).values()], [todayTasks.data, inboxTasks.data])

  const trimmed = query.trim()
  const isQuickAdd = trimmed.toLowerCase().startsWith('add ')
  const addQuery = isQuickAdd ? trimmed.slice(4).trim() : ''
  const keepText = !!picked?.keepText && !!stillLike(picked.item, addQuery)
  const read = useMemo(() => (addQuery && !keepText ? parseQuickAdd(addQuery, today) : null), [addQuery, keepText, today])
  const addTitle = read ? read.title : addQuery
  const like = stillLike(picked?.item ?? null, addTitle)
  const quick = useQuickAdd('personal', like)
  const earlier = useEarlierItems(like ? '' : addTitle)
  const words = asked(query)
  const isSearching = words.length >= SEARCH_FROM && !isQuickAdd
  const search = useAppSearch(query, isSearching)

  const navResults = useMemo(() => {
    const q = trimmed.toLowerCase()
    return NAV_ITEMS.filter(n => !q || n.terms.includes(q))
  }, [trimmed])

  // The database's answer; until there is one (or when it found nothing), the tasks this device has.
  const groups = useMemo(() => {
    if (!isSearching) return []
    return groupRows(search.rows?.length ? search.rows : knownTasks(deviceTasks, words, today))
  }, [isSearching, search.rows, deviceTasks, words, today])
  // Pages come first when one has the name, else (a page's other words fit) last.
  const pages = useMemo(() => (isSearching ? [...navResults].sort((a, b) => Number(namesPage(b.label, words)) - Number(namesPage(a.label, words))) : navResults), [isSearching, navResults, words])
  const pagesFirst = isSearching && pages.length > 0 && namesPage(pages[0].label, words)
  // Nothing has the words: they can become a task.
  const offersTask = isSearching && !search.waiting && pages.length === 0 && (groups.length === 0 || search.rows?.length === 0)
  const asTask = useMemo(() => (offersTask ? parseQuickAdd(words, today) : null), [offersTask, words, today])

  const adding = useRef(false)
  async function handleSelect(item: ResultItem | null) {
    if (!item) return

    if (item.kind === 'nav') {
      // Replace the palette's own history entry (useHistoryDismiss) so one
      // Back from the new page returns to where the palette was opened.
      navigate(item.path, { replace: true })
      onClose()
      return
    }

    if (item.kind === 'found') {
      const to = item.row.opens
      if ('path' in to) navigate(to.path, { replace: true })
      onClose()
      if ('popup' in to) modal.open(to.popup)
      return
    }

    // An earlier item, as in every quick add: an open one is opened, a done one fills the line and is added by Enter or Add.
    if (item.kind === 'like') {
      if (item.earlier.open) {
        onClose()
        modal.open({ kind: 'task', id: item.earlier.taskId })
        return
      }
      const line = pickedLine(item.earlier, read, today)
      setQuery(`add ${line.text}`)
      setPicked({ item: item.earlier, keepText: line.keepText })
      inputRef.current?.focus({ preventScroll: true })
      return
    }

    if (item.kind === 'open') {
      onClose()
      quick.open(item.query, keepText, today)
      return
    }
    // One save at a time: Enter twice, or a tap while the first is on its way, is one item.
    if (!item.query || adding.current) return
    adding.current = true
    // The item save says what was added (or the error) itself.
    const added = await quick.add(item.query, item.query === addQuery ? read : parseQuickAdd(item.query, today), today, like ? i => likeEarlier(like, i) : undefined).finally(() => { adding.current = false })
    if (added) onClose()
  }

  // Its key says where it stands: moved, its rows mount again, so the first row on the screen is the first one for Enter too.
  const goTo = !isQuickAdd && pages.length > 0 && (
    <Fragment key={pagesFirst ? 'pages-first' : 'pages'}>
      <p className="section-label px-3 pb-1 pt-2">Go to</p>
      {pages.map(item => (
        <ComboboxOption key={item.id} value={item} className={OPTION}>
          <Tile icon={item.icon} />
          <span className="flex-1 font-medium">{item.label}</span>
        </ComboboxOption>
      ))}
    </Fragment>
  )

  return (
    <Combobox onChange={handleSelect} onClose={() => {}}>
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-surface px-4">
        <Search className="h-[18px] w-[18px] shrink-0 text-fg-muted" strokeWidth={2} aria-hidden />
        <ComboboxInput
          ref={inputRef}
          autoFocus
          data-autofocus
          value={query}
          onChange={e => setQuery(e.target.value)}
          displayValue={() => query}
          // A pick closes the list for the library though it stays on the screen: Enter then still adds.
          onKeyDown={e => {
            // One Escape closes the search: the library would take the first one to close its list, which is always here.
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return }
            if (e.key !== 'Enter' || !addQuery || e.currentTarget.getAttribute('aria-expanded') === 'true') return
            e.preventDefault()
            void handleSelect({ kind: 'create', id: 'create-task', label: '', query: addQuery })
          }}
          placeholder="Search everything or “add …”"
          aria-label="Search or jump to"
          className="min-h-[56px] w-full bg-transparent text-lead font-medium text-fg placeholder:font-normal placeholder:text-fg-faint focus:outline-none"
        />
        <button type="button" onClick={onClose} aria-label="Close" className="icon-btn -mr-2 shrink-0">
          <X className="h-[18px] w-[18px]" aria-hidden />
        </button>
      </div>

      <ComboboxOptions static className="flex flex-col gap-px p-2 outline-none" style={keyboard > 0 ? { paddingBottom: keyboard } : undefined}>
        {isQuickAdd && (
          <ComboboxOption
            value={{ kind: 'create', id: 'create-task', label: `Create task: ${addQuery}`, query: addQuery } as CreateItem}
            disabled={!addQuery || quick.busy}
            className={`${OPTION} data-[disabled]:cursor-default data-[disabled]:opacity-60`}
          >
            <Tile icon={Plus} accent />
            <Truncate className="flex-1" fullText={addQuery ? `Add: ${addQuery}` : undefined}>
              {addQuery
                ? <>Add <span className="font-semibold text-fg">{read?.title || addQuery}</span>{read && <span className="text-fg-muted"> · {readAsParts(read, today).join(' · ')}</span>}</>
                : <span className="text-fg-muted">Type what to add after “add ” — e.g. add Gym 17:30</span>}
            </Truncate>
          </ComboboxOption>
        )}
        {isQuickAdd && addQuery && (
          <ComboboxOption value={{ kind: 'open', id: 'open-item', label: `Open in New Item: ${addQuery}`, query: addQuery } as OpenItem} className={OPTION}>
            <Tile icon={SquarePen} />
            <span className="flex-1">Open in New Item</span>
          </ComboboxOption>
        )}
        {isQuickAdd && like && <LikeLine like={like} parse={read} onClear={() => { setPicked(null); inputRef.current?.focus({ preventScroll: true }) }} className="px-3 py-1.5" />}
        {isQuickAdd && earlier.length > 0 && (
          <>
            <p className="section-label px-3 pb-1 pt-2">Earlier items</p>
            {earlier.map(e => (
              <ComboboxOption key={e.taskId} value={{ kind: 'like', earlier: e } as LikeItem} className={`${OPTION} py-1`}>
                <Tile icon={e.open ? Circle : History} />
                <span className="min-w-0 flex-1">
                  <Truncate className="font-medium">{e.title}</Truncate>
                  <Truncate className="text-meta tabular-nums text-fg-muted">{earlierLine(e)}</Truncate>
                </span>
              </ComboboxOption>
            ))}
          </>
        )}

        {isSearching && search.trouble === 'offline' && <p role="status" className="px-3 pt-2 text-body text-fg-muted">No connection. Pages and today’s tasks only.</p>}
        {isSearching && search.trouble === 'failed' && <FailedRead className="px-3 pt-1" what="the search" title="Couldn’t search everything." onRetry={search.again} retrying={search.asking} />}
        {pagesFirst && goTo}
        {groups.map(({ group, rows }, i) => (
          <Fragment key={`${i}-${group}`}>
            <p className="section-label px-3 pb-1 pt-2">{GROUP_LABEL[group]}</p>
            {rows.map(row => <Found key={row.id} row={row} />)}
          </Fragment>
        ))}
        {isSearching && groups.length === 0 && search.waiting && <p role="status" className="px-3 py-3 text-body text-fg-muted">Searching…</p>}
        {offersTask && (
          <>
            {groups.length === 0 && !search.trouble && <p role="status" className="px-3 pb-1 pt-3 text-body text-fg-muted">No matches.</p>}
            <ComboboxOption value={{ kind: 'create', id: 'create-task', label: `Add as a task: ${words}`, query: words } as CreateItem} disabled={quick.busy} className={`${OPTION} py-1 data-[disabled]:cursor-default data-[disabled]:opacity-60`}>
              <Tile icon={Plus} accent />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">Add as a task</span>
                <Truncate className="text-meta text-fg-muted">{[asTask?.title || words, ...(asTask ? readAsParts(asTask, today) : [])].join(' · ')}</Truncate>
              </span>
            </ComboboxOption>
          </>
        )}
        {!pagesFirst && goTo}
      </ComboboxOptions>

      <div className="hidden items-center justify-end gap-3 border-t border-line px-4 py-2 text-meta text-fg-faint sm:flex">
        <span>↑↓ navigate</span>
        <span className="inline-flex items-center gap-1"><CornerDownLeft className="h-3 w-3" aria-hidden /> select</span>
        <span>Esc close</span>
      </div>
    </Combobox>
  )
}
