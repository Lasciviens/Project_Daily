import { SegmentedControl, Skeleton, Switch } from '../../../shared/ui'
import { NOTICE_CHANNELS, NOTICE_KINDS, type NoticeChannel, type NoticeGroup } from '../notificationKinds'
import { useMorningLines, useNoticePrefs, useSaveMorningLines, useSaveNoticePref } from '../hooks/useNotifications'
import { MORNING_LINES_DEFAULT, type MorningLines } from '../api/notificationsApi'

// Where each kind of one type goes (212, 217; owner, 03.12.2026: "settings decide what to be on the morning push, weekly
// report or immediate push"): Settings → Notifications lists every type with these, and the Notifications page opens one
// type's from its heading (owner, 21.12.2026, chose "Center grouped + in Settings (Recommended)": "Its settings per
// category sit on the same screen"). One component for both (same job, one component).

/** What the four channels mean, in one paragraph. */
export function NoticeChannelsHint() {
  return (
    <p className="text-meta text-fg-muted">
      Every notification lands under the bell and stays in its Archive once read. In app: no push. Now: a push within
      15 minutes. Morning: one line in the morning push. Weekly: Monday’s 08:00 digest.
    </p>
  )
}

/** One type's kinds, each with where it goes (In app, Now, Morning, Weekly). A kind with no choice saved goes where its
 *  default says. */
export function NoticeGroupChannels({ group }: { group: NoticeGroup }) {
  const prefs = useNoticePrefs()
  const save = useSaveNoticePref()
  return (
    <ul className="flex flex-col">
      {NOTICE_KINDS.filter(k => k.group === group).map(k => {
        const value: NoticeChannel = prefs.data?.[k.kind] ?? k.defaultChannel
        return (
          <li key={k.kind} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-line py-3 first:border-t-0">
            <div className="min-w-[14rem] flex-1">
              <p className="text-body font-medium text-fg">{k.label}</p>
              <p className="text-meta text-fg-muted">{k.hint}</p>
            </div>
            {k.fixed
              // The push itself (the morning push, Monday's digest): no channel to choose — its row records it.
              ? <p className="text-meta font-medium text-fg-2">Always: it is the push itself</p>
              : prefs.isLoading
              ? <Skeleton className="h-9 w-64 rounded-control" />
              : <div className="flex"><SegmentedControl size="sm" fit label={`${k.label}: where it goes`} value={value}
                  onChange={channel => save.mutate({ kind: k.kind, channel })}
                  options={NOTICE_CHANNELS.map(c => ({ value: c.value, label: c.label, tip: c.tip }))} /></div>}
          </li>
        )
      })}
    </ul>
  )
}

/** The line that says the saved choices could not be read (the defaults show meanwhile). */
export function NoticePrefsError() {
  const prefs = useNoticePrefs()
  return prefs.isError ? <p role="alert" className="text-meta text-fg-muted">Your choices could not be read: the defaults show.</p> : null
}

const MORNING_LINES: readonly { key: keyof MorningLines; label: string; hint: string }[] = [
  { key: 'tasks', label: 'Today’s tasks', hint: 'How many are open, and the first two.' },
  { key: 'training', label: 'Next training', hint: 'The next session, when it is within three days.' },
  { key: 'supplements', label: 'Supplements', hint: 'Today’s doses not taken yet.' },
  { key: 'holidays', label: 'Public holidays', hint: 'On a Norwegian public holiday and the day before: most shops are closed.' },
]

/** The morning push's own lines (217; owner, 03.12.2026: "settings decide what to be on the morning push"): today's
 *  state it opens with. Each notice kind set to Morning adds its line after these. On Settings → Notifications and in
 *  the Summaries type's settings (the morning summary's only choice). */
export function MorningPushLines() {
  const q = useMorningLines()
  const save = useSaveMorningLines()
  const lines = q.data ?? MORNING_LINES_DEFAULT
  return (
    <section aria-label="Morning push" className="mt-2">
      <h3 className="pt-1 text-micro font-semibold uppercase tracking-wide text-fg-muted">Morning push</h3>
      <ul className="flex flex-col">
        {MORNING_LINES.map(l => (
          <li key={l.key} className="flex items-center justify-between gap-4 border-t border-line py-3 first:border-t-0">
            <div className="min-w-0 flex-1">
              <p className="text-body font-medium text-fg">{l.label}</p>
              <p className="text-meta text-fg-muted">{l.hint}</p>
            </div>
            {q.isLoading
              ? <Skeleton className="h-7 w-12 rounded-full" />
              : <Switch on={lines[l.key]} label={`${l.label}: in the morning push`}
                  onChange={on => save.mutate({ line: l.key, on })} />}
          </li>
        ))}
      </ul>
    </section>
  )
}
