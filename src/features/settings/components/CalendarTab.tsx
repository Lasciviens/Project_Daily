import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { CalendarDays, ChevronRight, LayoutList } from 'lucide-react'
import { Button, Card, CardHeader, PageBoard, Switch, TonePill, Truncate, cx } from '../../../shared/ui'
import {
  ALERT_CHOICES, ALERT_MAX, AREA_KEYS, AREA_LABEL, NOTES_MODES, alertLabel, areaProblem, areaSwitches, readCalendarPrefs,
  type AllDayAlert, type AreaKey, type AreaSwitch, type CalendarArea, type CalendarPrefs, type NotesMode,
} from '../../calendar/areas/calendarAreas'
import { Time24Field } from '../../../shared/components/plan-modal/fields'
import { AreaSwitchDialog } from './AreaSwitchDialog'
import { useCalendarPrefs, useSaveCalendarPrefs, useSaveShowMarks } from '../../calendar/areas/useCalendarPrefs'
import { useICloudStatus, useSetupICloudCalendars } from '../../calendar/icloud/useICloud'
import { ImportCalendarsCard } from '../../calendar/imports/ImportCalendarsCard'
import { useRememberedFlag } from '../../../shared/hooks/useLayoutMemory'
import { CALENDAR_SETTINGS_BOARD, type CalendarSettingsSection } from '../settingsBoards'
import { Select } from '../../../shared/components/Select'

// Settings → Calendar (owner, 29.10.2026: "Add those to the settings as well,
// and other settings that you are coding but I couldn't change without asking
// you"). The app's calendars in Apple Calendar, one per area: name, emoji,
// colour, default alert and on/off (2b-2: turning one on moves its items into
// Apple Calendar, AreaSwitchDialog; Apple is the only calendar since 208).
// docs/features/calendar-plan.md. A short view first (owner, 10.11.2026: "a
// short view first, with the details when a part is opened"): one line per
// area — its colour, emoji, name and its state — that
// opens its settings; the same for every Apple Calendar event. Under it, while
// iCloud is connected, the iPhone calendars that come into the app (moved here
// from Subscriptions on 11.12.2026: the lead's proposal "Move it to Calendar
// (Recommended)", which the owner chose). Then the item screen's own choice:
// whether every row shows where its field goes.

const sameDoc = (a: CalendarPrefs, b: CalendarPrefs) => JSON.stringify(a) === JSON.stringify(b)

function AreaRow({ areaKey, area, locked, ready, icloudOff, failure, open, onOpen, onChange }: {
  areaKey: AreaKey
  area: CalendarArea
  /** Its settings show (one area at a time). */
  open: boolean
  onOpen: () => void
  /** The saved settings aren't loaded yet: an edit now would be made on the defaults. */
  locked: boolean
  ready: boolean | undefined
  /** iCloud says it is not connected: an area in use says so, never "Apple Calendar". */
  icloudOff: boolean
  failure: string | undefined
  onChange: (next: CalendarArea) => void
}) {
  const problem = areaProblem(area)
  const label = AREA_LABEL[areaKey]
  const off = locked || !area.enabled
  // Any whole number of minutes: a saved value that isn't a quick pick opens as Custom.
  const [customPicked, setCustom] = useState(false)
  const custom = customPicked || !ALERT_CHOICES.includes(area.alertMinutes)
  return (
    <li className="flex flex-col gap-1.5 border-t border-line py-1.5 first:border-t-0 first:pt-0">
      <button type="button" onClick={onOpen} aria-expanded={open}
        className="-mx-1.5 flex min-h-10 items-center gap-2 rounded-control px-1.5 text-left hover:bg-surface-hover">
        <span aria-hidden className="h-3 w-3 shrink-0 rounded-full" style={{ background: area.color }} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-meta font-semibold text-fg-2">{label}</span>
          <Truncate className="text-meta text-fg-muted">{`${area.emoji ? `${area.emoji} ` : ''}${area.name} · ${!area.enabled ? 'not in use' : icloudOff ? 'iCloud not connected' : 'Apple Calendar'}`}</Truncate>
        </span>
        {!area.enabled ? <TonePill tone="neutral">Off</TonePill>
          : failure ? <TonePill tone="danger">Not made</TonePill>
          : ready ? <TonePill tone="success">Calendar ready</TonePill>
          : ready === false ? <TonePill tone="neutral">No calendar yet</TonePill> : null}
        <ChevronRight aria-hidden className={cx('h-4 w-4 shrink-0 text-fg-faint transition-transform motion-reduce:transition-none', open && 'rotate-90')} />
      </button>
      {(problem || failure) && !open && <p role="alert" className="text-meta text-danger">{problem ?? failure}</p>}
      {open && <>
      <div className="flex items-center gap-2">
        <input type="color" value={area.color} aria-label={`${label} colour`} disabled={off}
          onChange={e => onChange({ ...area, color: e.target.value.toUpperCase() })}
          className="h-9 w-9 shrink-0 cursor-pointer rounded-control border border-line bg-surface p-0.5 disabled:opacity-50" />
        <input className="input w-12 shrink-0 text-center" value={area.emoji} aria-label={`${label} emoji`} disabled={off}
          onChange={e => onChange({ ...area, emoji: e.target.value })} />
        <input className="input min-w-0 max-w-md flex-1" value={area.name} aria-label={`${label} calendar name`} disabled={off}
          onChange={e => onChange({ ...area, name: e.target.value })} />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <label className="flex items-center gap-1.5 text-meta text-fg-2">
          Alert
          <Select className="select w-auto" value={custom ? 'custom' : area.alertMinutes === null ? 'none' : String(area.alertMinutes)} disabled={off}
            onChange={e => {
              const v = e.target.value
              if (v === 'custom') { setCustom(true); return }
              setCustom(false)
              onChange({ ...area, alertMinutes: v === 'none' ? null : Number(v) })
            }}>
            {ALERT_CHOICES.map(m => <option key={m ?? 'none'} value={m === null ? 'none' : String(m)}>{alertLabel(m)}</option>)}
            <option value="custom">Custom…</option>
          </Select>
        </label>
        {custom && (
          <label className="flex items-center gap-1.5 text-meta text-fg-2">
            <input type="number" inputMode="numeric" min={0} max={ALERT_MAX} step={1} className="input w-20" aria-label={`${label} alert, minutes before`} disabled={off}
              value={area.alertMinutes ?? ''}
              onChange={e => onChange({ ...area, alertMinutes: e.target.value === '' ? null : Number(e.target.value) })} />
            <span className="whitespace-nowrap">min before</span>
          </label>
        )}
        <label className="flex items-center gap-1.5 text-meta text-fg-2">
          <input type="checkbox" className="h-4 w-4 accent-accent-500" checked={area.enabled} disabled={locked} onChange={e => onChange({ ...area, enabled: e.target.checked })} />
          In use
        </label>
      </div>
      {problem && <p role="alert" className="text-meta text-danger">{problem}</p>}
      {failure && <p role="alert" className="text-meta text-danger">{failure}</p>}
      </>}
    </li>
  )
}

const NOTES_LABEL: Record<NotesMode, string> = {
  'notes+link': 'Your notes + a link to the app', notes: 'Your notes only', link: 'A link to the app only', none: 'No notes',
}

/** For every event in Apple Calendar (2b-3): what its notes carry, and an all-day event's alert. */
function EveryEventRow({ notes, allDayAlert, locked, open, onOpen, onChange }: {
  notes: NotesMode
  allDayAlert: AllDayAlert | null
  locked: boolean
  open: boolean
  onOpen: () => void
  onChange: (next: Partial<Pick<CalendarPrefs, 'notes' | 'allDayAlert'>>) => void
}) {
  const when = allDayAlert ? (allDayAlert.dayBefore ? 'before' : 'day') : 'none'
  const alertText = !allDayAlert ? 'no all-day alert' : `all-day alert ${allDayAlert.dayBefore ? 'the day before' : 'on the day'} at ${allDayAlert.time}`
  return (
    <div className="mt-1.5 flex flex-col gap-1.5 border-t border-line pt-1.5">
      <button type="button" onClick={onOpen} aria-expanded={open}
        className="-mx-1.5 flex min-h-10 items-center gap-2 rounded-control px-1.5 text-left hover:bg-surface-hover">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-meta font-semibold text-fg-2">Every Apple Calendar event</span>
          <Truncate className="text-meta text-fg-muted">{`${NOTES_LABEL[notes]} · ${alertText}`}</Truncate>
        </span>
        <ChevronRight aria-hidden className={cx('h-4 w-4 shrink-0 text-fg-faint transition-transform motion-reduce:transition-none', open && 'rotate-90')} />
      </button>
      {open && <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <label className="flex items-center gap-1.5 text-meta text-fg-2">
          Notes
          <Select className="select w-auto" value={notes} disabled={locked} onChange={e => onChange({ notes: e.target.value as NotesMode })}>
            {NOTES_MODES.map(m => <option key={m} value={m}>{NOTES_LABEL[m]}</option>)}
          </Select>
        </label>
        <label className="flex items-center gap-1.5 text-meta text-fg-2">
          All-day alert
          <Select className="select w-auto" value={when} disabled={locked}
            onChange={e => {
              const v = e.target.value
              onChange({ allDayAlert: v === 'none' ? null : { dayBefore: v === 'before', time: allDayAlert?.time ?? '09:00' } })
            }}>
            <option value="none">None</option>
            <option value="day">On the day</option>
            <option value="before">The day before</option>
          </Select>
        </label>
        {allDayAlert && (
          <span className="flex items-center gap-1.5 text-meta text-fg-2">
            at
            <Time24Field size="sm" value={allDayAlert.time} locked={locked} onChange={time => onChange({ allDayAlert: { ...allDayAlert, time } })} />
          </span>
        )}
      </div>
      <p className="text-micro text-fg-muted">Every event still links to its day in the app. Alert "None" asks the iPhone not to add its default alert.</p>
      </>}
    </div>
  )
}

function AreasCard() {
  const { prefs, loaded, failed, retry } = useCalendarPrefs()
  const save = useSaveCalendarPrefs()
  const status = useICloudStatus()
  const setup = useSetupICloudCalendars()
  // Only the areas edited here, over the saved ones: a refetch never loses an edit, an edit never resets another area.
  const [edits, setEdits] = useState<Partial<Record<AreaKey, CalendarArea>>>({})
  // The settings for every event (2b-3), edited the same way: only what was changed, over the saved ones.
  const [look, setLook] = useState<Partial<Pick<CalendarPrefs, 'notes' | 'allDayAlert'>>>({})
  const form: CalendarPrefs = {
    areas: { ...prefs.areas, ...edits },
    notes: look.notes ?? prefs.notes,
    allDayAlert: 'allDayAlert' in look ? look.allDayAlert ?? null : prefs.allDayAlert,
  }
  const dirty = !sameDoc(readCalendarPrefs(form), readCalendarPrefs(prefs))
  const invalid = AREA_KEYS.some(k => areaProblem(form.areas[k]))
  const connected = status.data?.connected === true
  const ready = (k: AreaKey) => !!status.data?.areas?.[k]?.ready
  const missing = AREA_KEYS.some(k => form.areas[k].enabled && !ready(k))
  const failures = new Map((setup.data?.areas ?? []).filter(a => a.state === 'failed').map(a => [a.area, a.detail ?? 'iCloud did not take it']))
  const busy = save.isPending || setup.isPending
  // An area turned on while iCloud is connected (2b-2): moving its items into Apple Calendar is asked about first.
  const switches = loaded && connected ? areaSwitches(prefs, readCalendarPrefs(form)) : []
  const [switching, setSwitching] = useState<AreaSwitch[] | null>(null)
  // The short view: one part's settings open at a time.
  const [opened, setOpened] = useState<AreaKey | 'every' | null>(null)
  const openPart = (k: AreaKey | 'every') => setOpened(o => (o === k ? null : k))

  // One action: save what changed, then bring Apple Calendar up to date with it.
  function apply() {
    if (switches.length) { setSwitching(switches); return }
    if (!dirty) { setup.mutate(); return }
    save.mutate({ base: prefs, next: readCalendarPrefs(form) }, {
      onSuccess: () => {
        setEdits({})
        setLook({})
        if (connected) setup.mutate()
      },
    })
  }

  // Each label with its tip (owner's report, 07.12.2026: "“Update Apple Calendar” [9] what does it do?"): what it sends,
  // and that iPhone events come in through the iPhone calendars card, never through this button. The label is 1–2 words,
  // the full sentence its tip (owner, 24.11.2026: short buttons).
  const notIn = 'It doesn’t bring iPhone events in — that’s the iPhone calendars card.'
  const [label, tip] = switches.length ? ['Move…', 'Move: first shows what moves, then saves your changes and moves the items of the areas you turned on into Apple Calendar.']
    : !connected ? ['Save', 'Save: keeps these settings in the app. They reach Apple Calendar once iCloud is connected.']
    : dirty ? ['Save', `Save and update Apple Calendar: saves your changes, then puts them on the app’s own calendars on the iPhone. ${notIn}`]
    : missing ? ['Create', `Create in Apple Calendar: makes the app’s missing calendars on the iPhone, and the events waiting for them go next. ${notIn}`]
    : ['Update', `Update Apple Calendar: puts these names and colours on the app’s own calendars on the iPhone, and the events still waiting go next. ${notIn}`]

  return (
    <Card>
      <CardHeader icon={<CalendarDays />} title="The app's calendars" subtitle="In Apple Calendar through iCloud, one per area." />
      {failed ? (
        <div className="flex items-center gap-2">
          <p role="alert" className="text-meta text-danger">The calendar settings could not be loaded.</p>
          <Button size="sm" onClick={() => retry()}>Retry</Button>
        </div>
      ) : (
        <>
          <ul className="flex flex-col">
            {AREA_KEYS.map(k => (
              <AreaRow key={k} areaKey={k} area={form.areas[k]} locked={!loaded} ready={connected ? ready(k) : undefined} icloudOff={status.data?.connected === false}
                failure={failures.get(k)} open={opened === k} onOpen={() => openPart(k)}
                onChange={next => setEdits(e => ({ ...e, [k]: next }))} />
            ))}
          </ul>
          <EveryEventRow notes={form.notes} allDayAlert={form.allDayAlert} locked={!loaded} open={opened === 'every'} onOpen={() => openPart('every')}
            onChange={next => setLook(l => ({ ...l, ...next }))} />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="primary" disabled={!loaded || invalid || (!dirty && !connected) || status.isLoading} loading={busy} onClick={apply} tip={tip}>
              {label}
            </Button>
            {status.isError ? (
              // Never "connect again" on a failed read: Apple shows a password only once.
              <span className="flex items-center gap-2">
                <span role="alert" className="text-meta text-danger">The iCloud connection could not be read.</span>
                <Button size="sm" onClick={() => status.refetch()}>Retry</Button>
              </span>
            ) : status.data?.connected === false && (
              <p role="status" className="text-meta text-warn">
                iCloud not connected: nothing reaches Apple Calendar, and items in an area in use wait in the app. Connect iCloud in <Link to={{ search: '?tab=subscriptions' }} className="text-accent-600 underline">Settings → Subscriptions</Link>.
              </p>
            )}
          </div>
          {!setup.data && status.data?.lastError && <p role="alert" className="mt-2 text-meta text-danger">Last problem: {status.data.lastError}</p>}
        </>
      )}
      {switching && (
        <AreaSwitchDialog previous={prefs} next={readCalendarPrefs(form)} switches={switching} icloudConnected={connected} onClose={() => setSwitching(null)}
          onDone={() => { setSwitching(null); setEdits({}); setLook({}) }} />
      )}
    </Card>
  )
}

/** The item screen (New Item / Edit Item): whether every row carries a mark for where its field goes. Saved at once. */
function ItemScreenCard() {
  const { prefs, loaded } = useCalendarPrefs()
  const save = useSaveShowMarks()
  const on = save.isPending && save.variables ? save.variables.showMarks : prefs.showMarks
  return (
    <Card>
      <CardHeader icon={<LayoutList />} title="The item screen" subtitle="New Item and Edit Item, wherever they open." />
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-body font-medium text-fg-2">Show where each field goes</p>
          <p className="text-meta text-fg-muted">Apple's, Google's or the app's mark on each row (Google: Google Tasks). The Calendar row always shows its own.</p>
        </div>
        <Switch on={on} label="Show where each field goes" disabled={!loaded || save.isPending}
          onChange={showMarks => save.mutate({ base: prefs, showMarks })} />
      </div>
    </Card>
  )
}

/** The iPhone calendars (docs/features/icloud-import.md §7), only while iCloud is connected; not connected, the areas
 *  card's line links to Subscriptions. While the connection is read, the card keeps its room if it showed last time. */
function IphoneCalendars() {
  const status = useICloudStatus()
  const connected = status.data?.connected === true
  const room = useRememberedFlag('settings:iphone-calendars', connected, !status.isLoading && !status.isError)
  if (connected) return <ImportCalendarsCard />
  return status.isLoading && room ? <ImportCalendarsCard waiting /> : null
}

export function CalendarTab() {
  const sections: Record<CalendarSettingsSection, ReactNode> = { areas: <AreasCard />, iphone: <IphoneCalendars />, itemScreen: <ItemScreenCard /> }
  return <PageBoard sections={sections} layout={CALENDAR_SETTINGS_BOARD} stackClassName="max-w-2xl" />
}
