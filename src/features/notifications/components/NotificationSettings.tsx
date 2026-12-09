import type { ReactNode } from 'react'
import { Laptop, Smartphone, Trash2 } from 'lucide-react'
import {
  Card, CardHeader, IconButton, ListRow, PageBoard, SectionLabel, SegmentedControl, Skeleton, Switch, TonePill, type BoardLayouts,
} from '../../../shared/ui'
import { NotificationsControl } from '../../../shared/components/SettingsMenu'
import { usePushDevices, useRemovePushDevice } from '../../../shared/hooks/usePushDevices'
import type { PushDevice } from '../../../shared/push/pushApi'
import { formatDate } from '../../../shared/utils/dateFormat'
import { NOTICE_CHANNELS, NOTICE_GROUPS, NOTICE_KINDS, type NoticeChannel } from '../notificationKinds'
import { useMorningLines, useNoticePrefs, useSaveMorningLines, useSaveNoticePref } from '../hooks/useNotifications'
import { MORNING_LINES_DEFAULT, type MorningLines } from '../api/notificationsApi'

// Settings → Notifications (212, 217): the Devices card (this device's push switch and the account's devices, 223) and
// every kind the app tells the owner about with where it goes — the list is the code registry (notificationKinds.ts),
// so this is also how the owner sees what the app watches, by the center's types. Every push is one of these first
// (owner, 03.12.2026: "settings decide what to be on the morning push, weekly report or immediate push"). A kind with
// no choice saved goes where its default says.

type NotificationSettingsSection = 'device' | 'kinds'
// Two bounded cards: on a phone the device's switch first (a push needs it), then the kinds; from the laptop the
// device beside the (longer) list of kinds.
const NOTIFICATION_SETTINGS_BOARD: BoardLayouts<NotificationSettingsSection> = {
  1: ['device', 'kinds'],
  2: { main: '42rem', columns: [['kinds'], ['device']] },
}

export function NotificationSettingsTab() {
  const sections: Record<NotificationSettingsSection, ReactNode> = {
    device: (
      <Card>
        <CardHeader title="Devices" />
        <div className="-mx-2.5"><NotificationsControl className="menu-item" /></div>
        <PushDevices />
      </Card>
    ),
    kinds: <NoticeKindsCard />,
  }
  return <PageBoard sections={sections} layout={NOTIFICATION_SETTINGS_BOARD} stackClassName="max-w-2xl" />
}

/** Every device with notifications turned on (223; a list with Remove was the lead's proposal, which the owner accepted
 *  on 09.12.2026: "Yes (Recommended)"): which one this is, when it last opened the app, and why one gets no push (owner,
 *  09.12.2026: "Push only to mobile."). Another device can be removed here, with Undo; this one turns off with the
 *  switch above — or, on a computer (no switch: pushes go to mobile devices only), with its own Remove. */
function PushDevices() {
  const devices = usePushDevices()
  const remove = useRemovePushDevice()
  return (
    <section aria-label="With notifications on" className="mt-3">
      <SectionLabel>With notifications on</SectionLabel>
      {devices.isLoading
        ? <Skeleton className="mt-1 h-11 w-full rounded-row" />
        : devices.isError
        ? <p role="alert" className="py-2 text-meta text-fg-muted">The devices could not be read.</p>
        : !devices.data?.length
        ? <p className="py-2 text-meta text-fg-muted">No device has notifications turned on.</p>
        : (
          <div className="-mx-3 mt-1 flex flex-col">
            {devices.data.map(d => <PushDeviceRow key={d.id} device={d} busy={remove.busy} onRemove={() => void remove.run(d)} />)}
          </div>
        )}
    </section>
  )
}

function PushDeviceRow({ device: d, busy, onRemove }: { device: PushDevice; busy: boolean; onRemove: () => void }) {
  const Icon = d.kind === 'mobile' ? Smartphone : Laptop
  const why = d.kind === 'desktop' ? 'Not mobile' : !d.signedIn ? 'Signed out' : null
  // This device's own row turns off with the switch above; a computer has no switch, so its row has Remove.
  const removable = !d.thisDevice || d.kind !== 'mobile'
  return (
    <ListRow
      leading={<Icon className="h-4 w-4 text-fg-muted" strokeWidth={1.9} aria-hidden />}
      // The mark sits beside the name, so the one meta line keeps the row's width ("Opened 08.12.2026 · Not mobile").
      title={d.thisDevice
        ? <span className="inline-flex max-w-full items-center gap-2">{d.name}<TonePill tone="info">This device</TonePill></span>
        : d.name}
      subtitle={[`Opened ${formatDate(d.lastSeenAt)}`, why].filter(Boolean).join(' · ')}
      trailing={removable ? (
        <IconButton size="sm" label={`Remove ${d.name}`} disabled={busy} onClick={onRemove}>
          <Trash2 aria-hidden />
        </IconButton>
      ) : undefined}
    />
  )
}

function NoticeKindsCard() {
  const prefs = useNoticePrefs()
  const save = useSaveNoticePref()
  return (
    <Card>
      <CardHeader title="What the app tells you" />
      <p className="text-meta text-fg-muted">
        Every notification lands under the bell and stays in its Archive once read. In app: no push. Now: a push within
        15 minutes. Morning: one line in the morning push. Weekly: Monday’s 08:00 digest.
      </p>
      <MorningPushLines />
      {NOTICE_GROUPS.map(g => (
        <section key={g.group} aria-label={g.label} className="mt-2">
          <h3 className="pt-1 text-micro font-semibold uppercase tracking-wide text-fg-muted">{g.label}</h3>
          <ul className="flex flex-col">
            {NOTICE_KINDS.filter(k => k.group === g.group).map(k => {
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
        </section>
      ))}
      {prefs.isError && <p role="alert" className="text-meta text-fg-muted">Your choices could not be read: the defaults show.</p>}
    </Card>
  )
}

const MORNING_LINES: readonly { key: keyof MorningLines; label: string; hint: string }[] = [
  { key: 'tasks', label: 'Today’s tasks', hint: 'How many are open, and the first two.' },
  { key: 'training', label: 'Next training', hint: 'The next session, when it is within three days.' },
  { key: 'supplements', label: 'Supplements', hint: 'Today’s doses not taken yet.' },
]

/** The morning push's own lines (217; owner, 03.12.2026: "settings decide what to be on the morning push"): today's
 *  state it opens with. Each notice kind set to Morning (above and below) adds its line after these. */
function MorningPushLines() {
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
