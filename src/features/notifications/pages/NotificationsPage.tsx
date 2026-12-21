import { PageBoard, PageContainer, PageHeader, type BoardLayouts } from '../../../shared/ui'
import { NotificationList } from '../components/NotificationList'

// One bounded list, so the page stops after it: a 42rem-capped stack at every width (THEME §6.3).
type NotificationsSection = 'list'
const NOTIFICATIONS_BOARD: BoardLayouts<NotificationsSection> = { 1: ['list'] }

/** /notifications — the notification center: every notification under its type's heading (21.12.2026), reached from the
 *  bell's "See all", Settings → Notifications' "Notification center" and a push that carries several notices (the same
 *  list as the bell's drop-down, in its `page` mode). */
export function NotificationsPage() {
  return (
    <PageContainer>
      <PageHeader title="Notifications" />
      <PageBoard sections={{ list: <NotificationList mode="page" /> }} layout={NOTIFICATIONS_BOARD} stackClassName="max-w-2xl" />
    </PageContainer>
  )
}
