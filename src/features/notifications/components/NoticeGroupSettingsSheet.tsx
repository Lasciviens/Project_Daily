import { ModalShell } from '../../../shared/modals'
import { NOTICE_GROUPS, type NoticeGroup } from '../notificationKinds'
import { MorningPushLines, NoticeChannelsHint, NoticeGroupChannels, NoticePrefsError } from './NoticeGroupChannels'

// A type's settings on the Notifications page (owner, 21.12.2026, chose "Center grouped + in Settings (Recommended)":
// "Its settings per category sit on the same screen"): the rows Settings → Notifications lists for that type, in a sheet
// opened from the type's heading. Its own file, so Settings → Notifications doesn't carry the sheet.

/** One type's settings as a sheet, opened from its heading on the Notifications page. */
export function NoticeGroupSettingsSheet({ group, onClose }: { group: NoticeGroup | null; onClose: () => void }) {
  const label = NOTICE_GROUPS.find(g => g.group === group)?.label ?? ''
  return (
    <ModalShell open={group !== null} onClose={onClose} title={label} subtitle="Where each one goes" size="md">
      {group && (
        <div className="flex flex-col gap-2">
          <NoticeChannelsHint />
          <NoticeGroupChannels group={group} />
          {/* The morning summary's lines are its only choice ("Its lines are chosen under Morning push"). */}
          {group === 'summaries' && <MorningPushLines />}
          <NoticePrefsError />
        </div>
      )}
    </ModalShell>
  )
}
