import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Bell, ChevronRight, Laptop, Smartphone } from 'lucide-react'
import {
  Card, CardHeader, ListRow, PageBoard, SectionLabel, Skeleton, TakeOffButton, TonePill, type BoardLayouts,
} from '../../../shared/ui'
import { NotificationsControl } from '../../../shared/components/SettingsMenu'
import { usePushDevices, useRemovePushDevice } from '../../../shared/hooks/usePushDevices'
import type { PushDevice } from '../../../shared/push/pushApi'
import { formatDate } from '../../../shared/utils/dateFormat'
import { FailedRead } from '../../../shared/components/FailedRead'
import { NOTICE_GROUPS } from '../notificationKinds'
import { useUnreadNotices } from '../hooks/useNotifications'
import { MorningPushLines, NoticeChannelsHint, NoticeGroupChannels, NoticePrefsError } from './NoticeGroupChannels'

// Settings → Notifications (212, 217): the way to the notification center (21.12.2026), the Devices card (this device's
// push switch and the account's devices, 223) and every kind the app tells the owner about with where it goes — the
// list is the code registry (notificationKinds.ts), so this is also how the owner sees what the app watches, by the
// center's types. Every push is one of these first (owner, 03.12.2026: "settings decide what to be on the morning push,
// weekly report or immediate push"). A kind with no choice saved goes where its default says.

type NotificationSettingsSection = 'center' | 'device' | 'kinds'
// Bounded cards: on a phone the center first, then the device's switch (a push needs it), then the kinds; from the
// laptop the device beside the center and the (longer) list of kinds.
const NOTIFICATION_SETTINGS_BOARD: BoardLayouts<NotificationSettingsSection> = {
  1: ['center', 'device', 'kinds'],
  2: { main: '42rem', columns: [['center', 'kinds'], ['device']] },
}

export function NotificationSettingsTab() {
  const sections: Record<NotificationSettingsSection, ReactNode> = {
    center: <NotificationCenterEntry />,
    device: (
      <Card>
        <CardHeader title="Devices" />
        <NotificationsControl mode="switch" />
        <PushDevices />
      </Card>
    ),
    kinds: <NoticeKindsCard />,
  }
  return <PageBoard sections={sections} layout={NOTIFICATION_SETTINGS_BOARD} stackClassName="max-w-2xl" />
}

/** The way to the notification center from Settings (owner, 21.12.2026: "I need you to categorize my notifications and
 *  create a notification center under settings", then chose "Center grouped + in Settings (Recommended)": "Settings gets
 *  a "Notification center" entry that opens it"): the page the bell's See all opens, every notification by type, with
 *  each type's settings on its heading. The unread count shows beside it once read. */
function NotificationCenterEntry() {
  const unread = useUnreadNotices().data ?? 0
  return (
    <Card as={Link} to="/notifications" interactive padded={false} title="Notification center: every notification, by type"
      className="flex items-center gap-2.5 px-4 py-3 sm:px-5">
      <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-control bg-accent-50 text-accent-600 [&_svg]:h-4 [&_svg]:w-4">
        <Bell />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-lead font-semibold text-fg">Notification center</span>
        <span className="block text-meta text-fg-muted">Every notification, by type</span>
      </span>
      {unread > 0 && <span className="count-badge shrink-0">{unread > 99 ? '99+' : unread}<span className="sr-only"> unread</span></span>}
      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-fg-faint" />
    </Card>
  )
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
        ? <FailedRead what="the devices" onRetry={() => void devices.refetch()} retrying={devices.isFetching} />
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
        <TakeOffButton label={`Remove ${d.name}`} disabled={busy} onClick={onRemove} />
      ) : undefined}
    />
  )
}

function NoticeKindsCard() {
  return (
    <Card>
      <CardHeader title="What the app tells you" />
      <NoticeChannelsHint />
      <MorningPushLines />
      {NOTICE_GROUPS.map(g => (
        <section key={g.group} aria-label={g.label} className="mt-2">
          <h3 className="pt-1 text-micro font-semibold uppercase tracking-wide text-fg-muted">{g.label}</h3>
          <NoticeGroupChannels group={g.group} />
        </section>
      ))}
      <NoticePrefsError />
    </Card>
  )
}
