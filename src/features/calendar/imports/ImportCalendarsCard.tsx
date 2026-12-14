import { useEffect, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ChevronDown, ChevronRight, RotateCcw, Send, Smartphone, Trash2, Undo2 } from 'lucide-react'
import { Button, Card, CardHeader, KeepRoom, Skeleton, Switch, TonePill, Truncate, cx } from '../../../shared/ui'
import { FieldSelect, type FieldChoice } from '../../../shared/components/FieldSelect'
import { HoverPeek } from '../../../shared/components/HoverPeek'
import { CATEGORY_LABELS } from '../../../shared/components/plan-modal/planModal.config'
import { confirmDelete } from '../../../shared/modals/deleteFlow'
import { entityModal } from '../../../shared/modals/useEntityModal'
import { formatDateTime } from '../../../shared/utils/dateFormat'
import type { TimeBlockCategory } from '../../daily/types'
import { FreshSignInNote } from '../icloud/FreshSignInNote'
import { isFreshSignInRefusal } from '../icloud/freshSignIn'
import { useFreshNow } from '../icloud/useICloud'
import {
  IMPORT_CATEGORIES, SERIES_UNSUPPORTED_TEXT, calendarFacts, calendarOrder, seriesFromParam, seriesGroups, shareMarks,
  skippedLines, skippedTotal, tickState, unsupportedReason, type ImportCalendar, type ImportList, type ImportSeries,
} from './importCardRules'
import { useHeldRelease, useImportCategory, useImportList, usePickImportCalendar } from './useImport'
import { useHeldDelete, useUndoHeldDelete } from './useHeldDelete'
import { useSeriesAnswer } from './useSeriesAnswer'
import { SeriesSheet } from './SeriesSheet'

// Settings → Calendar → iPhone calendars: the iPhone calendars that come into the app (docs/features/icloud-import.md
// §7; owner, 07.12.2026: "take everything from apple calendar, it should be editible"). Here a calendar is picked, its
// category chosen, held deletes answered and repeating events listed; connect, disconnect and the connection's status
// stay on Subscriptions' Apple Calendar card, which links here. It moved from that card to the Calendar tab on
// 11.12.2026 (the lead's proposal "Move it to Calendar (Recommended)", which the owner chose). Turning a calendar off
// only hides its items (D8). `?series=<uuid>` (a notice's address) opens the series sheet.

const CATEGORY_CHOICES: FieldChoice<TimeBlockCategory>[] = IMPORT_CATEGORIES.map(c => ({ value: c, label: CATEGORY_LABELS[c] }))

/** The pills' words in full (owner-critic #11: a tooltip, not a line of its own under each calendar). */
const PILL_TIPS: Record<'Shared' | 'Read-only', string> = {
  Shared: 'Shared: a calendar someone shared with you · they see the changes made in it',
  'Read-only': 'Read-only · change its events on the iPhone',
}

/** A calendar's own colour, as on the iPhone (the owner's data, not a theme colour). */
function ColorDot({ color }: { color: string | null }) {
  return <span aria-hidden className={cx('inline-block h-2.5 w-2.5 shrink-0 rounded-full', !color && 'bg-fg-faint')} style={color ? { backgroundColor: color } : undefined} />
}

function SkippedPeek({ c }: { c: ImportCalendar }) {
  const total = skippedTotal(c.skipped)
  if (!total) return null
  return (
    <HoverPeek label={`${total} not brought in: why`} className="text-meta text-fg-muted underline decoration-dotted underline-offset-2"
      trigger={`${total} not brought in`}>
      <ul className="flex flex-col gap-0.5 text-meta text-fg-2">
        {skippedLines(c.skipped).map(l => <li key={l.key}><span className="tabular-nums">{l.count}</span> · {l.label}</li>)}
      </ul>
    </HoverPeek>
  )
}

function CalendarRow({ c, pickedCount, max, busy, onTick, onCategory, note }: {
  c: ImportCalendar; pickedCount: number; max: number; busy: boolean
  onTick: (c: ImportCalendar, on: boolean) => void
  onCategory: (c: ImportCalendar, category: TimeBlockCategory) => void
  /** The password note, when this row's switch asked for it: shown under the row that was tapped. */
  note?: ReactNode
}) {
  const tick = tickState(c, pickedCount, max)
  // Read-only is any calendar the account can't write, a share or not: its pill says so for both. A fact, not a
  // problem: a neutral pill (THEME §2.4 — warn is for what needs attention).
  const marks = c.readOnly && !c.shared ? ['Read-only'] : shareMarks(c)
  const facts = calendarFacts(c, formatDateTime)
  return (
    <li className="flex flex-col gap-0.5 py-1.5 first:pt-0" data-calendar={c.id}>
      <div className="flex min-w-0 items-center gap-2">
        <span title={tick.tip} className="flex shrink-0">
          <Switch size="sm" on={c.picked} disabled={busy || !tick.enabled} label={`Bring in ${c.name}`} onChange={on => onTick(c, on)} />
        </span>
        <ColorDot color={c.color} />
        <Truncate className={cx('min-w-0 flex-1 text-body', c.picked ? 'text-fg' : 'text-fg-2')}>{c.name}</Truncate>
        <span title={c.area ? 'Category: its area’s, set in Settings → Calendar' : 'Category of the events it brings in from now on'} className="flex shrink-0">
          <FieldSelect label={`Category of ${c.name}`} value={c.category} options={CATEGORY_CHOICES} disabled={busy || !!c.area}
            onChange={v => onCategory(c, v)} buttonClassName="btn-ghost btn-sm gap-1 !px-2 data-[open]:bg-surface-hover disabled:opacity-60">
            {shown => (
              <>
                <span className="text-meta">{shown?.label ?? 'Other'}</span>
                {!c.area && <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-faint" />}
              </>
            )}
          </FieldSelect>
        </span>
      </div>
      {(marks.length > 0 || facts.length > 0 || c.area || skippedTotal(c.skipped) > 0) && (
        <div className="ml-[3.25rem] flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-meta text-fg-muted">
          {c.area && <span title="App calendar: one of the app’s own “Lasci · …” calendars; its category is its area’s" className="flex"><TonePill tone="neutral">App calendar</TonePill></span>}
          {marks.map(m => m === 'Shared' || m === 'Read-only'
            ? <span key={m} title={PILL_TIPS[m]} className="flex"><TonePill tone={m === 'Read-only' ? 'neutral' : 'info'}>{m}</TonePill></span>
            : <Truncate key={m} className="max-w-[10rem]">{m}</Truncate>)}
          {/* Each fact whole, its dot after it: the line wraps between facts, never inside "read 08.12.2026 00:45". */}
          {facts.map((f, i) => (
            <span key={f} className="whitespace-nowrap">{f}{i < facts.length - 1 && <span aria-hidden className="ml-1.5">·</span>}</span>
          ))}
          <SkippedPeek c={c} />
        </div>
      )}
      {c.problem && <p role="alert" className="ml-[3.25rem] text-meta text-danger">{c.problem}</p>}
      {note}
    </li>
  )
}

/** Deletes held back, both ways: the app's own past the 20 an hour (Send them to the iPhone), and a calendar's
 *  removals on the iPhone (Delete the items in the app too, with Undo). Keep is the other answer to both. */
function HeldRows({ list, busy, onRelease, onKeep }: {
  list: ImportList; busy: boolean
  onRelease: (calendarId: string | null, n: number, name: string | null) => void
  onKeep: (calendarId: string | null) => void
}) {
  const rows = [
    ...(list.held.out > 0 ? [{ id: null, name: null, n: list.held.out, text: `${list.held.out} app delete${list.held.out === 1 ? '' : 's'} held · over 20 an hour` }] : []),
    ...list.calendars.filter(c => c.heldRemovals).map(c => ({ id: c.id, name: c.name, n: c.heldRemovals!, text: `${c.heldRemovals} removed on the iPhone at once` })),
  ]
  if (!rows.length) return null
  return (
    <ul aria-label="Held deletes" className="mt-1 flex flex-col gap-1.5 first:mt-0">
      {rows.map(r => (
        <li key={r.id ?? 'app'} role="alert" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-control bg-surface-2 px-2.5 py-1">
          <span className="flex min-w-[10rem] flex-1 flex-col text-meta text-warn">
            {r.name && <Truncate className="font-semibold">{r.name}</Truncate>}
            <span>{r.text}</span>
          </span>
          <span className="flex shrink-0 gap-1">
            {r.id ? (
              <Button size="sm" icon={<Trash2 />} disabled={busy} onClick={() => onRelease(r.id, r.n, r.name)}
                tip="Delete: these items go from the app too · Undo puts them back">Delete</Button>
            ) : (
              <Button size="sm" icon={<Send />} disabled={busy} onClick={() => onRelease(r.id, r.n, r.name)}
                tip="Send: these deletes go to the iPhone">Send</Button>
            )}
            <Button size="sm" variant="ghost" icon={<Undo2 />} disabled={busy} onClick={() => onKeep(r.id)}
              tip={r.id ? 'Keep: the items stay in the app' : 'Keep: nothing is deleted on the iPhone; the events come back'}>Keep</Button>
          </span>
        </li>
      ))}
    </ul>
  )
}

function SeriesRows({ list, onOpen }: { list: ImportList; onOpen: (s: ImportSeries) => void }) {
  const { waiting, declined } = seriesGroups(list.series)
  const ask = useSeriesAnswer()
  const name = (s: ImportSeries) => list.calendars.find(c => c.id === s.calendarId)?.name ?? ''
  if (!waiting.length && !declined.length) return null
  return (
    <div className="mt-2 flex flex-col gap-2">
      {waiting.length > 0 && (
        <div>
          <p className="section-label">Repeating events to answer · {waiting.length}</p>
          <ul className="mt-0.5 flex flex-col divide-y divide-line">
            {waiting.map(s => (
              <li key={s.id}>
                <button type="button" onClick={() => onOpen(s)} title={`${s.summary}: open to accept or decline`}
                  className="press-feedback flex w-full min-w-0 items-center gap-2 py-1.5 text-left">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <Truncate className="text-body text-fg">{s.summary}</Truncate>
                    <Truncate className={cx('text-meta', s.unsupported ? 'text-warn' : 'text-fg-muted')}>
                      {`${name(s)} · ${s.unsupported ? SERIES_UNSUPPORTED_TEXT : s.words ?? ''}`}
                    </Truncate>
                  </span>
                  <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-fg-faint" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {declined.length > 0 && (
        <div>
          <p className="section-label">Declined · {declined.length}</p>
          <ul className="mt-0.5 flex flex-col divide-y divide-line">
            {declined.map(s => (
              <li key={s.id} className="flex min-w-0 items-center gap-2 py-1">
                <span className="flex min-w-0 flex-1 flex-col">
                  <Truncate className="text-body text-fg-2">{s.summary}</Truncate>
                  <Truncate className="text-meta text-fg-muted">{`${name(s)} · ${s.unsupported ? unsupportedReason(s.unsupported) : s.words ?? ''}`}</Truncate>
                </span>
                <Button size="sm" variant="ghost" icon={<RotateCcw />} loading={ask.isPending && ask.variables?.id === s.id} disabled={ask.isPending}
                  onClick={() => ask.mutate({ id: s.id, answer: 'ask' })} tip="Ask again: put it back with the repeating events to answer">Ask again</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** The `?series=` a notice opens: checked as a uuid and among the list's series; a stale one is dropped. */
function useSeriesParam(list: ImportList | undefined, loaded: boolean) {
  const [params, setParams] = useSearchParams()
  const asked = params.get('series')
  const series = seriesFromParam(asked, list)
  useEffect(() => {
    if (asked !== null && loaded && !series) setParams(p => { const n = new URLSearchParams(p); n.delete('series'); return n }, { replace: true })
  }, [asked, loaded, series, setParams])
  const open = (id: string | null) => setParams(p => {
    const n = new URLSearchParams(p)
    if (id) n.set('series', id); else n.delete('series')
    return n
  }, { replace: !id })
  return { series, open }
}

/** `waiting`: the iCloud connection is still being read (Settings → Calendar shows the card only while connected): the
 *  card keeps its room and reads nothing yet. */
export function ImportCalendarsCard({ waiting = false }: { waiting?: boolean }) {
  const q = useImportList({ enabled: !waiting })
  const list = q.data
  const pick = usePickImportCalendar()
  const category = useImportCategory()
  const held = useHeldRelease()
  const heldDelete = useHeldDelete()
  const undoHeld = useUndoHeldDelete()
  // Bringing a calendar in, and Delete or Send for held deletes, act in the owner's name: a password sign-in in the last
  // 10 minutes (the server checks the same). Asked at the tap from the session's token now; when it is missing, the
  // password is asked right here and the tap runs again once it is confirmed.
  const freshNow = useFreshNow()
  // `at`: the calendar whose switch asked (the note shows under that row, where the tap was); none: above the held rows.
  const [needFresh, setNeedFresh] = useState<null | { kind: 'pick' | 'delete' | 'send'; retry: () => void; at?: string }>(null)
  const { series, open } = useSeriesParam(list, !!list && !q.isFetching)
  const busy = pick.isPending || category.isPending || held.isPending || heldDelete.isPending

  /** True when the action may go now; else the password is asked and `retry` runs after it. */
  async function freshOr(kind: 'pick' | 'delete' | 'send', retry: () => void, at?: string): Promise<boolean> {
    // A failed read of the session lets the tap through: the server checks it again and says why it refused.
    if (await freshNow().catch(() => true)) { setNeedFresh(null); return true }
    setNeedFresh({ kind, retry, at })
    return false
  }
  /** The server refused for an old sign-in (the phone thought it fresh): the password is asked all the same. */
  const askOnRefusal = (kind: 'pick' | 'delete' | 'send', retry: () => void, at?: string) => (e: unknown) => {
    if (isFreshSignInRefusal(e)) setNeedFresh({ kind, retry, at })
  }

  async function tick(c: ImportCalendar, on: boolean) {
    if (on && !(await freshOr('pick', () => void tick(c, true), c.id))) return
    if (!on) setNeedFresh(null)
    pick.mutate(on ? { calendarId: c.id, picked: true, category: c.category } : { calendarId: c.id, picked: false },
      { onError: askOnRefusal('pick', () => void tick(c, true), c.id) })
  }

  async function release(calendarId: string | null, n: number, name: string | null) {
    const again = () => void release(calendarId, n, name)
    if (!(await freshOr(calendarId ? 'delete' : 'send', again))) return
    const items = `${n} item${n === 1 ? '' : 's'}`
    if (calendarId) {
      // The one delete flow: the question, "N deleted · Undo", and an Undo that takes back the server's saves.
      await confirmDelete({
        title: `Delete ${items} in the app?`,
        message: `They were removed from "${name ?? 'the calendar'}" on the iPhone. Undo puts them back, here and on the iPhone.`,
        remove: () => heldDelete.mutateAsync({ calendarId }).catch(e => { askOnRefusal('delete', again)(e); throw e }),
        isEmpty: r => r.count === 0,
        canUndo: r => r.saves.length > 0,
        restore: r => undoHeld.mutateAsync(r.saves),
        // One save per item deleted; a past item stays in the app as a record (220: `released`).
        done: r => (r.saves.length >= r.count ? `${r.count} deleted` : `${r.saves.length} deleted · ${r.count - r.saves.length} past kept as records`),
      })
      return
    }
    const ok = await entityModal.confirm({
      title: `Delete ${n} event${n === 1 ? '' : 's'} on the iPhone?`,
      message: 'The events you deleted in the app go from Apple Calendar, on every device. This can’t be undone.',
      confirmLabel: 'Send',
      destructive: true,
    })
    if (ok) held.mutate({ calendarId, send: true }, { onError: askOnRefusal('send', again) })
  }

  const picked = list?.calendars.filter(c => c.picked).length ?? 0
  return (
    <Card aria-label="iPhone calendars">
      <CardHeader icon={<Smartphone />} title="iPhone calendars" subtitle="Bring their events into the app."
        action={list && <span className="text-meta tabular-nums text-fg-muted">{picked} of {list.max} in</span>} />
      {/* The list keeps the room it took last time while it is read again (it reads the iCloud home: slow). */}
      <KeepRoom ids="settings:iphone-calendars:list" loading={waiting || q.isLoading} remember={!q.isError}
        skeleton={(
          <div className="flex flex-col gap-2" aria-hidden>
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-4/5" />
          </div>
        )}>
        {q.isError || !list ? (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-meta text-danger">{q.error instanceof Error ? q.error.message : 'The iPhone calendars could not be read'}</p>
            <Button size="sm" onClick={() => q.refetch()} tip="Retry reading the iPhone calendars">Retry</Button>
          </div>
        ) : (
          <>
            {needFresh && !needFresh.at && (
              <FreshSignInNote className="mb-1" focus
                what={needFresh.kind === 'delete' ? 'deleting held items' : 'sending held deletes'}
                onConfirmed={() => { const { retry } = needFresh; setNeedFresh(null); retry() }} />
            )}
            {list.runProblem && <p role="alert" className="mb-1 text-meta text-danger">{list.runProblem}</p>}
            <HeldRows list={list} busy={busy} onRelease={(id, n, name) => void release(id, n, name)}
              onKeep={calendarId => held.mutate({ calendarId, send: false })} />
            {list.calendars.length === 0 ? (
              <p className="text-meta text-fg-2">No calendars found in iCloud.</p>
            ) : (
              <ul className="mt-1.5 flex flex-col divide-y divide-line first:mt-0">
                {calendarOrder(list.calendars).map(c => (
                  <CalendarRow key={c.id} c={c} pickedCount={picked} max={list.max} busy={busy} onTick={(cal, on) => void tick(cal, on)}
                    onCategory={(cal, v) => category.mutate({ calendarId: cal.id, category: v })}
                    note={needFresh?.at === c.id && (
                      <FreshSignInNote className="ml-[3.25rem] mt-1" focus what="bringing a calendar in"
                        onConfirmed={() => { const { retry } = needFresh; setNeedFresh(null); retry() }} />
                    )} />
                ))}
              </ul>
            )}
            <SeriesRows list={list} onOpen={s => open(s.id)} />
          </>
        )}
      </KeepRoom>
      <SeriesSheet series={series} calendar={list?.calendars.find(c => c.id === series?.calendarId) ?? null} onClose={() => open(null)} />
    </Card>
  )
}
