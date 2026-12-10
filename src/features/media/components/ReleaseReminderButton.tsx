import { useEffect, useState } from 'react'
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react'
import { Bell, BellRing } from 'lucide-react'
import { Button } from '../../../shared/ui'
import { usePushNotifications } from '../../../shared/hooks/usePushNotifications'
import { formatDate } from '../../../shared/utils/dateFormat'
import { todayStr } from '../../../shared/utils/dateUtils'
import { OFFSET_LABEL, OFFSET_SHORT, REMINDER_OFFSETS, reminderDate, reminderDateToSync, type ReminderDateSource } from '../reminders/reminderRules'
import { useTitleStates } from '../hooks/useTitleStates'
import { useReleaseReminder, useSaveReminder } from '../reminders/useReminders'
import type { MediaType } from '../types'

const LEAD: Record<ReminderDateSource, string> = { norway: 'In Norwegian cinemas', premiere: 'Season starts', tmdb: 'Out' }

/**
 * A bell on a title that isn't out yet: tick when to be reminded (a month, a
 * week, a day before, release day). Sent as a lock-screen push with the
 * morning push (Web Push must be on for this phone). Its date is the one the
 * daily check keeps the reminder on (`reminderDate`: a film's Norwegian cinema
 * date, a show's season premiere, else TMDB's), so the page and 218 never undo
 * each other.
 */
export function ReleaseReminderButton({ type, tmdbId, title, posterPath, tmdbDate }: {
  type: MediaType; tmdbId: number; title: string; posterPath: string | null
  /** TMDB's main date: a film's release date, a show's first air date. */
  tmdbDate: string | null
}) {
  const today = todayStr()
  const states = useTitleStates(type, [tmdbId])
  // Until the daily check's dates answer, no bell: TMDB's date alone could be the wrong one to show or to save.
  const statesReady = !states.isLoading && !states.isError
  const when = statesReady ? reminderDate(type, tmdbDate, states.data?.[0], today) : null
  const releaseDate = when?.date ?? null
  const upcoming = !!releaseDate && releaseDate > today
  const reminder = useReleaseReminder(type, tmdbId, upcoming)
  const save = useSaveReminder()
  const push = usePushNotifications()
  const [draft, setDraft] = useState<number[] | null>(null)
  // Opening the page moves a stored reminder to the bell's date when that date changed (once).
  const stored = reminder.data
  const syncTo = reminderDateToSync(stored, releaseDate, statesReady, today)
  const { mutate } = save
  useEffect(() => {
    if (syncTo && stored) mutate({ type, tmdbId, title, posterPath, releaseDate: syncTo, offsets: stored.offsets, prev: stored })
  }, [syncTo]) // eslint-disable-line react-hooks/exhaustive-deps -- only when the date differs
  if (!upcoming || !releaseDate || !when) return null
  const current = reminder.data?.offsets ?? []
  const picked = draft ?? current
  const toggle = (o: number) => setDraft(picked.includes(o) ? picked.filter(x => x !== o) : [...picked, o])
  const label = current.length ? `Remind · ${[...current].sort((a, b) => b - a).map(o => OFFSET_SHORT[o as 30]).join(', ')}` : 'Remind me'

  return (
    <Popover className="relative">
      {/* Icon-only on phones (as Remove and Bookmark): the row keeps one line; the bell rings when a reminder is set. */}
      <PopoverButton as={Button} size="sm" variant={current.length ? 'primary' : 'ghost'} icon={current.length ? <BellRing /> : <Bell />} onClick={() => setDraft(null)}
        className="max-sm:px-2.5" tip={`${label} — ${LEAD[when.source].toLowerCase()} ${formatDate(releaseDate)}`}>
        <span className="max-sm:sr-only">{label}</span>
      </PopoverButton>
      <PopoverPanel anchor="bottom start" className="z-popover mt-1 w-[min(18rem,calc(100vw-24px))] rounded-row border border-line bg-surface p-3 shadow-lg">
        {({ close }) => (
          <div className="flex flex-col gap-2">
            <p className="text-meta text-fg-muted">{LEAD[when.source]} {formatDate(releaseDate)}. Remind me:</p>
            {REMINDER_OFFSETS.map(o => (
              <label key={o} className="flex min-h-[40px] cursor-pointer items-center gap-2 text-body text-fg">
                <input type="checkbox" checked={picked.includes(o)} onChange={() => toggle(o)} />
                {OFFSET_LABEL[o]}
              </label>
            ))}
            {push.mobile === false ? (
              <p className="text-micro text-fg-muted">Pushes go to mobile devices only — the app on the phone, with notifications on.</p>
            ) : push.supported && !push.enabled && (
              <p data-tone="warn" className="tone-text text-micro">Push is off on this device — turn it on in the ⚙ menu → Notifications.</p>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="ghost" onClick={() => close()}>Cancel</Button>
              <Button size="sm" variant="primary" loading={save.isPending}
                onClick={() => save.mutate({ type, tmdbId, title, posterPath, releaseDate, offsets: picked, prev: reminder.data ?? null }, { onSuccess: () => close() })}>
                Save
              </Button>
            </div>
          </div>
        )}
      </PopoverPanel>
    </Popover>
  )
}
