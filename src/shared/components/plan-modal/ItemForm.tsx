// ─────────────────────────────────────────────────────────────────────────────
//  UnifiedPlanModal — THE ONE FORM, drawn as the item screen (step 1 of
//  docs/features/item-screen-plan.md; owner, 10.11.2026). Pure view: reads
//  `form`, writes via `patch`; the title's quick add and the saving run in
//  UnifiedPlanModal. Grouped rows under Apple's headers:
//
//    [Title                                    ]         (quick add: Read as …)
//               Category                                 (every item; owner, 27.11.2026: "bring category to top")
//               Type · Movie / Show · Cinema · With · Cost · Seats · Booking   (Media's add-on fields, 215 — no
//               Game · On · With                          heading: the Category row is right above; DetailsSection.tsx;
//                                                         not a repeat's rule)
//    LOCATION   ⌖ Location · Travel Time                 (a slot: a time, a repeat or all day; a cinema trip's place
//                                                         is its Cinema row above — Location keeps Travel Time)
//    TIME       Date · All-day · Starts [Tue 10.11.2026] [17:30]
//               Ends [Tue 10.11.2026] [18:30] · the day's timeline · Time Zone · Repeat · End Repeat
//    OPTIONS    Calendar  Apple Calendar · busy  ·  List (a Google Task's)
//               Alert · Second Alert · Show As           (a slot)
//    DETAILS    URL (a slot) · Notes
//    PLANNING   Priority · Area · Labels · Deadline · Deadline time · Do it between
//               Delete Item                              (an edit)
//
//  Step 2's rows (Travel Time, the alerts, Show As, URL, End Repeat — 193) are
//  in CalendarFieldRows.tsx and EndRepeatRows.tsx; they show only where a slot
//  or a repeat keeps them (itemScreenRules.screenParts).
//
//  Every row may carry a mark for where its field goes (Settings → Calendar →
//  "Show where each field goes"); the Calendar row's mark always shows.
//  Editors open inside the list under their row, one at a time.
// ─────────────────────────────────────────────────────────────────────────────

import { useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ReadAsLine } from '../../../features/items/components/ReadAsLine'
import { EarlierField } from '../../../features/items/components/EarlierField'
import type { EarlierItem } from '../../../features/items/earlierItems'
import { effectiveGoogleTarget, hasGoogleTasks } from '../../../features/items/sheetRules'
import type { GoogleTarget } from '../../../features/items/itemTypes'
import type { CalendarApp } from '../../../features/items/itemRules'
import { AlertRows, ShowAsRow, TravelRow, UrlRow } from './CalendarFieldRows'
import { FieldMark, MarkHost } from './FieldMark'
import { FilledMark, FilledRows } from './FillMark'
import { cx } from '../../ui'
import { LINE, NoteRow, Section } from './ItemRows'
import { CalendarRow, GoogleListRow, ImportCalendarRow, ImportSendLine } from './OptionsSection'
import type { ImportMark } from '../../../features/calendar/imports/importCardRules'
import { CategoryRow, DetailsSection } from './DetailsSection'
import { JobSwitchRow } from '../../../features/items/components/JobSwitchRow'
import { detailsOf } from '../../../features/items/categoryDetails'
import { useCardMarks } from './cardMarks'
import { PlaceRow } from './PlaceRow'
import { PlanningSection } from './PlanningSection'
import { TimeSection, type PanelKey } from './TimeSection'
import { fieldGoes, screenParts, type PhoneScreen, type ScreenField } from './itemScreenRules'
import { isScheduleFieldHidden, isTaskFieldHidden, type RepeatAnchor } from './planModal.config'
import { shapeOf, withCalendarField, type PlanForm } from './planForm'
import type { PlanModalConfig } from './planModal.types'
import type { QuickAddResult } from '../../../features/items/quickAdd'
import type { TaskSection } from '../../../features/todo/types'
import { typingHints } from './fieldStyles'
import { useGrow } from '../../hooks/useGrow'

interface Props {
  form: PlanForm
  patch: (p: Partial<PlanForm>) => void
  config?: PlanModalConfig
  /** The title field's text (with quick add it may say more than the saved title). */
  typed: string
  onTitle: (text: string) => void
  /** What quick add read from `typed`, while it reads anything. */
  parse: QuickAddResult | null
  onKeepText: () => void
  /** A new item: earlier ones that fit its title are offered under it, and this takes the one picked (256). */
  onEarlier?: (item: EarlierItem) => void
  /** Enter in the title of a new item. */
  onTitleEnter?: () => void
  creating: boolean
  today: string
  nextTime: string
  /** The Calendar row's choice can be shown: Google (Tasks) is connected here, or the item's area is in Apple Calendar. */
  googleConnected: boolean
  /** Where the item's calendar event lives (the server's rule, worked out by the sheet). */
  calendarApp: CalendarApp
  /** Where an edit stays when this device can't show the choice (its saved target). */
  keptTarget?: GoogleTarget
  /** A repeating item opened on one of its days (its This day | All days is in the header). */
  occurrenceDate?: string | null
  /** Editing: a saved one-off doesn't turn into a repeat here, nor a saved repeat into a one-off. */
  savedKind?: 'one-off' | 'repeat'
  /** Editing a repeat: its saved start and what it counts from. */
  savedRepeat?: { start: string; anchor: RepeatAnchor | null }
  /** Editing an item with a day and time: the zone it was saved in (183; null = the home zone). */
  savedZone?: string | null
  exceptDates?: readonly string[]
  /** Settings → Calendar → "Show where each field goes". */
  showMarks: boolean
  /** Apple Calendar's notes carry the item's notes (Settings → Calendar → Every Apple Calendar event). */
  appleNotes: boolean
  /** Apple refused the item: why (the Calendar row's red dot), or null. */
  refused: string | null
  /** The item's own rows, left out of the timeline's "other things". */
  own: { blockId?: string | null; scheduleBlockId?: string | null }
  /** An edit: the last group's "Delete Item". */
  onDelete?: () => void
  deleting?: boolean
  /** Why the typed link can't be saved (planForm.urlProblem), or null. */
  urlIssue: string | null
  /** Why the End Repeat can't be saved (planForm.repeatEndIssue), or null. */
  endIssue: string | null
  /** ✨ (ItemFill.tsx): its button beside the title, its field or review line under it, the rows it filled. */
  fill?: { button: ReactNode; panel: ReactNode; rows: ReadonlySet<string> }
  /** An edit's task section (an undated task keeps it). */
  savedSection?: TaskSection | null
  /** An edit of a task (not a repeat's rule): Planning's Waiting for and Parent rows. */
  taskId?: string | null
  /** An iPhone event (220, P6: its mark, and how the screen draws it — itemScreenRules.phoneScreen); null otherwise. */
  phone?: { mark: ImportMark; screen: PhoneScreen; sending: boolean; onSend: (send: boolean) => void } | null
  /** The task (or repeat's day) is skipped: its On leave shows locked with its reason (227). */
  daySkipped?: boolean
  /** It may come back after done (256): an item of its own — no repeat's day, training session, project's task, subtask, link
   *  or iPhone event. */
  plain?: boolean
  /** An edit of a done or cancelled item: its after-done rule is shown, not changed. */
  closed?: boolean
}

/** What "Default" means on the Alert row where the item goes (193: null = the area's alert in Apple Calendar; nothing
 *  when it stays in the app). */
const DEFAULT_ALERT_HINT: Partial<Record<ReturnType<typeof fieldGoes>, string>> = {
  apple: "Its area's alert (Settings → Calendar)",
}

export function ItemForm({
  form, patch, config, typed, onTitle, parse, onKeepText, onEarlier, onTitleEnter, creating, today, nextTime, googleConnected, calendarApp, keptTarget,
  occurrenceDate, savedKind, savedRepeat, savedZone, exceptDates, showMarks, appleNotes, refused, own, onDelete, deleting,
  urlIssue, endIssue, savedSection, taskId, fill, phone, daySkipped, plain, closed,
}: Props) {
  // A read-only calendar's event (D10, IT021): the iPhone's fields (PHONE_FIELDS) show and can't change, and there is
  // no Delete — the reason is the heading's second line; the app's own (category, its add-on fields, labels,
  // priority) still change and save (D6/D7). An accepted series' All days: its time is the iPhone's (IT022).
  const readOnly = !!phone?.screen.readOnly
  const timeLocked = phone?.screen.timeLocked ?? null
  const titleId = useId()
  const readLine = useRef<HTMLDivElement>(null)
  // A menu's "Set parent…" or a Waiting chip opens the screen at that row's editor (config.openRow); "Move to list…"
  // opens the List row's own list (GoogleListRow openOnMount).
  const [open, setOpen] = useState<PanelKey | null>(config?.openRow && config.openRow !== 'list' ? config.openRow : null)
  const toggle = (k: PanelKey | null) => setOpen(o => (k === null || o === k ? null : k))
  const hideTask = (f: Parameters<typeof isTaskFieldHidden>[0]) => isTaskFieldHidden(f, config)
  const shape = shapeOf(form)
  const target = effectiveGoogleTarget(shape, form.googlePick)
  // Its area on Apple Calendar (Settings → Calendar, 2b-2): the row says where the event really goes.
  // A place and the calendar fields belong to a slot or a repeat (186, 193): a time, a repeat, or all day on a calendar.
  const { day, repeating, showGoogle, slotFields } = screenParts(form, {
    occurrenceDate, choiceShown: googleConnected, calendarHidden: isScheduleFieldHidden('gcal', config), target,
  })
  // Labels are a task's (180): a repeat's rule has none — its days are tasks the database makes — and a repeat's
  // day opened here ("This day") isn't loaded with its task's labels, so it doesn't show them.
  const showLabels = !repeating && !day && !hideTask('labels')
  // Every item has a category (a slot's or a repeat's; an item with no slot keeps it in its details, 215). Its add-on
  // fields belong to a task: a repeat's rule has none (its days are tasks the database makes).
  const showCategory = !isScheduleFieldHidden('category', config)
  const details = showCategory && !(repeating && !day) ? detailsOf(form.category) : null
  // A cinema trip's place is its Cinema row in the category's fields: Location then keeps only Travel Time.
  const cinema = !!details && form.category === 'media' && form.details.type === 'cinema'
  // A repeat's days go to the default list (156 stores no list per repeat).
  const showList = showGoogle && hasGoogleTasks(target) && !repeating && !hideTask('googleList')
  const marksTarget = showGoogle ? target : (keptTarget ?? 'none')
  const goes = (f: ScreenField) => fieldGoes(f, { target: marksTarget, calendarApp, dated: !!form.date || repeating, appleNotes, iphone: !!phone })
  const showNotes = !hideTask('notes')
  const hasPin = form.place?.lat !== undefined && form.place?.lon !== undefined
  // The title card has no heading to sit a banner beside: its mark joins the next card's (Location, else Time).
  const titleMarks = useCardMarks()

  return (
    <FilledRows rows={fill?.rows}><MarkHost on={showMarks}>
      <div className="flex flex-col gap-4 pb-1">
        <Section marksTo={titleMarks.register}>
          <Locked on={readOnly}>
            <div className="flex items-start gap-2 px-3.5 py-2">
              <label htmlFor={titleId} className="sr-only">Title</label>
              <TitleField id={titleId} value={typed} onChange={onTitle} autoFocus={creating} title={form.title} onEarlier={onEarlier} onEnter={onTitleEnter} below={readLine}
                placeholder={creating ? 'e.g. Gym 17:30 1h every Mon Wed Fri' : 'Title'} />
              {/* ✨ fills the iPhone's fields too: not on an event they can't change. */}
              {!readOnly && fill?.button}
              <FieldMark goes={goes('title')} row="Title" className="mt-1.5" />
            </div>
          </Locked>
          {!readOnly && fill?.panel}
          {parse && <div ref={readLine} className="px-3.5 pb-2"><ReadAsLine parse={parse} start={form.date ?? today} onKeepText={onKeepText} /></div>}
          {phone?.screen.line && <NoteRow>{phone.screen.line}</NoteRow>}
          {phone?.mark.confirmNeeded && !readOnly && (
            <ImportSendLine invitees={phone.mark.invitees} busy={phone.sending} onAnswer={phone.onSend} />
          )}
          {showCategory && <CategoryRow form={form} patch={patch} mark={<FieldMark goes={goes('own')} />} />}
          {/* My job (225): a saved Work repeat's rule — All days, never a day's. */}
          {showCategory && repeating && !day && savedKind === 'repeat' && own.scheduleBlockId && (
            <JobSwitchRow planId={own.scheduleBlockId} category={form.category} mark={<FieldMark goes={goes('own')} />} />
          )}
        </Section>

        {details && (
          // No heading of its own: the Category row right above names it. Its marks join the title card's.
          <Section marksTo={titleMarks.register}>
            <DetailsSection form={form} patch={patch} daySkipped={daySkipped} mark={<FieldMark goes={goes('own')} />}
              placeMark={<FieldMark goes={goes(slotFields ? 'place' : 'own')} row="Cinema" />} />
          </Section>
        )}

        {slotFields && (
          <Section title="Location" carried={titleMarks.marks}>
            <Locked on={readOnly}>
            {!cinema && <PlaceRow value={form.place} onChange={place => patch({ place, placeTouched: true })}
              mark={<><FilledMark row="Location" /><FieldMark goes={goes('place')} row="Location" /></>} />}
            <TravelRow minutes={form.travelMinutes} hasPin={hasPin} mark={<FieldMark goes={goes('travel')} />}
              onChange={travelMinutes => patch(withCalendarField(form, 'travelMinutes', travelMinutes))} />
            </Locked>
          </Section>
        )}

        <Section title="Time" carried={slotFields ? undefined : titleMarks.marks}>
          {timeLocked && !readOnly && <NoteRow>{timeLocked}</NoteRow>}
          <Locked on={!!timeLocked || readOnly}>
            <TimeSection
              form={form} patch={patch} today={today} nextTime={nextTime} config={config}
              occurrenceDate={occurrenceDate} savedKind={savedKind} savedRepeat={savedRepeat} savedZone={savedZone}
              exceptDates={exceptDates} target={target} goes={goes} own={own} endIssue={endIssue} savedSection={savedSection}
              taskId={taskId} plain={plain} closed={closed}
            />
          </Locked>
        </Section>

        {(showGoogle || slotFields) && (
          <Section title="Options">
            {phone ? <ImportCalendarRow mark={phone.mark} text={phone.screen.calendar} /> : showGoogle && (
              <CalendarRow shape={shape} target={target} app={calendarApp} dated={!!form.date || repeating} refused={refused}
                onPick={googlePick => patch({ googlePick })} />
            )}
            {showList && !phone && (
              <GoogleListRow
                value={form.googleListTitle} typing={form.shown.includes('list')} openOnMount={config?.openRow === 'list'}
                mark={<FieldMark goes={goes('list')} />}
                onPick={googleListTitle => patch({ googleListTitle, shown: form.shown.filter(r => r !== 'list') })}
                onNew={() => patch({ googleListTitle: '', shown: [...form.shown.filter(r => r !== 'list'), 'list'] })}
                onType={googleListTitle => patch({ googleListTitle })}
                onDone={() => patch({ shown: form.shown.filter(r => r !== 'list') })}
              />
            )}
            {slotFields && (
              <Locked on={readOnly}>
                <AlertRows alerts={form.alerts} allDay={!form.time} defaultHint={DEFAULT_ALERT_HINT[goes('alerts')]}
                  mark={<FieldMark goes={goes('alerts')} />} onChange={alerts => patch(withCalendarField(form, 'alerts', alerts))} />
                <ShowAsRow showAs={form.showAs} timedWithLength={!!form.time && !!form.duration} mark={<FieldMark goes={goes('showAs')} />}
                  onChange={showAs => patch(withCalendarField(form, 'showAs', showAs))} />
              </Locked>
            )}
          </Section>
        )}

        {(showNotes || slotFields) && (
          <Section title="Details">
            <Locked on={readOnly}>
            {slotFields && (
              <UrlRow url={form.url} problem={urlIssue} open={open} toggle={toggle}
                mark={<><FilledMark row="URL" /><FieldMark goes={goes('url')} row="URL" /></>}
                onChange={url => patch(withCalendarField(form, 'url', url))} />
            )}
            {showNotes && <NotesField value={form.notes} onChange={notes => patch({ notes })}
              mark={<><FilledMark row="Notes" className="mt-3" /><FieldMark goes={goes('notes')} row="Notes" className="mt-3" /></>} />}
            </Locked>
          </Section>
        )}

        <Section title="Planning">
          <PlanningSection form={form} patch={patch} open={open} toggle={toggle} config={config} today={today}
            showLabels={showLabels} goes={goes} taskId={repeating || day ? null : taskId} />
        </Section>

        {onDelete && !readOnly && (
          <Section>
            <button type="button" onClick={onDelete} disabled={deleting}
              className="flex min-h-11 w-full items-center justify-center px-3.5 text-lead font-medium text-danger transition-colors hover:bg-surface-hover disabled:opacity-50">
              Delete Item
            </button>
          </Section>
        )}
      </div>
    </MarkHost></FilledRows>
  )
}

/**
 * Fields shown, none changeable (an iPhone event's own fields in a read-only calendar; a series' time on All days): a disabled
 * fieldset turns every control off, and pointer input stops for what isn't a control (the timeline's drag). The words
 * stay readable; the screen scrolls as before.
 */
function Locked({ on, children }: { on: boolean; children: ReactNode }) {
  if (!on) return <>{children}</>
  return (
    <fieldset disabled aria-disabled className="contents [&_*]:pointer-events-none">
      {children}
    </fieldset>
  )
}


function TitleField({ id, value, onChange, autoFocus, placeholder, title, onEarlier, onEnter, below }: {
  id: string
  value: string
  onChange: (text: string) => void
  autoFocus: boolean
  placeholder: string
  /** The title in the text (without the words read from it): what earlier items are looked for by. */
  title: string
  onEarlier?: (item: EarlierItem) => void
  onEnter?: () => void
  below: RefObject<HTMLElement | null>
}) {
  const ref = useGrow(value)
  const look = 'input-bare min-w-0 flex-1 resize-none overflow-hidden border-b-0 pb-0 text-title font-semibold placeholder:font-normal'
  const type = (text: string) => onChange(text.replace(/\s*\n+\s*/g, ' '))
  if (onEarlier) {
    return (
      <EarlierField
        as="textarea" id={id} rows={1} value={value} autoFocus={autoFocus} data-autofocus={autoFocus || undefined} placeholder={placeholder}
        title={title} onChange={type} onPick={onEarlier} onEnter={onEnter} field={ref} below={below} {...typingHints('title', 'sentence', 'done')} className={look}
      />
    )
  }
  return (
    <textarea
      ref={ref} id={id} rows={1} value={value} autoFocus={autoFocus} data-autofocus={autoFocus || undefined} placeholder={placeholder}
      onChange={e => type(e.target.value)}
      onKeyDown={e => { if (e.key !== 'Enter') return; e.preventDefault(); if (!e.nativeEvent.isComposing) onEnter?.() }}
      {...typingHints('title', 'sentence', 'done')}
      className={look}
    />
  )
}

/** Notes, with no box: the row is the field. */
function NotesField({ value, onChange, mark }: { value: string; onChange: (v: string) => void; mark: ReactNode }) {
  const ref = useGrow(value)
  return (
    <div className={cx(LINE, 'flex items-start gap-2 px-3.5')}>
      <textarea ref={ref} rows={2} value={value} onChange={e => onChange(e.target.value)} placeholder="Notes" aria-label="Notes"
        {...typingHints('notes', 'sentence', 'enter')}
        className="input-bare min-w-0 flex-1 resize-none overflow-hidden border-b-0 py-2.5 text-lead" />
      {mark}
    </div>
  )
}
