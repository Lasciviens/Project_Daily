import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { MenuItem, MenuItems } from '@headlessui/react'
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react'
import { ModalShell } from '../../../shared/modals/ModalShell'
import { Button, IconButton, RowList, SwitchLine } from '../../../shared/ui'
import { RowMenu } from '../../../shared/ui/RowMenu'
import { DateInput } from '../../../shared/components/DateInput'
import { todayStr } from '../../../shared/utils/dateUtils'
import { isUnknownWatchedAt } from '../trakt/traktDates'
import { middayIso } from '../watchedWhen'
import { isPlaceholder, sortWatches, watchDate, type Watch } from '../watches'

const EPOCH = '1970-01-01T00:00:00.000Z'

/** The local calendar day of a timestamp, yyyy-MM-dd. */
function localDay(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** A day, or "date unknown": the one editor for adding a watch and for changing one's date. */
function WatchDateEditor({ start, target, saveLabel, onSave, onCancel }: {
  start: string | null
  target: 'movie' | 'episode'
  saveLabel: string
  onSave: (at: string | null) => void
  onCancel: () => void
}) {
  const known = start && !isUnknownWatchedAt(start) ? start : null
  const [day, setDay] = useState(known ? localDay(known) : todayStr())
  const [unknown, setUnknown] = useState(!!start && !known)
  const valid = unknown || day.length === 10
  const save = () => { if (valid) onSave(unknown ? (target === 'movie' ? null : EPOCH) : middayIso(day)) }
  const last = useRef(save)
  useEffect(() => { last.current = save })
  // Enter saves the row, Escape closes only it. A date is written out by the field's own Enter first; a wrong one waits.
  const onKeyDown = (e: KeyboardEvent) => {
    const field = e.target as HTMLElement
    if (e.key === 'Escape') { e.preventDefault(); onCancel() }
    else if (e.key === 'Enter' && field.tagName === 'INPUT') { e.preventDefault(); setTimeout(() => { if (field.getAttribute('aria-invalid') !== 'true') last.current() }) }
  }
  return (
    <div data-own-enter="" onKeyDown={onKeyDown} className="flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-row bg-surface-2 px-2 py-1">
      {!unknown && <DateInput value={day} max={todayStr()} onChange={setDay} aria-label="Watched on" className="input w-[8rem] tabular-nums" />}
      <SwitchLine dense on={unknown} onChange={setUnknown} label="Unknown" tip="Unknown date — watched, but not when" className="whitespace-nowrap" />
      <span className="ml-auto flex items-center gap-1">
        <IconButton label="Cancel" onClick={onCancel}><X /></IconButton>
        <Button size="sm" variant="primary" icon={<Check />} disabled={!valid} aria-label={saveLabel} title={saveLabel} className="px-2.5" onClick={save} />
      </span>
    </div>
  )
}

/**
 * Every watch of one episode or movie with its own date (migration 149): change
 * one's date, delete one (the one delete flow, with Undo), add one. Each
 * change reaches Trakt as that one play — the others keep theirs. Before 149
 * (`editable` false) it only shows the plays at the one date the app kept. A
 * placeholder — the one date the app kept, copied once per play, not linked to
 * Trakt's play yet — says it waits for Trakt's dates and can't be changed or
 * deleted until Trakt's whole history has been read (which play it stands
 * for isn't known; the database refuses it too).
 */
export function WatchesSheet({ title, target, watches, editable, traktWaits = false, busy, onClose, onAdd, onSetDate, onRemove }: {
  title: string
  target: 'movie' | 'episode'
  watches: readonly Watch[]
  editable: boolean
  traktWaits?: boolean
  busy?: boolean
  onClose: () => void
  onAdd: (at: string | null) => Promise<unknown>
  onSetDate: (watch: Watch, at: string | null) => Promise<unknown>
  onRemove: (watch: Watch) => Promise<unknown>
}) {
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const list = sortWatches(watches)
  const waiting = list.filter(w => isPlaceholder(w, traktWaits)).length
  const run = async (p: Promise<unknown>) => { await p; setEditing(null) }

  return (
    <ModalShell
      onClose={onClose}
      size="xs"
      title={title}
      subtitle={list.length === 1 ? 'Watched once' : `${list.length} watches`}
      footer={
        <div className="flex justify-between gap-2">
          {editable && editing !== 'new'
            ? <Button variant="ghost" icon={<Plus />} disabled={busy} onClick={() => setEditing('new')} tip="Watch — add one">Watch</Button>
            : <span />}
          <Button variant="primary" onClick={onClose}>Done</Button>
        </div>
      }
    >
      <div className="flex flex-col gap-1">
        <RowList className="flex flex-col gap-1">
        {list.map((w, i) => editing === w.id ? (
          <WatchDateEditor key={w.id} start={w.watched_at} target={target} saveLabel="Save"
            onCancel={() => setEditing(null)} onSave={at => { void run(onSetDate(w, at)) }} />
        ) : (
          <div key={w.id} className="flex min-h-[40px] items-center gap-2 rounded-row px-2 hover:bg-surface-hover">
            <span className="w-6 shrink-0 text-micro font-semibold tabular-nums text-fg-faint">{i + 1}.</span>
            <span className="min-w-0 flex-1 text-body tabular-nums text-fg">
              {watchDate(w)}
              {isPlaceholder(w, traktWaits) && <span className="ml-2 text-meta text-fg-muted">waiting for Trakt's dates</span>}
            </span>
            {editable && !isPlaceholder(w, traktWaits) && (
              <RowMenu label={`More for watch ${i + 1}`} className="-mr-1 shrink-0">{() => (
                <MenuItems anchor="bottom end" className="menu w-44 [--anchor-gap:4px]">
                  <MenuItem disabled={busy}><button type="button" onClick={() => setEditing(w.id)} className="menu-item data-[disabled]:opacity-40"><Pencil aria-hidden className="h-4 w-4" />Change date</button></MenuItem>
                  <div className="menu-sep" />
                  <MenuItem disabled={busy}><button type="button" onClick={() => { void onRemove(w) }} className="menu-item is-danger data-[disabled]:opacity-40"><Trash2 aria-hidden className="h-4 w-4" />Delete</button></MenuItem>
                </MenuItems>
              )}</RowMenu>
            )}
          </div>
        ))}
        </RowList>
        {editing === 'new' && (
          <WatchDateEditor start={null} target={target} saveLabel="Add"
            onCancel={() => setEditing(null)} onSave={at => { void run(onAdd(at)) }} />
        )}
        <p className="mt-1 px-2 text-meta text-fg-muted">
          {!editable
            ? 'The app kept one date for every play here; each watch with its own date comes with the next update.'
            : waiting
              ? 'The app kept one date for every play here. Until the Trakt syncs have read your whole Trakt history, those can\'t be changed or removed; the read gives each the date of its Trakt play where it finds one.'
              : 'Each watch keeps its own date, here and on Trakt — a change moves only that one.'}
        </p>
      </div>
    </ModalShell>
  )
}
