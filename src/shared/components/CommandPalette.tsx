import { useEffect, useState, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Combobox, ComboboxInput, ComboboxOptions, ComboboxOption } from '@headlessui/react'
import { Search, Plus, CornerDownLeft, SquarePen, X, type LucideIcon } from 'lucide-react'
import { NAV } from '../../app/navigation'
import { useTasksBySection } from '../../features/todo/hooks/useTodos'
import { parseQuickAdd } from '../../features/items/quickAdd'
import { readAsParts } from '../../features/items/sheetRules'
import { useQuickAdd } from '../../features/items/useQuickAdd'
import { PRIORITY_TONE, DOMAIN_TONE } from '../../features/todo/taskTones'
import { isTrainingTask } from '../../features/todo/taskRules'
import type { Task } from '../../features/todo/types'
import { useEntityModal } from '../modals'
import { ToneDot, TonePill, Truncate } from '../ui'
import { useTodayStr } from '../hooks/useToday'

// The ⌘K palette's body (CommandBar.tsx): its own module, loaded in idle time
// after start or when the palette first opens, so the shell's first download
// carries neither the Combobox nor the task reads.

// ─── Types ────────────────────────────────────────────────────────────────────

type NavItem = { kind: 'nav'; id: string; label: string; icon: LucideIcon; path: string; terms: string }
type TaskItem = { kind: 'task'; id: string; label: string; domain: Task['domain']; priority: Task['priority']; training: boolean }
type CreateItem = { kind: 'create'; id: 'create-task'; label: string; query: string }
type OpenItem = { kind: 'open'; id: 'open-item'; label: string; query: string }
type ResultItem = NavItem | TaskItem | CreateItem | OpenItem

// "Go to" targets come from the one navigation registry (src/app/navigation.ts).
const NAV_ITEMS: NavItem[] = NAV.map(e => ({
  kind: 'nav', id: e.id, label: e.label, icon: e.icon, path: e.path,
  terms: [e.label, ...(e.keywords ?? [])].join(' ').toLowerCase(),
}))

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fuzzyMatch(text: string, query: string): boolean {
  const t = text.toLowerCase()
  const q = query.toLowerCase()
  let qi = 0
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) qi++
  }
  return qi === q.length
}

const OPTION = 'flex min-h-[44px] cursor-pointer items-center gap-3 rounded-row px-3 text-body text-fg-2 data-[focus]:bg-surface-hover data-[focus]:text-fg'

/** Search, jump to a page, or quick-add — mounted only while the palette is open, so its query and task reads reset with it. */
export function CommandPalette({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const modal = useEntityModal()
  // "add …" is a quick add (step 3 of the item screen plan): read as the item screen's title reads it, added at once
  // through the one item save — or taken to the item screen.
  const quick = useQuickAdd('personal')
  const today = useTodayStr()
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  // Headless UI's Dialog skips initial focus on touch devices (so a keyboard
  // doesn't pop up unasked). The palette was opened by an explicit tap on
  // Search, so typing should go straight into the field there too.
  useEffect(() => {
    const id = window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 60)
    return () => window.clearTimeout(id)
  }, [])

  const todayTasks = useTasksBySection('today', true)
  const inboxTasks = useTasksBySection('inbox', true)

  const allTasks: Task[] = useMemo(() => {
    const seen = new Set<string>()
    return [...(todayTasks.data ?? []), ...(inboxTasks.data ?? [])].filter(t => {
      if (seen.has(t.id)) return false
      seen.add(t.id)
      return true
    })
  }, [todayTasks.data, inboxTasks.data])

  const trimmed = query.trim()
  const isQuickAdd = trimmed.toLowerCase().startsWith('add ')
  const addQuery = isQuickAdd ? trimmed.slice(4).trim() : ''
  const read = useMemo(() => (addQuery ? parseQuickAdd(addQuery, today) : null), [addQuery, today])
  const isSearching = trimmed.length >= 2 && !isQuickAdd

  const navResults = useMemo(() => {
    const q = trimmed.toLowerCase()
    return NAV_ITEMS.filter(n => !q || n.terms.includes(q))
  }, [trimmed])

  const taskResults = useMemo<TaskItem[]>(() => {
    if (!isSearching) return []
    return allTasks
      .filter(t => fuzzyMatch(t.title, trimmed))
      .slice(0, 8)
      .map(t => ({ kind: 'task', id: t.id, label: t.title, domain: t.domain, priority: t.priority, training: isTrainingTask(t) }))
  }, [isSearching, allTasks, trimmed])

  async function handleSelect(item: ResultItem | null) {
    if (!item) return

    if (item.kind === 'nav') {
      // Replace the palette's own history entry (useHistoryDismiss) so one
      // Back from the new page returns to where the palette was opened.
      navigate(item.path, { replace: true })
      onClose()
      return
    }

    if (item.kind === 'task') {
      onClose()
      // A training session opens as the session, as from its task row.
      if (item.training) modal.open({ kind: 'training-session', taskId: item.id })
      else modal.open({ kind: 'task', id: item.id })
      return
    }

    if (item.kind === 'open') {
      onClose()
      quick.open(item.query, false, today)
      return
    }
    if (!item.query) return
    // The item save says what was added (or the error) itself.
    if (await quick.add(item.query, parseQuickAdd(item.query, today), today)) onClose()
  }

  const showNav = !isQuickAdd && navResults.length > 0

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
          placeholder="Search tasks, jump to a page, or type “add …”"
          aria-label="Search or jump to"
          className="min-h-[56px] w-full bg-transparent text-lead font-medium text-fg placeholder:font-normal placeholder:text-fg-faint focus:outline-none"
        />
        <button type="button" onClick={onClose} aria-label="Close" className="icon-btn -mr-2 shrink-0">
          <X className="h-[18px] w-[18px]" aria-hidden />
        </button>
      </div>

      <ComboboxOptions static className="flex flex-col gap-px p-2 outline-none">
        {isQuickAdd && (
          <ComboboxOption
            value={{ kind: 'create', id: 'create-task', label: `Create task: ${addQuery}`, query: addQuery } as CreateItem}
            disabled={!addQuery}
            className={`${OPTION} data-[disabled]:cursor-default data-[disabled]:opacity-60`}
          >
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-control bg-accent-50 text-accent-600">
              <Plus className="h-4 w-4" strokeWidth={2.2} aria-hidden />
            </span>
            <Truncate className="flex-1" fullText={addQuery ? `Add: ${addQuery}` : undefined}>
              {addQuery
                ? <>Add <span className="font-semibold text-fg">{read?.title || addQuery}</span>{read && <span className="text-fg-muted"> · {readAsParts(read, today).join(' · ')}</span>}</>
                : <span className="text-fg-muted">Type what to add after “add ” — e.g. add Gym 17:30</span>}
            </Truncate>
          </ComboboxOption>
        )}
        {isQuickAdd && addQuery && (
          <ComboboxOption value={{ kind: 'open', id: 'open-item', label: `Open in New Item: ${addQuery}`, query: addQuery } as OpenItem} className={OPTION}>
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-control bg-surface-2 text-fg-2">
              <SquarePen className="h-4 w-4" strokeWidth={2} aria-hidden />
            </span>
            <span className="flex-1">Open in New Item</span>
          </ComboboxOption>
        )}

        {isSearching && (
          <>
            <p className="section-label px-3 pb-1 pt-2">Tasks</p>
            {taskResults.map(item => (
              <ComboboxOption key={item.id} value={item} className={OPTION}>
                <ToneDot tone={PRIORITY_TONE[item.priority]} />
                <Truncate className="flex-1">{item.label}</Truncate>
                <TonePill tone={DOMAIN_TONE[item.domain]} className="shrink-0 capitalize">{item.domain}</TonePill>
              </ComboboxOption>
            ))}
            {taskResults.length === 0 && <p className="px-3 py-3 text-body text-fg-muted">No matching tasks in Today or Inbox.</p>}
          </>
        )}

        {showNav && (
          <>
            <p className="section-label px-3 pb-1 pt-2">Go to</p>
            {navResults.map(item => {
              const Icon = item.icon
              return (
                <ComboboxOption key={item.id} value={item} className={OPTION}>
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-control bg-surface-2 text-fg-2">
                    <Icon className="h-4 w-4" strokeWidth={2} aria-hidden />
                  </span>
                  <span className="flex-1 font-medium">{item.label}</span>
                </ComboboxOption>
              )
            })}
          </>
        )}
      </ComboboxOptions>

      <div className="hidden items-center justify-end gap-3 border-t border-line px-4 py-2 text-meta text-fg-faint sm:flex">
        <span>↑↓ navigate</span>
        <span className="inline-flex items-center gap-1"><CornerDownLeft className="h-3 w-3" aria-hidden /> select</span>
        <span>Esc close</span>
      </div>
    </Combobox>
  )
}
